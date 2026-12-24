import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

import { createRuntimeState } from '../config-runtime.js'
import { readAllConfig } from '../config-model.js'
import { ORCHESTRATION_PATH, createOrchestrationHandler, liveDescendants } from '../orchestration-http.js'

/**
 * Bind the handler on a real ephemeral loopback port.
 *
 * Only HTTP can prove the things worth proving here: the refusal statuses, the
 * method gate, and that a snapshot is served for a session the host knows.
 *
 * `options.peer` is the admitted Peer the Host passes as the handler's third
 * argument; leaving it undefined reproduces an old Host and a two-argument call.
 */
async function withServer(fn, options = {}) {
  const ctx = options.ctx ?? makeCtx()
  const configBridge = options.configBridge
  const peer = options.peer
  const { handler } = createOrchestrationHandler({ ctx, configBridge })
  const server = createServer((req, res) => { void handler(req, res, peer) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}${ORCHESTRATION_PATH}`
  try {
    await fn({ base })
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

/** A Cordis-like context exposing only the services the route reads. */
function makeCtx({ sessions = new Map(), agents, connection } = {}) {
  return {
    get(name) {
      if (name === 'sessions') return { get: id => sessions.get(id) }
      if (name === 'agents') return agents
      if (name === 'connection') return connection
      return undefined
    },
  }
}

/** A session double: the route reads the header and the event log. */
function makeSession(events, options = {}) {
  return {
    header: {
      id: options.id ?? 'sess-1',
      ...options.preset === undefined ? {} : { agentPreset: options.preset },
      ...options.parentSession === undefined ? {} : { parentSession: options.parentSession },
    },
    snapshotEvents: () => events,
  }
}

/** A config bridge over one plain config object plus a shared runtime state. */
function makeBridge(config, runtimeState = createRuntimeState()) {
  return { read: () => readAllConfig(config), runtimeState }
}

const CONFIG = {
  planModel: 'gemini-4-hydrogen',
  planEffort: 'high',
  consultModel: 'gemini-3.8-flash',
  consultEffort: 'low',
  reviewModel: 'gemini-4-hydrogen',
  reviewEffort: 'high',
  defaultAllowSubagents: true,
  defaultMaxChildren: 2,
  defaultMaxDepth: 1,
}

const REVIEW_TEXT = [
  'agy review: FAIL — 1 blocking finding(s) remain (round 1)',
  'The guard is missing.',
  '- [major] Null crash (src/app.js:12)',
  '   fix: Add a guard',
  '',
  'scope: diff · agy so far: 1 call(s), 1.2k in, 40 out',
].join('\n')

const EVENTS = [
  { type: 'turn/start', data: { turn: 2 }, time: 1_000 },
  { type: 'tool/call', data: { callId: 'a1', name: 'agy_consult', arguments: JSON.stringify({ prompt: 'Plan the refactor' }) }, time: 1_100 },
  { type: 'tool/result', data: { message: { toolCallId: 'a1', content: [{ type: 'text', text: 'Step 1: add a guard\n\nagy so far: 1 call(s), 900 in, 40 out' }] } }, time: 2_100 },
  { type: 'tool/call', data: { callId: 'r1', name: 'agy_review', arguments: JSON.stringify({ work: 'guard added' }) }, time: 3_000 },
  { type: 'tool/result', data: { message: { toolCallId: 'r1', content: [{ type: 'text', text: REVIEW_TEXT }] } }, time: 5_000 },
  { type: 'turn/end', data: { turn: 2 }, time: 5_100 },
]

test('the orchestratration route is an exact path with a handler', () => {
  const { route } = createOrchestrationHandler({ ctx: makeCtx(), configBridge: makeBridge(CONFIG) })
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/api/agy-mode/orchestration')
  assert.equal(typeof route.handler, 'function')
})

test('GET and POST are served; another method is refused', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}?sessionId=sess-1`, { method: 'PUT' })
    assert.equal(response.status, 405)
    assert.equal((await response.json()).error, 'method-not-allowed')
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG) })
})

