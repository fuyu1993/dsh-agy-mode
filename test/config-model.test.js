import test from 'node:test'
import assert from 'node:assert/strict'

import {
  SCENE_PRESETS,
  createReader,
  evaluateCostGuard,
  normalizeDefaultPresets,
  readActivationDefaults,
  readAllConfig,
  readCliOptions,
  readGuardrails,
  readPreflight,
  readRepoPolicy,
  readReviewPolicy,
  resolveSessionActivation,
  resolveSessionActive,
} from '../config-model.js'

test('the scene presets cover all three tiers and never disable one', () => {
  assert.deepEqual(SCENE_PRESETS.map(preset => preset.id), ['frugal', 'balanced', 'strict'])
  for (const preset of SCENE_PRESETS) {
    assert.deepEqual(Object.keys(preset.tiers).sort(), ['consult', 'plan', 'review'])
    for (const tier of Object.values(preset.tiers)) {
      assert.equal(typeof tier.model, 'string')
      assert.equal(typeof tier.effort, 'string')
      assert.equal(tier.enabled, undefined)
    }
  }
  assert.equal(SCENE_PRESETS[0].tiers.plan.model, 'gemini-3.8-flash')
  assert.equal(SCENE_PRESETS[2].tiers.review.effort, 'xhigh')
})

test('CLI options split newline-separated roots, cap them, and default the flags on', () => {
  const defaults = readCliOptions({})
  assert.deepEqual(defaults, { allowedRoots: [], disableSlashCommands: true, passAllowedRootsToCli: true })
  const configured = readCliOptions({
    allowedRoots: '  /a  \n\n/b\r\n/c',
    disableSlashCommands: false,
    passAllowedRootsToCli: false,
  })
  assert.deepEqual(configured.allowedRoots, ['/a', '/b', '/c'])
  assert.equal(configured.disableSlashCommands, false)
  assert.equal(configured.passAllowedRootsToCli, false)

  const many = readCliOptions({ allowedRoots: Array.from({ length: 40 }, (_, i) => `/d/${i}`).join('\n') })
  assert.equal(many.allowedRoots.length, 16)
})

test('guardrails, review policy and repo policy clamp their inputs', () => {
  assert.deepEqual(readGuardrails({}), { softCallLimit: 0, softTokenLimit: 0 })
  assert.deepEqual(readGuardrails({ softCallLimit: 999, softTokenLimit: 999_999_999 }), {
    softCallLimit: 500,
    softTokenLimit: 50_000_000,
  })
  assert.deepEqual(readReviewPolicy({ adaptiveReview: true, adaptiveMaxLines: 999 }), {
    adaptiveReview: true,
    adaptiveTinyCode: false,
    adaptiveMaxLines: 200,
    adaptiveDocsMaxLines: 400,
  })
  assert.deepEqual(readReviewPolicy({}), {
    adaptiveReview: false,
    adaptiveTinyCode: false,
    adaptiveMaxLines: 30,
    adaptiveDocsMaxLines: 400,
  })
  // The tiny-code switch is separate and opt-in; the docs ceiling is clamped.
  assert.deepEqual(readReviewPolicy({ adaptiveTinyCode: true, adaptiveDocsMaxLines: 1 }), {
    adaptiveReview: false,
    adaptiveTinyCode: true,
    adaptiveMaxLines: 30,
    adaptiveDocsMaxLines: 10,
  })
  assert.deepEqual(readRepoPolicy({}), { allowRepoConfig: true, allowRepoPreflight: false })
  assert.deepEqual(readRepoPolicy({ allowRepoConfig: false, allowRepoPreflight: true }), {
    allowRepoConfig: false,
    allowRepoPreflight: true,
  })
})

test('a preflight timeout is bounded instead of trusting the field', () => {
  assert.equal(readPreflight({ preflightCommand: ' npm test ', preflightTimeoutSeconds: 0 }).timeoutSeconds, 1)
  assert.equal(readPreflight({ preflightCommand: 'x', preflightTimeoutSeconds: 99_999 }).timeoutSeconds, 3600)
  assert.equal(readPreflight({ preflightCommand: ' npm test ' }).command, 'npm test')
  assert.equal(readPreflight({ preflightCommand: '   ' }).command, undefined)
})

test('cost guard fires only above a positive limit and never at zero', () => {
  const spend = { calls: 21, input: 100, output: 50 }
  assert.equal(evaluateCostGuard(spend, { softCallLimit: 0, softTokenLimit: 0 }), undefined)
  assert.deepEqual(evaluateCostGuard(spend, { softCallLimit: 20 }), {
    exceeded: true,
    calls: { used: 21, limit: 20 },
  })
  assert.deepEqual(evaluateCostGuard(spend, { softTokenLimit: 100 }), {
    exceeded: true,
    tokens: { used: 150, limit: 100 },
  })
  assert.equal(evaluateCostGuard({ calls: 1, input: 1, output: 1 }, { softCallLimit: 10 }), undefined)
  assert.equal(evaluateCostGuard(undefined, { softCallLimit: 1 }), undefined)
})

