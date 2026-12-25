import test from 'node:test'
import assert from 'node:assert/strict'

import {
  annotateReviewCycles,
  briefOfArguments,
  annotateFindingEvolution,
  buildOrchestrationSnapshot,
  planHistoryFromEvents,
  buildSeats,
  buildSteps,
  callsFromEvents,
  gateFromEvents,
  latestTurnWindow,
  normalizeGate,
  parseReviewText,
  planFromEvents,
  readSessionEvents,
  resolveDelegation,
  reviewsFromEvents,
  todosFromEvents,
  usageFromEvents,
} from '../orchestration-snapshot.js'

/** One review as `renderReview` prints it, findings strongest first. */
const REVIEW_FAIL = [
  'agy review: FAIL — 2 blocking finding(s) remain (round 2)',
  'The guard is missing and the retry is unbounded.',
  '- [blocker] Crash on null input (src/app.js:12)',
  '   fix: Add a guard',
  '- [major] Retry loop never stops (src/retry.js:4)',
  '',
  'Fix every blocker and major, then call agy_review again.',
  'scope: diff · agy so far: 2 call(s), 1.2k in, 40 out',
].join('\n')

const EVENTS = [
  { type: 'turn/start', data: { turn: 4 }, time: 1_000 },
  { type: 'tool/call', data: { callId: 'c1', name: 'agy_consult', arguments: JSON.stringify({ prompt: 'Plan it' }) }, time: 1_100 },
  { type: 'tool/result', data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'Step 1\n\nagy so far: 1 call(s), 900 in, 40 out' }] } }, time: 2_100 },
  { type: 'tool/call', data: { callId: 'c2', name: 'agy_consult', arguments: JSON.stringify({ prompt: 'Quick one', mode: 'quick' }) }, time: 2_200 },
  { type: 'tool/result', data: { message: { toolCallId: 'c2', content: [{ type: 'text', text: 'Answer' }] } }, time: 2_400 },
  { type: 'tool/call', data: { callId: 'w1', name: 'write', arguments: JSON.stringify({ file_path: 'src/app.js' }) }, time: 2_500 },
  { type: 'tool/result', data: { message: { toolCallId: 'w1', isError: true, content: [{ type: 'text', text: 'EACCES: permission denied' }] } }, time: 2_600 },
  { type: 'tool/call', data: { callId: 'r1', name: 'agy_review', arguments: JSON.stringify({ work: 'guard added', scope: 'diff' }) }, time: 3_000 },
  { type: 'tool/result', data: { message: { toolCallId: 'r1', content: [{ type: 'text', text: REVIEW_FAIL }] } }, time: 5_000 },
  { type: 'todo/write', data: { todos: [{ content: 'Inspect the repo', status: 'completed' }, { content: 'Add the guard', status: 'in_progress' }, { content: 'Run tests', status: 'pending' }, { content: '   ' }] }, time: 5_100 },
  { type: 'turn/end', data: { turn: 4 }, time: 5_200 },
]

test('latestTurnWindow isolates the newest turn and reports whether it is open', () => {
  const closed = latestTurnWindow(EVENTS)
  assert.equal(closed.turn, 4)
  assert.equal(closed.open, false)
  assert.equal(closed.ended, true)
  assert.ok(closed.events.length > 0)

  const open = latestTurnWindow(EVENTS.slice(0, -1))
  assert.equal(open.open, true)

  const noTurns = latestTurnWindow([{ type: 'tool/call', data: {} }])
  assert.equal(noTurns.turn, undefined)
  assert.equal(noTurns.open, false)
})

test('buildSteps marks states, seats and one-line briefs', () => {
  const window = latestTurnWindow(EVENTS)
  const steps = buildSteps(window.events, { turnEnded: window.ended })
  assert.equal(steps.length, 4)

  const [consult, quick, write, review] = steps
  assert.equal(consult.seat, 'planner')
  assert.equal(consult.state, 'DONE')
  assert.equal(consult.brief, 'Plan it')
  assert.equal(quick.brief, 'Quick one')
  assert.equal(write.seat, 'executor')
  assert.equal(write.state, 'ERROR')
  assert.match(write.detail, /EACCES/)
  assert.equal(review.state, 'DONE')
  assert.equal(review.brief, 'guard added')

  // A call without a result is ACTIVE in an open turn, CANCELED afterwards.
  const running = buildSteps([{ type: 'tool/call', data: { callId: 'x', name: 'bash', arguments: '{"command":"npm test"}' }, time: 1 }], { turnEnded: false })
  assert.equal(running[0].state, 'ACTIVE')
  assert.equal(running[0].brief, 'npm test')
  const canceled = buildSteps([{ type: 'tool/call', data: { callId: 'x', name: 'bash', arguments: '{}' }, time: 1 }], { turnEnded: true })
  assert.equal(canceled[0].state, 'CANCELED')
})

