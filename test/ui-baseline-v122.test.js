import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// UI-14: guards for the 1.2.x UI baseline document and the release-time
// dictionary/token guards the baseline relies on.

const verification = readFileSync(new URL('../docs/VERIFICATION.md', import.meta.url), 'utf8')
const clientBundleTest = readFileSync(new URL('./client-bundle.test.js', import.meta.url), 'utf8')
const releaseScript = readFileSync(new URL('../scripts/release.sh', import.meta.url), 'utf8')

test('UI-14: the 1.2.x UI baseline section lists its screenshots and states what is not covered', () => {
  assert.ok(verification.includes('### 1.2.x UI 基线'), 'VERIFICATION.md must carry the 1.2.x UI baseline section')
  const start = verification.indexOf('### 1.2.x UI 基线')
  const end = verification.indexOf('\n### ', start + 5)
  const section = verification.slice(start, end < 0 ? undefined : end)
  const screenshots = [
    '01-home-capsule-off.png',
    '02-agy-command-suggest.png',
    '03-agy-menu-inactive.png',
    '04-home-capsule-on.png',
    '05-agy-menu-active.png',
    '06-quick-dialog.png',
    '07-quick-dialog-unsaved-confirm.png',
    '08-plugin-page.png',
    '09-plugin-page-light-scheme.png',
    '10-plugin-page-narrow.png',
  ]
  for (const name of screenshots) {
    assert.ok(section.includes(name), `the baseline checklist must name ${name}`)
  }
  // The baseline is an ENG-01 regression reference, not a silent claim of full coverage.
  assert.ok(section.includes('ENG-01'), 'the baseline must say it is the ENG-01 regression reference')
  assert.match(section, /Standard \/ PTC \/ Creator \/ Minimal/, 'the four host modes are named')
  assert.ok(section.includes('未做真机截图'), 'uncovered real-host states are disclosed')
  assert.ok(section.includes('未登录模型'), 'the reason the session-scoped surfaces are not captured is disclosed')
  // The baseline table has at least the 10 captured rows marked done.
  assert.ok((section.match(/✅/g) ?? []).length >= 10, 'the captured checklist items are ticked')
})

test('UI-14: key-alignment and token guards run with release:check', () => {
  // The guards are assertions inside `npm test`, which release.sh runs before
  // check:client / check:patch and before packing or publishing.
  assert.ok(clientBundleTest.includes("'zh and en dictionaries must stay aligned'"), 'the zh/en key alignment guard exists in the suite')
  assert.ok(clientBundleTest.includes("'no raw hex colours outside the token block'"), 'the token colour guard exists in the suite')
  const testAt = releaseScript.indexOf('npm test')
  const clientAt = releaseScript.indexOf('npm run check:client')
  const patchAt = releaseScript.indexOf('npm run check:patch')
  assert.ok(testAt > 0 && clientAt > testAt && patchAt > clientAt, 'release.sh runs npm test, then check:client, then check:patch')
  // A release notes file must be checked for the bilingual sections before packing.
  assert.ok(releaseScript.indexOf("grep -q '^## 中文'") > 0, 'release.sh validates the zh release-notes section')
  assert.ok(releaseScript.indexOf("grep -q '^## English'") > 0, 'release.sh validates the en release-notes section')
})
