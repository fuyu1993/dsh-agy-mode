import test from 'node:test'
import assert from 'node:assert/strict'

// QA-04: the real config.js — with the real @deepseek-ai/schemastery package —
// must load and keep its defaults / volatile contract. Before this test the
// suite only ever imported config-model.js, so a broken schema shipped unseen.
import { AGY_EFFORTS, Config, apply, createReader, inject, name } from '../config.js'
import { readAllConfig } from '../config-model.js'

const EXPECTED_DEFAULTS = {
  planModel: 'gemini-4-hydrogen',
  planEffort: 'high',
  planEnabled: true,
  consultModel: 'gemini-3.8-flash',
  consultEffort: 'low',
  consultEnabled: true,
  reviewModel: 'gemini-4-hydrogen',
  reviewEffort: 'high',
  reviewEnabled: true,
  defaultAllowSubagents: true,
  defaultMaxChildren: 2,
  defaultMaxDepth: 1,
  skipStartupQuestions: true,
  interruptOnUserMessage: true,
  modelCatalog: '',
  modelCatalogAt: '',
  command: '',
  preflightCommand: '',
  preflightTimeoutSeconds: 180,
  allowRepoPreflight: false,
  allowRepoConfig: true,
  allowedRoots: '',
  passAllowedRootsToCli: true,
  disableSlashCommands: true,
  adaptiveReview: false,
  adaptiveTinyCode: false,
  adaptiveMaxLines: 30,
  adaptiveDocsMaxLines: 400,
  softCallLimit: 0,
  softTokenLimit: 0,
  enabledByDefault: false,
  defaultPresets: '',
}

test('QA-04: config.js loads with real schemastery and pins its defaults and volatile contract', () => {
  assert.equal(name, 'agy-planner-config')
  const fields = Object.keys(Config.dict)
  assert.deepEqual([...fields].sort(), Object.keys(EXPECTED_DEFAULTS).sort(), 'every config field must be listed in the contract')
  for (const field of fields) {
    assert.equal(Config.dict[field].meta?.volatile, true, `${field} must stay volatile so the Plugins page can edit it without a restart`)
    assert.deepEqual(Config.dict[field].meta?.default, EXPECTED_DEFAULTS[field], `${field} default changed without updating the contract`)
  }
  // The real schema instance exposes the same defaults through `.get()` and the
  // reader the planner row uses.
  const config = Config({})
  assert.equal(config.enabledByDefault.get(), false)
  assert.equal(config.defaultPresets.get(), '')
  assert.equal(config.planModel.get(), 'gemini-4-hydrogen')
  assert.equal(config.reviewEffort.get(), 'high')
  assert.equal(config.allowRepoPreflight.get(), false)
  const reader = createReader(config)
  assert.deepEqual(reader.activation(), { enabledByDefault: false, defaultPresets: [] })
  assert.deepEqual(reader('plan'), { present: true, enabled: true, model: 'gemini-4-hydrogen', effort: 'high' })
  assert.deepEqual(readAllConfig(config).tiers.consult, { enabled: true, model: 'gemini-3.8-flash', effort: 'low' })
})

test('QA-04: the effort union offers none plus every documented effort and accepts overrides', () => {
  assert.deepEqual(AGY_EFFORTS, ['none', 'low', 'medium', 'high', 'xhigh', 'max'])
  for (const field of ['planEffort', 'consultEffort', 'reviewEffort']) {
    assert.deepEqual(Config.dict[field].list.map(choice => choice.value), ['', ...AGY_EFFORTS], `${field} choices must track AGY_EFFORTS`)
  }
  // The schema really accepts `none` (UX-01) and a non-default model.
  const config = Config({ planModel: 'gemini-4-neon', planEffort: 'none' })
  assert.equal(config.planModel.get(), 'gemini-4-neon')
  assert.equal(config.planEffort.get(), 'none')
  assert.equal(readAllConfig(config).tiers.plan.effort, 'none')
})

test('QA-04: config.js exports the Host loader contract (apply, inject, name)', () => {
  assert.equal(typeof apply, 'function')
  assert.deepEqual(inject, ['subprocess'])
  assert.equal(typeof createReader, 'function')
})