test('parseReviewText recovers the verdict, round, summary, findings and their locations', () => {
  const parsed = parseReviewText(REVIEW_FAIL)
  assert.equal(parsed.verdict, 'fail')
  assert.equal(parsed.round, 2)
  assert.match(parsed.summary, /guard is missing/)
  assert.equal(parsed.findings.length, 2)
  assert.deepEqual(parsed.findings[0], {
    severity: 'blocker',
    problem: 'Crash on null input',
    fix: 'Add a guard',
    file: 'src/app.js',
    line: 12,
  })
  assert.match(parsed.foot, /^scope: diff/)

  const notes = parseReviewText('agy review: PASS with notes\nOne nit.\n- [nit] typo (README.md:3)\n\nscope: repo')
  assert.equal(notes.verdict, 'pass_with_notes')
  assert.equal(notes.findings[0].file, 'README.md')

  // A location without a line number still parses (FIX-22.1).
  const noLine = parseReviewText('agy review: PASS with notes\nSmall things.\n- [minor] Heading level off (README.md)\n\nscope: repo')
  assert.equal(noLine.findings[0].file, 'README.md')
  assert.equal(noLine.findings[0].line, undefined)
  assert.equal(noLine.findings[0].problem, 'Heading level off')

  // A `:line` suffix disambiguates even a spaced filename, while a trailing
  // prose parenthetical without a path shape stays in the problem text.
  const spaced = parseReviewText('agy review: FAIL — 1 blocking finding(s) remain (round 1)\nBad.\n- [major] Crash on open (src/my file.js:12)\n- [minor] Missing check (edge case)\n\nscope: diff')
  assert.equal(spaced.findings[0].file, 'src/my file.js')
  assert.equal(spaced.findings[0].line, 12)
  assert.equal(spaced.findings[1].file, undefined)
  assert.match(spaced.findings[1].problem, /\(edge case\)/)

  assert.equal(parseReviewText('not a review').verdict, undefined)

  // A passing preflight prefixes the rendered text; the verdict header is still
  // what the parser anchors on (otherwise every preflight review was dropped
  // from the event-log fallback).
  const withPreflight = parseReviewText([
    '✓ npm test in 2.4s',
    '',
    'agy review: FAIL — 1 blocking finding(s) remain (round 2)',
    'The guard is missing.',
    '- [major] Null crash (src/app.js:12)',
    '',
    'scope: diff',
  ].join('\n'))
  assert.equal(withPreflight.verdict, 'fail')
  assert.equal(withPreflight.round, 2)
  assert.equal(withPreflight.summary, 'The guard is missing.')
  assert.equal(withPreflight.findings[0].problem, 'Null crash')
  assert.equal(withPreflight.findings[0].file, 'src/app.js')
})

test('callsFromEvents keeps the tier, mode and brief of each agy call', () => {
  const calls = callsFromEvents(EVENTS, { turnOpen: false })
  assert.equal(calls.length, 3)
  assert.deepEqual(calls.map(call => [call.tier, call.mode, call.state]), [
    ['plan', 'plan', 'done'],
    ['consult', 'quick', 'done'],
    ['review', 'review', 'done'],
  ])
  assert.equal(calls[0].brief, 'Plan it')
  assert.equal(calls[0].derived, true)
  assert.equal(calls[2].verdict, 'fail')

  // A call with no result outside an open turn was canceled, not still running.
  const running = callsFromEvents([{ type: 'tool/call', data: { callId: 'x', name: 'agy_consult', arguments: '{"prompt":"p"}' }, time: 1 }], { turnOpen: true })
  assert.equal(running[0].state, 'running')
  const canceled = callsFromEvents([{ type: 'tool/call', data: { callId: 'x', name: 'agy_consult', arguments: '{}' }, time: 1 }], { turnOpen: false })
  assert.equal(canceled[0].state, 'canceled')

  // A review-mode consult quoting review-shaped prose is not a verdict
  // (FIX-22.2): only the `agy_review` tool itself may set one.
  const consultQuoting = callsFromEvents([
    { type: 'tool/call', data: { callId: 'q1', name: 'agy_consult', arguments: JSON.stringify({ prompt: 'critique', mode: 'review' }) }, time: 1 },
    { type: 'tool/result', data: { message: { toolCallId: 'q1', content: [{ type: 'text', text: REVIEW_FAIL }] } }, time: 2 },
  ], { turnOpen: false })
  assert.equal(consultQuoting[0].tier, 'review')
  assert.equal(consultQuoting[0].mode, 'review')
  assert.equal(consultQuoting[0].verdict, undefined)
})

