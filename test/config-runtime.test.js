import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createRuntimeState, mountConfig } from '../config-runtime.js'

/** A Cordis-like context exposing just what mounting needs. */
function makeCtx({ spawn, sessions } = {}) {
  const spawned = []
  const listeners = new Map()
  const ctx = {
    provide() {},
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {
        const list = listeners.get(event) ?? []
        const index = list.indexOf(fn)
        if (index >= 0) list.splice(index, 1)
      }
    },
    get(name) {
      if (name === 'subprocess') {
        return {
          async resolveExecutable(command) {
            if (command === 'missing-agy') throw new Error('agy is not on PATH')
            return `/usr/local/bin/${command}`
          },
          spawn(options) {
            spawned.push(options.argv)
            const result = spawn ? spawn(options) : { exitCode: 0, stdout: '', stderr: '' }
            const done = Promise.resolve(result).then(value => ({ exitCode: value.exitCode ?? 0 }))
            const stdout = result.stdout ?? ''
            const stderr = result.stderr ?? ''
            return {
              done,
              collected: {
                stdout: { readFrom: () => ({ text: stdout }) },
                stderr: { readFrom: () => ({ text: stderr }) },
              },
            }
          },
        }
      }
      if (name === 'settings') return undefined
      if (name === 'sessions' && sessions !== undefined) {
        return { get: id => sessions.get(id) }
      }
      return undefined
    },
    inject(_services, fn) {
      // settings/webServer are optional; mounting must work without them.
      fn({ get: () => undefined })
    },
    effect(factory) {
      factory()
      return () => {}
    },
  }
  return { ctx, spawned, listeners }
}

function mount(options = {}) {
  const { ctx, spawned, listeners } = makeCtx(options)
  const runtime = mountConfig(ctx, options.config ?? {}, {
    reader: tier => ({ present: true, model: `m-${tier}` }),
    schedule: () => 0,
    cancel: () => {},
    stateFile: options.stateFile,
    persist: options.persist,
  })
  return { runtime, spawned, ctx, listeners }
}

test('doctor probes version, capabilities and login without running a prompt turn', async () => {
  const { runtime, spawned } = mount({
    spawn: (options) => {
      const argv = options.argv.join(' ')
      if (argv.includes('--version')) return { exitCode: 0, stdout: 'agy 1.5.18\n' }
      if (argv.includes('--help')) {
        return {
          exitCode: 0,
          stdout: '--input-format --output-format stream-json --json-schema --disable-slash-commands --add-dir',
        }
      }
      if (argv.includes(' models')) return { exitCode: 0, stdout: 'gemini-4-hydrogen\tHydro\nGemini-Flash\tFlash\n' }
      return { exitCode: 1, stdout: '', stderr: 'unexpected' }
    },
  })
  runtime.runtimeState.setLastCliInit({ toolsCount: 14, observedAt: 1_000 })
  const report = await runtime.doctor({})
  assert.equal(report.ok, true)
  assert.equal(report.executable.resolved, '/usr/local/bin/agy')
  assert.match(report.version, /1\.5\.18/)
  assert.deepEqual(report.flags, {
    stdin: true,
    streamJson: true,
    jsonSchema: true,
    disableSlashCommands: true,
    addDir: true,
  })
  assert.equal(report.auth.status, 'ok')
  assert.equal(report.auth.modelCount, 2)
  assert.deepEqual(report.exposedTools, { toolsCount: 14, observedAt: 1_000 })
  assert.equal(report.stateFile.persisted, false)
  // No prompt was ever sent: three probes only, all non-billable.
  assert.equal(spawned.length, 3)
  for (const argv of spawned) {
    assert.ok(!argv.includes('--print'), 'doctor must never run a prompt')
  }
})

