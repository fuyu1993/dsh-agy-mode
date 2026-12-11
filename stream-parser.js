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

/**
 * A stateful NDJSON reader for one `agy` invocation.
 *
 * Feed it the whole stdout with `push()` once the process exits, then call
 * `finish()`. Chunk boundaries are arbitrary — `push` may be handed half a line,
 * three lines, or a line split mid-UTF-8 — so the incomplete tail is carried
 * across calls rather than parsed. A live console used to be built from
 * `step_update` events as they arrived; nothing consumes it since the runtime
 * dashboard was removed, so the stream is read once and only its result is kept.
 *
 * @param options - `{ onParseError }` reports a line that was not JSON, which is
 *   how a CLI that answered in an older format is recognised.
 * @param options.expectStructured - whether the caller passed `--json-schema`.
 *   A `response` that happens to be JSON is only unwrapped when it is: an
 *   unstructured consult that answers `{"ok":true}` must return that text, not
 *   an empty answer with the object moved into `structured`.
 */
export function createStreamParser(options = {}) {
  const onParseError = typeof options.onParseError === 'function' ? options.onParseError : undefined
  const expectStructured = options.expectStructured === true

  /** Incomplete trailing line, carried between `push` calls. */
  let pending = ''
  /** Whether any line carried an `event` field, i.e. this really is stream-json. */
  let streamSeen = false
  /** The final `result` payload, normalised. */
  let result
  /** `conversation_id` carried by the first `init` event, as a resume fallback. */
  let initConversation
  /** Diagnostics carried out of `error` events. */
  const errors = []
  /** Non-stream output, kept whole for the legacy/plain fallback. */
  let raw = ''

  const handleEvent = (object) => {
    // The `result` event usually repeats the id, but a CLI build that omits it
    // leaves the conversation unresumable unless `init` is remembered.
    if (object.event === 'init') {
      if (initConversation === undefined
        && typeof object.conversation_id === 'string'
        && object.conversation_id.length > 0) {
        initConversation = object.conversation_id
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
    }
  }

  return { push, finish }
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
