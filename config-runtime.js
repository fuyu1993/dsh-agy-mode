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

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createReader,
  formatLegacyMigrationNotice,
  migrationSummary,
  parseCliCapabilities,
  parseModelCatalog,
  readActivationDefaults,
  readAllConfig,
  readAgents,
  readCliSafety,
  readServerMode,
  resolveSessionActivation,
  unwrap,
} from './config-model.js'
import { compareHelpCapabilities } from './agy-contracts.js'
import { createConfigHandler, inspectSession, ROUTE_PREFIX } from './config-http.js'
import { createOrchestrationStore } from './orchestration-store.js'
import { createOrchestrationHandler } from './orchestration-http.js'
import { createOrchestrationHistory } from './orchestration-history.js'
import { readRepoConfig } from './repo-config.js'
import { buildConversationCleanupArgv, parseConversationList, parseUsageReport, sanitizeAccountText, selectRecordedConversationIds, summarizePluginConversations } from './planner/account.js'
import { createStateStore, resolveStateFile } from './state-store.js'
import { MAX_TRACKED_ROOTS, boundedSet, falsePositiveCategory, falsePositiveKey, falsePositiveRubric, findRepoRootSync } from './shared.js'

// Re-exported so callers holding the runtime module can reach the single
// activation truth without a second import path.
export {
  detectLegacyConfig,
  detectLegacyPreset,
  formatLegacyMigrationNotice,
  migrationSummary,
  normalizeDefaultPresets,
  readActivationDefaults,
  resolveSessionActivation,
  resolveSessionActive,
} from './config-model.js'

/** Profile entry id; also the settings namespace the page reads. */
export const ENTRY_ID = 'agy-planner-config'

/** The service name the planner row resolves with `ctx.get`. */
export const DEFAULTS_SERVICE = 'agyModeDefaults'

/** Shared per-task runtime overrides (routes & delegation budgets) across Host UI and preset tools. */
export const RUNTIME_STATE_SERVICE = 'agyRuntimeState'

/** Maximum tracked task roots in the shared runtime state. */
const MAX_RUNTIME_ROOTS = MAX_TRACKED_ROOTS

/** Read-only custom-agent templates shipped with the package. */
const AGENT_TEMPLATE_NAMES = ['dsh-readonly-planner', 'dsh-diff-reviewer']
const AGENT_TEMPLATE_URL = new URL('.agents/agents/', import.meta.url)

/**
 * Create the shared Host-level per-task override store.
 *
 * `index.js` (the Host-level planner) and `config-http.js` (on Host) both read
 * and write here so a choice made via the quick UI pill, `/agy`, or the
 * `agy_routes` / `agy_delegation_budget` tools stays synchronized immediately.
 */