test('UX-07: doctor reports the 1.6.x capability matrix, safety posture and local server state', async () => {
  const help = [
    'Usage of agy:',
    '  --add-dir                       Add a directory to the workspace (repeatable) (default [])',
    '  --agent                         Agent for the current CLI session',
    '  --disable-slash-commands        Disable slash command and skill expansion in print mode',
    '  --input-format                  Input format for print mode (text, stream-json). stream-json reads one NDJSON message per line from stdin',
    '  --json-schema                   Optional JSON schema string or path to a schema file to enforce structured output',
    '  --sandbox                       Run in a sandbox with terminal restrictions enabled',
    '  --server                        Attach to a running shared CLI server (fail if none is running)',
    '  --settings                      Settings for this session only, never saved: a JSON object of settings.json keys, inline or as a file path',
    '',
    'Available subcommands:',
    '  conversations   Manage saved conversations (list, clean, compact)',
    '  models          List available models',
    '  server          Manage the shared local CLI server (start, status, stop, restart, run)',
    '  usage           Show account quota usage',
  ].join('\n')
  const { runtime, spawned } = mount({
    spawn: (options) => {
      const argv = options.argv.join(' ')
      if (argv.includes('--version')) return { exitCode: 0, stdout: 'agy 1.6.4\n' }
      if (argv.includes('--help')) return { exitCode: 0, stdout: help }
      if (argv.includes(' server status')) return { exitCode: 0, stdout: 'Status: inactive\n' }
      if (argv.includes(' models')) return { exitCode: 0, stdout: 'gemini-4-neon\tNeon\n' }
      return { exitCode: 1, stdout: '', stderr: 'unexpected' }
    },
  })
  const report = await runtime.doctor({})
  assert.equal(report.ok, true)
  assert.match(report.version, /1\.6\.4/)
  assert.deepEqual(report.flags, {
    stdin: true,
    streamJson: true,
    jsonSchema: true,
    disableSlashCommands: true,
    addDir: true,
  })
  assert.deepEqual(report.capabilities, {
    sandbox: true,
    settings: true,
    server: true,
    agent: true,
    streamJsonInput: true,
    usage: true,
    conversations: true,
  })
  assert.deepEqual(report.safety, {
    readOnlyMode: true,
    sandbox: false,
    turbo: true,
    permissionDeny: false,
    sharedServer: false,
    customReadOnlyAgent: false,
  })
  assert.equal(report.server.supported, true)
  assert.equal(report.server.status, 'inactive')
  assert.equal(report.server.active, false)
  // Four zero-quota probes (version, help, server status, models), never a prompt.
  assert.equal(spawned.length, 4)
  assert.ok(spawned.some(argv => argv.includes('server') && argv.includes('status')))
  for (const argv of spawned) {
    assert.ok(!argv.includes('--print'), 'doctor must never run a prompt')
  }
})

test('UX-07: a failing optional server status probe does not abort auth, models or repo config', async () => {
  const help = [
    'Usage of agy:',
    '  --input-format                  Input format for print mode (text, stream-json). stream-json reads NDJSON from stdin',
    '  --sandbox                       Run in a sandbox with terminal restrictions enabled',
    '  --server                        Attach to a running shared CLI server (fail if none is running)',
    '  --settings                      Settings for this session only',
    '  --agent                         Agent for the current CLI session',
    '',
    'Available subcommands:',
    '  conversations   Manage saved conversations (list, clean, compact)',
    '  server          Manage the shared local CLI server (start, status, stop, restart, run)',
    '  usage           Show account quota usage',
  ].join('\n')
  const { runtime, spawned } = mount({
    spawn: (options) => {
      const argv = options.argv.join(' ')
      if (argv.includes('--version')) return { exitCode: 0, stdout: 'agy 1.6.4\n' }
      if (argv.includes('--help')) return { exitCode: 0, stdout: help }
      if (argv.includes(' server status')) throw new Error('server status timed out')
      if (argv.includes(' models')) return { exitCode: 0, stdout: 'gemini-4-neon\tNeon\n' }
      return { exitCode: 1, stdout: '', stderr: 'unexpected' }
    },
  })
  const report = await runtime.doctor({})
  assert.equal(report.ok, true)
  assert.equal(report.server.supported, true)
  assert.equal(report.server.status, 'unknown')
  assert.match(report.server.error, /timed out/)
  // The remaining probes still ran and produced their diagnostics.
  assert.equal(report.auth.status, 'ok')
  assert.equal(report.auth.modelCount, 1)
  assert.equal(spawned.length, 4)
  assert.ok(spawned.some(argv => argv.includes('models')))
})