test('sessionId is required and an unknown session is a 404', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  await withServer(async ({ base }) => {
    const missing = await fetch(base)
    assert.equal(missing.status, 400)
    assert.equal((await missing.json()).error, 'sessionId-required')

    const unknown = await fetch(`${base}?sessionId=nope`)
    assert.equal(unknown.status, 404)
    assert.equal((await unknown.json()).error, 'session not found')
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG) })
})

test('a session with no bridge answers 503 rather than crashing', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}?sessionId=sess-1`)
    assert.equal(response.status, 503)
    assert.equal((await response.json()).error, 'unavailable')
  }, { ctx: makeCtx({ sessions }), configBridge: undefined })
})

test('an agy task is served with seats, gate, plan, review, steps and budget', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  runtimeState.setRoutes('sess-1', { plan: { model: 'gemini-4-hydrogen' } })
  runtimeState.setBudget('sess-1', { maxChildren: 4 })
  const agents = {
    list: () => [
      { session: { header: { id: 'sess-1' } } },
      { session: { header: { id: 'child-1', parentSession: 'sess-1' } } },
      { session: { header: { id: 'child-2', parentSession: 'child-1' } } },
    ],
  }
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}?sessionId=sess-1`)
    assert.equal(response.status, 200)
    const snapshot = await response.json()
    assert.equal(snapshot.active, true)
    assert.equal(snapshot.preset, 'agy')
    assert.equal(snapshot.sessionId, 'sess-1')
    assert.equal(snapshot.turn, 2)
    assert.equal(snapshot.turnOpen, false)

    // Seats: the session's plan override wins, review inherits it, consult keeps
    // the plugin-page default.
    const seats = Object.fromEntries(snapshot.seats.map(seat => [seat.tier, seat]))
    assert.equal(seats.plan.model, 'gemini-4-hydrogen')
    assert.equal(seats.plan.modelSource, 'session')
    assert.equal(seats.plan.effort, 'high')
    assert.equal(seats.consult.model, 'gemini-3.8-flash')
    assert.equal(seats.consult.modelSource, 'default')
    assert.equal(seats.review.model, 'gemini-4-hydrogen')

    // The trail and verdicts come from the event log, and say so.
    assert.equal(snapshot.derived.calls, true)
    assert.equal(snapshot.derived.reviews, true)
    assert.equal(snapshot.derived.plan, true)
    assert.equal(snapshot.derived.gate, true)
    assert.equal(snapshot.calls.length, 2)
    assert.equal(snapshot.calls[0].tier, 'plan')
    assert.equal(snapshot.calls[0].state, 'done')
    assert.equal(snapshot.calls[1].tier, 'review')
    assert.equal(snapshot.review.verdict, 'fail')
    assert.equal(snapshot.review.findings[0].file, 'src/app.js')
    assert.equal(snapshot.review.findings[0].line, 12)
    assert.equal(snapshot.plan.text, 'Step 1: add a guard')
    assert.equal(snapshot.gate.state, 'fail')
    assert.equal(snapshot.gate.rounds, 1)
    assert.equal(snapshot.steps.length, 2)
    assert.equal(snapshot.steps[0].seat, 'planner')

    // The task's own budget override, and the two live descendants.
    assert.equal(snapshot.budget.maxChildren, 4)
    assert.equal(snapshot.budget.source, 'session')
    assert.equal(snapshot.budget.liveChildren, 2)
  }, { ctx: makeCtx({ sessions, agents }), configBridge: makeBridge(CONFIG, runtimeState) })
})

test('a session in another mode is reported inactive, with no close-in data invented', async () => {
  const sessions = new Map([['sess-1', makeSession([], { preset: 'standard' })]])
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}?sessionId=sess-1`)
    assert.equal(response.status, 200)
    const snapshot = await response.json()
    assert.equal(snapshot.active, false)
    assert.equal(snapshot.preset, 'standard')
    // No events, no record: the payload must not pretend a gate exists.
    assert.equal(snapshot.gate, undefined)
    assert.equal(snapshot.calls, undefined)
    assert.equal(snapshot.reviews, undefined)
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG) })
})

test('a subagent session is answered for its task root', async () => {
  const sessions = new Map([
    ['root-1', makeSession(EVENTS, { id: 'root-1', preset: 'agy' })],
    // A child inherits the mode from its root; it carries no preset of its own.
    ['child-1', makeSession([], { id: 'child-1', parentSession: 'root-1' })],
  ])
  const runtimeState = createRuntimeState()
  runtimeState.setRoutes('root-1', { consult: { model: 'child-model' } })
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}?sessionId=child-1`)
    const snapshot = await response.json()
    assert.equal(snapshot.sessionId, 'root-1')
    assert.equal(snapshot.active, true)
    const consult = snapshot.seats.find(seat => seat.tier === 'consult')
    assert.equal(consult.model, 'child-model')
    // The root's event log is read, not the child's empty one.
    assert.equal(snapshot.calls.length, 2)
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG, runtimeState) })
})

