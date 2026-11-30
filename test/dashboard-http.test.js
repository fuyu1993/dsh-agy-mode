import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createDashboardStore } from '../dashboard-store.js'
import { createDashboardHandler, ROUTE_PREFIX, etagOf, rejectionFor } from '../dashboard-http.js'

/**
 * Bind the handler on a real ephemeral loopback port.
 *
 * A hand-rolled req/res double would be easier, but the things worth testing
 * here are the ones that only exist over HTTP: the ETag round trip, the 304 with
 * no body, and whether an unread POST body keeps the socket alive.
 */
async function withServer(fn, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-http-'))
  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  const ctx = options.ctx ?? { get: () => undefined }
  const quota = options.quota
  const { handler, route } = createDashboardHandler({ ctx, store, quota })
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}${ROUTE_PREFIX}`
  try {
    await fn({ base, store, route, dir })
  } finally {
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  }
}

test('the route is registered under the shared prefix', async () => {
  await withServer(async ({ route }) => {
    assert.equal(route.kind, 'prefix')
    assert.equal(route.path, ROUTE_PREFIX)
    assert.equal(typeof route.handler, 'function')
  })
})

test('a snapshot carries the task totals and live calls', async () => {
  await withServer(async ({ base, store }) => {
    const id = store.startCall({ rootId: 'root-1', tool: 'agy_consult', tier: 'plan' })
    store.finishCall(id, { status: 'ok', usage: { input_tokens: 100, output_tokens: 10 } })
    const live = store.startCall({ rootId: 'root-1', tool: 'agy_review', tier: 'review' })

    const response = await fetch(`${base}/snapshot?rootId=root-1&consoleCallId=${live}`)
    const body = await response.json()
    assert.equal(response.status, 200)
    assert.equal(body.rootId, 'root-1')
    assert.equal(body.task.totals.calls, 1)
    assert.equal(body.task.totals.input, 100)
    assert.equal(body.activeCalls.length, 1)
    assert.equal(body.console.running, true)
  })
})

test('an unchanged snapshot answers 304 with no body, which is what makes polling cheap', async () => {
  await withServer(async ({ base, store }) => {
    const id = store.startCall({ rootId: 'root-1' })
    const first = await fetch(`${base}/snapshot?rootId=root-1&consoleCallId=${id}`)
    const etag = first.headers.get('etag')
    assert.ok(etag, 'a snapshot must carry an ETag')
    await first.arrayBuffer()

    const second = await fetch(`${base}/snapshot?rootId=root-1&consoleCallId=${id}`, { headers: { 'if-none-match': etag } })
    assert.equal(second.status, 304)
    assert.equal((await second.arrayBuffer()).byteLength, 0)

    // Any real change must invalidate it, or the panel would freeze.
    store.pushConsole(id, 'new line')
    const third = await fetch(`${base}/snapshot?rootId=root-1&consoleCallId=${id}`, { headers: { 'if-none-match': etag } })
    assert.equal(third.status, 200)
    await third.arrayBuffer()
  })
})

test('console lines are served incrementally from a cursor', async () => {
  await withServer(async ({ base, store }) => {
    const id = store.startCall({ rootId: 'root-1' })
    store.pushConsole(id, 'a')
    store.pushConsole(id, 'b')
    const first = await (await fetch(`${base}/snapshot?rootId=root-1&consoleCallId=${id}`)).json()
    assert.deepEqual(first.console.lines, ['a', 'b'])
    assert.equal(first.console.nextSince, 2)

    store.pushConsole(id, 'c')
    const next = await (await fetch(`${base}/snapshot?rootId=root-1&consoleCallId=${id}&consoleSince=${first.console.nextSince}`)).json()
    // Only the new line: the client must not re-render what it already has.
    assert.deepEqual(next.console.lines, ['c'])
    assert.equal(next.console.nextSince, 3)
  })
})

test('history answers for one task and for the task list', async () => {
  await withServer(async ({ base, store }) => {
    const a = store.startCall({ rootId: 'root-a' })
    store.finishCall(a, { status: 'ok', usage: { input_tokens: 5 } })
    const b = store.startCall({ rootId: 'root-b' })
    store.finishCall(b, { status: 'ok', usage: { input_tokens: 7 } })

    const list = await (await fetch(`${base}/history`)).json()
    assert.equal(list.tasks.length, 2)

    const one = await (await fetch(`${base}/history?rootId=root-a`)).json()
    assert.equal(one.rootId, 'root-a')
    assert.equal(one.calls.length, 1)
    assert.equal(one.calls[0].usage.input, 5)
  })
})

test('a rejected request is refused before any data is built', async () => {
  // The host web server performs no auth of its own, so this is the only gate.
  const ctx = { get: name => (name === 'connection' ? { requestRejection: () => 401 } : undefined) }
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/snapshot?rootId=root-1`)
    assert.equal(response.status, 401)
    const body = await response.json()
    assert.equal(body.ok, false)
    assert.equal(body.error, 'unauthorized')
  }, { ctx })
})

