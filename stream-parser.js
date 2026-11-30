/*
 * Antigravity planner mode — parsing agy's stream-json output.
 *
 * `agy --output-format stream-json` writes NDJSON: one JSON object per line, with
 * an `event` discriminator. That is the only format that lets a dashboard show
 * progress while a call is still running, and it is what this module turns into
 * something the rest of the plugin can use.
 *
 * Everything here is pure and dependency-free, like `config-model.js`, so
 * `node --test` covers it without a DSH installation — which matters, because
 * the shapes below were measured rather than documented, and measured shapes are
 * exactly the kind that drift.
 *
 * The three event kinds observed from agy 1.5.18:
 *
 *   {"event":"init","conversation_id":"…","init":{"cwd":"…","tools":[…]}}
 *   {"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE",
 *     "step_type":"agent_response","text_delta":"ok"}}
 *   {"event":"result","result":{"status":"SUCCESS","response":"ok\n",
 *     "duration_seconds":2.5,"num_turns":1,"usage":{…}}}
 *
 * @module dsh-agy-mode/stream-parser
 */

/** Bytes of non-stream output kept for the fallback path. */
const RAW_FALLBACK_LIMIT = 4 * 1024 * 1024

/** Console lines retained per call; a runaway step must not grow this without bound. */
const CONSOLE_LINE_LIMIT = 200

/** Characters retained per console line. */
const CONSOLE_LINE_CHARS = 400

/**
 * A stateful NDJSON reader for one `agy` invocation.
 *
 * Feed it bytes with `push()` as they arrive, call `finish()` once the process
 * exits, then read `result`. Chunk boundaries are arbitrary — `push` may be
 * handed half a line, three lines, or a line split mid-UTF-8 — so the incomplete
 * tail is carried across calls rather than parsed.
 *
 * @param options - `{ onConsoleLine }` receives progress lines as they are
 *   recognised, which is what makes the dashboard live.
 */