test('doctor reports a signed-out CLI and a missing executable without throwing', async () => {
  const signedOut = mount({
    spawn: (options) => {
      const argv = options.argv.join(' ')
      if (argv.includes(' models')) return { exitCode: 1, stdout: '', stderr: 'error: not logged into Antigravity' }
      return { exitCode: 0, stdout: '' }
    },
  })
  const report = await signedOut.runtime.doctor({})
  assert.equal(report.auth.status, 'signed-out')
  assert.match(report.auth.hint, /sign-in/)

  const missing = mount({ config: { command: 'missing-agy' } })
  const failed = await missing.runtime.doctor({})
  assert.equal(failed.ok, false)
  assert.match(failed.error, /not on PATH/)
})

test('persistence is opt-in and survives a remount when enabled', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-runtime-'))
  try {
    const memory = mount({})
    memory.runtime.runtimeState.setRoutes('root-1', { plan: { model: 'x' } })
    assert.equal(memory.runtime.runtimeState.stateInfo().persisted, false)

    const file = join(dir, 'state.json')
    const first = mount({ persist: true, stateFile: file })
    first.runtime.runtimeState.setRoutes('root-1', { plan: { model: 'x' } })
    first.runtime.runtimeState.setConversation('root-1', { id: 'c1', turns: 2, cwd: '/repo' })
    first.runtime.runtimeState.flushState()
    assert.equal(existsSync(file), true)

    const second = mount({ persist: true, stateFile: file })
    assert.deepEqual(second.runtime.runtimeState.getRoutes('root-1'), { plan: { model: 'x' } })
    assert.deepEqual(second.runtime.runtimeState.getConversation('root-1'), { id: 'c1', turns: 2, cwd: '/repo' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('doctor finds .dsh-agy.json at the checkout root and reports the live task status (V1-UX-03)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-doctor-repo-'))
  try {
    // Only the marker matters to the ancestor walk; no git binary is spawned.
    mkdirSync(join(dir, '.git'))
    const sub = join(dir, 'packages', 'a')
    mkdirSync(sub, { recursive: true })
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['no deps'], ignoreGlobs: ['vendor/**'] }))

    const { runtime } = mount({ spawn: () => ({ exitCode: 0, stdout: '', stderr: '' }) })
    const report = await runtime.doctor({ cwd: sub })
    assert.equal(report.repoConfig.present, true)
    assert.deepEqual(report.repoConfig.fields.sort(), ['ignoreGlobs', 'rubric'])
    // Before any review, the doctor can only say what is on disk.
    assert.equal(report.repoConfig.status, undefined)

    // After a review, the runtime's verdict outranks a fresh read: only it knows
    // whether this task's change touched the file.
    runtime.runtimeState.syncRoot('root-rp', {
      repoPolicy: {
        status: 'degraded',
        trusted: false,
        provenance: 'changed-since-baseline',
        warnings: ['the file could not be proven unchanged'],
      },
    })
    const live = await runtime.doctor({ cwd: sub, rootId: 'root-rp' })
    assert.equal(live.repoConfig.status, 'degraded')
    assert.equal(live.repoConfig.provenance, 'changed-since-baseline')
    assert.deepEqual(live.repoConfig.warnings, ['the file could not be proven unchanged'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('doctor says the repository policy is disabled rather than absent (V1-UX-03)', async () => {
  const { runtime } = mount({
    config: { allowRepoConfig: false },
    spawn: () => ({ exitCode: 0, stdout: '', stderr: '' }),
  })
  const report = await runtime.doctor({ cwd: process.cwd() })
  // A `.dsh-agy.json` may well exist here; with the switch off it is irrelevant,
  // and "—" would suggest the checkout has no policy at all.
  assert.deepEqual(report.repoConfig, { present: false, disabled: true })
})

test('session activation overrides persist across mounts and resolve with defaults (ARCH-03)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-activation-'))
  try {
    const file = join(dir, 'state.json')
    const first = mount({
      persist: true,
      stateFile: file,
      config: { enabledByDefault: false, defaultPresets: 'standard\nptc' },
    })
    const notified = []
    const off = first.runtime.runtimeState.onActivationChange(rootId => notified.push(rootId))

    // Defaults: standard is active by preset-default, minimal is not.
    assert.deepEqual(first.runtime.runtimeState.resolveActivation('root-1', 'standard'), { active: true, source: 'preset-default' })
    assert.deepEqual(first.runtime.runtimeState.resolveActivation('root-1', 'minimal'), { active: false, source: 'global-default' })
    // Legacy preset sessions remain active.
    assert.deepEqual(first.runtime.runtimeState.resolveActivation('legacy', 'agy'), { active: true, source: 'legacy-preset' })

    first.runtime.runtimeState.setActivation('root-1', true)
    first.runtime.runtimeState.setActivation('root-2', false)
    assert.deepEqual(notified, ['root-1', 'root-2'])
    off()
    first.runtime.runtimeState.setActivation('root-1', true)
    assert.deepEqual(notified, ['root-1', 'root-2'], 'unsubscribed listener must not fire')
    assert.deepEqual(first.runtime.runtimeState.resolveActivation('root-2', 'standard'), { active: false, source: 'session' })
    first.runtime.runtimeState.flushState()

    const second = mount({
      persist: true,
      stateFile: file,
      config: { enabledByDefault: false, defaultPresets: 'standard\nptc' },
    })
    assert.equal(second.runtime.runtimeState.getActivation('root-1'), true)
    assert.equal(second.runtime.runtimeState.getActivation('root-2'), false)
    second.runtime.runtimeState.clearActivation('root-1')
    assert.equal(second.runtime.runtimeState.getActivation('root-1'), undefined)
    // After clearing, defaults decide again.
    assert.deepEqual(second.runtime.runtimeState.resolveActivation('root-1', 'minimal'), { active: false, source: 'global-default' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('activation defaults changed on the mounted config row notify listeners (ARCH-03)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-activation-defaults-'))
  try {
    const file = join(dir, 'state.json')
    const config = { enabledByDefault: false, defaultPresets: '' }
    // A fake settings service lets publishPatch succeed and mutate the config row.
    const { ctx, listeners } = makeCtx({})
    const settings = {
      writable: true,
      describe: () => [{ ns: 'agy-planner-config', revision: 1, value: { ...config } }],
      async update(_ns, patch) { Object.assign(config, patch) },
    }
    ctx.get = (name) => {
      if (name === 'settings') return settings
      return undefined
    }
    const runtime = mountConfig(ctx, config, {
      reader: tier => ({ present: true, model: `m-${tier}` }),
      schedule: () => 0,
      cancel: () => {},
      stateFile: file,
      persist: true,
    })
    const notified = []
    runtime.runtimeState.onActivationChange(rootId => notified.push(rootId))
    assert.equal(await runtime.publishPatch({ enabledByDefault: true }), true)
    assert.deepEqual(notified, [undefined])
    assert.deepEqual(runtime.runtimeState.resolveActivation('root-x', 'minimal'), { active: true, source: 'global-default' })
    assert.equal(await runtime.publishPatch({ defaultPresets: 'ptc' }), true)
    assert.deepEqual(notified, [undefined, undefined])
    assert.deepEqual(runtime.runtimeState.resolveActivation('root-x', 'ptc'), { active: true, source: 'preset-default' })
    assert.equal(listeners.has('session/event'), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('switching the host preset of an active preset-default session preserves activation (ARCH-03)', () => {
  const { runtime, listeners } = mount({ config: { enabledByDefault: false, defaultPresets: 'standard' } })
  const handlers = listeners.get('session/event') ?? []
  assert.equal(handlers.length, 1)
  const standardSession = {
    id: 'root-switch',
    header: { id: 'root-switch', agentPreset: 'standard' },
    snapshotEvents: () => [
      { type: 'user/message', data: {} },
      { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } },
    ],
  }
  handlers[0](standardSession, { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } })
  assert.equal(runtime.runtimeState.getActivation('root-switch'), true, 'Standard → PTC must not flip off')

  // Switching between two listed presets needs no override.
  const both = mount({ config: { enabledByDefault: false, defaultPresets: 'standard\nptc' } })
  both.listeners.get('session/event')[0](standardSession, { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } })
  assert.equal(both.runtime.runtimeState.getActivation('root-switch'), undefined)

  // An explicit session switch is never overwritten by the preset listener.
  const explicit = mount({ config: { enabledByDefault: false, defaultPresets: 'standard\nptc' } })
  explicit.runtime.runtimeState.setActivation('root-off', false)
  const offSession = {
    id: 'root-off',
    header: { id: 'root-off', agentPreset: 'standard' },
    snapshotEvents: () => [{ type: 'agent-preset/selected', data: { agentPreset: 'ptc' } }],
  }
  explicit.listeners.get('session/event')[0](offSession, { type: 'agent-preset/selected', data: { agentPreset: 'ptc' } })
  assert.equal(explicit.runtime.runtimeState.getActivation('root-off'), false)
})

test('a blank session follows the newly selected preset instead of being pinned (ARCH-03)', () => {
  const { runtime, listeners } = mount({ config: { enabledByDefault: false, defaultPresets: 'standard' } })
  const blank = {
    id: 'root-blank',
    header: { id: 'root-blank', agentPreset: 'standard' },
    snapshotEvents: () => [{ type: 'agent-preset/selected', data: { agentPreset: 'minimal' } }],
  }
  listeners.get('session/event')[0](blank, { type: 'agent-preset/selected', data: { agentPreset: 'minimal' } })
  assert.equal(runtime.runtimeState.getActivation('root-blank'), undefined,
    'a still-blank session must not turn defaultPresets into a session override')
  assert.deepEqual(runtime.runtimeState.resolveActivation('root-blank', 'minimal'),
    { active: false, source: 'global-default' })
})

test('a child session preset event does not pin the task root activation (ARCH-03)', () => {
  const root = {
    id: 'root-child',
    header: { id: 'root-child', agentPreset: 'standard' },
    // The root already has work, so only the child-event guard keeps its
    // activation from being pinned by the child's preset selection.
    snapshotEvents: () => [{ type: 'user/message', data: {} }],
  }
  const child = {
    id: 'child-child',
    header: { id: 'child-child', parentSession: 'root-child', agentPreset: 'minimal' },
    snapshotEvents: () => [{ type: 'agent-preset/selected', data: { agentPreset: 'minimal' } }],
  }
  const sessions = new Map([['root-child', root], ['child-child', child]])
  const { runtime, listeners } = mount({
    config: { enabledByDefault: false, defaultPresets: 'standard' },
    sessions,
  })
  listeners.get('session/event')[0](child, { type: 'agent-preset/selected', data: { agentPreset: 'minimal' } })
  assert.equal(runtime.runtimeState.getActivation('root-child'), undefined)
  assert.deepEqual(runtime.runtimeState.resolveActivation('root-child', 'standard'),
    { active: true, source: 'preset-default' })
})

test('settings/document-updated re-syncs activation for string and object payloads', () => {
  const { runtime, listeners } = mount({ config: { enabledByDefault: false, defaultPresets: '' } })
  const notified = []
  runtime.runtimeState.onActivationChange(rootId => notified.push(rootId))
  for (const handler of listeners.get('settings/document-updated') ?? []) {
    handler('agy-planner-config', 1)
    handler({ ns: 'agy-planner-config' }, 2)
    handler('other', 3)
  }
  assert.deepEqual(notified, [undefined, undefined])
})

test('runtime activation reads merged disk updates from the store', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-activation-merge-'))
  try {
    const file = join(dir, 'state.json')
    const first = createRuntimeState({ stateFile: file, flushMs: 0 })
    const second = createRuntimeState({ stateFile: file, flushMs: 0 })
    second.setActivation('root-b', true)
    second.flushState()
    first.setActivation('root-a', true)
    first.flushState()
    assert.equal(first.getActivation('root-b'), true,
      'a merge from another window must be visible through getActivation')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
