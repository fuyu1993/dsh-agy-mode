import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  diffPresetPlugins,
  extractPresetPlugins,
  loadStandardPresetYaml,
} from '../scripts/check-preset-drift.mjs'

const SAMPLE_STANDARD = `
- insert:
    - id: preset-standard
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: standard
        plugins:
          - id: persona
            name: '@deepseek-ai/dsh-persona'
            config:
              prefix: |-
                You are a coding agent.
                - id: fake-inside-block-scalar
          - id: tool-bash
            name: '@deepseek-ai/dsh-tool-bash'
          - id: delegation
            name: cordis:group
            group: true
            config:
              - id: tool-subagent
                name: '@deepseek-ai/dsh-tool-subagent'
              - id: tool-workflow
                name: '@deepseek-ai/dsh-tool-workflow'
`

test('extractPresetPlugins parses top-level and grouped plugins while ignoring block scalars', () => {
  const plugins = extractPresetPlugins(SAMPLE_STANDARD, 'preset-standard')
  assert.deepEqual(
    plugins.map(p => `${p.path}=${p.name}`),
    [
      'persona=@deepseek-ai/dsh-persona',
      'tool-bash=@deepseek-ai/dsh-tool-bash',
      'delegation=cordis:group',
      'delegation/tool-subagent=@deepseek-ai/dsh-tool-subagent',
      'delegation/tool-workflow=@deepseek-ai/dsh-tool-workflow',
    ],
  )
})

test('diffPresetPlugins allows agy-planner and flags missing, extra, or renamed entries', () => {
  const std = extractPresetPlugins(SAMPLE_STANDARD, 'preset-standard')

  // Clean match plus allowed `agy-planner`.
  const clean = [...std, { path: 'agy-planner', id: 'agy-planner', name: 'dsh-agy-mode/planner', group: false }]
  assert.equal(diffPresetPlugins(std, clean).ok, true)

  // Missing a nested group member, unexpected extra plugin, and renamed package.
  const drifted = [
    { path: 'persona', id: 'persona', name: '@deepseek-ai/dsh-persona', group: false },
    { path: 'tool-bash', id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash-v2', group: false },
    { path: 'delegation', id: 'delegation', name: 'cordis:group', group: false },
    { path: 'delegation/tool-subagent', id: 'tool-subagent', name: '@deepseek-ai/dsh-tool-subagent', group: false },
    { path: 'rogue-tool', id: 'rogue-tool', name: 'example/rogue', group: false },
  ]
  const report = diffPresetPlugins(std, drifted)
  assert.equal(report.ok, false)
  assert.deepEqual(report.missing, [{ path: 'delegation/tool-workflow', expectedName: '@deepseek-ai/dsh-tool-workflow' }])
  assert.deepEqual(report.extra, [{ path: 'rogue-tool', actualName: 'example/rogue' }])
  assert.deepEqual(report.changed, [{
    path: 'tool-bash',
    expectedName: '@deepseek-ai/dsh-tool-bash',
    actualName: '@deepseek-ai/dsh-tool-bash-v2',
  }])
})

test('cordis.patch.yml matches the installed DSH Standard preset inventory when available', (t) => {
  const standard = loadStandardPresetYaml()
  if (standard === undefined) {
    t.skip('DSH standard.patch.yml is not installed in this environment')
    return
  }
  const agyYaml = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  const stdPlugins = extractPresetPlugins(standard.content, 'preset-standard')
  const agyPlugins = extractPresetPlugins(agyYaml, 'preset-agy')
  const report = diffPresetPlugins(stdPlugins, agyPlugins)
  assert.equal(
    report.ok,
    true,
    `preset-agy drifted from preset-standard (${standard.source}): ${JSON.stringify({
      missing: report.missing,
      extra: report.extra,
      changed: report.changed,
    })}`,
  )
})
