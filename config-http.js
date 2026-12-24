/*
 * Antigravity planner mode — the quick-configuration HTTP surface.
 *
 * One route, `/api/agy-mode/config`, which the quick-config pill, the `/agy`
 * command and the plugin page all read and write. It exists for the pieces that
 * live in the browser: the model catalog and the per-task overrides are runtime
 * state the page cannot otherwise see.
 *
 * DSH's web server hands a route raw `(req, res)` and performs no authentication
 * of its own (verified: `dsh-host-webserver` contains no auth, token or origin
 * check, and its `register` only stores the handler). So authorisation is this
 * module's job: ask the `connection` service whether the request should be
 * rejected, and refuse when it says so.
 *
 * The handler is a pure factory over an injected config bridge, so tests drive
 * it with plain request/response doubles and never bind a real socket.
 *
 * @module dsh-agy-mode/config-http
 */

import {
  AGY_EFFORTS,
  SCENE_PRESETS,
  TIERS,
  effectiveTier,
  normalizeDefaultPresets,
  resolveSessionActivation,
} from './config-model.js'

/** Route prefix; the client and the tests share this constant. */
export const ROUTE_PREFIX = '/api/agy-mode'

/** Maximum accepted JSON request body for config writes. */
const MAX_BODY_BYTES = 16 * 1024

/** Write a JSON response with the headers a browser poll needs. */
export function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

