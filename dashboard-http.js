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

/** Route prefix; the client and the tests share this constant. */
export const ROUTE_PREFIX = '/api/agy-dashboard'

/** Bytes of request body tolerated on POST; the routes take no payload. */
const MAX_BODY = 4 * 1024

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

/**
 * Build the route handler.
 *
 * @param options - `{ ctx, store, quota }`, where `quota` is an object with
 *   `read({ force })` returning the cached-or-fresh quota snapshot.
 * @returns an async `(req, res)` handler and its disposer-free registration data.
 */
export function createDashboardHandler(options) {
  const { ctx, store } = options
  const quota = options.quota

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
        const snapshot = store.snapshot({
          rootId: param(url, 'rootId'),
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

      sendJson(res, 404, { ok: false, error: 'unknown-action', message: `未知动作 / unknown action: ${action}` })
    } catch (error) {
      const message = String(error?.message ?? error)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'internal', message })
      else res.destroy()
    }
  }

  return { handler, route: { kind: 'prefix', path: ROUTE_PREFIX, handler } }
}

/** Largest request body accepted by a route that expects none. */
export const MAX_REQUEST_BODY = MAX_BODY
