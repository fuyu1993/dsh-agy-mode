/*
 * Antigravity planner mode — the orchestration snapshot.
 *
 * The sidebar panel asks one question: *how is this task being orchestrated?*
 * The answer is assembled here from two sources that answer differently:
 *
 *   - the in-memory record (`orchestration-store.js`), written by the preset
 *     runtime while the task runs: exact models, durations, tokens, gate state;
 *   - the session's own event log, which outlives a DSH restart: tool calls,
 *     review verdicts and the plan agy produced.
 *
 * The record wins whenever it exists, because only it knows things the event log
 * never carries (which tier a call used, how long agy took, the live gate). The
 * event log is the fallback, and every field derived from it says so through the
 * `derived` flags, so the panel can be honest about what it is showing.
 *
 * Everything here is pure: events in, payload out. That is what lets a test
 * replay a whole task timeline without a running DSH.
 *
 * @module dsh-agy-mode/orchestration-snapshot
 */

import { effectiveTier, evaluateCostGuard } from './config-model.js'
import { buildPlanDag, normalizeDagRecord } from './planner/dag.js'
import { mergeHistoryIntoRecord } from './orchestration-history.js'
import { parseReviewTextCore } from './review-parser.js'
import {
  MAX_PLAN_HISTORY,
  normalizeFindings,
  normalizeRepoPolicy,
  reviveGate,
  snapshotGate,
} from './orchestration-store.js'
import { MUTATING_TOOLS } from './shared.js'

/** How many events at the tail of the log are inspected. */
export const MAX_EVENT_TAIL = 800
/** How far back a tail window may widen to include the newest turn's start. */
export const MAX_EVENT_LOOKBACK = 8 * MAX_EVENT_TAIL
/** How many steps the panel lists. */
export const MAX_STEPS = 24
/** How many calls the event-derived trail keeps. */
export const MAX_DERIVED_CALLS = 40
/** How many review rounds the event-derived trail keeps. */
export const MAX_DERIVED_REVIEWS = 24
/** How many review rounds the panel offers as a trail. */
export const MAX_REVIEW_HISTORY = 10
/** How many findings a single review keeps. */
export const MAX_REVIEW_FINDINGS = 12
/** Longest plan text derived from the event log. */
export const MAX_DERIVED_PLAN_CHARS = 12_000
/** How many checklist entries the panel lists. */
export const MAX_TODOS = 20

/** Argument fields worth showing as a step's one-line brief, best first. */
const BRIEF_FIELDS = ['prompt', 'work', 'requirements', 'command', 'description', 'file_path', 'path', 'pattern', 'query', 'url']

/**
 * Read the newest events of one session, tolerating either reader.
 *
 * V1.1.1-FIX-11: the window is tail-truncated to `limit` on both readers (the
 * snapshot fallback used to return the whole log). When that tail contains no
 * `turn/start` — a turn longer than the window — the read looks back, up to
 * MAX_EVENT_LOOKBACK events, for the newest turn start and widens the window to
 * include it. Without that the turn window could not tell an open turn from a
 * closed one, and the step list and call list disagreed about the same missing
 * result. If the log has no turn start in that range the plain tail is returned.
 */
export function readSessionEvents(session, limit = MAX_EVENT_TAIL) {
  if (session === undefined || session === null) return []
  const tail = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : MAX_EVENT_TAIL
  if (tail === 0) return []
  const hasTurnStart = events => events.some(event => event?.type === 'turn/start')
  try {
    if (typeof session.eventAt === 'function' && typeof session.seq === 'number') {
      const end = session.seq
      const readFrom = (from) => {
        const events = []
        for (let seq = from; seq < end; seq += 1) {
          const event = session.eventAt(seq)
          if (event !== undefined && event !== null) events.push(event)
        }
        return events
      }
      const from = Math.max(0, end - tail)
      const events = readFrom(from)
      if (!hasTurnStart(events)) {
        const floor = Math.max(0, end - MAX_EVENT_LOOKBACK)
        for (let seq = from - 1; seq >= floor; seq -= 1) {
          if (session.eventAt(seq)?.type === 'turn/start') return readFrom(seq)
        }
      }
      return events
    }
  } catch {
    // Fall through to the snapshot reader.
  }
  try {
    if (typeof session.snapshotEvents !== 'function') return []
    const all = session.snapshotEvents()
    if (!Array.isArray(all)) return []
    if (all.length <= tail) return all
    const from = all.length - tail
    const window = all.slice(from)
    if (!hasTurnStart(window)) {
      const floor = Math.max(0, all.length - MAX_EVENT_LOOKBACK)
      for (let index = from - 1; index >= floor; index -= 1) {
        if (all[index]?.type === 'turn/start') return all.slice(index)
      }
    }
    return window
  } catch {
    return []
  }
}

/** One flat line of text, clipped. */
function oneLine(value, limit = 160) {
  if (typeof value !== 'string') return ''
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/** The text content of one finished tool-result message. */
export function toolResultText(message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  const chunks = []
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string') chunks.push(part.text)
  }
  return chunks.join('\n')
}

