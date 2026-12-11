/*
 * Antigravity planner mode — parsing agy's stream-json output.
 *
 * `agy --output-format stream-json` writes NDJSON: one JSON object per line, with
 * an `event` discriminator. This module turns that stream into the one thing the
 * plugin needs from it — the final `result` — while keeping enough of the raw
 * text to report a CLI that answered in an older format.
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

/** How much of one `text_delta` the live activity keeps. */
const MAX_ACTIVITY_TEXT = 160

/**
 * A stateful NDJSON reader for one `agy` invocation.
 *
 * Feed it the whole stdout with `push()` once the process exits, then call
 * `finish()`. Chunk boundaries are arbitrary — `push` may be handed half a line,
 * three lines, or a line split mid-UTF-8 — so the incomplete tail is carried
 * across calls rather than parsed. The one live fact kept from `step_update`
 * is the latest activity line
 * (`activity()` / `onActivity`), so the orchestration panel can show *what agy
 * is doing right now* instead of spinning for minutes on a high-effort call.
 *
 * @param options - `{ onParseError }` reports a line that was not JSON, which is
 *   how a CLI that answered in an older format is recognised.
 * @param options.expectStructured - whether the caller passed `--json-schema`.
 *   A `response` that happens to be JSON is only unwrapped when it is: an
 *   unstructured consult that answers `{"ok":true}` must return that text, not
 *   an empty answer with the object moved into `structured`.
 * @param options.onActivity - called for every `step_update`, with the latest
 *   activity reduced to `{ index?, state?, type?, text? }`.
 */
