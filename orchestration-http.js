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
 * Authorisation follows the same rule as `config-http.js`: DSH's web server
 * gates a route before the handler runs (`auth` defaults to `'required'`, and
 * the admitted `Peer` comes from `dsh-client-connection`), so this route also
 * declares no `auth` field and never `'anonymous'`. The panel exposes models,
 * prompts (plans) and review findings: nothing that should answer to an
 * unauthenticated remote caller. The POST is also same-origin guarded, because a
 * cross-site form can reach a loopback port.
 *
 * That gate has two halves, and the second one is the one 0.4 forced: the Host's
 * `required` policy proves only that some live Peer sent the request, so the
 * handler also checks the admitted Peer's principal (`peer?.principal.kind ===
 * 'owner'`) exactly like DSH's own management routes. Without it a reverse proxy
 * onto `127.0.0.1` plus a non-owner Peer (liveshare `share-viewer`, a
 * remote-access policy row) could drive the panel's control actions. Only when
 * no Peer arrives at all — a Host older than 0.2.2-rc.2, or a two-argument test
 * call — does the loopback fallback below decide.
 *
 * （中文）与 `config-http.js` 同一条规则：不声明 `auth`、不得声明 `anonymous`，
 * 并且必须校验第 3 参 `peer` —— 非 owner Peer 一律 403，因为 Host 的
 * `required` 只保证「是任意存活 Peer」，0.4 确实会签发非 owner Peer。只有
 * `peer === undefined` 时才退回 `rejectionFor` 的回环兜底（旧宿主与单测双参调用）。
 * 也**不要**再调 `connection.admit(request)`：Host 已在 handler 之前完成认证，
 * 重复调用既是重复认证，又同样放过非 owner Peer。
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

/** How many task snapshots one handler keeps in its poll cache. */
export const ORCHESTRATION_CACHE_LIMIT = 32

/** Actions the panel may ask the planner runtime to perform. */
export const ORCHESTRATION_ACTIONS = [
  'interrupt',
  'reset-conversation',
  'accept-stalled',
  'reset-rounds',
  'confirm-preflight',
  'mark-false-positive',
  'adopt-rubric',
  'sync-plan-todos',
]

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

/** A cheap, content-stable fingerprint of the newest event in a tail window. */
function lastEventSignature(events) {
  if (!Array.isArray(events) || events.length === 0) return ''
  try {
    return JSON.stringify(events[events.length - 1])
  } catch {
    return ''
  }
}

/**
 * Append fields to an already-serialized JSON object without re-stringifying
 * the whole payload. This is what lets the poll path reuse one serialization
 * for both the digest input and the HTTP response body.
 */
function appendJsonFields(json, fields) {
  const encoded = []
  for (const [key, value] of fields) {
    let text
    try {
      text = JSON.stringify(value)
    } catch {
      continue
    }
    if (text === undefined) continue
    encoded.push(`${JSON.stringify(key)}:${text}`)
  }
  if (encoded.length === 0) return json
  const end = json.lastIndexOf('}')
  if (end < 0) return json
  const prefix = json.slice(0, end)
  return `${prefix}${prefix.length > 1 ? ',' : ''}${encoded.join(',')}${json.slice(end)}`
}

/** Write a pre-serialized JSON body with the exact headers sendJson uses. */
function sendSerializedJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

/** Answer 304 with the same validation headers the route always sent. */
function sendNotModified(res, revision) {
  res.writeHead(304, {
    etag: `"${revision}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end()
}

/**
 * Build the panel route handler.
 *
 * @param options - `{ ctx, configBridge }`; the bridge is the same object the
 *   config route uses, so the record, routes and budget are read from one place.
 * @returns an async `(req, res, peer)` handler and its registration data.
 */
