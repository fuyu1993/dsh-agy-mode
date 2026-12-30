/*
 * Antigravity planner mode — the per-task orchestration record.
 *
 * The panel in the right sidebar is a window onto one task: which agy tiers are
 * in use, how the quality gate stands, what agy was asked and answered, and how
 * much it cost. Two halves produce that window and they live in different
 * fibers — the planner runtime (`index.js`, Host-level since v1.1.0) owns the calls and the gate, the Host
 * route (`orchestration-http.js`) serves the panel — so the record travels
 * through one shared object, exactly like the route/budget overrides on
 * `agyRuntimeState`.
 *
 * Everything here is plain data in, plain data out. No services, no filesystem,
 * no clock beyond the injectable one, so a test can drive a whole task timeline
 * without a DSH installation. The optional `history` dependency is the one
 * exception: when wired, the compact call/review trail outlives a restart
 * (OBS-03) without making the store itself depend on the filesystem.
 *
 * A record is deliberately a *snapshot*, not a log of every event: the client
 * polls it, so unbounded growth would turn a long task into an expensive poll.
 * Calls and reviews are capped, findings are clipped, and the plan keeps one
 * version. The durable event log remains the source of truth for history; the
 * Host route derives from it whenever this in-memory record is missing.
 *
 * @module dsh-agy-mode/orchestration-store
 */

import { randomUUID } from 'node:crypto'

import { mergeHistoryIntoRecord } from './orchestration-history.js'
import { MAX_TRACKED_ROOTS, boundedSet } from './shared.js'

/** How many task roots keep a record before the oldest is dropped. */
export { MAX_TRACKED_ROOTS }
/** How many agy calls one record keeps. */
export const MAX_CALLS = 40
/** How many reviews one record keeps. */
export const MAX_REVIEWS = 24
/** How many unreviewed directories a gate summary names. */
export const MAX_DIRTY_CWDS = 8
/** How many per-directory gate rows a snapshot summary names (UI-06). */
export const MAX_GATE_DIRS = 32
/** How many findings one snapshot keeps. */
export const MAX_FINDINGS = 12
/** How much plan text a record keeps. */
export const MAX_PLAN_CHARS = 12_000
/** How much live activity text one call keeps. */
export const MAX_ACTIVITY_CHARS = 160
/** How long an accepted-stalled reason may be. */
export const MAX_ACCEPT_REASON_CHARS = 300
/** How many plan versions a record keeps, so the panel can show the decision trail. */
export const MAX_PLAN_HISTORY = 5
/** How many dirty directories one persisted gate keeps, so the document stays small. */
export const MAX_PERSISTED_DIRTY_CWDS = 32

/**
 * Copy a record so the store owns what it keeps.
 *
 * The record is shared between two fibers, and a caller that keeps a reference
 * to the object it read could otherwise mutate the store through it. The copy is
 * deep because the record's values are nested (`calls`, `gate`, `usage`), and
 * `structuredClone` handles the `Map` a live gate may still carry.
 */
function cloneRecord(record) {
  try {
    return structuredClone(record)
  } catch {
    // A value `structuredClone` refuses (a function, a foreign object) must not
    // take the panel down; the shallow copy is no worse than storing the
    // reference and keeps the route answering.
    return { ...record }
  }
}

