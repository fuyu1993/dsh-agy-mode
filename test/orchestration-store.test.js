import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_CALLS,
  MAX_GATE_DIRS,
  MAX_REVIEWS,
  createOrchestrationStore,
  normalizeFindings,
  reviveGate,
  serializeGate,
  snapshotGate,
} from '../orchestration-store.js'
import { createRuntimeState } from '../config-runtime.js'

test('beginCall marks the task running and endCall closes exactly one call', () => {
  let clock = 1_000
  const store = createOrchestrationStore({ now: () => clock, nextId: () => 'call-1' })
  const id = store.beginCall('root-1', { tier: 'plan', mode: 'plan', model: 'gemini-4-hydrogen', effort: 'high' })

  assert.equal(id, 'call-1')
  let record = store.getRecord('root-1')
  assert.equal(record.sessionId, 'root-1')
  assert.equal(record.calls.length, 1)
  assert.equal(record.calls[0].state, 'running')
  assert.equal(record.calls[0].model, 'gemini-4-hydrogen')
  assert.equal(record.live.status, 'running')
  assert.equal(record.live.tier, 'plan')

  clock = 5_500
  store.endCall('root-1', id, { ok: true, tokens: { input: 10, output: 2 }, conversationTurns: 1 })
  record = store.getRecord('root-1')
  assert.equal(record.calls[0].state, 'done')
  assert.equal(record.calls[0].ms, 4_500)
  assert.deepEqual(record.calls[0].tokens, { input: 10, output: 2 })
  assert.equal(record.live.status, 'idle')
  assert.equal(record.live.callId, 'call-1')
})

test('a failing call is recorded with its error and still clears the live marker', () => {
  const store = createOrchestrationStore({ now: () => 10, nextId: () => 'call-x' })
  const id = store.beginCall('root-1', { tier: 'review', mode: 'review' })
  store.endCall('root-1', id, { ok: false, error: 'agy exited with code 2\n  detail line' })

  const record = store.getRecord('root-1')
  assert.equal(record.calls[0].state, 'error')
  assert.match(record.calls[0].error, /^agy exited with code 2 detail line$/)
  assert.equal(record.live.status, 'idle')
})

test('a finishing call never reports a queued sibling as idle', () => {
  const store = createOrchestrationStore({ nextId: (() => { let n = 0; return () => `c${++n}` })() })
  const first = store.beginCall('root-1', { tier: 'plan', mode: 'plan' })
  const second = store.beginCall('root-1', { tier: 'review', mode: 'review' })
  store.endCall('root-1', first, { ok: true })

  // The second call still owns the live marker, so the task is still running.
  assert.equal(store.getRecord('root-1').live.status, 'running')
  store.endCall('root-1', second, { ok: true })
  assert.equal(store.getRecord('root-1').live.status, 'idle')
})

test('cancelling the queued call hands the live marker back to the running one', () => {
  const store = createOrchestrationStore({ nextId: (() => { let n = 0; return () => `c${++n}` })() })
  const first = store.beginCall('root-1', { tier: 'plan', mode: 'plan' })
  const second = store.beginCall('root-1', { tier: 'review', mode: 'review' })

  // `beginCall` pointed the marker at the queued call; cancelling that call must
  // not make the task look idle while the first one is still working.
  store.endCall('root-1', second, { ok: false, error: 'interrupted' })
  let record = store.getRecord('root-1')
  assert.equal(record.live.status, 'running')
  assert.equal(record.live.callId, first)

  store.endCall('root-1', first, { ok: true })
  record = store.getRecord('root-1')
  assert.equal(record.live.status, 'idle')
  assert.equal(record.live.callId, first)
})

test('recordPlan keeps the newest text and drops an empty answer', () => {
  const store = createOrchestrationStore()
  store.recordPlan('root-1', { text: '   ' })
  assert.equal(store.getRecord('root-1'), undefined)

  store.recordPlan('root-1', { text: 'Step 1\nStep 2', model: 'gemini-4-hydrogen' })
  const plan = store.getRecord('root-1').plan
  assert.equal(plan.text, 'Step 1\nStep 2')
  assert.equal(plan.model, 'gemini-4-hydrogen')

  const long = 'x'.repeat(20_000)
  store.recordPlan('root-1', { text: long })
  const clipped = store.getRecord('root-1').plan.text
  assert.ok(clipped.length < long.length)
  assert.match(clipped, /\[truncated\]$/)
})