test('reviewsFromEvents derives rounds and skips failed review calls', () => {
  const reviews = reviewsFromEvents(EVENTS)
  assert.equal(reviews.length, 1)
  assert.equal(reviews[0].verdict, 'fail')
  assert.equal(reviews[0].round, 2)
  assert.equal(reviews[0].scope, 'diff')
  assert.equal(reviews[0].derived, true)

  const withFailure = reviewsFromEvents([
    { type: 'tool/call', data: { callId: 'r', name: 'agy_review', arguments: '{}' }, time: 1 },
    { type: 'tool/result', data: { message: { toolCallId: 'r', isError: true, content: [{ type: 'text', text: 'agy review: FAIL' }] } }, time: 2 },
  ])
  assert.deepEqual(withFailure, [])
})

test('planFromEvents keeps only a plan-mode answer and drops the cost footer', () => {
  const plan = planFromEvents(EVENTS)
  assert.equal(plan.text, 'Step 1')
  assert.equal(plan.derived, true)

  // A quick answer is not the task's plan.
  const quickOnly = planFromEvents([
    { type: 'tool/call', data: { callId: 'q', name: 'agy_consult', arguments: JSON.stringify({ prompt: 'q', mode: 'quick' }) }, time: 1 },
    { type: 'tool/result', data: { message: { toolCallId: 'q', content: [{ type: 'text', text: 'answer' }] } }, time: 2 },
  ])
  assert.equal(quickOnly, undefined)
})

test('todosFromEvents keeps the newest checklist and normalizes it', () => {
  const todos = todosFromEvents(EVENTS)
  assert.deepEqual(todos, [
    { content: 'Inspect the repo', status: 'completed' },
    { content: 'Add the guard', status: 'in_progress' },
    { content: 'Run tests', status: 'pending' },
  ])
  assert.equal(todosFromEvents([]), undefined)
  assert.equal(todosFromEvents([{ type: 'todo/write', data: { todos: [] } }]), undefined)
})

test('gateFromEvents derives a failing gate, then a stale dirty one after a new edit', () => {
  const failing = gateFromEvents(EVENTS)
  assert.equal(failing.state, 'fail')
  assert.equal(failing.rounds, 1)
  assert.equal(failing.unresolved.length, 2)
  assert.equal(failing.unresolved[0].severity, 'blocker')
  assert.equal(failing.derived, true)

  const editedAfter = gateFromEvents([
    ...EVENTS,
    { type: 'tool/call', data: { callId: 'w2', name: 'edit', arguments: '{}' }, time: 9_000 },
  ])
  assert.equal(editedAfter.state, 'fail')

  // A task with neither a review nor a change has no gate to show at all.
  assert.equal(gateFromEvents([{ type: 'turn/start', data: { turn: 1 } }]), undefined)

  // A failed mutating call changed nothing, so it does not dirty the gate
  // (FIX-22.3); a call with no result at all still counts as unknown.
  const failedOnly = [
    { type: 'tool/call', data: { callId: 'w1', name: 'write', arguments: '{}' }, time: 10 },
    { type: 'tool/result', data: { message: { toolCallId: 'w1', isError: true, content: [{ type: 'text', text: 'EACCES' }] } }, time: 11 },
  ]
  assert.equal(gateFromEvents(failedOnly), undefined)
  const noResult = [{ type: 'tool/call', data: { callId: 'w1', name: 'write', arguments: '{}' }, time: 10 }]
  assert.equal(gateFromEvents(noResult).state, 'dirty')
})

test('buildSeats resolves the three tiers and says where each field came from', () => {
  const defaults = {
    tiers: {
      plan: { model: 'gemini-4-hydrogen', effort: 'high' },
      consult: { model: 'gemini-3.8-flash', effort: 'low' },
      review: { model: 'gemini-4-hydrogen', effort: 'high' },
    },
  }
  const seats = buildSeats({
    defaults,
    routes: { consult: { model: '' }, review: { model: 'review-model' } },
    calls: [{ tier: 'plan', model: 'gemini-4-hydrogen', effort: 'high', state: 'done', startedAt: 10 }],
    live: { status: 'running', tier: 'plan' },
  })
  const byTier = Object.fromEntries(seats.map(seat => [seat.tier, seat]))
  // An empty override means "CLI default", which is a session-level choice.
  assert.equal(byTier.consult.model, undefined)
  assert.equal(byTier.consult.modelSource, 'session')
  assert.equal(byTier.review.model, 'review-model')
  assert.equal(byTier.review.effort, 'high')
  assert.equal(byTier.review.effortSource, 'default')
  assert.equal(byTier.plan.live, true)
  assert.equal(byTier.plan.lastUsed.model, 'gemini-4-hydrogen')
})