test('thinking tokens count toward the soft token limit (V1-FIX-03)', () => {
  // Under the limit on I/O alone, over it once `thinking` is included — the
  // case the old formula missed, and the common one at high/xhigh effort.
  const spend = { calls: 2, input: 1000, output: 400, thinking: 5000 }
  assert.equal(evaluateCostGuard({ calls: 2, input: 1000, output: 400 }, { softTokenLimit: 5000 }), undefined)
  assert.deepEqual(evaluateCostGuard(spend, { softTokenLimit: 5000 }), {
    exceeded: true,
    tokens: { used: 6400, limit: 5000 },
  })
  // A payload without `thinking` (an older persisted total) still adds up.
  assert.deepEqual(evaluateCostGuard({ calls: 1, input: 10, output: 5 }, { softTokenLimit: 14 }), {
    exceeded: true,
    tokens: { used: 15, limit: 14 },
  })
})

test('readAllConfig exposes every policy block', () => {
  const config = {
    planModel: 'p',
    consultModel: 'c',
    reviewModel: 'r',
    adaptiveReview: true,
    softCallLimit: 5,
    allowedRoots: '/extra',
    allowRepoPreflight: true,
  }
  const out = readAllConfig(config)
  assert.equal(out.reviewPolicy.adaptiveReview, true)
  assert.equal(out.guardrails.softCallLimit, 5)
  assert.deepEqual(out.cli.allowedRoots, ['/extra'])
  assert.equal(out.repo.allowRepoPreflight, true)
  assert.equal(out.preflight.timeoutSeconds, 180)
  assert.deepEqual(out.activation, { enabledByDefault: false, defaultPresets: [] })
})

test('activation defaults normalize the preset list and read volatile fields (ARCH-03)', () => {
  assert.deepEqual(readActivationDefaults({}), { enabledByDefault: false, defaultPresets: [] })
  assert.deepEqual(normalizeDefaultPresets(' standard \n ptc,standard, , cordis '), ['standard', 'ptc', 'cordis'])
  assert.deepEqual(normalizeDefaultPresets([' Standard ', 'STANDARD', '', 'ptc']), ['Standard', 'STANDARD', 'ptc'].filter((v, i, a) => a.indexOf(v) === i))
  assert.equal(normalizeDefaultPresets(Array.from({ length: 60 }, (_, i) => `p${i}`)).length, 32)
  const volatile = {
    enabledByDefault: { get: () => true },
    defaultPresets: { get: () => 'standard\nptc' },
  }
  assert.deepEqual(readActivationDefaults(volatile), { enabledByDefault: true, defaultPresets: ['standard', 'ptc'] })
  const reader = createReader(volatile)
  assert.deepEqual(reader.activation(), { enabledByDefault: true, defaultPresets: ['standard', 'ptc'] })
  assert.deepEqual(reader.all().activation, { enabledByDefault: true, defaultPresets: ['standard', 'ptc'] })
})

test('resolveSessionActive applies the documented precedence and sources (ARCH-03)', () => {
  const defaults = { enabledByDefault: false, defaultPresets: ['standard', 'ptc'] }
  // 1. Explicit session switch wins over everything, including a legacy preset.
  assert.deepEqual(resolveSessionActivation({ override: true, preset: 'minimal', defaults }), { active: true, source: 'session' })
  assert.deepEqual(resolveSessionActivation({ override: false, preset: 'agy', defaults: { enabledByDefault: true } }), { active: false, source: 'session' })
  // 2. Historical preset === 'agy' sessions stay active.
  assert.deepEqual(resolveSessionActivation({ preset: 'agy', defaults }), { active: true, source: 'legacy-preset' })
  assert.equal(resolveSessionActive('r1', 'agy', defaults), true)
  // 3. Preset allow-list.
  assert.deepEqual(resolveSessionActivation({ preset: 'ptc', defaults }), { active: true, source: 'preset-default' })
  // 4. Global default; a non-listed preset does not inherit the allow-list.
  assert.deepEqual(resolveSessionActivation({ preset: 'minimal', defaults }), { active: false, source: 'global-default' })
  assert.deepEqual(resolveSessionActivation({ preset: 'minimal', defaults: { enabledByDefault: true } }), { active: true, source: 'global-default' })
  // A full readAllConfig()-shaped object is accepted as well.
  assert.equal(resolveSessionActive('r1', 'standard', { activation: defaults }), true)
  // Optional override lookup through defaults.sessionOverrides.
  const overrides = new Map([['r1', false]])
  assert.equal(resolveSessionActive('r1', 'standard', { ...defaults, sessionOverrides: overrides }), false)
  assert.equal(resolveSessionActive('r2', 'standard', { ...defaults, sessionOverrides: overrides }), true)
})