/** Parse a tool call's JSON arguments, tolerating an absent or broken value. */
export function parseToolArguments(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return undefined
  try {
    const parsed = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * The newest turn's window, and whether it is still open.
 * @param events - the session's events, oldest first.
 */
export function latestTurnWindow(events) {
  let startIndex = -1
  let turn
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index]?.type === 'turn/start') {
      startIndex = index
      turn = events[index].data?.turn
      break
    }
  }
  if (startIndex < 0) {
    // V1.1.1-FIX-11: no turn/start in the window. `open` cannot be established,
    // so report the window as closed as well — `buildSteps` and
    // `callsFromEvents` then agree (both treat an unanswered call as canceled)
    // instead of one showing ACTIVE and the other canceled. A long open turn
    // normally gets its start from `readSessionEvents`' bounded lookback.
    return { events, open: false, ended: true }
  }
  const windowEvents = events.slice(startIndex)
  let ended = false
  for (const event of windowEvents) {
    if (event?.type === 'turn/end' && (turn === undefined || event.data?.turn === turn)) {
      ended = true
      break
    }
  }
  return {
    events: windowEvents,
    ...(typeof turn === 'number' ? { turn } : {}),
    open: !ended,
    ended,
  }
}

/**
 * The task's newest checklist, from the event log.
 *
 * DSH writes the whole list on every `todo/write`, so the last one is the
 * current one. Kept because the panel is about how the work is organised: who
 * judges, what is planned, and what the executor says remains.
 *
 * @param events - the session's events, oldest first.
 */
export function todosFromEvents(events) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'todo/write') continue
    const raw = event.data?.todos
    if (!Array.isArray(raw)) return undefined
    const todos = []
    for (const item of raw.slice(0, MAX_TODOS)) {
      const content = oneLine(item?.content, 300)
      if (content.length === 0) continue
      const status = item?.status === 'completed'
        ? 'completed'
        : item?.status === 'in_progress'
          ? 'in_progress'
          : 'pending'
      todos.push({ content, status })
    }
    return todos.length === 0 ? undefined : todos
  }
  return undefined
}

/** Whether a tool name belongs to agy's judgement half rather than the executor. */
export function seatOfTool(name) {
  return name === 'agy_consult' || name === 'agy_review' ? 'planner' : 'executor'
}

/** The tier an `agy_consult` call used, from its mode. */
export function tierOfConsult(args) {
  const mode = typeof args?.mode === 'string' ? args.mode : 'plan'
  if (mode === 'quick') return 'consult'
  if (mode === 'review') return 'review'
  return 'plan'
}

/** One step's one-line summary, from its arguments. */
export function briefOfArguments(name, args) {
  if (args === null || typeof args !== 'object') return ''
  const preferred = name === 'agy_review' ? ['work', 'requirements', 'evidence'] : BRIEF_FIELDS
  for (const field of preferred) {
    const value = args[field]
    if (typeof value === 'string' && value.trim().length > 0) return oneLine(value, 140)
  }
  return ''
}

/**
 * Build the step flow of one turn.
 *
 * A call without a result is ACTIVE while its turn is open and CANCELED once the
 * turn has ended — the distinction matters in the panel, where a step that never
 * answered is not the same as one still running.
 *
 * @param windowEvents - the latest turn's events.
 * @param options.turnEnded - whether the turn has closed.
 */
export function buildSteps(windowEvents, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.trunc(options.limit)) : MAX_STEPS
  const calls = []
  const results = new Map()
  for (let index = 0; index < windowEvents.length; index += 1) {
    const event = windowEvents[index]
    if (event?.type === 'tool/call') {
      const data = event.data
      if (typeof data?.callId !== 'string' || typeof data?.name !== 'string') continue
      calls.push({
        seq: typeof event.seq === 'number' ? event.seq : index,
        callId: data.callId,
        tool: data.name,
        args: data.arguments,
        ...typeof event.time === 'number' ? { startedAt: event.time } : {},
      })
    } else if (event?.type === 'tool/result') {
      const callId = event.data?.message?.toolCallId
      if (typeof callId === 'string') results.set(callId, event)
    }
  }
  const steps = calls.map((call) => {
    const result = results.get(call.callId)
    const failed = result?.data?.message?.isError === true
    const state = result === undefined
      ? (options.turnEnded === true ? 'CANCELED' : 'ACTIVE')
      : failed
        ? 'ERROR'
        : 'DONE'
    const args = parseToolArguments(call.args)
    return {
      id: `${call.seq}:${call.callId}`,
      seat: seatOfTool(call.tool),
      tool: call.tool,
      brief: briefOfArguments(call.tool, args),
      state,
      ...call.startedAt === undefined ? {} : { startedAt: call.startedAt },
      ...typeof result?.time === 'number' ? { endedAt: result.time } : {},
      ...failed ? { detail: oneLine(toolResultText(result.data?.message), 400) } : {},
    }
  })
  return steps.slice(-limit)
}

/**
 * Parse `agy_review`'s rendered text back into verdict, summary and findings.
 *
 * The renderer is the only shape the event log keeps: the structured value is
 * replaced by its text before it is persisted, so a restarted panel reads the
 * same lines the model read. The parsing itself lives in `review-parser.js`
 * because the chat tool card needs the same rules and its copy had already
 * drifted (CHORE-01); the server variant is the one that moves a trailing
 * `(file:line)` into `file`/`line`.
 *
 * @param rawText - the tool result text.
 */
export function parseReviewText(rawText) {
  return parseReviewTextCore(rawText, { extractLocation: true })
}

/**
 * Derive the agy call trail from the event log.
 *
 * Shaped like the runtime record's `calls`, but honest about its limits: only
 * the arguments carry the model, so an unset model means "the tier's default",
 * not "no model".
 *
 * @param events - the session's events, oldest first.
 * @param options.turnOpen - whether the newest turn is still running; a call
 *   without a result outside an open turn was canceled, not still running.
 */
