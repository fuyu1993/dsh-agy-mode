/*
 * Antigravity planner mode — the per-task orchestration record.
 *
 * The panel in the right sidebar is a window onto one task: which agy tiers are
 * in use, how the quality gate stands, what agy was asked and answered, and how
 * much it cost. Two halves produce that window and they live in different
 * fibers — the preset runtime (`index.js`) owns the calls and the gate, the Host
 * route (`orchestration-http.js`) serves the panel — so the record travels
 * through one shared object, exactly like the route/budget overrides on
 * `agyRuntimeState`.
 *
 * Everything here is plain data in, plain data out. No services, no filesystem,
 * no clock beyond the injectable one, so a test can drive a whole task timeline
 * without a DSH installation.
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

/** How many task roots keep a record before the oldest is dropped. */
export const MAX_TRACKED_ROOTS = 200
/** How many agy calls one record keeps. */
export const MAX_CALLS = 40
/** How many reviews one record keeps. */
export const MAX_REVIEWS = 24
/** How many unreviewed directories a gate summary names. */
export const MAX_DIRTY_CWDS = 8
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

/** Set an entry in a bounded Map, refreshing insertion order as a lightweight LRU. */
function boundedSet(map, key, value, maxEntries) {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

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
  return {
    severity,
    problem,
    ...typeof finding.file === 'string' && finding.file.length > 0 ? { file: finding.file } : {},
    ...typeof finding.line === 'number' && Number.isFinite(finding.line) ? { line: finding.line } : {},
    ...typeof finding.fix === 'string' && finding.fix.trim().length > 0
      ? { fix: oneLine(finding.fix, 300) }
      : {},
  }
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
  const unresolved = normalizeFindings(gate.unresolved)
  const reviewing = typeof gate.reviews === 'number' && gate.reviews > 0
  const rounds = typeof gate.rounds === 'number' ? gate.rounds : 0
  const stalled = gate.stalled === true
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
    epoch: typeof gate.epoch === 'number' ? gate.epoch : 0,
    rounds,
    stalled,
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
 */
export function createOrchestrationStore(options = {}) {
  const maxRoots = Number.isFinite(options.maxRoots) ? Math.max(1, Math.trunc(options.maxRoots)) : MAX_TRACKED_ROOTS
  const maxCalls = Number.isFinite(options.maxCalls) ? Math.max(1, Math.trunc(options.maxCalls)) : MAX_CALLS
  const maxReviews = Number.isFinite(options.maxReviews) ? Math.max(1, Math.trunc(options.maxReviews)) : MAX_REVIEWS
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const nextId = typeof options.nextId === 'function' ? options.nextId : () => randomUUID()
  const records = new Map()

  const getRecord = (rootId) => {
    if (typeof rootId !== 'string' || rootId.length === 0) return undefined
    const record = records.get(rootId)
    return record === undefined ? undefined : cloneRecord(record)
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
      return patchRecord(rootId, {
        calls,
        // Only the call that owns the live marker may change it: with two calls
        // queued, a sibling finishing must not rewrite the marker at all.
        ...livePatch,
      })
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
      if (typeof plan.text !== 'string' || plan.text.trim().length === 0) return undefined
      const text = plan.text.trim()
      const previous = getRecord(rootId)?.planHistory
      const history = Array.isArray(previous) ? previous : []
      const lastVersion = history.length === 0 ? 0 : history[history.length - 1].version ?? history.length
      const entry = {
        version: (Number.isFinite(lastVersion) ? lastVersion : history.length) + 1,
        text: text.length > MAX_PLAN_CHARS ? `${text.slice(0, MAX_PLAN_CHARS)}\n…[truncated]` : text,
        at: now(),
        ...typeof plan.model === 'string' && plan.model.length > 0 ? { model: plan.model } : {},
        ...typeof plan.effort === 'string' && plan.effort.length > 0 ? { effort: plan.effort } : {},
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
      const entry = {
        verdict: review.verdict === 'pass' ? 'pass' : 'fail',
        at: now(),
        // "pass with notes" is still a pass to the gate, but the panel shows the
        // difference: the tool card and the rendered review both say so.
        ...review.notes === true ? { notes: true } : {},
        ...typeof review.summary === 'string' && review.summary.trim().length > 0
          ? { summary: oneLine(review.summary, 800) }
          : {},
        findings: normalizeFindings(review.findings),
        ...typeof review.round === 'number' ? { round: review.round } : {},
        ...typeof review.cycle === 'number' ? { cycle: review.cycle } : {},
        ...typeof review.scope === 'string' && review.scope.length > 0 ? { scope: review.scope } : {},
        ...typeof review.model === 'string' && review.model.length > 0 ? { model: review.model } : {},
        ...typeof review.effort === 'string' && review.effort.length > 0 ? { effort: review.effort } : {},
        ...typeof review.ms === 'number' ? { ms: review.ms } : {},
        ...review.tokens !== undefined ? { tokens: review.tokens } : {},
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
              },
            }
          : {},
      }
      const record = appendEntry(rootId, 'reviews', entry, maxReviews)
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
      for (const key of ['gate', 'usage', 'budget', 'maxRounds', 'requireReview', 'conversation']) {
        if (patch[key] !== undefined) clean[key] = patch[key]
      }
      if (Object.keys(clean).length === 0) return getRecord(rootId)
      return patchRecord(rootId, clean)
    },

    /** Drop one task's record (a task that was reset or removed). */
    clearRecord(rootId) {
      if (typeof rootId !== 'string' || rootId.length === 0) return
      records.delete(rootId)
    },
  }
}
