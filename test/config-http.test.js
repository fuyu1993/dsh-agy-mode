import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

import { createRuntimeState } from '../config-runtime.js'
import { readAllConfig } from '../config-model.js'
import { createConfigHandler, ROUTE_PREFIX, rejectionFor, sameOrigin } from '../config-http.js'

/**
 * Bind the handler on a real ephemeral loopback port.
 *
 * A hand-rolled req/res double would be easier, but the things worth testing
 * here are the ones that only exist over HTTP: origin checking, the status a
 * refused request gets, and whether an unread POST body keeps the socket alive.
 *
 * `options.peer` is the third argument the Host passes to the handler (the
 * admitted Peer). Leaving it undefined reproduces a Host older than 0.2.2-rc.2
 * and the two-argument call every other test here makes.
 */
async function withServer(fn, options = {}) {
  const ctx = options.ctx ?? { get: () => undefined }
  const configBridge = options.configBridge
  const peer = options.peer
  const { handler, route } = createConfigHandler({ ctx, configBridge })
  const server = createServer((req, res) => { void handler(req, res, peer) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const base = `http://127.0.0.1:${port}${ROUTE_PREFIX}`
  try {
    await fn({ base, route })
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

/** A config bridge over one plain config object, so a write is observable. */
function makeBridge(config, runtimeState = createRuntimeState()) {
  return {
    read: () => readAllConfig(config),
    writable: () => true,
    updateGlobal: async (patch) => { Object.assign(config, patch); return true },
    refreshModels: async () => true,
    runtimeState,
  }
}

/** Session fixtures: one mid-task, one still blank before its first message. */
function makeSessions() {
  return new Map([
    ['sess-active', {
      header: { id: 'sess-active', agentPreset: 'agy' },
      snapshotEvents: () => [{ type: 'user/message' }],
    }],
    ['sess-blank', {
      header: { id: 'sess-blank', agentPreset: 'standard' },
      snapshotEvents: () => [{ type: 'agent-preset/selected', data: { agentPreset: 'agy' } }],
    }],
  ])
}

test('the route is registered under the shared prefix', async () => {
  await withServer(async ({ route }) => {
    assert.equal(route.kind, 'prefix')
    assert.equal(route.path, '/api/agy-mode')
    assert.equal(typeof route.handler, 'function')
  })
})

test('a rejected request is refused before any data is built', async () => {
  // Legacy branch: hosts older than 0.2.2-rc.2 gated the request through
  // `connection.requestRejection`, so the plugin deferred to its verdict. That
  // method is gone on every release this package declares (0.4.0-alpha.1
  // included) and the loopback fallback below is what runs there; this test
  // keeps the branch honest for an old host that still provides it.
  const ctx = { get: name => (name === 'connection' ? { requestRejection: () => 401 } : undefined) }
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/config`)
    assert.equal(response.status, 401)
    const body = await response.json()
    assert.equal(body.ok, false)
    assert.equal(body.error, 'unauthorized')
  }, { ctx })
})

test('without a connection service only a loopback peer is served', () => {
  // Failing open here would publish the task's model routes to anything that
  // reached the port.
  const ctx = { get: () => undefined }
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '127.0.0.1' } }), undefined)
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '::1' } }), undefined)
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '::ffff:127.0.0.1' } }), undefined)
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '192.168.1.20' } }), 403)
  // A missing remote address is not evidence of a loopback caller.
  assert.equal(rejectionFor(ctx, {}), 403)
  assert.equal(rejectionFor(ctx, { socket: {} }), 403)
})

test('an admitted Peer is authorised by its principal, not by the socket address', () => {
  // The Host ran `webserver/authorize` before calling the handler and passes the
  // outcome as the third argument. Being authenticated is not being authorised:
  // `auth: 'required'` only proves that *some* live Peer called, and 0.4 mints
  // non-owner principals too (liveshare's `share-viewer`, remote-access policy
  // rows). A loopback socket is exactly what a reverse proxy produces, so it
  // must not stand in for an owner.
  const ctx = { get: () => undefined }
  const owner = { principal: { kind: 'owner' } }
  const loopback = { socket: { remoteAddress: '127.0.0.1' } }
  const remote = { socket: { remoteAddress: '10.0.0.5' } }

  // Owner: admitted wherever the Host accepted the request.
  assert.equal(rejectionFor(ctx, loopback, owner), undefined)
  assert.equal(rejectionFor(ctx, remote, owner), undefined)
  assert.equal(rejectionFor(ctx, {}, owner), undefined)

  // Any other principal is refused, including from a loopback socket.
  assert.equal(rejectionFor(ctx, loopback, { principal: { kind: 'share-viewer' } }), 403)
  assert.equal(rejectionFor(ctx, remote, { principal: { kind: 'share-viewer' } }), 403)
  // Fail closed on a Peer this code cannot read: no principal is not an owner.
  assert.equal(rejectionFor(ctx, loopback, {}), 403)
  assert.equal(rejectionFor(ctx, loopback, { principal: {} }), 403)
  assert.equal(rejectionFor(ctx, loopback, null), 403)
})

test('a non-owner Peer never reaches the configuration', async () => {
  // The socket is loopback here — the reverse-proxy shape — and the Host has
  // admitted the request, so only the owner gate can stop it.
  const config = { skipStartupQuestions: true }
  let writes = 0
  const bridge = {
    ...makeBridge(config),
    updateGlobal: async (patch) => { writes += 1; Object.assign(config, patch); return true },
  }
  await withServer(async ({ base }) => {
    const read = await fetch(`${base}/config`)
    assert.equal(read.status, 403)
    assert.equal((await read.json()).error, 'unauthorized')

    const write = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'global', behavior: { skipStartupQuestions: false } }),
    })
    assert.equal(write.status, 403)
    assert.equal(writes, 0, 'a refused request must not reach the bridge')
    assert.equal(config.skipStartupQuestions, true)

    const doctor = await fetch(`${base}/doctor`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(doctor.status, 403)
  }, { configBridge: bridge, peer: { principal: { kind: 'share-viewer' } } })
})

test('an owner Peer is served', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/config`)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).ok, true)
  }, { configBridge: makeBridge({}), peer: { principal: { kind: 'owner' } } })
})

