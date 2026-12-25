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
 * The file is written atomically (temp file + rename) and debounced, because a
 * long task writes on every call. Two DSH windows of the same profile can share
 * `$DSH_HOME`, so a write is a read-merge-write rather than a blind overwrite
 * (V1-REL-02):
 *
 *   - the document carries a monotonic `revision` and the `writerId` of the
 *     instance that produced it, so "the file changed under me" is detected
 *     cheaply and exactly (a timestamp cannot tell two same-millisecond writes
 *     apart);
 *   - per-key maps (`routes`, `budgets`, `conversations`, `baseHeads`) merge
 *     last-writer-wins per key, guided by the dirty and deleted sets this
 *     instance keeps since its last successful write;
 *   - additive counters (`spends`, `dailyStats`) merge as *disk base plus this
 *     instance's pending delta*, never as `local + disk`: the pending delta is
 *     exactly what this instance has not yet committed, so the total stays exact
 *     across any number of interleaved writers.
 *
 * A crash between two writes leaves the previous complete document in place. On
 * Windows the rename can be refused while another process holds the target
 * open; the replacement retries it briefly, then overwrites the bytes in place
 * rather than deleting the target first, so no reader ever sees the file
 * missing.
 *
 * The review gate is persisted too (V1-REL-01): its dirty directories, blocking
 * findings and round count are what stop a turn from closing, and a restart in
 * the middle of a rejected task must not launder that work. What is deliberately
 * *not* here: in-flight review counts and the nudge cursor (both are meaningless
 * after a restart), active calls, and non-Git snapshots. The session event log
 * remains the source of truth for history.
 *
 * No DSH imports: a test can mount this module with a temp file and drive a
 * whole restart.
 *
 * @module dsh-agy-mode/state-store
 */

import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { MAX_TRACKED_ROOTS, boundedSet } from './shared.js'

/** File name under `$DSH_HOME`. */
export const STATE_FILE_NAME = 'agy-mode-state.json'

/** How many task roots every persisted map keeps. */
export const MAX_PERSISTED_ROOTS = MAX_TRACKED_ROOTS
/** `baseHeads` is keyed per root *and* checkout, so it needs more room. */
export const MAX_PERSISTED_BASE_HEADS = 400
/** How many days of spend history are kept. */
export const MAX_STATS_DAYS = 30
/** Coalesce this many milliseconds of writes into one flush. */
export const STATE_FLUSH_MS = 250
/** How many unreadable-document backups are kept beside the state file. */
export const MAX_CORRUPT_BACKUPS = 2

/**
 * Waits before a `rename` that a Windows process may be holding open is retried.
 *
 * Two attempts cost 20 ms in the worst case and nothing on POSIX, where the
 * first rename succeeds. A short synchronous wait is deliberate: these writes
 * happen on the task's own path, and yielding the event loop would mean the
 * caller could observe a document that is still the old one.
 */
const REPLACE_RETRY_DELAYS_MS = [5, 15]

/** Error codes Windows reports for "somebody has the target open". */
const RETRYABLE_REPLACE_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** Delay before an asynchronous retry when the target stayed locked. */
const LOCK_RETRY_DELAY_MS = 50
/** How many asynchronous retries follow a locked target before giving up. */
const LOCK_RETRY_LIMIT = 3

/** Block this thread for `ms`, without a timer and without yielding. */
function sleepSync(ms) {
  if (!(ms > 0)) return
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    // A runtime without SharedArrayBuffer simply retries immediately.
  }
}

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

/** The pending delta for one key, created empty on first use. */
function pendingFor(map, key) {
  let pending = map.get(key)
  if (pending === undefined) {
    pending = emptyUsage()
    map.set(key, pending)
  }
  return pending
}

