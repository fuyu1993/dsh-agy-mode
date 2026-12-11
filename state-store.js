/*
 * Antigravity planner mode — the durable task state.
 *
 * Everything the plugin learns *during* a task used to live in memory: the agy
 * conversation, the pre-task HEAD baselines, the token spend. A DSH restart
 * therefore turned a warm task cold: the next call re-explored the repository,
 * and a mid-task commit moved outside the review diff because its baseline was
 * gone. This module keeps that state in one small JSON document under
 * `$DSH_HOME` so a restart resumes instead of starting over.
 *
 * What is deliberately *not* here: gates, active calls and non-Git snapshots.
 * The first two are transient by nature, the third is a whole file tree and the
 * session event log remains the source of truth for history. Persisting those
 * would make every write expensive without making a restart any more correct.
 *
 * The file is written atomically (temp file + rename) and debounced, because a
 * long task writes on every call; the process holds one writer, and a crash
 * between two writes leaves the previous complete document in place.
 *
 * No DSH imports: a test can mount this module with a temp file and drive a
 * whole restart.
 *
 * @module dsh-agy-mode/state-store
 */

import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** File name under `$DSH_HOME`. */
export const STATE_FILE_NAME = 'agy-mode-state.json'

/** How many task roots every persisted map keeps. */
export const MAX_PERSISTED_ROOTS = 200
/** `baseHeads` is keyed per root *and* checkout, so it needs more room. */
export const MAX_PERSISTED_BASE_HEADS = 400
/** How many days of spend history are kept. */
export const MAX_STATS_DAYS = 30
/** Coalesce this many milliseconds of writes into one flush. */
export const STATE_FLUSH_MS = 250

/**
 * Where the state document lives.
 *
 * An explicit `stateFile: null` disables disk I/O entirely (the in-memory
 * behaviour a bare test double wants); a string wins over the environment so a
 * test never touches the user's real file.
 * @param options - `{ stateFile?: string|null }`.
 */
export function resolveStateFile(options = {}) {
  if (options.stateFile === null) return undefined
  if (typeof options.stateFile === 'string' && options.stateFile.trim().length > 0) {
    return options.stateFile.trim()
  }
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim().length > 0
    ? process.env.DSH_HOME.trim()
    : join(homedir(), '.dsh')
  return join(home, STATE_FILE_NAME)
}

/** A plain `Map` keeps insertion order, which is the LRU order this module uses. */
function boundedSet(map, key, value, max) {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > max) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