/** One line of text, clipped. */
function oneLine(value, limit) {
  if (typeof value !== 'string') return ''
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/**
 * Normalize one finding for the panel.
 *
 * agy's structured output is trusted for severity and problem text but not for
 * size: a runaway description must not make every poll expensive.
 * @param finding - one `agy_review` finding.
 */
export function normalizeFinding(finding) {
  if (finding === null || typeof finding !== 'object') return undefined
  const problem = oneLine(finding.problem, 400)
  if (problem.length === 0) return undefined
  const severity = ['blocker', 'major', 'minor', 'nit'].includes(finding.severity)
    ? finding.severity
    : 'major'
  const findingId = typeof finding.findingId === 'string' && finding.findingId.trim().length > 0
    ? oneLine(finding.findingId, 64)
    : undefined
  const originalSeverity = ['blocker', 'major', 'minor', 'nit'].includes(finding.originalSeverity)
    ? finding.originalSeverity
    : undefined
  const disputeStatus = typeof finding.disputeStatus === 'string'
    && ['upheld', 'withdrawn'].includes(finding.disputeStatus)
    ? finding.disputeStatus
    : undefined
  return {
    severity,
    problem,
    ...typeof finding.file === 'string' && finding.file.length > 0 ? { file: finding.file } : {},
    ...typeof finding.line === 'number' && Number.isFinite(finding.line) ? { line: finding.line } : {},
    ...typeof finding.fix === 'string' && finding.fix.trim().length > 0
      ? { fix: oneLine(finding.fix, 300) }
      : {},
    ...findingId === undefined ? {} : { findingId },
    ...originalSeverity === undefined ? {} : { originalSeverity },
    ...disputeStatus === undefined ? {} : { disputeStatus },
  }
}

/**
 * Normalize the optional large-diff auto-switch metadata written by the gate.
 *
 * The review stays one `repo` call when a diff exceeds its budget; the panel
 * and exports do not need to render this, but keeping the bounded facts in the
 * review trail makes the switch auditable and never affects old records.
 */
function normalizeAutoSwitch(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const from = typeof raw.from === 'string' && raw.from.trim().length > 0 ? oneLine(raw.from, 32) : undefined
  const to = typeof raw.to === 'string' && raw.to.trim().length > 0 ? oneLine(raw.to, 32) : undefined
  const reason = typeof raw.reason === 'string' && raw.reason.trim().length > 0 ? oneLine(raw.reason, 120) : undefined
  const diffBytes = typeof raw.diffBytes === 'number' && Number.isFinite(raw.diffBytes) && raw.diffBytes >= 0
    ? Math.trunc(raw.diffBytes)
    : undefined
  const diffBudget = typeof raw.diffBudget === 'number' && Number.isFinite(raw.diffBudget) && raw.diffBudget >= 0
    ? Math.trunc(raw.diffBudget)
    : undefined
  const out = {
    ...from === undefined ? {} : { from },
    ...to === undefined ? {} : { to },
    ...reason === undefined ? {} : { reason },
    ...diffBytes === undefined ? {} : { diffBytes },
    ...diffBudget === undefined ? {} : { diffBudget },
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Normalize structured plan steps for the record. */
function normalizePlanSteps(steps) {
  if (!Array.isArray(steps)) return []
  const out = []
  for (const item of steps) {
    if (typeof item === 'string') {
      const title = oneLine(item, 400)
      if (title.length > 0) out.push({ id: `s${out.length + 1}`, title })
      continue
    }
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const rawTitle = item.title ?? item.text ?? item.description ?? item.content
    const title = typeof rawTitle === 'string' ? oneLine(rawTitle, 400) : ''
    if (title.length === 0) continue
    out.push({
      id: typeof item.id === 'string' && item.id.trim().length > 0 ? oneLine(item.id, 80) : `s${out.length + 1}`,
      title,
      ...typeof item.detail === 'string' && item.detail.trim().length > 0 ? { detail: oneLine(item.detail, 400) } : {},
      ...Array.isArray(item.dependsOn) ? { dependsOn: item.dependsOn
        .filter(value => typeof value === 'string' && value.trim().length > 0)
        .map(value => oneLine(value, 80)).slice(0, 16) } : {},
      ...Array.isArray(item.files) ? { files: item.files
        .filter(value => typeof value === 'string' && value.trim().length > 0)
        .map(value => oneLine(value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''), 240))
        .filter(value => value.length > 0).slice(0, 32) } : {},
    })
    if (out.length >= 40) break
  }
  return out
}

/** Normalize structured plan acceptance criteria for the record. */
function normalizePlanAcceptance(items) {
  if (!Array.isArray(items)) return []
  const out = []
  for (const item of items) {
    if (typeof item === 'string') {
      const criterion = oneLine(item, 400)
      if (criterion.length > 0) out.push({ id: `AC-${out.length + 1}`, criterion })
      continue
    }
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const rawCriterion = item.criterion ?? item.text ?? item.description ?? item.title
    const criterion = typeof rawCriterion === 'string' ? oneLine(rawCriterion, 400) : ''
    if (criterion.length === 0) continue
    out.push({
      id: typeof item.id === 'string' && item.id.trim().length > 0 ? oneLine(item.id, 80) : `AC-${out.length + 1}`,
      criterion,
    })
    if (out.length >= 40) break
  }
  return out
}

/** Normalize structured plan risks for the record. */
function normalizePlanRisks(items) {
  if (!Array.isArray(items)) return []
  const out = []
  for (const item of items) {
    if (typeof item === 'string') {
      const text = oneLine(item, 400)
      if (text.length > 0) out.push({ text })
      continue
    }
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const rawText = item.text ?? item.risk ?? item.description ?? item.problem
    const text = typeof rawText === 'string' ? oneLine(rawText, 400) : ''
    if (text.length === 0) continue
    out.push({
      text,
      ...typeof item.mitigation === 'string' && item.mitigation.trim().length > 0
        ? { mitigation: oneLine(item.mitigation, 400) }
        : {},
    })
    if (out.length >= 40) break
  }
  return out
}

/** Normalize review acceptance statuses for the record. */
function normalizeReviewAcceptance(items) {
  if (!Array.isArray(items)) return []
  const out = []
  for (const item of items) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const id = typeof item.id === 'string' && item.id.trim().length > 0 ? oneLine(item.id, 80) : ''
    if (id.length === 0) continue
    const status = ['met', 'unmet', 'uncovered'].includes(item.status) ? item.status : 'uncovered'
    out.push({
      id,
      ...typeof item.criterion === 'string' && item.criterion.trim().length > 0
        ? { criterion: oneLine(item.criterion, 400) }
        : {},
      status,
    })
    if (out.length >= 40) break
  }
  return out
}

/** Normalize a findings array, capped. */
export function normalizeFindings(findings, limit = MAX_FINDINGS) {
  if (!Array.isArray(findings)) return []
  const out = []
  for (const finding of findings) {
    const normalized = normalizeFinding(finding)
    if (normalized !== undefined) out.push(normalized)
    if (out.length >= limit) break
  }
  return out
}

/**
 * The part of a runtime gate that must outlive the process (V1-REL-01).
 *
 * A restart used to drop `gates` entirely: a task whose last review failed, or
 * that ended a turn right after an edit, came back clean and closed its turn
 * without a review. These fields are what `turn-stopping` and the next
 * `agy_review` actually read, so they are persisted; the rest are not:
 *
 *   - `reviews` is an in-flight count. The subprocess died with the old process,
 *     so persisting a positive value would leave the gate "reviewing" forever.
 *   - `nudgedTurn` is a cursor into the old process's turn numbering. A resumed
 *     or restarted session can reuse that number, which would suppress the
 *     nudge for a turn that was never steered.
 *   - content digests are per-round data, not state; a fresh process re-sends
 *     the full diff rather than trusting hashes of files it never read.
 *
 * Everything written here is bounded: a gate is a summary the panel polls, not
 * a log.
 * @param gate - the runtime gate object.
 */
export function serializeGate(gate) {
  if (gate === null || typeof gate !== 'object') return undefined
  const dirtyCwds = []
  const entries = gate.dirtyCwds instanceof Map ? gate.dirtyCwds : []
  const dirtyKeys = new Set()
  for (const [cwd, entry] of entries) {
    if (dirtyCwds.length >= MAX_PERSISTED_DIRTY_CWDS) break
    dirtyKeys.add(cwd)
    dirtyCwds.push([cwd, {
      epoch: typeof entry?.epoch === 'number' && Number.isFinite(entry.epoch) ? entry.epoch : 0,
      ...typeof entry?.reason === 'string' && entry.reason.length > 0 ? { reason: oneLine(entry.reason, 32) } : {},
    }])
  }
  // V1.1.1-FIX-06: the per-directory gate state is what a restart must restore
  // (unresolved findings, round count, cycle, epoch, stall and stale flags).
  // Only meaningful states are written, so the document stays small.
  const dirs = []
  if (gate.dirs instanceof Map) {
    for (const [key, state] of gate.dirs) {
      if (dirs.length >= MAX_PERSISTED_DIRTY_CWDS) break
      if (typeof key !== 'string' || key.length === 0) continue
      const normalized = normalizeDirState(state)
      if (normalized === undefined) continue
      const meaningful = normalized.unresolved !== undefined || normalized.findings !== undefined
        || normalized.rounds > 0 || normalized.stale || dirtyKeys.has(key)
      if (!meaningful) continue
      dirs.push([key, normalized])
    }
  }
  const unresolved = normalizeFindings(gate.unresolved)
  const findings = normalizeFindings(gate.findings)
  const accepted = gate.accepted !== null && typeof gate.accepted === 'object'
    ? {
        at: typeof gate.accepted.at === 'number' && Number.isFinite(gate.accepted.at) ? gate.accepted.at : 0,
        reason: oneLine(gate.accepted.reason, MAX_ACCEPT_REASON_CHARS),
      }
    : undefined
  return {
    epoch: typeof gate.epoch === 'number' && Number.isFinite(gate.epoch) ? gate.epoch : 0,
    rounds: typeof gate.rounds === 'number' && Number.isFinite(gate.rounds) ? Math.max(0, Math.trunc(gate.rounds)) : 0,
    cycle: typeof gate.cycle === 'number' && Number.isFinite(gate.cycle) && gate.cycle >= 1 ? Math.trunc(gate.cycle) : 1,
    stalled: gate.stalled === true,
    dirtyCwds,
    ...unresolved.length === 0 ? {} : { unresolved },
    ...findings.length === 0 ? {} : { findings },
    ...dirs.length > 0 ? { dirs } : {},
    ...gate.stale === true ? { stale: true } : {},
    ...accepted === undefined ? {} : { accepted },
  }
}

/**
 * Rebuild a runtime-shaped gate from its persisted half.
 *
 * The fields that are deliberately not persisted come back in their "nothing in
 * flight, nothing nudged" form, which is the state a fresh process is in. The
 * route uses this too: a panel opened before the preset fiber remounts still
 * shows the gate that outlived the restart instead of inventing a clean one.
 * @param raw - the document's gate entry.
 */
/** The bucket legacy task-level gate state migrates into when no dirty directory names one. */
const LEGACY_GATE_DIR = '(task)'

/**
 * Normalize one persisted per-directory gate state (V1.1.1-FIX-06).
 * @param raw - one `dirs` entry value.
 */
function normalizeDirState(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const unresolved = normalizeFindings(raw.unresolved)
  const findings = normalizeFindings(raw.findings)
  return {
    epoch: typeof raw.epoch === 'number' && Number.isFinite(raw.epoch) ? raw.epoch : 0,
    unresolved: unresolved.length === 0 ? undefined : unresolved,
    findings: findings.length === 0 ? undefined : findings,
    rounds: typeof raw.rounds === 'number' && Number.isFinite(raw.rounds) ? Math.max(0, Math.trunc(raw.rounds)) : 0,
    cycle: typeof raw.cycle === 'number' && Number.isFinite(raw.cycle) && raw.cycle >= 1 ? Math.trunc(raw.cycle) : 1,
    stale: raw.stale === true,
  }
}

/**
 * Fold per-directory gate states into the task-level view the panel reads.
 *
 * A task is only cleared globally once every dirty directory has passed, so the
 * aggregate keeps every directory's unresolved findings, the worst round count
 * and cycle, and reports stalled/stale when any directory is.
 * @param dirs - Map<directoryKey, DirState>.
 */
export function aggregateGateDirs(dirs) {
  const unresolved = []
  const findings = []
  let rounds = 0
  let cycle = 1
  let stale = false
  if (dirs instanceof Map) {
    for (const state of dirs.values()) {
      if (state === null || typeof state !== 'object') continue
      if (Array.isArray(state.unresolved)) unresolved.push(...state.unresolved)
      if (Array.isArray(state.findings)) findings.push(...state.findings)
      if (typeof state.rounds === 'number' && state.rounds > rounds) rounds = state.rounds
      if (typeof state.cycle === 'number' && state.cycle > cycle) cycle = state.cycle
      if (state.stale === true) stale = true
    }
  }
  return {
    unresolved: unresolved.length === 0 ? undefined : unresolved,
    findings: findings.length === 0 ? undefined : findings,
    rounds,
    cycle,
    stale,
  }
}

/** Display order of one directory gate row's state, worst first (UI-06). */
const GATE_DIR_STATE_ORDER = { fail: 0, stale: 1, dirty: 2, clean: 3 }

/**
 * Reduce the live per-directory gate state to the panel's read-only rows (UI-06).
 *
 * A directory is stale when any of its state says so, failing when it still has
 * unresolved findings, dirty when it holds an unreviewed change, and clean
 * otherwise. `stale` takes precedence over `fail`, which takes precedence over
 * `dirty`, mirroring the task-level state. A directory named in `dirtyCwds` but
 * not yet in `dirs` is still listed as dirty so an unreviewed change never
 * disappears from the list.
 *
 * Rows are displayed in the fixed order `fail`, `stale`, `dirty`, `clean`, then
 * by directory key, and capped at MAX_GATE_DIRS so a task spanning many
 * checkouts stays a bounded poll payload. Only the directory key and counts
 * travel; finding text stays in the task-level `unresolved` list.
 *
 * @param dirs - the runtime gate's per-directory states, keyed by normalized path.
 * @param dirtyCwds - the runtime gate's dirty directory map.
 * @returns the sorted, capped rows.
 */
function gateDirRows(dirs, dirtyCwds) {
  const rows = []
  const seen = new Set()
  const dirty = dirtyCwds instanceof Map ? dirtyCwds : undefined
  for (const [dir, state] of dirs) {
    if (typeof dir !== 'string' || dir.length === 0) continue
    // The synthetic bucket a migrated legacy gate stores its task-level state
    // in is not a real checkout: keep it out of the panel's directory list.
    if (dir === LEGACY_GATE_DIR) continue
    seen.add(dir)
    const raw = state !== null && typeof state === 'object' ? state : {}
    const unresolved = Array.isArray(raw.unresolved) ? raw.unresolved.length : 0
    const rounds = typeof raw.rounds === 'number' && Number.isFinite(raw.rounds) && raw.rounds > 0
      ? Math.trunc(raw.rounds)
      : 0
    const rowState = raw.stale === true
      ? 'stale'
      : unresolved > 0
        ? 'fail'
        : dirty !== undefined && dirty.has(dir)
          ? 'dirty'
          : 'clean'
    rows.push({ dir, state: rowState, rounds, unresolved })
  }
  if (dirty !== undefined) {
    for (const dir of dirty.keys()) {
      if (typeof dir !== 'string' || dir.length === 0 || dir === LEGACY_GATE_DIR || seen.has(dir)) continue
      seen.add(dir)
      rows.push({ dir, state: 'dirty', rounds: 0, unresolved: 0 })
    }
  }
  rows.sort((left, right) => GATE_DIR_STATE_ORDER[left.state] - GATE_DIR_STATE_ORDER[right.state]
    || (left.dir < right.dir ? -1 : left.dir > right.dir ? 1 : 0))
  return rows.slice(0, MAX_GATE_DIRS)
}

export function reviveGate(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const dirtyCwds = new Map()
  if (Array.isArray(raw.dirtyCwds)) {
    for (const entry of raw.dirtyCwds) {
      if (!Array.isArray(entry) || entry.length !== 2) continue
      if (typeof entry[0] !== 'string' || entry[0].length === 0) continue
      dirtyCwds.set(entry[0], {
        epoch: typeof entry[1]?.epoch === 'number' && Number.isFinite(entry[1].epoch) ? entry[1].epoch : 0,
        ...typeof entry[1]?.reason === 'string' && entry[1].reason.length > 0 ? { reason: entry[1].reason } : {},
      })
    }
  }
  // V1.1.1-FIX-06: per-directory state. Documents written before this format
  // carry only task-level fields; migrate them into one bucket so a restart
  // keeps the open gate instead of silently reopening it.
  const dirs = new Map()
  if (Array.isArray(raw.dirs)) {
    for (const entry of raw.dirs) {
      if (!Array.isArray(entry) || entry.length !== 2) continue
      if (typeof entry[0] !== 'string' || entry[0].length === 0) continue
      const state = normalizeDirState(entry[1])
      if (state !== undefined) dirs.set(entry[0], state)
    }
  }
  const legacyUnresolved = normalizeFindings(raw.unresolved)
  const legacyFindings = normalizeFindings(raw.findings)
  const legacyRounds = typeof raw.rounds === 'number' && Number.isFinite(raw.rounds) ? Math.max(0, Math.trunc(raw.rounds)) : 0
  const legacyCycle = typeof raw.cycle === 'number' && Number.isFinite(raw.cycle) && raw.cycle >= 1 ? Math.trunc(raw.cycle) : 1
  const legacyStalled = raw.stalled === true
  const legacyStale = raw.stale === true
  if (dirs.size === 0 && (legacyUnresolved.length > 0 || legacyFindings.length > 0 || legacyRounds > 0 || legacyStale)) {
    const firstDirty = dirtyCwds.keys().next().value
    const key = typeof firstDirty === 'string' ? firstDirty : LEGACY_GATE_DIR
    dirs.set(key, {
      epoch: dirtyCwds.get(key)?.epoch ?? 0,
      unresolved: legacyUnresolved.length === 0 ? undefined : legacyUnresolved,
      findings: legacyFindings.length === 0 ? undefined : legacyFindings,
      rounds: legacyRounds,
      cycle: legacyCycle,
      stale: legacyStale,
    })
  }
  const aggregate = aggregateGateDirs(dirs)
  return {
    dirtyCwds,
    dirs,
    epoch: typeof raw.epoch === 'number' && Number.isFinite(raw.epoch) ? raw.epoch : 0,
    unresolved: aggregate.unresolved,
    rounds: aggregate.rounds,
    cycle: aggregate.cycle,
    nudgedTurn: undefined,
    // `stalled` is a task-level flag: the round cap stopped the loop, and a
    // change in any directory re-arms it.
    stalled: legacyStalled,
    stale: aggregate.stale,
    accepted: raw.accepted !== null && typeof raw.accepted === 'object'
      ? {
          at: typeof raw.accepted.at === 'number' && Number.isFinite(raw.accepted.at) ? raw.accepted.at : 0,
          reason: typeof raw.accepted.reason === 'string' ? raw.accepted.reason.slice(0, MAX_ACCEPT_REASON_CHARS) : '',
        }
      : undefined,
    findings: aggregate.findings,
    reviews: 0,
  }
}

/**
 * Reduce one live `step_update` to the snapshot's activity line.
 *
 * agy emits a `text_delta` per token batch; keeping it whole would make the
 * panel's most frequently written field its largest. The step index, state and
 * type survive verbatim because they are what tells "thinking" from "running a
 * tool", and a clipped text sample names the current move.
 * @param activity - the parser's latest activity.
 * @param at - timestamp to stamp it with.
 */
export function normalizeActivity(activity, at) {
  if (activity === null || typeof activity !== 'object') return undefined
  const text = oneLine(activity.text, MAX_ACTIVITY_CHARS)
  return {
    at,
    ...typeof activity.index === 'number' && Number.isFinite(activity.index) ? { index: activity.index } : {},
    ...typeof activity.state === 'string' && activity.state.length > 0 ? { state: oneLine(activity.state, 32) } : {},
    ...typeof activity.type === 'string' && activity.type.length > 0 ? { type: oneLine(activity.type, 64) } : {},
    ...text.length === 0 ? {} : { text },
  }
}

/** How many fields a repository-policy summary names. */
export const MAX_REPO_POLICY_FIELDS = 8
/** How many notices a repository-policy summary carries. */
export const MAX_REPO_POLICY_WARNINGS = 6

/**
 * Normalize the runtime's `.dsh-agy.json` summary for the panel (V1-UX-03).
 *
 * The runtime is the only place that knows whether the file's rules applied, so
 * this normalizer bounds what it sends rather than deciding trust. A missing or
 * foreign value is omitted: the panel then renders nothing, which is the honest
 * answer for a task that never ran a review.
 * @param raw - the summary `index.js` published on the record.
 */
export function normalizeRepoPolicy(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const status = ['trusted', 'degraded', 'invalid', 'disabled', 'absent'].includes(raw.status)
    ? raw.status
    : 'absent'
  const fields = Array.isArray(raw.fields)
    ? raw.fields.filter(field => typeof field === 'string' && field.length > 0).slice(0, MAX_REPO_POLICY_FIELDS)
    : []
  const warnings = Array.isArray(raw.warnings)
    ? raw.warnings
      .filter(warning => typeof warning === 'string' && warning.trim().length > 0)
      .map(warning => oneLine(warning, 240))
      .slice(0, MAX_REPO_POLICY_WARNINGS)
    : []
  return {
    status,
    present: raw.present === true,
    ...typeof raw.trusted === 'boolean' ? { trusted: raw.trusted } : {},
    ...typeof raw.provenance === 'string' && raw.provenance.length > 0
      ? { provenance: oneLine(raw.provenance, 32) }
      : {},
    ...typeof raw.path === 'string' && raw.path.length > 0 ? { path: raw.path.slice(0, 240) } : {},
    ...fields.length === 0 ? {} : { fields },
    ...typeof raw.ignoreGlobsCount === 'number' && Number.isFinite(raw.ignoreGlobsCount)
      ? { ignoreGlobsCount: Math.max(0, Math.trunc(raw.ignoreGlobsCount)) }
      : {},
    ...typeof raw.ignoredPaths === 'number' && Number.isFinite(raw.ignoredPaths)
      ? { ignoredPaths: Math.max(0, Math.trunc(raw.ignoredPaths)) }
      : {},
    ...raw.preflightActive === true ? { preflightActive: true } : {},
    ...warnings.length === 0 ? {} : { warnings },
  }
}

/**
 * Reduce one runtime gate to the summary the panel shows.
 *
 * The runtime gate carries a `Map` of dirty directories and its own bookkeeping;
 * the panel needs a serializable summary and nothing else. Kept a pure function
 * so the route, the runtime and the tests all read the same shape.
 *
 * @param gate - the runtime gate object, or undefined before the first change.
 * @param options.maxRounds - the configured review round cap.
 * @param options.requireReview - whether the closing turn is policed.
 * @returns the summary, or undefined when no gate exists yet.
 */
export function snapshotGate(gate, options = {}) {
  if (gate === null || typeof gate !== 'object') return undefined
  const dirtyCwds = gate.dirtyCwds instanceof Map ? [...gate.dirtyCwds.keys()] : []
  // A live runtime gate carries per-directory states; fold them here so the
  // panel never reads a half-updated aggregate (V1.1.1-FIX-06). A legacy or
  // hand-built gate without `dirs` keeps its task-level fields.
  const live = gate.dirs instanceof Map ? aggregateGateDirs(gate.dirs) : undefined
  // UI-06: the additive per-directory summary only exists while the runtime
  // gate actually carries directory states. A legacy or hand-built gate, or an
  // event-derived summary, keeps its exact previous shape.
  const dirs = gate.dirs instanceof Map && gate.dirs.size > 0
    ? gateDirRows(gate.dirs, gate.dirtyCwds)
    : []
  const unresolved = normalizeFindings(live === undefined ? gate.unresolved : live.unresolved)
  const reviewing = typeof gate.reviews === 'number' && gate.reviews > 0
  const rounds = live === undefined ? (typeof gate.rounds === 'number' ? gate.rounds : 0) : live.rounds
  const stalled = gate.stalled === true
  const stale = live === undefined ? gate.stale === true : live.stale
  // Acceptance only reads as "放行" while nothing else is outstanding: a new
  // change clears it in the runtime, and this guard keeps a stale record from
  // claiming a clean pass it was never given.
  const accepted = !stalled && unresolved.length === 0 && dirtyCwds.length === 0
    && gate.accepted !== null && typeof gate.accepted === 'object'
      ? {
          at: typeof gate.accepted.at === 'number' ? gate.accepted.at : 0,
          reason: oneLine(gate.accepted.reason, MAX_ACCEPT_REASON_CHARS) || 'accepted by the user',
        }
      : undefined
  const state = stalled
    ? 'stalled'
    : reviewing
      ? 'reviewing'
      : stale
        ? 'stale'
        : unresolved.length > 0
          ? 'fail'
          : accepted !== undefined
            ? 'accepted'
            : dirtyCwds.length > 0
              ? 'dirty'
              : 'clean'
  return {
    state,
    dirty: dirtyCwds.length,
    cwds: dirtyCwds.slice(0, MAX_DIRTY_CWDS),
    ...dirs.length === 0 ? {} : { dirs },
    epoch: typeof gate.epoch === 'number' ? gate.epoch : 0,
    rounds,
    stalled,
    ...stale ? { stale: true } : {},
    reviewing: typeof gate.reviews === 'number' ? gate.reviews : 0,
    unresolved,
    ...accepted === undefined ? {} : { accepted },
    ...typeof options.maxRounds === 'number' ? { maxRounds: options.maxRounds } : {},
    ...typeof options.requireReview === 'boolean' ? { requireReview: options.requireReview } : {},
  }
}

/**
 * Create the shared per-task orchestration store.
 *
 * The methods are safe to call for an unknown or empty task id: a tool call that
 * cannot resolve its root (an unmanaged child, a test double) must still answer,
 * not throw on the way to agy.
 *
 * @param options.now - clock override, so a test can assert durations.
 * @param options.nextId - id source override, for the same reason.
 * @param options.maxRoots - override the root cap.
 * @param options.history - optional durable history store
 *   (`createOrchestrationHistory`). When present, finished calls and reviews
 *   are mirrored there and a restarted record hydrates its trail from it;
 *   without it the store stays purely in memory.
 */
export function createOrchestrationStore(options = {}) {
  const maxRoots = Number.isFinite(options.maxRoots) ? Math.max(1, Math.trunc(options.maxRoots)) : MAX_TRACKED_ROOTS
  const maxCalls = Number.isFinite(options.maxCalls) ? Math.max(1, Math.trunc(options.maxCalls)) : MAX_CALLS
  const maxReviews = Number.isFinite(options.maxReviews) ? Math.max(1, Math.trunc(options.maxReviews)) : MAX_REVIEWS
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const nextId = typeof options.nextId === 'function' ? options.nextId : () => randomUUID()
  const history = options.history !== undefined && options.history !== null && typeof options.history === 'object'
    ? options.history
    : undefined
  const records = new Map()

  /** Read one task's persisted history, tolerating a broken/absent module. */
  const historyFor = (rootId) => {
    if (history === undefined || typeof history.get !== 'function') return undefined
    try {
      const entry = history.get(rootId)
      return entry !== undefined && entry !== null && typeof entry === 'object' ? entry : undefined
    } catch {
      return undefined
    }
  }

  /** Mirror the record's trail into history; persistence must never throw into a tool call. */
  const persistHistory = (rootId, record) => {
    if (history === undefined || typeof history.save !== 'function') return
    try {
      history.save(rootId, {
        // Only hand over the arrays the record actually carries: a call write
        // after a restart must not erase the persisted review trail (and a
        // review write must not erase persisted calls) just because the live
        // record has not hydrated that half yet.
        ...Array.isArray(record?.calls) ? { calls: record.calls } : {},
        ...Array.isArray(record?.reviews) ? { reviews: record.reviews } : {},
      })
    } catch {
      // History is best-effort metadata; the live record remains authoritative.
    }
  }

  const getRecord = (rootId) => {
    if (typeof rootId !== 'string' || rootId.length === 0) return undefined
    const record = records.get(rootId)
    const persisted = historyFor(rootId)
    if (record === undefined) {
      if (persisted === undefined) return undefined
      const merged = mergeHistoryIntoRecord({ calls: [], reviews: [] }, persisted, { maxCalls, maxReviews })
      if (merged.calls.length === 0 && merged.reviews.length === 0) return undefined
      // A restarted task has no live record yet: expose the persisted trail so
      // the snapshot treats it as real history (derived: false) and the event
      // log only fills the categories history does not cover.
      return cloneRecord({ sessionId: rootId, calls: merged.calls, reviews: merged.reviews })
    }
    if (persisted === undefined) return cloneRecord(record)
    const merged = mergeHistoryIntoRecord(record, persisted, { maxCalls, maxReviews })
    return cloneRecord({ ...record, calls: merged.calls, reviews: merged.reviews })
  }

  /**
   * Merge one patch into a task's record.
   *
   * Callers pass whole replacement values (`gate`, `usage`, `live`), never
   * functions, so two fibers writing different fields cannot corrupt each other.
   */
  const patchRecord = (rootId, patch) => {
    if (typeof rootId !== 'string' || rootId.length === 0) return undefined
    if (patch === null || typeof patch !== 'object') return undefined
    const previous = records.get(rootId) ?? { sessionId: rootId }
    // Every write bumps `revision`. The panel polls by revision (`?sinceRev=`),
    // so anything that changed this record must be visible in that number —
    // otherwise a live activity line could be skipped as "not modified".
    const revision = Number.isFinite(previous.revision) ? previous.revision + 1 : 1
    const next = cloneRecord({ ...previous, ...patch, sessionId: rootId, revision, updatedAt: now() })
    boundedSet(records, rootId, next, maxRoots)
    return cloneRecord(next)
  }

  const appendEntry = (rootId, key, entry, max) => {
    const previous = getRecord(rootId)?.[key]
    const list = Array.isArray(previous) ? previous : []
    // `slice(-0)` keeps the whole list, so a cap of one must be handled apart.
    const kept = max > 1 ? list.slice(-(max - 1)) : []
    return patchRecord(rootId, { [key]: [...kept, entry] })
  }

  return {
    getRecord,
    patchRecord,

    /**
     * Store the current plan-driven DAG state (ORC-01). The runtime owns the
     * node state machine; the store only persists a bounded snapshot on the
     * shared record so GET/SSE snapshots can render it.
     */
    recordDag(rootId, dag) {
      if (typeof rootId !== 'string' || rootId.length === 0) return undefined
      if (dag === undefined || dag === null) {
        return patchRecord(rootId, { dag: undefined })
      }
      if (typeof dag !== 'object' || Array.isArray(dag)) return undefined
      return patchRecord(rootId, { dag })
    },

    /**
     * Record the start of one agy call and mark the task as running.
     * @param rootId - the task root.
     * @param call - `{ tier, mode, model, effort, cwd }`.
     * @returns the call id, so the matching `endCall` can find it.
     */
    beginCall(rootId, call = {}) {
      const id = nextId()
      const startedAt = now()
      const entry = {
        id,
        tier: typeof call.tier === 'string' ? call.tier : 'consult',
        mode: typeof call.mode === 'string' ? call.mode : call.tier,
        ...typeof call.model === 'string' && call.model.length > 0 ? { model: call.model } : {},
        ...typeof call.effort === 'string' && call.effort.length > 0 ? { effort: call.effort } : {},
        ...typeof call.cwd === 'string' && call.cwd.length > 0 ? { cwd: call.cwd } : {},
        ...typeof call.route === 'string' && call.route.length > 0 ? { route: call.route } : {},
        ...call.downgraded === true ? { downgraded: true } : {},
        state: 'running',
        startedAt,
      }
      appendEntry(rootId, 'calls', entry, maxCalls)
      patchRecord(rootId, {
        live: {
          status: 'running',
          tier: entry.tier,
          mode: entry.mode,
          callId: id,
          since: startedAt,
          ...typeof entry.model === 'string' ? { model: entry.model } : {},
          ...typeof entry.effort === 'string' ? { effort: entry.effort } : {},
        },
      })
      return id
    },

    /**
     * Finish one agy call, whether it answered or failed.
     * @param rootId - the task root.
     * @param callId - the id `beginCall` returned.
     * @param result - `{ ok, error, tokens, conversationTurns, detail }`.
     */
    endCall(rootId, callId, result = {}) {
      const record = getRecord(rootId)
      if (record === undefined) return undefined
      const endedAt = now()
      const calls = (Array.isArray(record.calls) ? record.calls : []).map((call) => {
        if (call.id !== callId) return call
        const startedAt = typeof call.startedAt === 'number' ? call.startedAt : endedAt
        return {
          ...call,
          state: result.ok === false ? 'error' : 'done',
          endedAt,
          ms: Math.max(0, endedAt - startedAt),
          ...result.tokens !== undefined ? { tokens: result.tokens } : {},
          ...typeof result.conversationTurns === 'number' ? { conversationTurns: result.conversationTurns } : {},
          ...result.ok === false && typeof result.error === 'string' && result.error.length > 0
            ? { error: oneLine(result.error, 600) }
            : {},
          ...typeof result.detail === 'string' && result.detail.length > 0
            ? { detail: result.detail.slice(0, 4000) }
            : {},
        }
      })
      const live = record.live
      const current = live !== undefined && live.status === 'running'
        && (live.callId === undefined || live.callId === callId)
      let livePatch = {}
      if (current) {
        // The live marker belongs to whichever call began last, and a queued
        // call overwrites it. When that queued call ends first, pointing the
        // marker at "idle" would hide the call still doing the work — so find
        // the newest call that is still running and hand the marker back.
        let running
        for (let index = calls.length - 1; index >= 0; index -= 1) {
          if (calls[index].state === 'running') {
            running = calls[index]
            break
          }
        }
        livePatch = running === undefined
          ? {
              live: {
                status: 'idle',
                tier: live.tier,
                mode: live.mode,
                callId,
                at: endedAt,
                ...typeof live.model === 'string' ? { model: live.model } : {},
                ...typeof live.effort === 'string' ? { effort: live.effort } : {},
              },
            }
          : {
              live: {
                status: 'running',
                tier: running.tier,
                mode: running.mode,
                callId: running.id,
                since: running.startedAt,
                ...typeof running.model === 'string' ? { model: running.model } : {},
                ...typeof running.effort === 'string' ? { effort: running.effort } : {},
                // Hand the activity back too, or the panel loses the live line
                // the moment a queued sibling ends.
                ...running.activity === undefined ? {} : { activity: running.activity },
              },
            }
      }
      const next = patchRecord(rootId, {
        calls,
        // Only the call that owns the live marker may change it: with two calls
        // queued, a sibling finishing must not rewrite the marker at all.
        ...livePatch,
      })
      if (next !== undefined) persistHistory(rootId, next)
      return next
    },

    /**
     * Publish the newest live activity for one running call.
     *
     * Called from the streaming reader while agy works. Only the call that owns
     * the live marker writes it there: a queued sibling must not overwrite what
     * the task is actually doing.
     * @param rootId - the task root.
     * @param callId - the id `beginCall` returned.
     * @param activity - the parser's `{ index?, state?, type?, text? }`.
     */
    updateCallActivity(rootId, callId, activity) {
      if (typeof callId !== 'string') return undefined
      const record = getRecord(rootId)
      if (record === undefined) return undefined
      const cleaned = normalizeActivity(activity, now())
      if (cleaned === undefined) return record
      const calls = (Array.isArray(record.calls) ? record.calls : []).map((call) => {
        if (call.id !== callId) return call
        return { ...call, activity: cleaned }
      })
      const live = record.live
      const nextLive = live !== undefined && live.status === 'running' && live.callId === callId
        ? { ...live, activity: cleaned }
        : live
      return patchRecord(rootId, {
        calls,
        ...nextLive === undefined ? {} : { live: nextLive },
      })
    },

    /**
     * Keep the newest plan agy produced, clipped for the panel.
     * @param rootId - the task root.
     * @param plan - `{ text, model, effort }`.
     */
    recordPlan(rootId, plan = {}) {
      const rawText = typeof plan.text === 'string' ? plan.text.trim() : ''
      const structured = plan.structured === true
        || Array.isArray(plan.steps) || Array.isArray(plan.acceptance) || Array.isArray(plan.risks)
      if (rawText.length === 0 && !structured) return undefined
      const text = rawText.length > MAX_PLAN_CHARS ? `${rawText.slice(0, MAX_PLAN_CHARS)}\n…[truncated]` : rawText
      const previous = getRecord(rootId)?.planHistory
      const history = Array.isArray(previous) ? previous : []
      const lastVersion = history.length === 0 ? 0 : history[history.length - 1].version ?? history.length
      const entry = {
        version: (Number.isFinite(lastVersion) ? lastVersion : history.length) + 1,
        text,
        at: now(),
        ...typeof plan.model === 'string' && plan.model.length > 0 ? { model: plan.model } : {},
        ...typeof plan.effort === 'string' && plan.effort.length > 0 ? { effort: plan.effort } : {},
        ...structured ? { structured: true } : {},
        ...typeof plan.summary === 'string' && plan.summary.trim().length > 0
          ? { summary: oneLine(plan.summary, 800) }
          : {},
        ...Array.isArray(plan.steps) ? { steps: normalizePlanSteps(plan.steps) } : {},
        ...Array.isArray(plan.acceptance) ? { acceptance: normalizePlanAcceptance(plan.acceptance) } : {},
        ...Array.isArray(plan.risks) ? { risks: normalizePlanRisks(plan.risks) } : {},
      }
      // `plan` stays the latest version for 0.9.x-shaped consumers; `planHistory`
      // is the decision trail FEAT-10 shows. One version is still one record.
      return patchRecord(rootId, {
        plan: entry,
        planHistory: [...history, entry].slice(-MAX_PLAN_HISTORY),
      })
    },

    /**
     * Record one finished review verdict.
     * @param rootId - the task root.
     * @param review - `{ verdict, summary, findings, round, scope, model, effort, ms, tokens }`.
     */
    recordReview(rootId, review = {}) {
      const withdrawnFindings = []
      if (Array.isArray(review.withdrawnFindings)) {
        for (const raw of review.withdrawnFindings) {
          const normalized = normalizeFinding(raw)
          if (normalized === undefined) continue
          const reason = typeof raw?.reason === 'string' && raw.reason.trim().length > 0
            ? oneLine(raw.reason, 400)
            : undefined
          withdrawnFindings.push({
            ...normalized,
            ...reason === undefined ? {} : { reason },
          })
          if (withdrawnFindings.length >= MAX_FINDINGS) break
        }
      }
      const disputes = []
      if (Array.isArray(review.disputes)) {
        for (const raw of review.disputes) {
          if (raw === null || typeof raw !== 'object') continue
          if (typeof raw.findingId !== 'string' || raw.findingId.length === 0) continue
          const ruling = raw.ruling === 'withdraw' ? 'withdraw' : raw.ruling === 'uphold' ? 'uphold' : undefined
          if (ruling === undefined) continue
          disputes.push({
            findingId: oneLine(raw.findingId, 64),
            ruling,
            ...typeof raw.reason === 'string' && raw.reason.trim().length > 0 ? { reason: oneLine(raw.reason, 400) } : {},
          })
          if (disputes.length >= 40) break
        }
      }
      const disputedFindingIds = Array.isArray(review.disputedFindingIds)
        ? [...new Set(review.disputedFindingIds.filter(id => typeof id === 'string' && id.length > 0).map(id => oneLine(id, 64)))].slice(0, 40)
        : []
      const autoSwitch = normalizeAutoSwitch(review.autoSwitch)
      const entry = {
        // `stale` is a pass whose directory changed while agy was still running
        // (V1.1.1-FIX-06): history and gate both name it instead of counting it
        // as an ordinary pass.
        verdict: review.verdict === 'pass' ? 'pass' : review.verdict === 'stale' ? 'stale' : 'fail',
        ...review.stale === true || review.verdict === 'stale' ? { stale: true } : {},
        at: now(),
        // "pass with notes" is still a pass to the gate, but the panel shows the
        // difference: the tool card and the rendered review both say so.
        ...review.notes === true ? { notes: true } : {},
        ...typeof review.summary === 'string' && review.summary.trim().length > 0
          ? { summary: oneLine(review.summary, 800) }
          : {},
        findings: normalizeFindings(review.findings),
        ...typeof review.profile === 'string' && review.profile.length > 0 ? { profile: oneLine(review.profile, 40) } : {},
        ...Array.isArray(review.acceptance) ? { acceptance: normalizeReviewAcceptance(review.acceptance) } : {},
        ...withdrawnFindings.length === 0 ? {} : { withdrawnFindings },
        ...disputes.length === 0 ? {} : { disputes },
        ...disputedFindingIds.length === 0 ? {} : { disputedFindingIds },
        ...review.partial === true ? { partial: true } : {},
        ...Array.isArray(review.omittedFiles) && review.omittedFiles.length > 0
          ? { omittedFiles: review.omittedFiles.filter(file => typeof file === 'string').slice(0, 20).map(file => oneLine(file, 240)) }
          : {},
        ...typeof review.round === 'number' ? { round: review.round } : {},
        ...typeof review.cycle === 'number' ? { cycle: review.cycle } : {},
        ...typeof review.scope === 'string' && review.scope.length > 0 ? { scope: review.scope } : {},
        ...typeof review.model === 'string' && review.model.length > 0 ? { model: review.model } : {},
        ...typeof review.effort === 'string' && review.effort.length > 0 ? { effort: review.effort } : {},
        ...typeof review.ms === 'number' ? { ms: review.ms } : {},
        ...review.tokens !== undefined ? { tokens: review.tokens } : {},
        ...typeof review.cost === 'string' && review.cost.trim().length > 0 ? { cost: oneLine(review.cost, 400) } : {},
        ...typeof review.redactedCount === 'number' && review.redactedCount > 0 ? { redactedCount: review.redactedCount } : {},
        ...autoSwitch === undefined ? {} : { autoSwitch },
        ...review.adaptive !== undefined && review.adaptive !== null && typeof review.adaptive === 'object'
          ? {
              adaptive: {
                ...typeof review.adaptive.reason === 'string' && review.adaptive.reason.length > 0
                  ? { reason: oneLine(review.adaptive.reason, 80) }
                  : {},
                ...typeof review.adaptive.tier === 'string' ? { tier: review.adaptive.tier } : {},
                ...typeof review.adaptive.lines === 'number' ? { lines: review.adaptive.lines } : {},
              },
            }
          : {},
        ...review.preflight !== undefined && review.preflight !== null && typeof review.preflight === 'object'
          ? {
              preflight: {
                ...typeof review.preflight.command === 'string' && review.preflight.command.length > 0
                  ? { command: oneLine(review.preflight.command, 300) }
                  : {},
                ...typeof review.preflight.ms === 'number' ? { ms: review.preflight.ms } : {},
                ...typeof review.preflight.summary === 'string' && review.preflight.summary.length > 0
                  ? { summary: oneLine(review.preflight.summary, 400) }
                  : {},
                ...review.preflight.evidence !== undefined && review.preflight.evidence !== null && typeof review.preflight.evidence === 'object'
                  ? { evidence: review.preflight.evidence }
                  : {},
                ...review.preflight.clipped === true ? { clipped: true } : {},
              },
            }
          : {},
      }
      const record = appendEntry(rootId, 'reviews', entry, maxReviews)
      if (record !== undefined) persistHistory(rootId, record)
      return record
    },

    /**
     * Publish the cheap fields of one task state: the gate, its budget and the
     * accumulated spend. Used by the runtime after anything that changes them.
     * @param rootId - the task root.
     * @param patch - `{ gate, usage, budget, maxRounds, requireReview, conversation }`.
     */
    syncRoot(rootId, patch = {}) {
      if (patch === null || typeof patch !== 'object') return undefined
      const clean = {}
      for (const key of ['gate', 'usage', 'budget', 'maxRounds', 'requireReview', 'conversation', 'pendingPreflight', 'redaction']) {
        if (patch[key] !== undefined) clean[key] = patch[key]
      }
      // Normalize here rather than only on the snapshot path: the config route
      // and the doctor read the record directly, so an unbounded summary would
      // bypass every cap the panel's copy is held to. Explicit `null` clears it.
      if (patch.repoPolicy !== undefined) {
        clean.repoPolicy = patch.repoPolicy === null ? null : normalizeRepoPolicy(patch.repoPolicy)
      }
      if (Object.keys(clean).length === 0) return getRecord(rootId)
      return patchRecord(rootId, clean)
    },

    /** Drop one task's record (a task that was reset or removed). */
    clearRecord(rootId) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      records.delete(rootId)
      if (history !== undefined && typeof history.clear === 'function') {
        try { history.clear(rootId) } catch {}
      }
    },

    /** The compact trail persisted for one task, if a history store is wired. */
    getHistory(rootId) {
      if (typeof rootId !== 'string' || rootId.length === 0) return undefined
      return historyFor(rootId)
    },
  }
}