test('resolveDelegation prefers the task override and treats null as no override', () => {
  const defaults = { allow: true, maxChildren: 2, maxDepth: 1 }
  assert.deepEqual(resolveDelegation({ defaults }), {
    allow: true,
    maxChildren: 2,
    maxDepth: 1,
    source: 'default',
  })
  assert.deepEqual(resolveDelegation({ defaults, override: null }).source, 'default')
  const override = resolveDelegation({ defaults, override: { allow: false, maxChildren: 0, maxDepth: 0 }, liveChildren: 3 })
  assert.equal(override.allow, false)
  assert.equal(override.maxChildren, 0)
  assert.equal(override.liveChildren, 3)
  assert.equal(override.source, 'session')
})

test('buildOrchestrationSnapshot prefers the record and flags what it derived', () => {
  const defaults = {
    tiers: { plan: { model: 'p' }, consult: { model: 'c' }, review: { model: 'r' } },
    delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
  }
  const derivedOnly = buildOrchestrationSnapshot({ sessionId: 's', preset: 'agy', events: EVENTS, defaults })
  assert.equal(derivedOnly.active, true)
  assert.equal(derivedOnly.derived.calls, true)
  assert.equal(derivedOnly.derived.reviews, true)
  assert.equal(derivedOnly.derived.plan, true)
  assert.equal(derivedOnly.derived.gate, true)
  assert.equal(derivedOnly.calls.length, 3)
  assert.equal(derivedOnly.todos.length, 3)
  assert.equal(derivedOnly.reviewHistory.length, 1)

  const record = {
    calls: [{ id: 'x', tier: 'plan', state: 'done', model: 'live', startedAt: 1 }],
    reviews: [{ verdict: 'pass', summary: 'ok', at: 2 }],
    plan: { text: 'live plan', at: 3 },
    gate: { state: 'clean', dirty: 0, cwds: [], rounds: 0 },
    live: { status: 'idle' },
    usage: { calls: 1, input: 2, output: 3 },
    conversation: { turns: 7, maxTurns: 12 },
    maxRounds: 3,
    requireReview: false,
  }
  const withRecord = buildOrchestrationSnapshot({
    sessionId: 's',
    preset: 'agy',
    events: EVENTS,
    record,
    defaults,
    maxRounds: record.maxRounds,
    requireReview: record.requireReview,
  })
  assert.deepEqual(withRecord.derived, { calls: false, reviews: false, plan: false, gate: false })
  assert.equal(withRecord.plan.text, 'live plan')
  assert.equal(withRecord.review.summary, 'ok')
  assert.equal(withRecord.gate.state, 'clean')
  assert.equal(withRecord.gate.maxRounds, 3)
  assert.equal(withRecord.gate.requireReview, false)
  assert.deepEqual(withRecord.usage, { calls: 1, input: 2, output: 3 })
  assert.deepEqual(withRecord.conversation, { turns: 7, maxTurns: 12 })

  // A dropped conversation is written as null, and the panel omits it rather
  // than rendering an empty "续接" row.
  const dropped = buildOrchestrationSnapshot({
    sessionId: 's',
    preset: 'agy',
    events: EVENTS,
    record: { ...record, conversation: null },
    defaults,
  })
  assert.equal('conversation' in dropped, false)

  // A session in another mode is reported inactive even with events.
  const inactive = buildOrchestrationSnapshot({ sessionId: 's', preset: 'standard', events: EVENTS, defaults })
  assert.equal(inactive.active, false)
})

test('briefOfArguments prefers the review-specific fields', () => {
  assert.equal(briefOfArguments('agy_review', { work: 'w', requirements: 'r' }), 'w')
  assert.equal(briefOfArguments('agy_review', { requirements: 'r' }), 'r')
  assert.equal(briefOfArguments('bash', { command: 'npm test' }), 'npm test')
  assert.equal(briefOfArguments('write', { file_path: 'a.js' }), 'a.js')
  assert.equal(briefOfArguments('bash', {}), '')
  assert.equal(briefOfArguments('bash', undefined), '')
})

test('an empty session does not claim a derived gate', () => {
  const defaults = { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } }
  // A brand-new task has no gate at all; the fallback returning undefined must
  // not be labelled "来自会话日志" (which only a real derivation may claim).
  const empty = buildOrchestrationSnapshot({ sessionId: 's', preset: 'agy', events: [], defaults })
  assert.equal(empty.gate, undefined)
  assert.equal(empty.derived.gate, false)

  // One unreviewed mutation does derive a dirty gate.
  const dirty = buildOrchestrationSnapshot({
    sessionId: 's',
    preset: 'agy',
    events: [{ type: 'tool/call', data: { callId: 'w1', name: 'write', arguments: '{}' }, time: 10 }],
    defaults,
  })
  assert.equal(dirty.derived.gate, true)
  assert.equal(dirty.gate.state, 'dirty')
})