export function createStreamParser(options = {}) {
  const onParseError = typeof options.onParseError === 'function' ? options.onParseError : undefined
  const expectStructured = options.expectStructured === true
  const onActivity = typeof options.onActivity === 'function' ? options.onActivity : undefined

  /** Incomplete trailing line, carried between `push` calls. */
  let pending = ''
  /** Whether any line carried an `event` field, i.e. this really is stream-json. */
  let streamSeen = false
  /** The final `result` payload, normalised. */
  let result
  /** `conversation_id` carried by the first `init` event, as a resume fallback. */
  let initConversation
  /** How many tools the CLI exposed at startup (FEAT-05 doctor, observed free). */
  let initToolsCount
  /** Diagnostics carried out of `error` events. */
  const errors = []
  /** Non-stream output, kept whole for the legacy/plain fallback. */
  let raw = ''
  /** The newest `step_update`, reduced to what the panel shows. */
  let activity

  const handleEvent = (object) => {
    // The `result` event usually repeats the id, but a CLI build that omits it
    // leaves the conversation unresumable unless `init` is remembered.
    if (object.event === 'init') {
      if (initConversation === undefined
        && typeof object.conversation_id === 'string'
        && object.conversation_id.length > 0) {
        initConversation = object.conversation_id
      }
      if (initToolsCount === undefined && Array.isArray(object.init?.tools)) {
        initToolsCount = object.init.tools.length
      }
      return
    }
    if (object.event === 'result') {
      // An empty id on `result` is as good as a missing one: fall back to what
      // `init` carried rather than storing an unusable conversation id.
      const resultConversation = typeof object.conversation_id === 'string' && object.conversation_id.length > 0
        ? object.conversation_id
        : initConversation
      result = normaliseResult(
        object.result ?? object,
        resultConversation,
        { expectStructured },
      )
      return
    }
    if (object.event === 'step_update') {
      // The panel only needs one line per step change. `text_delta` is the
      // incremental model output, so retaining the whole stream here would turn
      // a long answer into the panel's most expensive field.
      const step = object.step_update
      if (step === null || typeof step !== 'object') return
      const delta = typeof step.text_delta === 'string' ? step.text_delta.replace(/\s+/g, ' ').trim() : ''
      activity = {
        ...typeof step.step_index === 'number' ? { index: step.step_index } : {},
        ...typeof step.state === 'string' ? { state: step.state } : {},
        ...typeof step.step_type === 'string' ? { type: step.step_type } : {},
        ...delta.length === 0 ? {} : { text: delta.length > MAX_ACTIVITY_TEXT ? `${delta.slice(0, MAX_ACTIVITY_TEXT)}…` : delta },
      }
      onActivity?.(activity)
      return
    }
    if (object.event === 'error') {
      errors.push(typeof object.message === 'string' ? object.message : JSON.stringify(object))
    }
  }

  /**
   * Accept one chunk of stdout.
   * @param text - whatever the collected stdout reader returned.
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
        result ??= normaliseResult(object, object.conversation_id, { expectStructured })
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
          result = normaliseResult(document, document.conversation_id, { expectStructured })
        }
      } catch {
        // Genuinely prose, not a JSON document; `raw` is the answer.
      }
    }
    return {
      streamSeen,
      result,
      errors: errors.length > 0 ? errors : undefined,
      raw: raw.length > 0 ? raw : undefined,
      activity,
      ...initToolsCount === undefined ? {} : { initToolsCount },
    }
  }

  return { push, finish, activity: () => activity }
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
 * @param options.expectStructured - only unwrap a JSON `response` when the call
 *   asked for structured output. Otherwise the text is the answer, and clearing
 *   it would hand `agy_consult` an empty result for a perfectly good reply.
 */
export function normaliseResult(payload, fallbackConversation, options = {}) {
  if (payload === null || typeof payload !== 'object') return undefined
  const expectStructured = options.expectStructured === true
  const conversationId = typeof payload.conversation_id === 'string' && payload.conversation_id.length > 0
    ? payload.conversation_id
    : (typeof fallbackConversation === 'string' && fallbackConversation.length > 0 ? fallbackConversation : undefined)

  let structured = payload.structured_output
  let response = typeof payload.response === 'string' ? payload.response : ''
  // A schema-shaped object stringified into `response` still counts as
  // structured — but only when the call actually asked for a schema. Without
  // one, a JSON answer is prose, and moving it out of `response` loses it.
  if (expectStructured && structured === undefined && response.trim().startsWith('{')) {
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

/** The four counters the plugin keeps, read from one raw `usage` payload. */
export function usageCounters(usage) {
  if (usage === null || typeof usage !== 'object') return undefined
  const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  return {
    input: number(usage.input_tokens),
    output: number(usage.output_tokens),
    // The CLI has spelled the cached-read count a few ways across versions.
    cached: number(usage.cache_read_tokens ?? usage.cache_read_input_tokens ?? usage.cached_tokens),
    thinking: number(usage.thinking_tokens),
  }
}

/** Turn the four counters back into the payload shape `agy` reports. */
function usagePayload(counters) {
  return {
    input_tokens: counters.input,
    output_tokens: counters.output,
    cache_read_tokens: counters.cached,
    thinking_tokens: counters.thinking,
  }
}

/**
 * This call's own share of a usage payload.
 *
 * A resumed conversation (`--conversation`) reports the **whole conversation's**
 * cumulative usage in `result.usage` on current CLI builds, while a single
 * `step_update` carries only that step's increment. Adding the cumulative total
 * to a running total therefore counts earlier calls again — the task footer,
 * the day buckets and the soft-budget check were all inflated (V1-FIX-06).
 *
 * The caller passes the counters it recorded the last time it counted this
 * conversation; the difference is what belongs to this call. Anything that
 * looks like a reset (a missing watermark, a smaller number than before) is
 * treated as a fresh conversation and counted in full, because over-reporting
 * a reset is recoverable while under-reporting a real call is not.
 *
 * @param usage - the raw usage payload from this call.
 * @param previous - `{ input, output, cached, thinking }` already counted for
 *   the same conversation, if any.
 * @returns the raw-shaped payload for this call alone, or `usage` unchanged.
 */
export function netUsage(usage, previous) {
  const counters = usageCounters(usage)
  if (counters === undefined) return usage
  const prior = previous !== null && typeof previous === 'object' ? previous : undefined
  if (prior === undefined) return usage
  const fields = ['input', 'output', 'cached', 'thinking']
  const reset = fields.some((field) => {
    const before = typeof prior[field] === 'number' && Number.isFinite(prior[field]) ? prior[field] : 0
    return counters[field] < before
  })
  if (reset) return usage
  const delta = {}
  for (const field of fields) {
    const before = typeof prior[field] === 'number' && Number.isFinite(prior[field]) ? prior[field] : 0
    delta[field] = Math.max(0, counters[field] - before)
  }
  return usagePayload(delta)
}