test('sameOrigin fills in the scheme default port on both sides before comparing', () => {
  const request = (origin, host, extra = {}) => ({ headers: { origin, host, ...extra } })

  // The origin omits the default port; the server listens on another one.
  assert.equal(sameOrigin(request('http://127.0.0.1', '127.0.0.1:8080')), false)
  assert.equal(sameOrigin(request('http://127.0.0.1:8080', '127.0.0.1:8080')), true)
  assert.equal(sameOrigin(request('http://127.0.0.1', '127.0.0.1:80')), true)
  assert.equal(sameOrigin(request('http://127.0.0.1', '127.0.0.1')), true)
  assert.equal(sameOrigin(request('https://example.com', 'example.com:443')), true)
  assert.equal(sameOrigin(request('https://example.com:443', 'example.com')), true)
  assert.equal(sameOrigin(request('https://example.com', 'example.com:8443')), false)
  // IPv6 hosts are bracketed on both sides.
  assert.equal(sameOrigin(request('http://[::1]:8080', '[::1]:8080')), true)
  assert.equal(sameOrigin(request('http://[::1]', '[::1]:80')), true)
  assert.equal(sameOrigin(request('http://[::1]', '[::1]:8080')), false)
  assert.equal(sameOrigin(request('http://127.0.0.1:80', '127.0.0.1:8080', { 'sec-fetch-site': 'cross-site' })), false)
})

test('an unknown action is a 404, not a crash', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/snapshot`)
    assert.equal(response.status, 404)
  })
})

test('the config route is 503 when no bridge is mounted', async () => {
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/config`)
    assert.equal(response.status, 503)
  })
})

test('GET/POST /config reads session preset status and writes global or per-session overrides', async () => {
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
  const sessions = makeSessions()
  const ctx = { get: name => (name === 'sessions' ? sessions : undefined) }
  const configBridge = makeBridge(config, runtimeState)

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

test('a behaviour switch saved from a session-scoped dialog still persists globally', async () => {
  // The switches are process-wide, so the dialog has nowhere else to put them.
  // Dropping the write — which the previous revision did — closed the dialog on
  // a change that never happened.
  const config = { skipStartupQuestions: true, interruptOnUserMessage: true }
  const ctx = { get: name => (name === 'sessions' ? makeSessions() : undefined) }
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess-active',
        scope: 'session',
        behavior: { skipStartupQuestions: false },
      }),
    })
    assert.equal(response.status, 200)
    assert.equal(config.skipStartupQuestions, false)
    const body = await response.json()
    assert.equal(body.defaults.behavior.skipStartupQuestions, false)
  }, { ctx, configBridge: makeBridge(config) })
})

