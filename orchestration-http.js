/*
 * Antigravity planner mode — the orchestration panel's HTTP surface.
 *
 * One route, `/api/agy-mode/orchestration`, with two verbs:
 *
 *   GET   `?sessionId=…[&sinceRev=…]`  the snapshot the right-sidebar panel polls
 *   POST  `{ sessionId, action, reason? }`  the panel's manual control actions
 *
 * It exists because the panel lives in the browser and the facts it shows do not:
 * the shared record is written by the Host-level planner runtime, and the session's event log
 * is Host state. The controls follow the same rule as the review gate: the user
 * acts, DSH never lets the model act on its own behalf. Every action is carried
 * out by the planner runtime through `runtimeState.controls`, which is why a Host
 * without that runtime answers "controls unavailable" instead of guessing.
 *
 * Authorisation is this module's job for the same reason it is in
 * `config-http.js`: DSH's web server registers a raw handler and checks nothing
 * itself, so the request is offered to the `connection` service first and only a
 * loopback peer is served when that service is absent. The panel exposes models,
 * prompts (plans) and review findings — nothing that should answer to an
 * unauthenticated remote caller. The POST is also same-origin guarded, because a
 * cross-site form can reach a loopback port.
 *
 * The handler is a factory over injected services, so tests drive it with a real
 * ephemeral socket and plain session doubles, never the running profile.
 *
 * @module dsh-agy-mode/orchestration-http
 */

import { createHash } from 'node:crypto'

import { inspectSession, readJsonBody, rejectionFor, rootSessionIdOf, sameOrigin, sendJson } from './config-http.js'
import { resolveSessionActivation } from './config-model.js'
import { buildOrchestrationSnapshot, readSessionEvents } from './orchestration-snapshot.js'
// CHORE-02: one implementation, shared with the planner runtime's delegation guard.
import { liveDescendants } from './shared.js'
export { liveDescendants }

/** Exact path of the panel's snapshot route. */
export const ORCHESTRATION_PATH = '/api/agy-mode/orchestration'

/** Actions the panel may ask the planner runtime to perform. */
export const ORCHESTRATION_ACTIONS = ['interrupt', 'reset-conversation', 'accept-stalled', 'reset-rounds']

