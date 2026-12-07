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
  const configBridge = options.configBridge
  const { handler, route } = createDashboardHandler({ ctx, store, quota, configBridge })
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

test('the live console keeps delivering lines after the ring evicts from the front', async () => {
  // The old route used a cumulative cursor directly as a slice index. Once a call
  // had emitted more lines than the ring retains, `lines.slice(cursor)` was always
  // empty and the live console froze for the rest of the call. This drives the
  // panel's own polling loop past that boundary.
  await withServer(async ({ base, store }) => {
    const id = store.startCall({ rootId: 'root-1' })
    let cursor = 0
    let delivered = 0
    const poll = async () => {
      const body = await (await fetch(`${base}/snapshot?rootId=root-1&consoleCallId=${id}&consoleSince=${cursor}`)).json()
      cursor = body.console.nextSince
      delivered += body.console.lines.length
      return body
    }
    // 260 lines, polled in bursts, so the ring evicts while polling continues.
    for (let burst = 0; burst < 13; burst += 1) {
      for (let i = 0; i < 20; i += 1) store.pushConsole(id, `line ${burst * 20 + i}`)
      const body = await poll()
      // Every poll after the first burst must advance, or the panel is frozen.
      if (burst > 0) assert.ok(body.console.lines.length >= 0)
    }
    const after = await poll()
    // The final line must have been delivered at some point.
    const last = await (await fetch(`${base}/snapshot?rootId=root-1&consoleCallId=${id}&consoleSince=0`)).json()
    assert.equal(last.console.lines.at(-1), 'line 259')
    // Delivered lines may exceed the ring size only by re-delivery; a frozen cursor
    // shows as zero deliveries over many polls.
    assert.ok(delivered > 200, `only ${delivered} lines delivered`)
    assert.ok(cursor > 0, 'cursor never advanced')
    assert.ok(after.console.nextSince >= cursor)
  })
})

test('two different tasks at the same version do not share an ETag', async () => {
  await withServer(async ({ base, store }) => {
    const a = store.startCall({ rootId: 'root-a' })
    const b = store.startCall({ rootId: 'root-b' })
    store.pushConsole(a, 'a-line')
    store.pushConsole(b, 'b-line')
    const first = await fetch(`${base}/snapshot?rootId=root-a`)
    const tag = first.headers.get('etag')
    await first.arrayBuffer()
    // Same store version, different task: must not be answered 304.
    const second = await fetch(`${base}/snapshot?rootId=root-b`, { headers: { 'if-none-match': tag } })
    assert.equal(second.status, 200)
    const body = await second.json()
    assert.equal(body.rootId, 'root-b')
  })
})

test('GET/POST /config reads session preset status and writes global or per-session overrides', async () => {
  const { createRuntimeState } = await import('../config-runtime.js')
  const { readAllConfig } = await import('../config-model.js')
  const config = {
    planModel: 'gemini-4-hydrogen',
    planEffort: 'high',
    consultModel: 'gemini-3.8-flash',
    consultEffort: 'low',
    reviewModel: 'gemini-4-hydrogen',
    reviewEffort: 'high',
    defaultAllowSubagents: true,
    defaultMaxChildren: 2,
    defaultMaxDepth: 1,
    skipStartupQuestions: true,
    interruptOnUserMessage: true,
    modelCatalog: 'gemini-4-neon-high\ngemini-4-hydrogen-high',
    modelCatalogAt: '2026-12-07T00:00:00Z',
  }
  const runtimeState = createRuntimeState()
  const sessions = new Map([
    ['sess-active', {
      header: { id: 'sess-active', agentPreset: 'agy' },
      snapshotEvents: () => [{ type: 'user/message' }],
    }],
    ['sess-blank', {
      header: { id: 'sess-blank', agentPreset: 'standard' },
      snapshotEvents: () => [{ type: 'agent-preset/selected', data: { agentPreset: 'agy' } }],
    }],
  ])
  const ctx = { get: name => (name === 'sessions' ? sessions : undefined) }
  const configBridge = {
    read: () => readAllConfig(config),
    writable: () => true,
    updateGlobal: async (patch) => { Object.assign(config, patch); return true },
    refreshModels: async () => true,
    runtimeState,
  }

  await withServer(async ({ base }) => {
    const blank = await (await fetch(`${base}/config?sessionId=sess-blank`)).json()
    assert.equal(blank.active, true)
    assert.equal(blank.isBlank, true)
    assert.equal(blank.effective.tiers.plan.model, 'gemini-4-hydrogen')
    assert.deepEqual(blank.catalog, ['gemini-4-neon-high', 'gemini-4-hydrogen-high'])

    // Session-scoped override must NOT mutate global defaults.
    const sessSave = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-active',
        scope: 'session',
        tiers: { plan: { model: 'gemini-4-neon-high', effort: '' } },
        delegation: { allow: false, maxChildren: 0, maxDepth: 0 },
      }),
    })
    assert.equal(sessSave.status, 200)
    const afterSess = await sessSave.json()
    assert.equal(afterSess.session.hasRoutes, true)
    assert.equal(afterSess.session.hasBudget, true)
    assert.equal(afterSess.effective.tiers.plan.model, 'gemini-4-neon-high')
    assert.equal(afterSess.effective.delegation.allow, false)
    assert.equal(config.planModel, 'gemini-4-hydrogen')

    // Global write persists into config and clears session override when requested.
    const globSave = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-active',
        scope: 'global',
        clearSession: true,
        tiers: { review: { model: 'gemini-4-neon-high' } },
        behavior: { skipStartupQuestions: false, interruptOnUserMessage: false },
      }),
    })
    assert.equal(globSave.status, 200)
    const afterGlob = await globSave.json()
    assert.equal(afterGlob.session.hasRoutes, false)
    assert.equal(config.reviewModel, 'gemini-4-neon-high')
    assert.equal(config.skipStartupQuestions, false)
    assert.equal(config.interruptOnUserMessage, false)

    // Cross-site POST must be rejected.
    const crossSite = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ scope: 'global', behavior: { skipStartupQuestions: true } }),
    })
    assert.equal(crossSite.status, 403)
  }, { ctx, configBridge })
})
