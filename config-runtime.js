/*
 * Antigravity planner mode — the configuration row's runtime behaviour.
 *
 * Kept apart from `config.js` for the same reason `config-model.js` is: that
 * file imports `@deepseek-ai/schemastery`, which resolves from a profile but not
 * from this checkout, so anything living there is invisible to `npm test`. The
 * `ctx.provide` bug below shipped precisely because the mount code had no test
 * that could reach it.
 *
 * Nothing here imports a DSH package. Services are read through the context
 * object it is handed, so a test can pass a plain stand-in.
 *
 * @module dsh-agy-mode/config-runtime
 */

import { createReader, parseModelCatalog, readAllConfig, unwrap } from './config-model.js'
import { createDashboardStore } from './dashboard-store.js'
import { createDashboardHandler, ROUTE_PREFIX } from './dashboard-http.js'
import { parseQuota } from './stream-parser.js'

/** Profile entry id; also the settings namespace the page reads. */
export const ENTRY_ID = 'agy-planner-config'

/** The service name the preset-child row resolves with `ctx.get`. */
export const DEFAULTS_SERVICE = 'agyModeDefaults'

/** The telemetry service the preset-child row writes its calls into. */
export const DASHBOARD_SERVICE = 'agyDashboard'

/** Shared per-task runtime overrides (routes & delegation budgets) across Host UI and preset tools. */
export const RUNTIME_STATE_SERVICE = 'agyRuntimeState'

/** Maximum tracked task roots in the shared runtime state. */
const MAX_RUNTIME_ROOTS = 200