test('an Origin of null is refused, and a same-origin write on a paired host is allowed', async () => {
  const config = { skipStartupQuestions: true }
  await withServer(async ({ base }) => {
    const nullOrigin = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'null' },
      body: JSON.stringify({ scope: 'global', behavior: { skipStartupQuestions: false } }),
    })
    assert.equal(nullOrigin.status, 403)
    assert.equal(config.skipStartupQuestions, true)

    // Same origin as the request's own Host header: allowed, whatever the port.
    const sameOrigin = await fetch(`${base}/config`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base.replace(/\/api\/agy-mode$/, ''),
      },
      body: JSON.stringify({ scope: 'global', behavior: { skipStartupQuestions: false } }),
    })
    assert.equal(sameOrigin.status, 200)
    assert.equal(config.skipStartupQuestions, false)
  }, { configBridge: makeBridge(config) })
})

test('an Origin that omits the port cannot write to a server on another port', async () => {
  // `Sec-Fetch-Site` is only `same-site` across ports, so the Origin/Host port
  // comparison is the guard that has to catch this.
  const config = { skipStartupQuestions: true }
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1' },
      body: JSON.stringify({ scope: 'global', behavior: { skipStartupQuestions: false } }),
    })
    assert.equal(response.status, 403)
    assert.equal(config.skipStartupQuestions, true)
  }, { configBridge: makeBridge(config) })
})

test('a refreshModels request runs the Host probe instead of a polled nonce', async () => {
  // The page used to bump a volatile field every time, which cost a one-second
  // timer for the whole profile; the button now asks the route directly.
  let probes = 0
  const bridge = { ...makeBridge({}), refreshModels: async () => { probes += 1; return true } }
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshModels: true }),
    })
    assert.equal(response.status, 200)
    assert.equal(probes, 1)
  }, { configBridge: bridge })
})

test('tier enabled switches persist globally, override per session, and clear with the session', async () => {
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
  }
  const runtimeState = createRuntimeState()
  const sessions = makeSessions()
  const ctx = { get: name => (name === 'sessions' ? sessions : undefined) }
  const configBridge = makeBridge(config, runtimeState)

  await withServer(async ({ base }) => {
    const post = async (body) => {
      const res = await fetch(`${base}/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      assert.equal(res.status, 200)
      return res.json()
    }

    // Global off: a blank (new) session inherits it…
    const blankOff = await post({ scope: 'global', tiers: { plan: { enabled: false } } })
    assert.equal(blankOff.effective.tiers.plan.enabled, false)
    assert.equal(config.planEnabled, false)
    // …and turning planning off never inherits into review.
    assert.equal(blankOff.effective.tiers.review.enabled, true)

    // Session-scoped on: wins for that task only, global row untouched.
    const sessOn = await post({ sessionId: 'sess-active', scope: 'session', tiers: { plan: { enabled: true } } })
    assert.equal(sessOn.effective.tiers.plan.enabled, true)
    assert.equal(config.planEnabled, false)

    // Clearing the session falls back to the (still off) global default.
    const cleared = await post({ sessionId: 'sess-active', scope: 'global', clearSession: true })
    assert.equal(cleared.effective.tiers.plan.enabled, false)
  }, { ctx, configBridge })
})

test('the config payload carries scene presets and cumulative stats', async () => {
  const config = {}
  const runtimeState = createRuntimeState()
  runtimeState.recordUsage('task-1', { calls: 1, input: 100, output: 20, cached: 60 })
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/config`)
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual(body.presets.map(preset => preset.id), ['frugal', 'balanced', 'strict'])
    assert.equal(body.stats.today.calls, 1)
    // `cached` is a sibling of `input`, not a subset: 60/(100+60) ≈ 38%.
    assert.equal(body.stats.today.cacheHitPct, 38)
    assert.equal(body.stats.week.input, 100)
    assert.equal(body.defaults.reviewPolicy.adaptiveReview, false)
    assert.equal(body.defaults.guardrails.softCallLimit, 0)
    assert.deepEqual(body.defaults.cli.allowedRoots, [])
    assert.equal(body.defaults.repo.allowRepoConfig, true)
  }, { configBridge: makeBridge(config, runtimeState) })
})