test('recordReview normalizes findings and keeps the newest rounds', () => {
  const store = createOrchestrationStore({ maxReviews: 3 })
  for (let round = 1; round <= 5; round += 1) {
    store.recordReview('root-1', {
      verdict: round === 5 ? 'pass' : 'fail',
      summary: `round ${round}`,
      findings: [
        { severity: 'blocker', problem: 'boom', file: 'src/a.js', line: 3, fix: 'guard it' },
        { severity: 'not-a-severity', problem: 'odd' },
        { problem: '' },
      ],
      round,
    })
  }
  const reviews = store.getRecord('root-1').reviews
  assert.equal(reviews.length, 3)
  assert.equal(reviews[2].round, 5)
  assert.equal(reviews[2].verdict, 'pass')
  assert.equal(reviews[0].findings.length, 2)
  assert.equal(reviews[0].findings[0].severity, 'blocker')
  // A severity outside the vocabulary degrades to `major` rather than leaking.
  assert.equal(reviews[0].findings[1].severity, 'major')
})

test('a pass with notes keeps the notes flag, a clean pass does not', () => {
  const store = createOrchestrationStore()
  store.recordReview('root-1', { verdict: 'pass', notes: true, summary: 'ok', findings: [{ severity: 'minor', problem: 'nudge' }] })
  store.recordReview('root-1', { verdict: 'pass', summary: 'clean', findings: [] })
  const reviews = store.getRecord('root-1').reviews
  assert.equal(reviews[0].notes, true)
  assert.equal('notes' in reviews[1], false)
})

test('the call trail is capped while the newest entries survive', () => {
  const store = createOrchestrationStore({ maxCalls: 3 })
  for (let index = 1; index <= MAX_CALLS; index += 1) {
    const id = store.beginCall('root-1', { tier: 'consult', mode: 'quick' })
    store.endCall('root-1', id, { ok: true })
  }
  const calls = store.getRecord('root-1').calls
  assert.equal(calls.length, 3)
  assert.equal(calls[2].state, 'done')
})

test('a cap of one keeps exactly one entry', () => {
  const store = createOrchestrationStore({ maxCalls: 1 })
  const first = store.beginCall('root-1', { tier: 'plan', mode: 'plan' })
  store.endCall('root-1', first, { ok: true })
  const second = store.beginCall('root-1', { tier: 'review', mode: 'review' })
  store.endCall('root-1', second, { ok: true })
  assert.equal(store.getRecord('root-1').calls.length, 1)
  assert.equal(store.getRecord('root-1').calls[0].id, second)
})

test('review history is capped independently of the call cap', () => {
  const store = createOrchestrationStore()
  const reviews = []
  for (let index = 0; index < MAX_REVIEWS + 5; index += 1) {
    store.recordReview('root-1', { verdict: 'pass', summary: `r${index}`, findings: [] })
    reviews.push(index)
  }
  assert.equal(store.getRecord('root-1').reviews.length, MAX_REVIEWS)
  assert.match(store.getRecord('root-1').reviews.at(-1).summary, /r28$/)
})

test('task roots are bounded: the oldest record is evicted', () => {
  const store = createOrchestrationStore({ maxRoots: 2 })
  store.patchRecord('a', { usage: { calls: 1 } })
  store.patchRecord('b', { usage: { calls: 1 } })
  store.patchRecord('c', { usage: { calls: 1 } })
  assert.equal(store.getRecord('a'), undefined)
  assert.ok(store.getRecord('b'))
  assert.ok(store.getRecord('c'))
})

test('syncRoot copies only the fields it owns and leaves the rest alone', () => {
  const store = createOrchestrationStore()
  store.syncRoot('root-1', {
    gate: { state: 'dirty', dirty: 1 },
    usage: { calls: 2, input: 10 },
    budget: { allow: false, maxChildren: 0, maxDepth: 0 },
    maxRounds: 3,
    requireReview: false,
    unexpected: 'ignored',
  })
  const record = store.getRecord('root-1')
  assert.equal(record.gate.state, 'dirty')
  assert.equal(record.usage.calls, 2)
  assert.equal(record.budget.allow, false)
  assert.equal(record.maxRounds, 3)
  assert.equal(record.requireReview, false)
  assert.equal('unexpected' in record, false)
})