export function createStreamParser(options = {}) {
  const onConsoleLine = typeof options.onConsoleLine === 'function' ? options.onConsoleLine : undefined
  const onParseError = typeof options.onParseError === 'function' ? options.onParseError : undefined

  /** Incomplete trailing line, carried between `push` calls. */
  let pending = ''
  /** Whether any line carried an `event` field, i.e. this really is stream-json. */
  let streamSeen = false
  /** The final `result` payload, normalised. */
  let result
  /** Diagnostics carried out of `error` events. */
  const errors = []
  /** Non-stream output, kept whole for the legacy/plain fallback. */
  let raw = ''
  /** Whether any incremental read reported a gap. */
  let lossy = false
  /** Console lines, capped. */
  const consoleLines = []
  /** Live counters, for the "still running" panel. */
  let sawDelta = false
  /** Per-step text fragments waiting for a newline or completion. */
  const deltaBuffers = new Map()

  const remember = (line) => {
    consoleLines.push(line)
    // Trim from the front: the tail is what a reader wants.
    if (consoleLines.length > CONSOLE_LINE_LIMIT) consoleLines.splice(0, consoleLines.length - CONSOLE_LINE_LIMIT)
  }

  const emit = (line) => {
    remember(line)
    if (onConsoleLine !== undefined) onConsoleLine(line)
  }

  const clip = value => (value.length > CONSOLE_LINE_CHARS ? `${value.slice(0, CONSOLE_LINE_CHARS)}…` : value)

  /** Turn one `step_update` into a console line, coalescing text deltas. */
  const handleStep = (step) => {
    if (step === null || typeof step !== 'object') return
    const index = typeof step.step_index === 'number' ? step.step_index : undefined
    const type = typeof step.step_type === 'string' ? step.step_type : undefined
    const state = typeof step.state === 'string' ? step.state : undefined
    const delta = typeof step.text_delta === 'string' ? step.text_delta : undefined

    if (delta !== undefined && delta.length > 0) {
      sawDelta = true
      // Text deltas are the model's own prose. Emitting one line per token would
      // flood the panel, so fragments are buffered per step and flushed on a
      // newline, a substantial length, or completion — dropping them would lose
      // output that never happens to contain a newline.
      const key = index ?? 0
      const pending = (deltaBuffers.get(key) ?? '') + delta
      if (pending.includes('\n') || pending.length >= 80) {
        emit(clip(`[step ${key} · ${type ?? 'text'}] ${pending.trim()}`))
        deltaBuffers.delete(key)
      } else {
        deltaBuffers.set(key, pending)
      }
      // A step that is finishing flushes immediately: waiting for `finish()` would
      // hold its last words back until the whole run ended.
      if (state !== 'DONE') return
    }
    // A step finishing flushes whatever it had buffered.
    if (state === 'DONE') {
      const key = index ?? 0
      const rest = deltaBuffers.get(key)
      if (rest !== undefined && rest.trim().length > 0) {
        emit(clip(`[step ${key} · ${type ?? 'text'}] ${rest.trim()}`))
        deltaBuffers.delete(key)
      }
    }
    // A state transition is worth a line; a bare DONE for a text step is not.
    if (state === 'ACTIVE' && type !== undefined && type !== 'agent_response') {
      emit(`[step ${index ?? '?'} · ${type}] started`)
    }
  }

  const handleEvent = (object) => {
    if (object.event === 'init') {
      const id = typeof object.conversation_id === 'string' ? object.conversation_id : undefined
      if (id !== undefined && id.length > 0) emit(`[init] conversation ${id}`)
      return
    }
    if (object.event === 'step_update') {
      handleStep(object.step_update)
      return
    }
    if (object.event === 'result') {
      result = normaliseResult(object.result ?? object, object.conversation_id)
      return
    }
    if (object.event === 'error') {
      const text = typeof object.message === 'string' ? object.message : JSON.stringify(object)
      errors.push(text)
      emit(`[error] ${clip(text)}`)
    }
  }

  /**
   * Accept one chunk of stdout.
   * @param text - whatever `readFrom` returned for this offset window.
   */
  const push = (text) => {
    if (typeof text !== 'string' || text.length === 0) return
    pending += text
    // Parse every complete line; the last fragment stays buffered.
    let index = pending.indexOf('\n')
    while (index !== -1) {
      const line = pending.slice(0, index).trim()
      pending = pending.slice(index + 1)
      if (line.length > 0) consume(line)
      index = pending.indexOf('\n')
    }
    // `raw` is appended by `consume` only. Appending the whole chunk here as well
    // would duplicate every line, and turn a multi-line legacy JSON document into
    // invalid JSON on the second pass.
  }

  /** Parse one complete line, or keep it as raw fallback text. */
  const consume = (line) => {
    let object
    try {
      object = JSON.parse(line)
    } catch (error) {
      onParseError?.(error, line)
      // Not JSON: it belongs to the plain-text fallback, not the stream.
      if (!streamSeen && raw.length < RAW_FALLBACK_LIMIT) raw += `${line}\n`
      return
    }
    if (object !== null && typeof object === 'object' && typeof object.event === 'string') {
      streamSeen = true
      handleEvent(object)
      return
    }
    // Valid JSON but not an event: an older `--output-format json` payload.
    if (!streamSeen) {
      if (raw.length < RAW_FALLBACK_LIMIT) raw += `${line}\n`
      if (object !== null && typeof object === 'object') {
        // A whole JSON document may arrive as one line; normalise it now so the
        // caller does not have to special-case the legacy format.
        result ??= normaliseResult(object, object.conversation_id)
      }
    }
  }

  /**
   * Close the parser and report what it saw.
   *
   * A trailing fragment without a newline is parsed here: the last line of a
   * stream is often unterminated, and dropping it would lose the `result` event.
   */
  const finish = () => {
    const tail = pending.trim()
    pending = ''
    if (tail.length > 0) consume(tail)
    // A legacy `--output-format json` document is often pretty-printed, so it is
    // not JSON line by line. Once the stream is known not to be event-based, the
    // whole buffer is worth one parse attempt.
    if (!streamSeen && result === undefined && raw.trim().length > 0) {
      try {
        const document = JSON.parse(raw)
        if (document !== null && typeof document === 'object' && typeof document.event !== 'string') {
          result = normaliseResult(document, document.conversation_id)
        }
      } catch {
        // Genuinely prose, not a JSON document; `raw` is the answer.
      }
    }
    // Anything still buffered belongs to a step that never completed.
    for (const [index, rest] of deltaBuffers) {
      if (rest.trim().length > 0) emit(clip(`[step ${index}] ${rest.trim()}`))
    }
    deltaBuffers.clear()
    return {
      streamSeen,
      result,
      errors: errors.length > 0 ? errors : undefined,
      raw: raw.length > 0 ? raw : undefined,
      lossy,
      consoleLines: [...consoleLines],
      sawDelta,
    }
  }

  return {
    push,
    finish,
    /** Record that an incremental read skipped bytes (a slow consumer fell behind). */
    markLossy: () => { lossy = true },
    /** Console lines so far, for a mid-flight dashboard read. */
    lines: () => [...consoleLines],
  }
}