test('UX-01: config payload resolves scene presets from the account model catalog', async () => {
  const config = {
    modelCatalog: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-pro-orchestrator', 'gemini-4-hydrogen', 'gemini-3.8-flash'].join('\n'),
  }
  await withServer(async ({ base }) => {
    const response = await fetch(`${base}/config`)
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual(body.presets.map(preset => preset.id), ['frugal', 'balanced', 'strict'])
    assert.equal(body.presets.find(preset => preset.id === 'strict').tiers.plan.model, 'gemini-4-neon')
    assert.equal(body.presets.find(preset => preset.id === 'balanced').tiers.plan.model, 'gemini-4-carbon')
    assert.equal(body.presets.find(preset => preset.id === 'frugal').tiers.consult.effort, 'none')
    assert.deepEqual(body.efforts.slice(0, 2), ['none', 'low'])
  }, { configBridge: makeBridge(config) })

  // When the catalog only offers Flash, no preset may point at a flagship the
  // account cannot use (the reason hard-coded neon/carbon ids were a bug).
  const free = { modelCatalog: 'gemini-3.8-flash' }
  await withServer(async ({ base }) => {
    const body = await (await fetch(`${base}/config`)).json()
    const models = new Set(body.presets.flatMap(preset => Object.values(preset.tiers).map(tier => tier.model)))
    assert.deepEqual([...models], ['gemini-3.8-flash'])
  }, { configBridge: makeBridge(free) })
})

test('the manual doctor requires POST, same origin and a Host implementation', async () => {
  const sessions = makeSessions()
  const ctx = { get: name => (name === 'sessions' ? { get: id => sessions.get(id) } : undefined) }
  const config = {}
  const bridge = makeBridge(config)
  bridge.doctor = async (options) => ({ ok: true, checkedAt: 'now', cwd: options.cwd, auth: { status: 'ok' } })
  await withServer(async ({ base }) => {
    const origin = new URL(base).origin
    const post = await fetch(`${base}/doctor`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ sessionId: 'sess-active' }),
    })
    assert.equal(post.status, 200)
    const report = await post.json()
    assert.equal(report.auth.status, 'ok')
    assert.equal(report.cwd, sessions.get('sess-active').header.cwd)

    const get = await fetch(`${base}/doctor`)
    assert.equal(get.status, 405)

    const crossSite = await fetch(`${base}/doctor`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://evil.test' },
      body: '{}',
    })
    assert.equal(crossSite.status, 403)

    assert.equal((await fetch(`${base}/config`)).status, 200)
  }, { ctx, configBridge: bridge })

  await withServer(async ({ base }) => {
    const origin = new URL(base).origin
    const response = await fetch(`${base}/doctor`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: '{}',
    })
    assert.equal(response.status, 503)
    assert.equal((await response.json()).error, 'unavailable')
  }, { ctx, configBridge: makeBridge({}) })
})

test('the config payload carries what the task repo policy did, when known (V1-UX-03)', async () => {
  const config = {}
  const runtimeState = createRuntimeState()
  const bridge = makeBridge(config, runtimeState)
  const sessions = makeSessions()
  const ctx = {
    get(name) {
      if (name === 'sessions') return { get: id => sessions.get(id) }
      if (name === 'workingDirectory') return { get: () => undefined }
      return undefined
    },
  }
  // Never reviewed: the dialog must be able to tell "no review yet" (null) from
  // "the checkout has no policy" (an absent-summary object).
  runtimeState.syncRoot('sess-active', {
    repoPolicy: {
      status: 'degraded',
      present: true,
      trusted: false,
      provenance: 'dirty',
      warnings: ['the file could not be proven unchanged (dirty)'],
    },
  })
  await withServer(async ({ base }) => {
    const reviewed = await (await fetch(`${base}/config?sessionId=sess-active`)).json()
    assert.equal(reviewed.session.repoPolicy.status, 'degraded')
    assert.equal(reviewed.session.repoPolicy.provenance, 'dirty')
    assert.deepEqual(reviewed.session.repoPolicy.warnings, ['the file could not be proven unchanged (dirty)'])

    const neverReviewed = await (await fetch(`${base}/config?sessionId=sess-untouched`)).json()
    assert.equal(neverReviewed.session.repoPolicy, null)
  }, { ctx, configBridge: bridge })

  // A summary the runtime never published reads as null, not as an empty object.
  runtimeState.syncRoot('sess-active', { repoPolicy: null })
  assert.equal(runtimeState.getRecord('sess-active').repoPolicy, null)
})