test('mutating a returned record never leaks into the stored one', () => {
  const store = createOrchestrationStore()
  store.patchRecord('root-1', { usage: { calls: 1 } })
  const record = store.getRecord('root-1')
  record.usage.calls = 99
  record.calls = [{ hijacked: true }]
  assert.equal(store.getRecord('root-1').usage.calls, 1)
  assert.equal(store.getRecord('root-1').calls, undefined)
})

test('an unknown or empty task id is a no-op instead of a throw', () => {
  const store = createOrchestrationStore()
  assert.equal(store.getRecord(''), undefined)
  assert.equal(store.getRecord(undefined), undefined)
  assert.equal(store.patchRecord(undefined, { usage: {} }), undefined)
  store.endCall('missing', 'nope', { ok: true })
  store.recordReview('', { verdict: 'pass' })
  store.recordPlan(undefined, { text: 'x' })
  store.clearRecord('')
  assert.equal(store.getRecord('missing'), undefined)
})

test('snapshotGate summarizes each gate state', () => {
  const dirtyGate = () => ({
    dirtyCwds: new Map([['/repo', { epoch: 2, reason: 'edit' }]]),
    epoch: 2,
    unresolved: undefined,
    rounds: 0,
    nudgedTurn: undefined,
    stalled: false,
    findings: undefined,
    reviews: 0,
  })

  assert.equal(snapshotGate(dirtyGate(), { maxRounds: 3, requireReview: true }).state, 'dirty')
  assert.equal(snapshotGate({ ...dirtyGate(), dirtyCwds: new Map() }).state, 'clean')

  const reviewing = snapshotGate({ ...dirtyGate(), dirtyCwds: new Map(), reviews: 1 })
  assert.equal(reviewing.state, 'reviewing')
  assert.equal(reviewing.reviewing, 1)

  const failing = snapshotGate({
    ...dirtyGate(),
    unresolved: [{ severity: 'blocker', problem: 'bad' }],
    rounds: 2,
  }, { maxRounds: 3 })
  assert.equal(failing.state, 'fail')
  assert.equal(failing.rounds, 2)
  assert.equal(failing.maxRounds, 3)
  assert.equal(failing.unresolved.length, 1)

  const stalled = snapshotGate({ ...dirtyGate(), stalled: true, unresolved: [{ severity: 'major', problem: 'x' }] })
  assert.equal(stalled.state, 'stalled')

  assert.equal(snapshotGate(undefined), undefined)
})

test('normalizeFindings drops malformed entries and caps the list', () => {
  const findings = normalizeFindings([
    null,
    { severity: 'major', problem: 'kept' },
    { severity: 'minor', problem: 'x'.repeat(2_000) },
    ...Array.from({ length: 20 }, () => ({ severity: 'nit', problem: 'noise' })),
  ], 4)
  assert.equal(findings.length, 4)
  assert.equal(findings[0].problem, 'kept')
  assert.ok(findings[1].problem.length <= 401)
  assert.deepEqual(normalizeFindings(undefined), [])
})

test('two stores are independent, and createRuntimeState exposes the API', () => {
  const one = createOrchestrationStore()
  const two = createOrchestrationStore()
  one.patchRecord('root-1', { usage: { calls: 1 } })
  assert.equal(two.getRecord('root-1'), undefined)

  const runtime = createRuntimeState()
  for (const name of ['beginCall', 'endCall', 'recordPlan', 'recordReview', 'syncRoot', 'getRecord', 'clearRecord']) {
    assert.equal(typeof runtime[name], 'function', name)
  }
  // The route/budget overrides keep their own surface beside the record.
  runtime.setRoutes('root-1', { plan: { model: 'm' } })
  assert.deepEqual(runtime.getRoutes('root-1'), { plan: { model: 'm' } })
})

test('recordReview persists the acceptance cycle alongside the round', () => {
  const store = createOrchestrationStore()
  store.recordReview('root-1', { verdict: 'fail', summary: 'no', findings: [], round: 2, cycle: 3 })
  const [review] = store.getRecord('root-1').reviews
  assert.equal(review.round, 2)
  assert.equal(review.cycle, 3)
})