export function callsFromEvents(events, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.trunc(options.limit)) : MAX_DERIVED_CALLS
  const open = new Map()
  // Tool name per open call, kept beside the entry: a review-mode `agy_consult`
  // shares tier/mode with `agy_review`, so only the name tells them apart when
  // deciding whose result text may be parsed for a verdict.
  const toolNames = new Map()
  const calls = []
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]
    if (event?.type === 'tool/call') {
      const data = event.data
      if (typeof data?.callId !== 'string' || typeof data?.name !== 'string') continue
      if (data.name !== 'agy_consult' && data.name !== 'agy_review') continue
      const args = parseToolArguments(data.arguments)
      const tier = data.name === 'agy_review' ? 'review' : tierOfConsult(args)
      const entry = {
        id: data.callId,
        tier,
        mode: data.name === 'agy_review' ? 'review' : (typeof args?.mode === 'string' ? args.mode : 'plan'),
        ...typeof args?.model === 'string' && args.model.length > 0 ? { model: args.model } : {},
        ...typeof args?.effort === 'string' && args.effort.length > 0 ? { effort: args.effort } : {},
        brief: briefOfArguments(data.name, args),
        state: 'running',
        ...typeof event.time === 'number' ? { startedAt: event.time } : {},
        derived: true,
      }
      open.set(data.callId, entry)
      toolNames.set(data.callId, data.name)
      calls.push(entry)
      continue
    }
    if (event?.type !== 'tool/result') continue
    const callId = event.data?.message?.toolCallId
    const entry = typeof callId === 'string' ? open.get(callId) : undefined
    if (entry === undefined) continue
    open.delete(callId)
    const toolName = toolNames.get(callId)
    toolNames.delete(callId)
    const failed = event.data?.message?.isError === true
    entry.state = failed ? 'error' : 'done'
    if (typeof event.time === 'number') {
      entry.endedAt = event.time
      if (typeof entry.startedAt === 'number') entry.ms = Math.max(0, event.time - entry.startedAt)
    }
    if (failed) {
      const detail = oneLine(toolResultText(event.data?.message), 600)
      if (detail.length > 0) entry.error = detail
    } else if (entry.mode === 'review' && toolName === 'agy_review') {
      // Only the review tool's own verdict counts: a review-mode consult can
      // quote review-shaped prose that is not a verdict.
      const parsed = parseReviewText(toolResultText(event.data?.message))
      if (parsed.verdict !== undefined) entry.verdict = parsed.verdict
      if (parsed.partial === true) entry.partial = true
    }
  }
  if (options.turnOpen !== true) {
    for (const call of calls) {
      if (call.state === 'running') call.state = 'canceled'
    }
  }
  return calls.slice(-limit)
}

/**
 * Derive the review trail from the event log.
 * @param events - the session's events, oldest first.
 */
export function reviewsFromEvents(events, options = {}) {
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.trunc(options.limit)) : MAX_DERIVED_REVIEWS
  const calls = new Map()
  const reviews = []
  for (const event of events) {
    if (event?.type === 'tool/call') {
      const data = event.data
      if (data?.name !== 'agy_review' || typeof data.callId !== 'string') continue
      calls.set(data.callId, {
        args: parseToolArguments(data.arguments),
        ...typeof event.time === 'number' ? { at: event.time } : {},
      })
      continue
    }
    if (event?.type !== 'tool/result') continue
    const callId = event.data?.message?.toolCallId
    if (typeof callId !== 'string' || !calls.has(callId)) continue
    const call = calls.get(callId)
    calls.delete(callId)
    if (event.data?.message?.isError === true) continue
    const parsed = parseReviewText(toolResultText(event.data?.message))
    if (parsed.verdict === undefined) continue
    // A PARTIAL REVIEW notice means the diff was clipped: the gate stayed shut
    // (V1.1.1-FIX-05), so the derived trail must not read it as a pass either.
    const partial = parsed.partial === true
    reviews.push({
      verdict: partial ? 'fail' : parsed.verdict === 'fail' ? 'fail' : parsed.verdict === 'stale' ? 'stale' : 'pass',
      ...partial ? { partial: true } : {},
      ...parsed.verdict === 'stale' ? { stale: true } : {},
      ...parsed.verdict === 'pass_with_notes' ? { notes: true } : {},
      ...typeof event.time === 'number' ? { at: event.time } : {},
      ...parsed.summary.length === 0 ? {} : { summary: oneLine(parsed.summary, 800) },
      findings: normalizeFindings(parsed.findings, MAX_REVIEW_FINDINGS),
      ...parsed.round === undefined ? {} : { round: parsed.round },
      ...typeof call.args?.scope === 'string' ? { scope: call.args.scope } : {},
      derived: true,
    })
  }
  return annotateReviewCycles(reviews).slice(-limit)
}

/**
 * Backfill `(cycle, round)` onto every review, oldest first.
 *
 * A review's `round` counts attempts inside one acceptance cycle; the cycle
 * numbers those rounds task-wide (1 = first acceptance round). Runtime
 * records carry both. Event-log derivations often lack `round` (passes never
 * printed one) and never carry `cycle`, and live records written before this
 * field existed lack `cycle` too — so sequential derivation fills every gap:
 * a pass closes the cycle, and a `round` restarting at 1 also opens a new
 * one. Explicit numbers always win and resync the cursors.
 * @param reviews - review entries, oldest first (not mutated).
 * @returns new entries with numeric `cycle` and `round`.
 */