/** Read a persisted counter pair, keeping every field numeric. */
function normalizeUsage(value) {
  return addUsage(emptyUsage(), { ...value, calls: value?.calls ?? 0 })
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

/**
 * Read the persisted document, saying why it was unreadable.
 *
 * The status matters to the writer rather than the reader: a missing file is
 * "nothing written yet" and needs no merge, a corrupt one is "nobody's data is
 * recoverable" and may be replaced, while a readable one may have been written
 * by another process and must be merged first.
 * @param file - the document path, or `undefined` for an in-memory store.
 */
function readDocument(file) {
  if (file === undefined) return { status: 'missing' }
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    // V1.1.1-FIX-11: only ENOENT is "nothing written yet". A permission error,
    // a busy file or a directory in the way says the document exists but could
    // not be read — treating that as missing made the next flush silently
    // overwrite the user's data with this process's empty view of it.
    if (error?.code === 'ENOENT') return { status: 'missing' }
    return {
      status: 'error',
      ...typeof error?.code === 'string' ? { code: error.code } : {},
      message: String(error?.message ?? error),
    }
  }
  if (text.trim().length === 0) return { status: 'missing' }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return { status: 'corrupt' }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { status: 'corrupt' }
  return { status: 'ok', data: parsed }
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

/** Hydrate a map of root id → boolean, dropping anything else (ARCH-03). */
function loadBooleanMap(entries, max) {
  const map = new Map()
  if (!Array.isArray(entries)) return map
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    if (typeof entry[0] !== 'string' || entry[0].length === 0) continue
    if (typeof entry[1] !== 'boolean') continue
    boundedSet(map, entry[0], entry[1], max)
  }
  return map
}

/** Hydrate the day buckets, which the document keeps as a plain object. */
function loadDays(entries, maxDays) {
  const map = new Map()
  if (entries === null || typeof entries !== 'object' || Array.isArray(entries)) return map
  for (const [key, value] of Object.entries(entries)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || value === null || typeof value !== 'object') continue
    boundedSet(map, key, normalizeUsage(value), maxDays)
  }
  return map
}