test('every record write bumps the revision so a polling panel can use 304s', () => {
  const store = createOrchestrationStore()
  store.beginCall('root-1', { tier: 'plan', mode: 'plan' })
  const first = store.getRecord('root-1')
  // `beginCall` writes twice (the call entry, then the live marker).
  assert.equal(first.revision, 2)
  store.recordPlan('root-1', { text: 'Step 1' })
  const second = store.getRecord('root-1')
  assert.equal(second.revision, 3)
  assert.ok(second.revision > first.revision)
})

test('updateCallActivity publishes the latest step on the call and the live marker', () => {
  const store = createOrchestrationStore({
    now: () => 1_000,
    nextId: (() => { let n = 0; return () => `call-${++n}` })(),
  })
  const id = store.beginCall('root-1', { tier: 'review', mode: 'review' })
  store.updateCallActivity('root-1', id, { index: 3, state: 'ACTIVE', type: 'agent_response', text: 'reading src/app.js' })

  let record = store.getRecord('root-1')
  assert.deepEqual(record.live.activity, {
    at: 1_000,
    index: 3,
    state: 'ACTIVE',
    type: 'agent_response',
    text: 'reading src/app.js',
  })
  assert.equal(record.calls[0].activity.type, 'agent_response')

  // A queued sibling must not overwrite what the live marker says the task is doing.
  const second = store.beginCall('root-1', { tier: 'consult', mode: 'quick' })
  store.updateCallActivity('root-1', id, { index: 4, state: 'DONE', type: 'agent_response' })
  record = store.getRecord('root-1')
  assert.equal(record.live.callId, second)
  assert.equal(record.live.activity, undefined)
  assert.equal(record.calls.find(call => call.id === id).activity.index, 4)

  // A runaway delta is clipped rather than stored whole.
  store.updateCallActivity('root-1', second, { text: 'x'.repeat(1_000) })
  assert.ok(store.getRecord('root-1').calls.find(call => call.id === second).activity.text.length <= 161)
})

test('an accepted gate reads as accepted, and a new change outranks it', () => {
  const clean = snapshotGate({
    dirtyCwds: new Map(),
    epoch: 3,
    rounds: 0,
    stalled: false,
    reviews: 0,
    unresolved: undefined,
    accepted: { at: 1_234, reason: 'shipping the rest later' },
  })
  assert.equal(clean.state, 'accepted')
  assert.equal(clean.accepted.reason, 'shipping the rest later')

  // Acceptance is only meaningful while nothing is outstanding: a stale record
  // must not launder a later change as if it were accepted.
  const dirty = snapshotGate({
    dirtyCwds: new Map([['/repo', { epoch: 4 }]]),
    epoch: 4,
    rounds: 0,
    stalled: false,
    reviews: 0,
    unresolved: undefined,
    accepted: { at: 1_234, reason: 'stale' },
  })
  assert.equal(dirty.state, 'dirty')
  assert.equal(dirty.accepted, undefined)
})

test('a review records the preflight that gated it', () => {
  const store = createOrchestrationStore()
  store.recordReview('root-1', {
    verdict: 'pass',
    summary: 'fine',
    findings: [],
    preflight: { command: 'npm test', ms: 2_400 },
  })
  const review = store.getRecord('root-1').reviews[0]
  assert.deepEqual(review.preflight, { command: 'npm test', ms: 2_400 })
})

test('a queued sibling ending hands the live marker back with its activity', () => {
  const store = createOrchestrationStore({ nextId: (() => { let n = 0; return () => `c${++n}` })() })
  const first = store.beginCall('root-1', { tier: 'review', mode: 'review' })
  store.updateCallActivity('root-1', first, { index: 3, state: 'ACTIVE', type: 'tool_call', text: 'pnpm test' })
  const second = store.beginCall('root-1', { tier: 'consult', mode: 'quick' })

  store.endCall('root-1', second, { ok: true })
  const live = store.getRecord('root-1').live
  assert.equal(live.status, 'running')
  assert.equal(live.callId, first)
  assert.equal(live.activity.text, 'pnpm test')
})