/**
 * Normalise one agy result payload, whether it came from a `result` event or a
 * whole `--output-format json` document.
 *
 * `--json-schema` output lands in `structured_output`; older CLIs may put the
 * schema-conforming object in `response` as a JSON string instead, so that case
 * is unwrapped rather than reported as prose.
 *
 * @param payload - the result body.
 * @param fallbackConversation - `conversation_id` from an enclosing `init` event.
 */
export function normaliseResult(payload, fallbackConversation) {
  if (payload === null || typeof payload !== 'object') return undefined
  const conversationId = typeof payload.conversation_id === 'string' && payload.conversation_id.length > 0
    ? payload.conversation_id
    : (typeof fallbackConversation === 'string' && fallbackConversation.length > 0 ? fallbackConversation : undefined)

  let structured = payload.structured_output
  let response = typeof payload.response === 'string' ? payload.response : ''
  // A schema-shaped object stringified into `response` still counts as structured.
  if (structured === undefined && response.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(response)
      if (parsed !== null && typeof parsed === 'object') {
        structured = parsed
        response = ''
      }
    } catch {
      // Prose that happens to start with a brace; leave it alone.
    }
  }

  return {
    status: typeof payload.status === 'string' ? payload.status : undefined,
    response,
    structured: structured === null || typeof structured !== 'object' ? undefined : structured,
    conversationId,
    numTurns: typeof payload.num_turns === 'number' ? payload.num_turns : undefined,
    durationMs: typeof payload.duration_seconds === 'number' ? Math.round(payload.duration_seconds * 1000) : undefined,
    usage: payload.usage === null || typeof payload.usage !== 'object' ? undefined : payload.usage,
  }
}

/**
 * Parse `agy -p '/usage' --output-format json`.
 *
 * Measured shape: `.command.data.groups[]`, each with `name`, a `description`
 * naming its models, and `buckets[]` carrying `remaining_fraction` (0–1),
 * `window` (`weekly` / `5h`) and `reset_time` (ISO UTC).
 *
 * @param text - the CLI's stdout.
 * @returns `{ groups, description }`, or `undefined` when nothing usable parsed.
 */