test('GET reports activation from the unified model with activeSource and host preset (ARCH-03/06)', async () => {
  const config = { enabledByDefault: false, defaultPresets: 'ptc' }
  const runtimeState = createRuntimeState()
  const sessions = new Map([
    ['sess-standard', { header: { id: 'sess-standard', agentPreset: 'standard' }, snapshotEvents: () => [] }],
    ['sess-ptc', { header: { id: 'sess-ptc', agentPreset: 'ptc' }, snapshotEvents: () => [] }],
    ['sess-legacy', { header: { id: 'sess-legacy', agentPreset: 'agy' }, snapshotEvents: () => [{ type: 'user/message' }] }],
  ])
  const ctx = { get: name => (name === 'sessions' ? { get: id => sessions.get(id) } : undefined) }
  const bridge = makeBridge(config, runtimeState)
  await withServer(async ({ base }) => {
    const standard = await (await fetch(`${base}/config?sessionId=sess-standard`)).json()
    assert.equal(standard.active, false)
    assert.equal(standard.activeSource, 'global-default')
    assert.equal(standard.preset, 'standard')
    assert.deepEqual(standard.defaults.activation, { enabledByDefault: false, defaultPresets: ['ptc'] })
    assert.equal(standard.session.activeOverride, null)

    const ptc = await (await fetch(`${base}/config?sessionId=sess-ptc`)).json()
    assert.equal(ptc.active, true)
    assert.equal(ptc.activeSource, 'preset-default')
    assert.equal(ptc.preset, 'ptc')

    const legacy = await (await fetch(`${base}/config?sessionId=sess-legacy`)).json()
    assert.equal(legacy.active, true)
    assert.equal(legacy.activeSource, 'legacy-preset')

    // A session override outranks defaults and legacy compatibility.
    runtimeState.setActivation('sess-legacy', false)
    runtimeState.setActivation('sess-standard', true)
    const legacyOff = await (await fetch(`${base}/config?sessionId=sess-legacy`)).json()
    assert.equal(legacyOff.active, false)
    assert.equal(legacyOff.activeSource, 'session')
    assert.equal(legacyOff.session.activeOverride, false)
    const standardOn = await (await fetch(`${base}/config?sessionId=sess-standard`)).json()
    assert.equal(standardOn.active, true)
    assert.equal(standardOn.activeSource, 'session')
    assert.equal(standardOn.session.activeOverride, true)
  }, { ctx, configBridge: bridge })
})