test('recordPlan keeps the newest five versions for the panel trail', () => {
  const store = createOrchestrationStore({ maxReviews: 3 })
  for (let round = 1; round <= 6; round += 1) {
    store.recordPlan('root-1', { text: `plan ${round}`, model: 'm', effort: 'high' })
  }
  const record = store.getRecord('root-1')
  assert.equal(record.plan.version, 6)
  assert.equal(record.plan.text, 'plan 6')
  assert.equal(record.planHistory.length, 5)
  assert.deepEqual(record.planHistory.map(entry => entry.version), [2, 3, 4, 5, 6])
  assert.equal(record.planHistory.at(-1).text, 'plan 6')
})

test('a review keeps the adaptive-routing decision that produced it', () => {
  const store = createOrchestrationStore()
  store.recordReview('root-1', {
    verdict: 'pass',
    summary: 'fine',
    findings: [],
    adaptive: { reason: 'docs-only', tier: 'consult', lines: 4 },
  })
  assert.deepEqual(store.getRecord('root-1').reviews[0].adaptive, {
    reason: 'docs-only',
    tier: 'consult',
    lines: 4,
  })
})

test('serializeGate keeps the durable half and drops in-flight and nudge state (V1-REL-01)', () => {
  const gate = {
    dirtyCwds: new Map([
      ['/repo', { epoch: 3, reason: 'edit' }],
      ['/repo/packages/a', { epoch: 4, reason: 'shell' }],
    ]),
    epoch: 4,
    rounds: 2,
    cycle: 3,
    nudgedTurn: 7,
    stalled: false,
    reviews: 1,
    unresolved: [{ severity: 'blocker', problem: 'x'.repeat(900), file: 'a.js', line: 2 }],
    findings: [{ severity: 'minor', problem: 'nit' }],
    accepted: { at: 1_000, reason: 'shipped' },
  }
  const persisted = serializeGate(gate)
  assert.deepEqual(persisted.dirtyCwds.map(entry => entry[0]), ['/repo', '/repo/packages/a'])
  assert.equal(persisted.rounds, 2)
  assert.equal(persisted.cycle, 3)
  assert.equal(persisted.stalled, false)
  assert.equal(persisted.epoch, 4)
  assert.equal('reviews' in persisted, false)
  assert.equal('nudgedTurn' in persisted, false)
  // The finding text is bounded, so a runaway description cannot bloat the file.
  assert.ok(persisted.unresolved[0].problem.length <= 401)
  assert.deepEqual(persisted.accepted, { at: 1_000, reason: 'shipped' })

  const revived = reviveGate(persisted)
  assert.ok(revived.dirtyCwds instanceof Map)
  assert.equal(revived.dirtyCwds.size, 2)
  // A fresh process has nothing in flight and nothing nudged.
  assert.equal(revived.reviews, 0)
  assert.equal(revived.nudgedTurn, undefined)
  assert.equal(revived.unresolved[0].severity, 'blocker')
  assert.equal(revived.findings[0].problem, 'nit')
  // And the summary the panel reads still says the gate is shut.
  const summary = snapshotGate(revived, { maxRounds: 3, requireReview: true })
  assert.equal(summary.state, 'fail')
  assert.equal(summary.rounds, 2)
  assert.equal(summary.unresolved.length, 1)
})

test('syncRoot bounds the published repo policy and lets null clear it (V1-UX-03)', () => {
  const store = createOrchestrationStore()
  store.syncRoot('root-1', {
    repoPolicy: {
      status: 'trusted',
      present: true,
      fields: Array.from({ length: 12 }, (_, index) => `f${index}`),
      warnings: Array.from({ length: 9 }, (_, index) => `warning ${index}`),
      ignoredPaths: -3,
    },
  })
  const record = store.getRecord('root-1')
  // The config route and the doctor read this copy directly, so the caps must
  // hold at write time, not only when the panel snapshot is assembled.
  assert.equal(record.repoPolicy.fields.length, 8)
  assert.equal(record.repoPolicy.warnings.length, 6)
  assert.equal(record.repoPolicy.ignoredPaths, 0)
  assert.equal(record.repoPolicy.status, 'trusted')

  store.syncRoot('root-1', { repoPolicy: null })
  assert.equal(store.getRecord('root-1').repoPolicy, null)
})

