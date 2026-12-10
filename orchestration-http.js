/*
 * Antigravity planner mode — the orchestration panel's HTTP surface.
 *
 * One read-only route, `GET /api/agy-mode/orchestration?sessionId=…`, which the
 * right-sidebar panel polls. It exists because the panel lives in the browser and
 * the facts it shows do not: the shared record is written by the preset runtime,
 * and the session's event log is Host state.
 *
 * Authorisation is this module's job for the same reason it is in
 * `config-http.js`: DSH's web server registers a raw handler and checks nothing
 * itself, so the request is offered to the `connection` service first and only a
 * loopback peer is served when that service is absent. The panel exposes models,
 * prompts (plans) and review findings — nothing that should answer to an
 * unauthenticated remote caller.
 *
 * The handler is a factory over injected services, so tests drive it with a real
 * ephemeral socket and plain session doubles, never the running profile.
 *
 * @module dsh-agy-mode/orchestration-http
 */

import { inspectSession, rejectionFor, rootSessionIdOf, sendJson } from './config-http.js'
import { buildOrchestrationSnapshot, readSessionEvents } from './orchestration-snapshot.js'

/** Exact path of the panel's snapshot route. */
export const ORCHESTRATION_PATH = '/api/agy-mode/orchestration'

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
 * How many live subagent sessions the task has.
 *
 * Returns `undefined` — not zero — when the `agents` service is not available:
 * "unknown" and "none" look the same in the panel otherwise, and a wrong zero
 * would suggest delegations were counted and found absent.
 */
export function liveDescendants(ctx, rootId) {
  if (typeof rootId !== 'string' || rootId.length === 0) return undefined
  const agents = serviceOf(ctx, 'agents')
  if (agents === undefined || typeof agents.list !== 'function') return undefined
  try {
    const seen = new Set([rootId])
    for (let added = true; added;) {
      added = false
      for (const agent of agents.list()) {
        const header = agent?.session?.header
        if (header === undefined) continue
        if (seen.has(header.id) || header.parentSession === undefined) continue
        if (!seen.has(header.parentSession)) continue
        seen.add(header.id)
        added = true
      }
    }
    return seen.size - 1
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

  const handler = async (req, res) => {
    try {
      const refusal = rejectionFor(ctx, req)
      if (refusal !== undefined) {
        sendJson(res, refusal, { ok: false, error: 'unauthorized', message: '此请求未被授权 / request not authorized' })
        return
      }
      const method = req?.method ?? 'GET'
      if (method !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
        return
      }
      if (configBridge === undefined) {
        sendJson(res, 503, { ok: false, error: 'unavailable', message: '编排接口不可用 / orchestration bridge is unavailable' })
        return
      }

      const url = new URL(req?.url ?? '/', 'http://127.0.0.1')
      const sessionId = param(url, 'sessionId')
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
      const record = runtimeState?.getRecord?.(rootId)
      const defaults = configBridge.read?.() ?? { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } }

      const payload = buildOrchestrationSnapshot({
        sessionId: rootId,
        preset: rootPreset,
        events: readSessionEvents(rootSession),
        record,
        defaults,
        routes: runtimeState?.getRoutes?.(rootId),
        budget: runtimeState?.getBudget?.(rootId),
        liveChildren: liveDescendants(ctx, rootId),
        // These two live on the preset row, which the Host cannot read; the
        // runtime publishes what it was configured with on every sync.
        maxRounds: typeof record?.maxRounds === 'number' ? record.maxRounds : undefined,
        requireReview: typeof record?.requireReview === 'boolean' ? record.requireReview : undefined,
      })

      sendJson(res, 200, payload)
    } catch (error) {
      const message = String(error?.message ?? error)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal', message })
      else res.destroy()
    }
  }

  return { handler, route: { kind: 'exact', path: ORCHESTRATION_PATH, handler } }
}