export function parseQuota(text) {
  if (typeof text !== 'string' || text.trim().length === 0) return undefined
  let document
  try {
    document = JSON.parse(text)
  } catch {
    return parseQuotaTable(text)
  }
  const data = document?.command?.data
  // A CLI that dropped the `command` envelope still carries the groups somewhere.
  const holder = data ?? document
  const groups = Array.isArray(holder?.groups) ? holder.groups : undefined
  if (groups === undefined) return parseQuotaTable(text)

  const parsed = groups.map((group) => {
    const buckets = Array.isArray(group?.buckets) ? group.buckets : []
    return {
      name: typeof group?.name === 'string' ? group.name : 'Models',
      detail: typeof group?.description === 'string' ? group.description : undefined,
      buckets: buckets.map((bucket) => {
        const resetTime = typeof bucket?.reset_time === 'string' ? bucket.reset_time : undefined
        return {
          id: typeof bucket?.id === 'string' ? bucket.id : undefined,
          name: typeof bucket?.name === 'string' ? bucket.name : undefined,
          window: typeof bucket?.window === 'string' ? bucket.window : undefined,
          // Clamp: a CLI that reports 1.0000001 must not draw a bar past its track.
          remaining: typeof bucket?.remaining_fraction === 'number'
            ? Math.max(0, Math.min(1, bucket.remaining_fraction))
            : undefined,
          resetTime,
          // Formatted here rather than in the view: a reset time is data, and a
          // consumer that forgets to convert it shows a UTC instant to someone
          // who was promised Beijing time.
          beijing: formatBeijing(resetTime),
        }
      }).filter(bucket => bucket.remaining !== undefined || bucket.resetTime !== undefined),
    }
  }).filter(group => group.buckets.length > 0)

  if (parsed.length === 0) return parseQuotaTable(text)
  return {
    description: typeof holder?.description === 'string' ? holder.description : undefined,
    groups: parsed,
  }
}

/**
 * Parse the tab-separated form, which `agy -p '/usage'` prints without `--json`.
 *
 * Four columns: group, bucket name, percentage with a `%` sign, reset time. Used
 * as a fallback so an older CLI that ignores `--output-format json` still fills
 * the panel rather than leaving it blank.
 *
 * @param text - the CLI's stdout.
 */
export function parseQuotaTable(text) {
  const groups = new Map()
  for (const line of text.split('\n')) {
    const cells = line.split('\t').map(cell => cell.trim())
    if (cells.length < 4) continue
    const [groupName, bucketName, percentText, resetText] = cells
    const percent = Number.parseInt(percentText.replace('%', ''), 10)
    if (!Number.isFinite(percent)) continue
    if (!groups.has(groupName)) groups.set(groupName, [])
    groups.get(groupName).push({
      name: bucketName,
      window: /five\s*hour/i.test(bucketName) ? '5h' : (/weekly/i.test(bucketName) ? 'weekly' : undefined),
      remaining: Math.max(0, Math.min(1, percent / 100)),
      resetTime: resetText,
      beijing: formatBeijing(resetText),
    })
  }
  if (groups.size === 0) return undefined
  return {
    groups: [...groups].map(([name, buckets]) => ({ name, buckets })),
  }
}

/**
 * Format a reset instant in Beijing time, deterministically.
 *
 * The host's own timezone is not consulted on purpose: a dashboard that renders
 * differently depending on where DSH runs is a dashboard two people cannot
 * discuss. UTC+8 has no daylight saving, so the offset is a constant.
 *
 * `agy` reports an unused window's reset as the Unix epoch rather than omitting
 * it; that placeholder becomes an em dash instead of 1970.
 *
 * @param iso - the CLI's `reset_time`.
 * @returns `YYYY-MM-DD HH:mm (UTC+8)`, or `undefined` when unusable.
 */
export function formatBeijing(iso) {
  if (typeof iso !== 'string' || iso.length === 0) return undefined
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return undefined
  // Epoch sentinel: agy uses it for a window that has not been touched.
  if (ms <= 0) return undefined
  const shifted = new Date(ms + 8 * 60 * 60 * 1000)
  const pad = value => String(value).padStart(2, '0')
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())} `
    + `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())} (UTC+8)`
}

/**
 * Describe one quota bucket the way the panel shows it.
 * @param bucket - a bucket from `parseQuota`.
 */
export function describeBucket(bucket) {
  const remaining = bucket?.remaining
  const percent = typeof remaining === 'number' ? Math.round(remaining * 100) : undefined
  const window = bucket?.window === 'weekly' ? '周' : (bucket?.window === '5h' ? '5 小时' : (bucket?.name ?? ''))
  return {
    window,
    percent,
    reset: formatBeijing(bucket?.resetTime),
    // Low headroom is the actionable state; the panel colours by this.
    level: percent === undefined ? 'unknown' : (percent <= 20 ? 'low' : (percent <= 50 ? 'mid' : 'ok')),
  }
}
