/*
 * Antigravity planner mode — the dashboard's HTTP surface.
 *
 * DSH's web server hands a route raw `(req, res)` and performs no authentication
 * of its own (verified: `dsh-host-webserver` contains no auth, token or origin
 * check, and its `register` only stores the handler). So authorisation is this
 * module's job, not the host's, and it is done the way the other plugins in this
 * profile do it: ask the `connection` service whether the request should be
 * rejected, and refuse when it says so.
 *
 * Why HTTP at all, when the plugin already pushes data through volatile config
 * fields: a volatile write recomposes the whole profile configuration, which is
 * far too heavy to do per second. A read-only route with an ETag costs a header
 * exchange when nothing changed, and the client only polls while visible.
 *
 * The handler is a pure factory over an injected store, so tests drive it with
 * plain request/response doubles and never bind a real socket.
 *
 * @module dsh-agy-mode/dashboard-http
 */

import { createHash } from 'node:crypto'
import { AGY_EFFORTS, TIERS } from './config-model.js'

/** Route prefix; the client and the tests share this constant. */
export const ROUTE_PREFIX = '/api/agy-dashboard'

/** Maximum accepted JSON request body for config writes. */
const MAX_BODY_BYTES = 16 * 1024

/** Write a JSON response with the headers a browser poll needs. */
function sendJson(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  })
  res.end(body)
}

/** Reply 304 with no body, which is what makes polling nearly free. */
function sendNotModified(res, etag) {
  res.writeHead(304, { etag, 'cache-control': 'no-store' })
  res.end()
}

/**
 * Whether this request may read the dashboard.
 *
 * `connection.requestRejection` is the host's own gate — it already knows about
 * pairing and remote-access policy — so its verdict is treated as final rather
 * than re-derived here. A missing `connection` service means the profile has no
 * remote surface at all, in which case only a loopback peer is accepted: failing
 * open would expose token totals to anyone who can reach the port.
 *
 * @param ctx - the plugin context.
 * @param req - the incoming request.
 * @returns a status code to refuse with, or undefined to allow.
 */
export function rejectionFor(ctx, req) {
  let connection
  try {
    connection = ctx.get('connection')
  } catch {
    connection = undefined
  }
  if (connection !== undefined && typeof connection.requestRejection === 'function') {
    const rejection = connection.requestRejection({ headers: req?.headers ?? {} })
    if (rejection !== undefined && rejection !== null) {
      return typeof rejection === 'number' ? rejection : 403
    }
    return undefined
  }
  const remote = req?.socket?.remoteAddress
  if (typeof remote === 'string') {
    const loopback = remote === '::1' || remote === '127.0.0.1' || remote.startsWith('127.') || remote.startsWith('::ffff:127.')
    if (!loopback) return 403
  }
  return undefined
}

/** Stable ETag for a value: the same snapshot must produce the same tag. */
export function etagOf(value) {
  return `"${createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 16)}"`
}

/** Read a query parameter, ignoring empty values. */
function param(url, name) {
  const value = url.searchParams.get(name)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Same-origin guard for mutating POST endpoints. */
function sameOrigin(req) {
  if (String(req?.headers?.['sec-fetch-site'] ?? '').toLowerCase() === 'cross-site') return false
  const origin = req?.headers?.origin
  if (typeof origin !== 'string' || origin.length === 0 || origin === 'null') return true
  let parsed
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const requestHost = String(req?.headers?.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
    return requestHost === '127.0.0.1' || requestHost === 'localhost' || requestHost === '::1'
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

/** Read and parse one bounded JSON body. */
async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.length
    if (size > MAX_BODY_BYTES) throw new Error('body too large')
    chunks.push(buf)
  }
  if (chunks.length === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw new Error('invalid JSON body')
  }
}

/** Walk `parentSession` links so subagents resolve to their task root. */
function rootSessionIdOf(ctx, session) {
  if (session === undefined) return undefined
  let header = session.header
  if (header === undefined) return undefined
  const seen = new Set([header.id])
  let sessions
  try {
    sessions = ctx.get('sessions')
  } catch {
    sessions = undefined
  }
  while (header.parentSession !== undefined && !seen.has(header.parentSession)) {
    const parent = sessions?.get?.(header.parentSession)
    if (parent === undefined) return header.parentSession
    seen.add(parent.header.id)
    header = parent.header
  }
  return header.id
}

/**
 * Inspect one DSH session to determine its active agent preset and whether it
 * is still blank (before the first user message / turn).
 */
function inspectSession(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    return { preset: undefined, isBlank: true, rootId: undefined }
  }
  let sessions
  try {
    sessions = ctx.get('sessions')
  } catch {
    sessions = undefined
  }
  const session = sessions?.get?.(sessionId)
  if (session === undefined) {
    return { preset: undefined, isBlank: true, rootId: sessionId }
  }
  let preset = session.header?.agentPreset
  let isBlank = true
  try {
    const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
    for (const event of events) {
      if (event?.type === 'agent-preset/selected') {
        const value = event.data?.agentPreset
        if (typeof value === 'string' && value.length > 0) preset = value
      } else if (event?.type === 'user/message' || event?.type === 'turn/start' || event?.type === 'assistant/message') {
        isBlank = false
      }
    }
  } catch {
    // Fall back to immutable header.
  }
  return { preset, isBlank, rootId: rootSessionIdOf(ctx, session) ?? sessionId }
}

