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
import { MAX_PLAN_HISTORY, normalizeFindings, snapshotGate } from './orchestration-store.js'

/** How many events at the tail of the log are inspected. */
export const MAX_EVENT_TAIL = 800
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

/** Tools that change the workspace, so an unreviewed call dirties the gate. */
const MUTATING_TOOLS = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor', 'bash', 'pwsh', 'terminal_send'])

/** Argument fields worth showing as a step's one-line brief, best first. */
const BRIEF_FIELDS = ['prompt', 'work', 'requirements', 'command', 'description', 'file_path', 'path', 'pattern', 'query', 'url']

/** Read the newest events of one session, tolerating either reader. */
export function readSessionEvents(session, limit = MAX_EVENT_TAIL) {
  if (session === undefined || session === null) return []
  try {
    if (typeof session.eventAt === 'function' && typeof session.seq === 'number') {
      const end = session.seq
      const from = Number.isFinite(limit) ? Math.max(0, end - limit) : 0
      const events = []
      for (let seq = from; seq < end; seq += 1) {
        const event = session.eventAt(seq)
        if (event !== undefined && event !== null) events.push(event)
      }
      return events
    }
  } catch {
    // Fall through to the snapshot reader.
  }
  try {
    return typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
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
  const windowEvents = startIndex >= 0 ? events.slice(startIndex) : events
  let ended = false
  if (startIndex >= 0) {
    for (const event of windowEvents) {
      if (event?.type === 'turn/end' && (turn === undefined || event.data?.turn === turn)) {
        ended = true
        break
      }
    }
  }
  return {
    events: windowEvents,
    ...(typeof turn === 'number' ? { turn } : {}),
    open: typeof turn === 'number' && !ended,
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
 * same lines the model read.
 *
 * @param rawText - the tool result text.
 */
export function parseReviewText(rawText) {
  const lines = String(rawText ?? '').split(/\r?\n/)
  // The rendered text may open with a preflight line (`✓ pnpm test in 3.2s`)
  // before the verdict header. Anchoring on line 0 made every preflight-bearing
  // review unparseable, which silently dropped the verdict from the event-log
  // fallback. Find the header wherever it sits, then read the rest after it.
  const headIndex = lines.findIndex(line => /^agy review:\s*(?:PASS|FAIL)\b/i.test(line))
  const head = lines[headIndex === -1 ? 0 : headIndex] ?? ''
  let verdict
  let round
  if (/^agy review:\s*PASS with notes/i.test(head)) verdict = 'pass_with_notes'
  else if (/^agy review:\s*PASS\b/i.test(head)) verdict = 'pass'
  else if (/^agy review:\s*FAIL\b/i.test(head)) verdict = 'fail'
  const roundMatch = /\(round (\d+)\)/.exec(head)
  if (roundMatch !== null) round = Number(roundMatch[1])

  const findings = []
  const summaryLines = []
  let current
  let seenFinding = false
  let foot = ''
  for (let index = (headIndex === -1 ? 0 : headIndex) + 1; index < lines.length; index += 1) {
    const line = lines[index]
    const findingMatch = /^- \[(blocker|major|minor|nit)\]\s+(.+)$/i.exec(line)
    if (findingMatch !== null) {
      seenFinding = true
      current = { severity: findingMatch[1].toLowerCase(), problem: findingMatch[2].trim() }
      findings.push(current)
      continue
    }
    const fixMatch = /^\s+fix:\s+(.+)$/i.exec(line)
    if (fixMatch !== null) {
      if (current !== undefined) current.fix = fixMatch[1].trim()
      continue
    }
    if (/^scope:\s+/i.test(line)) {
      foot = line.trim()
      continue
    }
    if (/^Fix every blocker and major/i.test(line)) continue
    // A soft-budget warning is appended below the verdict, not part of the
    // review prose: folding it into the summary would show it as agy's words.
    if (/^⚠\s*agy budget warning:/i.test(line)) continue
    if (!seenFinding && line.trim().length > 0) summaryLines.push(line.trim())
  }
  // `renderReview` appends the location as `- [major] problem (file:12)`;
  // a finding whose location carries no line still parses as `- [minor] problem (file.js)`.
  // A trailing parenthetical only counts as a location when it looks like a
  // path and (for the line form) ends in `:digits` — otherwise it is prose
  // such as `- [minor] Missing check (edge case)` and stays in the problem.
  const looksLikePath = token => /^\S+$/.test(token) && (token.includes('/') || token.includes('\\') || /\.[A-Za-z0-9]{1,10}(?::\d+)?$/.test(token))
  for (const finding of findings) {
    const located = /^(.*)\s\(([^()]+?)(?::(\d+))?\)$/.exec(finding.problem)
    if (located === null) continue
    if (located[3] === undefined && !looksLikePath(located[2])) continue
    finding.problem = located[1]
    finding.file = located[2]
    if (located[3] !== undefined) finding.line = Number(located[3])
  }
  return {
    ...verdict === undefined ? {} : { verdict },
    head,
    summary: summaryLines.join(' '),
    findings,
    ...foot.length === 0 ? {} : { foot },
    ...round === undefined ? {} : { round },
  }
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
    reviews.push({
      verdict: parsed.verdict === 'fail' ? 'fail' : 'pass',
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
  const blocking = lastReview?.verdict === 'fail'
    ? normalizeFindings((lastReview.findings ?? []).filter(finding => finding.severity === 'blocker' || finding.severity === 'major'))
    : []
  // A fail without a blocking finding still locks the gate; say so rather than
  // showing an empty list that looks like a pass.
  const unresolved = lastReview?.verdict !== 'fail'
    ? []
    : blocking.length > 0
      ? blocking
      : [{ severity: 'major', problem: 'agy reported a failure without naming a finding' }]
  let rounds = 0
  for (let index = reviews.length - 1; index >= 0; index -= 1) {
    if (reviews[index].verdict !== 'fail') break
    rounds += 1
  }
  return {
    state: unresolved.length > 0 ? 'fail' : dirty ? 'dirty' : 'clean',
    dirty: dirty ? 1 : 0,
    cwds: [],
    epoch: 0,
    rounds,
    stalled: false,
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
 * @param input.conversation - the task's reusable agy conversation, if any.
 * @param input.now - clock override for tests.
 */
export function buildOrchestrationSnapshot(input = {}) {
  const events = Array.isArray(input.events) ? input.events : []
  const record = input.record
  const defaults = input.defaults ?? { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 } }
  const window = latestTurnWindow(events)
  const derived = { calls: false, reviews: false, plan: false, gate: false }

  let calls = Array.isArray(record?.calls) ? record.calls : []
  if (calls.length === 0) {
    calls = callsFromEvents(events, { turnOpen: window.open })
    derived.calls = calls.length > 0
  }

  let reviews = Array.isArray(record?.reviews) ? record.reviews : []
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

  let gate = normalizeGate(record?.gate, { maxRounds: input.maxRounds, requireReview: effectiveRequireReview })
  if (gate === undefined) {
    gate = gateFromEvents(events, { maxRounds: input.maxRounds, requireReview: effectiveRequireReview })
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

  return {
    sessionId: input.sessionId,
    active: input.preset === 'agy',
    ...typeof input.preset === 'string' ? { preset: input.preset } : {},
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
    ...review === undefined ? {} : { review },
    ...reviewHistory.length === 0 ? {} : { reviewHistory },
    ...gate === undefined ? {} : { gate },
    ...calls.length === 0 ? {} : { calls },
    ...usage === undefined ? {} : { usage },
    ...costGuard === undefined ? {} : { costGuard },
    budget,
    derived,
    updatedAt: typeof input.now === 'number' ? input.now : Date.now(),
  }
}