test('reviveGate tolerates a truncated or foreign document entry (V1-REL-01)', () => {
  assert.equal(reviveGate(undefined), undefined)
  assert.equal(reviveGate(null), undefined)
  const revived = reviveGate({ dirtyCwds: [['/repo', {}], 'nonsense', , ['/other', { epoch: 'x' }]], rounds: -4, cycle: 0 })
  // Two well-formed pairs survive; the string and the hole are dropped.
  assert.equal(revived.dirtyCwds.size, 2)
  assert.equal(revived.dirtyCwds.get('/other').epoch, 0)
  assert.equal(revived.rounds, 0)
  assert.equal(revived.cycle, 1)
  assert.equal(revived.unresolved, undefined)
  assert.equal(snapshotGate(revived).state, 'dirty')
})

test('V1.1.1-FIX-06: per-directory gate state survives serialize/revive and aggregates', () => {
  const gate = {
    dirtyCwds: new Map([['/a', { epoch: 2, reason: 'edit' }], ['/b', { epoch: 4, reason: 'shell' }]]),
    dirs: new Map([
      ['/a', { epoch: 2, unresolved: [{ severity: 'blocker', problem: 'A is broken' }], rounds: 2, cycle: 2, stale: false }],
      ['/b', { epoch: 4, findings: [{ severity: 'minor', problem: 'note' }], rounds: 1, cycle: 1, stale: false }],
    ]),
    epoch: 4,
    unresolved: [{ severity: 'blocker', problem: 'A is broken' }],
    findings: [{ severity: 'minor', problem: 'note' }],
    rounds: 2,
    cycle: 2,
    nudgedTurn: 4,
    stalled: false,
    reviews: 1,
  }
  const persisted = serializeGate(gate)
  assert.equal(persisted.dirs.length, 2)
  assert.equal(persisted.dirs.find(entry => entry[0] === '/a')[1].unresolved[0].problem, 'A is broken')
  assert.equal('nudgedTurn' in persisted, false)

  const revived = reviveGate(persisted)
  assert.ok(revived.dirs instanceof Map)
  assert.equal(revived.dirs.get('/a').rounds, 2)
  assert.equal(revived.dirs.get('/a').cycle, 2)
  assert.equal(revived.dirs.get('/a').unresolved[0].severity, 'blocker')
  assert.equal(revived.dirs.get('/b').rounds, 1)
  assert.equal(revived.findings[0].problem, 'note')
  // The panel's aggregate is folded from the directories, not from the first one.
  assert.equal(revived.rounds, 2)
  assert.equal(revived.cycle, 2)
  const summary = snapshotGate(revived, { maxRounds: 3 })
  assert.equal(summary.state, 'fail')
  assert.equal(summary.rounds, 2)
  assert.equal(summary.unresolved.length, 1)
})

test('V1.1.1-FIX-06: a legacy task-level gate migrates into the first dirty directory bucket', () => {
  const legacy = {
    dirtyCwds: [['/repo', { epoch: 5, reason: 'edit' }], ['/other', { epoch: 6 }]],
    epoch: 6,
    unresolved: [{ severity: 'blocker', problem: 'still broken' }],
    findings: [{ severity: 'minor', problem: 'nit' }],
    rounds: 2,
    cycle: 3,
    stalled: true,
  }
  const revived = reviveGate(legacy)
  assert.equal(revived.dirs.size, 1)
  assert.equal(revived.dirs.has('/repo'), true)
  assert.equal(revived.dirs.get('/repo').rounds, 2)
  assert.equal(revived.dirs.get('/repo').cycle, 3)
  assert.equal(revived.unresolved[0].problem, 'still broken')
  assert.equal(revived.findings[0].problem, 'nit')
  assert.equal(revived.rounds, 2)
  assert.equal(revived.cycle, 3)
  assert.equal(revived.stalled, true)

  // A legacy gate with task-level state but no dirty directory still keeps it.
  const orphan = reviveGate({ rounds: 1, unresolved: [{ severity: 'major', problem: 'x' }] })
  assert.equal(orphan.dirs.size, 1)
  assert.equal(orphan.rounds, 1)
  assert.equal(orphan.unresolved.length, 1)
  assert.equal(snapshotGate(orphan).state, 'fail')
})