/** Normalize one tier override input (`{ model?, effort? }`). */
function normalizeTierInput(raw) {
  if (raw === undefined || raw === null || typeof raw !== 'object') return undefined
  const out = {}
  if (typeof raw.model === 'string') out.model = raw.model.trim()
  if (typeof raw.effort === 'string') {
    const trimmed = raw.effort.trim()
    if (trimmed === '' || AGY_EFFORTS.includes(trimmed)) out.effort = trimmed
  }
  return out
}

/** Normalize one delegation budget input. */
function normalizeDelegationInput(raw) {
  if (raw === undefined || raw === null || typeof raw !== 'object') return undefined
  const maxChildren = typeof raw.maxChildren === 'number' && Number.isFinite(raw.maxChildren)
    ? Math.max(0, Math.min(16, Math.trunc(raw.maxChildren)))
    : undefined
  const maxDepth = typeof raw.maxDepth === 'number' && Number.isFinite(raw.maxDepth)
    ? Math.max(0, Math.min(8, Math.trunc(raw.maxDepth)))
    : undefined
  const allow = typeof raw.allow === 'boolean' ? raw.allow : undefined
  if (allow === undefined && maxChildren === undefined && maxDepth === undefined) return undefined
  return { allow, maxChildren, maxDepth }
}

/** Merge persisted defaults with optional per-task overrides for the UI. */
function buildConfigPayload(ctx, configBridge, sessionId) {
  const info = inspectSession(ctx, sessionId)
  const defaults = configBridge.read()
  const rootId = info.rootId
  const sessionRoutes = rootId === undefined ? undefined : configBridge.runtimeState?.getRoutes(rootId)
  const sessionBudget = rootId === undefined ? undefined : configBridge.runtimeState?.getBudget(rootId)
  const effectiveTiers = {}
  for (const tier of TIERS) {
    const base = defaults.tiers[tier] ?? {}
    const specific = sessionRoutes?.[tier]
    const fallback = tier === 'review' ? sessionRoutes?.plan : undefined
    const model = specific?.model !== undefined
      ? (specific.model || undefined)
      : (fallback?.model !== undefined ? (fallback.model || undefined) : base.model)
    const effort = specific?.effort !== undefined
      ? (specific.effort || undefined)
      : (fallback?.effort !== undefined ? (fallback.effort || undefined) : base.effort)
    effectiveTiers[tier] = {
      ...model === undefined ? {} : { model },
      ...effort === undefined ? {} : { effort },
    }
  }
  return {
    ok: true,
    active: info.preset === 'agy',
    preset: info.preset,
    isBlank: info.isBlank,
    rootId,
    writable: configBridge.writable?.() === true,
    defaults: {
      tiers: defaults.tiers,
      delegation: defaults.delegation,
      behavior: defaults.behavior,
    },
    session: {
      hasRoutes: sessionRoutes !== undefined,
      routes: sessionRoutes ?? null,
      hasBudget: sessionBudget !== undefined,
      budget: sessionBudget ?? null,
    },
    effective: {
      tiers: effectiveTiers,
      delegation: sessionBudget ?? defaults.delegation,
      behavior: defaults.behavior,
    },
    catalog: defaults.catalog,
    catalogAt: defaults.catalogAt,
    efforts: [...AGY_EFFORTS],
  }
}

/**
 * Build the route handler.
 *
 * @param options - `{ ctx, store, quota, configBridge }`, where `quota` is an object with
 *   `read({ force })` returning the cached-or-fresh quota snapshot and `configBridge`
 *   exposes live read/write access to global defaults and per-session overrides.
 * @returns an async `(req, res)` handler and its disposer-free registration data.
 */