export function createRuntimeState(options = {}) {
  // Persistence is opt-in: only the mounted Host row passes a `stateFile`.
  // A bare `createRuntimeState()` (every unit test, and any embedding that
  // cannot write) stays purely in memory rather than touching ~/.dsh.
  const storeOptions = options.stateFile === undefined
    ? { ...options, stateFile: null }
    : options
  const store = options.store ?? createStateStore(storeOptions)
  // OBS-03: compact per-task trail lives in its own directory beside the main
  // state document, so it never slows the frequently merged state-store write.
  const history = options.history ?? createOrchestrationHistory({ stateFile: store.stateFile })
  const persisted = store.snapshot()
  // Stable Map views kept for backward compatibility: planner modules captured
  // these references once at mount. Getter reads go to the live store (which
  // lazily refreshes from disk), and these views are resynced in place on every
  // write/refresh where feasible (REL-01).
  const routes = new Map(Array.isArray(persisted.routes) ? persisted.routes : [])
  const budgets = new Map(Array.isArray(persisted.budgets) ? persisted.budgets : [])
  const syncMap = (map, entries) => {
    map.clear()
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (Array.isArray(entry) && entry.length === 2) map.set(entry[0], entry[1])
    }
  }
  const syncMapEntry = (map, key, value) => {
    if (value === undefined) map.delete(key)
    else map.set(key, value)
  }
  /** Pull a foreign disk update and resync the compatibility Map views when it changed. */
  const refreshViews = () => {
    const changed = typeof store.refresh === 'function' ? store.refresh() === true : false
    if (changed && typeof store.snapshot === 'function') {
      const current = store.snapshot()
      syncMap(routes, current.routes)
      syncMap(budgets, current.budgets)
    }
    return changed
  }
  // ARCH-03: per-session activation overrides live in the state store, which
  // merges disk updates from other windows on every write. Reading through it
  // (instead of a one-time local copy) keeps this window in step after a merge.
  /** Last migration summary observed for this mount (ENG-04). */
  let migrationReport
  /** Listeners told when activation or the global activation defaults change. */
  const activationListeners = new Set()
  /** In-memory fallback when a bare store double lacks false-positive methods. */
  const falsePositiveFallback = new Map()
  const notifyActivation = (rootId) => {
    for (const listener of [...activationListeners]) {
      try { listener(rootId) } catch {}
    }
  }
  const readFalsePositives = (rootId) => {
    if (typeof rootId !== 'string' || rootId.length === 0) return []
    if (typeof store.getFalsePositives === 'function') {
      refreshViews()
      const entries = store.getFalsePositives(rootId)
      return Array.isArray(entries) ? entries.map(entry => cloneRuntimeValue(entry)) : []
    }
    return (falsePositiveFallback.get(rootId) ?? []).map(entry => cloneRuntimeValue(entry))
  }
  const writeFalsePositives = (rootId, entries) => {
    if (typeof store.setFalsePositives === 'function') {
      store.setFalsePositives(rootId, entries)
    } else {
      boundedSet(falsePositiveFallback, rootId, entries.map(entry => cloneRuntimeValue(entry)))
    }
  }
  /**
   * REV-03: accumulate one user-reported false positive per normalized
   * problem+file. The count and the derived rubric survive restarts.
   */
  const recordFalsePositive = (rootId, entry) => {
    if (typeof rootId !== 'string' || rootId.length === 0) return undefined
    const source = entry !== null && typeof entry === 'object' ? entry : {}
    const problem = typeof source.problem === 'string' ? source.problem.replace(/\s+/g, ' ').trim() : ''
    if (problem.length === 0) throw new Error('a false-positive report needs a problem')
    const file = typeof source.file === 'string' ? source.file.trim().replace(/\\/g, '/') : ''
    const key = falsePositiveKey({ problem, file })
    const entries = readFalsePositives(rootId)
    const index = entries.findIndex(item => item !== null && typeof item === 'object' && item.key === key)
    const existing = index >= 0 ? entries[index] : undefined
    const now = Date.now()
    const findingIds = Array.isArray(existing?.findingIds)
      ? existing.findingIds.filter(id => typeof id === 'string').slice(-19)
      : []
    if (typeof source.findingId === 'string' && source.findingId.length > 0 && !findingIds.includes(source.findingId)) {
      findingIds.push(source.findingId)
    }
    const displayProblem = typeof existing?.problem === 'string' && existing.problem.trim().length > 0
      ? existing.problem
      : problem
    const displayFile = file.length > 0 ? file : (typeof existing?.file === 'string' ? existing.file : '')
    const category = falsePositiveCategory({ problem: displayProblem })
    const line = Number.isInteger(source.line)
      ? source.line
      : (Number.isInteger(existing?.line) ? existing.line : undefined)
    const severity = typeof source.severity === 'string' && source.severity.length > 0
      ? source.severity
      : (typeof existing?.severity === 'string' ? existing.severity : undefined)
    const next = {
      key,
      problem: displayProblem,
      ...displayFile.length > 0 ? { file: displayFile } : {},
      ...line !== undefined ? { line } : {},
      ...severity !== undefined ? { severity } : {},
      count: (typeof existing?.count === 'number' && existing.count > 0 ? existing.count : 0) + 1,
      category,
      rubric: falsePositiveRubric({ problem: displayProblem, file: displayFile, category }),
      ...findingIds.length > 0 ? { findingIds } : {},
      firstSeenAt: typeof existing?.firstSeenAt === 'number' ? existing.firstSeenAt : now,
      lastSeenAt: now,
      ...typeof existing?.adoptedAt === 'number' ? { adoptedAt: existing.adoptedAt } : {},
    }
    if (index >= 0) entries[index] = next
    else entries.push(next)
    writeFalsePositives(rootId, entries)
    return cloneRuntimeValue(next)
  }
  /** Stamp one adopted false-positive entry after its rubric rule was persisted. */
  const markFalsePositiveAdopted = (rootId, key, at = Date.now()) => {
    if (typeof rootId !== 'string' || rootId.length === 0 || typeof key !== 'string' || key.length === 0) return undefined
    const entries = readFalsePositives(rootId)
    const index = entries.findIndex(item => item !== null && typeof item === 'object' && item.key === key)
    if (index < 0) return undefined
    entries[index] = {
      ...entries[index],
      adoptedAt: typeof at === 'number' && Number.isFinite(at) ? at : Date.now(),
    }
    writeFalsePositives(rootId, entries)
    return cloneRuntimeValue(entries[index])
  }
  return {
    routes,
    budgets,
    // The orchestration record rides along with the route/budget overrides: the
    // planner runtime writes calls and gate state here, and the Host panel route
    // reads the same object. One registry, so the two halves cannot disagree.
    ...createOrchestrationStore({ history }),
    getRoutes: (rootId) => {
      if (rootId === undefined) return undefined
      refreshViews()
      const value = store.getRoutes(rootId)
      syncMapEntry(routes, rootId, value)
      return value
    },
    setRoutes: (rootId, value) => {
      if (rootId === undefined) return
      if (value === undefined || value === null) {
        routes.delete(rootId)
        store.setRoutes(rootId, value)
        return
      }
      boundedSet(routes, rootId, value)
      store.setRoutes(rootId, value)
      // Keep the mirror on the store's live value: when another window moved
      // the file, the store's merge may already have folded other fields in.
      const live = store.getRoutes(rootId)
      if (live !== undefined) syncMapEntry(routes, rootId, live)
    },
    clearRoutes: (rootId) => {
      if (rootId !== undefined) routes.delete(rootId)
      store.setRoutes(rootId, undefined)
    },
    getBudget: (rootId) => {
      if (rootId === undefined) return undefined
      refreshViews()
      const value = store.getBudget(rootId)
      syncMapEntry(budgets, rootId, value)
      return value
    },
    setBudget: (rootId, value) => {
      if (rootId === undefined) return
      if (value === undefined || value === null) {
        budgets.delete(rootId)
        store.setBudget(rootId, value)
        return
      }
      boundedSet(budgets, rootId, value)
      store.setBudget(rootId, value)
      const live = store.getBudget(rootId)
      if (live !== undefined) syncMapEntry(budgets, rootId, live)
    },
    clearBudget: (rootId) => {
      if (rootId !== undefined) budgets.delete(rootId)
      store.setBudget(rootId, undefined)
    },
    /** Per-session activation override, or undefined when defaults decide. */
    getActivation: (rootId) => {
      if (typeof rootId !== 'string') return undefined
      refreshViews()
      return store.getActivation?.(rootId)
    },
    setActivation: (rootId, value) => {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      store.setActivation?.(rootId, value === undefined || value === null ? undefined : value === true)
      notifyActivation(rootId)
    },
    clearActivation: (rootId) => {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      store.setActivation?.(rootId, undefined)
      notifyActivation(rootId)
    },
    /**
     * Resolve one session's activation using the mounted defaults or an
     * explicit `defaults` argument (`readAllConfig().activation` / the full
     * snapshot). Kept beside the override map so callers never re-implement
     * the precedence rules.
     */
    resolveActivation: (rootId, preset, defaults) => {
      const activationDefaults = defaults === undefined
        ? (typeof options.readActivationDefaults === 'function' ? options.readActivationDefaults() : {})
        : (defaults.activation ?? defaults)
      return resolveSessionActivation({
        override: typeof rootId === 'string' ? store.getActivation?.(rootId) : undefined,
        preset,
        defaults: activationDefaults,
      })
    },
    onActivationChange: (listener) => {
      if (typeof listener !== 'function') return () => {}
      activationListeners.add(listener)
      return () => activationListeners.delete(listener)
    },
    notifyActivationChange: (rootId) => notifyActivation(rootId),
    /** SEC-02: persisted repo-preflight approval entry for one repo/hash key. */
    getPreflightApproval: (key) => {
      if (typeof key !== 'string' || key.length === 0) return undefined
      refreshViews()
      const value = store.getPreflightApproval?.(key)
      return value === undefined ? undefined : cloneRuntimeValue(value)
    },
    setPreflightApproval: (key, entry) => {
      if (typeof key !== 'string' || key.length === 0) return
      store.setPreflightApproval?.(key, entry)
    },
    clearPreflightApproval: (key) => {
      if (typeof key !== 'string' || key.length === 0) return
      store.setPreflightApproval?.(key, undefined)
    },
    recordFalsePositive,
    markFalsePositiveAdopted,
    getFalsePositives: rootId => readFalsePositives(rootId),
    // Task state survives a restart: these are the same values the preset fiber
    // kept in private maps before 1.0.0.
    getConversation: (rootId) => {
      refreshViews()
      return store.getConversation(rootId)
    },
    setConversation: (rootId, value) => store.setConversation(rootId, value),
    deleteConversation: rootId => store.deleteConversation(rootId),
    // Review-gate state, so a restart in the middle of a rejected task does not
    // reopen the closing gate (V1-REL-01).
    getGate: (rootId) => {
      refreshViews()
      return store.getGate(rootId)
    },
    setGate: (rootId, value) => store.setGate(rootId, value),
    deleteGate: rootId => store.deleteGate(rootId),
    getBaseHead: (key) => {
      refreshViews()
      return store.getBaseHead(key)
    },
    setBaseHead: (key, value) => store.setBaseHead(key, value),
    getSpend: (rootId) => {
      refreshViews()
      return store.getSpend(rootId)
    },
    recordUsage: (rootId, usage) => store.recordUsage(rootId, usage),
    /** OBS-02: additive quality-trend counters (survive restarts, cross-process safe). */
    recordReviewMetric: (rootId, review) => store.recordReviewMetric?.(rootId, review),
    recordGateMetric: (rootId, kind) => store.recordGateMetric?.(rootId, kind),
    getStats: (at) => {
      refreshViews()
      return store.getStats(at)
    },
    getLastCliInit: () => {
      refreshViews()
      return store.getLastCliInit()
    },
    setLastCliInit: value => store.setLastCliInit(value),
    /** Pull newer disk writes into the live state and the Map views. */
    refreshState: () => {
      if (typeof store.refresh === 'function') store.refresh()
      if (typeof store.snapshot !== 'function') return undefined
      const current = store.snapshot()
      syncMap(routes, current.routes)
      syncMap(budgets, current.budgets)
      return current
    },
    /** Every persisted conversation/baseHead/spend, for the preset to hydrate from. */
    persistedState: () => {
      const current = store.snapshot()
      syncMap(routes, current.routes)
      syncMap(budgets, current.budgets)
      return current
    },
    stateInfo: () => store.info(),
    getMigration: () => migrationReport,
    setMigration: (report) => { migrationReport = report },
    flushState: () => {
      try { history.flushSync?.() } catch {}
      return store.flush()
    },
    disposeState: () => {
      try { history.dispose?.() } catch {}
      return store.dispose()
    },
  }
}

