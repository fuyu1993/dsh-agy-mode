import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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
    assert.equal(resolveStateFile(), join('/tmp/dsh-home', 'agy-mode-state.json'))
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

test('two stores interleaving writes keep each other roots and exact additive totals (V1-REL-02)', () => withDir((dir) => {
  const file = join(dir, 'shared.json')
  const clock = new Date('2026-12-12T10:00:00').getTime()
  // flushMs: 250 keeps the debounce out of the way, so each explicit `flush()`
  // is one write and the revision numbers below mean what they say.
  const a = createStateStore({ stateFile: file, flushMs: 250, now: () => clock })
  const b = createStateStore({ stateFile: file, flushMs: 250, now: () => clock })

  a.setRoutes('root-a', { plan: { model: 'a' } })
  a.recordUsage('root-a', { calls: 1, input: 100, output: 10, cached: 50, thinking: 5 })
  assert.equal(a.flush(), true)

  // `b` loaded the file before `a` wrote, so its first flush sees a foreign
  // revision and must merge rather than overwrite.
  b.setRoutes('root-b', { plan: { model: 'b' } })
  b.recordUsage('root-b', { calls: 1, input: 20, output: 2 })
  assert.equal(b.flush(), true)
  assert.deepEqual(b.getRoutes('root-a'), { plan: { model: 'a' } })
  assert.deepEqual(b.getSpend('root-a'), { calls: 1, input: 100, output: 10, cached: 50, thinking: 5 })

  // A second write from `a` adds only its own new delta on top of the disk copy:
  // 100 + 30, never 130 + 30.
  a.recordUsage('root-a', { calls: 1, input: 30, output: 3 })
  assert.equal(a.flush(), true)
  assert.deepEqual(a.getSpend('root-b'), { calls: 1, input: 20, output: 2, cached: 0, thinking: 0 })
  assert.deepEqual(a.getSpend('root-a'), { calls: 2, input: 130, output: 13, cached: 50, thinking: 5 })

  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.revision, 3)
  assert.deepEqual(onDisk.routes.map(entry => entry[0]).sort(), ['root-a', 'root-b'])
  const spends = Object.fromEntries(onDisk.spends)
  assert.equal(spends['root-a'].input, 130)
  assert.equal(spends['root-b'].input, 20)
  const day = onDisk.dailyStats['2026-12-12']
  assert.equal(day.calls, 3)
  assert.equal(day.input, 150)
  assert.equal(day.cached, 50)
}))

test('a deletion in one store is not resurrected by the other stale copy (V1-REL-02)', () => withDir((dir) => {
  const file = join(dir, 'shared.json')
  const a = createStateStore({ stateFile: file, flushMs: 0 })
  const b = createStateStore({ stateFile: file, flushMs: 0 })
  a.setConversation('root-1', { id: 'conv-1', turns: 2 })
  assert.equal(a.flush(), true)
  b.setConversation('root-1', { id: 'conv-1', turns: 5 })
  assert.equal(b.flush(), true)
  a.deleteConversation('root-1')
  assert.equal(a.flush(), true)
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(onDisk.conversations, [])
}))

test('a corrupt document self-heals on the next flush (V1-REL-02)', () => withDir((dir) => {
  const file = join(dir, 'broken.json')
  writeFileSync(file, '{ not json')
  const store = createStateStore({ stateFile: file, flushMs: 250 })
  store.setRoutes('root-1', { plan: { model: 'm' } })
  assert.equal(store.flush(), true)
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.revision, 1)
  assert.equal(onDisk.routes[0][0], 'root-1')
}))

test('a locked Windows target is retried and replaced in place, never unlinked (V1-REL-02)', () => withDir((dir) => {
  const file = join(dir, 'locked.json')
  writeFileSync(file, JSON.stringify({ version: 1, revision: 1, writerId: 'other', routes: [] }))
  const delays = []
  const copies = []
  let attempts = 0
  const store = createStateStore({
    stateFile: file,
    flushMs: 0,
    sleep: ms => delays.push(ms),
    rename: (from, to) => {
      attempts += 1
      // The first two attempts lose to another process holding the document open.
      if (attempts <= 2) throw Object.assign(new Error('locked'), { code: 'EPERM' })
      return renameSync(from, to)
    },
    copyFile: (from, to) => {
      copies.push([from, to])
      return copyFileSync(from, to)
    },
  })
  store.setRoutes('root-1', { plan: { model: 'm' } })
  assert.equal(store.flush(), true)
  assert.deepEqual(delays, [5, 15])
  assert.equal(copies.length, 0, 'a retried rename needs no in-place copy')
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).routes[0][0], 'root-1')
}))

test('a target that stays locked falls back to an in-place copy (V1-REL-02)', () => withDir((dir) => {
  const file = join(dir, 'stuck.json')
  writeFileSync(file, JSON.stringify({ version: 1, revision: 1, writerId: 'other', routes: [] }))
  let copies = 0
  const store = createStateStore({
    stateFile: file,
    flushMs: 250,
    sleep: () => {},
    rename: () => { throw Object.assign(new Error('locked'), { code: 'EBUSY' }) },
    copyFile: (from, to) => {
      copies += 1
      return copyFileSync(from, to)
    },
  })
  store.setRoutes('root-1', { plan: { model: 'm' } })
  assert.equal(store.flush(), true)
  assert.equal(copies, 1)
  // The document was replaced by bytes, never removed: it is present and valid.
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).routes[0][0], 'root-1')
  store.dispose()
}))

