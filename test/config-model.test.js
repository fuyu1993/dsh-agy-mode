import test from 'node:test'
import assert from 'node:assert/strict'

import {
  AGY_EFFORTS,
  CLI_SAFETY,
  SCENE_PRESETS,
  createReader,
  evaluateCostGuard,
  normalizeDefaultPresets,
  parseCliCapabilities,
  readActivationDefaults,
  readAllConfig,
  readCliOptions,
  readGuardrails,
  readPreflight,
  readRepoPolicy,
  readReviewPolicy,
  resolveScenePresets,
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

test('UX-01: efforts include none and the cost-saving scene keeps it', () => {
  assert.equal(AGY_EFFORTS[0], 'none')
  assert.equal(SCENE_PRESETS[0].tiers.consult.effort, 'none')
  // An unknown catalog must keep the documented defaults (and never alias the
  // exported constant, so a caller mutating the response cannot corrupt it).
  const unknown = resolveScenePresets([])
  assert.deepEqual(unknown, SCENE_PRESETS)
  assert.deepEqual(resolveScenePresets(undefined), SCENE_PRESETS)
  unknown[0].tiers.plan.model = 'tampered'
  assert.equal(SCENE_PRESETS[0].tiers.plan.model, 'gemini-3.8-flash')
  // Only the model changes; efforts are preserved in every resolved preset.
  const resolved = resolveScenePresets(['gemini-4-hydrogen'])
  for (const [index, preset] of resolved.entries()) {
    assert.equal(preset.id, SCENE_PRESETS[index].id)
    for (const tier of ['plan', 'consult', 'review']) {
      assert.equal(preset.tiers[tier].model, 'gemini-4-hydrogen')
      assert.equal(preset.tiers[tier].effort, SCENE_PRESETS[index].tiers[tier].effort)
      assert.equal(preset.tiers[tier].enabled, undefined)
    }
  }
})

test('UX-01: scene presets prefer account-available flagships and fall back to hydrogen', () => {
  const paid = ['gemini-4-neon', 'gemini-4-carbon', 'gemini-pro-orchestrator', 'gemini-4-hydrogen', 'gemini-3.8-flash']
  const pick = (catalog, id) => resolveScenePresets(catalog).find(preset => preset.id === id)
  const strict = pick(paid, 'strict')
  assert.equal(strict.tiers.plan.model, 'gemini-4-neon')
  assert.equal(strict.tiers.review.model, 'gemini-4-neon')
  assert.equal(strict.tiers.consult.model, 'gemini-4-carbon')
  const balanced = pick(paid, 'balanced')
  assert.equal(balanced.tiers.plan.model, 'gemini-4-carbon')
  assert.equal(balanced.tiers.review.model, 'gemini-4-carbon')
  assert.equal(balanced.tiers.consult.model, 'gemini-3.8-flash')
  assert.equal(pick(paid, 'frugal').tiers.plan.model, 'gemini-3.8-flash')
  assert.equal(pick(paid, 'frugal').tiers.consult.effort, 'none')

  // No flagship in the catalog: smooth fallback to hydrogen, never neon/carbon.
  for (const preset of resolveScenePresets(['gemini-4-hydrogen', 'gemini-3.8-flash'])) {
    if (preset.id === 'frugal') continue
    assert.equal(preset.tiers.plan.model, 'gemini-4-hydrogen')
    assert.equal(preset.tiers.review.model, 'gemini-4-hydrogen')
  }

  // A Free/Starter account that only has Flash: every suggested model is Flash,
  // and a catalog with only unknown ids still resolves inside the catalog.
  for (const preset of resolveScenePresets(['gemini-3.8-flash'])) {
    for (const tier of Object.values(preset.tiers)) assert.equal(tier.model, 'gemini-3.8-flash')
  }
  assert.deepEqual(resolveScenePresets(['', ' ']), SCENE_PRESETS)
  const unknownOnly = resolveScenePresets(['custom-model-x'])
  for (const preset of unknownOnly) {
    for (const tier of Object.values(preset.tiers)) assert.equal(tier.model, 'custom-model-x')
  }
})

test('UX-01: suffixed catalog ids are matched by family and effort', () => {
  const suffixed = ['gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-3.8-flash-none', 'gemini-4-hydrogen-high']
  const strict = resolveScenePresets(suffixed).find(preset => preset.id === 'strict')
  // No plain id exists, so the matching family variant carries the model; a
  // suffixed id keeps its own effort rather than silently naming a missing id.
  assert.equal(strict.tiers.plan.model, 'gemini-4-neon-high')
  assert.equal(strict.tiers.consult.model, 'gemini-4-carbon-high')
  const frugal = resolveScenePresets(suffixed).find(preset => preset.id === 'frugal')
  assert.equal(frugal.tiers.consult.model, 'gemini-3.8-flash-none')
  // Trimming and de-duplication keep a dirty stored catalog usable.
  const cleaned = resolveScenePresets([' gemini-4-neon ', 'gemini-4-neon', ''])
  assert.equal(cleaned.find(preset => preset.id === 'strict').tiers.plan.model, 'gemini-4-neon')

  // Real agy 1.6.4 catalog lists `-high` before `-low` and omits `-none`. A
  // cost-saving tier asking for `none` must pick the closest lighter variant
  // (`-low`), never the first catalog entry (`-high`).
  const agy164 = [
    'gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low',
    'gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-4-carbon-low',
    'gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low',
  ]
  const resolved164 = resolveScenePresets(agy164)
  const frugal164 = resolved164.find(preset => preset.id === 'frugal')
  assert.equal(frugal164.tiers.plan.model, 'gemini-4-hydrogen-medium')
  assert.equal(frugal164.tiers.consult.model, 'gemini-4-hydrogen-low')
  assert.equal(frugal164.tiers.review.model, 'gemini-4-hydrogen-medium')
  const balanced164 = resolved164.find(preset => preset.id === 'balanced')
  assert.equal(balanced164.tiers.plan.model, 'gemini-4-carbon-high')
  assert.equal(balanced164.tiers.consult.model, 'gemini-4-carbon-low')
  const strict164 = resolved164.find(preset => preset.id === 'strict')
  assert.equal(strict164.tiers.plan.model, 'gemini-4-neon-xhigh')
  assert.equal(strict164.tiers.consult.model, 'gemini-4-carbon-medium')
})

test('UX-07: the --help capability matrix distinguishes agy 1.5 from 1.6.4', () => {
  const help15 = [
    'Usage of agy:',
    '  --add-dir                       Add a directory to the workspace (repeatable) (default [])',
    '  --disable-slash-commands        Disable slash command and skill expansion in print mode',
    '  --input-format                  Input format for print mode (default text)',
    '  --json-schema                   Optional JSON schema string or path to a schema file to enforce structured output',
    '  --output-format                 Output format for print mode (text, json, stream-json) (default text)',
    '  --print                         Run a single prompt non-interactively and print the response',
    '',
    'Available subcommands:',
    '  models          List available models',
  ].join('\n')
  const help164 = [
    'Usage of agy:',
    '  --add-dir                       Add a directory to the workspace (repeatable) (default [])',
    '  --agent                         Agent for the current CLI session',
    '  --dangerously-skip-permissions  Auto-approve all tool permission requests without prompting',
    '  --disable-slash-commands        Disable slash command and skill expansion in print mode',
    '  --effort                        Reasoning effort for the current CLI session (none|low|medium|high|xhigh|max)',
    '  --input-format                  Input format for print mode (text, stream-json). stream-json reads one NDJSON message per line from stdin',
    '  --json-schema                   Optional JSON schema string or path to a schema file to enforce structured output',
    '  --mode                          Set the agent execution mode for this session (accept-edits, auto, plan)',
    '  --no-server                     Run with an embedded language server instead of attaching to or starting a shared server',
    '  --output-format                 Output format for print mode (text, json, stream-json) (default text)',
    '  --sandbox                       Run in a sandbox with terminal restrictions enabled',
    '  --server                        Attach to a running shared CLI server (fail if none is running)',
    '  --settings                      Settings for this session only, never saved: a JSON object of settings.json keys, inline or as a file path',
    '',
    'Available subcommands:',
    '  acp             Start the Agent Client Protocol (ACP) stdio server',
    '  agent           List available agents',
    '  conversations   Manage saved conversations (list, clean, compact)',
    '  models          List available models',
    '  server          Manage the shared local CLI server (start, status, stop, restart, run)',
    '  usage           Show account quota usage',
  ].join('\n')
  const oldCli = parseCliCapabilities(help15)
  assert.deepEqual(oldCli.flags, {
    stdin: true,
    streamJson: true,
    jsonSchema: true,
    disableSlashCommands: true,
    addDir: true,
  })
  // 1.5.x has text --input-format and stream-json *output*; neither may be
  // reported as the 1.6 streamed-input capability.
  assert.deepEqual(oldCli.capabilities, {
    sandbox: false,
    settings: false,
    server: false,
    agent: false,
    streamJsonInput: false,
    usage: false,
    conversations: false,
  })
  const newCli = parseCliCapabilities(help164)
  assert.deepEqual(newCli.flags, {
    stdin: true,
    streamJson: true,
    jsonSchema: true,
    disableSlashCommands: true,
    addDir: true,
  })
  assert.deepEqual(newCli.capabilities, {
    sandbox: true,
    settings: true,
    server: true,
    agent: true,
    streamJsonInput: true,
    usage: true,
    conversations: true,
  })
  // A `--no-server` line must not read as an explicit `--server` capability.
  assert.equal(parseCliCapabilities('  --no-server  built-in').capabilities.server, false)
  // Subcommand words in descriptions are not subcommands.
  assert.equal(parseCliCapabilities('  --settings  usage example').capabilities.usage, false)
  // The safety posture is the one shared with the argv builder.
  assert.deepEqual(CLI_SAFETY, {
    readOnlyMode: true,
    sandbox: false,
    turbo: true,
    permissionDeny: false,
    sharedServer: false,
    customReadOnlyAgent: false,
  })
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
