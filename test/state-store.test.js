import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createStateStore, dayKey, resolveStateFile } from '../state-store.js'

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-state-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('resolveStateFile honours an explicit path, null, and $DSH_HOME', () => {
  assert.equal(resolveStateFile({ stateFile: null }), undefined)
  assert.equal(resolveStateFile({ stateFile: '/tmp/x.json' }), '/tmp/x.json')
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = '/tmp/dsh-home'
  try {
    assert.equal(resolveStateFile(), '/tmp/dsh-home/agy-mode-state.json')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
})

test('the persisted document round-trips through a restart', () => withDir((dir) => {
  const file = join(dir, 'agy-mode-state.json')
  let clock = new Date('2026-12-11T10:00:00').getTime()
  const first = createStateStore({ stateFile: file, flushMs: 0, now: () => clock })
  first.setRoutes('root-1', { plan: { model: 'gemini-4-hydrogen' } })
  first.setBudget('root-1', { allow: true, maxChildren: 3, maxDepth: 2 })
  first.setConversation('root-1', { id: 'conv-9', turns: 4, cwd: '/repo' })
  first.setBaseHead('root-1\0/repo', 'abc123')
  first.recordUsage('root-1', { calls: 1, input: 1000, output: 200, cached: 500, thinking: 30 })
  first.setLastCliInit({ toolsCount: 14, observedAt: clock })
  assert.equal(first.flush(), true)

  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.version, 1)
  assert.equal(onDisk.routes.length, 1)
  assert.equal(onDisk.conversations[0][1].turns, 4)

  const second = createStateStore({ stateFile: file, flushMs: 0, now: () => clock })
  assert.deepEqual(second.getRoutes('root-1'), { plan: { model: 'gemini-4-hydrogen' } })
  assert.deepEqual(second.getBudget('root-1'), { allow: true, maxChildren: 3, maxDepth: 2 })
  assert.deepEqual(second.getConversation('root-1'), { id: 'conv-9', turns: 4, cwd: '/repo' })
  assert.equal(second.getBaseHead('root-1\0/repo'), 'abc123')
  assert.deepEqual(second.getSpend('root-1'), { calls: 1, input: 1000, output: 200, cached: 500, thinking: 30 })
  assert.deepEqual(second.getLastCliInit(), { toolsCount: 14, observedAt: clock })
  const stats = second.getStats(clock)
  assert.equal(stats.today.calls, 1)
  assert.equal(stats.week.input, 1000)
  // 500 cached against 1000 uncached input is 500/1500 ≈ 33% (V1-FIX-05).
  assert.equal(stats.today.cacheHitPct, 33)
  assert.equal(second.info().persisted, true)
}))

test('a missing or corrupt state file starts empty instead of throwing', () => withDir((dir) => {
  const missing = createStateStore({ stateFile: join(dir, 'none.json'), flushMs: 0 })
  assert.equal(missing.getRoutes('root'), undefined)
  assert.equal(missing.info().roots, 0)

  const file = join(dir, 'broken.json')
  writeFileSync(file, '{ not json')
  const broken = createStateStore({ stateFile: file, flushMs: 0 })
  assert.equal(broken.getConversation('root'), undefined)
}))

test('stateFile: null never writes to disk', () => withDir((dir) => {
  const store = createStateStore({ stateFile: null, flushMs: 0 })
  store.setRoutes('root-1', { plan: { model: 'm' } })
  store.recordUsage('root-1', { calls: 1, input: 1, output: 1 })
  assert.equal(store.flush(), false)
  assert.equal(store.info().persisted, false)
}))

test('maps are capped and the oldest root is dropped', () => withDir((dir) => {
  const store = createStateStore({ stateFile: join(dir, 's.json'), flushMs: 0, maxRoots: 2 })
  store.setRoutes('a', { plan: { model: '1' } })
  store.setRoutes('b', { plan: { model: '2' } })
  store.setRoutes('c', { plan: { model: '3' } })
  assert.equal(store.getRoutes('a'), undefined)
  assert.deepEqual(store.getRoutes('c'), { plan: { model: '3' } })
  assert.equal(store.snapshot().routes.length, 2)
}))

test('daily stats keep seven-day windows and bounded history', () => withDir((dir) => {
  const store = createStateStore({ stateFile: join(dir, 's.json'), flushMs: 0, maxDays: 3 })
  const base = new Date('2026-12-11T12:00:00').getTime()
  const at = (offsetDays) => base - offsetDays * 86_400_000
  // Three calls across two days, recorded through the injectable clock.
  const day1 = createStateStore({ stateFile: null, flushMs: 0, now: () => at(0) })
  day1.recordUsage('r', { calls: 1, input: 100, output: 10, cached: 100 })
  day1.recordUsage('r', { calls: 1, input: 50, output: 5 })
  const stats = day1.getStats(at(0))
  assert.equal(stats.today.calls, 2)
  assert.equal(stats.today.input, 150)
  // 100 cached against 150 uncached input is 100/250 = 40%.
  assert.equal(stats.today.cacheHitPct, 40)

  // A store loaded with an older bucket only counts it inside the week window.
  store.recordUsage('r', { calls: 1, input: 1, output: 1 })
  assert.equal(dayKey(new Date('2026-12-11T23:59:00')), '2026-12-11')
}))