export function annotateReviewCycles(reviews) {
  if (!Array.isArray(reviews) || reviews.length === 0) return []
  let cycle = 1
  let attempt = 0
  const out = []
  let prevWasPass = false
  let first = true
  for (const review of reviews) {
    const verdict = review?.verdict
    const hasCycle = typeof review?.cycle === 'number' && review.cycle >= 1
    const hasRound = typeof review?.round === 'number' && review.round >= 1
    const restarts = hasRound && review.round === 1 && !first
    if (hasCycle) {
      cycle = Math.trunc(review.cycle)
      attempt = hasRound ? Math.trunc(review.round) : attempt + 1
    } else if (prevWasPass || restarts) {
      cycle += 1
      attempt = hasRound ? Math.trunc(review.round) : 1
    } else {
      attempt = hasRound ? Math.trunc(review.round) : attempt + 1
    }
    if (attempt < 1) attempt = 1
    out.push({ ...review, cycle, round: attempt })
    prevWasPass = verdict === 'pass'
    first = false
  }
  return out
}

/**
 * Recover task-level token usage from the event log's newest `agy so far:` line.
 *
 * The in-memory record carries exact usage; after a restart only the cost
 * footer that rode along with each answer survives. That footer is the
 * cumulative total (`N call(s), X in (Y% cached), Z out[, T thinking]`), so
 * the newest one is the task total. Scale suffixes (k/M) are approximated —
 * the hit rate derives from the cached/input pair, which survives scaling.
 *
 * The footer's `X in` is the *uncached* input, and `Y% cached` is
 * `cached / (input + cached)` (V1-FIX-05), so the cached count comes back as
 * `input * Y / (100 - Y)`. A footer written by a build that used the old
 * `cached / input` formula therefore parses high; the estimate is only used
 * for the restored total, and every live call carries exact numbers.
 * @param events - the session's events, oldest first.
 */
export function usageFromEvents(events) {
  if (!Array.isArray(events) || events.length === 0) return undefined
  let names = new Map()
  let latest
  const scale = (raw, suffix) => {
    const value = Number.parseFloat(raw)
    if (!Number.isFinite(value)) return 0
    if (suffix === 'k' || suffix === 'K') return Math.round(value * 1_000)
    if (suffix === 'M' || suffix === 'm') return Math.round(value * 1_000_000)
    return Math.round(value)
  }
  const pattern = /agy so far:\s*(\d+(?:\.\d+)?)([kKMm]?)\s+(?:call\(s\)|calls?)\s*,\s*(\d+(?:\.\d+)?)([kKMm]?)\s+in(?:\s*\((\d+)%\s*cached\))?\s*,\s*(\d+(?:\.\d+)?)([kKMm]?)\s+out(?:\s*,\s*(\d+(?:\.\d+)?)([kKMm]?)\s+thinking)?/i
  const parseCostLine = (text) => {
    const match = pattern.exec(String(text ?? ''))
    if (match === null) return undefined
    const input = scale(match[3], match[4])
    const share = match[5] === undefined ? undefined : Math.min(99, Math.max(0, Number.parseInt(match[5], 10)))
    return {
      calls: scale(match[1], match[2]),
      input,
      output: scale(match[6], match[7]),
      cached: share === undefined ? 0 : Math.round((input * share) / (100 - share)),
      thinking: match[8] === undefined ? 0 : scale(match[8], match[9]),
    }
  }
  for (const event of events) {
    if (event?.type === 'tool/call') {
      const data = event.data
      if (typeof data?.callId === 'string' && typeof data?.name === 'string') names.set(data.callId, data.name)
      continue
    }
    if (event?.type !== 'tool/result') continue
    const callId = event.data?.message?.toolCallId
    const name = typeof callId === 'string' ? names.get(callId) : undefined
    if (name !== 'agy_consult' && name !== 'agy_review') continue
    if (event.data?.message?.isError === true) continue
    const parsed = parseCostLine(toolResultText(event.data?.message))
    if (parsed !== undefined) latest = parsed
  }
  return latest
}

/**
 * Every plan agy produced, from the event log, oldest first.
 *
 * Only a plan-mode consultation counts: a `quick` answer or a prose critique is
 * not the task's plan, and showing one as if it were would misrepresent what agy
 * told the agent to do. FEAT-10 keeps the trail so a mid-task decision change is
 * visible rather than silently overwritten.
 */
export function planHistoryFromEvents(events, limit = MAX_PLAN_HISTORY) {
  const names = new Map()
  const plans = []
  for (const event of events) {
    if (event?.type === 'tool/call') {
      const data = event.data
      if (typeof data?.callId === 'string' && typeof data?.name === 'string') {
        names.set(data.callId, { name: data.name, args: parseToolArguments(data.arguments) })
      }
      continue
    }
    if (event?.type !== 'tool/result') continue
    const callId = event.data?.message?.toolCallId
    const call = typeof callId === 'string' ? names.get(callId) : undefined
    if (call === undefined || call.name !== 'agy_consult') continue
    if (event.data?.message?.isError === true) continue
    const mode = typeof call.args?.mode === 'string' ? call.args.mode : 'plan'
    if (mode !== 'plan') continue
    // The cost footer is accounting, not part of the plan.
    const text = toolResultText(event.data?.message)
      .split(/\r?\n/)
      .filter(line => !/^agy so far:/i.test(line) && !/^⚠\s*agy budget warning:/i.test(line))
      .join('\n')
      .trim()
    if (text.length === 0) continue
    plans.push({
      text: text.length > MAX_DERIVED_PLAN_CHARS ? `${text.slice(0, MAX_DERIVED_PLAN_CHARS)}\n…[truncated]` : text,
      ...typeof event.time === 'number' ? { at: event.time } : {},
      ...typeof call.args?.model === 'string' && call.args.model.length > 0 ? { model: call.args.model } : {},
      derived: true,
    })
  }
  const capped = plans.slice(-Math.max(1, limit))
  const offset = plans.length - capped.length
  return capped.map((plan, index) => ({ ...plan, version: offset + index + 1 }))
}