/** The document's monotonic revision, or 0 for a file written before it existed. */
function revisionOf(document) {
  const value = document?.revision
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

/** Copy a Map into the store's working map without handing out its own object. */
function replaceMap(target, source) {
  target.clear()
  for (const [key, value] of source) target.set(key, value)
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
 * @param options.rename - `rename` implementation override, so a test can drive
 *   the Windows replacement path without a Windows filesystem.
 * @param options.copyFile - `copyFileSync` override, same reason.
 * @param options.sleep - synchronous sleep override, same reason.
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
  const rename = typeof options.rename === 'function' ? options.rename : renameSync
  const copyFile = typeof options.copyFile === 'function' ? options.copyFile : copyFileSync
  const sleep = typeof options.sleep === 'function' ? options.sleep : sleepSync

  const initial = readDocument(stateFile)
  const document = initial.status === 'ok' ? initial.data : undefined
  /** Why the last read failed, if it did: exposed through `info()` for diagnosis. */
  let lastReadError = initial.status === 'error'
    ? { ...typeof initial.code === 'string' ? { code: initial.code } : {}, message: initial.message, at: now() }
    : undefined
  const routes = loadMap(document?.routes, maxRoots)
  const budgets = loadMap(document?.budgets, maxRoots)
  const conversations = loadMap(document?.conversations, maxRoots)
  const gates = loadMap(document?.gates, maxRoots)
  const baseHeads = loadMap(document?.baseHeads, maxBaseHeads)
  const spends = loadMap(document?.spends, maxRoots)
  // ARCH-03: additive field. A v1.0.x document has no `activation` array and
  // loads as an empty map; no migration step is needed.
  const activation = loadBooleanMap(document?.activation, maxRoots)
  const dailyStats = loadDays(document?.dailyStats, maxDays)
  let lastCliInit = document?.lastCliInit !== null && typeof document?.lastCliInit === 'object'
    ? {
        ...typeof document.lastCliInit.toolsCount === 'number' ? { toolsCount: document.lastCliInit.toolsCount } : {},
        ...typeof document.lastCliInit.observedAt === 'number' ? { observedAt: document.lastCliInit.observedAt } : {},
      }
    : undefined

  /** Identifies this instance in the document, so a foreign write is detectable. */
  const writerId = randomUUID().slice(0, 8)
  /** The revision this instance last wrote or read at load time. */
  let lastRevision = revisionOf(document)

  /**
   * Keys this instance changed since its last successful write.
   *
   * A merge has to know which local values are newer than the disk copy;
   * comparing values cannot answer that (two writers may store the same value),
   * so the intent is recorded at the write call itself.
   */
  const dirtyMaps = {
    routes: new Set(),
    budgets: new Set(),
    conversations: new Set(),
    gates: new Set(),
    baseHeads: new Set(),
    activation: new Set(),
  }
  /** Keys this instance deleted since its last successful write. */
  const deletedMaps = {
    routes: new Set(),
    budgets: new Set(),
    conversations: new Set(),
    gates: new Set(),
    baseHeads: new Set(),
    activation: new Set(),
  }
  /** Usage this instance has counted locally but not yet written. */
  const pendingSpends = new Map()
  /** The same, per calendar day bucket. */
  const pendingDaily = new Map()
  let lastCliInitDirty = false

  let flushTimer
  let retryTimer
  let retryCount = 0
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
  const snapshot = (revision = lastRevision) => ({
    version: 1,
    revision,
    writerId,
    routes: [...routes.entries()].map(([key, value]) => [key, cloneValue(value)]),
    budgets: [...budgets.entries()].map(([key, value]) => [key, cloneValue(value)]),
    conversations: [...conversations.entries()].map(([key, value]) => [key, cloneValue(value)]),
    gates: [...gates.entries()].map(([key, value]) => [key, cloneValue(value)]),
    baseHeads: [...baseHeads.entries()],
    spends: [...spends.entries()].map(([key, value]) => [key, cloneValue(value)]),
    activation: [...activation.entries()].map(([key, value]) => [key, value === true]),
    dailyStats: Object.fromEntries([...dailyStats.entries()].map(([key, value]) => [key, cloneValue(value)])),
    ...lastCliInit === undefined ? {} : { lastCliInit: cloneValue(lastCliInit) },
  })

  /**
   * Fold another writer's document into this instance's working maps.
   *
   * The local maps become the merged view, not `local + disk`: the caller keeps
   * the merged view so a failed write can be retried with the same intent, and
   * an additive counter is rebuilt from *disk plus pending delta* so a value
   * that this instance already committed is never counted a second time.
   * @param disk - the document just read from disk.
   */
  const mergeFromDisk = (disk) => {
    const mergeEntries = (name, entries, target, max) => {
      const merged = loadMap(entries, max)
      for (const key of deletedMaps[name]) merged.delete(key)
      for (const key of dirtyMaps[name]) {
        if (target.has(key)) boundedSet(merged, key, target.get(key), max)
        else merged.delete(key)
      }
      replaceMap(target, merged)
    }
    mergeEntries('routes', disk.routes, routes, maxRoots)
    mergeEntries('budgets', disk.budgets, budgets, maxRoots)
    mergeEntries('conversations', disk.conversations, conversations, maxRoots)
    mergeEntries('gates', disk.gates, gates, maxRoots)
    mergeEntries('baseHeads', disk.baseHeads, baseHeads, maxBaseHeads)
    const diskActivation = Array.isArray(disk.activation)
      ? disk.activation.filter(entry => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'boolean')
      : disk.activation
    mergeEntries('activation', diskActivation, activation, maxRoots)

    const mergeCounters = (entries, target, pending, max, validKey) => {
      const merged = loadMap(entries, max)
      for (const key of [...merged.keys()]) {
        if (validKey !== undefined && !validKey(key)) merged.delete(key)
        else merged.set(key, normalizeUsage(merged.get(key)))
      }
      for (const [key, delta] of pending) {
        const base = merged.get(key) ?? emptyUsage()
        addUsage(base, delta)
        boundedSet(merged, key, base, max)
      }
      replaceMap(target, merged)
    }
    mergeCounters(disk.spends, spends, pendingSpends, maxRoots)
    mergeCounters(Object.entries(disk.dailyStats ?? {}), dailyStats, pendingDaily, maxDays, key => /^\d{4}-\d{2}-\d{2}$/.test(key))

    // A CLI probe has no additive half: the later observation wins, and this
    // instance's own observation is newer by definition when it is dirty.
    if (!lastCliInitDirty && disk.lastCliInit !== null && typeof disk.lastCliInit === 'object') {
      lastCliInit = {
        ...typeof disk.lastCliInit.toolsCount === 'number' ? { toolsCount: disk.lastCliInit.toolsCount } : {},
        ...typeof disk.lastCliInit.observedAt === 'number' ? { observedAt: disk.lastCliInit.observedAt } : {},
      }
    }
  }

  /** Forget every pending change, after a document carrying them was written. */
  const clearPending = () => {
    for (const set of Object.values(dirtyMaps)) set.clear()
    for (const set of Object.values(deletedMaps)) set.clear()
    pendingSpends.clear()
    pendingDaily.clear()
    lastCliInitDirty = false
  }

  /**
   * Replace `target` with `temp` without ever removing `target` first.
   *
   * A plain rename is atomic on POSIX and usually fine on Windows. When a
   * Windows process holds the target open the rename fails with a lock error;
   * retrying briefly covers the ordinary case, and copying the bytes over the
   * target covers the rest without the `unlink` window the old fallback had.
   * @param temp - the fully written temporary file.
   * @param target - the document path.
   */
  const replaceFile = (temp, target) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        rename(temp, target)
        return { ok: true }
      } catch (error) {
        const code = error?.code
        const retryable = RETRYABLE_REPLACE_CODES.has(code)
        if (retryable && attempt < REPLACE_RETRY_DELAYS_MS.length) {
          sleep(REPLACE_RETRY_DELAYS_MS[attempt])
          continue
        }
        // `EEXIST` is a filesystem that will not replace on rename; a lock that
        // survived the retries is the same situation as far as a reader is
        // concerned. In-place overwrite keeps the path continuously present.
        if (!retryable && code !== 'EEXIST') return { ok: false, locked: false }
        try {
          copyFile(temp, target)
        } catch {
          return { ok: false, locked: retryable }
        }
        // The document is already replaced; failing to delete the temporary copy
        // is litter, not a failed write, and must not arm a redundant retry.
        try { unlinkSync(temp) } catch {}
        return { ok: true }
      }
    }
  }

  /** Retry a write that lost to a lock, off the current call stack. */
  const scheduleLockRetry = () => {
    if (stateFile === undefined || disposed || retryTimer !== undefined || retryCount >= LOCK_RETRY_LIMIT) return
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      retryCount += 1
      writeNow()
    }, LOCK_RETRY_DELAY_MS)
    retryTimer.unref?.()
  }

  /**
   * Keep a copy of a document that could not be parsed before replacing it
   * (V1.1.1-FIX-11). At most MAX_CORRUPT_BACKUPS are retained, newest first.
   * Failure to back up is not a reason to fail the write: the document was
   * already unusable.
   */
  const backUpCorrupt = (file) => {
    try {
      const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-')
      const target = `${file}.corrupt.${stamp}.bak`
      copyFileSync(file, target)
      const dir = dirname(file)
      const prefix = `${basename(file)}.corrupt.`
      const backups = readdirSync(dir)
        .filter(name => name.startsWith(prefix) && name.endsWith('.bak'))
        .sort()
      while (backups.length > MAX_CORRUPT_BACKUPS) {
        const oldest = backups.shift()
        try { unlinkSync(join(dir, oldest)) } catch {}
      }
    } catch {
      // Best effort: a read-only directory leaves the corrupt file in place,
      // which the next write will still replace.
    }
  }

  /** Write the document atomically after merging any newer disk copy. Failure is silent. */
  const writeNow = () => {
    if (stateFile === undefined || disposed) return false
    const disk = readDocument(stateFile)
    if (disk.status === 'error') {
      // The document exists but could not be read (EACCES, EBUSY, …). Writing
      // now would replace data this process never saw with its empty or stale
      // view of it, so refuse and keep the diagnostic for `info()`.
      lastReadError = {
        ...typeof disk.code === 'string' ? { code: disk.code } : {},
        message: disk.message,
        at: now(),
      }
      return false
    }
    lastReadError = undefined
    if (disk.status === 'corrupt') {
      // Isolate the unreadable document before the self-healing overwrite.
      backUpCorrupt(stateFile)
    }
    let diskRevision = 0
    if (disk.status === 'ok') {
      diskRevision = revisionOf(disk.data)
      // A different revision or writer means the file moved since this instance
      // last touched it. A corrupt document is nobody's data: overwriting it is
      // the self-healing path rather than a merge.
      if (disk.data.revision !== lastRevision || disk.data.writerId !== writerId) mergeFromDisk(disk.data)
    }
    const revision = Math.max(lastRevision, diskRevision) + 1
    const temp = `${stateFile}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    try {
      mkdirSync(dirname(stateFile), { recursive: true })
      writeFileSync(temp, `${JSON.stringify(snapshot(revision))}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch {
      try { unlinkSync(temp) } catch {}
      return false
    }
    const replaced = replaceFile(temp, stateFile)
    if (!replaced.ok) {
      try { unlinkSync(temp) } catch {}
      // Only a target somebody else is holding open is worth retrying; a
      // cross-device or permission failure will fail the same way in 50 ms.
      if (replaced.locked) scheduleLockRetry()
      return false
    }
    // This write supersedes any retry armed for the previous failure.
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
    lastRevision = revision
    retryCount = 0
    clearPending()
    return true
  }

  /** Flush now, cancelling a pending debounce. */
  const flush = () => {
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer)
      flushTimer = undefined
    }
    // An explicit flush is an attempt now; a timer armed by an earlier failure
    // would only repeat it and could fire after the store was disposed.
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer)
      retryTimer = undefined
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

  /** Remember that this instance owns the current value of one key. */
  const markDirty = (name, key) => {
    deletedMaps[name].delete(key)
    dirtyMaps[name].add(key)
  }

  /** Remember that this instance removed one key, so a merge does not resurrect it. */
  const markDeleted = (name, key) => {
    dirtyMaps[name].delete(key)
    deletedMaps[name].add(key)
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
    // The same numbers go into the pending deltas: they are what a merge adds
    // on top of the disk copy, and they are cleared only once the write lands.
    addUsage(pendingFor(pendingSpends, rootId), summary)
    addUsage(pendingFor(pendingDaily, key), summary)
    scheduleFlush()
    return { ...next }
  }

  return {
    stateFile,
    getRoutes: rootId => routes.get(rootId),
    setRoutes(rootId, value) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      if (value === undefined || value === null) {
        routes.delete(rootId)
        markDeleted('routes', rootId)
      } else {
        boundedSet(routes, rootId, value, maxRoots)
        markDirty('routes', rootId)
      }
      scheduleFlush()
    },
    getBudget: rootId => budgets.get(rootId),
    setBudget(rootId, value) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      if (value === undefined || value === null) {
        budgets.delete(rootId)
        markDeleted('budgets', rootId)
      } else {
        boundedSet(budgets, rootId, value, maxRoots)
        markDirty('budgets', rootId)
      }
      scheduleFlush()
    },
    getConversation: rootId => conversations.get(rootId),
    setConversation(rootId, value) {
      if (typeof rootId !== 'string' || rootId.length === 0 || value === null || typeof value !== 'object') return
      boundedSet(conversations, rootId, value, maxRoots)
      markDirty('conversations', rootId)
      scheduleFlush()
    },
    deleteConversation(rootId) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      // Marked unconditionally: another instance may have written this key since
      // we loaded, and a delete that only touched the local map would be silently
      // resurrected by the next merge.
      conversations.delete(rootId)
      markDeleted('conversations', rootId)
      scheduleFlush()
    },
    getGate: rootId => (typeof rootId === 'string' ? gates.get(rootId) : undefined),
    setGate(rootId, value) {
      if (typeof rootId !== 'string' || rootId.length === 0 || value === null || typeof value !== 'object') return
      boundedSet(gates, rootId, value, maxRoots)
      markDirty('gates', rootId)
      scheduleFlush()
    },
    deleteGate(rootId) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      gates.delete(rootId)
      markDeleted('gates', rootId)
      scheduleFlush()
    },
    getBaseHead: key => baseHeads.get(key),
    setBaseHead(key, value) {
      if (typeof key !== 'string' || key.length === 0) return
      if (typeof value !== 'string' || value.length === 0) return
      boundedSet(baseHeads, key, value, maxBaseHeads)
      markDirty('baseHeads', key)
      scheduleFlush()
    },
    getSpend: rootId => spends.get(rootId),
    recordUsage,
    /** Per-session activation override (`true`/`false`), or undefined when none (ARCH-03). */
    getActivation: rootId => (typeof rootId === 'string' ? activation.get(rootId) : undefined),
    setActivation(rootId, value) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      if (typeof value !== 'boolean') {
        activation.delete(rootId)
        markDeleted('activation', rootId)
      } else {
        boundedSet(activation, rootId, value, maxRoots)
        markDirty('activation', rootId)
      }
      scheduleFlush()
    },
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
      lastCliInitDirty = true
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
      revision: lastRevision,
      writerId,
      roots: spends.size,
      gates: gates.size,
      baseHeads: baseHeads.size,
      activation: activation.size,
      days: dailyStats.size,
      ...lastReadError === undefined ? {} : { readError: lastReadError },
    }),
    flush,
    dispose() {
      if (disposed) return
      flush()
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer)
        retryTimer = undefined
      }
      disposed = true
    },
  }
}
