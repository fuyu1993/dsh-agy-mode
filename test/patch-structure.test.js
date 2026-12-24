import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { EXPECTED_PATCH_ROWS, checkPatch, parsePatchRows } from '../scripts/check-patch.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const VALID_PATCH = `- insert:
    - id: agy-planner-config
      name: 'dsh-agy-mode'
      config:
        planModel: gemini-4-hydrogen
        enabledByDefault: false
        defaultPresets: ''
    - id: agy-planner
      name: 'dsh-agy-mode/planner'
      config:
        reuseConversations: true
        maxReviewRounds: 3
`

const VALID_CONFIG_SOURCE = `export const name = 'agy-planner-config'
export const Config = z.object({
  planModel: z.string(),
  enabledByDefault: z.boolean(),
  defaultPresets: z.string(),
})
export function apply(ctx, config = {}) {
  return { planModel: config.planModel, enabledByDefault: config.enabledByDefault, defaultPresets: config.defaultPresets }
}`

const VALID_PLANNER_SOURCE = `export const name = 'agy-planner'
export function apply(ctx, config = {}) {
  return { reuseConversations: config.reuseConversations, maxReviewRounds: config.maxReviewRounds }
}`

const VALID_PACKAGE = {
  name: 'dsh-agy-mode',
  main: './config.js',
  dsh: { bundle: { patch: './cordis.patch.yml' } },
  exports: { '.': './config.js', './planner': './index.js' },
  files: ['cordis.patch.yml', 'config.js', 'index.js', 'client.js', 'docs'],
}

function withPackage(fn, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-patch-'))
  try {
    const patchText = overrides.patchText ?? VALID_PATCH
    const packageJson = overrides.packageJson ?? VALID_PACKAGE
    writeFileSync(join(dir, 'cordis.patch.yml'), patchText)
    writeFileSync(join(dir, 'package.json'), JSON.stringify(packageJson, null, 2))
    writeFileSync(join(dir, 'config.js'), overrides.configSource ?? VALID_CONFIG_SOURCE)
    writeFileSync(join(dir, 'index.js'), overrides.plannerSource ?? VALID_PLANNER_SOURCE)
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('parsePatchRows extracts the two Host-level inserted rows and their config keys', () => {
  const { rows, hasInsert } = parsePatchRows(VALID_PATCH)
  assert.equal(hasInsert, true)
  assert.deepEqual(rows.map(row => row.id), EXPECTED_PATCH_ROWS)
  assert.deepEqual(rows.map(row => row.name), ['dsh-agy-mode', 'dsh-agy-mode/planner'])
  assert.ok(rows.every(row => row.indent === 4), 'both rows sit directly under - insert:')
  assert.deepEqual(rows[0].configKeys, ['planModel', 'enabledByDefault', 'defaultPresets'])
  assert.equal(rows[0].config.enabledByDefault, 'false')
  assert.deepEqual(rows[1].configKeys, ['reuseConversations', 'maxReviewRounds'])
})

test('the repository cordis.patch.yml passes the structure and export guard (ARCH-02)', () => {
  const result = checkPatch({ root: ROOT })
  assert.deepEqual(result.errors, [])
  assert.equal(result.ok, true)
  assert.deepEqual(result.rows.map(row => row.id), EXPECTED_PATCH_ROWS)
  assert.deepEqual(result.rows.map(row => row.name), ['dsh-agy-mode', 'dsh-agy-mode/planner'])
})

test('the guard rejects a reintroduced preset-agy mirror or a missing Host row', () => {
  withPackage((dir) => {
    const preset = "- insert:\n    - id: preset-agy\n      name: '@deepseek-ai/dsh-agent-preset'\n      config:\n        id: agy\n        plugins: []\n"
    const withPreset = checkPatch({ root: dir, patchText: preset })
    assert.equal(withPreset.ok, false)
    assert.ok(withPreset.errors.some(error => /must not reference the retired preset mirror/.test(error)))
    const missing = checkPatch({ root: dir, patchText: "- insert:\n    - id: agy-planner-config\n      name: 'dsh-agy-mode'\n      config: {}\n" })
    assert.equal(missing.ok, false)
    assert.ok(missing.errors.some(error => /exactly agy-planner-config, agy-planner/.test(error)))
  })
})

test('the guard rejects mismatched plugin names, missing exports, unknown config keys and missing targets', () => {
  withPackage((dir) => {
    const wrongName = checkPatch({ root: dir, patchText: VALID_PATCH.replace('dsh-agy-mode/planner', 'dsh-agy-mode/plannner') })
    assert.equal(wrongName.ok, false)
    assert.ok(wrongName.errors.some(error => /agy-planner must mount dsh-agy-mode\/planner/.test(error)))

    const noExport = checkPatch({ root: dir, packageJson: { ...VALID_PACKAGE, exports: { '.': './config.js' } } })
    assert.equal(noExport.ok, false)
    assert.ok(noExport.errors.some(error => /exports is missing "\.\/planner"/.test(error)))

    const unknownKey = checkPatch({ root: dir, patchText: VALID_PATCH.replace('reuseConversations: true', 'notAField: true') })
    assert.equal(unknownKey.ok, false)
    assert.ok(unknownKey.errors.some(error => /config key "notAField" is not known/.test(error)))

    const missingTarget = checkPatch({ root: dir, packageJson: { ...VALID_PACKAGE, exports: { '.': './config.js', './planner': './missing.js' } } })
    assert.equal(missingTarget.ok, false)
    assert.ok(missingTarget.errors.some(error => /points at missing file/.test(error)))

    const wrongShape = checkPatch({ root: dir, patchText: VALID_PATCH.replace("name: 'dsh-agy-mode'", "name: 'other-plugin'") })
    assert.equal(wrongShape.ok, false)
    assert.ok(wrongShape.errors.some(error => /agy-planner-config must mount dsh-agy-mode/.test(error)))
  })
})

test('the check:patch CLI exits zero for this repository', () => {
  const out = execFileSync(process.execPath, [join(ROOT, 'scripts/check-patch.mjs')], { encoding: 'utf8' })
  assert.match(out, /\[check-patch\] OK/)
})