test('V1.1.1-FIX-06: snapshotGate reports stale, and recordReview keeps the stale verdict', () => {
  const gate = {
    dirtyCwds: new Map([['/repo', { epoch: 2, reason: 'edit' }]]),
    epoch: 2,
    unresolved: [{ severity: 'major', problem: 'the workspace changed while the review was running' }],
    rounds: 0,
    stalled: false,
    stale: true,
    reviews: 0,
  }
  const summary = snapshotGate(gate, { maxRounds: 3 })
  assert.equal(summary.state, 'stale')
  assert.equal(summary.stale, true)
  assert.equal(summary.rounds, 0)

  // A live gate with per-directory state reports stale through the directory fold.
  const live = { ...gate, stale: undefined, dirs: new Map([['/repo', { epoch: 2, unresolved: gate.unresolved, rounds: 0, cycle: 1, stale: true }]]) }
  assert.equal(snapshotGate(live).state, 'stale')
  assert.equal(snapshotGate(live).stale, true)

  const store = createOrchestrationStore()
  store.recordReview('root-stale', { verdict: 'stale', findings: [], round: 2, cycle: 1 })
  store.recordReview('root-stale', { verdict: 'fail', findings: [{ severity: 'major', problem: 'bad' }], round: 3, cycle: 1 })
  assert.equal(store.getRecord('root-stale').reviews[0].verdict, 'stale')
  assert.equal(store.getRecord('root-stale').reviews[0].stale, true)
  assert.equal(store.getRecord('root-stale').reviews[1].verdict, 'fail')
})

test('UI-06: snapshotGate lists per-directory state, sorted worst-first', () => {
  const gate = {
    dirtyCwds: new Map([
      ['/repo/b', { epoch: 3, reason: 'edit' }],
      // `/repo/c` is also dirty, so its unresolved findings exercise fail > dirty.
      ['/repo/c', { epoch: 4, reason: 'edit' }],
      ['/repo/e', { epoch: 5, reason: 'shell' }],
    ]),
    dirs: new Map([
      ['/repo/a', { epoch: 1, unresolved: undefined, rounds: 0, cycle: 1, stale: false }],
      ['/repo/b', { epoch: 3, unresolved: [], rounds: 3, cycle: 2, stale: false }],
      ['/repo/c', {
        epoch: 4,
        rounds: 2,
        cycle: 1,
        stale: false,
        unresolved: [
          { severity: 'blocker', problem: 'secret finding text' },
          { severity: 'major', problem: 'another secret' },
        ],
      }],
      ['/repo/d', {
        epoch: 2,
        rounds: 1,
        cycle: 1,
        stale: true,
        unresolved: [{ severity: 'major', problem: 'stale secret' }],
      }],
    ]),
    epoch: 5,
    rounds: 3,
    stalled: false,
    reviews: 0,
  }
  const summary = snapshotGate(gate, { maxRounds: 3 })
  assert.deepEqual(summary.dirs, [
    { dir: '/repo/c', state: 'fail', rounds: 2, unresolved: 2 },
    { dir: '/repo/d', state: 'stale', rounds: 1, unresolved: 1 },
    { dir: '/repo/b', state: 'dirty', rounds: 3, unresolved: 0 },
    { dir: '/repo/e', state: 'dirty', rounds: 0, unresolved: 0 },
    { dir: '/repo/a', state: 'clean', rounds: 0, unresolved: 0 },
  ])
  // Findings text stays out of the directory rows; only counts travel.
  const serialized = JSON.stringify(summary.dirs)
  assert.equal(serialized.includes('secret finding text'), false)
  assert.equal(serialized.includes('another secret'), false)
  assert.equal(serialized.includes('stale secret'), false)
  // JSON round-trip: plain objects and arrays only, no Map/Set.
  const roundTrip = JSON.parse(serialized)
  assert.deepEqual(roundTrip, summary.dirs)
  assert.deepEqual(Object.keys(roundTrip[0]).sort(), ['dir', 'rounds', 'state', 'unresolved'])

  // A legacy/hand-built gate without a dirs Map, or with an empty one, gains no field.
  const legacy = snapshotGate({
    dirtyCwds: new Map([['/repo', { epoch: 1 }]]),
    epoch: 1,
    rounds: 0,
    stalled: false,
    reviews: 0,
  })
  assert.equal('dirs' in legacy, false)
  assert.equal('dirs' in snapshotGate({ ...gate, dirs: new Map() }), false)
})