/** The newest plan agy produced, from the event log. */
export function planFromEvents(events) {
  const history = planHistoryFromEvents(events)
  return history[history.length - 1]
}

/**
 * Derive the gate from the event log.
 *
 * Weaker than the runtime gate by construction: it can tell that something
 * changed after the last review, not whether the change was real (a read-only
 * shell command looks like an edit here). The panel labels it derived for that
 * reason. When the in-memory record exists, its gate is used instead.
 *
 * @param events - the session's events, oldest first.
 */
export function gateFromEvents(events, options = {}) {
  const reviews = reviewsFromEvents(events)
  // Correlate calls with results: a mutating call whose result reports failure
  // changed nothing, so it must not dirty the gate. A call with no result in
  // the log at all still counts (its outcome is simply unknown).
  const failedCalls = new Set()
  for (const event of events) {
    if (event?.type !== 'tool/result') continue
    if (event.data?.message?.isError !== true) continue
    const callId = event.data?.message?.toolCallId
    if (typeof callId === 'string') failedCalls.add(callId)
  }
  let lastMutationAt
  for (const event of events) {
    if (event?.type !== 'tool/call') continue
    if (!MUTATING_TOOLS.has(event.data?.name)) continue
    if (typeof event.data?.callId === 'string' && failedCalls.has(event.data.callId)) continue
    if (typeof event.time !== 'number') continue
    if (lastMutationAt === undefined || event.time > lastMutationAt) lastMutationAt = event.time
  }
  const lastReview = reviews[reviews.length - 1]
  // Nothing has happened worth a gate: a fresh task is not "passed", and a
  // derived "clean" would read as a review verdict nobody issued.
  if (lastMutationAt === undefined && lastReview === undefined) return undefined
  const dirty = lastMutationAt !== undefined
    && (lastReview === undefined || (typeof lastReview.at === 'number' && lastMutationAt > lastReview.at))
  // A stale pass is a pass that no longer covers the disk (V1.1.1-FIX-06): it
  // locks the gate exactly as a fail does, so a restart cannot read it as clean.
  const stale = lastReview?.verdict === 'stale'
  const blocking = lastReview?.verdict === 'fail' || stale
    ? normalizeFindings((lastReview.findings ?? []).filter(finding => finding.severity === 'blocker' || finding.severity === 'major'))
    : []
  // A fail without a blocking finding still locks the gate; say so rather than
  // showing an empty list that looks like a pass.
  const unresolved = lastReview?.verdict !== 'fail' && !stale
    ? []
    : blocking.length > 0
      ? blocking
      : [{ severity: 'major', problem: stale
        ? 'the workspace changed while the review was running, so the pass does not cover that change'
        : 'agy reported a failure without naming a finding' }]
  let rounds = 0
  for (let index = reviews.length - 1; index >= 0; index -= 1) {
    if (reviews[index].verdict !== 'fail') break
    rounds += 1
  }
  return {
    state: stale ? 'stale' : unresolved.length > 0 ? 'fail' : dirty ? 'dirty' : 'clean',
    dirty: dirty ? 1 : 0,
    cwds: [],
    epoch: 0,
    rounds,
    stalled: false,
    ...stale ? { stale: true } : {},
    reviewing: 0,
    unresolved,
    ...typeof options.maxRounds === 'number' ? { maxRounds: options.maxRounds } : {},
    ...typeof options.requireReview === 'boolean' ? { requireReview: options.requireReview } : {},
    derived: true,
  }
}

/**
 * Accept either a live runtime gate or an already-published summary.
 *
 * The runtime publishes a summary; a caller assembling straight from a runtime
 * gate passes the live object. Both reach the payload, so both are normalized
 * the same way instead of making every consumer know which it received.
 */
export function normalizeGate(gate, options = {}) {
  if (gate === null || typeof gate !== 'object') return undefined
  const summary = typeof gate.state === 'string' ? gate : snapshotGate(gate, options)
  if (summary === undefined) return undefined
  return {
    ...summary,
    ...typeof options.maxRounds === 'number' && summary.maxRounds === undefined ? { maxRounds: options.maxRounds } : {},
    ...typeof options.requireReview === 'boolean' && summary.requireReview === undefined ? { requireReview: options.requireReview } : {},
  }
}

const CJK_CHAR = /[\u3400-\u9fff]/

/** Token set for one finding's problem text (ASCII words + individual CJK chars). */
function problemTokens(value) {
  const text = String(value ?? '').toLowerCase()
  const tokens = new Set()
  for (const match of text.matchAll(/[a-z0-9]+/g)) tokens.add(match[0])
  for (const char of text) {
    if (CJK_CHAR.test(char)) tokens.add(char)
  }
  return tokens
}

/** Jaccard similarity of two token sets, 0 when either is empty. */
function similarity(left, right) {
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const token of left) {
    if (right.has(token)) shared += 1
  }
  return shared / (left.size + right.size - shared)
}

