import test from 'node:test'
import assert from 'node:assert/strict'

import { parseReviewTextCore } from '../review-parser.js'
import { parseReviewText as parseReviewTextOnServer } from '../orchestration-snapshot.js'

/** One review as `renderReview` prints it, findings strongest first. */
const REVIEW_FAIL = [
  'agy review: FAIL — 1 blocking finding(s) remain (round 2)',
  'The guard is missing.',
  '- [major] Crash on open (src/app.js:12)',
  '  fix: Add a null guard',
  '- [minor] Missing check (edge case)',
  '',
  'scope: diff · 3 file(s)',
].join('\n')

test('the shared parser recovers verdict, summary, findings and footer (CHORE-01)', () => {
  const parsed = parseReviewTextCore(REVIEW_FAIL, { extractLocation: true })
  assert.equal(parsed.verdict, 'fail')
  assert.equal(parsed.round, 2)
  assert.equal(parsed.summary, 'The guard is missing.')
  assert.equal(parsed.findings.length, 2)
  assert.deepEqual(parsed.findings[0], {
    severity: 'major',
    problem: 'Crash on open',
    file: 'src/app.js',
    line: 12,
    fix: 'Add a null guard',
  })
  // A trailing parenthetical that is prose, not a path, stays in the problem.
  assert.equal(parsed.findings[1].problem, 'Missing check (edge case)')
  assert.equal(parsed.findings[1].file, undefined)
  assert.equal(parsed.foot, 'scope: diff · 3 file(s)')
})

test('the parser finds the verdict under a preflight line and ignores a budget warning (CHORE-01)', () => {
  const raw = [
    '✓ pnpm test in 3.2s',
    '',
    'agy review: PASS with notes',
    'One nit.',
    '- [minor] typo (README.md:3)',
    '⚠ agy budget warning: 3/3 calls — soft limit, the call was allowed',
  ].join('\n')
  const parsed = parseReviewTextCore(raw, { extractLocation: true })
  assert.equal(parsed.verdict, 'pass_with_notes')
  assert.equal(parsed.summary, 'One nit.')
  assert.equal(parsed.findings[0].file, 'README.md')
  assert.equal(parsed.findings[0].line, 3)
  // The warning is the plugin's, not agy's prose.
  assert.equal(parsed.summary.includes('budget'), false)
})

test('extractLocation: false keeps the location in the problem for the chat card (CHORE-01)', () => {
  const parsed = parseReviewTextCore(REVIEW_FAIL, { extractLocation: false })
  assert.equal(parsed.findings[0].problem, 'Crash on open (src/app.js:12)')
  assert.equal(parsed.findings[0].file, undefined)
  // The default is the server behaviour, so a caller that forgets the option
  // gets the strictest reading rather than the lossy one.
  assert.equal(parseReviewTextCore(REVIEW_FAIL).findings[0].file, 'src/app.js')
})

test('the exported server adapter is the strict variant of the same parser (CHORE-01)', () => {
  const server = parseReviewTextOnServer(REVIEW_FAIL)
  const core = parseReviewTextCore(REVIEW_FAIL, { extractLocation: true })
  assert.deepEqual(server, core)
  // A text with no verdict header is not an error: the panel records what it
  // can and leaves the verdict unset.
  const headless = parseReviewTextOnServer('not a review')
  assert.equal(headless.verdict, undefined)
  assert.equal(headless.head, 'not a review')
})

test('V1.1.1-FIX-05: the PARTIAL REVIEW marker survives the text round-trip', () => {
  const raw = [
    'agy review: PASS',
    'Looks fine as far as it was shown.',
    '',
    'scope: diff · agy so far: 1 call(s)',
    '',
    'PARTIAL REVIEW — not signed off: omitted 1 file(s): src/app.js',
    'The quality gate stays closed and the review baseline did not move. Call agy_review again with scope: "repo", exclude paths that do not belong in this change, or ask the user to accept the incomplete review manually.',
  ].join('\n')
  const parsed = parseReviewTextCore(raw, { extractLocation: true })
  assert.equal(parsed.verdict, 'pass')
  assert.equal(parsed.partial, true)
  // The plugin's own notice is not folded into agy's summary.
  assert.equal(parsed.summary, 'Looks fine as far as it was shown.')
  // A normal review carries no partial flag.
  assert.equal(parseReviewTextCore(REVIEW_FAIL, { extractLocation: true }).partial, undefined)
})