export function createOrchestrationHandler(options) {
  const { ctx, configBridge } = options
  /**
   * PERF-05: per-root poll cache.
   *
   * A poll is mostly a question about one task. The entry holds the light
   * input signature, the projected payload, its revision and the already
   * serialized GET body. An unchanged poll answers from the bytes; a changed
   * input re-projects and reuses one serialization for both the digest and the
   * response. POST always re-projects because its answer carries the action
   * that just ran (and must not be served from GET cache bytes).
   */
  const cache = new Map()
  const stats = {
    projections: 0,
    serializations: 0,
    digests: 0,
    cacheHits: 0,
    cacheMisses: 0,
    notModified: 0,
    eventReads: 0,
  }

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

  const handler = async (req, res, peer) => {
    try {
      const refusal = rejectionFor(ctx, req, peer)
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
      const previous = cache.get(rootId)
      const seq = typeof rootSession?.seq === 'number' ? rootSession.seq : undefined
      let events
      let eventsSig
      if (method === 'GET' && previous !== undefined && previous.session === rootSession && seq !== undefined && previous.seq === seq) {
        // An append-only session's seq proves the tail window is unchanged: the
        // cache entry's event array is still exactly what readSessionEvents
        // would return, so a cached poll does not even walk the event log.
        events = previous.events
        eventsSig = previous.eventsSig
      } else {
        stats.eventReads += 1
        events = readSessionEvents(rootSession)
        const last = lastEventSignature(events)
        eventsSig = `${seq === undefined ? '' : `seq:${seq}:`}ev:${events.length}:${last}`
      }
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
          if (type === 'interrupt') result = await controls.interrupt?.(rootId)
          else if (type === 'reset-conversation') result = await controls.resetConversation?.(rootId)
          else if (type === 'accept-stalled') result = await controls.acceptStalled?.(rootId, reason)
          else if (type === 'reset-rounds') result = await controls.resetRounds?.(rootId)
          else if (type === 'confirm-preflight') result = await controls.confirmPreflight?.(rootId)
          else if (type === 'mark-false-positive') {
            result = await controls.markFalsePositive?.(rootId, {
              ...typeof body.payload === 'object' && body.payload !== null ? body.payload : {},
              ...typeof body.findingId === 'string' ? { findingId: body.findingId } : {},
              ...typeof body.problem === 'string' ? { problem: body.problem } : {},
              ...typeof body.file === 'string' ? { file: body.file } : {},
              ...typeof body.line === 'number' ? { line: body.line } : {},
              ...typeof body.severity === 'string' ? { severity: body.severity } : {},
            })
          } else if (type === 'adopt-rubric') {
            result = await controls.adoptRubric?.(rootId, {
              key: body.key,
              confirm: body.confirm === true,
            })
          } else if (type === 'sync-plan-todos') {
            result = await controls.syncPlanTodos?.(rootId)
          }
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
      const routes = runtimeState?.getRoutes?.(rootId)
      const budget = runtimeState?.getBudget?.(rootId)
      const liveChildren = liveDescendants(ctx, rootId)
      // These two live on the preset row, which the Host cannot read; the
      // runtime publishes what it was configured with on every sync.
      const maxRounds = typeof record?.maxRounds === 'number' ? record.maxRounds : undefined
      const requireReview = typeof record?.requireReview === 'boolean' ? record.requireReview : undefined
      // The durable gate, read only when the in-memory record has none: a
      // panel opened right after a restart must show the task that was left
      // blocked, not a clean slate (V1-REL-01).
      const persistedGate = typeof runtimeState?.getGate === 'function' ? runtimeState.getGate(rootId) : undefined
      const falsePositives = typeof runtimeState?.getFalsePositives === 'function'
        ? runtimeState.getFalsePositives(rootId)
        : undefined
      // OBS-03: optional persisted history. The store normally merges it into
      // getRecord already; passing it to the snapshot too keeps a runtime that
      // exposes getHistory without merging equally faithful.
      const history = typeof runtimeState?.getHistory === 'function' ? runtimeState.getHistory(rootId) : undefined

      // The light signature names every input that can change the projection.
      // It is intentionally not the payload hash: a poll that matches it can
      // skip the projection, the payload serialization and the SHA-256 digest.
      let signature
      try {
        signature = JSON.stringify([
          rootId,
          rootPreset,
          activation.active,
          activation.source,
          record?.revision ?? 0,
          record?.updatedAt ?? 0,
          routes ?? null,
          budget ?? null,
          defaults ?? null,
          liveChildren ?? null,
          maxRounds ?? null,
          requireReview ?? null,
          persistedGate ?? null,
          falsePositives ?? null,
          history?.updatedAt ?? 0,
          Array.isArray(history?.calls) ? history.calls.length : 0,
          Array.isArray(history?.reviews) ? history.reviews.length : 0,
          eventsSig,
        ])
      } catch {
        signature = undefined
      }

      const entry = cache.get(rootId)
      if (method === 'GET' && signature !== undefined && entry !== undefined && entry.signature === signature) {
        stats.cacheHits += 1
        if (param(url, 'sinceRev') === entry.revision) {
          stats.notModified += 1
          sendNotModified(res, entry.revision)
          return
        }
        sendSerializedJson(res, 200, entry.body)
        return
      }

      stats.cacheMisses += 1
      stats.projections += 1
      const payload = buildOrchestrationSnapshot({
        sessionId: rootId,
        preset: rootPreset,
        active: activation.active,
        activeSource: activation.source,
        events,
        record,
        defaults,
        routes,
        budget,
        liveChildren,
        maxRounds,
        requireReview,
        persistedGate,
        falsePositives,
        history,
      })

      // The revision names everything the panel polls, so it is a digest of the
      // assembled snapshot rather than of one input: the record (calls, gate,
      // activity, conversation), the session event log (steps, verdicts) *and*
      // the inputs the Host assembles from — preset/mode, routes, budget, global
      // defaults and live child count. Hashing only the record made the panel
      // answer 304 forever after a seat edit, a mode switch or a subagent change.
      const { updatedAt, ...stablePayload } = payload
      const stableJson = JSON.stringify(stablePayload)
      stats.serializations += 1
      const digest = createHash('sha256').update(stableJson).digest('hex').slice(0, 16)
      stats.digests += 1
      const revision = `${record?.revision ?? 0}-${digest}`
      // One serialization feeds both the digest and the response: the cached
      // GET body is the stable payload with the volatile fields appended.
      const getBody = appendJsonFields(stableJson, [['updatedAt', updatedAt], ['revision', revision]])
      const responseBody = action === undefined
        ? getBody
        : appendJsonFields(stableJson, [['updatedAt', updatedAt], ['revision', revision], ['action', action]])

      if (cache.size >= ORCHESTRATION_CACHE_LIMIT && !cache.has(rootId)) {
        const oldest = cache.keys().next().value
        if (oldest !== undefined) cache.delete(oldest)
      }
      cache.set(rootId, {
        signature,
        revision,
        payload,
        body: getBody,
        events,
        eventsSig,
        seq,
        session: rootSession,
      })

      if (method === 'GET' && param(url, 'sinceRev') === revision) {
        stats.notModified += 1
        sendNotModified(res, revision)
        return
      }
      sendSerializedJson(res, 200, responseBody)
    } catch (error) {
      const message = String(error?.message ?? error)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal', message })
      else res.destroy()
    }
  }

  return {
    handler,
    route: { kind: 'exact', path: ORCHESTRATION_PATH, handler },
    /**
     * PERF-05 observability: projection/serialization/digest counters and the
     * number of cached roots. Tests use these instead of fragile timing
     * thresholds to prove an unchanged poll is a cache hit.
     */
    cacheStats: () => ({ ...stats, entries: cache.size }),
  }
}
