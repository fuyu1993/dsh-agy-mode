import test from 'node:test'
import assert from 'node:assert/strict'

import {
  SCENE_PRESETS,
  evaluateCostGuard,
  readAllConfig,
  readCliOptions,
  readGuardrails,
  readPreflight,
  readRepoPolicy,
  readReviewPolicy,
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
    adaptiveMaxLines: 200,
  })
  assert.deepEqual(readReviewPolicy({}), { adaptiveReview: false, adaptiveMaxLines: 30 })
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
})