test('without a connection service only a loopback peer is served', () => {
  // Failing open here would publish token totals to anything that reached the port.
  const ctx = { get: () => undefined }
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '127.0.0.1' } }), undefined)
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '::1' } }), undefined)
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '::ffff:127.0.0.1' } }), undefined)
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '192.168.1.20' } }), 403)
})

test('quota refresh is POST-only and reports when probing is unavailable', async () => {
  await withServer(async ({ base }) => {
    const get = await fetch(`${base}/quota/refresh`)
    assert.equal(get.status, 405)
    const post = await fetch(`${base}/quota/refresh`, { method: 'POST' })
    // No quota object injected in this test, so the route says so rather than lying.
    assert.equal(post.status, 503)
  })
})

test('a quota refresh returns the fresh snapshot', async () => {
  let forced = 0
  const quota = { read: ({ force }) => { if (force) forced += 1; return { status: 'ok', groups: [{ name: 'Gemini Models', buckets: [] }] } } }
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/quota/refresh`, { method: 'POST' })
    const body = await response.json()
    assert.equal(response.status, 200)
    assert.equal(body.groups[0].name, 'Gemini Models')
    assert.equal(forced, 1)
  }, { quota })
})

test('a snapshot embeds the cached quota without blocking on the CLI', async () => {
  const quota = { read: ({ force }) => { assert.equal(force, false); return { status: 'ok', groups: [] } } }
  await withServer(async ({ base }) => {
    const body = await (await fetch(`${base}/snapshot?rootId=root-1`)).json()
    assert.deepEqual(body.quota, { status: 'ok', groups: [] })
  }, { quota })
})

test('an unknown action is a 404, not a crash', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/nope`)
    assert.equal(response.status, 404)
  })
})

test('the ETag is stable for equal values and differs when they change', () => {
  assert.equal(etagOf({ a: 1 }), etagOf({ a: 1 }))
  assert.notEqual(etagOf({ a: 1 }), etagOf({ a: 2 }))
})

test('an async quota reader is awaited, not serialised as an empty object', async () => {
  // A Promise stringifies to `{}`, so an un-awaited read would leave the panel
  // permanently saying "quota unavailable". This is the regression that shipped.
  const quota = {
    read: async ({ force }) => {
      assert.equal(force, false)
      return { status: 'ok', groups: [{ name: 'Gemini Models', buckets: [{ remaining: 0.875, window: 'weekly' }] }] }
    },
  }
  await withServer(async ({ base }) => {
    const body = await (await fetch(`${base}/snapshot`)).json()
    assert.notDeepEqual(body.quota, {})
    assert.equal(body.quota.status, 'ok')
    assert.equal(body.quota.groups[0].buckets[0].remaining, 0.875)
  }, { quota })
})

test('a snapshot with no rootId falls back to the task being watched', async () => {
  // The sidebar card has no session id to pass, so the default view must resolve
  // to the running task rather than rendering zeros forever.
  await withServer(async ({ base, store }) => {
    const finished = store.startCall({ rootId: 'older' })
    store.finishCall(finished, { status: 'ok', usage: { input_tokens: 10 } })
    store.startCall({ rootId: 'running-now' })
    const body = await (await fetch(`${base}/snapshot`)).json()
    assert.equal(body.rootId, 'running-now')
  })
})