test('annotateReviewCycles numbers cycles and backfills missing rounds', () => {
  const seq = [
    { verdict: 'fail', round: 1 },
    { verdict: 'fail', round: 2 },
    { verdict: 'pass' },
    { verdict: 'fail', round: 1 },
    { verdict: 'pass' },
  ]
  assert.deepEqual(annotateReviewCycles(seq).map(r => [r.cycle, r.round]), [
    [1, 1], [1, 2], [1, 3], [2, 1], [2, 2],
  ])
  // Explicit cycle/round win and resync the cursors for what follows.
  const stamped = [
    { verdict: 'fail', cycle: 3, round: 2 },
    { verdict: 'fail' },
  ]
  assert.deepEqual(annotateReviewCycles(stamped).map(r => [r.cycle, r.round]), [[3, 2], [3, 3]])
  assert.deepEqual(annotateReviewCycles([]), [])
})

test('reviewsFromEvents annotates derived reviews before slicing', () => {
  const reviews = reviewsFromEvents(EVENTS)
  // REVIEW_FAIL is printed as round 2; the annotation keeps the explicit
  // number and opens cycle 1 for it.
  assert.deepEqual(reviews.map(r => [r.cycle, r.round]), [[1, 2]])
})

test('buildSeats reports a switched-off tier as disabled', () => {
  const seats = buildSeats({
    defaults: { tiers: { plan: { enabled: false }, consult: {}, review: {} } },
    calls: [],
  })
  assert.equal(seats.find(seat => seat.tier === 'plan').enabled, false)
  assert.equal(seats.find(seat => seat.tier === 'consult').enabled, true)
  // Disabling plan must not drag review down through the inheritance path.
  assert.equal(seats.find(seat => seat.tier === 'review').enabled, true)
})

test('usageFromEvents recovers the newest cost footer', () => {
  // The newest footer in EVENTS is the review's (2 calls, 1.2k in); the
  // earlier consult footer (1 call, 900 in) must not win.
  const usage = usageFromEvents(EVENTS)
  assert.deepEqual(usage, { calls: 2, input: 1200, output: 40, cached: 0, thinking: 0 })
  assert.equal(usageFromEvents([]), undefined)
})

test('buildOrchestrationSnapshot marks requireReview off when review is disabled', () => {
  const defaults = {
    tiers: { review: { enabled: false } },
    delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
  }
  const snap = buildOrchestrationSnapshot({
    sessionId: 's', preset: 'agy', events: EVENTS, defaults, requireReview: true,
  })
  assert.equal(snap.gate.requireReview, false)
})

test('buildOrchestrationSnapshot keeps requireReview omitted until review is switched off', () => {
  const defaults = {
    tiers: { review: { enabled: true } },
    delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
  }
  // Restarted session: no record, no explicit requireReview input. The
  // derived gate must not claim the closing gate is off.
  const snap = buildOrchestrationSnapshot({ sessionId: 's', preset: 'agy', events: EVENTS, defaults })
  assert.equal(snap.gate.requireReview, undefined)

  // A live record that still says requireReview: true yields immediately
  // when review is switched off, without waiting for the next sync.
  const withRecord = buildOrchestrationSnapshot({
    sessionId: 's',
    preset: 'agy',
    events: [],
    defaults: { tiers: { review: { enabled: false } }, delegation: defaults.delegation },
    record: { gate: { state: 'clean', requireReview: true }, live: { status: 'idle' } },
  })
  assert.equal(withRecord.gate.requireReview, false)
})

test('usageFromEvents recovers cached share and thinking from the newest footer only', () => {
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'agy_consult', arguments: '{}' }, time: 1 },
    { type: 'tool/result', data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'done\n\nagy so far: 1 call(s), 1.0k in (90% cached), 10 out' }] } }, time: 2 },
    // Prose that merely resembles the footer shape must not win over the
    // anchored cost line.
    { type: 'tool/call', data: { callId: 'c2', name: 'agy_consult', arguments: '{}' }, time: 3 },
    { type: 'tool/result', data: { message: { toolCallId: 'c2', content: [{ type: 'text', text: 'I made 9 calls, 5k in, 7k out in prose' }] } }, time: 4 },
    { type: 'tool/call', data: { callId: 'r1', name: 'agy_review', arguments: '{}' }, time: 5 },
    { type: 'tool/result', data: { message: { toolCallId: 'r1', content: [{ type: 'text', text: 'agy review: PASS\n\nscope: diff · agy so far: 2 call(s), 2.0k in (50% cached), 40 out, 2.5k thinking' }] } }, time: 6 },
  ]
  // `Y% cached` now means cached/(input+cached), so 50% of a 2.0k uncached
  // input recovers 2.0k cached (V1-FIX-05).
  assert.deepEqual(usageFromEvents(events), { calls: 2, input: 2000, output: 40, cached: 2000, thinking: 2500 })
})

