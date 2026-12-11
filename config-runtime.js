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
import { createConfigHandler, ROUTE_PREFIX } from './config-http.js'
import { createOrchestrationStore } from './orchestration-store.js'
import { createOrchestrationHandler } from './orchestration-http.js'

/** Profile entry id; also the settings namespace the page reads. */
export const ENTRY_ID = 'agy-planner-config'

/** The service name the preset-child row resolves with `ctx.get`. */
export const DEFAULTS_SERVICE = 'agyModeDefaults'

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
 * `index.js` (inside the `agy` preset) and `config-http.js` (on Host) both read
 * and write here so a choice made via the quick UI pill, `/agy`, or the
 * `agy_routes` / `agy_delegation_budget` tools stays synchronized immediately.
 */
export function createRuntimeState() {
  const routes = new Map()
  const budgets = new Map()
  return {
    routes,
    budgets,
    // The orchestration record rides along with the route/budget overrides: the
    // preset runtime writes calls and gate state here, and the Host panel route
    // reads the same object. One registry, so the two halves cannot disagree.
    ...createOrchestrationStore(),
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
  const probeTimeoutMs = options.probeTimeoutMs ?? MODEL_PROBE_TIMEOUT_MS
  const now = options.now ?? (() => new Date().toISOString())
  /** Injected so a test can await the startup probe instead of racing a timer. */
  const schedule = options.schedule ?? ((fn, ms) => setTimeout(fn, ms))
  const cancel = options.cancel ?? (handle => (typeof handle === 'number' ? clearTimeout(handle) : clearInterval(handle)))

  let disposed = false
  /** In-flight probes, so unloading the row aborts them instead of orphaning a process. */
  const inflight = new Set()

  // One lifecycle effect owns `disposed` and the probes. It used to be folded
  // into `track()`, which every effect shares: when the web-server route effect
  // unloaded and remounted on its own (a reload), it set `disposed = true` for
  // the whole row and every later settings write was silently refused.
  ctx.effect(() => {
    disposed = false
    return () => {
      disposed = true
      for (const controller of inflight) {
        try { controller.abort() } catch {}
      }
      inflight.clear()
    }
  }, 'agy-mode.lifecycle')

  const track = (fn, label) => {
    // Registered as an effect so Cordis disposes it with the row; the tests
    // pass an `effect` that simply runs the factory. Each tracked effect only
    // disposes what it created.
    ctx.effect(() => {
      const dispose = fn()
      return () => {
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
    // `agy` from PATH is only the default: a CLI installed outside PATH is
    // configured on this row, and the probe must resolve the same executable the
    // planner row would run instead of a hardcoded name.
    const configured = unwrap(config?.command)
    const command = typeof configured === 'string' && configured.trim().length > 0
      ? configured.trim()
      : (typeof options.command === 'string' && options.command.trim().length > 0 ? options.command.trim() : 'agy')
    const controller = new AbortController()
    inflight.add(controller)
    const timer = setTimeout(() => controller.abort(), probeTimeoutMs)
    try {
      const executable = await subprocess.resolveExecutable(command, undefined, controller.signal)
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
      // One write, not two: every settings update recomposes the profile.
      return publishPatch({ modelCatalog: models.join('\n'), modelCatalogAt: now() })
    } catch {
      return false
    } finally {
      clearTimeout(timer)
      inflight.delete(controller)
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

  // The HTTP surface is optional: a profile without a web server must still load
  // this row, so `webServer` is injected rather than required.
  ctx.inject(['webServer'], (webCtx) => {
    const webServer = webCtx.get('webServer')
    if (webServer === undefined || typeof webServer.register !== 'function') return
    const { route } = createConfigHandler({ ctx, configBridge })
    track(() => webServer.register(route), 'agy-mode.config-route')
    // The panel's snapshot route. Registered next to the config route because it
    // reads the same bridge — and independently, so a host without one of the
    // two features still serves the other.
    const orchestration = createOrchestrationHandler({ ctx, configBridge })
    track(() => webServer.register(orchestration.route), 'agy-mode.orchestration-route')
  })

  // Exposed so a test can drive one probe without waiting on a timer.
  return { probeModels, publish, publishPatch, runtimeState, routePrefix: ROUTE_PREFIX }
}
