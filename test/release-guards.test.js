import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const script = readFileSync(new URL('../scripts/release.sh', import.meta.url), 'utf8')
const lines = script.split('\n')

test('QA-03: release.sh runs check:client and check:patch after tests and before packing', () => {
  const order = [
    "step 'tests'",
    'npm test >/tmp/dsh-agy-mode-test.log',
    'npm run check:client >/tmp/dsh-agy-mode-check-client.log',
    'npm run check:patch >/tmp/dsh-agy-mode-check-patch.log',
    'if [ "$DRY_RUN" = 1 ]; then',
    'npm pack --dry-run',
  ]
  let previous = -1
  for (const needle of order) {
    const at = script.indexOf(needle)
    assert.ok(at > previous, `${needle} must appear after the previous release step`)
    previous = at
  }
  // A failing guard must stop the release instead of falling through to pack.
  assert.ok(script.includes("npm run check:client >/tmp/dsh-agy-mode-check-client.log 2>&1 || { tail -20 /tmp/dsh-agy-mode-check-client.log >&2; fail 'check:client failed'; }"))
  assert.ok(script.includes("npm run check:patch >/tmp/dsh-agy-mode-check-patch.log 2>&1 || { tail -20 /tmp/dsh-agy-mode-check-patch.log >&2; fail 'check:patch failed'; }"))
})

test('QA-03: a guard line extracted from release.sh exits non-zero when its command fails', { skip: process.platform === 'win32' ? 'release.sh runs under POSIX bash' : false }, () => {
  for (const guard of ['check:client', 'check:patch']) {
    const line = lines.find(entry => entry.startsWith(`npm run ${guard} `))
    assert.ok(line, `release.sh must contain the ${guard} guard`)
    const run = exitCode => spawnSync('bash', ['-c', [
      'set -euo pipefail',
      'fail() { echo "release: $*" >&2; exit 1; }',
      `npm() { echo "fake npm $*" >&2; return ${exitCode}; }`,
      line,
    ].join('\n')], { encoding: 'utf8' })
    const failed = run(1)
    assert.notEqual(failed.status, 0, `${guard} must fail the release`)
    assert.match(failed.stderr, new RegExp(`${guard} failed`))
    const passed = run(0)
    assert.equal(passed.status, 0, `${guard} must pass when the command succeeds`)
  }
})