test('plan history is kept and derives from events when no record exists', () => {
  const defaults = { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } }
  const goalEvents = [
    { type: 'tool/call', data: { callId: 'p1', name: 'agy_consult', arguments: JSON.stringify({ prompt: 'first' }) }, time: 10 },
    { type: 'tool/result', data: { message: { toolCallId: 'p1', content: [{ type: 'text', text: 'Plan A' }] } }, time: 20 },
    { type: 'tool/call', data: { callId: 'p2', name: 'agy_consult', arguments: JSON.stringify({ prompt: 'second' }) }, time: 30 },
    { type: 'tool/result', data: { message: { toolCallId: 'p2', content: [{ type: 'text', text: 'Plan B' }] } }, time: 40 },
  ]
  const derived = buildOrchestrationSnapshot({ sessionId: 's', preset: 'agy', events: goalEvents, defaults })
  assert.equal(derived.planHistory.length, 2)
  assert.deepEqual(derived.planHistory.map(entry => entry.text), ['Plan A', 'Plan B'])
  assert.equal(derived.plan.text, 'Plan B')
  assert.equal(derived.planHistory[1].version, 2)

  const record = { planHistory: [{ version: 5, text: 'live plan' }], plan: { version: 5, text: 'live plan' } }
  const fromRecord = buildOrchestrationSnapshot({ sessionId: 's', preset: 'agy', events: goalEvents, record, defaults })
  assert.equal(fromRecord.planHistory.length, 1)
  assert.equal(fromRecord.plan.text, 'live plan')
})

test('finding evolution marks new/persisted only inside one acceptance cycle', () => {
  const previous = {
    cycle: 1,
    round: 1,
    verdict: 'fail',
    findings: [
      { severity: 'major', problem: 'Null crash in the guard', file: 'src/app.js', line: 10 },
      { severity: 'minor', problem: 'Typo in the readme', file: 'README.md', line: 3 },
    ],
  }
  const current = {
    cycle: 1,
    round: 2,
    verdict: 'fail',
    findings: [
      { severity: 'major', problem: 'Null crash in the guard still', file: 'src/app.js', line: 12 },
      { severity: 'major', problem: 'Brand new failure mode', file: 'src/other.js', line: 1 },
    ],
  }
  const [first, second] = annotateFindingEvolution([previous, current])
  // Round 1 of a cycle has nothing to compare against.
  assert.equal(first.findings[0].evolution, undefined)
  assert.equal(second.findings[0].evolution, 'persisted')
  assert.equal(second.findings[1].evolution, 'new')
  assert.equal(second.resolvedFindings.length, 1)
  assert.match(second.resolvedFindings[0].problem, /Typo/)

  // Round 3: resolved entries from round 2 must not carry a stale evolution tag.
  const round3 = {
    cycle: 1,
    round: 3,
    verdict: 'fail',
    findings: [{ severity: 'major', problem: 'Null crash returns', file: 'src/app.js', line: 10 }],
  }
  const three = annotateFindingEvolution([previous, current, round3])
  assert.equal(three[2].resolvedFindings.length, 2)
  for (const resolved of three[2].resolvedFindings) {
    assert.equal('evolution' in resolved, false)
  }

  // A pass opens a new cycle: no cross-cycle tags or resolutions.
  const nextCycle = { cycle: 2, round: 1, verdict: 'fail', findings: [{ severity: 'major', problem: 'Null crash again', file: 'src/app.js', line: 10 }] }
  const [, , third] = annotateFindingEvolution([previous, current, nextCycle])
  assert.equal(third.findings[0].evolution, undefined)
  assert.equal(third.resolvedFindings, undefined)
})

test('a snapshot carries the soft cost guard when usage exceeds the limits', () => {
  const defaults = {
    tiers: {},
    delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
    guardrails: { softCallLimit: 1, softTokenLimit: 0 },
  }
  const record = { usage: { calls: 2, input: 10, output: 5, cached: 0, thinking: 0 }, calls: [], reviews: [] }
  const snapshot = buildOrchestrationSnapshot({ sessionId: 's', preset: 'agy', events: [], record, defaults })
  assert.equal(snapshot.costGuard.exceeded, true)
  assert.equal(snapshot.costGuard.calls.limit, 1)
})

