import test from 'node:test'
import assert from 'node:assert/strict'

import {
  classifyAdaptiveReview,
  compareDiffSince,
  countChangedLines,
  diffFileDigests,
  isDocFile,
  isSensitiveReviewFile,
  prioritizeAndClipDiff,
  splitDiffChunks,
} from '../agy-git.js'

function chunk(file, body) {
  return `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,1 @@\n${body}\n`
}

test('a diff splits per file with a digest that survives an unchanged re-collection', () => {
  const diff = chunk('src/a.js', '-old\n+new') + chunk('README.md', '-a\n+b')
  const chunks = splitDiffChunks(diff)
  assert.deepEqual(chunks.map(item => item.file), ['src/a.js', 'README.md'])
  const digests = diffFileDigests(diff)
  assert.equal(digests.size, 2)

  const same = compareDiffSince(splitDiffChunks(diff), digests)
  assert.deepEqual(same.changed, [])
  assert.deepEqual(same.unchanged, ['src/a.js', 'README.md'])
  assert.deepEqual(same.reverted, [])

  const next = compareDiffSince(splitDiffChunks(chunk('src/a.js', '-old\n+newer')), digests)
  assert.deepEqual(next.changed, ['src/a.js'])
  assert.deepEqual(next.reverted, ['README.md'])
})

test('changed lines, doc files and sensitive files are classified conservatively', () => {
  const diff = chunk('README.md', '-a\n+b') + chunk('docs/x.md', '-c\n+d')
  assert.equal(countChangedLines(diff), 4)
  assert.equal(isDocFile('README.md'), true)
  assert.equal(isDocFile('docs/guide.md'), true)
  assert.equal(isDocFile('src/app.js'), false)
  assert.equal(isSensitiveReviewFile('package.json'), true)
  assert.equal(isSensitiveReviewFile('.github/workflows/x.yml'), true)
  assert.equal(isSensitiveReviewFile('.dsh-agy.json'), true)
  assert.equal(isSensitiveReviewFile('src/app.js'), false)
})

test('adaptive review only accepts docs-only or genuinely tiny changes', () => {
  const docs = {
    empty: false,
    clipped: false,
    files: ['M  README.md', 'M  docs/guide.md'],
    diff: chunk('README.md', '-a\n+b') + chunk('docs/guide.md', '-c\n+d'),
    omittedUntracked: [],
  }
  assert.deepEqual(
    classifyAdaptiveReview(docs, { enabled: false }),
    { eligible: false },
  )
  const eligibleDocs = classifyAdaptiveReview(docs, { enabled: true })
  assert.equal(eligibleDocs.eligible, true)
  assert.equal(eligibleDocs.reason, 'docs-only')

  const tiny = {
    empty: false,
    clipped: false,
    files: ['M  src/a.js'],
    diff: chunk('src/a.js', '-one\n+two\n-three\n+four'),
    omittedUntracked: [],
  }
  assert.equal(classifyAdaptiveReview(tiny, { enabled: true, maxLines: 10 }).eligible, true)

  const big = {
    ...tiny,
    diff: chunk('src/a.js', Array.from({ length: 60 }, (_, i) => `-old${i}\n+new${i}`).join('\n')),
  }
  assert.equal(classifyAdaptiveReview(big, { enabled: true, maxLines: 30 }).eligible, false)

  // Never downgrade a change that could weaken tooling or the policy file.
  const config = { ...tiny, files: ['M  package.json'], diff: chunk('package.json', '-a\n+b') }
  assert.equal(classifyAdaptiveReview(config, { enabled: true }).eligible, false)
  // A clipped diff cannot be judged "tiny" from what was kept.
  assert.equal(classifyAdaptiveReview({ ...tiny, clipped: true }, { enabled: true }).eligible, false)
  assert.equal(classifyAdaptiveReview({ ...tiny, omittedUntracked: ['big.bin'] }, { enabled: true }).eligible, false)

  // Committed changes are not in `git status`: the diff chunks must join the
  // classification, or a docs edit would downgrade a review of committed code.
  const committedCode = {
    empty: false,
    clipped: false,
    files: ['M  README.md'],
    diff: chunk('README.md', '-a\n+b')
      + chunk('src/auth.js', Array.from({ length: 60 }, (_, i) => `-old${i}\n+new${i}`).join('\n')),
    omittedUntracked: [],
  }
  assert.equal(classifyAdaptiveReview(committedCode, { enabled: true }).eligible, false)
  const committedConfig = {
    ...committedCode,
    diff: chunk('README.md', '-a\n+b') + chunk('package.json', '-a\n+b'),
  }
  assert.equal(classifyAdaptiveReview(committedConfig, { enabled: true }).eligible, false)
})

test('high-priority files survive clipping and downweighted files go last', () => {
  const files = ['src/high.js', 'src/low.js', 'src/primary.js']
  const body = files.map(file => chunk(file, `-${file}\n+${file}`)).join('')
  // A budget that fits roughly one chunk: the newest-change file must win.
  const clipped = prioritizeAndClipDiff(body, 260, undefined, {
    highPriorityFiles: ['src/high.js'],
    downweightMatchers: [/src\/low\.js$/],
  })
  assert.ok(clipped.diff.includes('src/high.js'), 'the high-priority file must be kept')
  assert.ok(clipped.diff.includes('src/primary.js'), 'primary files come before downweighted ones')

  const noPriority = prioritizeAndClipDiff(body, 260)
  assert.ok(noPriority.diff.includes('src/primary.js'))
})