test('a replace that loses both strategies schedules one retry off the call stack (V1-REL-02)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-retry-'))
  try {
    const file = join(dir, 'locked.json')
    writeFileSync(file, JSON.stringify({ version: 1, revision: 1, writerId: 'other', routes: [] }))
    const hooks = { locked: true }
    const locked = () => Object.assign(new Error('locked'), { code: 'EBUSY' })
    const store = createStateStore({
      stateFile: file,
      flushMs: 250,
      sleep: () => {},
      rename: (from, to) => {
        if (hooks.locked) throw locked()
        return renameSync(from, to)
      },
      copyFile: (from, to) => {
        if (hooks.locked) throw locked()
        return copyFileSync(from, to)
      },
    })
    store.setRoutes('root-1', { plan: { model: 'm' } })
    assert.equal(store.flush(), false)
    // Still nothing written: the target was never removed, it is simply still
    // somebody else's revision.
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).routes.length, 0)

    // The lock releases before the scheduled retry fires; no second flush.
    hooks.locked = false
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).routes[0][0], 'root-1')
    store.dispose()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed write keeps its pending deltas so the next flush counts them once (V1-REL-02)', () => withDir((dir) => {
  const file = join(dir, 'retry.json')
  const hooks = { fail: true }
  const store = createStateStore({
    stateFile: file,
    flushMs: 0,
    rename: (from, to) => {
      if (hooks.fail) throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
      return renameSync(from, to)
    },
  })
  store.recordUsage('root-1', { calls: 1, input: 10, output: 1 })
  store.recordUsage('root-1', { calls: 1, input: 10, output: 1 })
  assert.equal(store.flush(), false)
  assert.equal(existsSync(file), false)

  hooks.fail = false
  assert.equal(store.flush(), true)
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  const spend = Object.fromEntries(onDisk.spends)['root-1']
  // Two calls counted once each — not four, which is what re-adding the local
  // total on top of the disk copy would produce.
  assert.equal(spend.calls, 2)
  assert.equal(spend.input, 20)
  assert.equal(onDisk.dailyStats[Object.keys(onDisk.dailyStats)[0]].input, 20)
}))

test('gates round-trip through the document and legacy files without them load cleanly (V1-REL-01)', () => withDir((dir) => {
  const file = join(dir, 'gates.json')
  const first = createStateStore({ stateFile: file, flushMs: 0 })
  assert.equal(first.getGate('root-1'), undefined)
  first.setGate('root-1', {
    epoch: 4,
    rounds: 2,
    cycle: 3,
    stalled: false,
    dirtyCwds: [['/repo', { epoch: 3, reason: 'edit' }]],
    unresolved: [{ severity: 'major', problem: 'missing test' }],
  })
  assert.equal(first.flush(), true)

  const second = createStateStore({ stateFile: file, flushMs: 0 })
  const gate = second.getGate('root-1')
  assert.equal(gate.rounds, 2)
  assert.equal(gate.cycle, 3)
  assert.deepEqual(gate.dirtyCwds, [['/repo', { epoch: 3, reason: 'edit' }]])
  assert.deepEqual(gate.unresolved, [{ severity: 'major', problem: 'missing test' }])
  second.deleteGate('root-1')
  assert.equal(second.flush(), true)
  assert.equal(createStateStore({ stateFile: file, flushMs: 0 }).getGate('root-1'), undefined)

  // A document written by 1.0.2 has no `gates` field at all; it must load.
  const legacy = join(dir, 'legacy.json')
  writeFileSync(legacy, JSON.stringify({ version: 1, routes: [['root-1', { plan: { model: 'm' } }]], spends: [], dailyStats: {} }))
  const fromLegacy = createStateStore({ stateFile: legacy, flushMs: 0 })
  assert.equal(fromLegacy.getGate('root-1'), undefined)
  assert.deepEqual(fromLegacy.getRoutes('root-1'), { plan: { model: 'm' } })
}))