function boundedSet(map, key, value, maxEntries = MAX_RUNTIME_ROOTS) {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

/**
 * Create the shared Host-level per-task override store.
 *
 * `index.js` (inside the `agy` preset) and `dashboard-http.js` (on Host) both
 * read and write here so a choice made via the quick UI pill, `/agy`, or the
 * `agy_routes` / `agy_delegation_budget` tools stays synchronized immediately.
 */
export function createRuntimeState() {
  const routes = new Map()
  const budgets = new Map()
  return {
    routes,
    budgets,
    getRoutes: rootId => (rootId === undefined ? undefined : routes.get(rootId)),
    setRoutes: (rootId, value) => {
      if (rootId === undefined) return
      if (value === undefined || value === null) routes.delete(rootId)
      else boundedSet(routes, rootId, value)
    },
    clearRoutes: (rootId) => { if (rootId !== undefined) routes.delete(rootId) },
    getBudget: rootId => (rootId === undefined ? undefined : budgets.get(rootId)),
    setBudget: (rootId, value) => {
      if (rootId === undefined) return
      if (value === undefined || value === null) budgets.delete(rootId)
      else boundedSet(budgets, rootId, value)
    },
    clearBudget: (rootId) => { if (rootId !== undefined) budgets.delete(rootId) },
  }
}

/** How long a quota reading is reused before another probe is worth doing. */
const QUOTA_TTL_MS = 60_000

/** Minimum gap between forced quota probes, so a button cannot spawn a CLI storm. */
const QUOTA_COOLDOWN_MS = 15_000

/** Deadline for one quota probe. */
const QUOTA_TIMEOUT_MS = 30_000

/** Deadline for one `agy models` probe. */
const MODEL_PROBE_TIMEOUT_MS = 20_000

/** One settings write recomposes the profile, so retry briefly before giving up. */
const PUBLISH_ATTEMPTS = 4

/** Delay between publish attempts, multiplied by the attempt number. */
const PUBLISH_RETRY_MS = 120

/**
 * How long to wait for the settings service to serve this entry before the
 * first write. The service projects entries only once the Loader has settled
 * every row, which is after this mount returns.
 */
const PUBLISH_DELAY_MS = 400

/** How often to look for a changed refresh request from the page. */
const NONCE_POLL_MS = 1000

/**
 * Mount the configuration row's behaviour.
 *
 * The reader is published with `ctx.provide`, not `ctx.set`: Cordis only lets a
 * fiber assign a name it has declared, and `set` throws
 * `cannot set property "agyModeDefaults" without provide` otherwise. `provide`
 * also registers its own disposer, so unloading the row removes the service.
 *
 * @param ctx - a Cordis-like context: `provide`, `get`, `effect`, `inject`.
 * @param config - this row's config, whose fields may be volatile references.
 * @param options - timing overrides, so a test does not wait on real delays.
 */
export function mountConfig(ctx, config = {}, options = {}) {
  const publishDelayMs = options.publishDelayMs ?? PUBLISH_DELAY_MS
  const pollMs = options.pollMs ?? NONCE_POLL_MS
  const probeTimeoutMs = options.probeTimeoutMs ?? MODEL_PROBE_TIMEOUT_MS
  const now = options.now ?? (() => new Date().toISOString())
  /** Epoch milliseconds, separate from `now` because that one returns an ISO string. */
  const epochMs = options.epochMs ?? (() => Date.now())
  /** Injected so a test can await the startup probe instead of racing a timer. */
  const schedule = options.schedule ?? ((fn, ms) => setTimeout(fn, ms))
  const repeat = options.repeat ?? ((fn, ms) => setInterval(fn, ms))
  const cancel = options.cancel ?? (handle => (typeof handle === 'number' ? clearTimeout(handle) : clearInterval(handle)))

  let disposed = false
  const track = (fn, label) => {
    // Registered as an effect so Cordis disposes it with the row; the tests
    // pass an `effect` that simply runs the factory.
    ctx.effect(() => {
      const dispose = fn()
      return () => {
        disposed = true
        if (typeof dispose === 'function') dispose()
      }
    }, label)
  }

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

  /** The settings service, captured from the context that declared it. */
  let settingsService
  ctx.inject(['settings'], (settingsCtx) => {
    settingsService = settingsCtx.get('settings')
  })

  /**
   * Write a partial patch of fields into this entry in one settings update.
   *
   * A refused write is retried briefly rather than dropped: the page may have
   * edited the entry between the read and the write, and a silent failure looks
   * exactly like a working control with nothing to show.
   * @param patch - map of config field names to values.
   * @returns whether the entry now carries every field in the patch.
   */
  const publishPatch = async (patch) => {
    const entries = Object.entries(patch ?? {}).filter(([, value]) => value !== undefined)
    if (entries.length === 0) return true
    const cleanPatch = Object.fromEntries(entries)
    for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
      if (disposed) return false
      const settings = settingsService ?? ctx.get('settings')
      if (settings === undefined || typeof settings.update !== 'function'
        || typeof settings.describe !== 'function' || settings.writable !== true) {
        await sleep(PUBLISH_RETRY_MS * (attempt + 1))
        continue
      }
      let row
      try {
        row = settings.describe().find(candidate => candidate.ns === ENTRY_ID)
      } catch {
        await sleep(PUBLISH_RETRY_MS * (attempt + 1))
        continue
      }
      if (row === undefined) {
        await sleep(PUBLISH_RETRY_MS * (attempt + 1))
        continue
      }
      if (row.value !== undefined && entries.every(([field, value]) => row.value[field] === value)) return true
      try {
        await settings.update(ENTRY_ID, cleanPatch, row.revision)
        return true
      } catch {
        await sleep(PUBLISH_RETRY_MS * (attempt + 1))
      }
    }
    return false
  }

  /**
   * Write one field into this entry.
   * @param field - config field name.
   * @param value - the value to store.
   * @returns whether the entry now carries the value.
   */
  const publish = async (field, value) => publishPatch({ [field]: value })

  /**
   * Run `agy models` once and store the ids.
   *
   * Failure is silent by design: the page keeps showing no catalog and the user
   * can still type an id, which is the state a fresh install is in. Raising here
   * would take the whole configuration row down over a convenience control.
   */
  const probeModels = async () => {
    const subprocess = ctx.get('subprocess')
    if (subprocess === undefined) return false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), probeTimeoutMs)
    try {
      const executable = await subprocess.resolveExecutable('agy', undefined, controller.signal)
      const handle = subprocess.spawn({
        argv: [executable, 'models'],
        cwd: options.cwd ?? process.cwd(),
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: 256 * 1024 },
          stderr: { maxBytes: 64 * 1024 },
        },
        graceMs: 5000,
        signal: controller.signal,
      })
      const { exitCode } = await handle.done
      if (exitCode !== 0) return false
      const models = parseModelCatalog(handle.collected?.stdout?.readFrom(0)?.text)
      if (models.length === 0) return false
      const okCatalog = await publish('modelCatalog', models.join('\n'))
      const okAt = await publish('modelCatalogAt', now())
      return okCatalog && okAt
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  const runtimeState = options.runtimeState ?? createRuntimeState()

  // Resolve the service before any probe can run, so a reader is available even
  // if the CLI is missing. A caller that supplies no reader still gets the
  // config-derived one: registering `undefined` would leave the preset row
  // calling `undefined(name)` on every agy tool.
  ctx.provide(DEFAULTS_SERVICE, options.reader ?? createReader(config))
  ctx.provide(RUNTIME_STATE_SERVICE, runtimeState)

  // One probe per mount, so the first visit to the page already has a catalog.
  // The settings service answers only after the Loader settles, so the first
  // write has to wait for it.
  let startup
  track(() => {
    startup = schedule(() => { probeModels().catch(() => {}) }, publishDelayMs)
    return () => cancel(startup)
  }, 'agy-mode.model-probe')

  // The page's refresh control bumps `modelProbeNonce`; poll the reference for a
  // change, because a volatile field notifies nobody.
  let lastNonce = unwrap(config.modelProbeNonce) ?? ''
  let inflight = false
  let poll
  track(() => {
    poll = repeat(async () => {
      if (disposed || inflight) return
      const nonce = unwrap(config.modelProbeNonce) ?? ''
      if (nonce === lastNonce) return
      lastNonce = nonce
      inflight = true
      try {
        await probeModels()
      } finally {
        inflight = false
      }
    }, pollMs)
    return () => cancel(poll)
  }, 'agy-mode.model-probe-watch')

  // ---- telemetry: the dashboard store, its routes, and the quota probe -------

  /**
   * Probe `agy -p '/usage'` and cache the reading.
   *
   * The query costs no tokens (measured: `usage` comes back all zeros), but it
   * does start a process, so a reading is reused for a minute and a forced
   * refresh is rate-limited. `read()` never throws: the panel shows the last
   * reading and says how old it is, which beats an error where a percentage
   * should be.
   */
  let quotaCache
  let quotaProbing
  let quotaForcedAt = 0

  const probeQuota = async ({ force = false } = {}) => {
    const nowMs = epochMs()
    if (force) {
      if (nowMs - quotaForcedAt < QUOTA_COOLDOWN_MS) return quotaCache ?? { status: 'unavailable' }
      quotaForcedAt = nowMs
    }
    if (!force && quotaCache !== undefined && nowMs - Date.parse(quotaCache.fetchedAt) < QUOTA_TTL_MS) return quotaCache
    if (quotaProbing !== undefined) return quotaProbing
    const subprocess = ctx.get('subprocess')
    if (subprocess === undefined) return quotaCache ?? { status: 'unavailable' }
    quotaProbing = (async () => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), QUOTA_TIMEOUT_MS)
      try {
        const executable = await subprocess.resolveExecutable('agy', undefined, controller.signal)
        const handle = subprocess.spawn({
          argv: [executable, '-p', '/usage', '--output-format', 'json'],
          cwd: options.cwd ?? process.cwd(),
          stdio: {
            stdin: 'ignore',
            stdout: { maxBytes: 512 * 1024 },
            stderr: { maxBytes: 64 * 1024 },
          },
          graceMs: 5000,
          signal: controller.signal,
        })
        const { exitCode } = await handle.done
        const text = handle.collected?.stdout?.readFrom(0)?.text ?? ''
        if (exitCode !== 0) {
          return quotaCache ?? { status: 'error', error: `agy exited with code ${exitCode}`, fetchedAt: new Date(nowMs).toISOString() }
        }
        const parsed = parseQuota(text)
        if (parsed === undefined) {
          return quotaCache ?? { status: 'error', error: 'agy returned no readable quota', fetchedAt: new Date(nowMs).toISOString() }
        }
        quotaCache = { status: 'ok', fetchedAt: new Date(nowMs).toISOString(), ...parsed }
        return quotaCache
      } catch (error) {
        return quotaCache ?? { status: 'error', error: String(error?.message ?? error), fetchedAt: new Date(nowMs).toISOString() }
      } finally {
        clearTimeout(timer)
        quotaProbing = undefined
      }
    })()
    return quotaProbing
  }

  const store = createDashboardStore({ storageDir: options.storageDir })
  track(() => {
    let disposed = false
    void store.load().then(() => { if (disposed) return }).catch(() => {})
    return () => { disposed = true }
  }, 'agy-mode.dashboard-store')

  // The tools reach the store through the context, so it is published the same
  // way the model/effort reader is — no import from the preset row's half.
  ctx.provide(DASHBOARD_SERVICE, {
    startCall: info => store.startCall(info),
    pushConsole: (callId, line) => store.pushConsole(callId, line),
    markAttempt: (callId, reason) => store.markAttempt(callId, reason),
    previewUsage: (callId, usage) => store.previewUsage(callId, usage),
    finishCall: (callId, outcome) => store.finishCall(callId, outcome),
    annotateCall: (callId, patch) => store.annotateCall(callId, patch),
    snapshot: query => store.snapshot(query),
  })

  // The HTTP surface is optional: a profile without a web server must still load
  // this row, so `webServer` is injected rather than required.
  const quota = { read: query => probeQuota(query) }
  const configBridge = {
    read: () => readAllConfig(config),
    writable: () => {
      const settings = settingsService ?? ctx.get('settings')
      return settings !== undefined && settings.writable === true
    },
    updateGlobal: patch => publishPatch(patch),
    refreshModels: () => probeModels(),
    runtimeState,
  }
  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.get('webServer')
    if (webServer === undefined || typeof webServer.register !== 'function') return
    const { route } = createDashboardHandler({ ctx, store, quota, configBridge })
    track(() => webServer.register(route), 'agy-mode.dashboard-route')
  })

  // One quota reading shortly after start, so the first visit to the panel is
  // not empty. Deliberately after the model probe, which is cheaper to miss.
  track(() => {
    const handle = schedule(() => { void probeQuota({ force: false }) }, publishDelayMs + 500)
    return () => cancel(handle)
  }, 'agy-mode.quota-probe')

  // Exposed so a test can drive one probe without waiting on a timer.
  return { probeModels, publish, publishPatch, probeQuota, store, runtimeState, routePrefix: ROUTE_PREFIX }
}
