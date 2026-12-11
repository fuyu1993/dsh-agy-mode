import test from 'node:test'
import assert from 'node:assert/strict'

import { createStreamParser, normaliseResult } from '../stream-parser.js'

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
