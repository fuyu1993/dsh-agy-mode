/*
 * V1.1.1-FIX-10 — the HTTP surface compliance guard.
 *
 * The plugin's web routes exist to configure this profile and to show/control
 * the orchestration panel. They must never grow into a generic inference
 * endpoint (Google Antigravity ToS forbid a Raw Model Proxy and pooling one
 * personal OAuth login across callers). These tests pin the route surface and
 * the owner-only admission rule so a future route cannot slip in unnoticed.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

import { mountConfig, createRuntimeState } from '../config-runtime.js'
import { createConfigHandler, ROUTE_PREFIX } from '../config-http.js'
import {
  createOrchestrationHandler,
  ORCHESTRATION_ACTIONS,
  ORCHESTRATION_PATH,
} from '../orchestration-http.js'
import { readAllConfig } from '../config-model.js'

function makeBridge(config, runtimeState) {
  return {
    read: () => readAllConfig(config),
    writable: () => true,
    updateGlobal: async (patch) => { Object.assign(config, patch); return true },
    refreshModels: async () => true,
    doctor: async () => ({ ok: true }),
    runtimeState,
  }
}

/** One ephemeral server serving the config prefix and the orchestration route. */
async function withPluginServer(fn, options = {}) {
  const config = options.config ?? {}
  const runtimeState = createRuntimeState()
  const bridge = makeBridge(config, runtimeState)
  const ctx = options.ctx ?? { get: () => undefined }
  const peer = options.peer
  const configHandler = createConfigHandler({ ctx, configBridge: bridge })
  const orchestration = createOrchestrationHandler({ ctx, configBridge: bridge })
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    if (pathname === ORCHESTRATION_PATH) {
      void orchestration.handler(req, res, peer)
      return
    }
    void configHandler.handler(req, res, peer)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    await fn({ base: `http://127.0.0.1:${port}`, runtimeState, config })
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('V1.1.1-FIX-10: the plugin registers exactly the config and orchestration routes', async () => {
  const registered = []
  const webServer = {
    register(route) {
      registered.push(route)
      return () => {}
    },
  }
  const ctx = {
    provide() {},
    on() { return () => {} },
    get(name) { return name === 'webServer' ? webServer : undefined },
    inject(_services, fn) { fn({ get: (name) => (name === 'webServer' ? webServer : undefined) }) },
    effect(fn) { fn(); return () => {} },
  }
  mountConfig(ctx, {}, { reader: tier => ({ present: true, model: `m-${tier}` }), schedule: () => 0, cancel: () => {} })

  assert.deepEqual(
    registered.map(route => route.path).sort(),
    [ROUTE_PREFIX, ORCHESTRATION_PATH].sort(),
    'the HTTP surface must be exactly the config route and the orchestration view',
  )
  assert.equal(registered.length, 2)
  assert.deepEqual(
    registered.map(route => route.kind).sort(),
    ['exact', 'prefix'],
  )
})

test('V1.1.1-FIX-10: the route surface exposes no inference or model-proxy endpoint', async () => {
  // The orchestration actions are the four manual controls and nothing else.
  assert.deepEqual(ORCHESTRATION_ACTIONS, ['interrupt', 'reset-conversation', 'accept-stalled', 'reset-rounds'])
  for (const action of ORCHESTRATION_ACTIONS) {
    assert.ok(!/consult|review|run|prompt|infer|generate/i.test(action), `unexpected action ${action}`)
  }

  await withPluginServer(async ({ base }) => {
    // Plausible proxy paths all fall through to "unknown action" — the prefix
    // route must not have grown an inference verb.
    const probes = [
      ['GET', `${ROUTE_PREFIX}/consult`],
      ['POST', `${ROUTE_PREFIX}/consult`],
      ['POST', `${ROUTE_PREFIX}/generate`],
      ['POST', `${ROUTE_PREFIX}/v1/chat/completions`],
      ['POST', `${ROUTE_PREFIX}/chat/completions`],
      ['POST', `${ROUTE_PREFIX}/stream`],
      ['GET', `${ROUTE_PREFIX}/models`],
    ]
    for (const [method, url] of probes) {
      const response = await fetch(`${base}${url}`, {
        method,
        headers: method === 'POST' ? { 'content-type': 'application/json', origin: base } : {},
        ...method === 'POST' ? { body: JSON.stringify({ prompt: 'hello' }) } : {},
      })
      assert.equal(response.status, 404, `${method} ${url} must not exist`)
      const body = await response.json()
      assert.equal(body.ok, false)
      assert.equal('text' in body || 'answer' in body || 'choices' in body, false, `${method} ${url} must not return a model answer`)
    }

    // An unknown orchestration action is rejected, not routed to agy.
    const action = await fetch(`${base}${ORCHESTRATION_PATH}?sessionId=s1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ sessionId: 's1', action: 'consult' }),
    })
    assert.equal(action.status, 400)
    assert.equal((await action.json()).error, 'unknown-action')
  }, {
    peer: { principal: { kind: 'owner' } },
    ctx: {
      get(name) {
        if (name !== 'sessions') return undefined
        return {
          get: id => (id === 's1'
            ? { header: { id: 's1', agentPreset: 'standard' }, snapshotEvents: () => [] }
            : undefined),
        }
      },
    },
  })
})

test('V1.1.1-FIX-10: every non-owner peer kind is refused on both routes, reads included', async () => {
  const peers = [
    { principal: { kind: 'share-viewer' } },
    { principal: { kind: 'remote-access' } },
    { principal: { kind: 'share-editor' } },
    { principal: {} },
    {},
    null,
  ]
  for (const peer of peers) {
    await withPluginServer(async ({ base }) => {
      const readConfig = await fetch(`${base}${ROUTE_PREFIX}/config`)
      assert.equal(readConfig.status, 403, `${JSON.stringify(peer)} must not read config`)
      const writeConfig = await fetch(`${base}${ROUTE_PREFIX}/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: base },
        body: JSON.stringify({ scope: 'global', tiers: { plan: { model: 'x' } } }),
      })
      assert.equal(writeConfig.status, 403, `${JSON.stringify(peer)} must not write config`)
      const doctor = await fetch(`${base}${ROUTE_PREFIX}/doctor`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: base },
        body: '{}',
      })
      assert.equal(doctor.status, 403, `${JSON.stringify(peer)} must not run doctor`)
      // The orchestration read-only view is owner-only too: the snapshot lists
      // the task's routes, spend and findings — single-user data.
      const view = await fetch(`${base}${ORCHESTRATION_PATH}?sessionId=s1`)
      assert.equal(view.status, 403, `${JSON.stringify(peer)} must not read the orchestration view`)
      const control = await fetch(`${base}${ORCHESTRATION_PATH}?sessionId=s1`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: base },
        body: JSON.stringify({ sessionId: 's1', action: 'interrupt' }),
      })
      assert.equal(control.status, 403, `${JSON.stringify(peer)} must not run manual controls`)
    }, { peer })
  }
})

test('V1.1.1-FIX-10: an owner peer is served regardless of the socket; old hosts stay fail-closed', async () => {
  // Remote pairing: the socket looks remote, the Host admitted an owner peer.
  await withPluginServer(async ({ base }) => {
    const config = await fetch(`${base}${ROUTE_PREFIX}/config`)
    assert.equal(config.status, 200)
    // Passed the owner gate: a missing sessionId is the route's 400, not a 403.
    const view = await fetch(`${base}${ORCHESTRATION_PATH}`)
    assert.equal(view.status, 400)
  }, { peer: { principal: { kind: 'owner' } } })

  // Legacy host (no peer argument): the connection service's refusal is honored
  // and the loopback fallback only accepts loopback sockets — never a public one.
  const legacyCtx = { get: name => (name === 'connection' ? { requestRejection: () => 403 } : undefined) }
  await withPluginServer(async ({ base }) => {
    const response = await fetch(`${base}${ROUTE_PREFIX}/config`)
    assert.equal(response.status, 403, 'a connection-level refusal must not be bypassed')
  }, { ctx: legacyCtx })
})