/**
 * Whether this request may read or write the configuration.
 *
 * `connection.requestRejection` is the host's own gate — it already knows about
 * pairing and remote-access policy — so its verdict is treated as final rather
 * than re-derived here. A missing `connection` service means the profile has no
 * remote surface at all, in which case only a loopback peer is accepted: failing
 * open would expose the task's model routes to anyone who can reach the port.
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
  // Fail closed. A request double, a socket-less transport or a test harness
  // that forgets `remoteAddress` is not evidence of a loopback caller, and
  // treating it as one would publish the model routes to anything that can
  // reach the port.
  if (typeof remote !== 'string' || remote.length === 0) return 403
  const loopback = remote === '::1' || remote === '127.0.0.1' || remote.startsWith('127.') || remote.startsWith('::ffff:127.')
  return loopback ? undefined : 403
}

/** Read a query parameter, ignoring empty values. */
function param(url, name) {
  const value = url.searchParams.get(name)
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Same-origin guard for the mutating POST.
 *
 * The only honest test is "is this the origin the page was served from", so the
 * Origin host is compared with the Host header the request arrived with. A
 * hardcoded loopback allow-list would both reject a legitimate paired remote
 * session and accept `Origin: null`, which a sandboxed iframe can send.
 */
export function sameOrigin(req) {
  if (String(req?.headers?.['sec-fetch-site'] ?? '').toLowerCase() === 'cross-site') return false
  const origin = req?.headers?.origin
  if (typeof origin !== 'string' || origin.length === 0) return true
  // `Origin: null` comes from a sandboxed frame or a file:// page. It cannot be
  // matched against a host, so it is refused rather than trusted.
  if (origin === 'null') return false
  let parsed
  try {
    parsed = new URL(origin)
  } catch {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  const host = String(req?.headers?.host ?? '').toLowerCase()
  if (host.length === 0) return false
  // Compare hostname *and* port, filling in the scheme default on both sides.
  // The Origin header omits a default port, so stripping the port off `Host`
  // (as this did) let `Origin: http://127.0.0.1` (port 80) write to a server on
  // `127.0.0.1:8080`; `Sec-Fetch-Site` is only `same-site` across ports and
  // does not catch it either. Parsing `Host` through `URL` also normalizes the
  // bracketed IPv6 form (`[::1]:8080`) the same way `parsed.hostname` does.
  const defaultPort = parsed.protocol === 'https:' ? '443' : '80'
  let hostUrl
  try {
    hostUrl = new URL(`${parsed.protocol}//${host}`)
  } catch {
    return false
  }
  const originPort = parsed.port.length > 0 ? parsed.port : defaultPort
  const hostPort = hostUrl.port.length > 0 ? hostUrl.port : defaultPort
  return parsed.hostname.toLowerCase() === hostUrl.hostname.toLowerCase()
    && originPort === hostPort
}

/** Read and parse one bounded JSON body. */
export async function readJsonBody(req) {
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
export function rootSessionIdOf(ctx, session) {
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
export function inspectSession(ctx, sessionId) {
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

/** Normalize one tier override input (`{ model?, effort?, enabled? }`). */
function normalizeTierInput(raw) {
  if (raw === undefined || raw === null || typeof raw !== 'object') return undefined
  const out = {}
  if (typeof raw.model === 'string') out.model = raw.model.trim()
  if (typeof raw.effort === 'string') {
    const trimmed = raw.effort.trim()
    if (trimmed === '' || AGY_EFFORTS.includes(trimmed)) out.effort = trimmed
  }
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled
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
  const sessionOverride = rootId === undefined ? undefined : configBridge.runtimeState?.getActivation?.(rootId)
  // Activation belongs to the task root, just like routes/budget and the
  // orchestration snapshot. A child session may not record a preset at all,
  // so resolve against the root's preset rather than the child's.
  let activationPreset = info.preset
  if (rootId !== undefined && rootId !== sessionId) {
    const rootInfo = inspectSession(ctx, rootId)
    activationPreset = rootInfo.preset ?? activationPreset
  }
  const activation = typeof configBridge.resolveActivation === 'function'
    ? configBridge.resolveActivation(rootId, activationPreset)
    : resolveSessionActivation({
        override: sessionOverride,
        preset: activationPreset,
        defaults: defaults.activation,
      })
  const effectiveTiers = {}
  for (const tier of TIERS) {
    effectiveTiers[tier] = effectiveTier(defaults, sessionRoutes, tier)
  }
  return {
    ok: true,
    // Single source of truth (ARCH-03): explicit session switch > legacy
    // `preset === 'agy'` sessions > preset-default > global-default.
    active: activation.active,
    activeSource: activation.source,
    preset: info.preset,
    isBlank: info.isBlank,
    rootId,
    writable: configBridge.writable?.() === true,
    defaults: {
      tiers: defaults.tiers,
      delegation: defaults.delegation,
      behavior: defaults.behavior,
      preflight: defaults.preflight,
      reviewPolicy: defaults.reviewPolicy,
      guardrails: defaults.guardrails,
      cli: defaults.cli,
      repo: defaults.repo,
      activation: defaults.activation ?? { enabledByDefault: false, defaultPresets: [] },
    },
    session: {
      hasRoutes: sessionRoutes !== undefined,
      routes: sessionRoutes ?? null,
      hasBudget: sessionBudget !== undefined,
      budget: sessionBudget ?? null,
      // `null` means "no explicit session override": activation follows the
      // preset/global defaults (or the legacy preset rule).
      activeOverride: sessionOverride === undefined ? null : sessionOverride,
      activeSource: activation.source,
      // What the task's `.dsh-agy.json` did, when a review already ran
      // (V1-UX-03). `null` means "never reviewed", which the dialog renders as
      // nothing rather than as "no policy".
      repoPolicy: rootId === undefined
        ? null
        : configBridge.runtimeState?.getRecord?.(rootId)?.repoPolicy ?? null,
    },
    effective: {
      tiers: effectiveTiers,
      delegation: sessionBudget ?? defaults.delegation,
      behavior: defaults.behavior,
    },
    catalog: defaults.catalog,
    catalogAt: defaults.catalogAt,
    efforts: [...AGY_EFFORTS],
    presets: SCENE_PRESETS,
    stats: configBridge.runtimeState?.getStats?.() ?? undefined,
  }
}

/**
 * Build the route handler.
 *
 * @param options - `{ ctx, configBridge }`, where `configBridge` exposes live
 *   read/write access to global defaults and per-session overrides.
 * @returns an async `(req, res)` handler and its registration data.
 */
export function createConfigHandler(options) {
  const { ctx, configBridge } = options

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

      if (action === 'doctor') {
        // Manual self-check: costly nothing, but it does spawn processes, so it
        // keeps the same-origin rule as every other write and never polls.
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
          return
        }
        if (configBridge === undefined || typeof configBridge.doctor !== 'function') {
          sendJson(res, 503, { ok: false, error: 'unavailable', message: '诊断接口不可用 / doctor is unavailable' })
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
        let cwd
        if (sessionId !== undefined) {
          const session = (() => {
            try { return ctx.get('sessions')?.get?.(sessionId) } catch { return undefined }
          })()
          if (session !== undefined) {
            try {
              cwd = ctx.get('workingDirectory')?.get?.(session)
            } catch {
              cwd = undefined
            }
            cwd ??= session.header?.cwd
          }
        }
        try {
          const info = sessionId === undefined ? undefined : inspectSession(ctx, sessionId)
          const report = await configBridge.doctor({ cwd, rootId: info?.rootId })
          sendJson(res, 200, report)
        } catch (error) {
          sendJson(res, 500, { ok: false, error: 'doctor-failed', message: String(error?.message ?? error) })
        }
        return
      }

      if (action === 'config') {
        if (configBridge === undefined) {
          sendJson(res, 503, { ok: false, error: 'unavailable', message: '配置接口不可用 / config bridge is unavailable' })
          return
        }
        if (method === 'GET' || method === 'HEAD') {
          sendJson(res, 200, buildConfigPayload(ctx, configBridge, param(url, 'sessionId')))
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

        // ARCH-03: explicit per-session activation override. A boolean `active`
        // with a known session targets that session unless the caller explicitly
        // asked for the global default (`scope: 'global'`); without a session it
        // can only mean the global switch. `active: null` / `clearActive: true`
        // drops the override so the session follows the defaults again.
        if (info.rootId !== undefined && body.scope !== 'global') {
          if (body.clearActive === true || body.active === null) {
            configBridge.runtimeState?.clearActivation?.(info.rootId)
          } else if (typeof body.active === 'boolean') {
            configBridge.runtimeState?.setActivation?.(info.rootId, body.active)
          }
        }
        // Explicit session activation field, independent from `scope`: the
        // quick dialog can save a session switch together with global defaults
        // (or for a blank session) without the two overwriting each other.
        if (info.rootId !== undefined && body.sessionActive !== undefined) {
          if (body.sessionActive === null) configBridge.runtimeState?.clearActivation?.(info.rootId)
          else if (typeof body.sessionActive === 'boolean') {
            configBridge.runtimeState?.setActivation?.(info.rootId, body.sessionActive)
          }
        }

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
              if (normalized.enabled !== undefined) next[tier].enabled = normalized.enabled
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

        const patch = {}
        if (saveGlobal) {
          if (body.tiers !== undefined && typeof body.tiers === 'object') {
            for (const tier of TIERS) {
              const normalized = normalizeTierInput(body.tiers[tier])
              if (normalized === undefined) continue
              if (normalized.model !== undefined) patch[`${tier}Model`] = normalized.model
              if (normalized.effort !== undefined) patch[`${tier}Effort`] = normalized.effort
              if (normalized.enabled !== undefined) patch[`${tier}Enabled`] = normalized.enabled
            }
          }
          const normalizedBudget = normalizeDelegationInput(body.delegation)
          if (normalizedBudget !== undefined) {
            if (normalizedBudget.allow !== undefined) patch.defaultAllowSubagents = normalizedBudget.allow
            if (normalizedBudget.maxChildren !== undefined) patch.defaultMaxChildren = normalizedBudget.maxChildren
            if (normalizedBudget.maxDepth !== undefined) patch.defaultMaxDepth = normalizedBudget.maxDepth
          }
          // Global activation defaults: the master switch and the preset allow-list.
          if (body.activation !== undefined && body.activation !== null && typeof body.activation === 'object') {
            if (typeof body.activation.enabledByDefault === 'boolean') {
              patch.enabledByDefault = body.activation.enabledByDefault
            }
            if (body.activation.defaultPresets !== undefined) {
              patch.defaultPresets = normalizeDefaultPresets(body.activation.defaultPresets).join('\n')
            }
          }
          if (typeof body.enabledByDefault === 'boolean') patch.enabledByDefault = body.enabledByDefault
          if (body.defaultPresets !== undefined) {
            patch.defaultPresets = normalizeDefaultPresets(body.defaultPresets).join('\n')
          }
          if (body.scope === 'global' && typeof body.active === 'boolean') {
            patch.enabledByDefault = body.active
          }
        }
        // A global activation toggle with no session (or explicit scope global).
        if (info.rootId === undefined && typeof body.active === 'boolean') {
          patch.enabledByDefault = body.active
        }
        // The startup and interruption switches are process-wide by nature: a
        // session has nowhere to store them, so a session-scoped write still
        // persists them globally. Dropping them instead — which the previous
        // revision did — closed the dialog on a change that never happened.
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