/**
 * Whether two findings describe the same defect.
 *
 * A finding is re-worded between rounds but keeps its file and usually its line,
 * so the stable signal is "same file, close line, overlapping description". A
 * pure text match misses a rewording; a pure line match misses a moved defect.
 * @param prev - the earlier finding.
 * @param curr - the later one.
 */
export function findingsMatch(prev, curr) {
  const file = value => (typeof value?.file === 'string' ? value.file.trim().replace(/\\/g, '/') : '')
  if (file(prev) !== file(curr)) return false
  const lineGap = typeof prev?.line === 'number' && typeof curr?.line === 'number'
    ? Math.abs(prev.line - curr.line)
    : undefined
  const score = similarity(problemTokens(prev?.problem), problemTokens(curr?.problem))
  if (lineGap !== undefined && lineGap <= 5) return score >= 0.35
  return score >= 0.6
}

/**
 * Tag each review's findings as new or persisted, and list what the round before
 * it raised and this one did not.
 *
 * Only reviews of the same acceptance cycle are compared: a `pass` opens a new
 * cycle, and carrying "resolved" across it would claim a fix that the new round
 * never judged.
 * @param reviews - review entries, oldest first, after cycle annotation.
 */
export function annotateFindingEvolution(reviews) {
  if (!Array.isArray(reviews) || reviews.length === 0) return []
  const out = []
  let previous
  for (const review of reviews) {
    const findings = Array.isArray(review?.findings) ? review.findings.map(finding => ({ ...finding })) : []
    let resolvedFindings
    if (previous !== undefined && previous.cycle === review?.cycle) {
      const used = new Set()
      for (const finding of findings) {
        let matched = -1
        for (let index = 0; index < previous.findings.length; index += 1) {
          if (used.has(index)) continue
          if (findingsMatch(previous.findings[index], finding)) {
            matched = index
            break
          }
        }
        if (matched >= 0) {
          used.add(matched)
          finding.evolution = 'persisted'
        } else {
          finding.evolution = 'new'
        }
      }
      resolvedFindings = previous.findings
        .filter((_, index) => !used.has(index))
        .map((finding) => {
          // A resolved entry is history, not a claim about this round: carrying
          // the old `new`/`persisted` tag would render both badges at once.
          const { evolution: _evolution, ...rest } = finding
          return rest
        })
        .slice(0, MAX_REVIEW_FINDINGS)
    }
    out.push({
      ...review,
      findings,
      ...resolvedFindings === undefined || resolvedFindings.length === 0 ? {} : { resolvedFindings },
    })
    previous = { cycle: review?.cycle, findings }
  }
  return out
}

/**
 * Build the three seat rows the panel shows.
 *
 * A seat is the tier's *effective* route plus where it came from, so "the panel
 * says gemini-4-hydrogen" is answerable when asked "because of what?" — the
 * session override, the plugin-page default, or the CLI's own choice.
 *
 * @param input.defaults - `readAllConfig()`'s answer.
 * @param input.routes - the task's `agy_routes` override, if any.
 * @param input.calls - the call trail, for the "last used" line.
 * @param input.live - the runtime's live marker, if any.
 */
export function buildSeats(input = {}) {
  const defaults = input.defaults ?? { tiers: {} }
  const routes = input.routes
  const calls = Array.isArray(input.calls) ? input.calls : []
  const live = input.live
  return ['plan', 'consult', 'review'].map((tier) => {
    const effective = effectiveTier(defaults, routes, tier)
    const specific = routes?.[tier]
    const fallback = tier === 'review' ? routes?.plan : undefined
    const sourceOf = (field) => {
      if (specific?.[field] !== undefined) return 'session'
      if (fallback?.[field] !== undefined) return 'session'
      const base = defaults?.tiers?.[tier]?.[field]
      return base === undefined ? 'cli' : 'default'
    }
    let last
    for (let index = calls.length - 1; index >= 0; index -= 1) {
      const call = calls[index]
      if (call?.tier !== tier) continue
      if (call.state === 'running') continue
      last = call
      break
    }
    return {
      tier,
      enabled: effective.enabled !== false,
      ...effective.model === undefined ? {} : { model: effective.model },
      ...effective.effort === undefined ? {} : { effort: effective.effort },
      modelSource: sourceOf('model'),
      effortSource: sourceOf('effort'),
      ...last === undefined
        ? {}
        : {
            lastUsed: {
              ...typeof last.model === 'string' ? { model: last.model } : {},
              ...typeof last.effort === 'string' ? { effort: last.effort } : {},
              ...typeof last.startedAt === 'number' ? { at: last.startedAt } : {},
            },
          },
      ...live?.status === 'running' && live.tier === tier ? { live: true } : {},
    }
  })
}

/**
 * The delegation budget in force for one task.
 * @param input.defaults - `readAllConfig()`'s delegation defaults.
 * @param input.override - the task's `agy_delegation_budget` override, if any.
 * @param input.liveChildren - subagent sessions currently alive under the root.
 */
export function resolveDelegation(input = {}) {
  const base = input.defaults ?? { allow: true, maxChildren: 2, maxDepth: 1 }
  // A cleared override arrives as `null` through the route; it means "no
  // override", not "an override with no fields".
  const override = input.override === null ? undefined : input.override
  const pick = (field, fallback) => (override?.[field] !== undefined ? override[field] : (base[field] ?? fallback))
  const maxChildren = pick('maxChildren', 2)
  const maxDepth = pick('maxDepth', 1)
  const allow = override?.allow !== undefined
    ? override.allow
    : (base.allow !== false && maxChildren > 0 && maxDepth > 0)
  return {
    allow,
    maxChildren,
    maxDepth,
    source: override === undefined ? 'default' : 'session',
    ...typeof input.liveChildren === 'number' ? { liveChildren: input.liveChildren } : {},
  }
}