/** Local calendar day key, so "today" matches the user's clock. */
export function dayKey(at) {
  const date = at instanceof Date ? at : new Date(at)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** Add two token counters, tolerating missing fields. */
function addUsage(target, usage) {
  const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  target.calls += number(usage?.calls ?? 1)
  target.input += number(usage?.input)
  target.output += number(usage?.output)
  target.cached += number(usage?.cached)
  target.thinking += number(usage?.thinking)
  return target
}

/** An empty counter pair for one day. */
function emptyUsage() {
  return { calls: 0, input: 0, output: 0, cached: 0, thinking: 0 }
}

/**
 * Share of all input tokens that came from the cache, as a whole percent.
 *
 * `agy` reports `input_tokens` as the *new* (uncached) input and
 * `cache_read_tokens` as a sibling count of cache reads, so the two are
 * mutually exclusive halves of the same total. Dividing by `input` alone (and
 * clamping at 100%) turned every multi-step call into a fake 100% hit rate
 * (V1-FIX-05).
 * @param usage - `{ input, cached }` counters.
 */
export function cacheHitPct(usage) {
  const input = typeof usage?.input === 'number' && Number.isFinite(usage.input) ? usage.input : 0
  const cached = typeof usage?.cached === 'number' && Number.isFinite(usage.cached) ? usage.cached : 0
  const total = input + cached
  if (total <= 0) return 0
  return Math.round((cached / total) * 100)
}

/** Read the persisted document, tolerating absent or corrupt files. */
function readDocument(file) {
  if (file === undefined) return undefined
  try {
    const text = readFileSync(file, 'utf8')
    if (text.trim().length === 0) return undefined
    const parsed = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Hydrate one bounded Map from an array-of-pairs document field. */
function loadMap(entries, max) {
  const map = new Map()
  if (!Array.isArray(entries)) return map
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    if (typeof entry[0] !== 'string' || entry[0].length === 0) continue
    boundedSet(map, entry[0], entry[1], max)
  }
  return map
}

/**
 * Create the durable state store.
 *
 * @param options.stateFile - explicit path, `null` to stay in memory, unset to
 *   resolve the `$DSH_HOME` default.
 * @param options.now - clock override, so a test can assert day buckets.
 * @param options.flushMs - debounce window; 0 flushes immediately.
 * @param options.maxRoots - override the per-map root cap.
 * @param options.maxDays - override the spend-history day cap.
 */
export function createStateStore(options = {}) {
  const stateFile = resolveStateFile(options)
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const flushMs = Number.isFinite(options.flushMs) ? Math.max(0, Math.trunc(options.flushMs)) : STATE_FLUSH_MS
  const maxRoots = Number.isFinite(options.maxRoots) ? Math.max(1, Math.trunc(options.maxRoots)) : MAX_PERSISTED_ROOTS
  const maxBaseHeads = Number.isFinite(options.maxBaseHeads)
    ? Math.max(1, Math.trunc(options.maxBaseHeads))
    : MAX_PERSISTED_BASE_HEADS
  const maxDays = Number.isFinite(options.maxDays) ? Math.max(1, Math.trunc(options.maxDays)) : MAX_STATS_DAYS

  const document = readDocument(stateFile)
  const routes = loadMap(document?.routes, maxRoots)
  const budgets = loadMap(document?.budgets, maxRoots)
  const conversations = loadMap(document?.conversations, maxRoots)
  const baseHeads = loadMap(document?.baseHeads, maxBaseHeads)
  const spends = loadMap(document?.spends, maxRoots)
  const dailyStats = new Map()
  if (document?.dailyStats !== null && typeof document?.dailyStats === 'object') {
    for (const [key, value] of Object.entries(document.dailyStats)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || value === null || typeof value !== 'object') continue
      const usage = emptyUsage()
      addUsage(usage, { ...value, calls: value.calls ?? 0 })
      boundedSet(dailyStats, key, usage, maxDays)
    }
  }
  let lastCliInit = document?.lastCliInit !== null && typeof document?.lastCliInit === 'object'
    ? {
        ...typeof document.lastCliInit.toolsCount === 'number' ? { toolsCount: document.lastCliInit.toolsCount } : {},
        ...typeof document.lastCliInit.observedAt === 'number' ? { observedAt: document.lastCliInit.observedAt } : {},
      }
    : undefined

  let flushTimer
  let disposed = false

  /**
   * Deep-copy an entry before handing it out.
   *
   * The preset fiber hydrates its working maps from these values, so lending it
   * the store's own objects let its counter `+= 1` mutate the store as well —
   * the same call was then counted twice on the next write.
   */
  const cloneValue = (value) => {
    try {
      return structuredClone(value)
    } catch {
      return value
    }
  }

  /** The whole document, in the array-of-pairs shape `Map` round-trips through JSON. */
  const snapshot = () => ({
    version: 1,
    routes: [...routes.entries()].map(([key, value]) => [key, cloneValue(value)]),
    budgets: [...budgets.entries()].map(([key, value]) => [key, cloneValue(value)]),
    conversations: [...conversations.entries()].map(([key, value]) => [key, cloneValue(value)]),
    baseHeads: [...baseHeads.entries()],
    spends: [...spends.entries()].map(([key, value]) => [key, cloneValue(value)]),
    dailyStats: Object.fromEntries([...dailyStats.entries()].map(([key, value]) => [key, cloneValue(value)])),
    ...lastCliInit === undefined ? {} : { lastCliInit: cloneValue(lastCliInit) },
  })

  /** Write the document atomically. Failure is silent: a convenience must not break a task. */
  const writeNow = () => {
    if (stateFile === undefined || disposed) return false
    const temp = `${stateFile}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    try {
      mkdirSync(dirname(stateFile), { recursive: true })
      writeFileSync(temp, `${JSON.stringify(snapshot())}\n`, { encoding: 'utf8', mode: 0o600 })
      try {
        renameSync(temp, stateFile)
      } catch {
        // Windows can refuse to replace an existing target; one retry after
        // removing it is enough, and the previous document was already intact.
        try { unlinkSync(stateFile) } catch {}
        renameSync(temp, stateFile)
      }
      return true
    } catch {
      try { unlinkSync(temp) } catch {}
      return false
    }
  }

  /** Flush now, cancelling a pending debounce. */
  const flush = () => {
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer)
      flushTimer = undefined
    }
    return writeNow()
  }

  /** Coalesce writes; a timer per task call would be a write per task call. */
  const scheduleFlush = () => {
    if (stateFile === undefined || disposed) return
    if (flushMs === 0) {
      writeNow()
      return
    }
    if (flushTimer !== undefined) return
    flushTimer = setTimeout(() => {
      flushTimer = undefined
      writeNow()
    }, flushMs)
    flushTimer.unref?.()
  }

  const recordUsage = (rootId, summary) => {
    if (typeof rootId !== 'string' || rootId.length === 0) return undefined
    const previous = spends.get(rootId) ?? emptyUsage()
    const next = addUsage(previous, summary)
    boundedSet(spends, rootId, next, maxRoots)
    const key = dayKey(now())
    const day = dailyStats.get(key) ?? emptyUsage()
    addUsage(day, summary)
    boundedSet(dailyStats, key, day, maxDays)
    scheduleFlush()
    return { ...next }
  }

  return {
    stateFile,
    getRoutes: rootId => routes.get(rootId),
    setRoutes(rootId, value) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      if (value === undefined || value === null) routes.delete(rootId)
      else boundedSet(routes, rootId, value, maxRoots)
      scheduleFlush()
    },
    getBudget: rootId => budgets.get(rootId),
    setBudget(rootId, value) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      if (value === undefined || value === null) budgets.delete(rootId)
      else boundedSet(budgets, rootId, value, maxRoots)
      scheduleFlush()
    },
    getConversation: rootId => conversations.get(rootId),
    setConversation(rootId, value) {
      if (typeof rootId !== 'string' || rootId.length === 0 || value === null || typeof value !== 'object') return
      boundedSet(conversations, rootId, value, maxRoots)
      scheduleFlush()
    },
    deleteConversation(rootId) {
      if (typeof rootId !== 'string') return
      if (conversations.delete(rootId)) scheduleFlush()
    },
    getBaseHead: key => baseHeads.get(key),
    setBaseHead(key, value) {
      if (typeof key !== 'string' || key.length === 0) return
      if (typeof value !== 'string' || value.length === 0) return
      boundedSet(baseHeads, key, value, maxBaseHeads)
      scheduleFlush()
    },
    getSpend: rootId => spends.get(rootId),
    recordUsage,
    getStats(at = now()) {
      const today = dayKey(at)
      const totals = { today: emptyUsage(), week: emptyUsage() }
      const base = new Date(at)
      for (let offset = 0; offset < 7; offset += 1) {
        // Step local calendar days, not fixed 24h slices: across a DST boundary
        // the latter can skip or repeat a day near midnight.
        const key = dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() - offset))
        const day = dailyStats.get(key)
        if (day === undefined) continue
        addUsage(totals.week, { ...day, calls: day.calls })
        if (key === today) addUsage(totals.today, { ...day, calls: day.calls })
      }
      const withRate = (usage) => ({
        ...usage,
        // `input` is the *uncached* new input and `cached` is a sibling count,
        // not a subset of it (V1-FIX-05): the hit rate is cached/(input+cached).
        cacheHitPct: cacheHitPct(usage),
      })
      return { today: withRate(totals.today), week: withRate(totals.week) }
    },
    getLastCliInit: () => lastCliInit,
    setLastCliInit(value) {
      if (value === null || typeof value !== 'object') return
      lastCliInit = {
        ...typeof value.toolsCount === 'number' ? { toolsCount: value.toolsCount } : {},
        ...typeof value.observedAt === 'number' ? { observedAt: value.observedAt } : {},
      }
      scheduleFlush()
    },
    /** Everything the preset fiber hydrates its local maps from. */
    snapshot,
    conversations: () => [...conversations.entries()].map(([key, value]) => [key, cloneValue(value)]),
    baseHeads: () => [...baseHeads.entries()],
    spends: () => [...spends.entries()].map(([key, value]) => [key, cloneValue(value)]),
    info: () => ({
      path: stateFile,
      persisted: stateFile !== undefined,
      roots: spends.size,
      baseHeads: baseHeads.size,
      days: dailyStats.size,
    }),
    flush,
    dispose() {
      if (disposed) return
      flush()
      disposed = true
    },
  }
}