test('POST writes session activation, clears it, and persists global/preset defaults (ARCH-03/06)', async () => {
  const config = { enabledByDefault: false, defaultPresets: '' }
  const runtimeState = createRuntimeState()
  const sessions = new Map([
    ['sess-1', { header: { id: 'sess-1', agentPreset: 'standard' }, snapshotEvents: () => [{ type: 'user/message' }] }],
  ])
  const ctx = { get: name => (name === 'sessions' ? { get: id => sessions.get(id) } : undefined) }
  const bridge = makeBridge(config, runtimeState)
  const post = (base, body) => fetch(`${base}/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  await withServer(async ({ base }) => {
    // Session toggle through `active`.
    const enable = await post(base, { sessionId: 'sess-1', scope: 'session', active: true })
    assert.equal(enable.status, 200)
    let body = await enable.json()
    assert.equal(body.active, true)
    assert.equal(body.activeSource, 'session')
    assert.equal(body.session.activeOverride, true)
    assert.equal(runtimeState.getActivation('sess-1'), true)
    assert.equal(config.enabledByDefault, false, 'a session toggle must not change the global default')

    // Session toggle through `sessionActive` (used with a global save).
    const disable = await post(base, { sessionId: 'sess-1', scope: 'session', sessionActive: false })
    body = await disable.json()
    assert.equal(body.active, false)
    assert.equal(runtimeState.getActivation('sess-1'), false)

    // Clearing the override returns to the default policy.
    const cleared = await post(base, { sessionId: 'sess-1', scope: 'session', clearActive: true })
    body = await cleared.json()
    assert.equal(body.session.activeOverride, null)
    assert.equal(body.activeSource, 'global-default')
    assert.equal(runtimeState.getActivation('sess-1'), undefined)

    // Global master switch via scope: global active.
    const globalOn = await post(base, { scope: 'global', active: true })
    body = await globalOn.json()
    assert.equal(config.enabledByDefault, true)
    assert.equal(body.active, true)
    assert.equal(body.activeSource, 'global-default')

    // Preset allow-list + global toggle through the activation object.
    const policy = await post(base, {
      scope: 'global',
      activation: { enabledByDefault: false, defaultPresets: ' ptc \nstandard\nptc ' },
    })
    body = await policy.json()
    assert.equal(config.enabledByDefault, false)
    assert.equal(config.defaultPresets, 'ptc\nstandard')
    assert.deepEqual(body.defaults.activation, { enabledByDefault: false, defaultPresets: ['ptc', 'standard'] })

    // A global save triggered by alsoSaveDefault carries both session override and policy.
    const both = await post(base, {
      sessionId: 'sess-1',
      scope: 'session',
      alsoSaveDefault: true,
      sessionActive: true,
      activation: { enabledByDefault: true, defaultPresets: ['ptc'] },
    })
    body = await both.json()
    assert.equal(body.active, true)
    assert.equal(body.activeSource, 'session')
    assert.equal(config.enabledByDefault, true)
    assert.equal(config.defaultPresets, 'ptc')
  }, { ctx, configBridge: bridge })
})

test('GET resolves a child session activation from the task root preset (ARCH-03)', async () => {
  const config = { enabledByDefault: false, defaultPresets: 'standard' }
  const runtimeState = createRuntimeState()
  const sessions = new Map([
    ['sess-root', { header: { id: 'sess-root', agentPreset: 'standard' }, snapshotEvents: () => [] }],
    ['sess-child', { header: { id: 'sess-child', parentSession: 'sess-root' }, snapshotEvents: () => [] }],
  ])
  const ctx = { get: name => (name === 'sessions' ? { get: id => sessions.get(id) } : undefined) }
  const bridge = makeBridge(config, runtimeState)
  await withServer(async ({ base }) => {
    const child = await (await fetch(`${base}/config?sessionId=sess-child`)).json()
    assert.equal(child.rootId, 'sess-root')
    assert.equal(child.preset, undefined, 'the child has no recorded preset of its own')
    assert.equal(child.active, true)
    assert.equal(child.activeSource, 'preset-default')
  }, { ctx, configBridge: bridge })
})

test('V1.1.1-FIX-09: a scene write without an enabled flag preserves the switched-off tier in both scopes', async () => {
  const config = {
    planModel: 'gemini-4-hydrogen',
    planEffort: 'high',
    consultModel: 'gemini-3.8-flash',
    consultEffort: 'low',
    reviewModel: 'gemini-4-hydrogen',
    reviewEffort: 'high',
    reviewEnabled: false,
    defaultAllowSubagents: true,
    defaultMaxChildren: 2,
    defaultMaxDepth: 1,
    skipStartupQuestions: true,
    interruptOnUserMessage: true,
  }
  const runtimeState = createRuntimeState()
  const sessions = makeSessions()
  const ctx = { get: name => (name === 'sessions' ? sessions : undefined) }
  const configBridge = makeBridge(config, runtimeState)
  const scene = {
    plan: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
    consult: { model: 'gemini-4-hydrogen', effort: 'medium' },
    review: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
  }

  await withServer(async ({ base }) => {
    const post = async (body) => {
      const res = await fetch(`${base}/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      assert.equal(res.status, 200)
      return res.json()
    }

    // A global scene: review was switched off and stays off, the models change.
    const globalScene = await post({ scope: 'global', tiers: scene })
    assert.equal(config.reviewEnabled, false, 'the global review switch must stay off')
    assert.equal(globalScene.effective.tiers.review.enabled, false)
    assert.equal(globalScene.effective.tiers.review.model, 'gemini-4-hydrogen')
    assert.equal(globalScene.effective.tiers.review.effort, 'xhigh')

    // A session-scoped scene: same contract on the per-session override.
    await post({ sessionId: 'sess-active', scope: 'session', tiers: { plan: { enabled: false } } })
    const sessionScene = await post({ sessionId: 'sess-active', scope: 'session', tiers: scene })
    assert.equal(sessionScene.effective.tiers.review.enabled, false, 'the session review switch must stay off')
    assert.equal(sessionScene.effective.tiers.plan.enabled, false, 'the session plan switch must stay off')
    assert.equal(sessionScene.effective.tiers.review.model, 'gemini-4-hydrogen')
    // The scene does not leak the disabled flag into the global row either.
    assert.equal(config.planEnabled, undefined)
  }, { ctx, configBridge })
})