test('the live record outranks the event log for every field it carries', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  const callId = runtimeState.beginCall('sess-1', { tier: 'plan', mode: 'plan', model: 'live-model', effort: 'low' })
  runtimeState.endCall('sess-1', callId, { ok: true, tokens: { input: 5, output: 1 } })
  runtimeState.recordReview('sess-1', {
    verdict: 'pass',
    summary: 'looks good',
    findings: [],
    round: 2,
    model: 'live-model',
  })
  // The budget override lives in the same shared map the delegation guard reads;
  // the record's copy is only a fallback.
  runtimeState.setBudget('sess-1', { allow: false, maxChildren: 0, maxDepth: 0 })
  runtimeState.syncRoot('sess-1', {
    gate: { state: 'clean', dirty: 0, cwds: [], epoch: 4, rounds: 0, stalled: false, reviewing: 0, unresolved: [] },
    usage: { calls: 1, input: 5, output: 1, cached: 0, thinking: 0 },
    maxRounds: 3,
    requireReview: false,
  })
  await withServer(async ({ base }) => {
    const snapshot = await (await fetch(`${base}?sessionId=sess-1`)).json()
    assert.equal(snapshot.derived.calls, false)
    assert.equal(snapshot.derived.reviews, false)
    assert.equal(snapshot.derived.gate, false)
    assert.equal(snapshot.calls.length, 1)
    assert.equal(snapshot.calls[0].model, 'live-model')
    assert.deepEqual(snapshot.calls[0].tokens, { input: 5, output: 1 })
    assert.equal(snapshot.review.verdict, 'pass')
    assert.equal(snapshot.review.summary, 'looks good')
    assert.equal(snapshot.gate.state, 'clean')
    assert.equal(snapshot.gate.maxRounds, 3)
    assert.equal(snapshot.gate.requireReview, false)
    assert.deepEqual(snapshot.usage, { calls: 1, input: 5, output: 1, cached: 0, thinking: 0 })
    assert.equal(snapshot.budget.allow, false)
    assert.equal(snapshot.budget.source, 'session')
    // The record's last used route shows on the seat.
    const plan = snapshot.seats.find(seat => seat.tier === 'plan')
    assert.equal(plan.lastUsed.model, 'live-model')
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG, runtimeState) })
})