test('a soft-budget warning never leaks into a review summary or a recovered plan', () => {
  const parsed = parseReviewText([
    'agy review: PASS',
    'The change is fine.',
    '',
    'scope: diff · agy so far: 2 call(s), 1k in, 100 out',
    '⚠ agy budget warning: 3/2 calls — soft limit, the call was allowed',
  ].join('\n'))
  assert.equal(parsed.summary, 'The change is fine.')
  assert.ok(!parsed.summary.includes('budget warning'))

  const events = [
    { type: 'tool/call', data: { callId: 'p1', name: 'agy_consult', arguments: '{}' }, time: 1 },
    { type: 'tool/result', data: { message: { toolCallId: 'p1', content: [{ type: 'text', text: 'Plan text\n\nagy so far: 1 call(s), 1 in, 1 out\n⚠ agy budget warning: 2/1 calls' }] } }, time: 2 },
  ]
  const history = planHistoryFromEvents(events)
  assert.equal(history[0].text, 'Plan text')
})

test('a persisted gate is served when the live record carries none (V1-REL-01)', () => {
  const snapshot = buildOrchestrationSnapshot({
    sessionId: 'sess-persisted',
    preset: 'agy',
    events: [],
    record: { sessionId: 'sess-persisted' },
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } },
    maxRounds: 3,
    requireReview: true,
    persistedGate: {
      epoch: 2,
      rounds: 2,
      cycle: 2,
      stalled: false,
      dirtyCwds: [],
      unresolved: [{ severity: 'major', problem: 'still broken' }],
    },
  })
  assert.equal(snapshot.gate.state, 'fail')
  assert.equal(snapshot.gate.rounds, 2)
  assert.equal(snapshot.gate.unresolved.length, 1)
  // The durable gate is the runtime's own verdict, not a re-derivation from the
  // event log, so the panel must not badge it as derived.
  assert.equal(snapshot.derived.gate, false)
  assert.equal(snapshot.gate.requireReview, true)
})

test('UI-06: normalizeGate and the assembled snapshot carry per-directory gate rows', () => {
  const live = {
    dirtyCwds: new Map([['/repo/b', { epoch: 2, reason: 'edit' }]]),
    dirs: new Map([
      ['/repo/a', { rounds: 0, stale: false }],
      ['/repo/b', { rounds: 2, stale: false }],
      ['/repo/c', { rounds: 1, stale: false, unresolved: [{ severity: 'major', problem: 'bad' }] }],
    ]),
    epoch: 2,
    rounds: 2,
    stalled: false,
    reviews: 0,
  }
  const normalized = normalizeGate(live, { maxRounds: 3, requireReview: true })
  const rows = [
    { dir: '/repo/c', state: 'fail', rounds: 1, unresolved: 1 },
    { dir: '/repo/b', state: 'dirty', rounds: 2, unresolved: 0 },
    { dir: '/repo/a', state: 'clean', rounds: 0, unresolved: 0 },
  ]
  assert.deepEqual(normalized.dirs, rows)
  // An already-published summary keeps its rows (deep-equal passed through), and
  // one without them gains no `dirs` key.
  assert.deepEqual(normalizeGate({ state: 'fail', rounds: 1, dirs: rows }).dirs, rows)
  assert.equal('dirs' in normalizeGate({ state: 'dirty', dirty: 1, cwds: ['/repo/b'], rounds: 2 }), false)

  const defaults = { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } }
  // A live runtime gate handed straight to the assembler (before any published
  // summary exists) gets the same directory rows.
  const liveSnap = buildOrchestrationSnapshot({
    sessionId: 's', preset: 'agy', events: [], record: { gate: live }, defaults,
  })
  assert.deepEqual(liveSnap.gate.dirs, rows)
  // A record carrying an already-published summary passes its rows through.
  const summarySnap = buildOrchestrationSnapshot({
    sessionId: 's',
    preset: 'agy',
    events: [],
    record: { gate: { state: 'fail', dirty: 0, cwds: [], rounds: 1, unresolved: [], dirs: rows } },
    defaults,
  })
  assert.deepEqual(summarySnap.gate.dirs, rows)
  // Legacy summaries and event-derived gates stay aggregate-only.
  const legacySnap = buildOrchestrationSnapshot({
    sessionId: 's',
    preset: 'agy',
    events: [],
    record: { gate: { state: 'dirty', dirty: 1, cwds: ['/repo/b'], rounds: 2 } },
    defaults,
  })
  assert.equal('dirs' in legacySnap.gate, false)
  assert.equal('dirs' in gateFromEvents(EVENTS), false)
  assert.equal('dirs' in normalizeGate(gateFromEvents(EVENTS)), false)
})

