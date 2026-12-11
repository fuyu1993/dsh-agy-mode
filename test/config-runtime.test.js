import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createRuntimeState, mountConfig } from '../config-runtime.js'

/** A Cordis-like context exposing just what mounting needs. */
function makeCtx({ spawn } = {}) {
  const spawned = []
  const ctx = {
    provide() {},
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
  return { ctx, spawned }
}

function mount(options = {}) {
  const { ctx, spawned } = makeCtx(options)
  const runtime = mountConfig(ctx, options.config ?? {}, {
    reader: tier => ({ present: true, model: `m-${tier}` }),
    schedule: () => 0,
    cancel: () => {},
    stateFile: options.stateFile,
    persist: options.persist,
  })
  return { runtime, spawned, ctx }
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
