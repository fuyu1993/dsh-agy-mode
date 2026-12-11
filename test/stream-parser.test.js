import test from 'node:test'
import assert from 'node:assert/strict'

import { createStreamParser, netUsage, normaliseResult, usageCounters } from '../stream-parser.js'

// Every sample below is captured output from `agy` 1.5.18 on this machine, not
// an invented shape: an event format is exactly the kind of thing that drifts,
// so the tests pin what the CLI actually emitted.
const INIT = '{"event":"init","conversation_id":"abc-123","init":{"cwd":"/tmp","tools":["view_file"]}}'
const STEP_USER = '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"user_input"}}'
// A step update carries no result; it is here so line reassembly is tested on real output.
const STEP_TEXT = '{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"ok"}}'
const STEP_DONE = '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"\\n","duration_seconds":2.47,"usage":{"input_tokens":11444,"output_tokens":32,"thinking_tokens":27,"cache_read_tokens":0,"total_tokens":11476}}}'
const RESULT = '{"event":"result","result":{"conversation_id":"abc-123","status":"SUCCESS","response":"ok\\n","duration_seconds":2.5014,"num_turns":1,"usage":{"input_tokens":11444,"output_tokens":32,"thinking_tokens":27,"cache_read_tokens":0,"total_tokens":11476}}}'
// The --json-schema shape, which is what `agy_review` depends on.
const RESULT_SCHEMA = '{"event":"result","result":{"conversation_id":"xyz","status":"SUCCESS","response":"{\\"word\\":\\"hello\\"}\\n","duration_seconds":8.695,"num_turns":2,"structured_output":{"word":"hello"},"usage":{"input_tokens":13685,"output_tokens":356}}}'

test('the stream parser reassembles lines split across arbitrary chunk boundaries', () => {
  const stream = [INIT, STEP_USER, STEP_TEXT, STEP_DONE, RESULT].join('\n') + '\n'
  // 37 is coprime with the line lengths on purpose, so every chunk boundary
  // lands somewhere different in the JSON.
  for (const size of [1, 7, 37, 4096, stream.length]) {
    const parser = createStreamParser()
    for (let i = 0; i < stream.length; i += size) parser.push(stream.slice(i, i + size))
    const out = parser.finish()
    assert.equal(out.streamSeen, true, `size ${size}`)
    assert.equal(out.result?.conversationId, 'abc-123', `size ${size}`)
    assert.equal(out.result?.response, 'ok\n', `size ${size}`)
  }
})

test('a stream ended by an unterminated final line still yields the result', () => {
  // The last line of a real stream often carries no trailing newline; dropping
  // it would silently lose the result event.
  const parser = createStreamParser()
  parser.push(`${INIT}\n${RESULT}`)
  assert.equal(parser.finish().result?.status, 'SUCCESS')
})

test('the --json-schema result is unwrapped as structured output', () => {
  const parser = createStreamParser()
  parser.push(`${RESULT_SCHEMA}\n`)
  const out = parser.finish()
  assert.deepEqual(out.result.structured, { word: 'hello' })
  assert.equal(out.result.durationMs, 8695)
  assert.equal(out.result.numTurns, 2)
})

test('structured output stringified into response is still recognised', () => {
  // A CLI that honours the schema but reports it as prose would otherwise hand
  // agy_review a string where it expects findings.
  const normalised = normaliseResult(
    { status: 'SUCCESS', response: '{"verdict":"pass"}' },
    undefined,
    { expectStructured: true },
  )
  assert.deepEqual(normalised.structured, { verdict: 'pass' })
  assert.equal(normalised.response, '')
})

test('an unstructured JSON answer stays text instead of being unwrapped', () => {
  // Without `--json-schema`, `{"ok":true}` is the answer. Unwrapping it used to
  // blank the response, so `agy_consult` returned an empty text.
  const parser = createStreamParser()
  parser.push('{"event":"result","result":{"status":"SUCCESS","response":"{\\"ok\\":true}"}}\n')
  const out = parser.finish()
  assert.equal(out.result.response, '{"ok":true}')
  assert.equal(out.result.structured, undefined)
})

test('a result without conversation_id falls back to the init event', () => {
  // The id is what lets a follow-up resume instead of re-exploring the repo.
  const parser = createStreamParser()
  parser.push([
    '{"event":"init","conversation_id":"init-77"}',
    '{"event":"init","conversation_id":"init-ignored"}',
    '{"event":"result","result":{"status":"SUCCESS","response":"ok"}}',
  ].join('\n') + '\n')
  assert.equal(parser.finish().result?.conversationId, 'init-77')
})