test('the panel snapshot forwards a bounded repository-policy summary (V1-UX-03)', () => {
  const snapshot = buildOrchestrationSnapshot({
    sessionId: 'sess-policy',
    preset: 'agy',
    events: [],
    record: {
      sessionId: 'sess-policy',
      repoPolicy: {
        status: 'trusted',
        present: true,
        trusted: true,
        provenance: 'clean',
        fields: ['rubric', 'focus', 'ignoreGlobs', 'downweightGlobs', 'preflightCommand', 'extra1', 'extra2', 'extra3', 'extra4'],
        ignoreGlobsCount: 2,
        ignoredPaths: 4,
        preflightActive: true,
        warnings: Array.from({ length: 9 }, (_, index) => `warning ${index}`),
      },
    },
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } },
  })
  assert.equal(snapshot.repoPolicy.status, 'trusted')
  // The record is polled every two seconds; the summary is bounded on the way out.
  assert.equal(snapshot.repoPolicy.fields.length, 8)
  assert.equal(snapshot.repoPolicy.warnings.length, 6)
  assert.equal(snapshot.repoPolicy.ignoredPaths, 4)
  assert.equal(snapshot.repoPolicy.preflightActive, true)

  const none = buildOrchestrationSnapshot({
    sessionId: 'sess-none',
    preset: 'agy',
    events: [],
    record: { sessionId: 'sess-none' },
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } },
  })
  assert.equal('repoPolicy' in none, false)
})

test('V1.1.1-FIX-11: a turn longer than the event window keeps steps and calls in the same state', () => {
  // 851 events in an open turn: the 800-event tail window alone has no
  // turn/start, which used to make buildSteps say ACTIVE while callsFromEvents
  // said canceled for the same unanswered call.
  const events = [{ type: 'turn/start', data: { turn: 9 }, time: 1 }]
  for (let i = 0; i < 850; i += 1) {
    events.push({
      type: 'tool/call',
      data: {
        callId: `c${i}`,
        name: i % 2 === 0 ? 'agy_consult' : 'bash',
        arguments: JSON.stringify({ prompt: 'p' }),
      },
      time: 2 + i,
    })
  }
  const session = { seq: events.length, eventAt: seq => events[seq] }
  const read = readSessionEvents(session)
  assert.equal(read[0].type, 'turn/start', 'the bounded lookback includes the newest turn start')
  assert.equal(read.length, events.length)
  const window = latestTurnWindow(read)
  assert.equal(window.turn, 9)
  assert.equal(window.open, true, 'the turn is still open')

  const snapshot = buildOrchestrationSnapshot({ sessionId: 's-long', events: read, active: true, now: 1 })
  assert.equal(snapshot.turn, 9)
  assert.equal(snapshot.turnOpen, true)
  assert.equal(snapshot.steps.at(-1).state, 'ACTIVE')
  const agyCalls = snapshot.calls.filter(call => call.derived === true)
  assert.ok(agyCalls.length > 0)
  assert.equal(agyCalls.every(call => call.state === 'running'), true, 'calls agree with the steps: still running')
  assert.equal(snapshot.calls.some(call => call.state === 'canceled'), false)
})

test('V1.1.1-FIX-11: without any turn start, steps and calls agree that the window is closed', () => {
  // No turn/start anywhere (e.g. a turn longer than the lookback cap, or a log
  // with no turn events): both views must pick the same answer.
  const events = [
    { type: 'tool/call', data: { callId: 'c1', name: 'agy_consult', arguments: '{}' }, time: 1 },
    { type: 'tool/call', data: { callId: 'c2', name: 'bash', arguments: '{}' }, time: 2 },
  ]
  const window = latestTurnWindow(events)
  assert.equal(window.open, false)
  assert.equal(window.ended, true)
  const snapshot = buildOrchestrationSnapshot({ sessionId: 's-no-turn', events, active: true, now: 1 })
  assert.equal(snapshot.steps.every(step => step.state === 'CANCELED'), true)
  assert.equal(snapshot.calls.every(call => call.state === 'canceled'), true)
})

test('V1.1.1-FIX-11: readSessionEvents tail-truncates the snapshotEvents fallback', () => {
  const all = Array.from({ length: 100 }, (_, i) => ({
    type: 'tool/call',
    data: { callId: `c${i}`, name: 'bash', arguments: '{}' },
    time: i,
  }))
  const session = { snapshotEvents: () => all }
  const read = readSessionEvents(session, 10)
  assert.equal(read.length, 10, 'the fallback must honour the limit')
  assert.equal(read[0], all[90])
  assert.equal(read.at(-1), all[99])
})

test('V1.1.1-FIX-11: readSessionEvents widens the snapshot fallback only when a turn start exists', () => {
  const all = [{ type: 'turn/start', data: { turn: 1 }, time: 0 }]
  for (let i = 1; i <= 50; i += 1) {
    all.push({ type: 'tool/call', data: { callId: `c${i}`, name: 'bash', arguments: '{}' }, time: i })
  }
  const read = readSessionEvents({ snapshotEvents: () => all }, 10)
  assert.equal(read[0].type, 'turn/start', 'a long open turn gets its start back from the snapshot')
  assert.equal(read.length, 51)
  assert.equal(latestTurnWindow(read).open, true)
})
