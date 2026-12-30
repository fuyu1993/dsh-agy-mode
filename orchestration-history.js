/*
 * Antigravity planner mode — durable orchestration history.
 *
 * The panel's calls/reviews trail lives in the in-memory orchestration record,
 * which is rebuilt from scratch on every DSH restart. The session event log
 * outlives the process, but it never carries the exact model/effort/ms/tokens
 * or the adaptive/preflight metadata a finished review had. This module keeps
 * that compact metadata in its own directory beside the main state document:
 * one small JSON file per task root, written atomically and coalesced off the
 * hot path, so the frequently merged state-store.json is never touched.
 *
 * Limits are deliberately hard: at most 40 calls and 24 reviews per task
 * (mirroring orchestration-store.js), 30 days of retention, and 200 task files.
 * A corrupt or truncated file is ignored rather than allowed to break startup.
 *
 * @module dsh-agy-mode/orchestration-history
 */

import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import {
  copyFile,
  mkdir,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'

/** Document version of one per-task history file. */
export const HISTORY_VERSION = 1
/** How many agy calls one task's history keeps (same cap as the live record). */
export const MAX_HISTORY_CALLS = 40
/** How many reviews one task's history keeps (same cap as the live record). */
export const MAX_HISTORY_REVIEWS = 24
/** How many task roots may keep history files. */
export const MAX_HISTORY_ROOTS = 200
/** How many days of call/review metadata survive on disk. */
export const HISTORY_RETENTION_DAYS = 30
/** Coalesce writes this many milliseconds into one flush. */
export const HISTORY_FLUSH_MS = 250

const DAY_MS = 86_400_000
const SEVERITIES = ['blocker', 'major', 'minor', 'nit']
const RETRYABLE_REPLACE = new Set(['EPERM', 'EACCES', 'EBUSY', 'EEXIST'])

/** Whether a value is a non-array object (a JSON record). */
function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** A finite number, or undefined. */
function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** A non-empty string clipped to `limit` characters, or undefined. */
function stringField(value, limit) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined
  return trimmed.length > limit ? trimmed.slice(0, limit) : trimmed
}