/** Normalize persisted false-positive statistics for the panel snapshot. */
function normalizeFalsePositivesSnapshot(input) {
  if (input === undefined || input === null) return undefined
  const rawItems = Array.isArray(input)
    ? input
    : (Array.isArray(input.items) ? input.items : [])
  if (rawItems.length === 0) return undefined
  const items = []
  let total = 0
  for (const raw of rawItems) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue
    const key = typeof raw.key === 'string' && raw.key.length > 0 ? oneLine(raw.key, 120) : undefined
    const problem = oneLine(raw.problem, 400)
    if (key === undefined || problem.length === 0) continue
    const count = typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count > 0
      ? Math.max(1, Math.trunc(raw.count))
      : 1
    total += count
    const rubric = typeof raw.rubric === 'string' && raw.rubric.trim().length > 0
      ? oneLine(raw.rubric, 240)
      : undefined
    const item = {
      key,
      problem,
      count,
      ...typeof raw.file === 'string' && raw.file.length > 0 ? { file: oneLine(raw.file, 240) } : {},
      ...typeof raw.line === 'number' && Number.isFinite(raw.line) ? { line: Math.trunc(raw.line) } : {},
      ...typeof raw.severity === 'string' && raw.severity.length > 0 ? { severity: oneLine(raw.severity, 20) } : {},
      ...typeof raw.category === 'string' && raw.category.length > 0 ? { category: oneLine(raw.category, 40) } : {},
      ...rubric === undefined ? {} : { rubric },
      ...Array.isArray(raw.findingIds)
        ? { findingIds: raw.findingIds.filter(id => typeof id === 'string' && id.length > 0).slice(0, 20).map(id => oneLine(id, 64)) }
        : {},
      ...typeof raw.lastSeenAt === 'number' && Number.isFinite(raw.lastSeenAt) ? { lastSeenAt: raw.lastSeenAt } : {},
    }
    items.push(item)
    if (items.length >= 40) break
  }
  if (items.length === 0) return undefined
  const suggestions = items
    .filter(item => item.count >= 2 && typeof item.rubric === 'string' && item.rubric.length > 0)
    .map(item => ({
      key: item.key,
      problem: item.problem,
      count: item.count,
      rubric: item.rubric,
      ...item.category === undefined ? {} : { category: item.category },
      ...item.file === undefined ? {} : { file: item.file },
    }))
  return { total, items, suggestions }
}

/**
 * Assemble the panel payload.
 *
 * @param input.sessionId - the task root.
 * @param input.preset - the session's agent preset, when known.
 * @param input.events - the session's events, oldest first.
 * @param input.record - the shared in-memory record, when this process wrote one.
 * @param input.defaults - `readAllConfig()`'s answer.
 * @param input.routes - the task's route override.
 * @param input.budget - the task's delegation override.
 * @param input.liveChildren - live subagent sessions under the root.
 * @param input.maxRounds - the configured review round cap.
 * @param input.requireReview - whether the closing turn is policed.
 * @param input.active - whether agy is active for this session (ARCH-03/06).
 *   When omitted the snapshot reports inactive; it no longer infers activation
 *   from the retired `preset === 'agy'` rule.
 * @param input.activeSource - which rule decided activation (`session`,
 *   `preset-default`, `global-default`).
 * @param input.conversation - the task's reusable agy conversation, if any.
 * @param input.persistedGate - the gate the durable state kept, used only when
 *   the live record carries none (a panel opened before the preset remounted).
 * @param input.history - the compact call/review trail persisted beside the
 *   state file (OBS-03). It is merged with the live record before the event
 *   fallback: persisted metadata wins, the event log fills only what is still
 *   missing, and identical entries are de-duplicated.
 * @param input.now - clock override for tests.
 */
