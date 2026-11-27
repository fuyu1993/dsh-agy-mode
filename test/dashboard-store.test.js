import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createDashboardStore, defaultStorageDir } from '../dashboard-store.js'

function withTmp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-store-'))
  return Promise.resolve(fn(dir)).finally(() => rmSync(dir, { recursive: true, force: true }))
}

test('storage lives under DSH_HOME/agy-mode by default', () => {
  const previous = process.env.DSH_HOME
  try {
    process.env.DSH_HOME = '/tmp/fake-dsh-home'
    assert.equal(defaultStorageDir(), '/tmp/fake-dsh-home/agy-mode')
    // An explicit override wins, which is what keeps tests off the real home.
    assert.equal(defaultStorageDir('/tmp/explicit'), '/tmp/explicit')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
})

test('a finished call is appended to the ledger and reloaded on the next start', () => withTmp(async (dir) => {
  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  const id = store.startCall({ rootId: 'root-1', tool: 'agy_consult', tier: 'plan', model: 'gemini-4-hydrogen' })
  store.finishCall(id, { status: 'ok', usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 80, thinking_tokens: 5 }, durationMs: 1234 })
  await store.flush()

  const text = readFileSync(join(dir, 'history.jsonl'), 'utf8')
  assert.match(text, /"rootId":"root-1"/)
  assert.match(text, /"durationMs":1234/)

  const reloaded = createDashboardStore({ storageDir: dir })
  const result = await reloaded.load()
  assert.equal(result.records, 1)
  const history = reloaded.historyOf('root-1')
  assert.equal(history.length, 1)
  assert.equal(history[0].usage.input, 100)
  assert.equal(history[0].usage.cached, 80)
}))

test('opening with no ledger is a normal first run, not an error', () => withTmp(async (dir) => {
  const store = createDashboardStore({ storageDir: dir })
  const result = await store.load()
  assert.equal(result.records, 0)
  assert.equal(store.recordCount, 0)
  assert.equal(existsSync(join(dir, 'history.jsonl')), false)
}))

test('a torn final line from a crash is skipped and the rest survives', () => withTmp(async (dir) => {
  // Exactly what a crash mid-append leaves behind.
  const good = { v: 1, id: 'call-1', rootId: 'root-1', status: 'ok' }
  writeFileSync(join(dir, 'history.jsonl'), `${JSON.stringify(good)}\n{"v":1,"id":"call-2","rootId":"ro`)
  const store = createDashboardStore({ storageDir: dir })
  const result = await store.load()
  assert.equal(result.records, 1)
  assert.equal(result.skipped, 1)
  assert.equal(store.historyOf('root-1').length, 1)
}))

test('a subagent session resolves to its task root', () => withTmp(async (dir) => {
  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  const id = store.startCall({ rootId: 'root-1', sessionId: 'child-9' })
  store.finishCall(id, { status: 'ok' })
  await store.flush()
  // The child session's history is the task's history, not its own.
  assert.equal(store.rootOf('child-9'), 'root-1')
  assert.equal(store.historyOf('child-9').length, 1)
}))

test('concurrent calls in different tasks all appear live, and the live one sorts first', () => withTmp(async (dir) => {
  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  const a = store.startCall({ rootId: 'root-a', tool: 'agy_consult' })
  store.finishCall(a, { status: 'ok' })
  const b = store.startCall({ rootId: 'root-b', tool: 'agy_review' })

  const snap = store.snapshot({ rootId: 'root-b' })
  assert.equal(snap.activeCalls.length, 1)
  assert.equal(snap.activeCalls[0].id, b)
  // root-b is running, so it leads even though root-a has a finished call.
  assert.equal(snap.tasks[0].rootId, 'root-b')

  store.finishCall(b, { status: 'ok' })
  assert.equal(store.historyOf('root-a').length, 1)
  assert.equal(store.historyOf('root-b').length, 1)
}))

test('the console ring is capped and keeps the tail', () => withTmp(async (dir) => {
  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  const id = store.startCall({ rootId: 'root-1' })
  for (let i = 0; i < 400; i += 1) store.pushConsole(id, `line ${i}`)
  const snap = store.snapshot({ rootId: 'root-1', consoleCallId: id })
  assert.equal(snap.console.lines.length, 200)
  assert.equal(snap.console.lines[199], 'line 399')
  assert.equal(snap.console.running, true)
}))

test('the ledger compacts when it grows past the cap, without losing the newest', () => withTmp(async (dir) => {
  // Pre-seed just over the cap: 2001 records.
  const lines = []
  for (let i = 0; i < 2001; i += 1) {
    lines.push(JSON.stringify({ v: 1, id: `call-${i}`, rootId: `root-${i % 5}`, status: 'ok', finishedAt: new Date(1700000000000 + i).toISOString() }))
  }
  writeFileSync(join(dir, 'history.jsonl'), `${lines.join('\n')}\n`)

  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  assert.equal(store.recordCount, 2001)

  // One more call triggers compaction.
  const id = store.startCall({ rootId: 'root-0' })
  store.finishCall(id, { status: 'ok' })
  await store.flush()
  // The flush resolves before compaction finishes, so poll briefly.
  const { setTimeout: sleep } = await import('node:timers/promises')
  for (let i = 0; i < 40 && store.recordCount > 1500; i += 1) await sleep(25)

  assert.ok(store.recordCount <= 1500, `expected compaction, got ${store.recordCount}`)
  // The newest record must survive: losing it would lose the call just made.
  assert.ok(store.historyOf('root-0').some(record => record.id === id))
  const onDisk = readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n')
  assert.ok(onDisk.length <= 1500, `disk still holds ${onDisk.length}`)
}))

test('a verdict can be attached after the call finished', () => withTmp(async (dir) => {
  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  const id = store.startCall({ rootId: 'root-1', tool: 'agy_review' })
  store.finishCall(id, { status: 'ok' })
  // agy_review resolves its verdict from structured output after runAgy returns.
  assert.equal(store.annotateCall(id, { verdict: 'pass' }), true)
  assert.equal(store.historyOf('root-1')[0].verdict, 'pass')
  assert.equal(store.annotateCall('does-not-exist', { verdict: 'fail' }), false)
}))

test('a failed call is recorded with its error rather than dropped', () => withTmp(async (dir) => {
  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  const id = store.startCall({ rootId: 'root-1' })
  store.markAttempt(id, 'stale conversation')
  store.finishCall(id, { status: 'error', error: 'agy exited with code 1' })
  const record = store.historyOf('root-1')[0]
  assert.equal(record.status, 'error')
  assert.equal(record.attempts, 2)
  assert.match(record.error, /exited with code 1/)
}))

test('the snapshot reports totals the tiles can use directly', () => withTmp(async (dir) => {
  const store = createDashboardStore({ storageDir: dir })
  await store.load()
  for (const usage of [{ input_tokens: 100, output_tokens: 10 }, { input_tokens: 50, output_tokens: 5 }]) {
    const id = store.startCall({ rootId: 'root-1' })
    store.finishCall(id, { status: 'ok', usage, durationMs: 100 })
  }
  const task = store.snapshot({ rootId: 'root-1' }).task
  assert.equal(task.totals.calls, 2)
  assert.equal(task.totals.input, 150)
  assert.equal(task.totals.output, 15)
  assert.equal(task.totals.durationMs, 200)
}))