test('UI-06: snapshotGate caps directory rows after sorting them worst-first', () => {
  const dirs = new Map()
  for (let index = 0; index < 34; index += 1) {
    dirs.set(`/clean/${String(index).padStart(2, '0')}`, { rounds: 0, stale: false })
  }
  dirs.set('/fail/z', { rounds: 2, unresolved: [{ severity: 'major', problem: 'x' }] })
  dirs.set('/fail/a', { rounds: 1, unresolved: [{ severity: 'blocker', problem: 'x' }] })
  dirs.set('/stale/a', { rounds: 1, stale: true, unresolved: [{ severity: 'major', problem: 'x' }] })
  dirs.set('/dirty/a', { rounds: 1, stale: false })
  const dirtyCwds = new Map([
    ['/dirty/a', { epoch: 1 }],
    ['/dirty/only', { epoch: 2 }],
  ])
  const summary = snapshotGate({ dirs, dirtyCwds, epoch: 2, rounds: 2, stalled: false, reviews: 0 })
  assert.equal(MAX_GATE_DIRS, 32)
  assert.equal(summary.dirs.length, MAX_GATE_DIRS)
  assert.deepEqual(summary.dirs.slice(0, 6), [
    { dir: '/fail/a', state: 'fail', rounds: 1, unresolved: 1 },
    { dir: '/fail/z', state: 'fail', rounds: 2, unresolved: 1 },
    { dir: '/stale/a', state: 'stale', rounds: 1, unresolved: 1 },
    { dir: '/dirty/a', state: 'dirty', rounds: 1, unresolved: 0 },
    { dir: '/dirty/only', state: 'dirty', rounds: 0, unresolved: 0 },
    { dir: '/clean/00', state: 'clean', rounds: 0, unresolved: 0 },
  ])
  // 39 rows sorted worst-first; the 32-row cap keeps the prefix and drops /clean/27+.
  assert.equal(summary.dirs.at(-1).dir, '/clean/26')
  assert.equal(summary.dirs.some(row => row.dir === '/clean/27'), false)
})

test('UI-06: snapshotGate sanitizes directory rounds and tolerates sparse state', () => {
  const summary = snapshotGate({
    dirtyCwds: new Map(),
    dirs: new Map([
      ['/a', { rounds: 2.9 }],
      ['/b', { rounds: -3 }],
      ['/c', { rounds: Number.NaN }],
      ['/d', { rounds: '4' }],
      ['/e', null],
      ['', { rounds: 9 }],
    ]),
    epoch: 1,
    rounds: 0,
    stalled: false,
    reviews: 0,
  })
  assert.deepEqual(summary.dirs, [
    { dir: '/a', state: 'clean', rounds: 2, unresolved: 0 },
    { dir: '/b', state: 'clean', rounds: 0, unresolved: 0 },
    { dir: '/c', state: 'clean', rounds: 0, unresolved: 0 },
    { dir: '/d', state: 'clean', rounds: 0, unresolved: 0 },
    { dir: '/e', state: 'clean', rounds: 0, unresolved: 0 },
  ])
})

test('UI-06: a migrated legacy gate keeps its aggregate state without a synthetic directory row', () => {
  // A pre-directory document has only task-level state; reviveGate folds it into
  // an internal "(task)" bucket so the gate survives a restart. That bucket is
  // not a checkout and must not appear in the panel's directory list.
  const revived = reviveGate({
    unresolved: [{ severity: 'major', problem: 'legacy blocker' }],
    rounds: 2,
    dirtyCwds: [],
    epoch: 3,
  })
  assert.ok(revived.dirs instanceof Map && revived.dirs.size > 0)
  const summary = snapshotGate(revived, { maxRounds: 3, requireReview: true })
  assert.equal(summary.state, 'fail')
  assert.equal(summary.rounds, 2)
  assert.equal(summary.unresolved.length, 1)
  assert.equal('dirs' in summary, false, 'the synthetic legacy bucket is not exposed as a directory row')
})
