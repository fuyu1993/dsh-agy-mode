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
  closeSync,
  copyFileSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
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

/**
 * Waits before a hot-path write gives up on the state lock and hands off to
 * the asynchronous retry. Four attempts stay within a few tens of ms so a
 * contended write never freezes the Host UI's event loop.
 */
const LOCK_HOT_RETRY_DELAYS_MS = [4, 8, 16, 24]
/**
 * Longer bounded waits an explicit `flush()` / `dispose()` may spend on the
 * lock: the caller asked to persist before returning, so waiting a few hundred
 * milliseconds is better than losing a pending write.
 */
const LOCK_FLUSH_RETRY_DELAYS_MS = [8, 16, 24, 32, 48, 64, 80, 100]
/** A lock older than this is stale even when its PID still resolves. */
const LOCK_STALE_MS = 10_000
/** How long a corrupt lock file is given to become readable before it is reaped. */
const LOCK_CORRUPT_GRACE_MS = 25
/** How many locks one acquire attempt may reap before it backs off. */
const LOCK_MAX_REAPS = 3
/** Short sync retries while another process's copy fallback leaves a partial read. */
const READ_RETRY_DELAYS_MS = [2, 4, 8, 12]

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

/** Whether a value is a non-array object (a JSON record). */
function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** JSON-normalize a value, dropping undefined fields and refusing cycles. */
function jsonClone(value) {
  if (value === undefined) return undefined
  try {
    const text = JSON.stringify(value)
    return text === undefined ? undefined : JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Structural equality over JSON-normalized values, ignoring key order. */
function jsonEqual(left, right) {
  if (left === right) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    return left.every((item, index) => jsonEqual(item, right[index]))
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every(key => Object.hasOwn(right, key) && jsonEqual(left[key], right[key]))
}

/**
 * Apply one field-level intent on top of the current disk value.
 *
 * `base` is what this instance last knew was on disk and `local` is what it
 * wants now: only fields whose values differ are touched, and fields the caller
 * never knew about (written by another window meanwhile) survive. Nested plain
 * objects merge recursively; arrays and scalars replace whole. `undefined`
 * means the field or key is deleted.
 */
function mergeFieldValue(disk, base, local) {
  return mergeJsonField(jsonClone(disk), jsonClone(base), jsonClone(local))
}

/** Recursive half of `mergeFieldValue`, over already JSON-normalized values. */
function mergeJsonField(disk, base, local) {
  if (jsonEqual(base, local)) return disk
  if (local === undefined) return undefined
  if (isPlainRecord(base) && isPlainRecord(local)) {
    const out = isPlainRecord(disk) ? { ...disk } : {}
    for (const key of new Set([...Object.keys(base), ...Object.keys(local)])) {
      const hasBase = Object.hasOwn(base, key)
      const hasLocal = Object.hasOwn(local, key)
      if (!hasLocal) {
        if (hasBase) delete out[key]
        continue
      }
      const merged = mergeJsonField(out[key], hasBase ? base[key] : undefined, local[key])
      if (merged === undefined) delete out[key]
      else out[key] = merged
    }
    return out
  }
  if (isPlainRecord(local)) {
    if (!isPlainRecord(disk)) return local
    const out = { ...disk }
    for (const key of Object.keys(local)) {
      const merged = mergeJsonField(out[key], undefined, local[key])
      if (merged === undefined) delete out[key]
      else out[key] = merged
    }
    return out
  }
  return local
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
function readDocument(file, sleep = sleepSync) {
  if (file === undefined) return { status: 'missing' }
  for (let attempt = 0; ; attempt += 1) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      // V1.1.1-FIX-11: only ENOENT is "nothing written yet". A permission error,
      // a busy file or a directory in the way says the document exists but could
      // not be read — treating that as missing made the next flush silently
      // overwrite the user's data with this process's empty view of it.
      if (error?.code === 'ENOENT') return { status: 'missing' }
      // REL-01: Windows readers can meet a transient lock or a half-copied
      // document while another process replaces it. Retry briefly and bounded
      // before classifying the read as a permanent error.
      if (RETRYABLE_REPLACE_CODES.has(error?.code) && attempt < READ_RETRY_DELAYS_MS.length) {
        sleep(READ_RETRY_DELAYS_MS[attempt])
        continue
      }
      return {
        status: 'error',
        ...typeof error?.code === 'string' ? { code: error.code } : {},
        message: String(error?.message ?? error),
      }
    }
    if (text.trim().length === 0) {
      // An in-place copy fallback temporarily truncates the target; wait for
      // the bytes to arrive before calling a zero-byte file "missing".
      if (attempt < READ_RETRY_DELAYS_MS.length) {
        sleep(READ_RETRY_DELAYS_MS[attempt])
        continue
      }
      return { status: 'missing' }
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      if (attempt < READ_RETRY_DELAYS_MS.length) {
        sleep(READ_RETRY_DELAYS_MS[attempt])
        continue
      }
      return { status: 'corrupt' }
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { status: 'corrupt' }
    return { status: 'ok', data: parsed }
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

/** The four finding severities the quality trend reports. */
const QUALITY_SEVERITIES = ['blocker', 'major', 'minor', 'nit']

/** An empty quality bucket: raw additive counters for one calendar day. */
function emptyQuality() {
  return {
    reviews: 0,
    passes: 0,
    fails: 0,
    stale: 0,
    roundSum: 0,
    roundCount: 0,
    firstRoundReviews: 0,
    firstRoundPass: 0,
    tasks: 0,
    stalled: 0,
    accepted: 0,
    findings: { blocker: 0, major: 0, minor: 0, nit: 0 },
  }
}

/** Add one quality counter bucket into another. */
function addQuality(target, delta) {
  const count = (value) => {
    const number = typeof value === 'number' && Number.isFinite(value) ? value : 0
    return number > 0 ? Math.trunc(number) : 0
  }
  target.reviews += count(delta?.reviews)
  target.passes += count(delta?.passes)
  target.fails += count(delta?.fails)
  target.stale += count(delta?.stale)
  target.roundSum += count(delta?.roundSum)
  target.roundCount += count(delta?.roundCount)
  target.firstRoundReviews += count(delta?.firstRoundReviews)
  target.firstRoundPass += count(delta?.firstRoundPass)
  target.tasks += count(delta?.tasks)
  target.stalled += count(delta?.stalled)
  target.accepted += count(delta?.accepted)
  const findings = isPlainRecord(delta?.findings) ? delta.findings : {}
  for (const severity of QUALITY_SEVERITIES) {
    target.findings[severity] += count(findings[severity])
  }
  return target
}

/** Read a persisted quality bucket, keeping every counter numeric. */
function normalizeQuality(value) {
  return addQuality(emptyQuality(), value)
}

/** Hydrate the quality day buckets, which the document keeps as a plain object. */
function loadQualityDays(entries, maxDays) {
  const map = new Map()
  if (entries === null || typeof entries !== 'object' || Array.isArray(entries)) return map
  for (const [key, value] of Object.entries(entries)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || value === null || typeof value !== 'object') continue
    boundedSet(map, key, normalizeQuality(value), maxDays)
  }
  return map
}

/** The oldest calendar day key inside a `maxDays` window ending at `at`. */
function qualityWindowStartKey(at, maxDays) {
  const base = new Date(at)
  return dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() - (maxDays - 1)))
}

/** Round a ratio to four decimals, returning 0 for an empty denominator. */
function qualityRatio(numerator, denominator) {
  if (!(denominator > 0)) return 0
  return Math.round((numerator / denominator) * 10_000) / 10_000
}

/** Count finding severities from an array of findings or an explicit count map. */
function qualityFindingsDelta(findings) {
  const out = { blocker: 0, major: 0, minor: 0, nit: 0 }
  if (Array.isArray(findings)) {
    for (const finding of findings) {
      const severity = typeof finding === 'string' ? finding : finding?.severity
      const key = typeof severity === 'string' ? severity.trim().toLowerCase() : ''
      if (Object.hasOwn(out, key)) out[key] += 1
    }
  } else if (isPlainRecord(findings)) {
    for (const severity of QUALITY_SEVERITIES) {
      const value = findings[severity]
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) out[severity] = Math.trunc(value)
    }
  }
  return out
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

  const lockFile = stateFile === undefined ? undefined : `${stateFile}.lock`
  const initial = readDocument(stateFile, sleep)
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
  // SEC-02: repo-preflight approvals, keyed by a caller-chosen string
  // (repo root / command hash) and kept as opaque plain JSON entries.
  const approvedPreflights = loadMap(document?.approvedPreflights, maxRoots)
  // REV-03: local false-positive statistics, keyed rootId -> { key -> entry }.
  const falsePositives = loadMap(document?.falsePositives, maxRoots)
  const dailyStats = loadDays(document?.dailyStats, maxDays)
  // OBS-02: additive quality counters, day-keyed like dailyStats and merged
  // with the same "disk base plus this instance's pending delta" rule.
  const qualityStats = loadQualityDays(document?.qualityStats, maxDays)
  /** Drop quality buckets that fell out of the 30-day window (age, not just count). */
  const pruneQualityStats = () => {
    const cutoff = qualityWindowStartKey(now(), maxDays)
    for (const key of [...qualityStats.keys()]) {
      if (key < cutoff) qualityStats.delete(key)
    }
    for (const key of [...pendingQuality.keys()]) {
      if (key < cutoff) pendingQuality.delete(key)
    }
  }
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
  /** File signature (mtime/size/ctime/inode) of the last document this instance read or wrote. */
  const statSignatureOf = (stat) => `${stat.mtimeMs}:${stat.size}:${stat.ctimeMs ?? 0}:${stat.ino ?? 0}`
  const currentSignature = () => {
    if (stateFile === undefined) return undefined
    try {
      return statSignatureOf(statSync(stateFile))
    } catch {
      return undefined
    }
  }
  let lastSignature = currentSignature()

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
    approvedPreflights: new Set(),
    falsePositives: new Set(),
  }
  /** Keys this instance deleted since its last successful write. */
  const deletedMaps = {
    routes: new Set(),
    budgets: new Set(),
    conversations: new Set(),
    gates: new Set(),
    baseHeads: new Set(),
    activation: new Set(),
    approvedPreflights: new Set(),
    falsePositives: new Set(),
  }
  /** Usage this instance has counted locally but not yet written. */
  const pendingSpends = new Map()
  /** The same, per calendar day bucket. */
  const pendingDaily = new Map()
  /** Quality deltas counted locally but not yet written. */
  const pendingQuality = new Map()
  pruneQualityStats()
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

  const cloneMapEntries = (source) => {
    const out = new Map()
    for (const [key, value] of source) out.set(key, cloneValue(value))
    return out
  }

  /**
   * The last disk value this instance saw for `routes` / `budgets`.
   *
   * Field-level merges diff the live local map against this base, so a write
   * carries only the fields this instance actually changed rather than a
   * whole-root object that could erase another window's fields.
   */
  const baseRoutes = cloneMapEntries(routes)
  const baseBudgets = cloneMapEntries(budgets)
  const baseFalsePositives = cloneMapEntries(falsePositives)

  /** Serialize the whole document, in the array-of-pairs shape `Map` round-trips through JSON. */
  const serializeDocument = (revision = lastRevision) => ({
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
    approvedPreflights: [...approvedPreflights.entries()].map(([key, value]) => [key, cloneValue(value)]),
    falsePositives: [...falsePositives.entries()].map(([key, value]) => [key, cloneValue(value)]),
    dailyStats: Object.fromEntries([...dailyStats.entries()].map(([key, value]) => [key, cloneValue(value)])),
    qualityStats: Object.fromEntries([...qualityStats.entries()].map(([key, value]) => [key, cloneValue(value)])),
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
    /**
     * Fold one field-merged map: apply this instance's per-field intent (local
     * vs. the base it last saw) on top of the freshest disk copy, preserving
     * fields the local view never knew about. Whole-root deletes stay explicit
     * in `deletedMaps` so a document-cap eviction cannot masquerade as one.
     */
    const mergeFieldMap = (name, entries, target, base, max) => {
      const diskMap = loadMap(entries, max)
      const diskSnapshot = cloneMapEntries(diskMap)
      const result = new Map(diskMap)
      for (const key of deletedMaps[name]) result.delete(key)
      for (const [key, localValue] of target) {
        const merged = mergeFieldValue(diskMap.get(key), base.has(key) ? base.get(key) : undefined, localValue)
        if (merged === undefined) result.delete(key)
        else boundedSet(result, key, merged, max)
      }
      replaceMap(target, result)
      replaceMap(base, diskSnapshot)
    }
    mergeFieldMap('routes', disk.routes, routes, baseRoutes, maxRoots)
    mergeFieldMap('budgets', disk.budgets, budgets, baseBudgets, maxRoots)
    mergeFieldMap('falsePositives', disk.falsePositives, falsePositives, baseFalsePositives, maxRoots)
    mergeEntries('conversations', disk.conversations, conversations, maxRoots)
    mergeEntries('gates', disk.gates, gates, maxRoots)
    mergeEntries('baseHeads', disk.baseHeads, baseHeads, maxBaseHeads)
    const diskActivation = Array.isArray(disk.activation)
      ? disk.activation.filter(entry => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'boolean')
      : disk.activation
    mergeEntries('activation', diskActivation, activation, maxRoots)
    mergeEntries('approvedPreflights', disk.approvedPreflights, approvedPreflights, maxRoots)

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
    const mergeQuality = (entries, target, pending, max) => {
      const merged = loadQualityDays(entries, max)
      for (const [key, delta] of pending) {
        const base = merged.get(key) ?? emptyQuality()
        addQuality(base, delta)
        boundedSet(merged, key, base, max)
      }
      replaceMap(target, merged)
    }
    mergeQuality(disk.qualityStats, qualityStats, pendingQuality, maxDays)
    pruneQualityStats()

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
    pendingQuality.clear()
    lastCliInitDirty = false
    // The verified write landed exactly what the local maps now hold; the
    // field-merge baseline moves forward with it.
    replaceMap(baseRoutes, cloneMapEntries(routes))
    replaceMap(baseBudgets, cloneMapEntries(budgets))
    replaceMap(baseFalsePositives, cloneMapEntries(falsePositives))
  }

  /**
   * Lazily pull a newer disk document into the working maps.
   *
   * Getters call this before reading, so another window's write becomes visible
   * without a fragile `fs.watch`. The file's mtime/size/ctime/inode signature
   * gates the read: an unchanged file costs one stat, not a parse. Local
   * pending changes survive because mergeFromDisk applies this instance's
   * intent (dirty keys, field base, additive deltas) on top of the disk copy.
   */
  const refreshIfChanged = () => {
    if (stateFile === undefined) return false
    let stat
    try {
      stat = statSync(stateFile)
    } catch {
      return false
    }
    let before = statSignatureOf(stat)
    if (lastSignature !== undefined && before === lastSignature) return false
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) {
        try {
          stat = statSync(stateFile)
        } catch {
          return false
        }
        before = statSignatureOf(stat)
        if (lastSignature !== undefined && before === lastSignature) return false
      }
      const disk = readDocument(stateFile, sleep)
      if (disk.status === 'ok') {
        const after = currentSignature()
        if (after !== undefined && after !== before && attempt < 2) {
          // The writer replaced the file while we were reading; read again so
          // the signature and the bytes belong to the same revision.
          sleep(READ_RETRY_DELAYS_MS[attempt])
          continue
        }
        if (disk.data.writerId === writerId && disk.data.revision === lastRevision) {
          lastSignature = after ?? before
          return false
        }
        const diskRevision = revisionOf(disk.data)
        mergeFromDisk(disk.data)
        if (diskRevision > lastRevision) lastRevision = diskRevision
        lastReadError = undefined
        lastSignature = after ?? before
        return true
      }
      if (disk.status === 'missing') {
        // Vanished between stat and read (or a persistent zero-byte file):
        // leave local state alone; a later stat signature change triggers a read.
        lastSignature = before
        return false
      }
      if (disk.status === 'corrupt') {
        const after = currentSignature()
        if (after !== undefined && after !== before && attempt < 2) {
          sleep(READ_RETRY_DELAYS_MS[attempt])
          continue
        }
        // Do not back up or overwrite from a read-only getter; writeNow still
        // handles a corrupt document under the lock on the next flush.
        lastSignature = after ?? before
        return false
      }
      lastReadError = {
        ...typeof disk.code === 'string' ? { code: disk.code } : {},
        message: disk.message,
        at: now(),
      }
      lastSignature = before
      return false
    }
    return false
  }

  /** Public snapshot: refresh from disk first so callers see the latest state. */
  const snapshot = (revision) => {
    refreshIfChanged()
    return serializeDocument(revision === undefined ? lastRevision : revision)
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

  /** Read and parse the lock file, or undefined when unreadable/corrupt. */
  const readLockData = () => {
    if (lockFile === undefined) return undefined
    try {
      const parsed = JSON.parse(readFileSync(lockFile, 'utf8'))
      return isPlainRecord(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Decide whether an existing lock is stale.
   *
   * A valid PID is tested with `process.kill(pid, 0)`: ESRCH is a dead owner,
   * EPERM is a live owner (and on Windows also what a live process can
   * report), and a lock older than LOCK_STALE_MS is reaped using the file's
   * mtime fallback so a recycled PID or hung process cannot wedge the file. A
   * corrupt lock is given a short grace period to finish being written before
   * it is treated as stale.
   */
  const inspectLock = () => {
    if (lockFile === undefined) return { state: 'missing' }
    let stat
    let text
    try {
      stat = statSync(lockFile)
      text = readFileSync(lockFile, 'utf8')
    } catch (error) {
      return error?.code === 'ENOENT' ? { state: 'missing' } : { state: 'held' }
    }
    const mtime = typeof stat.mtimeMs === 'number' && Number.isFinite(stat.mtimeMs) ? stat.mtimeMs : Date.now()
    if (Date.now() - mtime > LOCK_STALE_MS) return { state: 'stale', reason: 'old', text }
    let data
    try {
      data = JSON.parse(text)
    } catch {
      return { state: 'corrupt', text }
    }
    if (!isPlainRecord(data) || typeof data.pid !== 'number' || !Number.isInteger(data.pid) || data.pid <= 0) {
      return { state: 'corrupt', text }
    }
    if (data.pid === process.pid) return { state: 'held', reason: 'own-process' }
    try {
      process.kill(data.pid, 0)
      return { state: 'held' }
    } catch (error) {
      if (error?.code === 'ESRCH') return { state: 'stale', reason: 'dead', text }
      if (error?.code === 'EPERM') return { state: 'held', reason: 'alive' }
      if (error?.code === 'EINVAL') return { state: 'stale', reason: 'invalid-pid', text }
      return { state: 'held' }
    }
  }

  /** Remove a stale lock only if its bytes are still the ones inspected. */
  const removeStaleLock = (inspected) => {
    if (lockFile === undefined) return false
    try {
      const current = readFileSync(lockFile, 'utf8')
      if (typeof inspected?.text === 'string' && current !== inspected.text) return false
      unlinkSync(lockFile)
      return true
    } catch (error) {
      return error?.code === 'ENOENT'
    }
  }

  /** Acquire the state lock, waiting at most through `delays`. */
  const acquireLock = (delays) => {
    if (lockFile === undefined) return { ok: true }
    const payload = `${JSON.stringify({ pid: process.pid, createdAt: Date.now(), writerId })}\n`
    let waited = 0
    let reaps = 0
    for (let attempt = 0; attempt < 64; attempt += 1) {
      let fd
      try {
        fd = openSync(lockFile, 'wx', 0o600)
      } catch (error) {
        if (error?.code !== 'EEXIST') return { ok: false, locked: RETRYABLE_REPLACE_CODES.has(error?.code) }
        const inspected = inspectLock()
        if (inspected.state === 'missing') continue
        const reapable = inspected.state === 'stale'
          || (inspected.state === 'corrupt' && waited >= LOCK_CORRUPT_GRACE_MS)
        if (reapable && reaps < LOCK_MAX_REAPS && removeStaleLock(inspected)) {
          reaps += 1
          continue
        }
        if (attempt < delays.length) {
          const delay = delays[attempt]
          sleep(delay)
          waited += delay
          continue
        }
        return { ok: false, locked: true }
      }
      try {
        writeFileSync(fd, payload, { encoding: 'utf8' })
      } catch {
        try { closeSync(fd) } catch {}
        try {
          const current = readLockData()
          if (current?.pid === process.pid && current?.writerId === writerId) unlinkSync(lockFile)
        } catch {}
        return { ok: false, locked: false }
      }
      try { closeSync(fd) } catch {}
      return { ok: true }
    }
    return { ok: false, locked: true }
  }

  /** Release the lock only when the bytes on disk still belong to this store. */
  const releaseLock = () => {
    if (lockFile === undefined) return
    try {
      const current = readLockData()
      if (current?.pid === process.pid && current?.writerId === writerId) unlinkSync(lockFile)
    } catch {
      // Already released or reaped: nothing of ours is left to remove.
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

  /**
   * Write the document atomically after merging any newer disk copy under the
   * cross-process lock. Failure is silent; pending intent is kept for retry.
   * @param options.flush - wait longer (explicit flush/dispose) instead of the
   *   bounded hot-path window.
   */
  const writeNow = (options = {}) => {
    if (stateFile === undefined || disposed) return false
    // The parent directory must exist before the lock file beside the document
    // can be created.
    try { mkdirSync(dirname(stateFile), { recursive: true }) } catch {}
    const delays = options.flush === true ? LOCK_FLUSH_RETRY_DELAYS_MS : LOCK_HOT_RETRY_DELAYS_MS
    const lock = acquireLock(delays)
    if (!lock.ok) {
      if (lock.locked) scheduleLockRetry()
      return false
    }
    try {
      // The whole read-merge-write (including corrupt backup) runs while this
      // instance owns the lock, so two processes cannot interleave revisions.
      const disk = readDocument(stateFile, sleep)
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
        // Always merge: the field/intent merge is idempotent against a document
        // this instance already wrote, and it is required whenever another
        // window moved the file (including a same-revision unlocked writer).
        mergeFromDisk(disk.data)
      }
      const revision = Math.max(lastRevision, diskRevision) + 1
      const temp = `${stateFile}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
      try {
        writeFileSync(temp, `${JSON.stringify(serializeDocument(revision))}\n`, { encoding: 'utf8', mode: 0o600 })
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
      // Verify what actually landed while still owning the lock: a partial
      // Windows copy fallback or an unlocked writer must not clear pending
      // intent when the file does not carry this exact revision.
      const verified = readDocument(stateFile, sleep)
      if (verified.status !== 'ok' || revisionOf(verified.data) !== revision || verified.data.writerId !== writerId) {
        scheduleLockRetry()
        return false
      }
      // This write supersedes any retry armed for the previous failure.
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer)
        retryTimer = undefined
      }
      lastRevision = revision
      retryCount = 0
      lastReadError = undefined
      clearPending()
      lastSignature = currentSignature()
      return true
    } finally {
      releaseLock()
    }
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
    // The caller explicitly asked to persist: give the lock a longer bounded
    // wait and a fresh async retry budget if it still loses.
    retryCount = 0
    return writeNow({ flush: true })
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

  /**
   * Apply one quality delta to today's bucket and to the pending merge delta.
   *
   * The local bucket is the merged view the caller can read immediately; the
   * pending delta is what a future read-merge-write adds on top of disk, so a
   * failed write retries the same numbers once and two processes never double
   * count each other.
   */
  const applyQualityDelta = (delta) => {
    pruneQualityStats()
    const key = dayKey(now())
    const bucket = qualityStats.get(key) ?? emptyQuality()
    addQuality(bucket, delta)
    boundedSet(qualityStats, key, bucket, maxDays)
    const pending = pendingQuality.get(key) ?? emptyQuality()
    addQuality(pending, delta)
    pendingQuality.set(key, pending)
    scheduleFlush()
    return cloneValue(bucket)
  }

  return {
    stateFile,
    getRoutes: rootId => {
      refreshIfChanged()
      return routes.get(rootId)
    },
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
    getBudget: rootId => {
      refreshIfChanged()
      return budgets.get(rootId)
    },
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
    getConversation: rootId => {
      refreshIfChanged()
      return conversations.get(rootId)
    },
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
    getGate: rootId => {
      refreshIfChanged()
      return typeof rootId === 'string' ? gates.get(rootId) : undefined
    },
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
    getBaseHead: key => {
      refreshIfChanged()
      return baseHeads.get(key)
    },
    setBaseHead(key, value) {
      if (typeof key !== 'string' || key.length === 0) return
      if (typeof value !== 'string' || value.length === 0) return
      boundedSet(baseHeads, key, value, maxBaseHeads)
      markDirty('baseHeads', key)
      scheduleFlush()
    },
    getSpend: rootId => {
      refreshIfChanged()
      return spends.get(rootId)
    },
    recordUsage,
    /**
     * OBS-02: record one settled review outcome for the 30-day quality trend.
     *
     * Contract:
     *   - verdict 'pass' / 'fail' / 'stale' (pass_with_notes and passed are
     *     accepted as pass; unknown verdicts are ignored);
     *   - round is the 1-based review round inside the acceptance cycle
     *     (missing/invalid rounds count as 1);
     *   - findings is an array of findings with a severity, or a
     *     `{ blocker, major, minor, nit }` count map.
     *
     * `reviews` counts every settled verdict including stale. Stale is
     * deliberately excluded from passes/fails, first-round outcomes, round
     * sums, task cycles and finding severities: a stale review was invalidated
     * by a concurrent edit and is not a quality signal. A first-round pass is
     * `verdict === 'pass' && round === 1`; `tasks` counts non-stale
     * `round === 1` reviews (one per acceptance cycle).
     *
     * @returns the updated day bucket (raw counters), or undefined when ignored.
     */
    recordReviewMetric(rootId, review = {}) {
      if (typeof rootId !== 'string' || rootId.length === 0) return undefined
      const rawVerdict = typeof review?.verdict === 'string' ? review.verdict.trim().toLowerCase() : ''
      const verdict = rawVerdict === 'pass' || rawVerdict === 'pass_with_notes' || rawVerdict === 'passed'
        ? 'pass'
        : rawVerdict === 'stale'
          ? 'stale'
          : rawVerdict === 'fail' || rawVerdict === 'failed'
            ? 'fail'
            : undefined
      if (verdict === undefined) return undefined
      const rawRound = review?.round
      const round = typeof rawRound === 'number' && Number.isFinite(rawRound) && rawRound >= 1
        ? Math.trunc(rawRound)
        : 1
      const delta = emptyQuality()
      delta.reviews = 1
      if (verdict === 'pass') delta.passes = 1
      else if (verdict === 'fail') delta.fails = 1
      else delta.stale = 1
      if (verdict !== 'stale') {
        delta.roundSum = round
        delta.roundCount = 1
        if (round === 1) {
          delta.firstRoundReviews = 1
          delta.tasks = 1
          if (verdict === 'pass') delta.firstRoundPass = 1
        }
        delta.findings = qualityFindingsDelta(review?.findings)
      }
      return applyQualityDelta(delta)
    },
    /**
     * OBS-02: record one gate outcome. `kind` is 'stalled' (the gate stopped on
     * a dirty/stalled task) or 'accepted' (the user explicitly accepted it).
     * Anything else is ignored.
     * @returns the updated day bucket (raw counters), or undefined when ignored.
     */
    recordGateMetric(rootId, kind) {
      if (typeof rootId !== 'string' || rootId.length === 0) return undefined
      if (kind !== 'stalled' && kind !== 'accepted') return undefined
      const delta = emptyQuality()
      delta[kind] = 1
      return applyQualityDelta(delta)
    },
    /** Per-session activation override (`true`/`false`), or undefined when none (ARCH-03). */
    getActivation: rootId => {
      refreshIfChanged()
      return typeof rootId === 'string' ? activation.get(rootId) : undefined
    },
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
    /** SEC-02: repo-preflight approval entry for a repoRoot/hash key, if any. */
    getPreflightApproval: key => {
      refreshIfChanged()
      return typeof key === 'string' && key.length > 0 ? approvedPreflights.get(key) : undefined
    },
    setPreflightApproval(key, entry) {
      if (typeof key !== 'string' || key.length === 0) return
      if (entry === undefined || entry === null) {
        approvedPreflights.delete(key)
        markDeleted('approvedPreflights', key)
      } else {
        // Preserve whatever plain JSON shape the caller stores (`hash`,
        // `command`, `approvedAt`, plus unknown future fields) without sharing
        // a mutable reference with the caller or accepting cycles.
        const stored = jsonClone(entry)
        if (stored === undefined) return
        boundedSet(approvedPreflights, key, stored, maxRoots)
        markDirty('approvedPreflights', key)
      }
      scheduleFlush()
    },
    /** REV-03: entries of one task root's persisted false-positive statistics. */
    getFalsePositives(rootId) {
      refreshIfChanged()
      if (typeof rootId !== 'string' || rootId.length === 0) return []
      const value = falsePositives.get(rootId)
      if (Array.isArray(value)) return cloneValue(value)
      if (isPlainRecord(value)) return Object.values(value).map(entry => cloneValue(entry))
      return []
    },
    setFalsePositives(rootId, entries) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      const list = Array.isArray(entries)
        ? entries
        : (isPlainRecord(entries) ? Object.values(entries) : [])
      const record = {}
      for (const entry of list) {
        if (!isPlainRecord(entry) || typeof entry.key !== 'string' || entry.key.length === 0) continue
        const stored = jsonClone(entry)
        if (stored !== undefined) record[entry.key] = stored
      }
      if (Object.keys(record).length === 0) {
        falsePositives.delete(rootId)
        markDeleted('falsePositives', rootId)
      } else {
        boundedSet(falsePositives, rootId, record, maxRoots)
        markDirty('falsePositives', rootId)
      }
      scheduleFlush()
    },
    getStats(at = now()) {
      refreshIfChanged()
      pruneQualityStats()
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
      // OBS-02: the 30-day window (bounded by the same maxDays retention cap as
      // dailyStats) is emitted oldest-first, one entry per calendar day. Empty
      // days are included so the trend array always has a fixed shape.
      const windowUsage = emptyUsage()
      const qualityTotals = emptyQuality()
      const trend = []
      for (let offset = maxDays - 1; offset >= 0; offset -= 1) {
        const key = dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() - offset))
        const usage = dailyStats.get(key) ?? emptyUsage()
        addUsage(windowUsage, { ...usage, calls: usage.calls })
        const bucket = qualityStats.get(key) ?? emptyQuality()
        addQuality(qualityTotals, bucket)
        const tokens = usage.input + usage.output + usage.thinking
        trend.push({
          date: key,
          calls: usage.calls,
          tokens,
          input: usage.input,
          output: usage.output,
          cached: usage.cached,
          thinking: usage.thinking,
          cacheHitPct: cacheHitPct(usage),
          reviews: bucket.reviews,
          passes: bucket.passes,
          fails: bucket.fails,
          stale: bucket.stale,
          firstRoundPass: bucket.firstRoundPass,
          firstRoundReviews: bucket.firstRoundReviews,
          firstRoundPassRate: qualityRatio(bucket.firstRoundPass, bucket.firstRoundReviews),
          roundSum: bucket.roundSum,
          roundCount: bucket.roundCount,
          avgRounds: qualityRatio(bucket.roundSum, bucket.roundCount),
          tasks: bucket.tasks,
          stalled: bucket.stalled,
          accepted: bucket.accepted,
          severity: { ...bucket.findings },
          tokensPerTask: qualityRatio(tokens, bucket.tasks),
        })
      }
      const tokens = windowUsage.input + windowUsage.output + windowUsage.thinking
      const quality = {
        from: trend[0]?.date,
        to: trend[trend.length - 1]?.date,
        days: trend.length,
        reviews: qualityTotals.reviews,
        passes: qualityTotals.passes,
        fails: qualityTotals.fails,
        stale: qualityTotals.stale,
        passRate: qualityRatio(qualityTotals.passes, qualityTotals.passes + qualityTotals.fails),
        firstRoundPass: qualityTotals.firstRoundPass,
        firstRoundReviews: qualityTotals.firstRoundReviews,
        firstRoundPassRate: qualityRatio(qualityTotals.firstRoundPass, qualityTotals.firstRoundReviews),
        roundSum: qualityTotals.roundSum,
        roundCount: qualityTotals.roundCount,
        avgReviewRounds: qualityRatio(qualityTotals.roundSum, qualityTotals.roundCount),
        tasks: qualityTotals.tasks,
        stalledCount: qualityTotals.stalled,
        acceptedCount: qualityTotals.accepted,
        stalled: qualityTotals.stalled,
        accepted: qualityTotals.accepted,
        severityDistribution: { ...qualityTotals.findings },
        severity: { ...qualityTotals.findings },
        calls: windowUsage.calls,
        tokens,
        input: windowUsage.input,
        output: windowUsage.output,
        cached: windowUsage.cached,
        thinking: windowUsage.thinking,
        cacheHitPct: cacheHitPct(windowUsage),
        // Cost is the dailyStats input+output+thinking token total (cached is a
        // sibling of input, not extra spend) divided by the number of non-stale
        // first-round review cycles (tasks).
        avgCostPerTask: qualityRatio(tokens, qualityTotals.tasks),
      }
      return { today: withRate(totals.today), week: withRate(totals.week), quality, trend }
    },
    getLastCliInit: () => {
      refreshIfChanged()
      return lastCliInit
    },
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
    conversations: () => {
      refreshIfChanged()
      return [...conversations.entries()].map(([key, value]) => [key, cloneValue(value)])
    },
    baseHeads: () => {
      refreshIfChanged()
      return [...baseHeads.entries()]
    },
    spends: () => {
      refreshIfChanged()
      return [...spends.entries()].map(([key, value]) => [key, cloneValue(value)])
    },
    info: () => {
      refreshIfChanged()
      return {
        path: stateFile,
        persisted: stateFile !== undefined,
        revision: lastRevision,
        writerId,
        roots: spends.size,
        gates: gates.size,
        baseHeads: baseHeads.size,
        activation: activation.size,
        approvedPreflights: approvedPreflights.size,
        days: dailyStats.size,
        qualityDays: qualityStats.size,
        ...lastReadError === undefined ? {} : { readError: lastReadError },
      }
    },
    /** Pull any newer disk document into the working maps; true when merged. */
    refresh: () => refreshIfChanged(),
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