export function buildOrchestrationSnapshot(input = {}) {
  const events = Array.isArray(input.events) ? input.events : []
  const record = input.record
  const defaults = input.defaults ?? { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } }
  const window = latestTurnWindow(events)
  const derived = { calls: false, reviews: false, plan: false, gate: false }

  const recordCalls = Array.isArray(record?.calls) ? record.calls : []
  const recordReviews = Array.isArray(record?.reviews) ? record.reviews : []
  const merged = input.history !== undefined && input.history !== null && typeof input.history === 'object'
    ? mergeHistoryIntoRecord({ calls: recordCalls, reviews: recordReviews }, input.history, {
        maxCalls: MAX_DERIVED_CALLS,
        maxReviews: MAX_DERIVED_REVIEWS,
      })
    : { calls: recordCalls, reviews: recordReviews }
  let calls = merged.calls
  if (calls.length === 0) {
    calls = callsFromEvents(events, { turnOpen: window.open })
    derived.calls = calls.length > 0
  }

  let reviews = merged.reviews
  if (reviews.length === 0) {
    reviews = reviewsFromEvents(events)
    derived.reviews = reviews.length > 0
  }
  // Number cycles/rounds before slicing the trail: trimming first would
  // renumber the survivors as if they were the task's first reviews. Evolution
  // tags come after numbering, because it is the cycle that decides what may be
  // compared with what.
  reviews = annotateFindingEvolution(annotateReviewCycles(reviews))

  let planHistory = Array.isArray(record?.planHistory) ? record.planHistory.slice(-MAX_PLAN_HISTORY) : []
  if (planHistory.length === 0 && record?.plan !== undefined) planHistory = [record.plan]
  if (planHistory.length === 0) {
    planHistory = planHistoryFromEvents(events)
    derived.plan = planHistory.length > 0
  }
  const plan = planHistory[planHistory.length - 1]
  let dag
  if (record?.dag !== undefined && record?.dag !== null) {
    dag = normalizeDagRecord(record.dag)
  }
  if (dag === undefined && plan !== undefined && Array.isArray(plan.steps) && plan.steps.length > 0) {
    try {
      const built = normalizeDagRecord(buildPlanDag(plan, {
        planVersion: plan.version,
        ...typeof input.now === 'number' ? { now: input.now } : {},
      }))
      if (built !== undefined) dag = { ...built, derived: true }
    } catch {
      // An invalid legacy plan (cycle/unknown dependency) simply has no DAG view.
    }
  }

  // Review switched off must read as "closing gate off" even before the
  // runtime's next sync publishes it. An omitted input.requireReview (the
  // restarted-session path, where no record carries one) stays omitted
  // rather than collapsing to false.
  const reviewEnabled = effectiveTier(defaults, input.routes, 'review').enabled !== false
  const effectiveRequireReview = !reviewEnabled
    ? false
    : (typeof input.requireReview === 'boolean' ? input.requireReview : undefined)
  let usage = record?.usage
  if (usage === undefined) usage = usageFromEvents(events)
  // FEAT-09: a soft limit is a panel fact, computed from the same numbers the
  // footer shows. It never blocks a call.
  const costGuard = evaluateCostGuard(usage, defaults?.guardrails ?? {})

  const gateOptions = { maxRounds: input.maxRounds, requireReview: effectiveRequireReview }
  let gate = normalizeGate(record?.gate, gateOptions)
  if (gate === undefined && input.persistedGate !== undefined) {
    // V1-REL-01: the durable gate outlives the process. It is the runtime's own
    // verdict, not a re-derivation from the event log, so it carries no
    // `derived` badge.
    gate = normalizeGate(reviveGate(input.persistedGate), gateOptions)
  }
  if (gate === undefined) {
    gate = gateFromEvents(events, gateOptions)
    // A fallback that produced nothing is not a derived gate: claiming one made
    // a brand-new session show "来自会话日志" for a gate nobody ever issued.
    derived.gate = gate !== undefined
  }
  // A live record may still carry requireReview: true from before the tier
  // was switched off; the switch wins immediately, not at the next sync.
  if (!reviewEnabled && gate !== undefined && gate.requireReview !== false) {
    gate = { ...gate, requireReview: false }
  }

  const seats = buildSeats({
    defaults,
    routes: input.routes,
    calls,
    live: record?.live,
  })
  const todos = todosFromEvents(events)
  const budget = resolveDelegation({
    defaults: defaults.delegation,
    override: input.budget,
    liveChildren: input.liveChildren,
  })
  const reviewHistory = reviews.slice(-MAX_REVIEW_HISTORY)
  const review = reviewHistory[reviewHistory.length - 1]
  const falsePositives = normalizeFalsePositivesSnapshot(input.falsePositives)
  const active = typeof input.active === 'boolean' ? input.active : false
  const hasHistory = calls.length > 0
    || reviews.length > 0
    || plan !== undefined
    || planHistory.length > 0
    || dag !== undefined
    || falsePositives !== undefined
    || record?.gate !== undefined
    || input.persistedGate !== undefined
    || usage !== undefined
    || (record?.conversation !== undefined && record?.conversation !== null)

  return {
    sessionId: input.sessionId,
    active,
    ...typeof input.activeSource === 'string' ? { activeSource: input.activeSource } : {},
    ...typeof input.preset === 'string' ? { preset: input.preset } : {},
    // Whether any orchestration fact exists, so the client can tell "turned
    // off before doing anything" from "turned off after doing work": only the
    // former should hide the panel (ARCH-06).
    hasHistory,
    ...typeof window.turn === 'number' ? { turn: window.turn, turnOpen: window.open } : {},
    ...record?.live === undefined ? {} : { live: record.live },
    // The conversation is a control fact, not history: the panel shows how many
    // turns it holds and offers to drop it, so both come from the runtime record.
    ...record?.conversation === undefined || record?.conversation === null
      ? {}
      : { conversation: record.conversation },
    seats,
    steps: buildSteps(window.events, { turnEnded: window.ended }),
    ...todos === undefined ? {} : { todos },
    ...plan === undefined ? {} : { plan },
    ...planHistory.length === 0 ? {} : { planHistory },
    ...dag === undefined ? {} : { dag },
    ...review === undefined ? {} : { review },
    ...reviewHistory.length === 0 ? {} : { reviewHistory },
    ...gate === undefined ? {} : { gate },
    ...calls.length === 0 ? {} : { calls },
    ...usage === undefined ? {} : { usage },
    ...costGuard === undefined ? {} : { costGuard },
    budget,
    ...record?.repoPolicy === undefined || record?.repoPolicy === null
      ? {}
      : { repoPolicy: normalizeRepoPolicy(record.repoPolicy) },
    ...record?.pendingPreflight === undefined || record?.pendingPreflight === null
      ? {}
      : { pendingPreflight: record.pendingPreflight },
    ...record?.redaction === undefined || record?.redaction === null
      ? {}
      : { redaction: record.redaction },
    ...falsePositives === undefined ? {} : { falsePositives },
    derived,
    updatedAt: typeof input.now === 'number' ? input.now : Date.now(),
  }
}
