import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createStreamParser,
  normaliseResult,
  parseQuota,
  parseQuotaTable,
  formatBeijing,
  describeBucket,
} from '../stream-parser.js'

// Every sample below is captured output from `agy` 1.5.18 on this machine, not
// an invented shape: an event format is exactly the kind of thing that drifts,
// so the tests pin what the CLI actually emitted.
const INIT = '{"event":"init","conversation_id":"abc-123","init":{"cwd":"/tmp","tools":["view_file"]}}'
const STEP_USER = '{"event":"step_update","step_update":{"step_index":1,"state":"DONE","step_type":"user_input"}}'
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
    const lines = []
    const parser = createStreamParser({ onConsoleLine: line => lines.push(line) })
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
  const normalised = normaliseResult({ status: 'SUCCESS', response: '{"verdict":"pass"}' })
  assert.deepEqual(normalised.structured, { verdict: 'pass' })
  assert.equal(normalised.response, '')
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

test('console lines are capped so a runaway step cannot grow the panel without bound', () => {
  const parser = createStreamParser()
  for (let i = 0; i < 500; i += 1) {
    parser.push(`{"event":"step_update","step_update":{"step_index":${i},"state":"ACTIVE","step_type":"tool_call"}}\n`)
  }
  const out = parser.finish()
  assert.equal(out.consoleLines.length, 200)
  // The tail is what a reader wants, so trimming happens at the front.
  assert.match(out.consoleLines[199], /step 499/)
})

test('a lossy read is reported rather than silently truncating history', () => {
  const parser = createStreamParser()
  parser.markLossy()
  parser.push(`${INIT}\n${RESULT}\n`)
  assert.equal(parser.finish().lossy, true)
})

test('quota parses from the real JSON envelope', () => {
  const json = JSON.stringify({
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            description: 'Models within this group: Gemini 4 Neon, Gemini 4 Hydrogen',
            buckets: [
              { id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.8749285340309143, reset_time: '2026-12-03T07:17:15Z' },
              { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.8286942839622498, reset_time: '2026-11-27T10:42:24Z' },
            ],
          },
        ],
      },
    },
  })
  const quota = parseQuota(json)
  assert.equal(quota.groups.length, 1)
  assert.equal(quota.groups[0].name, 'Gemini Models')
  assert.match(quota.groups[0].detail, /Gemini 4 Hydrogen/)
  assert.equal(quota.groups[0].buckets[0].remaining, 0.8749285340309143)
})

test('quota falls back to the tab-separated form an older CLI prints', () => {
  const table = [
    'Gemini Models\tWeekly Limit Remaining\t88%\t2026-12-03T07:17:15Z',
    'Gemini Models\tFive Hour Limit Remaining\t83%\t2026-11-27T10:42:24Z',
    'Claude and GPT models\tWeekly Limit Remaining\t55%\t2026-12-03T01:00:54Z',
  ].join('\n')
  const quota = parseQuotaTable(table)
  assert.equal(quota.groups.length, 2)
  assert.equal(quota.groups[0].buckets[0].remaining, 0.88)
  assert.equal(quota.groups[1].buckets[0].window, 'weekly')
  // parseQuota must reach the same place when handed the text form.
  assert.equal(parseQuota(table).groups.length, 2)
})

test('an out-of-range fraction is clamped rather than drawn past its track', () => {
  const parser = createStreamParser()
  parser.push('{"event":"result","result":{"status":"SUCCESS","response":""}}\n')
  assert.ok(parser.finish())
  const quota = parseQuota(JSON.stringify({
    command: { data: { groups: [{ name: 'g', buckets: [{ remaining_fraction: 1.4, window: 'weekly' }] }] } },
  }))
  assert.equal(quota.groups[0].buckets[0].remaining, 1)
})

test('reset times render in Beijing time regardless of the host timezone', () => {
  // Measured values from this machine, plus a date rollover that would expose a
  // local-time implementation.
  assert.equal(formatBeijing('2026-12-03T07:17:15Z'), '2026-12-03 15:17 (UTC+8)')
  assert.equal(formatBeijing('2026-11-27T10:42:24Z'), '2026-11-27 18:42 (UTC+8)')
  assert.equal(formatBeijing('2026-12-31T20:30:00Z'), '2027-01-01 04:30 (UTC+8)')
  // agy reports an untouched window as the Unix epoch; that is not a date to show.
  assert.equal(formatBeijing('1970-01-01T00:00:00Z'), undefined)
  assert.equal(formatBeijing('not-a-date'), undefined)
})

test('a bucket is described with the level that drives its colour', () => {
  assert.equal(describeBucket({ window: 'weekly', remaining: 0.88, resetTime: '2026-12-03T07:17:15Z' }).level, 'ok')
  assert.equal(describeBucket({ window: '5h', remaining: 0.4 }).level, 'mid')
  assert.equal(describeBucket({ window: '5h', remaining: 0.1 }).level, 'low')
  assert.equal(describeBucket({ window: '5h' }).level, 'unknown')
  assert.equal(describeBucket({ window: 'weekly', remaining: 0.88 }).window, '周')
  assert.equal(describeBucket({ window: '5h', remaining: 0.88 }).window, '5 小时')
})