export function createDashboardHandler(options) {
  const { ctx, store } = options
  const quota = options.quota
  const configBridge = options.configBridge

  const handler = async (req, res) => {
    try {
      const refusal = rejectionFor(ctx, req)
      if (refusal !== undefined) {
        sendJson(res, refusal, { ok: false, error: 'unauthorized', message: '此请求未被授权 / request not authorized' })
        return
      }

      const method = req?.method ?? 'GET'
      const url = new URL(req?.url ?? '/', 'http://127.0.0.1')
      const action = url.pathname.slice(ROUTE_PREFIX.length).replace(/^\/+|\/+$/g, '')

      if (action === 'snapshot') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
          return
        }
        // `quota.read` is async (it may start a probe), and an un-awaited Promise
        // serialises as `{}` — the panel would then show "unavailable" forever.
        // The probe itself is non-blocking: it returns the cached reading and
        // refreshes in the background.
        const quotaValue = quota === undefined ? undefined : await quota.read({ force: false })
        const sessionId = param(url, 'sessionId')
        const resolvedRootId = param(url, 'rootId') ?? (sessionId === undefined ? undefined : inspectSession(ctx, sessionId).rootId)
        const snapshot = store.snapshot({
          rootId: resolvedRootId,
          consoleCallId: param(url, 'consoleCallId'),
          quota: quotaValue,
        })
        // The parse cursor lets the client ask only for new console lines.
        const sinceRaw = param(url, 'consoleSince')
        const since = sinceRaw === undefined ? undefined : Number.parseInt(sinceRaw, 10)
        if (snapshot.console !== undefined) {
          // Translate an absolute cursor into the retained ring. A cursor that has
          // fallen behind eviction is clamped to the oldest retained line rather
          // than silently returning nothing for the rest of the call.
          const base = snapshot.console.base ?? 0
          const requested = Number.isFinite(since) && since >= 0 ? since : base
          const from = Math.max(0, requested - base)
          snapshot.console.from = from
          snapshot.console.lines = snapshot.console.lines.slice(from)
          snapshot.console.nextSince = base + from + snapshot.console.lines.length
        }
        // The ETag must ignore fields that change on a clock alone. `version`
        // already covers every real mutation (a call starting or finishing, a
        // console line, a quota refresh), so hashing the whole snapshot would
        // defeat the cache: `elapsedMs` differs on every request while a call
        // runs, and every poll would rebuild the payload for nothing.
        // Hash the query too: two tasks (or two cursors) at the same store version
        // are different responses, and a shared ETag would hand one client the
        // other's body.
        const etag = etagOf({
          version: snapshot.version,
          rootId: snapshot.rootId,
          consoleCallId: snapshot.console?.callId,
          since: snapshot.console?.nextSince,
          quota: snapshot.quota,
        })
        const ifNoneMatch = req?.headers?.['if-none-match']
        if (typeof ifNoneMatch === 'string' && ifNoneMatch === etag) {
          sendNotModified(res, etag)
          return
        }
        sendJson(res, 200, snapshot, { etag })
        return
      }

      if (action === 'history') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
          return
        }
        const rootId = param(url, 'rootId')
        const payload = rootId === undefined
          ? { ok: true, tasks: store.tasks() }
          : { ok: true, rootId, calls: store.historyOf(rootId) }
        sendJson(res, 200, payload, { etag: etagOf(payload) })
        return
      }

      if (action === 'quota/refresh') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
          return
        }
        if (quota === undefined) {
          sendJson(res, 503, { ok: false, error: 'unavailable', message: '额度查询不可用 / quota probing is unavailable' })
          return
        }
        // Drain any body: an unread body keeps the socket alive.
        req.resume()
        sendJson(res, 200, await quota.read({ force: true }))
        return
      }

      if (action === 'config') {
        if (configBridge === undefined) {
          sendJson(res, 503, { ok: false, error: 'unavailable', message: '配置接口不可用 / config bridge is unavailable' })
          return
        }
        if (method === 'GET' || method === 'HEAD') {
          const sessionId = param(url, 'sessionId')
          sendJson(res, 200, buildConfigPayload(ctx, configBridge, sessionId))
          return
        }
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
          return
        }
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: 'forbidden-origin', message: '拒绝跨站写入 / cross-site write rejected' })
          return
        }
        let body
        try {
          body = await readJsonBody(req)
        } catch (error) {
          sendJson(res, 400, { ok: false, error: 'bad-request', message: String(error?.message ?? error) })
          return
        }
        const sessionId = typeof body.sessionId === 'string' && body.sessionId.length > 0 ? body.sessionId : undefined
        if (body.refreshModels === true) {
          await configBridge.refreshModels?.()
          sendJson(res, 200, buildConfigPayload(ctx, configBridge, sessionId))
          return
        }
        const info = inspectSession(ctx, sessionId)
        const scope = body.scope === 'session' && info.rootId !== undefined ? 'session' : 'global'
        const saveGlobal = scope === 'global' || body.alsoSaveDefault === true

        if (body.clearSession === true && info.rootId !== undefined) {
          configBridge.runtimeState?.clearRoutes(info.rootId)
          configBridge.runtimeState?.clearBudget(info.rootId)
        }

        if (scope === 'session' && info.rootId !== undefined && body.clearSession !== true) {
          if (body.tiers !== undefined && typeof body.tiers === 'object') {
            const prev = configBridge.runtimeState?.getRoutes(info.rootId) ?? {}
            const next = {
              plan: { ...(prev.plan ?? {}) },
              consult: { ...(prev.consult ?? {}) },
              review: { ...(prev.review ?? {}) },
            }
            for (const tier of TIERS) {
              const normalized = normalizeTierInput(body.tiers[tier])
              if (normalized === undefined) continue
              if (normalized.model !== undefined) next[tier].model = normalized.model
              if (normalized.effort !== undefined) next[tier].effort = normalized.effort
            }
            configBridge.runtimeState?.setRoutes(info.rootId, next)
          }
          const normalizedBudget = normalizeDelegationInput(body.delegation)
          if (normalizedBudget !== undefined) {
            const cur = configBridge.runtimeState?.getBudget(info.rootId) ?? configBridge.read().delegation
            const maxChildren = normalizedBudget.maxChildren ?? cur.maxChildren
            const maxDepth = normalizedBudget.maxDepth ?? cur.maxDepth
            const rawAllow = normalizedBudget.allow ?? cur.allow
            configBridge.runtimeState?.setBudget(info.rootId, {
              allow: Boolean(rawAllow) && maxChildren > 0 && maxDepth > 0,
              maxChildren,
              maxDepth,
            })
          }
        }

        if (saveGlobal) {
          const patch = {}
          if (body.tiers !== undefined && typeof body.tiers === 'object') {
            for (const tier of TIERS) {
              const normalized = normalizeTierInput(body.tiers[tier])
              if (normalized === undefined) continue
              if (normalized.model !== undefined) patch[`${tier}Model`] = normalized.model
              if (normalized.effort !== undefined) patch[`${tier}Effort`] = normalized.effort
            }
          }
          const normalizedBudget = normalizeDelegationInput(body.delegation)
          if (normalizedBudget !== undefined) {
            if (normalizedBudget.allow !== undefined) patch.defaultAllowSubagents = normalizedBudget.allow
            if (normalizedBudget.maxChildren !== undefined) patch.defaultMaxChildren = normalizedBudget.maxChildren
            if (normalizedBudget.maxDepth !== undefined) patch.defaultMaxDepth = normalizedBudget.maxDepth
          }
          if (body.behavior !== undefined && typeof body.behavior === 'object') {
            if (typeof body.behavior.skipStartupQuestions === 'boolean') {
              patch.skipStartupQuestions = body.behavior.skipStartupQuestions
            }
            if (typeof body.behavior.interruptOnUserMessage === 'boolean') {
              patch.interruptOnUserMessage = body.behavior.interruptOnUserMessage
            }
          }
          if (Object.keys(patch).length > 0) {
            const saved = await configBridge.updateGlobal?.(patch)
            if (saved === false) {
              sendJson(res, 500, { ok: false, error: 'save-failed', message: '写入配置失败 / failed to persist settings' })
              return
            }
          }
        }

        sendJson(res, 200, buildConfigPayload(ctx, configBridge, sessionId))
        return
      }

      sendJson(res, 404, { ok: false, error: 'unknown-action', message: `未知动作 / unknown action: ${action}` })
    } catch (error) {
      const message = String(error?.message ?? error)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal', message })
      else res.destroy()
    }
  }

  return { handler, route: { kind: 'prefix', path: ROUTE_PREFIX, handler } }
}