/** Read a query parameter, ignoring empty values. */
function param(url, name) {
  const value = url.searchParams.get(name)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Read a Cordis service without letting an absent registry throw. */
function serviceOf(ctx, name) {
  try {
    return ctx?.get?.(name)
  } catch {
    return undefined
  }
}

/**
 * Build the panel route handler.
 *
 * @param options - `{ ctx, configBridge }`; the bridge is the same object the
 *   config route uses, so the record, routes and budget are read from one place.
 * @returns an async `(req, res)` handler and its registration data.
 */
export function createOrchestrationHandler(options) {
  const { ctx, configBridge } = options

  /**
   * The state controls the planner runtime published, if it is mounted.
   *
   * A Host process that never loaded the planner row (or a runtime built before
   * this feature) has none; answering "controls unavailable" is honest, while a
   * silent no-op would look like a button that does nothing.
   */
  const controlsOf = (runtimeState) => {
    const controls = runtimeState?.controls
    return controls !== undefined && controls !== null && typeof controls === 'object' ? controls : undefined
  }

  const handler = async (req, res) => {
    try {
      const refusal = rejectionFor(ctx, req)
      if (refusal !== undefined) {
        sendJson(res, refusal, { ok: false, error: 'unauthorized', message: '此请求未被授权 / request not authorized' })
        return
      }
      const method = req?.method ?? 'GET'
      if (method !== 'GET' && method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      if (configBridge === undefined) {
        sendJson(res, 503, { ok: false, error: 'unavailable', message: '编排接口不可用 / orchestration bridge is unavailable' })
        return
      }

      const url = new URL(req?.url ?? '/', 'http://127.0.0.1')
      let sessionId = param(url, 'sessionId')
      let body = {}
      if (method === 'POST') {
        // A cross-site form can post to a loopback port; the same-origin guard
        // is what stops it, not the loopback check above.
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: 'forbidden-origin', message: '拒绝跨站写入 / cross-site write rejected' })
          return
        }
        try {
          body = await readJsonBody(req)
        } catch (error) {
          sendJson(res, 400, { ok: false, error: 'bad-request', message: String(error?.message ?? error) })
          return
        }
        if (sessionId === undefined && typeof body.sessionId === 'string' && body.sessionId.length > 0) {
          sessionId = body.sessionId
        }
      }
      if (sessionId === undefined) {
        sendJson(res, 400, { ok: false, error: 'sessionId-required' })
        return
      }

      const sessions = serviceOf(ctx, 'sessions')
      const session = sessions?.get?.(sessionId)
      if (session === undefined) {
        sendJson(res, 404, { ok: false, error: 'session not found' })
        return
      }

      // A subagent's request is answered for the whole task: the panel is a view
      // of one orchestration, and a child shares its root's gate and budget.
      const info = inspectSession(ctx, sessionId)
      const rootId = info.rootId ?? rootSessionIdOf(ctx, session) ?? sessionId
      const rootSession = rootId === sessionId ? session : sessions?.get?.(rootId) ?? session
      // The mode is the *task's*, not the child's: a subagent session may carry
      // no preset of its own, and answering "inactive" for it would close a panel
      // its root legitimately owns.
      const rootPreset = rootId === sessionId ? info.preset : inspectSession(ctx, rootId).preset

      const runtimeState = configBridge.runtimeState
      const defaults = configBridge.read?.() ?? { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } }
      const events = readSessionEvents(rootSession)
      // ARCH-03/06: activation is orthogonal to the host preset. A session
      // switched on under Standard/PTC/Creator/Minimal stays active, a legacy
      // preset === 'agy' session remains active, and switching the preset of
      // an explicitly enabled session never turns it off.
      const activation = typeof configBridge.resolveActivation === 'function'
        ? configBridge.resolveActivation(rootId, rootPreset)
        : resolveSessionActivation({
            override: runtimeState?.getActivation?.(rootId),
            preset: rootPreset,
            defaults: defaults.activation,
          })

      // Manual control runs before the snapshot is assembled, so the answer
      // already reflects the ruling the user just made.
      let action
      if (method === 'POST') {
        const type = typeof body.action === 'string' ? body.action : ''
        if (!ORCHESTRATION_ACTIONS.includes(type)) {
          sendJson(res, 400, { ok: false, error: 'unknown-action', message: `未知动作 / unknown action: ${type}` })
          return
        }
        const controls = controlsOf(runtimeState)
        if (controls === undefined) {
          sendJson(res, 409, {
            ok: false,
            error: 'controls-unavailable',
            message: '当前任务没有可用的运行时控制，通常是规划端尚未加载 / the planner runtime is not mounted for this task',
          })
          return
        }
        const reason = typeof body.reason === 'string' ? body.reason.slice(0, 300) : undefined
        let result
        try {
          if (type === 'interrupt') result = controls.interrupt?.(rootId)
          else if (type === 'reset-conversation') result = controls.resetConversation?.(rootId)
          else if (type === 'accept-stalled') result = controls.acceptStalled?.(rootId, reason)
          else if (type === 'reset-rounds') result = controls.resetRounds?.(rootId)
          if (result === undefined) throw new Error(`${type} is not available`)
        } catch (error) {
          sendJson(res, 500, { ok: false, error: 'action-failed', message: String(error?.message ?? error) })
          return
        }
        action = { type, result }
      }
      // Read the record after the action: a stalled ruling rewrites the gate, and
      // answering with the pre-action copy would make the button look ignored.
      const record = runtimeState?.getRecord?.(rootId)

      const payload = buildOrchestrationSnapshot({
        sessionId: rootId,
        preset: rootPreset,
        active: activation.active,
        activeSource: activation.source,
        events,
        record,
        defaults,
        routes: runtimeState?.getRoutes?.(rootId),
        budget: runtimeState?.getBudget?.(rootId),
        liveChildren: liveDescendants(ctx, rootId),
        // These two live on the preset row, which the Host cannot read; the
        // runtime publishes what it was configured with on every sync.
        maxRounds: typeof record?.maxRounds === 'number' ? record.maxRounds : undefined,
        requireReview: typeof record?.requireReview === 'boolean' ? record.requireReview : undefined,
        // The durable gate, read only when the in-memory record has none: a
        // panel opened right after a restart must show the task that was left
        // blocked, not a clean slate (V1-REL-01).
        persistedGate: typeof runtimeState?.getGate === 'function' ? runtimeState.getGate(rootId) : undefined,
      })

      // The revision names everything the panel polls, so it is a digest of the
      // assembled snapshot rather than of one input: the record (calls, gate,
      // activity, conversation), the session event log (steps, verdicts) *and*
      // the inputs the Host assembles from — preset/mode, routes, budget, global
      // defaults and live child count. Hashing only the record made the panel
      // answer 304 forever after a seat edit, a mode switch or a subagent change.
      const { updatedAt: _updatedAt, ...stablePayload } = payload
      const digest = createHash('sha256').update(JSON.stringify(stablePayload)).digest('hex').slice(0, 16)
      const revision = `${record?.revision ?? 0}-${digest}`
      if (method === 'GET' && param(url, 'sinceRev') === revision) {
        res.writeHead(304, {
          etag: `"${revision}"`,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end()
        return
      }

      sendJson(res, 200, {
        ...payload,
        revision,
        ...action === undefined ? {} : { action },
      })
    } catch (error) {
      const message = String(error?.message ?? error)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal', message })
      else res.destroy()
    }
  }

  return { handler, route: { kind: 'exact', path: ORCHESTRATION_PATH, handler } }
}