test('a legacy single-object response is normalised, not mistaken for a stream', () => {
  const parser = createStreamParser()
  parser.push('{"conversation_id":"c1","status":"SUCCESS","response":"pong","duration_seconds":3.29,"usage":{"input_tokens":10}}')
  const out = parser.finish()
  assert.equal(out.streamSeen, false)
  assert.equal(out.result.response, 'pong')
  assert.equal(out.result.conversationId, 'c1')
})

test('plain text output is preserved for the fallback instead of vanishing', () => {
  const parser = createStreamParser()
  parser.push('just prose\nno json here\n')
  const out = parser.finish()
  assert.equal(out.streamSeen, false)
  assert.equal(out.result, undefined)
  assert.match(out.raw, /just prose/)
})

test('step updates expose one live activity line instead of accumulating the stream', () => {
  const seen = []
  const parser = createStreamParser({ onActivity: activity => seen.push(activity) })
  parser.push(`${STEP_TEXT}\n`)
  // The parser never consumes the stream: the runtime drains it in chunks, so a
  // second push of a later step must replace the activity rather than append.
  parser.push(`${STEP_DONE}\n`)
  const latest = parser.activity()
  assert.equal(latest.index, 1)
  assert.equal(latest.state, 'DONE')
  assert.equal(latest.type, 'agent_response')
  // A whitespace-only delta carries no activity text; the step facts stand alone.
  assert.equal(latest.text, undefined)
  assert.equal(seen.length, 2)
  assert.equal(seen[0].text, 'ok')
  assert.deepEqual(seen[1], latest)
  assert.deepEqual(parser.finish().activity, latest)
})

test('a step update text delta is flattened and clipped', () => {
  const delta = `line one\nline two ${'x'.repeat(400)}`
  const parser = createStreamParser()
  parser.push(`${JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'tool_call', text_delta: delta } })}\n`)
  const activity = parser.activity()
  assert.equal(activity.index, 2)
  assert.equal(activity.type, 'tool_call')
  assert.ok(!activity.text.includes('\n'))
  assert.ok(activity.text.length <= 161)
  assert.match(activity.text, /…$/)
})

test('the init event reports how many tools the CLI exposed', () => {
  const parser = createStreamParser()
  parser.push([
    '{"event":"init","conversation_id":"c1","init":{"cwd":"/tmp","tools":["view_file","bash","search"]}}',
    '{"event":"result","result":{"status":"SUCCESS","response":"ok"}}',
  ].join('\n') + '\n')
  const out = parser.finish()
  assert.equal(out.initToolsCount, 3)
})

test('usage counters read the documented fields and their aliases', () => {
  assert.deepEqual(
    usageCounters({ input_tokens: 1, output_tokens: 2, cache_read_tokens: 3, thinking_tokens: 4 }),
    { input: 1, output: 2, cached: 3, thinking: 4 },
  )
  // Older/newer builds spelled the cached-read count differently.
  assert.equal(usageCounters({ cache_read_input_tokens: 7 }).cached, 7)
  assert.equal(usageCounters({ cached_tokens: 8 }).cached, 8)
  assert.equal(usageCounters(undefined), undefined)
})

test('netUsage keeps only what one resumed call added (V1-FIX-06)', () => {
  // Shape measured on agy 1.5.28: the continuation reports the conversation
  // total, while the plugin has already counted the earlier calls.
  const cumulative = { input_tokens: 29624, output_tokens: 1647, cache_read_tokens: 18732, thinking_tokens: 300 }
  const previous = { input: 15604, output: 1420, cached: 10352, thinking: 200 }
  assert.deepEqual(netUsage(cumulative, previous), {
    input_tokens: 14020, output_tokens: 227, cache_read_tokens: 8380, thinking_tokens: 100,
  })
  // No watermark: the whole payload is this call's (a cold start).
  assert.equal(netUsage(cumulative, undefined), cumulative)
  // A reset (the new total is smaller) is counted in full instead of going
  // negative: over-reporting a reset is recoverable, losing real spend is not.
  assert.deepEqual(netUsage({ input_tokens: 10, output_tokens: 1 }, previous), { input_tokens: 10, output_tokens: 1 })
  // A payload with no usage at all passes through untouched.
  assert.equal(netUsage(undefined, previous), undefined)
})