/** One flat line of text, clipped. */
function oneLine(value, limit) {
  if (typeof value !== 'string') return ''
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/** JSON-clone a value only when it stays under a compact byte budget. */
function boundedClone(value, maxChars) {
  if (value === undefined) return undefined
  try {
    const text = JSON.stringify(value)
    if (text === undefined || text.length > maxChars) return undefined
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Copy finite token counters, keeping the known usage keys and a few extras. */
function sanitizeTokens(raw) {
  if (!isPlainRecord(raw)) return undefined
  const out = {}
  for (const key of ['calls', 'input', 'output', 'cached', 'thinking']) {
    const value = finite(raw[key])
    if (value !== undefined) out[key] = value
  }
  for (const [key, value] of Object.entries(raw)) {
    if (Object.keys(out).length >= 16) break
    if (Object.hasOwn(out, key)) continue
    if (typeof key === 'string' && key.length > 0 && key.length <= 32) {
      const number = finite(value)
      if (number !== undefined) out[key] = number
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** One finding, keeping the fields the panel and report exports use. */
function sanitizeFinding(raw, withReason) {
  if (!isPlainRecord(raw)) return undefined
  const problem = oneLine(raw.problem, 400)
  if (problem.length === 0) return undefined
  const severity = SEVERITIES.includes(raw.severity) ? raw.severity : 'major'
  const findingId = stringField(raw.findingId, 64)
  const originalSeverity = SEVERITIES.includes(raw.originalSeverity) ? raw.originalSeverity : undefined
  const disputeStatus = ['upheld', 'withdrawn'].includes(raw.disputeStatus) ? raw.disputeStatus : undefined
  const fix = oneLine(raw.fix, 300)
  const file = typeof raw.file === 'string' && raw.file.length > 0 ? raw.file.slice(0, 400) : undefined
  const line = finite(raw.line)
  const reason = withReason ? oneLine(raw.reason, 400) : ''
  return {
    severity,
    problem,
    ...file === undefined ? {} : { file },
    ...line === undefined ? {} : { line },
    ...fix.length === 0 ? {} : { fix },
    ...findingId === undefined ? {} : { findingId },
    ...originalSeverity === undefined ? {} : { originalSeverity },
    ...disputeStatus === undefined ? {} : { disputeStatus },
    ...reason.length === 0 ? {} : { reason },
  }
}

/** Bounded findings list. */
function sanitizeFindings(raw, limit, withReason = false) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    const finding = sanitizeFinding(item, withReason)
    if (finding !== undefined) out.push(finding)
    if (out.length >= limit) break
  }
  return out
}

/** Acceptance checklist rows, bounded. */
function sanitizeAcceptance(raw) {
  if (!Array.isArray(raw)) return undefined
  const out = []
  for (const item of raw) {
    if (!isPlainRecord(item)) continue
    const id = stringField(item.id, 80)
    if (id === undefined) continue
    const status = ['met', 'unmet', 'uncovered'].includes(item.status) ? item.status : 'uncovered'
    const criterion = oneLine(item.criterion, 400)
    out.push({
      id,
      ...criterion.length === 0 ? {} : { criterion },
      status,
    })
    if (out.length >= 40) break
  }
  return out
}

/** Dispute rows, bounded. */
function sanitizeDisputes(raw) {
  if (!Array.isArray(raw)) return undefined
  const out = []
  for (const item of raw) {
    if (!isPlainRecord(item)) continue
    const findingId = stringField(item.findingId, 64)
    const ruling = item.ruling === 'withdraw' ? 'withdraw' : item.ruling === 'uphold' ? 'uphold' : undefined
    if (findingId === undefined || ruling === undefined) continue
    const reason = oneLine(item.reason, 400)
    out.push({
      findingId,
      ruling,
      ...reason.length === 0 ? {} : { reason },
    })
    if (out.length >= 40) break
  }
  return out
}

/** Adaptive-routing metadata, preserving the exact tier/lines values. */
function sanitizeAdaptive(raw) {
  if (!isPlainRecord(raw)) return undefined
  const reason = oneLine(raw.reason, 80)
  const tier = stringField(raw.tier, 40)
  const lines = finite(raw.lines)
  const out = {
    ...reason.length === 0 ? {} : { reason },
    ...tier === undefined ? {} : { tier },
    ...lines === undefined ? {} : { lines },
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Preflight metadata, keeping the command/ms/summary and bounded evidence. */
function sanitizePreflight(raw) {
  if (!isPlainRecord(raw)) return undefined
  const command = oneLine(raw.command, 300)
  const ms = finite(raw.ms)
  const summary = oneLine(raw.summary, 400)
  const evidence = boundedClone(raw.evidence, 4000)
  const out = {
    ...command.length === 0 ? {} : { command },
    ...ms === undefined ? {} : { ms },
    ...summary.length === 0 ? {} : { summary },
    ...evidence === undefined ? {} : { evidence },
    ...raw.clipped === true ? { clipped: true } : {},
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Large-diff auto-switch metadata, bounded like the store's copy. */
function sanitizeAutoSwitch(raw) {
  if (!isPlainRecord(raw)) return undefined
  const from = stringField(raw.from, 32)
  const to = stringField(raw.to, 32)
  const reason = oneLine(raw.reason, 120)
  const diffBytes = finite(raw.diffBytes)
  const diffBudget = finite(raw.diffBudget)
  const out = {
    ...from === undefined ? {} : { from },
    ...to === undefined ? {} : { to },
    ...reason.length === 0 ? {} : { reason },
    ...diffBytes === undefined ? {} : { diffBytes },
    ...diffBudget === undefined ? {} : { diffBudget },
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** One compact call entry. Unknown and oversized fields are dropped. */
function sanitizeCall(raw) {
  if (!isPlainRecord(raw)) return undefined
  const id = stringField(raw.id, 64)
  if (id === undefined) return undefined
  const out = { id }
  const tier = stringField(raw.tier, 32)
  const mode = stringField(raw.mode, 32)
  const model = stringField(raw.model, 160)
  const effort = stringField(raw.effort, 40)
  const state = stringField(raw.state, 16)
  if (tier !== undefined) out.tier = tier
  if (mode !== undefined) out.mode = mode
  if (model !== undefined) out.model = model
  if (effort !== undefined) out.effort = effort
  if (state !== undefined) out.state = state
  for (const key of ['startedAt', 'endedAt', 'ms', 'conversationTurns']) {
    const value = finite(raw[key])
    if (value !== undefined) out[key] = value
  }
  const tokens = sanitizeTokens(raw.tokens)
  if (tokens !== undefined) out.tokens = tokens
  if (typeof raw.cost === 'string' && raw.cost.trim().length > 0) out.cost = oneLine(raw.cost, 400)
  else if (finite(raw.cost) !== undefined) out.cost = raw.cost
  const route = stringField(raw.route, 80)
  if (route !== undefined) out.route = route
  if (raw.downgraded === true) out.downgraded = true
  const error = oneLine(raw.error, 600)
  if (error.length > 0) out.error = error
  if (raw.verdict === 'pass' || raw.verdict === 'fail' || raw.verdict === 'stale') out.verdict = raw.verdict
  if (raw.partial === true) out.partial = true
  return out
}

/** One compact review entry, preserving the exact runtime metadata. */
function sanitizeReview(raw) {
  if (!isPlainRecord(raw)) return undefined
  const verdict = raw.verdict === 'pass' ? 'pass' : raw.verdict === 'stale' ? 'stale' : raw.verdict === 'fail' ? 'fail' : undefined
  if (verdict === undefined) return undefined
  const out = { verdict }
  if (raw.stale === true || verdict === 'stale') out.stale = true
  const at = finite(raw.at)
  if (at !== undefined) out.at = at
  if (raw.notes === true) out.notes = true
  const summary = oneLine(raw.summary, 800)
  if (summary.length > 0) out.summary = summary
  out.findings = sanitizeFindings(raw.findings, 12)
  const profile = oneLine(raw.profile, 40)
  if (profile.length > 0) out.profile = profile
  const acceptance = sanitizeAcceptance(raw.acceptance)
  if (acceptance !== undefined) out.acceptance = acceptance
  const withdrawn = sanitizeFindings(raw.withdrawnFindings, 12, true)
  if (withdrawn.length > 0) out.withdrawnFindings = withdrawn
  const disputes = sanitizeDisputes(raw.disputes)
  if (disputes !== undefined && disputes.length > 0) out.disputes = disputes
  if (Array.isArray(raw.disputedFindingIds)) {
    const ids = [...new Set(raw.disputedFindingIds
      .filter(id => typeof id === 'string' && id.length > 0)
      .map(id => oneLine(id, 64)))].slice(0, 40)
    if (ids.length > 0) out.disputedFindingIds = ids
  }
  if (raw.partial === true) out.partial = true
  if (Array.isArray(raw.omittedFiles)) {
    const files = raw.omittedFiles
      .filter(file => typeof file === 'string' && file.length > 0)
      .slice(0, 20)
      .map(file => oneLine(file, 240))
    if (files.length > 0) out.omittedFiles = files
  }
  const round = finite(raw.round)
  const cycle = finite(raw.cycle)
  if (round !== undefined) out.round = round
  if (cycle !== undefined) out.cycle = cycle
  const scope = stringField(raw.scope, 600)
  if (scope !== undefined) out.scope = scope
  const model = stringField(raw.model, 160)
  if (model !== undefined) out.model = model
  const effort = stringField(raw.effort, 40)
  if (effort !== undefined) out.effort = effort
  const ms = finite(raw.ms)
  if (ms !== undefined) out.ms = ms
  const tokens = sanitizeTokens(raw.tokens)
  if (tokens !== undefined) out.tokens = tokens
  if (typeof raw.cost === 'string' && raw.cost.trim().length > 0) out.cost = oneLine(raw.cost, 400)
  else if (finite(raw.cost) !== undefined) out.cost = raw.cost
  const redactedCount = finite(raw.redactedCount)
  if (redactedCount !== undefined && redactedCount > 0) out.redactedCount = redactedCount
  const autoSwitch = sanitizeAutoSwitch(raw.autoSwitch)
  if (autoSwitch !== undefined) out.autoSwitch = autoSwitch
  const adaptive = sanitizeAdaptive(raw.adaptive)
  if (adaptive !== undefined) out.adaptive = adaptive
  const preflight = sanitizePreflight(raw.preflight)
  if (preflight !== undefined) out.preflight = preflight
  return out
}

/** Bounded calls list, newest kept. */
function sanitizeCalls(raw, max) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    const call = sanitizeCall(item)
    if (call !== undefined) out.push(call)
  }
  return out.length > max ? out.slice(-max) : out
}

/** Bounded reviews list, newest kept. */
function sanitizeReviews(raw, max) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    const review = sanitizeReview(item)
    if (review !== undefined) out.push(review)
  }
  return out.length > max ? out.slice(-max) : out
}

/** Stable identity of one call for history/live-record de-duplication. */
export function callIdentity(call) {
  return typeof call?.id === 'string' && call.id.length > 0 ? call.id : undefined
}

/**
 * Stable identity of one review for history/live-record de-duplication.
 *
 * Reviews have no id; the fields that make one settled review distinct are its
 * timestamp, verdict, round/cycle, scope/model and the first finding. Two
 * distinct reviews sharing all of those are indistinguishable to the panel
 * anyway, so collapsing them is the right answer.
 */
export function reviewIdentity(review) {
  if (!isPlainRecord(review)) return undefined
  const findings = Array.isArray(review.findings) ? review.findings : []
  const first = isPlainRecord(findings[0]) ? findings[0] : undefined
  return [
    typeof review.at === 'number' ? review.at : '',
    review.verdict ?? '',
    review.round ?? '',
    review.cycle ?? '',
    review.scope ?? '',
    review.model ?? '',
    typeof review.summary === 'string' ? review.summary.slice(0, 120) : '',
    findings.length,
    typeof first?.problem === 'string' ? first.problem.slice(0, 60) : '',
  ].join('\u0000')
}

/**
 * Merge persisted history with the live list.
 *
 * The live list is newer by definition for entries it shares with history, so
 * its copy of an identity wins. Entries only history knows survive, and the
 * result keeps the newest `max` entries. The inputs are never mutated.
 */
export function mergeHistoryLists(historyList, currentList, identity, max) {
  const history = Array.isArray(historyList) ? historyList : []
  const current = Array.isArray(currentList) ? currentList : []
  const currentById = new Map()
  for (const item of current) {
    const id = identity(item)
    if (id !== undefined) currentById.set(id, item)
  }
  const out = []
  const seen = new Set()
  for (const item of history) {
    const id = identity(item)
    if (id !== undefined) {
      if (seen.has(id)) continue
      seen.add(id)
    }
    out.push(id !== undefined && currentById.has(id) ? currentById.get(id) : item)
  }
  for (const item of current) {
    const id = identity(item)
    if (id !== undefined) {
      if (seen.has(id)) continue
      seen.add(id)
    }
    out.push(item)
  }
  const limit = finite(max) !== undefined ? Math.max(1, Math.trunc(max)) : out.length
  return out.length > limit ? out.slice(-limit) : out
}

/** Merge one history entry into a record's calls/reviews. */
export function mergeHistoryIntoRecord(record, history, options = {}) {
  const maxCalls = finite(options.maxCalls) !== undefined ? Math.max(1, Math.trunc(options.maxCalls)) : MAX_HISTORY_CALLS
  const maxReviews = finite(options.maxReviews) !== undefined ? Math.max(1, Math.trunc(options.maxReviews)) : MAX_HISTORY_REVIEWS
  return {
    calls: mergeHistoryLists(history?.calls, record?.calls, callIdentity, maxCalls),
    reviews: mergeHistoryLists(history?.reviews, record?.reviews, reviewIdentity, maxReviews),
  }
}

/**
 * Where one task's history directory lives.
 *
 * It is deliberately derived from the main state file but is a sibling
 * directory, never part of the merged state document. `null`/missing state
 * file means history is disabled (the in-memory behaviour tests expect).
 */
export function resolveHistoryDir(options = {}) {
  if (typeof options.dir === 'string' && options.dir.trim().length > 0) return options.dir.trim()
  const stateFile = options.stateFile
  if (typeof stateFile === 'string' && stateFile.trim().length > 0) return `${stateFile.trim()}.history`
  return undefined
}

/** Hash a task root to a filesystem-safe file name. */
function historyFileName(rootId) {
  const digest = createHash('sha256').update(rootId).digest('hex').slice(0, 32)
  return `${digest}.json`
}

/** Clone a task entry before handing it out. */
function cloneTask(task) {
  return {
    rootId: task.rootId,
    updatedAt: task.updatedAt,
    calls: boundedClone(task.calls, Number.MAX_SAFE_INTEGER) ?? [],
    reviews: boundedClone(task.reviews, Number.MAX_SAFE_INTEGER) ?? [],
  }
}

/**
 * Create the durable orchestration history store.
 *
 * @param options.stateFile - the main state file; history lives in
 *   `${stateFile}.history`. Missing/null disables persistence.
 * @param options.dir - explicit history directory (tests/diagnostics).
 * @param options.now - clock override for retention tests.
 * @param options.flushMs - write coalescing window (0 flushes asynchronously
 *   on the next microtask).
 * @param options.maxCalls / options.maxReviews / options.maxRoots /
 *   options.retentionDays - override the hard caps.
 */
export function createOrchestrationHistory(options = {}) {
  const dir = resolveHistoryDir(options)
  const enabled = dir !== undefined
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const maxCalls = finite(options.maxCalls) !== undefined ? Math.max(1, Math.trunc(options.maxCalls)) : MAX_HISTORY_CALLS
  const maxReviews = finite(options.maxReviews) !== undefined ? Math.max(1, Math.trunc(options.maxReviews)) : MAX_HISTORY_REVIEWS
  const maxRoots = finite(options.maxRoots) !== undefined ? Math.max(1, Math.trunc(options.maxRoots)) : MAX_HISTORY_ROOTS
  const retentionDays = finite(options.retentionDays) !== undefined ? Math.max(0, options.retentionDays) : HISTORY_RETENTION_DAYS
  const flushMs = finite(options.flushMs) !== undefined ? Math.max(0, Math.trunc(options.flushMs)) : HISTORY_FLUSH_MS

  const tasks = new Map()
  const loaded = new Set()
  const dirty = new Set()
  const removed = new Set()
  let generation = 0
  let timer
  let disposed = false
  let chain = Promise.resolve(true)

  const fileFor = (rootId) => (enabled && typeof rootId === 'string' && rootId.length > 0
    ? join(dir, historyFileName(rootId))
    : undefined)

  /**
   * Enforce the on-disk retention/count caps at startup.
   *
   * Files are keyed by task hash, so the map cap alone only bounds the tasks
   * this process touched. Scanning once at construction removes files whose
   * mtime fell outside the retention window and keeps only the newest
   * `maxRoots` files. mtime is compared against the real clock (the injected
   * `now` is for entry timestamps in tests), so a fake clock cannot delete
   * files a test just wrote.
   */
  const pruneDirectorySync = () => {
    let names
    try {
      names = readdirSync(dir)
    } catch {
      return
    }
    const cutoff = Date.now() - retentionDays * DAY_MS
    const entries = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const file = join(dir, name)
      try {
        entries.push({ file, mtimeMs: statSync(file).mtimeMs })
      } catch {
        // A file that vanished between readdir and stat is simply skipped.
      }
    }
    entries.sort((left, right) => right.mtimeMs - left.mtimeMs)
    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index]
      if (index >= maxRoots || entry.mtimeMs < cutoff) {
        try { unlinkSync(entry.file) } catch {}
      }
    }
  }

  /** Drop entries older than the retention window. */
  const filterRetention = (task) => {
    const cutoff = now() - retentionDays * DAY_MS
    const keepCall = (call) => {
      const at = finite(call?.endedAt) ?? finite(call?.startedAt)
      return at === undefined || at >= cutoff
    }
    const keepReview = (review) => {
      const at = finite(review?.at)
      return at === undefined || at >= cutoff
    }
    const calls = task.calls.filter(keepCall)
    const reviews = task.reviews.filter(keepReview)
    if (calls.length === 0 && reviews.length === 0) return undefined
    return { ...task, calls, reviews }
  }

  const normalizeTask = (raw, rootId) => {
    if (!isPlainRecord(raw)) return undefined
    if (typeof raw.rootId === 'string' && raw.rootId.length > 0 && raw.rootId !== rootId) return undefined
    const calls = sanitizeCalls(raw.calls, maxCalls)
    const reviews = sanitizeReviews(raw.reviews, maxReviews)
    let updatedAt = finite(raw.updatedAt)
    if (updatedAt === undefined) {
      updatedAt = 0
      for (const call of calls) {
        const at = finite(call.endedAt) ?? finite(call.startedAt)
        if (at !== undefined && at > updatedAt) updatedAt = at
      }
      for (const review of reviews) {
        if (typeof review.at === 'number' && review.at > updatedAt) updatedAt = review.at
      }
    }
    const task = { rootId, updatedAt, calls, reviews, generation: 0 }
    return filterRetention(task)
  }

  const evictOldest = (exceptRootId) => {
    let oldestKey
    let oldestAt = Infinity
    for (const [key, task] of tasks) {
      if (key === exceptRootId) continue
      const at = finite(task.updatedAt) ?? 0
      if (at < oldestAt) {
        oldestAt = at
        oldestKey = key
      }
    }
    if (oldestKey === undefined) return
    tasks.delete(oldestKey)
    dirty.delete(oldestKey)
    removed.add(oldestKey)
  }

  const ensureLoaded = (rootId) => {
    if (!enabled) return undefined
    if (tasks.has(rootId)) return tasks.get(rootId)
    if (loaded.has(rootId) || removed.has(rootId)) return undefined
    loaded.add(rootId)
    let raw
    try {
      raw = readFileSync(fileFor(rootId), 'utf8')
    } catch {
      return undefined
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return undefined
    }
    const task = normalizeTask(parsed, rootId)
    if (task === undefined) return undefined
    if (tasks.size >= maxRoots) evictOldest(rootId)
    tasks.set(rootId, task)
    return task
  }

  const schedule = () => {
    if (!enabled || disposed || timer !== undefined) return
    if (flushMs === 0) {
      timer = setTimeout(() => {
        timer = undefined
        void flush()
      }, 0)
      timer.unref?.()
      return
    }
    timer = setTimeout(() => {
      timer = undefined
      void flush()
    }, flushMs)
    timer.unref?.()
  }

  const payloadOf = (task) => `${JSON.stringify({
    version: HISTORY_VERSION,
    rootId: task.rootId,
    updatedAt: task.updatedAt,
    calls: task.calls,
    reviews: task.reviews,
  })}\n`

  const tempFor = (target) => `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`

  const superseded = (task, ignoreDisposed = false) => {
    if (!ignoreDisposed && disposed) return true
    const current = tasks.get(task.rootId)
    return current === undefined || current.generation !== task.generation
  }

  const writeTaskFile = async (task) => {
    const target = fileFor(task.rootId)
    const temp = tempFor(target)
    try {
      await writeFile(temp, payloadOf(task), { encoding: 'utf8', mode: 0o600 })
    } catch (error) {
      try { await unlink(temp) } catch {}
      throw error
    }
    if (superseded(task)) {
      try { await unlink(temp) } catch {}
      return false
    }
    try {
      await rename(temp, target)
    } catch (error) {
      if (!RETRYABLE_REPLACE.has(error?.code)) {
        try { await unlink(temp) } catch {}
        throw error
      }
      try {
        await copyFile(temp, target)
        await unlink(temp)
      } catch {
        try { await unlink(temp) } catch {}
        throw error
      }
    }
    return true
  }

  const writeTaskFileSync = (task) => {
    const target = fileFor(task.rootId)
    const temp = tempFor(target)
    try {
      writeFileSync(temp, payloadOf(task), { encoding: 'utf8', mode: 0o600 })
    } catch (error) {
      try { unlinkSync(temp) } catch {}
      throw error
    }
    if (superseded(task, true)) {
      try { unlinkSync(temp) } catch {}
      return false
    }
    try {
      renameSync(temp, target)
    } catch (error) {
      if (!RETRYABLE_REPLACE.has(error?.code)) {
        try { unlinkSync(temp) } catch {}
        throw error
      }
      try {
        copyFileSync(temp, target)
        unlinkSync(temp)
      } catch {
        try { unlinkSync(temp) } catch {}
        throw error
      }
    }
    return true
  }

  const flushOnce = async () => {
    if (!enabled || disposed) return false
    const dirtyList = [...dirty]
    const removedList = [...removed]
    if (dirtyList.length === 0 && removedList.length === 0) return true
    let ok = true
    try {
      await mkdir(dir, { recursive: true })
    } catch {
      return false
    }
    await Promise.all([
      ...dirtyList.map(async (rootId) => {
        const task = tasks.get(rootId)
        if (task === undefined) {
          dirty.delete(rootId)
          return
        }
        try {
          const written = await writeTaskFile(task)
          // A newer save during the write keeps the key dirty for the next
          // flush; only the generation we wrote may clear the marker.
          if (written && tasks.get(rootId)?.generation === task.generation) dirty.delete(rootId)
        } catch {
          ok = false
        }
      }),
      ...removedList.map(async (rootId) => {
        try {
          await unlink(fileFor(rootId))
          removed.delete(rootId)
        } catch (error) {
          if (error?.code === 'ENOENT') removed.delete(rootId)
          else ok = false
        }
      }),
    ])
    return ok
  }

  /** Flush pending writes asynchronously. */
  const flush = () => {
    if (!enabled) return Promise.resolve(false)
    if (disposed) return Promise.resolve(false)
    chain = chain.then(flushOnce, flushOnce)
    return chain
  }

  const flushSyncInternal = (allTasks = false) => {
    if (!enabled) return false
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    const dirtyList = allTasks ? [...new Set([...dirty, ...tasks.keys()])] : [...dirty]
    const removedList = [...removed]
    if (dirtyList.length === 0 && removedList.length === 0) return true
    let ok = true
    try {
      mkdirSync(dir, { recursive: true })
    } catch {
      return false
    }
    for (const rootId of dirtyList) {
      const task = tasks.get(rootId)
      if (task === undefined) {
        dirty.delete(rootId)
        continue
      }
      try {
        const written = writeTaskFileSync(task)
        if (written && tasks.get(rootId)?.generation === task.generation) dirty.delete(rootId)
      } catch {
        ok = false
      }
    }
    for (const rootId of removedList) {
      try {
        unlinkSync(fileFor(rootId))
        removed.delete(rootId)
      } catch (error) {
        if (error?.code === 'ENOENT') removed.delete(rootId)
        else ok = false
      }
    }
    return ok
  }

  if (!enabled) {
    return {
      enabled: false,
      dir: undefined,
      get: () => undefined,
      save: () => undefined,
      clear: () => {},
      flush: () => Promise.resolve(false),
      flushSync: () => false,
      dispose: () => {},
      info: () => ({ enabled: false, dir: undefined, roots: 0, pending: 0, removed: 0 }),
      filePath: () => undefined,
    }
  }

  pruneDirectorySync()

  const store = {
    enabled: true,
    dir,
    /** One task's persisted calls/reviews, or undefined when absent/expired. */
    get(rootId) {
      if (typeof rootId !== 'string' || rootId.length === 0 || removed.has(rootId)) return undefined
      const task = ensureLoaded(rootId)
      if (task === undefined) return undefined
      const fresh = filterRetention(task)
      if (fresh === undefined) {
        tasks.delete(rootId)
        removed.add(rootId)
        return undefined
      }
      if (fresh.calls.length !== task.calls.length || fresh.reviews.length !== task.reviews.length) {
        tasks.set(rootId, fresh)
      }
      return cloneTask(fresh)
    },

    /**
     * Replace the persisted snapshot of one task's calls and/or reviews.
     * A missing `calls` or `reviews` keeps the persisted half untouched.
     */
    save(rootId, snapshot = {}) {
      if (disposed || typeof rootId !== 'string' || rootId.length === 0) return undefined
      if (!isPlainRecord(snapshot)) return undefined
      const existing = ensureLoaded(rootId)
      const calls = Array.isArray(snapshot.calls)
        ? sanitizeCalls(snapshot.calls, maxCalls)
        : (existing?.calls ?? [])
      const reviews = Array.isArray(snapshot.reviews)
        ? sanitizeReviews(snapshot.reviews, maxReviews)
        : (existing?.reviews ?? [])
      if (calls.length === 0 && reviews.length === 0) {
        store.clear(rootId)
        return undefined
      }
      if (!tasks.has(rootId) && tasks.size >= maxRoots) evictOldest(rootId)
      removed.delete(rootId)
      generation += 1
      const task = { rootId, updatedAt: now(), calls, reviews, generation }
      tasks.set(rootId, task)
      loaded.add(rootId)
      dirty.add(rootId)
      schedule()
      return cloneTask(task)
    },

    /** Remove one task's history (a task that was reset or removed). */
    clear(rootId) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      tasks.delete(rootId)
      dirty.delete(rootId)
      loaded.add(rootId)
      removed.add(rootId)
      schedule()
    },

    flush,

    /** Synchronous flush for tests and shutdown paths that cannot await. */
    flushSync() {
      if (disposed) return false
      return flushSyncInternal()
    },

    /** Stop accepting writes, flush synchronously, and cancel the timer. */
    dispose() {
      if (disposed) return
      disposed = true
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      // Flush every task, not just the dirty set: an asynchronous flush may be
      // between "snapshot" and "rename" when shutdown arrives, and its write
      // will be discarded (disposed). Writing the whole in-memory map here is
      // the only way to guarantee the last state is what survives.
      flushSyncInternal(true)
    },

    info() {
      return {
        enabled: true,
        dir,
        roots: tasks.size,
        pending: dirty.size,
        removed: removed.size,
      }
    },

    /** Absolute file path for one root (diagnostics/tests). */
    filePath(rootId) {
      return fileFor(rootId)
    },
  }
  return store
}