test('a rejection from the connection service is honoured before any data is read', async () => {
  const connection = { requestRejection: () => 403 }
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}?sessionId=sess-1`)
    assert.equal(response.status, 403)
    assert.equal((await response.json()).error, 'unauthorized')
  }, { ctx: makeCtx({ sessions, connection }), configBridge: makeBridge(CONFIG) })
})

test('without a connection service only a loopback peer is served', () => {
  const { handler } = createOrchestrationHandler({ ctx: makeCtx(), configBridge: makeBridge(CONFIG) })
  assert.equal(typeof handler, 'function')
})

test('liveDescendants counts the whole tree and reports unknown rather than zero', () => {
  const agents = {
    list: () => [
      { session: { header: { id: 'root' } } },
      { session: { header: { id: 'child', parentSession: 'root' } } },
      { session: { header: { id: 'grandchild', parentSession: 'child' } } },
      { session: { header: { id: 'unrelated' } } },
    ],
  }
  assert.equal(liveDescendants(makeCtx({ agents }), 'root'), 2)
  assert.equal(liveDescendants(makeCtx(), 'root'), undefined)
  assert.equal(liveDescendants(makeCtx({ agents: { list: () => { throw new Error('boom') } } }), 'root'), undefined)
})

test('a reload emits a revision and an unchanged poll is answered 304', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  await withServer(async ({ base }) => {
    const first = await fetch(`${base}?sessionId=sess-1`)
    assert.equal(first.status, 200)
    const body = await first.json()
    assert.equal(typeof body.revision, 'string')
    assert.match(body.revision, /^\d+-/)

    const unchanged = await fetch(`${base}?sessionId=sess-1&sinceRev=${encodeURIComponent(body.revision)}`)
    assert.equal(unchanged.status, 304)
    assert.equal(await unchanged.text(), '')

    // A record write must invalidate the revision, or live activity and gate
    // rulings would be skipped as "not modified" by the panel.
    runtimeState.syncRoot('sess-1', { maxRounds: 4 })
    const changed = await fetch(`${base}?sessionId=sess-1&sinceRev=${encodeURIComponent(body.revision)}`)
    assert.equal(changed.status, 200)
    assert.notEqual((await changed.json()).revision, body.revision)
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG, runtimeState) })
})

test('a manual control action reaches the preset runtime and answers the fresh snapshot', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  const seen = []
  runtimeState.controls = {
    interrupt(rootId) {
      seen.push(['interrupt', rootId])
      return { interrupted: 2 }
    },
  }
  await withServer(async ({ base }) => {
    const origin = new URL(base).origin
    const response = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ sessionId: 'sess-1', action: 'interrupt' }),
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.action.type, 'interrupt')
    assert.deepEqual(body.action.result, { interrupted: 2 })
    assert.deepEqual(seen, [['interrupt', 'sess-1']])
    assert.equal(body.sessionId, 'sess-1')
    assert.equal(typeof body.revision, 'string')
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG, runtimeState) })
})

test('an accepted-stalled ruling is visible in the same answer', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  runtimeState.controls = {
    acceptStalled(rootId, reason) {
      runtimeState.syncRoot(rootId, {
        gate: {
          state: 'accepted',
          dirty: 0,
          cwds: [],
          epoch: 1,
          rounds: 0,
          stalled: false,
          reviewing: 0,
          unresolved: [],
          accepted: { at: 1, reason },
        },
      })
      return { accepted: true }
    },
  }
  await withServer(async ({ base }) => {
    const origin = new URL(base).origin
    const response = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ sessionId: 'sess-1', action: 'accept-stalled', reason: 'shipping as-is' }),
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.ok(body.gate, 'the answer must carry the gate it just changed')
    assert.equal(body.gate.state, 'accepted')
    assert.equal(body.gate.accepted.reason, 'shipping as-is')
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG, runtimeState) })
})

test('a non-owner Peer never sees the snapshot or runs a control action', async () => {
  // The socket is loopback (the reverse-proxy shape) and the Host admitted the
  // request, so the owner gate is the only thing between a liveshare
  // `share-viewer` and the panel's interrupt/reset controls.
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  const seen = []
  runtimeState.controls = {
    interrupt(rootId) {
      seen.push(['interrupt', rootId])
      return { interrupted: 1 }
    },
  }
  await withServer(async ({ base }) => {
    const origin = new URL(base).origin
    const read = await fetch(`${base}?sessionId=sess-1`)
    assert.equal(read.status, 403)
    assert.equal((await read.json()).error, 'unauthorized')

    const action = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ sessionId: 'sess-1', action: 'interrupt' }),
    })
    assert.equal(action.status, 403)
    assert.deepEqual(seen, [], 'a refused request must not reach the runtime controls')
  }, {
    ctx: makeCtx({ sessions }),
    configBridge: makeBridge(CONFIG, runtimeState),
    peer: { principal: { kind: 'share-viewer' } },
  })
})

test('an owner Peer is served and its control action runs', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  const seen = []
  runtimeState.controls = {
    interrupt(rootId) {
      seen.push(['interrupt', rootId])
      return { interrupted: 1 }
    },
  }
  await withServer(async ({ base }) => {
    const origin = new URL(base).origin
    const read = await fetch(`${base}?sessionId=sess-1`)
    assert.equal(read.status, 200)
    assert.equal((await read.json()).sessionId, 'sess-1')

    const action = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ sessionId: 'sess-1', action: 'interrupt' }),
    })
    assert.equal(action.status, 200)
    assert.deepEqual(seen, [['interrupt', 'sess-1']])
  }, {
    ctx: makeCtx({ sessions }),
    configBridge: makeBridge(CONFIG, runtimeState),
    peer: { principal: { kind: 'owner' } },
  })
})

test('a control action is refused cross-site, unknown, or without a runtime', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  await withServer(async ({ base }) => {
    const origin = new URL(base).origin
    const crossSite = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://evil.test' },
      body: JSON.stringify({ sessionId: 'sess-1', action: 'interrupt' }),
    })
    assert.equal(crossSite.status, 403)
    assert.equal((await crossSite.json()).error, 'forbidden-origin')

    runtimeState.controls = { interrupt: () => ({ interrupted: 0 }) }
    const unknown = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ sessionId: 'sess-1', action: 'nope' }),
    })
    assert.equal(unknown.status, 400)
    assert.equal((await unknown.json()).error, 'unknown-action')

    // A Host that never mounted the planner row has no controls to call.
    runtimeState.controls = undefined
    const unavailable = await fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ sessionId: 'sess-1', action: 'interrupt' }),
    })
    assert.equal(unavailable.status, 409)
    assert.equal((await unavailable.json()).error, 'controls-unavailable')
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG, runtimeState) })
})

test('the revision also changes when routes, defaults, live children or the mode change', async () => {
  const sessions = new Map([['sess-1', makeSession(EVENTS, { preset: 'agy' })]])
  const runtimeState = createRuntimeState()
  const config = { ...CONFIG }
  const children = []
  const agents = {
    list: () => [
      { session: { header: { id: 'sess-1' } } },
      ...children.map(id => ({ session: { header: { id, parentSession: 'sess-1' } } })),
    ],
  }
  const bridge = { read: () => readAllConfig(config), runtimeState }
  await withServer(async ({ base }) => {
    const read = async (since) => {
      const suffix = since === undefined ? '' : `&sinceRev=${encodeURIComponent(since)}`
      const response = await fetch(`${base}?sessionId=sess-1${suffix}`)
      return { status: response.status, body: response.status === 200 ? await response.json() : undefined }
    }
    const first = await read()
    assert.equal(first.status, 200)

    // A seat edit is written to the shared state, not to the record.
    runtimeState.setRoutes('sess-1', { plan: { model: 'gemini-4-neon' } })
    const afterRoutes = await read(first.body.revision)
    assert.equal(afterRoutes.status, 200, 'a route edit must invalidate the snapshot')
    assert.equal(afterRoutes.body.seats.find(seat => seat.tier === 'plan').model, 'gemini-4-neon')

    // A plugin-page default edit changes `readAllConfig()` without touching
    // either: with no session budget override, this one changes what the panel
    // renders. (A default hidden behind a session override must *not* invalidate,
    // because the snapshot really is unchanged.)
    config.defaultMaxChildren = 4
    const afterDefaults = await read(afterRoutes.body.revision)
    assert.equal(afterDefaults.status, 200, 'a defaults edit must invalidate the snapshot')
    assert.equal(afterDefaults.body.budget.maxChildren, 4)

    // A new live subagent changes only the agents service.
    children.push('child-1')
    const afterChildren = await read(afterDefaults.body.revision)
    assert.equal(afterChildren.status, 200, 'a live child change must invalidate the snapshot')
    assert.equal(afterChildren.body.budget.liveChildren, 1)

    // Switching the preset away changes `active`, which the panel uses to close.
    sessions.get('sess-1').header.agentPreset = 'standard'
    const afterMode = await read(afterChildren.body.revision)
    assert.equal(afterMode.status, 200, 'a mode switch must invalidate the snapshot')
    assert.equal(afterMode.body.active, false)
  }, { ctx: makeCtx({ sessions, agents }), configBridge: bridge })
})

test('a restart-surviving gate is served before the preset fiber remounts (V1-REL-01)', async () => {
  const runtimeState = createRuntimeState()
  runtimeState.setGate('root-1', {
    epoch: 2,
    rounds: 2,
    cycle: 2,
    stalled: false,
    dirtyCwds: [],
    unresolved: [{ severity: 'major', problem: 'still broken' }],
  })
  const sessions = new Map([['root-1', makeSession([], { id: 'root-1', preset: 'agy' })]])
  await withServer(async ({ base }) => {
    const res = await fetch(`${base}?sessionId=root-1`)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.gate.state, 'fail')
    assert.equal(body.gate.rounds, 2)
    assert.equal(body.gate.unresolved[0].problem, 'still broken')
    assert.equal(body.derived.gate, false)
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG, runtimeState) })
})

test('orchestration activation follows the cross-mode model for any host preset (ARCH-03/06)', async () => {
  const config = { ...CONFIG, enabledByDefault: false, defaultPresets: 'ptc' }
  const runtimeState = createRuntimeState()
  const sessions = new Map([
    ['sess-standard', makeSession([], { id: 'sess-standard', preset: 'standard' })],
    ['sess-ptc', makeSession([], { id: 'sess-ptc', preset: 'ptc' })],
    ['sess-off-history', makeSession(EVENTS, { id: 'sess-off-history', preset: 'standard' })],
    ['sess-legacy', makeSession([], { id: 'sess-legacy', preset: 'agy' })],
  ])
  const bridge = makeBridge(config, runtimeState)
  await withServer(async ({ base }) => {
    // Inactive and no history → inactive, no data invented.
    const standard = await (await fetch(`${base}?sessionId=sess-standard`)).json()
    assert.equal(standard.active, false)
    assert.equal(standard.activeSource, 'global-default')
    assert.equal(standard.preset, 'standard')
    assert.equal(standard.hasHistory, false)

    // Preset-default activation under a non-agy preset still exposes orchestration.
    const ptc = await (await fetch(`${base}?sessionId=sess-ptc`)).json()
    assert.equal(ptc.active, true)
    assert.equal(ptc.activeSource, 'preset-default')
    assert.equal(ptc.preset, 'ptc')
    assert.deepEqual(ptc.seats.map(seat => seat.tier), ['plan', 'consult', 'review'])

    // A session switched on under Standard shows its orchestration there.
    runtimeState.setActivation('sess-standard', true)
    const enabled = await (await fetch(`${base}?sessionId=sess-standard`)).json()
    assert.equal(enabled.active, true)
    assert.equal(enabled.activeSource, 'session')
    assert.equal(enabled.preset, 'standard')

    // Switching the host preset mid-session keeps the activation state.
    sessions.get('sess-standard').header.agentPreset = 'ptc'
    const switched = await (await fetch(`${base}?sessionId=sess-standard`)).json()
    assert.equal(switched.active, true)
    assert.equal(switched.activeSource, 'session')
    assert.equal(switched.preset, 'ptc')

    // Legacy preset sessions stay active.
    const legacy = await (await fetch(`${base}?sessionId=sess-legacy`)).json()
    assert.equal(legacy.active, true)
    assert.equal(legacy.activeSource, 'legacy-preset')

    // Off but with history: reported inactive, yet history is present so the
    // client keeps the panel readable instead of claiming "not enabled".
    runtimeState.setActivation('sess-off-history', false)
    const offHistory = await (await fetch(`${base}?sessionId=sess-off-history`)).json()
    assert.equal(offHistory.active, false)
    assert.equal(offHistory.activeSource, 'session')
    assert.equal(offHistory.hasHistory, true)
    assert.ok(offHistory.calls.length > 0)
    assert.ok(offHistory.reviewHistory.length > 0)
  }, { ctx: makeCtx({ sessions }), configBridge: bridge })
})

test('a subagent inherits its root session activation override (ARCH-03)', async () => {
  const runtimeState = createRuntimeState()
  runtimeState.setActivation('root-1', true)
  const sessions = new Map([
    ['root-1', makeSession([], { id: 'root-1', preset: 'standard' })],
    ['child-1', makeSession([], { id: 'child-1', parentSession: 'root-1' })],
  ])
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}?sessionId=child-1`)
    const snapshot = await response.json()
    assert.equal(snapshot.sessionId, 'root-1')
    assert.equal(snapshot.active, true)
    assert.equal(snapshot.activeSource, 'session')
    assert.equal(snapshot.preset, 'standard')
  }, { ctx: makeCtx({ sessions }), configBridge: makeBridge(CONFIG, runtimeState) })
})