/** Deep-copy a plain state entry before handing it out (structuredClone fallback). */
function cloneRuntimeValue(value) {
  try {
    return structuredClone(value)
  } catch {
    return value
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

  // Created before the lifecycle effect that flushes it: the disposer must never
  // reference a `const` that a partially failed mount left uninitialized.
  const runtimeState = options.runtimeState ?? createRuntimeState({
    // Persistence is opt-in (`config.js` passes `persist: true`): a bare
    // `mountConfig` in a test must not write the user's real state file.
    stateFile: options.stateFile !== undefined
      ? options.stateFile
      : (options.persist === true ? resolveStateFile() : null),
    readActivationDefaults: () => readActivationDefaults(config),
  })

  // ENG-04: one migration notice per mount. Reads of the config payload / doctor
  // can call migrationFor repeatedly without logging a new line each time; a
  // remount is a new first load and may notice again.
  let migrationNotified = false
  const migrationFor = (preset) => migrationSummary({ config, preset })
  const announceMigration = (preset) => {
    const report = migrationFor(preset)
    runtimeState.setMigration?.(report)
    if (!report.detected || migrationNotified) return report
    migrationNotified = true
    const notice = formatLegacyMigrationNotice(report)
    if (notice.length === 0) return report
    if (typeof options.onMigration === 'function') options.onMigration(notice, report)
    else if (typeof options.logger?.warn === 'function') options.logger.warn(notice)
    else console.warn(notice)
    return report
  }
  // First load/mount: tell the user once which retired config is ignored.
  announceMigration()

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
      // Flush the durable task state before the row goes away: a debounced
      // write still pending at unload would otherwise be lost.
      try { runtimeState.disposeState?.() } catch {}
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

  // The Plugins page writes volatile fields through DSH's `settings` form,
  // which emits `settings/document-updated` after a successful save. Listen so
  // a change to `enabledByDefault` / `defaultPresets` re-syncs live agents'
  // tool visibility immediately, not only at the next restart (ARCH-03/05).
  track(() => {
    if (typeof ctx.on !== 'function') return undefined
    return ctx.on('settings/document-updated', (ns) => {
      const namespace = typeof ns === 'string' ? ns : ns?.ns
      if (namespace === ENTRY_ID) runtimeState.notifyActivationChange?.()
    })
  }, 'agy-mode.settings-activation')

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
        // Activation defaults are read live from the same row; tell the
        // planner and any open panel to re-evaluate sessions right away.
        if ('enabledByDefault' in cleanPatch || 'defaultPresets' in cleanPatch) {
          runtimeState.notifyActivationChange?.()
        }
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
    const fail = reason => ({ refreshed: false, reason })
    const subprocess = ctx.get('subprocess')
    if (subprocess === undefined || subprocess === null
      || typeof subprocess.resolveExecutable !== 'function'
      || typeof subprocess.spawn !== 'function') {
      return fail('subprocess-unavailable')
    }
    // `agy` from PATH is only the default: a CLI installed outside PATH is
    // configured on this row, and the probe must resolve the same executable the
    // planner row would run instead of a hardcoded name.
    const configured = unwrap(config?.command)
    const command = typeof configured === 'string' && configured.trim().length > 0
      ? configured.trim()
      : (typeof options.command === 'string' && options.command.trim().length > 0 ? options.command.trim() : 'agy')
    const controller = new AbortController()
    inflight.add(controller)
    let timedOut = false
    let resolveTimeout
    const timeoutRace = new Promise(resolve => { resolveTimeout = resolve })
    const timeoutTimer = setTimeout(() => {
      timedOut = true
      try { controller.abort(new Error('model probe timed out')) } catch {}
      resolveTimeout({ kind: 'timeout' })
    }, probeTimeoutMs)
    const race = (promise) => Promise.race([
      Promise.resolve(promise).then(
        value => ({ kind: 'value', value }),
        error => ({ kind: 'error', error }),
      ),
      timeoutRace,
    ])
    try {
      let resolvePromise
      try {
        resolvePromise = subprocess.resolveExecutable(command, undefined, controller.signal)
      } catch {
        return fail('resolve-failed')
      }
      const resolved = await race(resolvePromise)
      if (resolved.kind === 'timeout' || timedOut) return fail('timeout')
      if (resolved.kind === 'error') return fail('resolve-failed')
      const executable = resolved.value
      let handle
      try {
        handle = subprocess.spawn({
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
      } catch {
        return timedOut ? fail('timeout') : fail('spawn-failed')
      }
      if (handle === undefined || handle === null) return fail('spawn-failed')
      const done = await race(handle.done)
      if (done.kind === 'timeout' || timedOut) return fail('timeout')
      if (done.kind === 'error') return timedOut ? fail('timeout') : fail('spawn-failed')
      const exitCode = done.value?.exitCode
      if (exitCode !== 0) return fail('exit-nonzero')
      let models = []
      try {
        models = parseModelCatalog(handle.collected?.stdout?.readFrom(0)?.text)
      } catch {
        return fail('empty-catalog')
      }
      if (!Array.isArray(models) || models.length === 0) return fail('empty-catalog')
      // One write, not two: every settings update recomposes the profile.
      const published = await publishPatch({ modelCatalog: models.join('\n'), modelCatalogAt: now() })
      if (published !== true) return fail('write-failed')
      return { refreshed: true, count: models.length }
    } catch {
      return timedOut ? fail('timeout') : fail('spawn-failed')
    } finally {
      clearTimeout(timeoutTimer)
      inflight.delete(controller)
    }
  }

  /** Version capabilities last observed by a manual doctor run (for UI gating). */
  let lastCapabilities

  /**
   * Run one explicit, manual-only CLI probe (never on a timer or background task).
   * Always resolves with a result shape so HTTP routes can return structured errors.
   */
  const runManualCli = async (args, { timeoutMs = 20_000, cwd } = {}) => {
    const subprocess = ctx.get('subprocess')
    if (subprocess === undefined || subprocess === null
      || typeof subprocess.resolveExecutable !== 'function'
      || typeof subprocess.spawn !== 'function') {
      return { ok: false, reason: 'subprocess-unavailable', error: 'subprocess service is unavailable' }
    }
    const configured = unwrap(config?.command)
    const command = typeof configured === 'string' && configured.trim().length > 0
      ? configured.trim()
      : (typeof options.command === 'string' && options.command.trim().length > 0 ? options.command.trim() : 'agy')
    const controller = new AbortController()
    inflight.add(controller)
    let timedOut = false
    let resolveTimeout
    const timeoutRace = new Promise(resolve => { resolveTimeout = resolve })
    const timer = setTimeout(() => {
      timedOut = true
      try { controller.abort(new Error('CLI probe timed out')) } catch {}
      resolveTimeout({ kind: 'timeout' })
    }, timeoutMs)
    const race = (promise) => Promise.race([
      Promise.resolve(promise).then(
        value => ({ kind: 'value', value }),
        error => ({ kind: 'error', error }),
      ),
      timeoutRace,
    ])
    try {
      const resolved = await race(subprocess.resolveExecutable(command, undefined, controller.signal))
      if (resolved.kind === 'timeout' || timedOut) return { ok: false, timedOut: true, reason: 'timeout', error: 'CLI probe timed out' }
      if (resolved.kind === 'error') return { ok: false, reason: 'resolve-failed', error: String(resolved.error?.message ?? resolved.error) }
      const executable = resolved.value
      let handle
      try {
        handle = subprocess.spawn({
          argv: [executable, ...args],
          cwd: cwd ?? process.cwd(),
          stdio: {
            stdin: 'ignore',
            stdout: { maxBytes: 512 * 1024 },
            stderr: { maxBytes: 64 * 1024 },
          },
          graceMs: 5000,
          signal: controller.signal,
        })
      } catch (error) {
        return { ok: false, reason: 'spawn-failed', error: String(error?.message ?? error) }
      }
      if (handle === undefined || handle === null) return { ok: false, reason: 'spawn-failed', error: 'CLI probe could not start' }
      const done = await race(handle.done)
      if (done.kind === 'timeout' || timedOut) return { ok: false, timedOut: true, reason: 'timeout', error: 'CLI probe timed out' }
      if (done.kind === 'error') return { ok: false, reason: 'spawn-failed', error: String(done.error?.message ?? done.error) }
      const exitCode = done.value?.exitCode
      const stdout = handle.collected?.stdout?.readFrom(0)?.text ?? ''
      const stderr = handle.collected?.stderr?.readFrom(0)?.text ?? ''
      return { ok: exitCode === 0, exitCode: typeof exitCode === 'number' ? exitCode : 1, stdout, stderr }
    } finally {
      clearTimeout(timer)
      inflight.delete(controller)
    }
  }

  /** Parse the last JSON object from CLI stdout (tolerating stray log lines). */
  const parseTrailingJson = (text) => {
    const raw = typeof text === 'string' ? text.trim() : ''
    if (raw.length === 0) return undefined
    try { return JSON.parse(raw) } catch {}
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try { return JSON.parse(raw.slice(start, end + 1)) } catch {}
    }
    return undefined
  }

  const unsupportedCliText = text => /unknown (?:command|subcommand)|not supported|unsupported command|invalid command|Usage: agy (?:usage|conversations)/i.test(text)

  /**
   * PERF-03: manual account quota probe using the official `agy usage --json`.
   * Never polls; personal and Workspace payloads are normalized separately.
   */
  const probeUsage = async (probeOptions = {}) => {
    const checkedAt = now()
    const cwd = probeOptions.cwd ?? process.cwd()
    const result = await runManualCli(['usage', '--json'], { timeoutMs: 20_000, cwd })
    if (result.reason === 'subprocess-unavailable') {
      return { ok: false, checkedAt, supported: true, accountType: 'unknown', error: result.error }
    }
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim()
    if (!result.ok) {
      const unsupported = unsupportedCliText(output) || unsupportedCliText(result.error ?? '')
      const message = sanitizeAccountText(output || result.error, 600)
      return {
        ok: false,
        checkedAt,
        supported: unsupported ? false : true,
        accountType: 'unknown',
        error: unsupported ? 'usage command is not supported by this agy CLI' : (message ?? 'usage probe failed'),
        ...result.timedOut === true ? { timedOut: true } : {},
      }
    }
    const envelope = parseTrailingJson(result.stdout)
    if (envelope === undefined) {
      const text = sanitizeAccountText(result.stdout, 2000)
      return { ok: text !== undefined, checkedAt, supported: true, accountType: 'unknown', ...text === undefined ? { error: 'usage returned no output' } : { message: text } }
    }
    const parsed = parseUsageReport(envelope, { checkedAt })
    return { ...parsed, ok: parsed.ok !== false, supported: true }
  }

  /** All conversation IDs this plugin recorded, with the root each belongs to. */
  const recordedConversations = () => {
    const persisted = typeof runtimeState.persistedState === 'function' ? runtimeState.persistedState() : undefined
    const list = Array.isArray(persisted?.conversations) ? persisted.conversations : []
    const entries = []
    for (const entry of list) {
      if (!Array.isArray(entry) || entry.length !== 2) continue
      const rootId = entry[0]
      const value = entry[1]
      const id = typeof value?.id === 'string' ? value.id : undefined
      if (typeof rootId !== 'string' || rootId.length === 0 || id === undefined || id.length === 0) continue
      entries.push({ rootId, id })
    }
    return entries
  }

  /**
   * PERF-04: manual conversation inventory using `agy conversations list`.
   * Only IDs recorded in the plugin state are highlighted as plugin-created.
   */
  const probeConversations = async (probeOptions = {}) => {
    const checkedAt = now()
    const cwd = probeOptions.cwd ?? process.cwd()
    const recorded = recordedConversations()
    const recordedIds = new Set(recorded.map(entry => entry.id))
    const result = await runManualCli(['conversations', 'list', '--limit', '0', '--sort', 'size'], { timeoutMs: 20_000, cwd })
    if (result.reason === 'subprocess-unavailable') {
      return { ok: false, checkedAt, supported: true, error: result.error, recordedCount: recordedIds.size }
    }
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim()
    if (!result.ok) {
      const unsupported = unsupportedCliText(output) || unsupportedCliText(result.error ?? '')
      return {
        ok: false,
        checkedAt,
        supported: unsupported ? false : true,
        error: unsupported ? 'conversations command is not supported by this agy CLI' : (sanitizeAccountText(output || result.error, 600) ?? 'conversations probe failed'),
        recordedCount: recordedIds.size,
        ...result.timedOut === true ? { timedOut: true } : {},
      }
    }
    const parsed = parseConversationList(result.stdout)
    const summary = summarizePluginConversations(parsed, recordedIds)
    return {
      ok: true,
      checkedAt,
      supported: true,
      ...parsed.totalCount === undefined ? {} : { totalCount: parsed.totalCount },
      ...parsed.totalText === undefined ? {} : { totalText: parsed.totalText },
      ...parsed.totalBytes === undefined ? {} : { totalBytes: parsed.totalBytes },
      ...summary,
    }
  }

  /**
   * PERF-04: delete/compact only conversation IDs recorded by this plugin.
   * On success the plugin forgets those conversations so a later call starts cold.
   */
  const cleanupConversations = async (kind = 'clean', cleanupOptions = {}) => {
    if (kind !== 'clean' && kind !== 'compact') throw new Error(`unsupported conversation cleanup action: ${kind}`)
    const checkedAt = now()
    const recorded = recordedConversations()
    const recordedIds = recorded.map(entry => entry.id)
    const targets = selectRecordedConversationIds(recordedIds, cleanupOptions.ids)
    if (targets.length === 0) {
      return { ok: true, checkedAt, action: kind, cleaned: 0, ids: [], forgottenRoots: [] }
    }
    const argv = buildConversationCleanupArgv(kind, targets)
    const cwd = cleanupOptions.cwd ?? process.cwd()
    const result = await runManualCli(argv, { timeoutMs: 30_000, cwd })
    if (!result.ok) {
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim()
      return {
        ok: false,
        checkedAt,
        action: kind,
        cleaned: 0,
        ids: targets,
        supported: unsupportedCliText(output || result.error || '') ? false : true,
        error: sanitizeAccountText(output || result.error, 800) ?? 'conversation cleanup failed',
        ...result.timedOut === true ? { timedOut: true } : {},
      }
    }
    const forgottenRoots = []
    for (const id of targets) {
      for (const entry of recorded) {
        if (entry.id !== id) continue
        runtimeState.deleteConversation?.(entry.rootId)
        if (!forgottenRoots.includes(entry.rootId)) forgottenRoots.push(entry.rootId)
      }
    }
    const output = sanitizeAccountText(`${result.stdout ?? ''}\n${result.stderr ?? ''}`, 600)
    return {
      ok: true,
      checkedAt,
      action: kind,
      cleaned: targets.length,
      ids: targets,
      forgottenRoots,
      ...output === undefined ? {} : { message: output },
    }
  }

  /** PERF-02: manual `agy agents` probe (never background). */
  const probeAgents = async (probeOptions = {}) => {
    const checkedAt = now()
    const cwd = probeOptions.cwd ?? process.cwd()
    const result = await runManualCli(['agents'], { timeoutMs: 10_000, cwd })
    if (result.reason === 'subprocess-unavailable') {
      return { ok: false, checkedAt, supported: true, error: result.error, installed: [], templates: AGENT_TEMPLATE_NAMES }
    }
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim()
    if (!result.ok) {
      const unsupported = unsupportedCliText(output) || unsupportedCliText(result.error ?? '') || /unknown flag/i.test(output)
      return {
        ok: false,
        checkedAt,
        supported: unsupported ? false : true,
        error: unsupported ? 'agents command is not supported by this agy CLI' : (sanitizeAccountText(output || result.error, 400) ?? 'agents probe failed'),
        installed: [],
        templates: AGENT_TEMPLATE_NAMES,
        ...result.timedOut === true ? { timedOut: true } : {},
      }
    }
    const installed = [...new Set(output.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0 && !/^usage:/i.test(line) && !/^available agents/i.test(line) && !line.startsWith('Flags:') && !line.startsWith('-')))]
      .map(line => line.replace(/\s+.*$/, ''))
      .filter(name => /^[A-Za-z0-9._-]+$/.test(name))
      .slice(0, 100)
    return { ok: true, checkedAt, supported: true, installed, templates: AGENT_TEMPLATE_NAMES }
  }

  /**
   * PERF-02: explicitly export the shipped read-only templates into the target
   * repository's `.agents/agents/`. Never touches the user's home directory.
   */
  const exportAgentTemplates = async (exportOptions = {}) => {
    const checkedAt = now()
    const cwd = resolve(exportOptions.cwd ?? process.cwd())
    const targetRoot = join(cwd, '.agents', 'agents')
    const exported = []
    try {
      for (const name of AGENT_TEMPLATE_NAMES) {
        for (const file of ['agent.json', 'agent.md']) {
          const sourceUrl = new URL(`${name}/${file}`, AGENT_TEMPLATE_URL)
          const content = await readFile(fileURLToPath(sourceUrl), 'utf8')
          const destination = join(targetRoot, name, file)
          await mkdir(dirname(destination), { recursive: true })
          await writeFile(destination, content, 'utf8')
          exported.push(destination)
        }
      }
      return { ok: true, checkedAt, directory: targetRoot, exported, templates: AGENT_TEMPLATE_NAMES }
    } catch (error) {
      return { ok: false, checkedAt, directory: targetRoot, error: String(error?.message ?? error) }
    }
  }

  /**
   * Manual environment self-check (FEAT-05).
   *
   * Three zero-quota subprocess probes (`--version`, `--help`, `models`) plus
   * the tool count a real call already reported. It never runs a prompt, never
   * spends a turn and never polls: the user clicks a button.
   * @param options.cwd - directory to inspect for a repo config, optional.
   */
  const runDoctor = async (options = {}) => {
    const subprocess = ctx.get('subprocess')
    const configured = unwrap(config?.command)
    const command = typeof configured === 'string' && configured.trim().length > 0
      ? configured.trim()
      : (typeof options.command === 'string' && options.command.trim().length > 0 ? options.command.trim() : 'agy')
    const rootPreset = options.rootId === undefined ? undefined : inspectSession(ctx, options.rootId).preset
    const migration = announceMigration(rootPreset)
    const report = {
      ok: true,
      checkedAt: now(),
      command: { configured: command },
      executable: { configured: command, ok: false },
      flags: {},
      auth: { status: 'unavailable' },
      exposedTools: runtimeState.getLastCliInit?.() ?? null,
      stateFile: runtimeState.stateInfo?.() ?? { path: undefined, persisted: false },
      migration,
    }
    if (subprocess === undefined || typeof subprocess.spawn !== 'function') {
      report.error = 'subprocess service is unavailable'
      return report
    }
    const runProbe = async (args, timeoutMs = 10_000) => {
      const controller = new AbortController()
      inflight.add(controller)
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const executable = await subprocess.resolveExecutable(args[0], undefined, controller.signal)
        const handle = subprocess.spawn({
          argv: [executable, ...args.slice(1)],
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
        return {
          executable,
          exitCode,
          stdout: handle.collected?.stdout?.readFrom(0)?.text ?? '',
          stderr: handle.collected?.stderr?.readFrom(0)?.text ?? '',
        }
      } finally {
        clearTimeout(timer)
        inflight.delete(controller)
      }
    }
    try {
      const version = await runProbe([command, '--version'])
      report.executable = { configured: command, resolved: version.executable, ok: true }
      report.version = version.stdout.trim().split(/\r?\n/)[0] || version.stderr.trim().split(/\r?\n/)[0] || undefined
      const help = await runProbe([command, '--help'])
      const helpText = `${help.stdout}\n${help.stderr}`
      const parsed = parseCliCapabilities(helpText)
      report.flags = parsed.flags
      report.capabilities = parsed.capabilities
      lastCapabilities = parsed.capabilities
      report.contract = compareHelpCapabilities(helpText, report.version)
      // What this build of the plugin actually enforces (UX-07). The values are
      // shared with the argv builder in `index.js`, so the self-check cannot
      // claim a protection the call does not use.
      const configuredSafety = readCliSafety(config)
      const configuredAgents = readAgents(config)
      const configuredContext = readAllConfig(config)
      report.serverMode = readServerMode(config)
      report.project = configuredContext.project
      report.remoteAgent = configuredContext.remoteAgent
      report.notifications = configuredContext.notifications
      report.agents = {
        planAgent: configuredAgents.planAgent,
        reviewAgent: configuredAgents.reviewAgent,
        templates: AGENT_TEMPLATE_NAMES,
      }
      report.safety = {
        ...configuredSafety,
        sharedServer: report.serverMode === 'attach',
        customReadOnlyAgent: configuredAgents.planAgent.length > 0 || configuredAgents.reviewAgent.length > 0,
      }
      report.server = { supported: report.capabilities.server === true, active: false, status: 'unsupported' }
      if (report.capabilities.server) {
        // Zero-quota: asks the local CLI server for its state only; it never
        // sends a prompt and never starts the server.
        // Optional probe: a timeout or spawn error must not abort the rest of
        // the doctor (models / auth / repoConfig still have to run).
        try {
          const server = await runProbe([command, 'server', 'status'], 5_000)
          const serverText = `${server.stdout}\n${server.stderr}`.trim()
          const active = /status\s*:\s*(?:active|running|started|online)/i.test(serverText)
          const inactive = /status\s*:\s*(?:inactive|stopped|offline)/i.test(serverText)
          report.server = {
            supported: true,
            active,
            status: active ? 'active' : inactive ? 'inactive' : 'unknown',
            ...serverText.length === 0 ? {} : { message: serverText.split(/\r?\n/)[0].slice(0, 200) },
          }
        } catch (error) {
          report.server = { supported: true, active: false, status: 'unknown', error: String(error?.message ?? error) }
        }
      }
      const models = await runProbe([command, 'models'])
      if (models.exitCode === 0) {
        const ids = parseModelCatalog(models.stdout)
        report.auth = { status: 'ok', modelCount: ids.length }
      } else {
        const text = `${models.stdout}\n${models.stderr}`
        report.auth = /not logged into Antigravity/i.test(text)
          ? { status: 'signed-out', hint: 'Run `agy` once in a terminal and finish the Google sign-in.' }
          : { status: 'error', message: text.trim().slice(0, 800) }
      }
      if (options.cwd !== undefined) {
        // The repository policy lives at the checkout root, so a session whose
        // cwd is a subdirectory must still find it — and the answer has to agree
        // with what `agy_review` actually loaded (V1-UX-03).
        const allowRepoConfig = readAllConfig(config).repo.allowRepoConfig !== false
        if (!allowRepoConfig) {
          report.repoConfig = { present: false, disabled: true }
        } else {
          // Same lookup order as `loadReviewRepoPolicy`: the review directory
          // first, then the nearest checkout root. Reading the root first would
          // report a root-level policy for a workspace that deliberately has its
          // own (or none).
          let root = options.cwd
          let repo = await readRepoConfig(root)
          if (repo.config === undefined && !(Array.isArray(repo.warnings) && repo.warnings.length > 0)) {
            const repoRoot = findRepoRootSync(options.cwd)
            if (repoRoot !== undefined && repoRoot !== options.cwd) {
              const fromRoot = await readRepoConfig(repoRoot)
              if (fromRoot.config !== undefined || (Array.isArray(fromRoot.warnings) && fromRoot.warnings.length > 0)) {
                root = repoRoot
                repo = fromRoot
              }
            }
          }
          // When a task already ran a review, the runtime's verdict about whether
          // the file's rules applied is the truth; reading the file again cannot
          // know the task's base commit.
          const live = options.rootId === undefined
            ? undefined
            : runtimeState.getRecord?.(options.rootId)?.repoPolicy
          // Keep both kinds of notice: a parse warning explains the file, the
          // task's own warning explains whether its rules applied. Dropping the
          // second because the first existed hid the downgrade this doctor is
          // meant to surface.
          const warnings = [...new Set([
            ...Array.isArray(repo.warnings) ? repo.warnings : [],
            ...live === undefined || live === null || !Array.isArray(live.warnings) ? [] : live.warnings,
          ])]
          report.repoConfig = {
            present: repo.config !== undefined,
            path: repo.path,
            ...repo.config === undefined ? {} : { fields: Object.keys(repo.config) },
            ...warnings.length === 0 ? {} : { warnings },
            ...live === undefined || live === null
              ? {}
              : {
                  status: live.status,
                  ...typeof live.trusted === 'boolean' ? { trusted: live.trusted } : {},
                  ...typeof live.provenance === 'string' ? { provenance: live.provenance } : {},
                },
          }
        }
      }
      return report
    } catch (error) {
      report.ok = false
      report.error = String(error?.message ?? error)
      return report
    }
  }

  // Resolve the service before any probe can run, so a reader is available even
  // if the CLI is missing. A caller that supplies no reader still gets the
  // config-derived one: registering `undefined` would leave the planner row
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
    migration: preset => migrationFor(preset),
    notifyMigration: preset => announceMigration(preset),
    writable: () => {
      const settings = settingsService ?? ctx.get('settings')
      return settings !== undefined && settings.writable === true
    },
    updateGlobal: patch => publishPatch(patch),
    refreshModels: () => probeModels(),
    doctor: runDoctor,
    usage: probeOptions => probeUsage(probeOptions),
    conversations: probeOptions => probeConversations(probeOptions),
    cleanupConversations: (kind, cleanupOptions) => cleanupConversations(kind, cleanupOptions),
    agents: probeOptions => probeAgents(probeOptions),
    exportAgents: exportOptions => exportAgentTemplates(exportOptions),
    capabilities: () => lastCapabilities,
    runtimeState,
    resolveActivation: (rootId, preset) => runtimeState.resolveActivation(rootId, preset, readAllConfig(config).activation),
  }

  /**
   * Keep an active session active when the user switches the host preset of
   * a session that already has work (ARCH-03 acceptance: Standard → PTC must
   * not lose activation, routes, budget or gate).
   *
   * A session activated only by the preset-default allow-list would otherwise
   * flip off when its preset moves to one not on the list. When that exact
   * transition happens we pin the session with an explicit `true` override;
   * an explicit session switch (either value) is never touched. A still-blank
   * session instead follows the newly selected preset.
   */
  const presetBeforeSelection = (session, newPreset) => {
    const headerPreset = session?.header?.agentPreset
    try {
      const events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
      const selections = events.filter(event => event?.type === 'agent-preset/selected' && typeof event.data?.agentPreset === 'string')
      const last = selections[selections.length - 1]
      const prior = last !== undefined && last.data.agentPreset === newPreset ? selections[selections.length - 2] : last
      return prior?.data?.agentPreset ?? headerPreset
    } catch {
      return headerPreset
    }
  }
  /**
   * Whether a session already has task work behind it. A still-blank session
   * that is only active because its host preset is on `defaultPresets` must
   * follow the newly selected preset; pinning it to an explicit session
   * override would turn the allow-list into a near-global default.
   */
  const sessionHasWork = (session, rootId) => {
    try {
      const events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
      if (events.some(event => event?.type === 'user/message'
        || event?.type === 'turn/start'
        || event?.type === 'assistant/message')) return true
    } catch {}
    try {
      if (runtimeState.getRoutes?.(rootId) !== undefined) return true
      if (runtimeState.getBudget?.(rootId) !== undefined) return true
      if (runtimeState.getGate?.(rootId) !== undefined) return true
      if (runtimeState.getConversation?.(rootId) !== undefined) return true
      const record = runtimeState.getRecord?.(rootId)
      if (record !== undefined && (
        (Array.isArray(record.calls) && record.calls.length > 0)
        || (Array.isArray(record.reviews) && record.reviews.length > 0)
        || record.plan !== undefined
      )) return true
    } catch {}
    return false
  }
  track(() => {
    if (typeof ctx.on !== 'function') return undefined
    return ctx.on('session/event', (session, event) => {
      if (event?.type !== 'agent-preset/selected') return
      const newPreset = event.data?.agentPreset
      if (typeof newPreset !== 'string' || newPreset.length === 0) return
      // A subagent's preset selection must never rewrite its task root's
      // activation; reject it before any session-service lookup can fail.
      if (session?.header?.parentSession !== undefined) return
      const eventSessionId = session?.id ?? session?.header?.id
      let rootSession = session
      let rootId = session?.id ?? session?.header?.id
      try {
        const sessions = ctx.get?.('sessions')
        let header = session?.header
        const seen = new Set([header?.id])
        while (header?.parentSession !== undefined && !seen.has(header.parentSession)) {
          const parent = sessions?.get?.(header.parentSession)
          if (parent === undefined) {
            rootId = header.parentSession
            break
          }
          seen.add(parent.header.id)
          header = parent.header
          rootSession = parent
          rootId = header.id
        }
        if (rootId === undefined) rootId = header?.id
      } catch {}
      if (typeof rootId !== 'string' || rootId.length === 0) return
      // A subagent's preset selection must never rewrite its task root's
      // activation. Only the root session's own event may pin the root.
      if (rootId !== eventSessionId) return
      if (runtimeState.getActivation(rootId) !== undefined) return
      const defaults = readActivationDefaults(config)
      const beforePreset = presetBeforeSelection(rootSession, newPreset)
      const before = resolveSessionActivation({
        preset: beforePreset,
        defaults,
      })
      const after = resolveSessionActivation({ preset: newPreset, defaults })
      // Only a session with real work is pinned; a blank session follows the
      // newly selected preset. The retired legacy-preset branch is gone.
      if (before.active && !after.active && sessionHasWork(rootSession, rootId)) {
        runtimeState.setActivation(rootId, true)
      }
    })
  }, 'agy-mode.preset-activation')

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
  return {
    probeModels,
    publish,
    publishPatch,
    doctor: runDoctor,
    probeUsage,
    probeConversations,
    cleanupConversations,
    probeAgents,
    exportAgentTemplates,
    runtimeState,
    routePrefix: ROUTE_PREFIX,
  }
}