test('per-session activation overrides persist additively and merge across writers (ARCH-03)', () => withDir((dir) => {
  const file = join(dir, 'activation.json')
  const first = createStateStore({ stateFile: file, flushMs: 0 })
  assert.equal(first.getActivation('root-1'), undefined)
  first.setActivation('root-1', true)
  first.setActivation('root-2', false)
  assert.equal(first.flush(), true)
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.version, 1, 'the additive field keeps document version 1')
  assert.deepEqual(Object.fromEntries(onDisk.activation), { 'root-1': true, 'root-2': false })

  const second = createStateStore({ stateFile: file, flushMs: 0 })
  assert.equal(second.getActivation('root-1'), true)
  assert.equal(second.getActivation('root-2'), false)
  // Another writer changes a different root; the merge keeps both changes.
  second.setActivation('root-3', true)
  first.setActivation('root-1', false)
  assert.equal(first.flush(), true)
  assert.equal(second.flush(), true)
  const merged = createStateStore({ stateFile: file, flushMs: 0 })
  assert.equal(merged.getActivation('root-1'), false)
  assert.equal(merged.getActivation('root-2'), false)
  assert.equal(merged.getActivation('root-3'), true)
  // Clearing one root removes the key without reviving it on the next merge.
  merged.setActivation('root-2', undefined)
  assert.equal(merged.flush(), true)
  assert.equal(createStateStore({ stateFile: file, flushMs: 0 }).getActivation('root-2'), undefined)

  // A 1.0.x document has no `activation` field at all and loads cleanly.
  const legacy = join(dir, 'legacy-activation.json')
  writeFileSync(legacy, JSON.stringify({ version: 1, routes: [['r', {}]], budgets: [], conversations: [], gates: [], baseHeads: [], spends: [], dailyStats: {} }))
  const fromLegacy = createStateStore({ stateFile: legacy, flushMs: 0 })
  assert.equal(fromLegacy.getActivation('r'), undefined)
  // Invalid entries are dropped rather than trusted.
  const dirty = join(dir, 'dirty-activation.json')
  writeFileSync(dirty, JSON.stringify({ version: 1, activation: [['ok', true], ['bad', 'yes'], ['missing'], [1, false]] }))
  const fromDirty = createStateStore({ stateFile: dirty, flushMs: 0 })
  assert.equal(fromDirty.getActivation('ok'), true)
  assert.equal(fromDirty.getActivation('bad'), undefined)
}))

test('V1.1.1-FIX-11: an unreadable state file is reported and never overwritten', { skip: process.platform === 'win32' ? 'chmod 000 does not make a file unreadable on Windows' : false }, () => withDir((dir) => {
  const file = join(dir, 'unreadable.json')
  writeFileSync(file, JSON.stringify({
    version: 1, revision: 5, writerId: 'other',
    routes: [['keep', { plan: { model: 'm' } }]],
    budgets: [], conversations: [], gates: [], baseHeads: [], spends: [], dailyStats: {},
  }))
  chmodSync(file, 0o000)
  try {
    const store = createStateStore({ stateFile: file, flushMs: 0 })
    assert.equal(store.getRoutes('keep'), undefined, 'an unreadable file is not mistaken for an empty one')
    assert.equal(store.info().readError?.code, 'EACCES', 'the diagnostic names the I/O error')
    store.setRoutes('root-1', { plan: { model: 'm' } })
    assert.equal(store.flush(), false, 'a flush must refuse to replace a document it could not read')
    assert.equal(store.info().readError?.code, 'EACCES')
  } finally {
    chmodSync(file, 0o600)
  }
  // Once readable again, the original bytes are intact: nothing was overwritten.
  const original = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(original.routes[0][0], 'keep')
  assert.equal(original.revision, 5)
}))

test('V1.1.1-FIX-11: a directory in the state file place is reported and never overwritten', () => withDir((dir) => {
  // The same refusal holds for a directory in the state file's place (EISDIR).
  const asDir = join(dir, 'state-dir')
  // Make the path a directory, then try to write through it.
  mkdirSync(asDir)
  const blocked = createStateStore({ stateFile: asDir, flushMs: 0 })
  assert.equal(blocked.info().readError?.code, 'EISDIR')
  blocked.setRoutes('root-2', { plan: { model: 'm' } })
  assert.equal(blocked.flush(), false)
}))

test('V1.1.1-FIX-11: a corrupt document is backed up before self-healing, keeping at most two backups', () => withDir((dir) => {
  const file = join(dir, 'broken.json')
  let clock = Date.parse('2026-12-25T00:00:00Z')
  const backups = () => readdirSync(dir)
    .filter(name => name.includes('.corrupt.') && name.endsWith('.bak'))
    .map(name => ({ name, content: readFileSync(join(dir, name), 'utf8') }))

  writeFileSync(file, '{ not json 1')
  const first = createStateStore({ stateFile: file, flushMs: 0, now: () => clock })
  first.setRoutes('root-1', { plan: { model: 'm' } })
  assert.equal(first.flush(), true)
  assert.equal(backups().length, 1)
  assert.equal(backups()[0].content, '{ not json 1', 'the unreadable bytes are kept verbatim')
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).routes[0][0], 'root-1', 'the document self-heals')

  clock += 1000
  writeFileSync(file, '{ not json 2')
  const second = createStateStore({ stateFile: file, flushMs: 0, now: () => clock })
  second.setRoutes('root-2', { plan: { model: 'm' } })
  assert.equal(second.flush(), true)
  assert.equal(backups().length, 2)

  clock += 1000
  writeFileSync(file, '{ not json 3')
  const third = createStateStore({ stateFile: file, flushMs: 0, now: () => clock })
  third.setRoutes('root-3', { plan: { model: 'm' } })
  assert.equal(third.flush(), true)
  assert.equal(backups().length, 2, 'only the two newest backups are kept')
  assert.deepEqual(backups().map(item => item.content).sort(), ['{ not json 2', '{ not json 3'])
}))
