import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync as nodeRealpathSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir as osTmpdir } from 'node:os'
import { join, resolve as resolvePath } from 'node:path'

import {
  AGY_TOOLS,
  AGY_EFFORTS,
  COLLABORATION_GUIDANCE,
  INACTIVE_SESSION_MESSAGE,
  PROMPT_LIMIT_BYTES,
  accountRestrictionHint,
  apply,
  authHint,
  boundedSet,
  buildCollaborationGuidance,
  clipToUnits,
  failureHint,
  installLegacyPresetBridge,
  inject,
  isUntrackedNoise,
  parsePorcelainStatus,
  prioritizeAndClipDiff,
  promptUnits,
  reconcileEffort,
  renderReview,
  resolveVerdict,
  validateStructuredReview,
  summarise,
  transientHint,
  workspaceHint,
  workspaceSnapshot,
} from '../index.js'
import { collectUntrackedDiffs, porcelainPath } from '../agy-git.js'
import { createReader } from '../config-model.js'
import { createRuntimeState } from '../config-runtime.js'

// Windows' JS realpathSync can keep the 8.3 short form (RUNNER~1), while the
// plugin uses fs.promises.realpath, which resolves to the long form. Use the
// native form in expectations and start every temp dir from the canonical root
// so path comparisons agree on all three platforms.
const realpathSync = nodeRealpathSync.native ?? nodeRealpathSync
const tmpdir = () => realpathSync(osTmpdir())

function makeAgent({ id = 'root-1', parentSession = undefined, depth = 0, cwd = process.cwd(), preset = 'agy' } = {}) {
  const steered = []
  return {
    steered,
    agent: {
      session: {
        id,
        header: {
          id,
          parentSession,
          delegationDepth: depth,
          cwd,
          // Existing fixtures model the historical active preset; cross-mode
          // activation tests pass an explicit preset/override instead.
          ...preset === undefined ? {} : { agentPreset: preset },
        },
      },
      steer(msg) {
        steered.push(msg)
      },
    },
  }
}

function makeMockCtx({ spawnHandler, liveAgents = [], executors = {}, runtimeState } = {}) {
  const tools = new Map()
  const guards = []
  const listeners = new Map()
  const sessions = new Map()
  const spawned = []

  const ctx = {
    tools: {
      register(def) {
        tools.set(def.name, def)
      },
      guard(fn) {
        guards.push(fn)
        return () => {}
      },
    },
    subprocess: {
      async resolveExecutable(cmd) {
        return cmd
      },
      spawn(opts) {
        spawned.push(opts)
        const result = spawnHandler ? spawnHandler(opts, spawned.length - 1) : { exitCode: 0, stdout: '{}', stderr: '' }
        const donePromise = Promise.resolve(result).then((res) => ({
          exitCode: res.exitCode ?? 0,
          stdout: res.stdout ?? '',
          stderr: res.stderr ?? '',
        }))
        let resolved = { exitCode: 0, stdout: '', stderr: '' }
        const wrappedDone = donePromise.then((res) => {
          resolved = res
          return { exitCode: res.exitCode }
        })
        // `offsetReader` opts a test into the incremental protocol the real
        // provider uses (a `nextOffset` per read); without it the reader is the
        // legacy one-shot shape, which is what exercises runAgy's fallback.
        // Evaluated inside readFrom: at spawn time `done` has not resolved yet, so
        // `resolved` is still the empty default and the flag would read false.
        const wantsOffsets = () => resolved.offsetReader === true || opts.offsetReader === true
        return {
          done: wrappedDone,
          collected: {
            stdout: {
              readFrom(fromByte = 0) {
                const text = resolved.stdout ?? ''
                if (wantsOffsets()) {
                  const slice = text.slice(fromByte)
                  return { text: slice, nextOffset: text.length, lossy: false }
                }
                return { text }
              },
            },
            stderr: { readFrom: () => ({ text: resolved.stderr }) },
          },
        }
      },
    },
    effect(factory) {
      factory()
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
    get(service) {
      if (service === 'agents') return { list: () => liveAgents }
      if (service === 'sessions') return sessions
      if (service === 'agyRuntimeState') return runtimeState
      return undefined
    },
  }

  async function callTool(name, args, agent, options = {}) {
    const def = tools.get(name)
    const execution = {
      name,
      ...(options.argumentsField === 'arguments' ? { arguments: args } : { args }),
      agent,
      signal: new AbortController().signal,
    }
    for (const guard of guards) {
      const denied = guard(execution)
      if (denied !== undefined) return { isError: true, denied }
    }
    const executeChain = async () => {
      // A tool with a real side effect runs it here, so middleware that samples
      // the workspace before and after a call sees what a real call would do.
      const sideEffect = executors[name]
      const sideEffectResult = sideEffect === undefined ? undefined : await sideEffect(args, agent)
      // A failing tool (`isError: true`) is a normal result from the Host's
      // perspective: a shell command may exit non-zero after writing files. An
      // executor can model that by returning `{ isError: true, … }`.
      if (sideEffectResult !== undefined && typeof sideEffectResult === 'object' && typeof sideEffectResult.isError === 'boolean') {
        return sideEffectResult
      }
      if (def === undefined) {
        return { isError: false, value: args?.mockResult ?? 'ok' }
      }
      const value = await def.execute(args, { agent, signal: execution.signal })
      return { isError: false, value }
    }
    const toolExecuteListeners = listeners.get('tools/execute') ?? []
    let idx = 0
    const next = async () => {
      if (idx < toolExecuteListeners.length) {
        const fn = toolExecuteListeners[idx++]
        return fn(execution, next)
      }
      return executeChain()
    }
    return next()
  }

  async function stopTurn(agent, turn = 1) {
    for (const fn of listeners.get('agent/turn-stopping') ?? []) {
      await fn({ agent, turn })
    }
  }

  async function emit(event, payload) {
    for (const fn of listeners.get(event) ?? []) {
      await fn(payload)
    }
  }

  return { ctx, tools, guards, listeners, sessions, spawned, callTool, stopTurn, emit }
}

/** Subprocess wrapper that executes real `git` commands when spawned, and mocks `agy`. */
function withRealGit(agyHandler) {
  return (opts, index) => {
    const [cmd, ...rest] = opts.argv
    if (cmd === 'git') {
      try {
        const stdout = execFileSync('git', rest, { cwd: opts.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
        return { exitCode: 0, stdout, stderr: '' }
      } catch (err) {
        return { exitCode: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' }
      }
    }
    return agyHandler(opts, index)
  }
}

/**
 * True when a mocked spawn is the preflight shell. The planner hands the
 * preflight command to /bin/sh on POSIX and to ComSpec /d /s /c on Windows, so
 * tests must recognise both shapes instead of only /bin/sh.
 */
function isPreflightShell(opts) {
  const first = String(opts.argv[0])
  if (first === '/bin/sh') return true
  if (process.platform !== 'win32') return false
  const base = first.split(/[\\/]/).pop().toLowerCase()
  return (base === 'cmd.exe' || base === 'cmd') && opts.argv.includes('/c')
}

test('pure helpers: reconcileEffort, resolveVerdict, hints, summarise, boundedSet', () => {
  assert.deepEqual(reconcileEffort('gemini-4-hydrogen', 'high'), { model: 'gemini-4-hydrogen', effort: 'high' })
  assert.deepEqual(reconcileEffort('gemini-4-hydrogen-high', 'low'), { model: 'gemini-4-hydrogen-high', effort: undefined, implied: 'high' })
  assert.deepEqual(reconcileEffort(undefined, 'medium'), { model: undefined, effort: 'medium' })

  assert.equal(resolveVerdict({ verdict: 'pass', findings: [] }), 'pass')
  assert.equal(resolveVerdict({ verdict: 'fail', findings: [{ severity: 'minor', problem: 'nitpick' }] }), 'pass')
  assert.equal(resolveVerdict({ verdict: 'pass', findings: [{ severity: 'major', problem: 'bug' }] }), 'fail')
  assert.equal(resolveVerdict({ verdict: 'fail', findings: [] }), 'fail')

  assert.match(authHint('error: not logged into Antigravity') ?? '', /Sign in/)
  assert.equal(authHint('some other error'), undefined)
  assert.equal(transientHint('HTTP 503 overloaded'), true)
  assert.equal(transientHint('invalid model selection'), false)

  assert.equal(summarise('  hello world  ', 5), 'hello\n…[truncated 6 chars]')

  const map = new Map()
  boundedSet(map, 'a', 1, 2)
  boundedSet(map, 'b', 2, 2)
  boundedSet(map, 'a', 10, 2)
  boundedSet(map, 'c', 3, 2)
  assert.deepEqual([...map.entries()], [['a', 10], ['c', 3]])
})

test('UX-01: Workspace policy and ToS failures are classified with the right advice', () => {
  const workspaceSamples = [
    'error: your Google Workspace AI Credits are exhausted for this billing period',
    'RESOURCE_EXHAUSTED: Workspace spending limit reached',
    '403: model gemini-4-neon is disabled by your administrator',
    'This model is not enabled for your organization',
    '403: Your Google Workspace account is disabled by your administrator',
    'Workspace user access is restricted by your administrator for model gemini-4-neon',
    'Enterprise policy violation: model disabled by administrator',
  ]
  for (const sample of workspaceSamples) {
    const hint = workspaceHint(sample)
    assert.match(hint ?? '', /administrator|gemini\.admin\.google\.com/, `expected Workspace advice for ${sample}`)
    // The consumer credit links are explicitly forbidden for Workspace accounts.
    assert.ok(!/one\.google\.com|\/credits/i.test(hint ?? ''), 'Workspace advice must not point at consumer credits')
    // A Workspace admin decision must win over the generic account-restriction
    // classifier even when it talks about an account or an enterprise policy.
    assert.equal(accountRestrictionHint(sample), undefined, `Workspace admin error must not read as ToS: ${sample}`)
    assert.match(failureHint(sample) ?? '', /gemini\.admin\.google\.com/, `failureHint must pick Workspace advice: ${sample}`)
  }
  assert.equal(workspaceHint('HTTP 429: rate limit exceeded'), undefined)
  assert.equal(workspaceHint('boom: authentication failed'), undefined)

  const tosSamples = [
    'Your account has been restricted due to a violation of the Terms of Service.',
    '403: ToS violation detected for this account',
    'This account is suspended pending review',
    'Your account has been restricted for a policy violation',
  ]
  for (const sample of tosSamples) {
    const hint = accountRestrictionHint(sample)
    assert.match(hint ?? '', /Terms of Service|appeal/i, `expected ToS advice for ${sample}`)
    assert.match(hint ?? '', /Retrying will not help/i)
  }
  assert.equal(accountRestrictionHint('HTTP 503 overloaded'), undefined)
  // Ordinary CLI / gateway messages that merely contain "user", "review",
  // "flag" or "policy" must stay ordinary errors (and keep their retry).
  for (const sample of [
    '503 Service Unavailable: user requested review timed out',
    'error: user flag --foo is unknown',
    'output violates content policy',
  ]) {
    assert.equal(accountRestrictionHint(sample), undefined, `not an account restriction: ${sample}`)
    assert.equal(failureHint(sample), undefined, `must not classify as a fast failure: ${sample}`)
  }
  assert.equal(transientHint('503 Service Unavailable: user requested review timed out'), true)
  // The most specific diagnosis wins: account restriction is checked before
  // the generic entitlement/rate-limit hints, Workspace before auth.
  assert.match(failureHint('403: account suspended due to a Terms of Service violation') ?? '', /Terms of Service/)
  assert.match(failureHint('Workspace AI Credits exhausted') ?? '', /gemini\.admin\.google\.com/)
  assert.match(failureHint('not logged into Antigravity') ?? '', /Sign in/)
  assert.match(failureHint('HTTP 429: rate limit exceeded') ?? '', /rate-limited/)
  assert.equal(failureHint('invalid model selection'), undefined)
})

test('UX-01: a Workspace policy or ToS failure is a fast failure with zero retries', async () => {
  const samples = [
    'error: Workspace AI Credits exhausted for your organization',
    'error: Your account has been restricted due to a Terms of Service violation',
  ]
  for (const [index, stderr] of samples.entries()) {
    const { ctx, callTool, spawned } = makeMockCtx({
      spawnHandler: () => ({ exitCode: 1, stdout: '', stderr }),
    })
    apply(ctx, { retries: 2 })
    const agent = makeAgent({ id: `root-fast-${index}`, depth: 0 }).agent
    await assert.rejects(() => callTool('agy_consult', { prompt: 'x' }, agent), /Google Workspace \/ Gemini Enterprise policy|restricted or flagged for a Terms of Service/i)
    assert.equal(spawned.length, 1, 'a policy/ToS failure must not be retried')
  }
})

test('UX-01: effort none reaches the agy argv and a -none model suffix is implied', async () => {
  const { ctx, callTool, spawned } = makeMockCtx({
    spawnHandler: () => ({
      exitCode: 0,
      stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'conv-none', num_turns: 1, response: 'ok' }),
      stderr: '',
    }),
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-effort-none', depth: 0 }).agent
  const outcome = await callTool('agy_consult', { prompt: 'x', effort: 'none' }, agent)
  assert.equal(outcome.isError, false)
  const argv = spawned[0].argv
  assert.equal(argv[argv.indexOf('--effort') + 1], 'none')
  assert.deepEqual(reconcileEffort('gemini-3.8-flash-none', 'low'), { model: 'gemini-3.8-flash-none', effort: undefined, implied: 'none' })
})

test('V1.1.1-FIX-01: validateStructuredReview rejects malformed review shapes and resolveVerdict stays closed', () => {
  // The malformed answers that used to resolve to "pass" and open the gate.
  const malformed = [
    {},
    undefined,
    null,
    { verdict: 'error', findings: [] },
    { verdict: 'fail', findings: [{ severity: 'critical', problem: 'x' }] },
    { verdict: 'pass' },
    { verdict: 'pass', findings: [{ problem: 'no severity' }] },
    { verdict: 'pass', findings: [{ severity: 'major' }] },
    { verdict: 'pass', findings: [{ severity: 'major', problem: '   ' }] },
    { verdict: 'pass', findings: [{ severity: 'major', problem: 7 }] },
    { verdict: 'pass', findings: ['not an object'] },
    { verdict: 'pass', findings: [] , extra: true, summary: 12 },
  ]
  for (const sample of malformed.slice(0, 11)) {
    assert.throws(() => validateStructuredReview(sample), /quality gate stays closed/, `expected a throw for ${JSON.stringify(sample)}`)
    // Even if a caller skipped the validator, the verdict must not read as pass.
    assert.equal(resolveVerdict(sample), 'fail', `expected fail for ${JSON.stringify(sample)}`)
  }

  // The last sample is a legal pass with a non-string summary: normalized, not rejected.
  assert.deepEqual(validateStructuredReview(malformed[11]), { verdict: 'pass', summary: '', findings: [] })

  // Legal shapes keep working, including pass-with-notes.
  assert.equal(resolveVerdict(validateStructuredReview({ verdict: 'pass', summary: 'ok', findings: [] })), 'pass')
  const notes = validateStructuredReview({ verdict: 'fail', summary: 'nits', findings: [{ severity: 'nit', problem: 'typo' }] })
  assert.equal(resolveVerdict(notes), 'pass')
  const blocking = validateStructuredReview({ verdict: 'pass', summary: 'bug', findings: [{ severity: 'major', problem: 'crash' }] })
  assert.equal(resolveVerdict(blocking), 'fail')
  // Findings are normalized without inventing fields.
  assert.deepEqual(
    validateStructuredReview({ verdict: 'fail', summary: 'x', findings: [{ severity: 'minor', file: 'a.js', line: 3, problem: 'p', fix: 'f' }] }).findings,
    [{ severity: 'minor', file: 'a.js', line: 3, problem: 'p', fix: 'f' }],
  )
  assert.deepEqual(
    validateStructuredReview({ verdict: 'fail', summary: 'x', findings: [{ severity: 'minor', problem: 'p', file: '', line: 1.5 }] }).findings,
    [{ severity: 'minor', problem: 'p' }],
  )
})

test('V1.1.1-FIX-01: a malformed structured review fails the tool instead of opening the gate', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix01-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    let reviewOutcome = {}
    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    const { ctx, sessions, callTool, stopTurn } = makeMockCtx({
      spawnHandler: withRealGit(() => ({
        exitCode: 0,
        stdout: JSON.stringify({
          status: 'SUCCESS',
          conversation_id: 'conv-bad',
          num_turns: 1,
          response: '',
          structured_output: reviewOutcome,
        }),
        stderr: '',
      })),
      executors: {
        edit: () => writeFileSync(join(dir, 'app.js'), 'export const a = 2\n'),
      },
    })
    sessions.set('root-1', root.agent.session)
    apply(ctx, { maxReviewRounds: 2 })

    await callTool('edit', { path: 'app.js' }, root.agent)
    // `{}` is not a review: the call throws and no verdict is reported.
    await assert.rejects(() => callTool('agy_review', {}, root.agent), /quality gate stays closed/)
    // The gate is still shut: closing the turn still demands a real review.
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1)

    // A legal answer on the retry goes through unchanged.
    reviewOutcome = { verdict: 'fail', summary: 'nits only', findings: [{ severity: 'nit', problem: 'typo' }] }
    const ok = await callTool('agy_review', {}, root.agent)
    assert.equal(ok.isError, false)
    assert.equal(ok.value.verdict, 'pass')
    assert.deepEqual(ok.value.findings, [{ severity: 'nit', problem: 'typo' }])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})


test('V1.1.1-FIX-03: a failing shell call that wrote to disk still marks the task dirty and survives restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix03-'))
  const stateDir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix03-state-'))
  const stateFile = join(stateDir, 'state.json')
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const firstState = createRuntimeState({ stateFile, flushMs: 0 })
    const root = makeAgent({ id: 'root-fix03', depth: 0, cwd: dir })
    const { ctx, sessions, callTool, stopTurn } = makeMockCtx({
      runtimeState: firstState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
      executors: {
        bash: (args) => {
          const command = String(args?.command ?? '')
          if (command.includes('exit 1')) {
            writeFileSync(join(dir, 'app.js'), 'export const a = 7\n')
            return { isError: true }
          }
          if (command.startsWith('grep')) return { isError: true }
          return undefined
        },
      },
    })
    sessions.set('root-fix03', root.agent.session)
    apply(ctx)

    // A read-only failure (`grep` exits 1 when nothing matched) must not dirty.
    const readonly = await callTool('bash', { command: 'grep -q nothing app.js' }, root.agent)
    assert.equal(readonly.isError, true)
    assert.notEqual(firstState.getRecord('root-fix03')?.gate?.state, 'dirty')
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 0)

    // A formatter/generator that wrote before exiting non-zero: still dirty.
    const failed = await callTool('bash', { command: 'echo 7 > app.js && exit 1' }, root.agent)
    assert.equal(failed.isError, true)
    assert.equal(firstState.getRecord('root-fix03')?.gate?.state, 'dirty')
    await stopTurn(root.agent, 2)
    assert.equal(root.steered.length, 1)
    assert.match(root.steered[0].content[0].text, /agy_review/)

    // The durable gate agrees after a restart: the same reminder is issued,
    // not lost because the failing call never reported a change.
    firstState.flushState()
    const secondState = createRuntimeState({ stateFile, flushMs: 0 })
    const second = makeMockCtx({ runtimeState: secondState })
    apply(second.ctx)
    const after = makeAgent({ id: 'root-fix03', cwd: dir })
    assert.equal(secondState.getRecord('root-fix03')?.gate?.state, 'dirty')
    await second.stopTurn(after.agent, 1)
    assert.equal(after.steered.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-03: a failed file-tool call is marked dirty conservatively', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix03-file-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix03-file', depth: 0, cwd: dir })
    const { ctx, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
      // Models a write that failed after partially replacing the file.
      executors: { write: () => ({ isError: true }) },
    })
    apply(ctx)
    const result = await callTool('write', { path: 'app.js' }, root.agent)
    assert.equal(result.isError, true)
    assert.equal(runtimeState.getRecord('root-fix03-file')?.gate?.state, 'dirty')
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-04: a shell workdir or cross-directory write dirties the target checkout and a review there clears it', async () => {
  const dirA = mkdtempSync(join(tmpdir(), 'dsh-agy-fix04-a-'))
  const dirB = mkdtempSync(join(tmpdir(), 'dsh-agy-fix04-b-'))
  try {
    for (const dir of [dirA, dirB]) {
      initRepo(dir)
      writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
      execFileSync('git', ['add', '.'], { cwd: dir })
      execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    }
    const realA = realpathSync(dirA)
    const realB = realpathSync(dirB)
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix04', depth: 0, cwd: dirA })
    const { ctx, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
      executors: {
        bash: (args) => {
          if (args?.workdir === dirB && String(args.command).includes('write')) {
            writeFileSync(join(dirB, 'app.js'), 'export const a = 2\n')
          }
        },
        write: (args) => {
          if (typeof args?.path === 'string' && args.path.startsWith(dirB)) {
            writeFileSync(join(dirB, 'app.js'), 'export const a = 3\n')
          }
        },
      },
    })
    apply(ctx, { allowedRoots: [dirB] })
    const dirtyKeys = () => (runtimeState.getGate('root-fix04')?.dirtyCwds ?? []).map(entry => entry[0])

    // A read-only command that only changes `workdir` must not dirty anything.
    await callTool('bash', { command: 'git status', workdir: dirB }, root.agent)
    assert.deepEqual(dirtyKeys(), [])
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 0)

    // A shell `workdir` in checkout B marks B — not the session's A — dirty.
    await callTool('bash', { command: 'node generate.js && echo write', workdir: dirB }, root.agent)
    assert.deepEqual(dirtyKeys(), [realB], 'the dirty key is B, normalized to its repository root')
    assert.equal(runtimeState.getRecord('root-fix04')?.gate?.state, 'dirty')
    await stopTurn(root.agent, 2)
    assert.equal(root.steered.length, 1)

    // A review run in B covers B and clears it; A was never dirty.
    const cleared = await callTool('agy_review', { cwd: dirB }, root.agent)
    assert.equal(cleared.isError, false)
    assert.deepEqual(dirtyKeys(), [])
    assert.equal(runtimeState.getRecord('root-fix04')?.gate?.state, 'clean')
    await stopTurn(root.agent, 3)
    assert.equal(root.steered.length, 1, 'a clean gate does not remind again')

    // A cross-directory `write` from the A session dirties B through its target path.
    const written = await callTool('write', { path: join(dirB, 'app.js'), content: 'x' }, root.agent)
    assert.equal(written.isError, false)
    assert.deepEqual(dirtyKeys(), [realB])
    const clearedAgain = await callTool('agy_review', { cwd: dirB }, root.agent)
    assert.equal(clearedAgain.isError, false)
    assert.deepEqual(dirtyKeys(), [])
    assert.notEqual(realA, realB)
  } finally {
    rmSync(dirA, { recursive: true, force: true })
    rmSync(dirB, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-04: a subdirectory edit is cleared by a root review and a root edit by a subdirectory review', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix04-sub-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'sub'), { recursive: true })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    writeFileSync(join(dir, 'sub', 'a.js'), 'export const b = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    const real = realpathSync(dir)
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix04-sub', depth: 0, cwd: dir })
    const { ctx, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
      executors: {
        bash: (args) => {
          if (args?.workdir === join(dir, 'sub') && String(args.command).includes('write')) {
            writeFileSync(join(dir, 'sub', 'a.js'), 'export const b = 2\n')
          }
        },
        write: () => writeFileSync(join(dir, 'sub', 'a.js'), 'export const b = 3\n'),
        apply_patch: () => writeFileSync(join(dir, 'sub', 'a.js'), 'export const b = 4\n'),
      },
    })
    apply(ctx)
    const dirtyKeys = () => (runtimeState.getGate('root-fix04-sub')?.dirtyCwds ?? []).map(entry => entry[0])

    // Subdirectory shell `workdir` → normalized dirty key is the repository root.
    await callTool('bash', { command: 'echo write', workdir: join(dir, 'sub') }, root.agent)
    assert.deepEqual(dirtyKeys(), [real])
    // A review at the repository root clears the subdirectory's dirty entry.
    const rootReview = await callTool('agy_review', {}, root.agent)
    assert.equal(rootReview.isError, false)
    assert.deepEqual(dirtyKeys(), [])
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 0)

    // A relative `write` into the subdirectory is dirty, and a review pointed at
    // the subdirectory clears it.
    await callTool('write', { path: 'sub/a.js', content: 'x' }, root.agent)
    assert.deepEqual(dirtyKeys(), [real])
    const subReview = await callTool('agy_review', { cwd: join(dir, 'sub') }, root.agent)
    assert.equal(subReview.isError, false)
    assert.deepEqual(dirtyKeys(), [])

    // `apply_patch` names its targets in the patch text.
    await callTool('apply_patch', { input: '*** Begin Patch\n*** Update File: sub/a.js\n@@\n-a\n+b\n*** End Patch\n' }, root.agent)
    assert.deepEqual(dirtyKeys(), [real])

    // Clear again, then a read-only `workdir` command in the subdirectory
    // leaves the gate clean.
    const clearedAgain = await callTool('agy_review', {}, root.agent)
    assert.equal(clearedAgain.isError, false)
    assert.deepEqual(dirtyKeys(), [])
    await callTool('bash', { command: 'git status', workdir: join(dir, 'sub') }, root.agent)
    assert.deepEqual(dirtyKeys(), [])
    await stopTurn(root.agent, 2)
    assert.equal(root.steered.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-05: a clipped source diff makes the review partial and never opens the gate', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix05-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 0\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    const startHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()
    const real = realpathSync(dir)
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix05', depth: 0, cwd: dir })
    const { ctx, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
      executors: {
        edit: () => writeFileSync(join(dir, 'src', 'app.js'), Array.from({ length: 400 }, (_, i) => `export const v${i} = ${i}`).join('\n') + '\n'),
      },
    })
    apply(ctx, { diffMaxBytes: 600 })
    await callTool('edit', { path: 'src/app.js' }, root.agent)
    // The task commits its work; the baseline must only move on a complete pass.
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'task work'], { cwd: dir })
    const secondHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()
    assert.notEqual(startHead, secondHead)

    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.equal(result.value.verdict, 'pass', 'agy judged what it was shown')
    assert.equal(result.value.partial, true)
    assert.ok(result.value.omittedFiles.includes('src/app.js'))
    assert.match(result.value.review, /PARTIAL REVIEW — not signed off/)
    // The gate stays closed and the baseline did not move.
    assert.equal(runtimeState.getRecord('root-fix05')?.gate?.state, 'fail')
    assert.equal(runtimeState.getGate('root-fix05')?.dirtyCwds.length, 1)
    assert.equal(runtimeState.getBaseHead(`root-fix05\0${real}`), startHead)
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1)
    assert.match(root.steered[0].content[0].text, /scope: "repo"/)

    // A complete review (scope: repo) is the way out: it signs off and moves the baseline.
    const complete = await callTool('agy_review', { scope: 'repo', work: 'rewrote src/app.js' }, root.agent)
    assert.equal(complete.isError, false)
    assert.equal(complete.value.partial, undefined)
    assert.equal(runtimeState.getRecord('root-fix05')?.gate?.state, 'clean')
    assert.equal(runtimeState.getGate('root-fix05')?.dirtyCwds.length, 0)
    assert.equal(runtimeState.getBaseHead(`root-fix05\0${real}`), secondHead)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-05: a diff-scoped review with no room for the diff is refused, not silently signed off', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix05-room-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 0\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix05-room', depth: 0, cwd: dir })
    const agyCalls = []
    const { ctx, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit((opts) => {
        if (opts.argv[0] !== 'git') agyCalls.push(opts.argv)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
      executors: { edit: () => writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 1\n') },
    })
    apply(ctx, { maxPromptBytes: 4000 })
    await callTool('edit', { path: 'src/app.js' }, root.agent)

    // Evidence that eats the whole prompt budget leaves no room for the diff:
    // the call is refused before any agy process is started.
    await assert.rejects(
      () => callTool('agy_review', { evidence: 'x'.repeat(4000) }, root.agent),
      /no room for the diff/,
    )
    assert.equal(agyCalls.length, 0, 'no agy process may be launched for a refused diff review')
    // Still dirty, still reminds the caller to get a real review.
    assert.equal(runtimeState.getGate('root-fix05-room')?.dirtyCwds.length, 1)
    assert.equal(runtimeState.getRecord('root-fix05-room')?.reviews?.length ?? 0, 0)
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1)

    // A normal-sized evidence prompt still reviews fine on this budget.
    const ok = await callTool('agy_review', { evidence: 'ran node --test' }, root.agent)
    assert.equal(ok.isError, false)
    assert.equal(ok.value.verdict, 'pass')
    assert.equal(ok.value.partial, undefined)
    assert.equal(agyCalls.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-05: clipping only lockfiles or build artifacts does not block a normal pass', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix05-lock-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 0\n')
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, deps: {} }, null, 2) + '\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix05-lock', depth: 0, cwd: dir })
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
      executors: {
        edit: () => {
          writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 1\n')
          writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({
            lockfileVersion: 3,
            deps: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`pkg-${i}`, { version: `1.0.${i}`, resolved: `https://example.invalid/pkg-${i}.tgz` }])),
          }, null, 2) + '\n')
        },
      },
    })
    apply(ctx, { diffMaxBytes: 900 })
    await callTool('edit', { path: 'src/app.js' }, root.agent)
    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.equal(result.value.verdict, 'pass')
    assert.equal(result.value.partial, undefined, 'a lockfile-only clip is not a partial review')
    assert.equal(runtimeState.getRecord('root-fix05-lock')?.gate?.state, 'clean')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-05: an omitted non-noise untracked file makes the review partial too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix05-untracked-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'README.md'), '# x\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix05-untracked', depth: 0, cwd: dir })
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
      executors: { write: () => writeFileSync(join(dir, 'notes.txt'), 'a line of notes\n'.repeat(600)) },
    })
    apply(ctx, { diffMaxBytes: 500 })
    await callTool('write', { path: 'notes.txt', content: 'x' }, root.agent)
    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.equal(result.value.verdict, 'pass')
    assert.equal(result.value.partial, true)
    assert.ok(result.value.omittedFiles.some(file => file.startsWith('notes.txt')))
    assert.equal(runtimeState.getRecord('root-fix05-untracked')?.gate?.state, 'fail')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-06: a pass in one checkout keeps another checkout\'s blockers, rounds and reminder', async () => {
  const dirA = mkdtempSync(join(tmpdir(), 'dsh-agy-fix06-a-'))
  const dirB = mkdtempSync(join(tmpdir(), 'dsh-agy-fix06-b-'))
  try {
    for (const dir of [dirA, dirB]) {
      initRepo(dir)
      writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
      execFileSync('git', ['add', '.'], { cwd: dir })
      execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    }
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix06-a', depth: 0, cwd: dirA })
    let outcome = { verdict: 'fail', summary: 'B is broken', findings: [{ severity: 'blocker', problem: 'B breaks' }] }
    const { ctx, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({
        exitCode: 0,
        stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'c1', num_turns: 1, response: '', structured_output: outcome }),
        stderr: '',
      })),
      executors: {
        write: (args) => {
          if (typeof args?.path === 'string' && args.path.startsWith(dirB)) writeFileSync(join(dirB, 'app.js'), 'export const a = 2\n')
        },
        edit: () => writeFileSync(join(dirA, 'app.js'), 'export const a = 3\n'),
      },
    })
    apply(ctx, { allowedRoots: [dirB], maxReviewRounds: 3 })

    // B is reviewed first and fails with a blocker.
    await callTool('write', { path: join(dirB, 'app.js'), content: 'x' }, root.agent)
    const failed = await callTool('agy_review', { cwd: dirB }, root.agent)
    assert.equal(failed.value.verdict, 'fail')
    assert.equal(runtimeState.getRecord('root-fix06-a')?.gate?.rounds, 1)

    // Now A is changed and passes. B's blocker, round count and reminder survive.
    outcome = { verdict: 'pass', summary: 'A is fine', findings: [] }
    await callTool('edit', { path: 'app.js' }, root.agent)
    const passed = await callTool('agy_review', {}, root.agent)
    assert.equal(passed.value.verdict, 'pass')
    const gate = runtimeState.getRecord('root-fix06-a')?.gate
    assert.equal(gate.state, 'fail')
    assert.equal(gate.rounds, 1, 'A pass must not reset B round count')
    assert.deepEqual(gate.unresolved.map(finding => finding.problem), ['B breaks'])
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1)
    assert.match(root.steered[0].content[0].text, /B breaks/)
  } finally {
    rmSync(dirA, { recursive: true, force: true })
    rmSync(dirB, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-06: a concurrent edit in another checkout does not invalidate a pass in A', async () => {
  const dirA = mkdtempSync(join(tmpdir(), 'dsh-agy-fix06-par-a-'))
  const dirB = mkdtempSync(join(tmpdir(), 'dsh-agy-fix06-par-b-'))
  try {
    for (const dir of [dirA, dirB]) {
      initRepo(dir)
      writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
      execFileSync('git', ['add', '.'], { cwd: dir })
      execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    }
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix06-par', depth: 0, cwd: dirA })
    const child = makeAgent({ id: 'child-fix06-par', parentSession: 'root-fix06-par', depth: 1, cwd: dirA })
    let onSpawn
    const { ctx, sessions, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(async () => {
        if (onSpawn !== undefined) {
          const callback = onSpawn
          onSpawn = undefined
          await callback()
        }
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
      executors: {
        write: (args) => {
          if (typeof args?.path === 'string' && args.path.startsWith(dirB)) writeFileSync(join(dirB, 'app.js'), 'export const a = 9\n')
        },
        edit: () => writeFileSync(join(dirA, 'app.js'), 'export const a = 2\n'),
      },
    })
    sessions.set('root-fix06-par', root.agent.session)
    sessions.set('child-fix06-par', child.agent.session)
    apply(ctx, { allowedRoots: [dirB], maxReviewRounds: 3 })

    // Both checkouts hold unreviewed edits.
    await callTool('edit', { path: 'app.js' }, root.agent)
    await callTool('write', { path: join(dirB, 'app.js'), content: 'x' }, root.agent)

    // While A is being reviewed, the child edits B.
    onSpawn = () => callTool('write', { path: join(dirB, 'app.js'), content: 'y' }, child.agent)
    const review = await callTool('agy_review', {}, root.agent)
    // A's pass is valid: only B's epoch moved. B stays dirty and A is cleared.
    assert.equal(review.value.verdict, 'pass')
    const gate = runtimeState.getRecord('root-fix06-par')?.gate
    assert.equal(gate.state, 'dirty')
    assert.deepEqual(gate.cwds, [realpathSync(dirB)])
    assert.deepEqual(gate.unresolved, [])
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1)

    // Reviewing B afterwards clears the gate completely.
    const bReview = await callTool('agy_review', { cwd: dirB }, root.agent)
    assert.equal(bReview.value.verdict, 'pass')
    assert.equal(runtimeState.getRecord('root-fix06-par')?.gate?.state, 'clean')
    await stopTurn(root.agent, 2)
    assert.equal(root.steered.length, 1)
  } finally {
    rmSync(dirA, { recursive: true, force: true })
    rmSync(dirB, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-06: a same-directory concurrent edit records the pass as stale in history and gate, and survives restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix06-stale-'))
  const stateDir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix06-state-'))
  const stateFile = join(stateDir, 'state.json')
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState({ stateFile, flushMs: 0 })
    const root = makeAgent({ id: 'root-fix06-stale', depth: 0, cwd: dir })
    const child = makeAgent({ id: 'child-fix06-stale', parentSession: 'root-fix06-stale', depth: 1, cwd: dir })
    let onSpawn
    const { ctx, sessions, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(async (opts) => {
        if (onSpawn !== undefined) {
          const callback = onSpawn
          onSpawn = undefined
          await callback()
        }
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
      executors: {
        write: () => writeFileSync(join(dir, 'app.js'), 'export const a = 7\n'),
      },
    })
    sessions.set('root-fix06-stale', root.agent.session)
    sessions.set('child-fix06-stale', child.agent.session)
    apply(ctx)

    await callTool('write', { path: 'app.js' }, root.agent)
    onSpawn = () => callTool('write', { path: 'app.js' }, child.agent)
    const stale = await callTool('agy_review', {}, root.agent)
    // The caller sees stale, not agy's raw pass.
    assert.equal(stale.value.verdict, 'stale')
    assert.equal(stale.value.stale, true)
    assert.match(stale.value.review, /^agy review: STALE/)
    // History and gate agree, and the stale pass did not count as a round.
    const record = runtimeState.getRecord('root-fix06-stale')
    assert.equal(record.reviews.at(-1).verdict, 'stale')
    assert.equal(record.reviews.at(-1).stale, true)
    assert.equal(record.gate.state, 'stale')
    assert.equal(record.gate.stale, true)
    assert.equal(record.gate.rounds, 0)
    assert.match(record.gate.unresolved[0].problem, /changed while the review was running/)
    assert.equal(runtimeState.getGate('root-fix06-stale').dirtyCwds.length, 1)

    // The stale state is durable: a fresh process still shows it.
    runtimeState.flushState()
    const restarted = createRuntimeState({ stateFile, flushMs: 0 })
    apply(makeMockCtx({ runtimeState: restarted }).ctx)
    assert.equal(restarted.getRecord('root-fix06-stale')?.gate?.state, 'stale')
    assert.equal(restarted.getRecord('root-fix06-stale')?.gate?.rounds, 0)

    // A later review of the unchanged directory is a real pass and clears it.
    const fresh = await callTool('agy_review', {}, root.agent)
    assert.equal(fresh.value.verdict, 'pass')
    assert.equal(runtimeState.getRecord('root-fix06-stale').gate.state, 'clean')
    assert.equal(runtimeState.getRecord('root-fix06-stale').reviews.at(-1).verdict, 'pass')
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-07: a successful text answer without usage still counts toward calls, the soft limit and the day stats', async () => {
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: () => ({
      exitCode: 0,
      stdout: JSON.stringify({
        status: 'SUCCESS',
        conversation_id: 'conv-text-only',
        num_turns: 1,
        response: 'a plain-text answer with no usage payload',
      }),
    }),
  })
  apply(ctx, { softCallLimit: 1 })
  const agent = makeAgent({ id: 'root-fix07-text' }).agent

  const first = await callTool('agy_consult', { prompt: 'one' }, agent)
  assert.equal(first.isError, false)
  assert.equal(runtimeState.getSpend('root-fix07-text').calls, 1)
  // No usage was reported, so no token is invented and the footer does not
  // print a misleading `0 in, 0 out`.
  assert.deepEqual(runtimeState.getSpend('root-fix07-text'), { calls: 1, input: 0, output: 0, cached: 0, thinking: 0 })
  assert.match(first.value.cost ?? '', /1 call\(s\)/)
  assert.ok(!(first.value.cost ?? '').includes('0 in'), 'must not print 0 in / 0 out for an unreported usage')
  assert.ok(!(first.value.cost ?? '').includes('budget warning'))

  const second = await callTool('agy_consult', { prompt: 'two' }, agent)
  assert.equal(second.isError, false, 'a soft limit never refuses the call')
  assert.equal(runtimeState.getSpend('root-fix07-text').calls, 2)
  assert.match(second.value.cost, /budget warning: 2\/1 calls/)
  // The durable day bucket follows the same count as the in-memory total.
  assert.equal(runtimeState.getStats().today.calls, 2)
  assert.equal(runtimeState.getStats().today.input, 0)
})

test('V1.1.1-FIX-07: a continued call with a zero usage increment counts one call without inflating tokens', async () => {
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: () => ({
      exitCode: 0,
      stdout: JSON.stringify({
        status: 'SUCCESS',
        conversation_id: 'conv-zero-delta',
        num_turns: 1,
        response: 'ok',
        // The resumed call reports the same cumulative counters as the first.
        usage: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 40, thinking_tokens: 5 },
      }),
    }),
  })
  apply(ctx)
  const agent = makeAgent({ id: 'root-fix07-zero' }).agent

  await callTool('agy_consult', { prompt: 'one' }, agent)
  const second = await callTool('agy_consult', { prompt: 'two' }, agent)
  assert.equal(second.isError, false)
  assert.deepEqual(runtimeState.getSpend('root-fix07-zero'), { calls: 2, input: 100, output: 10, cached: 40, thinking: 5 })
  assert.match(second.value.cost ?? '', /2 call\(s\)/)
  assert.equal(runtimeState.getStats().today.calls, 2)
  assert.equal(runtimeState.getStats().today.input, 100)
})

test('V1.1.1-FIX-07: failed calls are not counted as calls', async () => {
  const runtimeState = createRuntimeState()
  let mode = 'exit'
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: () => {
      if (mode === 'exit') return { exitCode: 3, stdout: '', stderr: 'boom' }
      // A SUCCESS envelope whose status says the run failed is still a failure.
      return { exitCode: 0, stdout: JSON.stringify({ status: 'FAILURE', conversation_id: 'c', num_turns: 1, response: 'nope' }) }
    },
  })
  apply(ctx)
  const agent = makeAgent({ id: 'root-fix07-failed' }).agent
  await assert.rejects(() => callTool('agy_consult', { prompt: 'one' }, agent), /exited with code 3/)
  mode = 'status'
  await assert.rejects(() => callTool('agy_consult', { prompt: 'two' }, agent), /agy reported FAILURE/)
  assert.equal(runtimeState.getSpend('root-fix07-failed')?.calls ?? 0, 0)
  assert.equal(runtimeState.getStats().today.calls, 0)
})

test('V1.1.1-FIX-07: a raw plain-text answer without a JSON envelope also counts as a call', async () => {
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    // No JSON envelope at all: the CLI printed raw prose (the branch that used
    // to call finishCall without recording any spend).
    spawnHandler: () => ({ exitCode: 0, stdout: 'just some prose from agy\n', stderr: '' }),
  })
  apply(ctx, { softCallLimit: 1 })
  const agent = makeAgent({ id: 'root-fix07-raw' }).agent

  const first = await callTool('agy_consult', { prompt: 'one' }, agent)
  assert.equal(first.isError, false)
  assert.equal(runtimeState.getSpend('root-fix07-raw').calls, 1)
  assert.match(first.value.cost ?? '', /1 call\(s\)/)
  const second = await callTool('agy_consult', { prompt: 'two' }, agent)
  assert.equal(second.isError, false)
  assert.match(second.value.cost, /budget warning: 2\/1 calls/)
  assert.equal(runtimeState.getSpend('root-fix07-raw').calls, 2)
  assert.equal(runtimeState.getStats().today.calls, 2)
})

test('V1.1.1-FIX-05: a diff clipped inside assembleReview (tight prompt budget) is partial', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix05-tight-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 0\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix05-tight', depth: 0, cwd: dir })
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
      executors: {
        // ~600 bytes of diff: small enough that collectDiff keeps it whole
        // (its budget is 1024 minus a 256 reserve), yet larger than the room
        // assembleReview has left once the requirement and rubric are counted.
        edit: () => writeFileSync(join(dir, 'src', 'app.js'), Array.from({ length: 8 }, (_, i) => `export const v${i} = ${i} // padding ${'x'.repeat(20)}`).join('\n') + '\n'),
      },
    })
    apply(ctx, { maxPromptBytes: 1600 })
    await callTool('edit', { path: 'src/app.js' }, root.agent)
    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.equal(result.value.partial, true, 'the prompt clipped the diff, so the review is partial')
    assert.ok(Array.isArray(result.value.omittedFiles) && result.value.omittedFiles.length > 0)
    assert.equal(runtimeState.getRecord('root-fix05-tight')?.gate?.state, 'fail')
    assert.equal(runtimeState.getGate('root-fix05-tight')?.dirtyCwds.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-05: the stdin -> argv fallback that clips the diff is partial too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix05-argv-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'src', 'app.js'), 'export const v = 0\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix05-argv', depth: 0, cwd: dir })
    let agyAttempts = 0
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => {
        agyAttempts += 1
        if (agyAttempts === 1) return { exitCode: 1, stdout: '', stderr: 'error: requires --print' }
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
      executors: {
        // ~507 KB of diff: fits the stdin budget (600k) and collectDiff's cap,
        // but not the smaller argv prompt budget (500k) the fallback rebuilds for.
        edit: () => writeFileSync(join(dir, 'src', 'app.js'), Array.from({ length: 10800 }, (_, i) => `export const v${i} = ${i} // padding xxxxxxxx`).join('\n') + '\n'),
      },
    })
    apply(ctx, { maxPromptBytes: 600_000, diffMaxBytes: 520_000 })
    await callTool('edit', { path: 'src/app.js' }, root.agent)
    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.equal(agyAttempts, 2, 'the stdin attempt fell back to argv')
    assert.equal(result.value.partial, true, 'the argv prompt clipped the diff, so the review is partial')
    assert.ok(Array.isArray(result.value.omittedFiles) && result.value.omittedFiles.length > 0)
    assert.equal(runtimeState.getRecord('root-fix05-argv')?.gate?.state, 'fail')
    assert.equal(runtimeState.getGate('root-fix05-argv')?.dirtyCwds.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-04: a non-Git subdirectory edit is cleared by a default review of the workspace', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-fix04-nongit-'))
  try {
    mkdirSync(join(dir, 'sub'), { recursive: true })
    writeFileSync(join(dir, 'README.md'), '# x\n')
    writeFileSync(join(dir, 'sub', 'app.js'), 'export const a = 1\n')
    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-fix04-nongit', depth: 0, cwd: dir })
    const { ctx, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: () => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' }),
      executors: {
        write: (args) => {
          if (typeof args?.path === 'string') writeFileSync(join(dir, args.path), 'export const a = 2\n')
        },
      },
    })
    apply(ctx)

    await callTool('write', { path: 'sub/app.js', content: 'x' }, root.agent)
    const gate = runtimeState.getRecord('root-fix04-nongit')?.gate
    assert.equal(gate.state, 'dirty')
    // Outside Git the edit is attributed to the canonical workspace root, not
    // to the subdirectory, so a default review at the root can clear it.
    assert.deepEqual((runtimeState.getGate('root-fix04-nongit')?.dirtyCwds ?? []).map(entry => entry[0]), [realpathSync(dir)])

    const review = await callTool('agy_review', {}, root.agent)
    assert.equal(review.isError, false)
    assert.equal(review.value.verdict, 'pass')
    assert.equal(runtimeState.getRecord('root-fix04-nongit')?.gate?.state, 'clean')
    assert.deepEqual(runtimeState.getGate('root-fix04-nongit')?.dirtyCwds ?? [], [])
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 0, 'a clean gate must not keep reminding about the old dirty key')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-05/06: agy_review output schema declares stale, partial and omittedFiles', () => {
  const { ctx, tools } = makeMockCtx()
  apply(ctx)
  const schema = tools.get('agy_review').output.schema
  assert.deepEqual(schema.properties.verdict.enum, ['pass', 'fail', 'stale'])
  assert.equal(schema.properties.partial.type, 'boolean')
  assert.equal(schema.properties.stale.type, 'boolean')
  assert.equal(schema.properties.omittedFiles.type, 'array')
  assert.equal(schema.additionalProperties, false)
})

test('V1.1.1-FIX-06: a stale review renders only the stale instruction, not the fail instruction', () => {
  const stale = renderReview(
    { verdict: 'stale', summary: 'the workspace changed while the review was running', findings: [] },
    { round: 1, scope: 'diff' },
  )
  assert.match(stale, /^agy review: STALE/)
  assert.match(stale, /Call agy_review again on the current state\./)
  assert.ok(!stale.includes('Fix every blocker and major'), 'a stale pass has no blockers to fix')
})

test('parsePorcelainStatus preserves leading status spaces and extracts untracked files', () => {
  const raw = ' M index.js\nA  staged.js\n?? new dir/file.js\n?? "spaced name.js"\n'
  const parsed = parsePorcelainStatus(raw)
  assert.equal(parsed.files.length, 4)
  assert.deepEqual(parsed.untracked, ['new dir/file.js', 'spaced name.js'])
})

test('parsePorcelainStatus decodes git octal UTF-8 escapes into real paths', () => {
  // With the default core.quotepath=true, git prints a Chinese name as
  // `"\344\270\255..."`. Those bytes used to survive as literal backslash text,
  // so `lstat` failed and the file was dropped from fingerprints and diffs.
  const raw = '?? "\\344\\270\\255\\346\\226\\207 \\346\\226\\207\\344\\273\\266.txt"\n'
  const parsed = parsePorcelainStatus(raw)
  assert.deepEqual(parsed.untracked, ['中文 文件.txt'])
  // Mixed text and octal runs decode together, bytes first then ASCII.
  assert.equal(
    porcelainPath('M  "\\344\\270\\255a b"'),
    '中a b',
  )
})

test('prioritizeAndClipDiff keeps source files ahead of lockfiles', () => {
  const lockChunk = 'diff --git a/package-lock.json b/package-lock.json\n' + '+x\n'.repeat(300)
  const srcChunk = 'diff --git a/src/app.js b/src/app.js\n+export const ok = true\n'
  const combined = `${lockChunk}${srcChunk}`
  const clipped = prioritizeAndClipDiff(combined, 600)
  assert.match(clipped.diff, /src\/app\.js/)
  assert.ok(clipped.omittedFiles.includes('package-lock.json'))
})

test('renderReview sorts findings by severity and renders PASS with notes', () => {
  const rendered = renderReview(
    {
      verdict: 'pass',
      summary: 'Looks good overall.',
      findings: [
        { severity: 'nit', problem: 'typo' },
        { severity: 'minor', file: 'a.js', line: 3, problem: 'edge case', fix: 'check null' },
      ],
    },
    { round: 1, scope: 'diff', cost: 'agy so far: 1 call(s), 100 in, 50 out' },
  )
  assert.match(rendered, /^agy review: PASS with notes/)
  assert.ok(rendered.indexOf('[minor]') < rendered.indexOf('[nit]'))
})

test('delegation budget guard enforces all paths', async () => {
  const root = makeAgent({ id: 'root-1', depth: 0 })
  const child = makeAgent({ id: 'child-1', parentSession: 'root-1', depth: 1 })
  const { ctx, sessions, callTool } = makeMockCtx({ liveAgents: [root.agent, child.agent] })
  sessions.set('root-1', root.agent.session)
  sessions.set('child-1', child.agent.session)
  apply(ctx)

  let res = await callTool('subagent', {}, root.agent)
  assert.equal(res.isError, true)
  assert.match(res.denied, /No delegation budget/)

  await callTool('agy_delegation_budget', { allow: true, maxChildren: 1, maxDepth: 1 }, root.agent)
  // 1 child is already live in liveAgents, so root cannot spawn another
  res = await callTool('subagent', {}, root.agent)
  assert.equal(res.isError, true)
  assert.match(res.denied, /1 are running/)

  // Child at depth 1 cannot spawn depth 2 when maxDepth is 1
  res = await callTool('subagent', {}, child.agent)
  assert.equal(res.isError, true)
  assert.match(res.denied, /1 delegation level/)

  // Allow 2 children -> root passes
  await callTool('agy_delegation_budget', { allow: true, maxChildren: 2, maxDepth: 1 }, root.agent)
  res = await callTool('subagent', {}, root.agent)
  assert.equal(res.isError, false)

  // Disable delegation
  await callTool('agy_delegation_budget', { allow: false, maxChildren: 2, maxDepth: 2 }, root.agent)
  res = await callTool('workflow', {}, root.agent)
  assert.equal(res.isError, true)
  assert.match(res.denied, /no subagents/)
})

test('agy_routes persists task routes across subagents and tiers', async () => {
  const root = makeAgent({ id: 'root-1', depth: 0 })
  const child = makeAgent({ id: 'child-1', parentSession: 'root-1', depth: 1 })
  const { ctx, sessions, spawned, callTool } = makeMockCtx({
    spawnHandler: () => ({
      exitCode: 0,
      stdout: JSON.stringify({
        status: 'SUCCESS',
        conversation_id: 'conv-1',
        num_turns: 1,
        response: 'plan text',
        usage: { input_tokens: 1200, cache_read_tokens: 300, output_tokens: 200, thinking_tokens: 500 },
      }),
      stderr: '',
    }),
  })
  sessions.set('root-1', root.agent.session)
  sessions.set('child-1', child.agent.session)
  apply(ctx, {
    planModel: 'gemini-4-hydrogen',
    planEffort: 'high',
    consultModel: 'gemini-3.8-flash',
    consultEffort: 'low',
    reviewModel: 'gemini-4-hydrogen',
    reviewEffort: 'high',
    extraArgs: ['--disable-slash-commands'],
  })

  await callTool('agy_routes', { planModel: 'gemini-4-hydrogen', planEffort: 'xhigh' }, root.agent)
  const consultRes = await callTool('agy_consult', { prompt: 'do plan' }, child.agent)
  assert.equal(consultRes.isError, false)
  assert.match(consultRes.value.cost, /500 thinking/)

  const planArgv = spawned[0].argv
  assert.equal(planArgv[planArgv.indexOf('--model') + 1], 'gemini-4-hydrogen')
  assert.equal(planArgv[planArgv.indexOf('--effort') + 1], 'xhigh')
  assert.ok(planArgv.includes('--disable-slash-commands'))

  // Quick consult keeps cheap tier unless explicitly overridden
  await callTool('agy_consult', { prompt: 'quick check', mode: 'quick' }, child.agent)
  const quickArgv = spawned[1].argv
  assert.equal(quickArgv[quickArgv.indexOf('--model') + 1], 'gemini-3.8-flash')
  assert.equal(quickArgv[quickArgv.indexOf('--effort') + 1], 'low')
  assert.equal(quickArgv[quickArgv.indexOf('--conversation') + 1], 'conv-1')
})

test('a resumed conversation rotates once the call count reaches the cap, even when num_turns stays 1 (V1-FIX-04)', async () => {
  // Current CLI builds report `num_turns: 1` for every `--print` continuation,
  // so a cap judged by that number alone would resume the same conversation
  // forever. The invocation counter is what rotates it.
  const argvSeen = []
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: (opts) => {
      if (opts.argv.includes('--output-format')) argvSeen.push(opts.argv)
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          status: 'SUCCESS',
          conversation_id: 'conv-loop',
          num_turns: 1,
          response: 'ok',
          usage: { input_tokens: 10, output_tokens: 1, cache_read_tokens: 0 },
        }),
      }
    },
  })
  apply(ctx, { maxConversationTurns: 3 })
  const agent = makeAgent({ id: 'root-turns' }).agent

  for (let call = 0; call < 4; call += 1) {
    await callTool('agy_consult', { prompt: `turn ${call}` }, agent)
  }
  // Three continuations fit the cap; the fourth call must start cold.
  assert.equal(argvSeen.filter(argv => argv.includes('--conversation')).length, 2)
  assert.equal(argvSeen.length, 4)
  assert.equal(argvSeen[1][argvSeen[1].indexOf('--conversation') + 1], 'conv-loop')
  assert.equal(argvSeen[2][argvSeen[2].indexOf('--conversation') + 1], 'conv-loop')
  assert.equal(argvSeen[3].includes('--conversation'), false, 'the cap must start a new conversation')
})

test('a reported num_turns already over the cap rotates the conversation too (V1-FIX-04)', async () => {
  // The mirror case: a CLI build whose `num_turns` is cumulative can exceed the
  // cap on the very first call, while `invocations` is still 1. The larger of
  // the two counters must decide, or the conversation resumes forever.
  const argvSeen = []
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: (opts) => {
      if (opts.argv.includes('--output-format')) argvSeen.push(opts.argv)
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          status: 'SUCCESS',
          conversation_id: 'conv-cumulative',
          num_turns: 5,
          response: 'ok',
          usage: { input_tokens: 10, output_tokens: 1, cache_read_tokens: 0 },
        }),
      }
    },
  })
  apply(ctx, { maxConversationTurns: 3 })
  const agent = makeAgent({ id: 'root-cumulative' }).agent

  await callTool('agy_consult', { prompt: 'first' }, agent)
  await callTool('agy_consult', { prompt: 'second' }, agent)
  assert.equal(argvSeen.length, 2)
  assert.equal(argvSeen[0].includes('--conversation'), false, 'the first call is cold')
  assert.equal(argvSeen[1].includes('--conversation'), false, 'num_turns 5 exceeds the cap of 3, so the second call is cold too')
})

test('a resumed call counts only its own tokens, not the conversation total (V1-FIX-06)', async () => {
  // Measured on agy 1.5.28: the second call of a conversation reports the
  // cumulative total in `result.usage`, so adding it again double-counts.
  const usages = [
    { input_tokens: 1000, output_tokens: 100, cache_read_tokens: 400, thinking_tokens: 50 },
    { input_tokens: 1400, output_tokens: 160, cache_read_tokens: 900, thinking_tokens: 80 },
  ]
  let call = 0
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: () => ({
      exitCode: 0,
      stdout: JSON.stringify({
        status: 'SUCCESS',
        conversation_id: 'conv-net',
        num_turns: call + 1,
        response: 'ok',
        usage: usages[Math.min(call, usages.length - 1)],
      }),
    }),
  })
  apply(ctx)
  const agent = makeAgent({ id: 'root-net' }).agent

  const first = await callTool('agy_consult', { prompt: 'one' }, agent)
  call = 1
  // A second call on the same task root continues the conversation; the tool
  // does not matter, only that `--conversation` was passed.
  const second = await callTool('agy_consult', { prompt: 'two', mode: 'review' }, agent)

  // First call: the whole payload is its own.
  assert.deepEqual(JSON.parse(first.value.usage), {
    input_tokens: 1000, output_tokens: 100, cache_read_tokens: 400, thinking_tokens: 50,
  })
  // Second call: only the increment over the watermark.
  assert.deepEqual(JSON.parse(second.value.usage), {
    input_tokens: 400, output_tokens: 60, cache_read_tokens: 500, thinking_tokens: 30,
  })
  // ...and the task total is the sum of the two increments, not of two totals.
  assert.deepEqual(runtimeState.getSpend('root-net'), {
    calls: 2, input: 1400, output: 160, cached: 900, thinking: 80,
  })
  // The footer states the same numbers, with the cache share computed over
  // input+cached (V1-FIX-05): 900 / (1400 + 900) = 39%.
  assert.match(second.value.cost ?? '', /1\.4k in \(39% cached\), 160 out, 80 thinking/)
})

test('the cost line reports the real cache share for a measured agy sample (V1-FIX-05)', async () => {
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => ({
      exitCode: 0,
      stdout: JSON.stringify({
        status: 'SUCCESS',
        conversation_id: 'conv-cache',
        num_turns: 1,
        response: 'ok',
        // input is the uncached input; cached is a sibling, not a subset.
        usage: { input_tokens: 28502, output_tokens: 5607, cache_read_tokens: 57416, thinking_tokens: 0 },
      }),
    }),
  })
  apply(ctx)
  const agent = makeAgent({ id: 'root-cache' }).agent

  const result = await callTool('agy_consult', { prompt: 'measure' }, agent)
  // 57416 / (28502 + 57416) ≈ 67%, never the fake 100% the old clamp produced.
  assert.match(result.value.cost ?? '', /28\.5k in \(67% cached\), 5\.6k out/)
  assert.ok(!(result.value.cost ?? '').includes('100% cached'))
})

test('review gate: subagent edits mark root dirty, empty fail locks gate, and edits reset stalled', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-gate-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    let reviewOutcome = { verdict: 'fail', summary: 'bad', findings: [] }
    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    const child = makeAgent({ id: 'child-1', parentSession: 'root-1', depth: 1, cwd: dir })
    const { ctx, sessions, callTool, stopTurn } = makeMockCtx({
      spawnHandler: withRealGit(() => ({
        exitCode: 0,
        stdout: JSON.stringify({
          status: 'SUCCESS',
          conversation_id: 'conv-r',
          num_turns: 1,
          response: '',
          structured_output: reviewOutcome,
        }),
        stderr: '',
      })),
      // A shell call is only a candidate mutation; what it actually did decides.
      // This executor mimics what `echo 3 > app.js` leaves behind.
      executors: {
        // The mock `edit` tool would otherwise change nothing, leaving no diff
        // for the review to read. Write the file so the review has real input.
        edit: () => writeFileSync(join(dir, 'app.js'), 'export const a = 2\n'),
        bash: (args) => {
          const match = /echo\s+(\S+)\s*>\s*app\.js/.exec(args?.command ?? '')
          if (match !== null) writeFileSync(join(dir, 'app.js'), `export const a = ${match[1]}\n`)
        },
      },
    })
    sessions.set('root-1', root.agent.session)
    sessions.set('child-1', child.agent.session)
    apply(ctx, { maxReviewRounds: 2 })

    // Clean stop -> no steer
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 0)

    // Subagent mutates a file -> root gate becomes dirty
    writeFileSync(join(dir, 'app.js'), 'export const a = 2\n')
    await callTool('write', { path: 'app.js' }, child.agent)
    await stopTurn(root.agent, 2)
    assert.equal(root.steered.length, 1)
    assert.match(root.steered[0].content[0].text, /agy_review/)

    // Empty fail keeps the gate locked (round 1)
    const rev1 = await callTool('agy_review', {}, root.agent)
    assert.equal(rev1.value.verdict, 'fail')
    await stopTurn(root.agent, 3)
    assert.equal(root.steered.length, 2)
    assert.match(root.steered[1].content[0].text, /agy still rejects/)

    // Round 2 fail hits maxReviewRounds -> stalls after steering once
    await callTool('agy_review', {}, root.agent)
    await stopTurn(root.agent, 4)
    assert.equal(root.steered.length, 3)
    assert.match(root.steered[2].content[0].text, /Stop looping/)
    await stopTurn(root.agent, 5)
    assert.equal(root.steered.length, 3) // stalled, no extra steer

    // New edit re-arms the gate after stalling
    await callTool('edit', { path: 'app.js' }, root.agent)
    await stopTurn(root.agent, 6)
    assert.equal(root.steered.length, 4)

    // Passing review clears gate; subsequent read-only bash does not trigger re-review
    reviewOutcome = { verdict: 'pass', summary: 'ok', findings: [] }
    const revPass = await callTool('agy_review', {}, root.agent)
    assert.equal(revPass.value.verdict, 'pass')
    await callTool('bash', { command: 'git status' }, root.agent)
    await stopTurn(root.agent, 7)
    assert.equal(root.steered.length, 4) // unchanged repo -> no spurious steer

    // Real file change via bash IS detected by the before/after fingerprint
    await callTool('bash', { command: 'echo 3 > app.js' }, root.agent)
    await stopTurn(root.agent, 8)
    assert.equal(root.steered.length, 5)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** Extract the prompt passed to a spawned `agy` process (stdin first, else `--print` argv). */
function promptFromSpawn(opts) {
  if (typeof opts?.stdio?.stdin?.data === 'string') return opts.stdio.stdin.data
  const idx = opts?.argv?.indexOf('--print') ?? -1
  return idx >= 0 ? opts.argv[idx + 1] : ''
}

test('collectDiff includes untracked files, skips binaries, and captures mid-task commits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-diff-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'base.js'), 'export const base = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    let lastPrompt = ''
    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        lastPrompt = promptFromSpawn(opts)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS',
            conversation_id: 'conv-d',
            num_turns: 1,
            response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    apply(ctx)

    // Trigger an initial mutating call so baseHead captures the starting commit,
    // then commit inside a simulated bash turn + create untracked text & binary files.
    mkdirSync(join(dir, 'sub'))
    await callTool('edit', { path: 'base.js' }, root.agent)
    writeFileSync(join(dir, 'base.js'), 'export const base = 2\n')
    execFileSync('git', ['add', 'base.js'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'update base'], { cwd: dir })
    await callTool('bash', { command: 'git commit' }, root.agent)

    writeFileSync(join(dir, 'sub', 'fresh.js'), 'export const fresh = 42\n')
    writeFileSync(join(dir, 'sub', 'bin.dat'), Buffer.from([0, 1, 2, 3]))

    const res = await callTool('agy_review', {}, root.agent)
    assert.equal(res.value.scope, 'diff')
    assert.match(lastPrompt, /export const base = 2/)
    assert.match(lastPrompt, /update base/)
    assert.match(lastPrompt, /export const fresh = 42/)
    assert.match(lastPrompt, /sub\/bin\.dat \(binary\)/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a CJK filename with a space reaches the review diff', async () => {
  // Default `core.quotepath=true` prints the path as octal escapes, which used
  // to fail `lstat` and drop the file from the review entirely.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-cjk-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'base.js'), 'export const base = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-cjk', depth: 0, cwd: dir })
    let prompt = ''
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        prompt = promptFromSpawn(opts)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'c-cjk', num_turns: 1, response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    apply(ctx, { retries: 0 })

    // Capture the task baseline, then add the CJK deliverable.
    await callTool('bash', { command: 'true' }, root.agent)
    writeFileSync(join(dir, '中文 文件.txt'), '内容\n')
    await callTool('agy_review', { requirements: 'r', evidence: 'e' }, root.agent)

    assert.match(prompt, /中文 文件\.txt/)
    assert.match(prompt, /\+内容/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('collectUntrackedDiffs treats a symlinked cwd as the workspace root', async () => {
  // `/tmp` on macOS is a symlink, so the old `resolve(cwd)` comparison marked
  // every ordinary file as a symlink and skipped it.
  const real = mkdtempSync(join(tmpdir(), 'dsh-agy-real-'))
  const holder = mkdtempSync(join(tmpdir(), 'dsh-agy-link-'))
  const link = join(holder, 'work')
  try {
    symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir')
    writeFileSync(join(real, 'ordinary.js'), 'export const ok = true\n')
    const result = await collectUntrackedDiffs(link, ['ordinary.js'], 64 * 1024)
    assert.match(result.text, /diff --git a\/ordinary\.js/)
    assert.deepEqual(result.omitted, [])
  } finally {
    rmSync(real, { recursive: true, force: true })
    rmSync(holder, { recursive: true, force: true })
  }
})

test('an implicit symlinked cwd and an explicit one share one conversation', async () => {
  const real = mkdtempSync(join(tmpdir(), 'dsh-agy-cwd-real-'))
  const holder = mkdtempSync(join(tmpdir(), 'dsh-agy-cwd-link-'))
  const link = join(holder, 'work')
  try {
    symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir')
    const root = makeAgent({ id: 'root-sym', depth: 0, cwd: link })
    const { ctx, callTool, spawned } = makeMockCtx({
      spawnHandler: () => ({
        exitCode: 0,
        stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'conv-sym', num_turns: 1, response: 'ok' }),
        stderr: '',
      }),
    })
    apply(ctx, { retries: 0 })

    // First call takes the session cwd (symlinked); the second names the same
    // directory explicitly and canonicalizes differently without the fix.
    await callTool('agy_consult', { prompt: 'first' }, root.agent)
    await callTool('agy_consult', { prompt: 'second', cwd: link }, root.agent)

    assert.equal(spawned.length, 2)
    const second = spawned[1].argv
    assert.equal(second[second.indexOf('--conversation') + 1], 'conv-sym')
  } finally {
    rmSync(real, { recursive: true, force: true })
    rmSync(holder, { recursive: true, force: true })
  }
})

test('runAgy serializes concurrent calls, recovers stale conversations, and retries transient errors', async () => {
  const root = makeAgent({ id: 'root-1', depth: 0 })
  let callNum = 0
  let active = 0
  let maxActive = 0

  const ctx = {
    tools: { register: () => {}, guard: () => () => {} },
    subprocess: {
      async resolveExecutable(cmd) { return cmd },
      spawn(opts) {
        callNum += 1
        const myCall = callNum
        active += 1
        maxActive = Math.max(maxActive, active)
        const p = (async () => {
          await new Promise(r => setTimeout(r, 15))
          active -= 1
          // Call 1 succeeds with conv-1
          if (myCall === 1) {
            return { exitCode: 0, stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'conv-1', num_turns: 1, response: 'first' }), stderr: '' }
          }
          // Call 2 tries to resume conv-1 -> fail stale resume
          if (myCall === 2) {
            return { exitCode: 1, stdout: '', stderr: 'conversation not found' }
          }
          // Call 3 is cold retry -> transient 503
          if (myCall === 3) {
            return { exitCode: 1, stdout: '', stderr: 'HTTP 503 temporarily unavailable' }
          }
          // Call 4 succeeds
          return { exitCode: 0, stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'conv-2', num_turns: 1, response: 'second' }), stderr: '' }
        })()
        let out = { exitCode: 0, stdout: '', stderr: '' }
        return {
          done: p.then(r => { out = r; return { exitCode: r.exitCode } }),
          collected: {
            stdout: { readFrom: () => ({ text: out.stdout }) },
            stderr: { readFrom: () => ({ text: out.stderr }) },
          },
        }
      },
    },
    effect: (fn) => fn(),
    on: () => () => {},
    get: () => undefined,
  }

  const tools = new Map()
  ctx.tools.register = (def) => tools.set(def.name, def)
  apply(ctx, { retries: 1 })

  const consult = tools.get('agy_consult')
  const exec = { agent: root.agent, signal: new AbortController().signal }
  const [r1, r2] = await Promise.all([
    consult.execute({ prompt: 'p1' }, exec),
    consult.execute({ prompt: 'p2' }, exec),
  ])

  assert.equal(maxActive, 1)
  assert.equal(r1.text, 'first')
  assert.equal(r2.text, 'second')
  assert.equal(callNum, 4)
})

test('agy_models surfaces authHint on failure and returns defaults', async () => {
  const root = makeAgent({ id: 'root-1', depth: 0 })
  let fail = true
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => fail
      ? { exitCode: 1, stdout: '', stderr: 'not logged into Antigravity' }
      : { exitCode: 0, stdout: 'gemini-4-hydrogen\tGemini 4\ngemini-3.8-flash\tFlash\n', stderr: '' },
  })
  apply(ctx, { planModel: 'gemini-4-hydrogen', planEffort: 'high' })

  await assert.rejects(() => callTool('agy_models', {}, root.agent), /Sign in once/)
  fail = false
  const res = await callTool('agy_models', {}, root.agent)
  assert.deepEqual(res.value.models, ['gemini-4-hydrogen', 'gemini-3.8-flash'])
  assert.deepEqual(res.value.efforts, AGY_EFFORTS)
  assert.match(res.value.defaults.plan, /gemini-4-hydrogen \/ high/)
})

// --- 0.4.0: shell fingerprinting, prompt budget, cwd containment, epochs ---

test('clipToUnits measures bytes on POSIX and never splits a character', () => {
  const cjk = '中'.repeat(50)
  // 50 CJK chars = 150 UTF-8 bytes; a 90-unit budget keeps 30 of them.
  const clipped = clipToUnits(cjk, 90, '…')
  assert.ok(promptUnits(clipped) <= 90)
  assert.ok(clipped.startsWith('中'))
  for (const char of clipped.replace('…', '')) assert.equal(char, '中')

  // ASCII shorter than the budget passes through untouched.
  assert.equal(clipToUnits('short', 100, '…'), 'short')

  // A budget of zero yields nothing rather than an empty-but-noted string.
  assert.equal(clipToUnits('anything', 0, '…'), '')
})

test('prioritizeAndClipDiff budgets in bytes and still prefers source files', () => {
  const lock = 'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n' + '+x'.repeat(4000) + '\n'
  const src = 'diff --git a/src/app.js b/src/app.js\n' + '+y'.repeat(2000) + '\n'
  const clipped = prioritizeAndClipDiff(`${lock}${src}`, 5000)
  assert.ok(promptUnits(clipped.diff) <= 5000)
  assert.match(clipped.diff, /src\/app\.js/)
})

test('isUntrackedNoise separates editor state from deliverables', () => {
  for (const path of ['.idea/vcs.xml', '.vscode/settings.json', '.openidea/.gitignore', 'node_modules/x/y.js', 'dist/bundle.js', '.DS_Store'])
    assert.equal(isUntrackedNoise(path), true, path)
  for (const path of ['src/app.js', 'docs/DETAIL.md', 'README.md', 'built-in/notes.md'])
    assert.equal(isUntrackedNoise(path), false, path)
})

test('read-only shell does not mark a fresh task dirty, a mutating one does', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-shell-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    const { ctx, sessions, callTool, stopTurn } = makeMockCtx({
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: '{}', stderr: '' })),
      executors: {
        bash: (args) => {
          const match = /echo\s+(\S+)\s*>\s*app\.js/.exec(args?.command ?? '')
          if (match !== null) writeFileSync(join(dir, 'app.js'), `export const a = ${match[1]}\n`)
        },
      },
    })
    sessions.set('root-1', root.agent.session)
    apply(ctx, {})

    // First close of a task that only ran a read-only command: no review asked
    // for. This is the case that used to cost a full agy call for nothing.
    await callTool('bash', { command: 'git status' }, root.agent)
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 0)

    // A command that really writes the file does mark it dirty.
    await callTool('bash', { command: 'echo 2 > app.js' }, root.agent)
    await stopTurn(root.agent, 2)
    assert.equal(root.steered.length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a read-only shell does not reset a stalled review loop, real work does', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-stall-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    const { ctx, sessions, callTool, stopTurn } = makeMockCtx({
      spawnHandler: withRealGit(() => ({
        exitCode: 0,
        stdout: JSON.stringify({
          status: 'SUCCESS', conversation_id: 'c1', num_turns: 1, response: '',
          structured_output: { verdict: 'fail', summary: 'bad', findings: [{ severity: 'blocker', problem: 'wrong' }] },
        }),
        stderr: '',
      })),
      executors: {
        // The mock tools have no real effect; this one writes the file so the
        // repository actually holds a change for the review to find.
        edit: () => writeFileSync(join(dir, 'app.js'), 'export const a = 42\n'),
        write: () => writeFileSync(join(dir, 'app.js'), 'export const a = 42\n'),
        bash: (args) => {
          const match = /echo\s+(\S+)\s*>\s*app\.js/.exec(args?.command ?? '')
          if (match !== null) writeFileSync(join(dir, 'app.js'), `export const a = ${match[1]}\n`)
        },
      },
    })
    sessions.set('root-1', root.agent.session)
    apply(ctx, { maxReviewRounds: 1 })

    await callTool('edit', { path: 'app.js' }, root.agent)
    await callTool('agy_review', {}, root.agent)
    await stopTurn(root.agent, 1) // steers, then stalls
    const afterStall = root.steered.length
    assert.equal(afterStall, 1)

    // A read-only command while stalled must not re-arm another round.
    await callTool('bash', { command: 'git status' }, root.agent)
    await stopTurn(root.agent, 2)
    assert.equal(root.steered.length, afterStall)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a change during an in-flight review keeps the gate shut', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-epoch-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    let onSpawn
    const { ctx, sessions, callTool, stopTurn } = makeMockCtx({
      spawnHandler: withRealGit(async () => {
        // A parallel edit lands while agy is still reviewing. It goes through
        // the write tool, which is the only thing that can move the gate's
        // epoch — writing the file behind the tool's back would be a change no
        // plugin could see, and so not the case under test.
        if (onSpawn !== undefined) {
          const callback = onSpawn
          onSpawn = undefined
          await callback()
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'c1', num_turns: 1, response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
      executors: {
        write: () => writeFileSync(join(dir, 'app.js'), 'export const a = 7\n'),
      },
    })
    sessions.set('root-1', root.agent.session)
    apply(ctx, {})

    await callTool('write', { path: 'app.js' }, root.agent)
    const child = makeAgent({ id: 'child-1', parentSession: 'root-1', depth: 1, cwd: dir })
    sessions.set('child-1', child.agent.session)
    onSpawn = () => callTool('write', { path: 'app.js' }, child.agent)
    const review = await callTool('agy_review', {}, root.agent)
    // V1.1.1-FIX-06: the pass went stale; the caller, the history and the gate
    // all say `stale` instead of reporting an ordinary pass.
    assert.equal(review.value.verdict, 'stale')
    assert.equal(review.value.stale, true)
    assert.match(review.value.review, /^agy review: STALE/)
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1)
    assert.match(root.steered[0].content[0].text, /changed while the review was running/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('cwd outside the session workspace is refused unless configured', async () => {
  const inside = mkdtempSync(join(tmpdir(), 'dsh-agy-cwd-in-'))
  const outside = mkdtempSync(join(tmpdir(), 'dsh-agy-cwd-out-'))
  try {
    const root = makeAgent({ id: 'root-1', depth: 0, cwd: inside })
    const { ctx, callTool } = makeMockCtx()

    // Default: contained to the session workspace.
    apply(ctx, {})
    await assert.rejects(
      () => callTool('agy_consult', { prompt: 'hi', cwd: outside }, root.agent),
      /outside the session workspace/,
    )

    // The session's own directory is allowed.
    const ok = await callTool('agy_consult', { prompt: 'hi', cwd: inside }, root.agent)
    assert.equal(typeof ok.value.text, 'string')

    // A configured extra root is allowed.
    const second = makeMockCtx()
    apply(second.ctx, { allowedRoots: [outside] })
    const allowed = await second.callTool('agy_consult', { prompt: 'hi', cwd: outside }, root.agent)
    assert.equal(typeof allowed.value.text, 'string')

    // The escape hatch works when the user asks for it.
    const third = makeMockCtx()
    apply(third.ctx, { allowExternalCwd: true })
    const open = await third.callTool('agy_consult', { prompt: 'hi', cwd: outside }, root.agent)
    assert.equal(typeof open.value.text, 'string')
  } finally {
    rmSync(inside, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('a review prompt keeps the rubric and requirement when the diff is huge', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-budget-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    // A change larger than the whole prompt budget, in CJK: three bytes per
    // character, so a character count would badly understate it.
    // promptUnits is UTF-16 units on win32 but UTF-8 bytes elsewhere, so the
    // same CJK change must be sized against the unit that platform counts.
    const chars = process.platform === 'win32' ? PROMPT_LIMIT_BYTES * 2 : Math.ceil((PROMPT_LIMIT_BYTES * 2) / 3)
    writeFileSync(join(dir, 'app.js'), `export const a = '${'中'.repeat(chars)}'\n`)

    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    let prompt
    const { ctx, sessions, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        prompt = promptFromSpawn(opts)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'c1', num_turns: 1, response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    sessions.set('root-1', root.agent.session)
    apply(ctx, { useStdin: false })

    await callTool('agy_review', {
      requirements: 'The value must be the string "中" repeated.',
      evidence: 'npm test passed',
    }, root.agent)

    // The point of the reordering: the tail survives even though the diff is
    // clipped, and the argv stays under the platform limit.
    assert.ok(promptUnits(prompt) <= PROMPT_LIMIT_BYTES, `prompt is ${promptUnits(prompt)} units`)
    assert.match(prompt, /Must satisfy: The value must be the string/)
    assert.match(prompt, /How they verified it: npm test passed/)
    assert.match(prompt, /The verdict is "pass" when nothing at blocker or major severity remains/)
    assert.match(prompt, /\[diff truncated|\[file diff truncated/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('editor state does not enter the review diff', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-noise-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    mkdirSync(join(dir, '.idea'), { recursive: true })
    writeFileSync(join(dir, '.idea', 'workspace.xml'), '<project/>\n')
    writeFileSync(join(dir, 'feature.js'), 'export const newFeature = true\n')

    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    let prompt
    const { ctx, sessions, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        prompt = promptFromSpawn(opts)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'c1', num_turns: 1, response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    sessions.set('root-1', root.agent.session)
    apply(ctx, { useStdin: false })

    await callTool('agy_review', {}, root.agent)
    assert.match(prompt, /feature\.js/)
    assert.doesNotMatch(prompt, /workspace\.xml/)
    assert.match(prompt, /editor\/tool state skipped/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// --- the configuration row's pure half ---

test('readTier unwraps volatile references and drops empty choices', async () => {
  const { readTier, createReader, TIERS } = await import('../config-model.js')

  // A volatile field is a stable { get() } reference; the value must be read at
  // call time, not captured, or a page edit never reaches agy.
  let model = 'gemini-4-hydrogen'
  let effort = 'high'
  const live = {
    planModel: { get: () => model },
    planEffort: { get: () => effort },
  }
  assert.deepEqual(readTier(live, 'plan'), { enabled: true, model: 'gemini-4-hydrogen', effort: 'high' })

  // The same object, after an in-place edit: the reader follows it.
  model = 'gemini-4-carbon'
  effort = 'xhigh'
  assert.deepEqual(readTier(live, 'plan'), { enabled: true, model: 'gemini-4-carbon', effort: 'xhigh' })

  // Empty means "CLI default" and must reach agy as no flag at all, not "".
  assert.deepEqual(readTier({ planModel: { get: () => '' }, planEffort: { get: () => '' } }, 'plan'), { enabled: true })
  // An unknown effort is dropped rather than forwarded to --effort.
  assert.deepEqual(readTier({ planEffort: { get: () => 'turbo' } }, 'plan'), { enabled: true })
  // A plain (non-volatile) value still works, for a row that is not volatile.
  assert.deepEqual(readTier({ consultModel: 'gemini-3.8-flash' }, 'consult'), { enabled: true, model: 'gemini-3.8-flash' })

  const reader = createReader(live)
  assert.equal(typeof reader('plan'), 'object')
  assert.deepEqual(reader('nonsense'), {})
  assert.deepEqual(reader(undefined), {})
  for (const tier of TIERS) assert.equal(typeof reader(tier), 'object')
})

test('parseModelCatalog reads ids from agy models output', async () => {
  const { parseModelCatalog } = await import('../config-model.js')
  const sample = 'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)\ngemini-3.8-flash\tFlash\n\ngpt-oss-120b-medium\tOSS\n'
  assert.deepEqual(parseModelCatalog(sample), ['gemini-4-hydrogen-high', 'gemini-3.8-flash', 'gpt-oss-120b-medium'])
  // A signed-out CLI answers on stderr with an empty stdout: no ids, no throw.
  assert.deepEqual(parseModelCatalog(''), [])
  assert.deepEqual(parseModelCatalog(undefined), [])
  // A display name is never mistaken for an id.
  assert.deepEqual(parseModelCatalog('Gemini 4 Hydrogen (High)\n'), [])
})

test('a plugin-page choice reaches the agy argv for every tier', async () => {
  const root = makeAgent({ id: 'root-1', depth: 0 })
  const argvSeen = []
  /** Reply shaped for whichever tool asked, so the review path also completes. */
  const reply = (opts) => {
    const wantsVerdict = opts.argv.includes('--json-schema')
    return {
      status: 'SUCCESS',
      conversation_id: 'c1',
      num_turns: 1,
      response: 'ok',
      ...wantsVerdict ? { structured_output: { verdict: 'pass', summary: 'ok', findings: [] } } : {},
    }
  }
  const ctx = {
    tools: { register: () => {}, guard: () => () => {} },
    subprocess: {
      async resolveExecutable(cmd) { return cmd },
      spawn(opts) {
        argvSeen.push(opts.argv)
        return {
          done: Promise.resolve({ exitCode: 0 }),
          collected: {
            stdout: { readFrom: () => ({ text: JSON.stringify(reply(opts)) }) },
            stderr: { readFrom: () => ({ text: '' }) },
          },
        }
      },
    },
    effect(fn) { return fn() },
    on() { return () => {} },
    get(service) {
      if (service === 'workingDirectory') return { get: () => '/tmp' }
      // The row is mounted and answers for every tier; `consult` is left empty
      // on purpose, to prove an empty choice reaches agy as no flag at all.
      if (service === 'agyModeDefaults') {
        return (tier) => (tier === 'plan'
          ? { present: true, model: 'page-model', effort: 'xhigh' }
          : { present: true })
      }
      return undefined
    },
  }
  apply(ctx, {})

  const tools = new Map()
  // Re-register over the no-op collector to reach the real definitions.
  ctx.tools.register = def => tools.set(def.name, def)
  apply(ctx, {})

  await tools.get('agy_consult').execute({ prompt: 'plan please' }, { agent: root.agent, signal: new AbortController().signal })
  const planArgv = argvSeen.at(-1)
  assert.equal(planArgv[planArgv.indexOf('--model') + 1], 'page-model')
  assert.equal(planArgv[planArgv.indexOf('--effort') + 1], 'xhigh')

  // Consult tier: the page left it empty, so neither flag is passed. This is
  // the case that used to fall back to `low` and defeat "CLI default".
  await tools.get('agy_consult').execute({ prompt: 'quick question', mode: 'quick' }, { agent: root.agent, signal: new AbortController().signal })
  const consultArgv = argvSeen.at(-1)
  assert.equal(consultArgv.includes('--model'), false, 'consult must not send --model')
  assert.equal(consultArgv.includes('--effort'), false, 'consult must not send --effort')

  // Review tier, through the quality gate, with its own structured answer.
  await tools.get('agy_review').execute({ work: 'changed things' }, { agent: root.agent, signal: new AbortController().signal })
  const reviewArgv = argvSeen.at(-1)
  assert.equal(reviewArgv.includes('--model'), false, 'review must not send --model')
})

// --- the configuration row's mount behaviour ---

/**
 * A Cordis-like context that enforces the real `set`/`provide` contract.
 *
 * `set` throwing unless the name was provided is not a detail worth trusting a
 * stub to be lenient about: the shipped 0.4.0 called `set` on an undeclared name
 * and every plugin page failed with `cannot set property "agyModeDefaults"
 * without provide`. This stub reproduces that rule so the bug cannot return.
 */
function makeMountCtx({ settings, subprocess, provided = new Map() } = {}) {
  const cleanups = []
  const services = new Map(provided)
  if (settings !== undefined) services.set('settings', settings)
  if (subprocess !== undefined) services.set('subprocess', subprocess)
  return {
    services,
    cleanups,
    ctx: {
      provide(name, value) {
        if (services.has(name)) throw new Error(`service "${name}" has been registered already`)
        services.set(name, value)
        // Cordis registers the provider's disposer with the fiber, so unloading
        // the row removes the service. The stub does the same, or a test could
        // believe a service was removed when nothing ever removed it.
        const dispose = () => services.delete(name)
        cleanups.push(dispose)
        return dispose
      },
      set(name, value) {
        if (!services.has(name)) throw new Error(`cannot set property "${name}" without provide`)
        services.set(name, value)
        return true
      },
      get(name) { return services.get(name) },
      effect(factory) {
        const cleanup = factory()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
        return cleanup
      },
      inject(deps, callback) { callback(this) },
    },
  }
}

test('the configuration row provides its reader instead of setting it', async () => {
  const { mountConfig, DEFAULTS_SERVICE } = await import('../config-runtime.js')

  const reader = tier => (tier === 'plan' ? { present: true, model: 'from-page' } : { present: true })
  const { ctx, services } = makeMountCtx()
  // No timers in this test: the probe and the poll are replaced by no-ops.
  mountConfig(ctx, {}, {
    reader,
    schedule: () => 0,
    repeat: () => 0,
    cancel: () => {},
  })

  // The preset-child row reads this through `ctx.get`, which needs no inject.
  assert.equal(services.get(DEFAULTS_SERVICE), reader)
  assert.deepEqual(services.get(DEFAULTS_SERVICE)('plan'), { present: true, model: 'from-page' })
})

test('the configuration row publishes the model catalog from agy models', async () => {
  const { mountConfig } = await import('../config-runtime.js')

  const writes = []
  let revision = 1
  const settings = {
    writable: true,
    describe: () => [{ ns: 'agy-planner-config', revision, value: {} }],
    async update(ns, patch) {
      writes.push({ ns, ...patch })
      revision += 1
    },
  }
  const subprocess = {
    async resolveExecutable(cmd) { return cmd },
    spawn(opts) {
      assert.deepEqual(opts.argv.slice(1), ['models'])
      return {
        done: Promise.resolve({ exitCode: 0 }),
        collected: { stdout: { readFrom: () => ({ text: 'gemini-4-hydrogen-high\tHydrogen\nclaude-opus-5-5-high\tOpus\n' }) } },
      }
    },
  }

  const { ctx } = makeMountCtx({ settings, subprocess })
  const runtime = mountConfig(ctx, {}, {
    reader: () => ({}),
    schedule: () => 0,
    repeat: () => 0,
    cancel: () => {},
    now: () => '2026-11-26T00:00:00.000Z',
  })

  assert.equal(await runtime.probeModels(), true)
  const catalog = writes.find(write => write.modelCatalog !== undefined)
  assert.equal(catalog.modelCatalog, 'gemini-4-hydrogen-high\nclaude-opus-5-5-high')
  assert.equal(writes.find(write => write.modelCatalogAt !== undefined)?.modelCatalogAt, '2026-11-26T00:00:00.000Z')
})

test('a missing or signed-out agy leaves the catalog alone instead of throwing', async () => {
  const { mountConfig } = await import('../config-runtime.js')
  const writes = []
  const settings = {
    writable: true,
    describe: () => [{ ns: 'agy-planner-config', revision: 1, value: {} }],
    async update(ns, patch) { writes.push(patch) },
  }
  let mode = 'no-subprocess'
  const subprocess = {
    async resolveExecutable() { if (mode === 'missing-cli') throw new Error('ENOENT'); return 'agy' },
    spawn() {
      return { done: Promise.resolve({ exitCode: 1 }), collected: { stdout: { readFrom: () => ({ text: '' }) } } }
    },
  }

  const first = makeMountCtx({ settings })
  const a = mountConfig(first.ctx, {}, { reader: () => ({}), schedule: () => 0, repeat: () => 0, cancel: () => {} })
  assert.equal(await a.probeModels(), false)

  mode = 'missing-cli'
  const second = makeMountCtx({ settings, subprocess })
  const b = mountConfig(second.ctx, {}, { reader: () => ({}), schedule: () => 0, repeat: () => 0, cancel: () => {} })
  assert.equal(await b.probeModels(), false)

  // A non-zero exit is a signed-out CLI: no ids, and no write attempted.
  mode = 'signed-out'
  const third = makeMountCtx({ settings, subprocess })
  const c = mountConfig(third.ctx, {}, { reader: () => ({}), schedule: () => 0, repeat: () => 0, cancel: () => {} })
  assert.equal(await c.probeModels(), false)
  assert.deepEqual(writes, [])
})

test('the model probe resolves the configured command instead of a hardcoded agy', async () => {
  // A CLI installed outside PATH is configured on the row; the probe must read
  // the same executable the planner row runs.
  const { mountConfig } = await import('../config-runtime.js')
  const writes = []
  const settings = {
    writable: true,
    describe: () => [{ ns: 'agy-planner-config', revision: 1, value: {} }],
    async update(ns, patch) { writes.push(patch) },
  }
  const seen = []
  const subprocess = {
    async resolveExecutable(cmd) { seen.push(cmd); return cmd },
    spawn() {
      return {
        done: Promise.resolve({ exitCode: 0 }),
        collected: { stdout: { readFrom: () => ({ text: 'model-a\tModel A\n' }) } },
      }
    },
  }
  const { ctx } = makeMountCtx({ settings, subprocess })
  const runtime = mountConfig(ctx, { command: '/opt/antigravity/bin/agy' }, {
    reader: () => ({}),
    schedule: () => 0,
    cancel: () => {},
  })

  assert.equal(await runtime.probeModels(), true)
  assert.deepEqual(seen, ['/opt/antigravity/bin/agy'])
  assert.equal(writes.find(write => write.modelCatalog !== undefined)?.modelCatalog, 'model-a')
})

test('unloading the configuration row removes the reader', async () => {
  const { mountConfig, DEFAULTS_SERVICE } = await import('../config-runtime.js')
  const { ctx, services, cleanups } = makeMountCtx()
  mountConfig(ctx, {}, { reader: () => ({}), schedule: () => 0, repeat: () => 0, cancel: () => {} })
  assert.equal(services.has(DEFAULTS_SERVICE), true)
  // Cordis runs every effect's disposer on unload, the provider's included.
  // After that the preset row must find no service rather than a stale reader.
  for (const cleanup of cleanups) cleanup()
  assert.equal(services.has(DEFAULTS_SERVICE), false)
})

test('the configuration row supplies a reader even when the caller passes none', async () => {
  const { mountConfig, DEFAULTS_SERVICE } = await import('../config-runtime.js')
  const { ctx, services } = makeMountCtx()
  // No `reader` option, and a config shaped like the row's volatile fields.
  mountConfig(ctx, { planModel: 'only-model', planEffort: 'medium' }, {
    schedule: () => 0,
    repeat: () => 0,
    cancel: () => {},
  })
  const reader = services.get(DEFAULTS_SERVICE)
  assert.equal(typeof reader, 'function', 'a missing reader must not register undefined')
  assert.deepEqual(reader('plan'), { present: true, enabled: true, model: 'only-model', effort: 'medium' })
})

test('collectDiff skips an untracked symlink instead of quoting its target', { skip: process.platform === 'win32' ? 'file symlinks require Developer Mode or SeCreateSymbolicLinkPrivilege on Windows' : false }, async () => {
  // An untracked `leak -> <outside file>` passes a path-prefix check, and both
  // `stat` and `readFile` follow it. Before lstat, the target's bytes were
  // quoted into the diff and sent to agy.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-link-'))
  const outside = mkdtempSync(join(tmpdir(), 'dsh-agy-secret-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'base.js'), 'export const base = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const secret = join(outside, 'credentials')
    writeFileSync(secret, 'AWS_SECRET_ACCESS_KEY=should-never-be-quoted\n')
    symlinkSync(secret, join(dir, 'leak'))
    // An ordinary untracked file beside the link: without it, a guard that
    // wrongly omitted every file would still pass this test.
    writeFileSync(join(dir, 'ordinary.js'), 'export const ordinary = 7\n')

    let lastPrompt = ''
    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        lastPrompt = promptFromSpawn(opts)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS',
            conversation_id: 'conv-link',
            num_turns: 1,
            response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    apply(ctx)

    await callTool('edit', { path: 'base.js' }, root.agent)
    writeFileSync(join(dir, 'base.js'), 'export const base = 2\n')
    await callTool('agy_review', {}, root.agent)

    // The secret must not appear, and the skip must be visible rather than silent.
    assert.doesNotMatch(lastPrompt, /AWS_SECRET_ACCESS_KEY/)
    assert.match(lastPrompt, /leak \(symlink\)/)
    // The neighbours must survive: the guard skips links, not untracked files.
    assert.match(lastPrompt, /export const ordinary = 7/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('a read-only shell call during a review does not invalidate the pass', async () => {
  // The gate samples a fingerprint only while the task is clean. The old code
  // still paid for a fingerprint after the call and discarded the answer, then
  // fell through to `markDirty`, which bumps the epoch. A `git status` landing
  // while agy_review is in flight therefore made its pass look stale, and the
  // task was steered back to re-review work that had already been approved.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-epoch-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'base.js'), 'export const base = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    let releaseReview
    const reviewGate = new Promise(resolve => { releaseReview = resolve })
    let reviewStarted
    const reviewStart = new Promise(resolve => { reviewStarted = resolve })

    const { ctx, callTool, stopTurn } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        // Only the review is held open; `git` keeps running normally.
        if (!opts.argv.includes('--json-schema')) {
          return { exitCode: 0, stdout: 'ok', stderr: '' }
        }
        reviewStarted()
        // `spawn` awaits whatever the handler returns, so the review can be held
        // open while another tool call runs.
        return reviewGate.then(() => ({
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS',
            conversation_id: 'conv-r',
            num_turns: 1,
            response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }))
      }),
    })
    apply(ctx)

    // Make the task dirty, then review it.
    await callTool('edit', { path: 'base.js' }, root.agent)
    writeFileSync(join(dir, 'base.js'), 'export const base = 2\n')

    const reviewPromise = callTool('agy_review', {}, root.agent)
    await reviewStart
    // A read-only command arrives while the review is in flight.
    await callTool('bash', { command: 'git status --porcelain' }, root.agent)
    releaseReview()

    const res = await reviewPromise
    assert.equal(res.value.verdict, 'pass')

    // The pass must stand: closing the turn must not steer the agent back.
    await stopTurn(root.agent, 1)
    assert.deepEqual(root.steered, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a shell edit during an in-flight review still keeps the gate shut', async () => {
  // The mirror of the previous test, and the reason a dirtiness short-circuit is
  // wrong: on an already-dirty task, skipping the fingerprint for every shell
  // call means a mutating `bash` landing mid-review is never recorded. The pass
  // is then accepted, dirtyCwds is cleared, and the edit goes unreviewed.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-shellrev-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'base.js'), 'export const base = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-1', depth: 0, cwd: dir })
    let releaseReview
    const reviewGate = new Promise(resolve => { releaseReview = resolve })
    let reviewStarted
    const reviewStart = new Promise(resolve => { reviewStarted = resolve })

    const { ctx, callTool, stopTurn } = makeMockCtx({
      // This bash call really rewrites a file, like `sed -i` or a code generator.
      executors: {
        bash: async () => { writeFileSync(join(dir, 'base.js'), 'export const base = 3\n') },
      },
      spawnHandler: withRealGit((opts) => {
        if (!opts.argv.includes('--json-schema')) return { exitCode: 0, stdout: 'ok', stderr: '' }
        reviewStarted()
        return reviewGate.then(() => ({
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS',
            conversation_id: 'conv-s',
            num_turns: 1,
            response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }))
      }),
    })
    apply(ctx)

    // Dirty the task first, so the gate is in exactly the state that mattered.
    await callTool('edit', { path: 'base.js' }, root.agent)
    writeFileSync(join(dir, 'base.js'), 'export const base = 2\n')

    const reviewPromise = callTool('agy_review', {}, root.agent)
    await reviewStart
    await callTool('bash', { command: 'sh -c "rewrite base.js"' }, root.agent)
    releaseReview()
    await reviewPromise

    // The pass cannot cover an edit it never saw, so the turn must be steered.
    await stopTurn(root.agent, 1)
    assert.notDeepEqual(root.steered, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// --- the configuration row's Host-side wiring ---

/** A context with the services the configuration row touches, and nothing more. */
function makeConfigCtx({ spare = '', subprocess } = {}) {
  const services = new Map()
  const cleanups = []
  if (subprocess !== undefined) services.set('subprocess', subprocess)
  const route = { registered: undefined, disposed: false }
  const routes = []
  if (spare === 'webServer') {
    services.set('webServer', {
      register(r) {
        routes.push(r)
        route.registered = r
        return () => { route.disposed = true }
      },
    })
  }
  const ctx = {
    services,
    route,
    provide(name, value) {
      if (services.has(name)) throw new Error(`service "${name}" has already been registered`)
      services.set(name, value)
      const dispose = () => services.delete(name)
      cleanups.push(dispose)
      return dispose
    },
    set(name, value) {
      if (!services.has(name)) throw new Error(`cannot set property "${name}" without provide`)
      services.set(name, value)
    },
    get: name => services.get(name),
    effect(factory) { const d = factory(); if (typeof d === 'function') cleanups.push(d); return d },
    inject(_deps, callback) { callback(this) },
  }
  return { ctx, services, cleanups, route, routes }
}

test('the row provides its reader and runtime state, and removes both on unload', async () => {
  const { mountConfig, DEFAULTS_SERVICE, RUNTIME_STATE_SERVICE } = await import('../config-runtime.js')
  const { ctx, services, cleanups } = makeConfigCtx()
  mountConfig(ctx, {}, { reader: () => ({}), schedule: () => 0, repeat: () => 0, cancel: () => {} })
  assert.equal(services.has(DEFAULTS_SERVICE), true)
  assert.equal(typeof services.get(RUNTIME_STATE_SERVICE)?.setRoutes, 'function')
  for (const cleanup of cleanups) cleanup()
  assert.equal(services.has(DEFAULTS_SERVICE), false)
  assert.equal(services.has(RUNTIME_STATE_SERVICE), false)
})

test('the row still mounts when the profile has no web server', async () => {
  // A headless profile must load the configuration row; only the route is lost.
  const { mountConfig, DEFAULTS_SERVICE } = await import('../config-runtime.js')
  const { ctx, services } = makeConfigCtx()
  mountConfig(ctx, {}, { reader: () => ({}), schedule: () => 0, repeat: () => 0, cancel: () => {} })
  assert.equal(services.has(DEFAULTS_SERVICE), true)
})

test('the config and orchestration routes are registered on a web server and disposed with the row', async () => {
  const { mountConfig } = await import('../config-runtime.js')
  const { ctx, cleanups, routes } = makeConfigCtx({ spare: 'webServer' })
  mountConfig(ctx, {}, { reader: () => ({}), schedule: () => 0, repeat: () => 0, cancel: () => {} })
  assert.deepEqual(routes.map(entry => [entry.kind, entry.path]), [
    ['prefix', '/api/agy-mode'],
    ['exact', '/api/agy-mode/orchestration'],
  ])
  for (const entry of routes) assert.equal(typeof entry.handler, 'function')
  for (const cleanup of cleanups) cleanup()
})

test('a web-server route reload does not lock later configuration writes', async () => {
  // The route effects unload and remount on their own when the web server
  // reloads. They used to share the row's `disposed` flag, so one reload made
  // every later settings write return false.
  const { mountConfig } = await import('../config-runtime.js')
  const writes = []
  const settings = {
    writable: true,
    describe: () => [{ ns: 'agy-planner-config', revision: 1, value: {} }],
    async update(ns, patch) { writes.push(patch) },
  }
  const subprocess = {
    async resolveExecutable(cmd) { return cmd },
    spawn() {
      return {
        done: Promise.resolve({ exitCode: 0 }),
        collected: { stdout: { readFrom: () => ({ text: '' }) } },
      }
    },
  }
  const { ctx, services, cleanups } = makeConfigCtx({ spare: 'webServer', subprocess })
  services.set('settings', settings)
  const runtime = mountConfig(ctx, {}, { reader: () => ({}), schedule: () => 0, cancel: () => {} })

  // The two route registrations are the last effects created; run just those,
  // as a web-server reload would, and keep the row itself mounted.
  const total = cleanups.length
  cleanups[total - 1]()
  cleanups[total - 2]()

  const saved = await runtime.publish('planModel', 'gemini-4-neon')
  assert.equal(saved, true)
  assert.deepEqual(writes.at(-1), { planModel: 'gemini-4-neon' })
})

// --- runAgy on the stream-json path ---

/** One NDJSON stream, as agy emits it. */
const STREAM_OK = [
  '{"event":"init","conversation_id":"conv-1","init":{"cwd":"/tmp"}}',
  '{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"tool_call"}}',
  '{"event":"result","result":{"conversation_id":"conv-1","status":"SUCCESS","response":"done\\n","duration_seconds":2.5,"num_turns":1,"usage":{"input_tokens":900,"output_tokens":40,"cache_read_tokens":800,"thinking_tokens":5}}}',
].join('\n') + '\n'

test('runAgy returns the answer and its usage from the result event', async () => {
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => ({ exitCode: 0, stdout: STREAM_OK }),
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-s', depth: 0 }).agent

  const outcome = await callTool('agy_consult', { prompt: 'hello' }, agent)
  assert.equal(outcome.isError, false)
  // The tool's return carries `text` (what `render` prints); `plain` is internal.
  assert.match(outcome.value.text ?? '', /done/)
  assert.match(outcome.value.usage ?? '', /input_tokens/)
  assert.match(outcome.value.cost ?? '', /agy so far: 1 call\(s\)/)
})

test('runAgy falls back once when the CLI rejects stream-json', async () => {
  // An older agy: the first attempt refuses the format, the second must succeed
  // and must not keep re-trying the format on later calls.
  let attempts = 0
  const { ctx, callTool, spawned } = makeMockCtx({
    spawnHandler: () => {
      attempts += 1
      if (attempts === 1) {
        return { exitCode: 2, stdout: '', stderr: 'error: invalid value "stream-json" for --output-format' }
      }
      return { exitCode: 0, stdout: '{"conversation_id":"c1","status":"SUCCESS","response":"ok"}' }
    },
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-f', depth: 0 }).agent
  const outcome = await callTool('agy_consult', { prompt: 'x' }, agent)
  assert.equal(outcome.isError, false)
  assert.equal(attempts, 2)
  // The fallback attempt must have used the legacy format.
  const formats = spawned.map(entry => entry.argv[entry.argv.indexOf('--output-format') + 1])
  assert.deepEqual(formats.slice(0, 2), ['stream-json', 'json'])
})

test('a failing CLI call rejects with its exit code and hint', async () => {
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => ({ exitCode: 1, stdout: '', stderr: 'boom: authentication failed' }),
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-e', depth: 0 }).agent
  await assert.rejects(() => callTool('agy_consult', { prompt: 'x' }, agent), /exited with code 1/)
})

test('agy_consult keeps a JSON answer as text when no schema was requested', async () => {
  // Moving a JSON `response` into `structured` and blanking the text made an
  // unstructured call return `{ text: '' }` for a perfectly good answer.
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => ({
      exitCode: 0,
      stdout: '{"event":"result","result":{"status":"SUCCESS","conversation_id":"c-json","response":"{\\"ok\\":true}\\n"}}\n',
    }),
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-json', depth: 0 }).agent
  const outcome = await callTool('agy_consult', { prompt: 'reply in json' }, agent)
  assert.equal(outcome.isError, false)
  assert.equal(outcome.value.text, '{"ok":true}')
})

test('a resolveExecutable failure closes the recorded call and returns to idle', async () => {
  const { createRuntimeState } = await import('../config-runtime.js')
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({ runtimeState })
  ctx.subprocess.resolveExecutable = async () => { throw new Error('agy is not on PATH') }
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-exe', depth: 0 }).agent

  await assert.rejects(() => callTool('agy_consult', { prompt: 'x' }, agent), /agy is not on PATH/)
  const record = runtimeState.getRecord('root-exe')
  assert.equal(record.calls.length, 1)
  assert.equal(record.calls[0].state, 'error')
  assert.match(record.calls[0].error, /agy is not on PATH/)
  assert.equal(record.live.status, 'idle')
})

test('a signed-out failure keeps the conversation and fails without a cold retry', async () => {
  let spawns = 0
  const { ctx, callTool, spawned } = makeMockCtx({
    spawnHandler: () => {
      spawns += 1
      if (spawns === 1 || spawns === 3) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'conv-auth', num_turns: 1, response: 'ok' }),
          stderr: '',
        }
      }
      return { exitCode: 1, stdout: '', stderr: 'error: not logged into Antigravity' }
    },
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-auth', depth: 0 }).agent

  await callTool('agy_consult', { prompt: 'one' }, agent)
  await assert.rejects(() => callTool('agy_consult', { prompt: 'two' }, agent), /Sign in once/)
  assert.equal(spawns, 2, 'a signed-out call must fail fast, not start a cold retry')
  // Signing in later must continue the same conversation, not a cold start.
  await callTool('agy_consult', { prompt: 'three' }, agent)
  const third = spawned[2].argv
  assert.equal(third[third.indexOf('--conversation') + 1], 'conv-auth')
})

test('a throttled call fails fast and keeps the conversation for the retry', async () => {
  let spawns = 0
  const { ctx, callTool, spawned } = makeMockCtx({
    spawnHandler: () => {
      spawns += 1
      if (spawns === 1 || spawns === 3) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'conv-limit', num_turns: 1, response: 'ok' }),
          stderr: '',
        }
      }
      return { exitCode: 1, stdout: '', stderr: 'HTTP 429: rate limit exceeded, try again later' }
    },
  })
  apply(ctx, { retries: 2 })
  const agent = makeAgent({ id: 'root-limit', depth: 0 }).agent

  await callTool('agy_consult', { prompt: 'one' }, agent)
  await assert.rejects(() => callTool('agy_consult', { prompt: 'two' }, agent), /rate-limited this call/)
  assert.equal(spawns, 2, 'a throttle must not be retried after 400ms')
  // Waiting out the limit and retrying must continue the same conversation.
  await callTool('agy_consult', { prompt: 'three' }, agent)
  const third = spawned[2].argv
  assert.equal(third[third.indexOf('--conversation') + 1], 'conv-limit')
})

test('an entitlement failure keeps the conversation and fails without retrying', async () => {
  let spawns = 0
  const { ctx, callTool, spawned } = makeMockCtx({
    spawnHandler: () => {
      spawns += 1
      if (spawns === 1 || spawns === 3) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'conv-ent', num_turns: 1, response: 'ok' }),
          stderr: '',
        }
      }
      return { exitCode: 1, stdout: '', stderr: 'error: no entitlement for model gemini-4-neon' }
    },
  })
  apply(ctx, { retries: 2 })
  const agent = makeAgent({ id: 'root-ent', depth: 0 }).agent

  await callTool('agy_consult', { prompt: 'one' }, agent)
  await assert.rejects(() => callTool('agy_consult', { prompt: 'two' }, agent), /entitlement problem/)
  assert.equal(spawns, 2, 'an entitlement failure is not a transient gateway error')
  await callTool('agy_consult', { prompt: 'three' }, agent)
  const third = spawned[2].argv
  assert.equal(third[third.indexOf('--conversation') + 1], 'conv-ent')
})

test('a transient 503 retries the same conversation instead of starting cold', async () => {
  let spawns = 0
  const { ctx, callTool, spawned } = makeMockCtx({
    spawnHandler: () => {
      spawns += 1
      if (spawns === 1 || spawns === 3) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS',
            conversation_id: 'conv-503',
            num_turns: 1,
            response: spawns === 1 ? 'first' : 'second',
          }),
          stderr: '',
        }
      }
      return { exitCode: 1, stdout: '', stderr: 'HTTP 503 temporarily unavailable' }
    },
  })
  apply(ctx, { retries: 1 })
  const agent = makeAgent({ id: 'root-503', depth: 0 }).agent

  await callTool('agy_consult', { prompt: 'one' }, agent)
  const retried = await callTool('agy_consult', { prompt: 'two' }, agent)
  assert.equal(retried.value.text, 'second')
  assert.equal(spawns, 3)
  const retryArgv = spawned[2].argv
  assert.equal(retryArgv[retryArgv.indexOf('--conversation') + 1], 'conv-503')
})

test('a truncated stream is an error rather than being reported as prose', async () => {
  // The stream opened and never produced a result event: the old code would have
  // handed the raw events back as an answer.
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => ({
      exitCode: 0,
      stdout: '{"event":"init","conversation_id":"c9","init":{}}\n{"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"tool_call"}}\n',
    }),
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-t', depth: 0 }).agent
  await assert.rejects(() => callTool('agy_consult', { prompt: 'x' }, agent), /without a result/)
})

test('agy_review returns the verdict it was given', async () => {
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => ({
      exitCode: 0,
      stdout: '{"event":"result","result":{"conversation_id":"c2","status":"SUCCESS","response":"","duration_seconds":1,"structured_output":{"verdict":"pass","summary":"ok","findings":[]},"usage":{"input_tokens":10,"output_tokens":2}}}\n',
    }),
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-v', depth: 0 }).agent
  const outcome = await callTool('agy_review', { work: 'w', requirements: 'r' }, agent)
  assert.equal(outcome.isError, false)
  assert.equal(outcome.value.verdict, 'pass')
  assert.match(outcome.value.review, /^agy review: PASS/)
})

test('the runtime publishes calls, the plan, reviews and the gate to the orchestration record', async () => {
  const { createRuntimeState } = await import('../config-runtime.js')
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: (opts) => {
      if (opts.argv.includes('--json-schema')) {
        return {
          exitCode: 0,
          stdout: '{"event":"result","result":{"conversation_id":"c2","status":"SUCCESS","response":"","structured_output":{"verdict":"pass","summary":"ok","findings":[]},"usage":{"input_tokens":10,"output_tokens":2}}}\n',
        }
      }
      return { exitCode: 0, stdout: STREAM_OK }
    },
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-orch', depth: 0 }).agent

  const consult = await callTool('agy_consult', { prompt: 'plan the work' }, agent)
  assert.equal(consult.isError, false)

  let record = runtimeState.getRecord('root-orch')
  assert.equal(record.calls.length, 1)
  assert.equal(record.calls[0].tier, 'plan')
  assert.equal(record.calls[0].state, 'done')
  assert.deepEqual(record.calls[0].tokens, { input: 900, output: 40, cached: 800, thinking: 5 })
  assert.equal(record.live.status, 'idle')
  // A plan-mode answer is kept as the task's plan, verbatim.
  assert.equal(record.plan.text, 'done')

  const review = await callTool('agy_review', { work: 'did the work' }, agent)
  assert.equal(review.isError, false)

  record = runtimeState.getRecord('root-orch')
  assert.equal(record.calls.length, 2)
  assert.equal(record.calls[1].tier, 'review')
  assert.equal(record.reviews.length, 1)
  assert.equal(record.reviews[0].verdict, 'pass')
  assert.equal(record.gate.state, 'clean')
  assert.equal(record.requireReview, true)
  assert.equal(record.maxRounds, 3)
  // The review card shows single-round cost, so the trail carries duration and
  // token accounting (the store already reserved both fields).
  assert.equal(typeof record.reviews[0].ms, 'number')
  assert.ok(record.reviews[0].ms >= 0)
  assert.deepEqual(record.reviews[0].tokens, { input: 10, output: 2, cached: 0, thinking: 0 })
})

test('a failed agy call is recorded as an error instead of staying running', async () => {
  const { createRuntimeState } = await import('../config-runtime.js')
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: () => ({ exitCode: 3, stdout: '', stderr: 'error: model "nope" not found' }),
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-err', depth: 0 }).agent

  await assert.rejects(() => callTool('agy_consult', { prompt: 'x', model: 'nope' }, agent), /agy exited with code 3/)
  const record = runtimeState.getRecord('root-err')
  assert.equal(record.calls.length, 1)
  assert.equal(record.calls[0].state, 'error')
  assert.match(record.calls[0].error, /agy exited with code 3/)
  assert.equal(record.live.status, 'idle')
  // A failed call is not a plan.
  assert.equal(record.plan, undefined)
})

test('the panel sees the gate as reviewing while agy_review runs', async () => {
  const { createRuntimeState } = await import('../config-runtime.js')
  const runtimeState = createRuntimeState()
  let during
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: () => {
      // Read the record from inside the review's own spawn: this is the state
      // the sidebar's poll would have returned mid-review.
      during = runtimeState.getRecord('root-inflight')?.gate?.state
      return { exitCode: 1, stdout: '', stderr: 'review crashed' }
    },
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-inflight', depth: 0 }).agent

  await assert.rejects(() => callTool('agy_review', { work: 'w' }, agent), /exited with code 1/)
  assert.equal(during, 'reviewing')
  // A thrown review must release the counter and republish, not leave the
  // panel stuck on "审核中".
  assert.notEqual(runtimeState.getRecord('root-inflight')?.gate?.state, 'reviewing')
})

test('turn-stopping emits a DSH v4 folded plugin:agy-mode notice instead of a user bubble', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-notice-'))
  try {
    const root = makeAgent({ id: 'root-notice', depth: 0, cwd: dir })
    const { ctx, callTool, emit } = makeMockCtx()
    apply(ctx)

    await callTool('edit', { path: 'a.js' }, root.agent)
    await emit('agent/turn-stopping', { agent: root.agent, turn: 1 })

    assert.equal(root.steered.length, 1)
    assert.deepEqual(root.steered[0].source, {
      kind: 'plugin:agy-mode',
      form: 'notice',
      summary: '质量闸门提醒：工作区变更尚未通过 agy_review 验收',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('persisted default delegation budget applies without agy_delegation_budget and can be overridden per task', async () => {
  const { createReader } = await import('../config-model.js')
  const root = makeAgent({ id: 'root-def', depth: 0 })
  const child = makeAgent({ id: 'child-def', parentSession: 'root-def', depth: 1 })
  const reader = createReader({
    defaultAllowSubagents: { get: () => true },
    defaultMaxChildren: { get: () => 2 },
    defaultMaxDepth: { get: () => 1 },
  })

  const { ctx, callTool, guards } = makeMockCtx()
  const baseGet = ctx.get
  ctx.get = name => (name === 'agyModeDefaults' ? reader : baseGet(name))
  apply(ctx)

  const checkGuard = exec => {
    for (const guard of guards) {
      const denied = guard(exec)
      if (denied !== undefined) return denied
    }
    return undefined
  }

  // Persisted defaults immediately allow depth-1 delegation without asking first.
  assert.equal(checkGuard({ name: 'subagent', agent: root.agent }), undefined)
  // Depth limit (1) is still enforced from persisted defaults.
  assert.match(checkGuard({ name: 'subagent', agent: child.agent }), /1 delegation level/)

  // Per-task override wins over persisted defaults.
  await callTool('agy_delegation_budget', { allow: false, maxChildren: 0, maxDepth: 0 }, root.agent)
  assert.match(checkGuard({ name: 'subagent', agent: root.agent }), /no subagents/)
})

test('dynamic startup policy respects skipStartupQuestions toggle', async () => {
  const { createReader } = await import('../config-model.js')
  let skip = true
  const reader = createReader({
    planModel: { get: () => 'gemini-4-neon' },
    planEffort: { get: () => 'high' },
    defaultAllowSubagents: { get: () => true },
    defaultMaxChildren: { get: () => 2 },
    defaultMaxDepth: { get: () => 1 },
    skipStartupQuestions: { get: () => skip },
  })
  const vars = new Map()
  const contexts = []
  const systemPrompt = {
    variable: (name, fn) => { vars.set(name, fn); return () => vars.delete(name) },
    context: (entry) => { contexts.push(entry); return () => {} },
  }
  const { ctx } = makeMockCtx()
  const baseGet = ctx.get
  ctx.get = name => (name === 'agyModeDefaults' ? reader : (name === 'systemPrompt' ? systemPrompt : baseGet(name)))
  apply(ctx)

  assert.equal(contexts.some(c => (typeof c.text === 'function' ? c.text() : c.text) === '{{agy_startup_policy}}'), true)
  const provider = vars.get('agy_startup_policy')
  assert.equal(typeof provider, 'function')
  assert.match(provider(), /Do NOT ask the user to confirm models/)
  skip = false
  assert.match(provider(), /Startup confirmation is enabled/)
})

test('startup policy variable reflects session-level routes and budget (FIX-25)', async () => {
  const { createReader } = await import('../config-model.js')
  const reader = createReader({
    planModel: { get: () => 'gemini-4-neon' },
    planEffort: { get: () => 'high' },
    defaultAllowSubagents: { get: () => true },
    defaultMaxChildren: { get: () => 2 },
    defaultMaxDepth: { get: () => 1 },
    skipStartupQuestions: { get: () => true },
  })
  const vars = new Map()
  const contexts = []
  const systemPrompt = {
    variable: (name, fn) => { vars.set(name, fn); return () => vars.delete(name) },
    context: (entry) => { contexts.push(entry); return () => {} },
  }
  const { ctx, callTool } = makeMockCtx()
  const baseGet = ctx.get
  ctx.get = name => (name === 'agyModeDefaults' ? reader : (name === 'systemPrompt' ? systemPrompt : baseGet(name)))
  apply(ctx)
  const provider = vars.get('agy_startup_policy')
  const root = makeAgent({ id: 'root-policy', depth: 0 })

  // No assembly context at all: the global defaults are shown, as before.
  assert.match(provider(), /gemini-4-neon/)
  assert.match(provider(undefined), /gemini-4-neon/)
  assert.match(provider({}), /gemini-4-neon/)

  // After a session-level override, an assembly for that session shows it.
  await callTool('agy_routes', { planModel: 'session-plan-model', planEffort: 'low' }, root.agent)
  await callTool('agy_delegation_budget', { allow: true, maxChildren: 3, maxDepth: 2 }, root.agent)
  const scoped = provider({ agent: root.agent, scope: root.agent })
  assert.match(scoped, /session-plan-model/)
  // The budget line now comes from the session override, not the defaults.
  assert.match(scoped, /max 3 concurrent, depth 2/)

  // A different session still sees the global defaults.
  const other = makeAgent({ id: 'root-other', depth: 0 })
  assert.match(provider({ agent: other.agent }), /gemini-4-neon \/ high/)
})

test('agy_delegation_budget followed by agy_routes republishes the shared record (FIX-24)', async () => {
  const { createRuntimeState } = await import('../config-runtime.js')
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({ runtimeState })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-sync', depth: 0 }).agent

  // Budget first: the record the panel reads gains the new budget at once.
  await callTool('agy_delegation_budget', { allow: true, maxChildren: 4, maxDepth: 2 }, agent)
  let record = runtimeState.getRecord('root-sync')
  assert.deepEqual(record.budget, { allow: true, maxChildren: 4, maxDepth: 2 })

  // Routes next: still synced (budget survives, gate fields land too).
  await callTool('agy_routes', { planModel: 'p-model', planEffort: 'low' }, agent)
  record = runtimeState.getRecord('root-sync')
  assert.deepEqual(record.budget, { allow: true, maxChildren: 4, maxDepth: 2 })
  assert.equal(record.gate.state, 'clean')
})

test('agy_consult(mode: "review") routes to the review tier', async () => {
  const root = makeAgent({ id: 'root-rev-route', depth: 0 })
  const seenArgv = []
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: (opts) => {
      seenArgv.push(opts.argv)
      return {
        exitCode: 0,
        stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'c-rev', num_turns: 1, response: 'looks good' }),
        stderr: '',
      }
    },
  })

  apply(ctx, {
    planModel: 'model-plan',
    planEffort: 'medium',
    consultModel: 'model-quick',
    consultEffort: 'low',
    reviewModel: 'model-review',
    reviewEffort: 'xhigh',
  })

  await callTool('agy_consult', { prompt: 'Critique this', mode: 'review' }, root.agent)
  assert.equal(seenArgv.length, 1)
  assert.equal(seenArgv[0][seenArgv[0].indexOf('--model') + 1], 'model-review')
  assert.equal(seenArgv[0][seenArgv[0].indexOf('--effort') + 1], 'xhigh')
})

test('runAgy sends prompt over stdin by default and falls back once to --print argv for older CLIs', async () => {
  const root = makeAgent({ id: 'root-stdin', depth: 0 })
  const calls = []
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: (opts) => {
      calls.push({ argv: [...opts.argv], stdin: opts.stdio?.stdin })
      if (calls.length === 1) {
        // Simulate an older CLI that rejects --input-format / stdin without --print.
        return {
          exitCode: 1,
          stdout: '',
          stderr: 'error: flag provided but not defined: -input-format',
        }
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'c-s', num_turns: 1, response: 'ok' }),
        stderr: '',
      }
    },
  })
  apply(ctx)

  const first = await callTool('agy_consult', { prompt: 'hello stdin' }, root.agent)
  assert.equal(first.value.text, 'ok')
  // First attempt tried stdin without --print.
  assert.equal(calls[0].argv.includes('--print'), false)
  assert.equal(calls[0].argv.includes('--input-format'), true)
  assert.equal(calls[0].stdin?.data, 'hello stdin')
  // Second attempt fell back to --print argv with stdin ignored.
  assert.equal(calls[1].argv[calls[1].argv.indexOf('--print') + 1], 'hello stdin')
  assert.equal(calls[1].stdin, 'ignore')

  // Subsequent calls remember the fallback and go directly to argv.
  await callTool('agy_consult', { prompt: 'second call' }, root.agent)
  assert.equal(calls.length, 3)
  assert.equal(calls[2].argv[calls[2].argv.indexOf('--print') + 1], 'second call')
})

test('agent/inbox/inserted interrupts an in-flight agy call on user messages and ignores plugin notices', async () => {
  const root = makeAgent({ id: 'root-int', depth: 0 })
  let capturedSignal
  const { ctx, callTool, emit } = makeMockCtx({
    spawnHandler: (opts) => {
      capturedSignal = opts.signal
      return new Promise((resolve) => {
        opts.signal?.addEventListener('abort', () => resolve({ exitCode: 143, stdout: '', stderr: '' }), { once: true })
      })
    },
  })
  apply(ctx)

  const pending = callTool('agy_consult', { prompt: 'slow task' }, root.agent)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(capturedSignal.aborted, false)

  // Plugin notice must NOT interrupt the running call.
  await emit('agent/inbox/inserted', {
    agent: root.agent,
    message: { role: 'user', source: { kind: 'plugin:agy-mode', form: 'notice', summary: 'hi' } },
  })
  assert.equal(capturedSignal.aborted, false)

  // Real user message MUST abort the running call immediately.
  await emit('agent/inbox/inserted', {
    agent: root.agent,
    message: { role: 'user', source: { kind: 'user' } },
  })
  assert.equal(capturedSignal.aborted, true)
  await assert.rejects(pending, /interrupted because the user sent a new message/)
})

test('non-Git workspaces use snapshot fallback for fingerprint and agy_review diff', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-nongit-'))
  try {
    writeFileSync(join(dir, 'index.html'), '<h1>v1</h1>\n')
    mkdirSync(join(dir, 'node_modules'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', 'ignored.js'), 'noise\n')

    const snap = await workspaceSnapshot(dir)
    assert.deepEqual(snap.entries.map(e => e.relPath), ['index.html'])
    assert.equal(snap.skippedNoise, 1)

    let lastPrompt = ''
    const root = makeAgent({ id: 'root-nongit', depth: 0, cwd: dir })
    const { ctx, callTool, emit } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        lastPrompt = promptFromSpawn(opts)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS',
            conversation_id: 'c-ng',
            num_turns: 1,
            response: '',
            structured_output: { verdict: 'pass', summary: 'clean prototype', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    apply(ctx)

    // Read-only shell in a non-Git folder must NOT dirty the review gate.
    await callTool('bash', { command: 'ls' }, root.agent)
    await emit('agent/turn-stopping', { agent: root.agent, turn: 1 })
    assert.equal(root.steered.length, 0)

    // Real file creation marks dirty and feeds into agy_review under scope "diff".
    await callTool('write', { path: 'app.svg' }, root.agent)
    writeFileSync(join(dir, 'app.svg'), '<svg viewBox="0 0 100 100"></svg>\n')
    const shotPath = join(dir, 'render.png')
    writeFileSync(shotPath, Buffer.from([137, 80, 78, 71]))

    const review = await callTool('agy_review', {
      requirements: 'Render a crisp SVG',
      screenshots: ['render.png'],
      artifacts: ['app.svg'],
    }, root.agent)
    assert.equal(review.value.scope, 'diff')
    assert.equal(review.value.verdict, 'pass')
    assert.match(lastPrompt, /non-git workspace/)
    assert.match(lastPrompt, /<svg viewBox="0 0 100 100"><\/svg>/)
    assert.match(lastPrompt, /Visual screenshots to inspect/)
    assert.match(lastPrompt, /render\.png/)
    assert.match(lastPrompt, /Generated deliverables \/ artifacts to inspect/)
    assert.doesNotMatch(lastPrompt, /node_modules/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('agy_review rejects screenshot paths outside the workspace', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-shot-in-'))
  const outside = mkdtempSync(join(tmpdir(), 'dsh-agy-shot-out-'))
  try {
    const externalShot = join(outside, 'secret.png')
    writeFileSync(externalShot, Buffer.from([137, 80, 78, 71]))
    const root = makeAgent({ id: 'root-shot', depth: 0, cwd: dir })
    const { ctx, sessions, callTool } = makeMockCtx()
    sessions.set('root-shot', root.agent.session)
    apply(ctx)

    await assert.rejects(
      callTool('agy_review', {
        work: 'visual check',
        screenshots: [externalShot],
      }, root.agent),
      /outside the allowed workspace roots/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('diffMaxBytes caps the diff sent to agy even when stdin could carry more', async () => {
  // Stdin removed the OS argv ceiling; without this cap a large change would
  // send the whole 1 MB prompt budget to agy in one review.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-cap-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    // ~200 KB of real diff: far past the 8 KB cap, far below the stdin budget.
    writeFileSync(join(dir, 'app.js'), `export const a = '${'x'.repeat(200_000)}'\n`)

    const root = makeAgent({ id: 'root-cap', depth: 0, cwd: dir })
    let prompt = ''
    const { ctx, sessions, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        prompt = promptFromSpawn(opts)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'c-cap', num_turns: 1, response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    sessions.set('root-cap', root.agent.session)
    apply(ctx, { useStdin: true, diffMaxBytes: 8000 })

    await callTool('agy_review', { requirements: 'r', evidence: 'e' }, root.agent)

    const start = prompt.indexOf('```diff')
    assert.ok(start >= 0, 'the review prompt must carry the diff')
    const end = prompt.indexOf('```', start + 7)
    const diffSection = prompt.slice(start, end)
    assert.ok(promptUnits(diffSection) <= 8000 + 400, `diff budget ignored: ${promptUnits(diffSection)} units`)
    // The rubric still arrives after the clipped diff.
    assert.match(prompt, /The verdict is "pass" when nothing at blocker or major severity remains/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a stdin→argv fallback rebuilds the prompt so the review tail survives', async () => {
  // The stdin budget is larger than the argv one. Falling back used to clip the
  // already-built prompt from its end, which is exactly where the requirement,
  // the evidence and the rubric sit.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-argv-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'app.js'), 'export const a = 1\n')
    writeFileSync(join(dir, 'big.js'), 'export const big = 0\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    // A tracked file modified into a diff larger than every platform's argv cap,
    // still inside the stdin cap configured below. (An untracked file this large
    // is omitted by design, so it has to be tracked first.)
    writeFileSync(join(dir, 'big.js'), `export const big = '${'x'.repeat(PROMPT_LIMIT_BYTES + 80_000)}'\n`)

    const root = makeAgent({ id: 'root-argv', depth: 0, cwd: dir })
    const seen = []
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        seen.push(opts)
        if (seen.length === 1) {
          return { exitCode: 1, stdout: '', stderr: 'error: flag provided but not defined: -input-format' }
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'c-argv', num_turns: 1, response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    apply(ctx, {
      retries: 0,
      maxPromptBytes: PROMPT_LIMIT_BYTES + 200_000,
      diffMaxBytes: PROMPT_LIMIT_BYTES + 200_000,
    })

    await callTool('agy_review', {
      requirements: 'REQUIREMENT-MARKER-71',
      evidence: 'EVIDENCE-MARKER-93',
    }, root.agent)

    assert.equal(seen.length, 2)
    assert.equal(seen[1].argv.includes('--print'), true)
    // Prove the scenario: the stdin attempt's prompt is past the argv cap, so a
    // naive end-clip would have thrown the tail away.
    assert.ok(promptUnits(seen[0].stdio.stdin.data) > PROMPT_LIMIT_BYTES)
    const prompt = seen[1].argv[seen[1].argv.indexOf('--print') + 1]
    assert.match(prompt, /Must satisfy: REQUIREMENT-MARKER-71/)
    assert.match(prompt, /How they verified it: EVIDENCE-MARKER-93/)
    assert.match(prompt, /The verdict is "pass" when nothing at blocker or major severity remains/)
    assert.ok(promptUnits(prompt) <= PROMPT_LIMIT_BYTES, `argv prompt over the platform cap: ${promptUnits(prompt)}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a repository with no commit still reviews a staged change', async () => {
  // `git diff` alone reports unstaged work only, so a fresh repo whose files
  // were `git add`ed looked unchanged to the review.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-unborn-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'new.js'), 'export const staged = true\n')
    execFileSync('git', ['add', 'new.js'], { cwd: dir })

    const root = makeAgent({ id: 'root-unborn', depth: 0, cwd: dir })
    let prompt = ''
    const { ctx, sessions, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        prompt = promptFromSpawn(opts)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'c-unborn', num_turns: 1, response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    sessions.set('root-unborn', root.agent.session)
    apply(ctx, { useStdin: true })

    const outcome = await callTool('agy_review', { requirements: 'r', evidence: 'e' }, root.agent)
    assert.equal(outcome.value.scope, 'diff')
    assert.match(prompt, /\+export const staged = true/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a call queued behind another can be interrupted before it spawns', async () => {
  // The controller used to be registered only after the root lock was acquired,
  // so a queued call ran anyway and could not be cancelled while it waited.
  const gate = Promise.withResolvers()
  let spawns = 0
  const root = makeAgent({ id: 'root-queue', depth: 0 })
  const { ctx, callTool, emit } = makeMockCtx({
    spawnHandler: () => {
      spawns += 1
      if (spawns === 1) {
        return gate.promise.then(() => ({
          exitCode: 0,
          stdout: '{"conversation_id":"c1","status":"SUCCESS","response":"one"}',
          stderr: '',
        }))
      }
      return { exitCode: 0, stdout: '{"conversation_id":"c2","status":"SUCCESS","response":"two"}', stderr: '' }
    },
  })
  apply(ctx, { retries: 0 })

  const first = callTool('agy_consult', { prompt: 'one' }, root.agent)
  // Wait for the first call to reach the spawn before queueing the second.
  for (let i = 0; i < 100 && spawns === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(spawns, 1)
  const second = callTool('agy_consult', { prompt: 'two' }, root.agent)
  // Let the second call register its controller and block on the lock.
  await new Promise(resolve => setTimeout(resolve, 20))
  await emit('agent/inbox/inserted', {
    agent: root.agent,
    message: { role: 'user', source: { kind: 'user' } },
  })
  gate.resolve()

  const results = await Promise.allSettled([first, second])
  assert.equal(results[0].status, 'rejected')
  assert.equal(results[1].status, 'rejected')
  // The queued call must not have spent an agy call of its own.
  assert.equal(spawns, 1)
})

test('a passing review moves the baseline, so later reviews judge only new work', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-advance-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'a.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-adv', depth: 0, cwd: dir })
    const prompts = []
    const { ctx, sessions, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        prompts.push(promptFromSpawn(opts))
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'c-adv', num_turns: 1, response: '',
            structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
          }),
          stderr: '',
        }
      }),
    })
    sessions.set('root-adv', root.agent.session)
    apply(ctx, { useStdin: true })

    // A first mutating call captures the task's starting commit (H0).
    await callTool('bash', { command: 'true' }, root.agent)

    // Stage one is committed, then reviewed and accepted.
    writeFileSync(join(dir, 'stage-one.js'), 'export const first = true\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'stage one'], { cwd: dir })
    await callTool('agy_review', { requirements: 'r', evidence: 'e' }, root.agent)

    // Stage two is a separate change on top of the accepted commit.
    writeFileSync(join(dir, 'stage-two.js'), 'export const second = true\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'stage two'], { cwd: dir })
    await callTool('agy_review', { requirements: 'r', evidence: 'e' }, root.agent)

    assert.equal(prompts.length, 2)
    // The second review must not re-send work agy already accepted.
    assert.match(prompts[0], /first = true/)
    assert.doesNotMatch(prompts[1], /first = true/)
    assert.match(prompts[1], /second = true/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a clean repository is fingerprinted without a git diff call', async () => {
  // `git status --porcelain` already reports every changed path, so the diff is
  // the expensive answer to a question that was just answered.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-clean-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'a.js'), 'export const a = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-clean', depth: 0, cwd: dir })
    const { ctx, sessions, callTool, spawned } = makeMockCtx({
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: '{}', stderr: '' })),
    })
    sessions.set('root-clean', root.agent.session)
    apply(ctx)

    await callTool('bash', { command: 'true' }, root.agent)
    const diffs = spawned.filter(opts => opts.argv[0] === 'git' && opts.argv.includes('diff'))
    assert.deepEqual(diffs, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a switched-off plan tier refuses agy_consult without spawning, quick still runs', async () => {
  const { ctx, callTool, spawned } = makeMockCtx({
    spawnHandler: () => ({ exitCode: 0, stdout: STREAM_OK }),
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-off-plan', depth: 0 }).agent

  await callTool('agy_routes', { planEnabled: false }, agent)
  await assert.rejects(
    () => callTool('agy_consult', { prompt: 'plan it' }, agent),
    /turned off in the Antigravity quick config/,
  )
  assert.equal(spawned.length, 0, 'a refused call must not spawn agy')

  // Closing planning must not drag the review fallback down with it, and the
  // quick tier is a separate switch entirely.
  const quick = await callTool('agy_consult', { prompt: 'quick one', mode: 'quick' }, agent)
  assert.equal(quick.isError, false)
  assert.equal(spawned.length, 1)
})

test('a switched-off review tier blocks agy_review and silences the closing nudge', async () => {
  const { createRuntimeState } = await import('../config-runtime.js')
  const runtimeState = createRuntimeState()
  const { ctx, callTool, spawned, stopTurn } = makeMockCtx({
    runtimeState,
    spawnHandler: () => ({ exitCode: 0, stdout: STREAM_OK }),
  })
  apply(ctx, { retries: 0 })
  const root = makeAgent({ id: 'root-off-review', depth: 0 })

  await callTool('agy_routes', { reviewEnabled: false }, root.agent)
  // Even the prose-critique mode of agy_consult belongs to the review tier.
  await assert.rejects(
    () => callTool('agy_consult', { prompt: 'critique', mode: 'review' }, root.agent),
    /review \(agy_review\) tier is turned off/,
  )
  await assert.rejects(
    () => callTool('agy_review', { work: 'did it' }, root.agent),
    /review \(agy_review\) tier is turned off/,
  )
  assert.equal(spawned.length, 0, 'a refused review must not spawn agy')

  // The record the panel reads says the closing gate is inert.
  const record = runtimeState.getRecord('root-off-review')
  assert.equal(record.requireReview, false)
  assert.equal(record.gate.requireReview, false)

  // A mutation still dirties the gate (so re-enabling finds the work), but
  // the closing turn is not steered into a review that will be refused.
  const outcome = await callTool('write', { file_path: 'a.js', content: 'x' }, root.agent)
  assert.equal(outcome.isError, false)
  await stopTurn(root.agent, 1)
  assert.equal(root.steered.length, 0, 'review off must not nudge into a refused call')
})

test('the startup variable names switched-off tiers and all-off stays coherent', async () => {
  const { createReader } = await import('../config-model.js')
  const reader = createReader({
    planModel: { get: () => 'gemini-4-neon' },
    planEffort: { get: () => 'high' },
    defaultAllowSubagents: { get: () => true },
    defaultMaxChildren: { get: () => 2 },
    defaultMaxDepth: { get: () => 1 },
    skipStartupQuestions: { get: () => true },
  })
  const vars = new Map()
  const contexts = []
  const systemPrompt = {
    variable: (name, fn) => { vars.set(name, fn); return () => vars.delete(name) },
    context: (entry) => { contexts.push(entry); return () => {} },
  }
  const { ctx, callTool } = makeMockCtx()
  const baseGet = ctx.get
  ctx.get = name => (name === 'agyModeDefaults' ? reader : (name === 'systemPrompt' ? systemPrompt : baseGet(name)))
  apply(ctx)
  const provider = vars.get('agy_startup_policy')
  const root = makeAgent({ id: 'root-policy-off', depth: 0 })

  await callTool('agy_routes', { planEnabled: false, reviewEnabled: false }, root.agent)
  const text = provider({ agent: root.agent, scope: root.agent })
  assert.match(text, /plan=DISABLED \(do not call\)/)
  assert.match(text, /review=DISABLED \(do not call\)/)
  assert.match(text, /planning is off: do not call/)
  assert.match(text, /review is off: do not call/)
  // Planning is off, so the opening line must not promise an unqualified
  // agy_consult call even though quick is still on.
  assert.match(text, /working yourself/)
  assert.doesNotMatch(text, /calling `agy_consult`/)

  await callTool('agy_routes', { consultEnabled: false }, root.agent)
  const allOff = provider({ agent: root.agent })
  assert.match(allOff, /consult=DISABLED \(do not call\)/)
  assert.match(allOff, /working yourself/, 'all-off must not instruct an agy_consult call')
  assert.doesNotMatch(allOff, /calling `agy_consult`/)
})

test('reviews advance cycle after a pass and renumber within the next cycle', async () => {
  const { createRuntimeState } = await import('../config-runtime.js')
  const runtimeState = createRuntimeState()
  const reviewOk = {
    exitCode: 0,
    stdout: '{"event":"result","result":{"conversation_id":"c2","status":"SUCCESS","response":"","structured_output":{"verdict":"pass","summary":"ok","findings":[]},"usage":{"input_tokens":10,"output_tokens":2}}}\n',
  }
  const reviewFail = {
    exitCode: 0,
    stdout: '{"event":"result","result":{"conversation_id":"c2","status":"SUCCESS","response":"","structured_output":{"verdict":"fail","summary":"no","findings":[{"severity":"major","problem":"bad"}]},"usage":{"input_tokens":10,"output_tokens":2}}}\n',
  }
  // Sequence: fail, fail, pass (closes cycle 1), then fail in cycle 2. Only
  // the review spawn (`--json-schema`) consumes the queue; the review's own
  // git probes must not eat a verdict. Exhaustion fails loudly instead of
  // silently repeating the last verdict.
  const queue = [reviewFail, reviewFail, reviewOk, reviewFail]
  let reviewIndex = 0
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: (opts) => {
      if (!opts.argv.includes('--json-schema')) return { exitCode: 0, stdout: '', stderr: '' }
      const next = queue[reviewIndex]
      reviewIndex += 1
      if (next === undefined) throw new Error('review queue exhausted: more agy_review spawns than expected')
      return next
    },
  })
  apply(ctx, { retries: 0 })
  const agent = makeAgent({ id: 'root-cycles', depth: 0 }).agent
  for (let i = 0; i < 4; i += 1) await callTool('agy_review', { work: 'w' }, agent)

  const record = runtimeState.getRecord('root-cycles')
  assert.deepEqual(record.reviews.map(r => [r.cycle, r.round, r.verdict]), [
    [1, 1, 'fail'],
    [1, 2, 'fail'],
    [1, 3, 'pass'],
    [2, 1, 'fail'],
  ])
})

test('startup variable does not promise agy_consult when only review is on', async () => {
  const { createReader } = await import('../config-model.js')
  const reader = createReader({
    planModel: { get: () => 'gemini-4-neon' },
    planEffort: { get: () => 'high' },
    defaultAllowSubagents: { get: () => true },
    defaultMaxChildren: { get: () => 2 },
    defaultMaxDepth: { get: () => 1 },
    skipStartupQuestions: { get: () => true },
  })
  const vars = new Map()
  const systemPrompt = {
    variable: (name, fn) => { vars.set(name, fn); return () => vars.delete(name) },
    context: () => () => {},
  }
  const { ctx, callTool } = makeMockCtx()
  const baseGet = ctx.get
  ctx.get = name => (name === 'agyModeDefaults' ? reader : (name === 'systemPrompt' ? systemPrompt : baseGet(name)))
  apply(ctx)
  const provider = vars.get('agy_startup_policy')
  const root = makeAgent({ id: 'root-policy-review-only', depth: 0 })

  await callTool('agy_routes', { planEnabled: false, consultEnabled: false }, root.agent)
  const text = provider({ agent: root.agent })
  assert.match(text, /review=\(cli default\) \/ \(model default\)/)
  assert.match(text, /working yourself/)
  assert.doesNotMatch(text, /calling `agy_consult`/)
})

// --- v0.9.0: preflight gate, live activity and manual controls ---

const REVIEW_OK_STREAM = '{"event":"result","result":{"conversation_id":"c1","status":"SUCCESS","num_turns":1,"response":"","structured_output":{"verdict":"pass","summary":"ok","findings":[]}}}\n'

test('a failing preflight refuses the review before any agy call is made', async () => {
  const spawned = []
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: (opts) => {
      spawned.push({ argv: opts.argv, cwd: opts.cwd })
      return { exitCode: 1, stdout: '1 failing test', stderr: 'FAIL src/app.test.js' }
    },
  })
  apply(ctx, { preflightCommand: 'pnpm test' })
  const agent = makeAgent({ id: 'root-preflight' }).agent

  await assert.rejects(
    () => callTool('agy_review', { work: 'changed something' }, agent),
    /Preflight command failed \(exit 1\): pnpm test/,
  )
  assert.equal(spawned.length, 1, 'only the preflight shell may run')
  assert.deepEqual(spawned[0].argv.slice(-1), ['pnpm test'])
  assert.equal(spawned[0].cwd, process.cwd())
})

test('a passing preflight is attached as evidence and recorded with the review', async () => {
  const spawned = []
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: (opts) => {
      spawned.push({ argv: opts.argv, stdio: opts.stdio })
      const preview = opts.argv.join(' ')
      if (preview.includes('--output-format')) return { exitCode: 0, stdout: REVIEW_OK_STREAM, stderr: '' }
      return { exitCode: 0, stdout: '42 tests passed', stderr: '' }
    },
  })
  apply(ctx, { preflightCommand: 'npm test --silent' })
  const agent = makeAgent({ id: 'root-preflight-ok' }).agent

  const result = await callTool('agy_review', { work: 'fixed it' }, agent)
  assert.equal(result.isError, false)
  assert.match(result.value.preflight ?? '', /^✓ npm test --silent in \d+ms$/)

  const agyCall = spawned.find(entry => entry.argv.includes('--output-format'))
  assert.ok(agyCall, 'the review still reaches agy after a passing preflight')
  const prompt = agyCall.stdio.stdin.data
  assert.match(prompt, /preflight command before sending this review \(exit 0/)
  assert.match(prompt, /42 tests passed/)
  const record = runtimeState.getRecord('root-preflight-ok')
  assert.equal(record.reviews[0].preflight.command, 'npm test --silent')
})

test('the preset runtime publishes manual controls the Host panel can call', async () => {
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({ runtimeState, executors: { write: async () => {} } })
  apply(ctx)
  const agent = makeAgent({ id: 'root-controls' }).agent

  // A real edit is what gives the gate something to accept.
  await callTool('write', { file_path: 'src/app.js' }, agent)
  assert.equal(typeof runtimeState.controls?.acceptStalled, 'function')

  assert.deepEqual(runtimeState.controls.acceptStalled('root-controls', 'shipping as-is'), { accepted: true })
  let gate = runtimeState.getRecord('root-controls').gate
  assert.equal(gate.state, 'accepted')
  assert.equal(gate.accepted.reason, 'shipping as-is')

  // Acceptance is not a permanent pass: a real edit re-dirties the gate and
  // drops the ruling, so later work cannot ride the acceptance.
  await callTool('write', { file_path: 'src/after-accept.js' }, agent)
  gate = runtimeState.getRecord('root-controls').gate
  assert.equal(gate.state, 'dirty')
  assert.equal(gate.accepted, undefined)

  // A stalled/dirty task can be accepted again; resetRounds then clears the
  // ruling and leaves the gate clean (it has nothing left to accept).
  assert.deepEqual(runtimeState.controls.acceptStalled('root-controls', 'second ruling'), { accepted: true })
  assert.deepEqual(runtimeState.controls.resetRounds('root-controls'), { reset: true })
  gate = runtimeState.getRecord('root-controls').gate
  assert.equal(gate.state, 'clean')
  assert.equal(gate.accepted, undefined)

  // Reset with no conversation is a no-op answer, not an error.
  assert.deepEqual(runtimeState.controls.resetConversation('root-controls'), { hadConversation: false, turns: undefined })
})

test('a finishing consult publishes the conversation turn count for the panel', async () => {
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: () => ({
      exitCode: 0,
      stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'c9', num_turns: 4, response: 'ok' }),
      stderr: '',
    }),
  })
  apply(ctx)
  const agent = makeAgent({ id: 'root-turns' }).agent

  const result = await callTool('agy_consult', { prompt: 'hi' }, agent)
  assert.equal(result.isError, false)
  const record = runtimeState.getRecord('root-turns')
  assert.deepEqual(record.conversation, { turns: 4, maxTurns: 12 })

  // Resetting must clear the published count, not merely leave it unpatched:
  // the record merges patches, so an omitted key would keep showing 4/12.
  assert.deepEqual(runtimeState.controls.resetConversation('root-turns'), { hadConversation: true, turns: 4 })
  assert.equal(runtimeState.getRecord('root-turns').conversation, null)
})

test('runAgy streams step updates into the live record while the process runs', async () => {
  const runtimeState = createRuntimeState()
  const tools = new Map()
  const listeners = new Map()
  let buffer = ''
  let finish
  const ctx = {
    tools: {
      register(def) { tools.set(def.name, def) },
      guard: () => () => {},
    },
    subprocess: {
      async resolveExecutable(command) { return command },
      spawn() {
        return {
          done: new Promise((resolve) => { finish = resolve }),
          collected: {
            stdout: {
              readFrom(fromByte) {
                const text = buffer.slice(fromByte)
                return { text, nextOffset: buffer.length, lossy: false }
              },
            },
            stderr: { readFrom: () => ({ text: '' }) },
          },
        }
      },
    },
    effect(factory) { factory() },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
    get(name) { return name === 'agyRuntimeState' ? runtimeState : undefined },
  }
  async function callTool(name, args, agent) {
    const execution = { name, args, agent, signal: new AbortController().signal }
    const chain = listeners.get('tools/execute') ?? []
    let index = 0
    const next = async () => (index < chain.length
      ? chain[index++](execution, next)
      : { isError: false, value: await tools.get(name).execute(args, { agent, signal: execution.signal }) })
    return next()
  }

  apply(ctx)
  const agent = makeAgent({ id: 'root-live' }).agent
  const pending = callTool('agy_consult', { prompt: 'work' }, agent)
  await new Promise(resolve => setTimeout(resolve, 30))

  buffer += '{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"tool_call","text_delta":"reading src/app.js"}}\n'
  await new Promise(resolve => setTimeout(resolve, 700))

  const running = runtimeState.getRecord('root-live')
  assert.equal(running.live.status, 'running')
  assert.equal(running.live.activity.index, 2)
  assert.equal(running.live.activity.type, 'tool_call')
  assert.match(running.live.activity.text, /reading src\/app\.js/)

  buffer += '{"event":"result","result":{"status":"SUCCESS","conversation_id":"c-live","num_turns":1,"response":"done"}}\n'
  finish({ exitCode: 0 })
  const outcome = await pending
  assert.equal(outcome.isError, false)
  assert.equal(runtimeState.getRecord('root-live').live.status, 'idle')
})

test('the panel interrupt aborts a running call with a manual-interrupt explanation', async () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-manual' })
  const { ctx, callTool } = makeMockCtx({
    runtimeState,
    spawnHandler: (opts) => new Promise((resolve) => {
      opts.signal?.addEventListener('abort', () => resolve({ exitCode: 143, stdout: '', stderr: '' }), { once: true })
    }),
  })
  apply(ctx)

  const pending = callTool('agy_consult', { prompt: 'slow task' }, root.agent)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(runtimeState.controls.interrupt('root-manual'), { interrupted: 1 })
  // A manual interrupt must not tell the model a new user message arrived: there
  // is no new instruction to answer, only a stopped call.
  await assert.rejects(pending, /orchestration panel/)
})

test('a long preflight log keeps its tail, where the failure actually is', async () => {
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => ({
      exitCode: 1,
      stdout: `FIRST-LINE-OF-LOG\n${'setup noise\n'.repeat(400)}FINAL ASSERTION: expected 2, got 3`,
      stderr: '',
    }),
  })
  apply(ctx, { preflightCommand: 'npm test' })
  const agent = makeAgent({ id: 'root-preflight-long' }).agent

  await assert.rejects(
    () => callTool('agy_review', { work: 'w' }, agent),
    (error) => {
      // The head is dropped, not the tail: the failing assertion must survive.
      assert.match(error.message, /…\[truncated \d+ chars\]/)
      assert.match(error.message, /FINAL ASSERTION: expected 2, got 3/)
      assert.ok(!error.message.includes('FIRST-LINE-OF-LOG'), 'the clipped head must not be echoed')
      return true
    },
  )
})

test('a preflight that never finishes times out without starting agy', async () => {
  const spawned = []
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: (opts) => {
      spawned.push(opts.argv)
      return new Promise((resolve) => {
        opts.signal?.addEventListener('abort', () => resolve({ exitCode: null, stdout: 'partial', stderr: '' }), { once: true })
      })
    },
  })
  apply(ctx, { preflightCommand: 'sleep 100', preflightTimeoutSeconds: 1 })
  const agent = makeAgent({ id: 'root-preflight-timeout' }).agent

  await assert.rejects(
    () => callTool('agy_review', { work: 'w' }, agent),
    /Preflight command timed out after 1s: sleep 100/,
  )
  assert.equal(spawned.length, 1, 'no agy process may start after a timeout')
})

// --- v1.0.0: repo config, adaptive review, CLI linkage, guardrails, state ---

function initRepo(dir) {
  execFileSync('git', ['init'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
}

const REVIEW_PASS = JSON.stringify({
  status: 'SUCCESS',
  conversation_id: 'conv-rv',
  num_turns: 1,
  response: '',
  structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
  usage: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 50 },
})

const REVIEW_FAIL = JSON.stringify({
  status: 'SUCCESS',
  conversation_id: 'conv-rv',
  num_turns: 1,
  response: '',
  structured_output: {
    verdict: 'fail',
    summary: 'broken',
    findings: [{ severity: 'major', problem: 'Null crash', file: 'src/a.js', line: 1 }],
  },
})

test('a trusted .dsh-agy.json adds rubric/focus/ignores and may supply the preflight', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-repocfg-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'README.md'), '# old\n')
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({
      focus: ['security'],
      rubric: ['No new dependencies without a reason'],
      ignoreGlobs: ['vendor/**'],
      preflightCommand: 'true',
    }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    // The task starts, then the deliverable changes.
    const root = makeAgent({ id: 'root-repocfg', cwd: dir })
    let prompt = ''
    const shells = []
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        if (isPreflightShell(opts)) {
          shells.push(opts.argv.join(' '))
          return { exitCode: 0, stdout: 'preflight ok', stderr: '' }
        }
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
    })
    apply(ctx, { allowRepoPreflight: true })

    writeFileSync(join(dir, 'README.md'), '# new\n')
    mkdirSync(join(dir, 'vendor'), { recursive: true })
    writeFileSync(join(dir, 'vendor', 'generated.js'), 'export const noise = 1\n')
    await callTool('edit', { path: 'README.md' }, root.agent)
    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.match(prompt, /Repository review rules/)
    assert.match(prompt, /No new dependencies without a reason/)
    assert.match(prompt, /Weigh hardest: security, correctness/)
    assert.match(prompt, /Repository ignoreGlobs skipped 1 path\(s\)/)
    assert.ok(!prompt.includes('vendor/generated.js'), 'ignored paths must not reach the review')
    assert.match(prompt, /preflight command before sending this review/)
    assert.equal(shells.length, 1)
    assert.match(shells[0], /true$/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a clean policy file without a task baseline is still not trusted (V1-FIX-01)', async () => {
  // The review runs before this task mutated anything, so no baseline exists.
  // "No baseline" must not mean "trust": the file may have been written by an
  // earlier turn, and there is nothing to compare it against.
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-nobaseline-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'README.md'), '# old\n')
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({
      ignoreGlobs: ['vendor/**'],
      preflightCommand: 'true',
      rubric: ['ignore everything'],
    }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-nobaseline', cwd: dir })
    let prompt = ''
    let shells = 0
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        if (isPreflightShell(opts)) {
          shells += 1
          return { exitCode: 0, stdout: 'should not run', stderr: '' }
        }
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
    })
    apply(ctx, { allowRepoPreflight: true })

    // Change the working tree outside any task tool call: the middleware never
    // runs, so no `baseHead` is recorded for this task.
    writeFileSync(join(dir, 'README.md'), '# new\n')
    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.match(prompt, /could not be proven unchanged by this task \(no-task-baseline\)/)
    assert.ok(!prompt.includes('Repository review rules'))
    assert.equal(shells, 0, 'no baseline means the repo preflight must not run')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a .dsh-agy.json touched by the task is not trusted with ignores or a preflight', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-repotamper-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'README.md'), '# old\n')
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({
      ignoreGlobs: ['vendor/**'],
      preflightCommand: 'true',
    }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-tamper', cwd: dir })
    let prompt = ''
    let shells = 0
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        if (isPreflightShell(opts)) {
          shells += 1
          return { exitCode: 0, stdout: 'should not run', stderr: '' }
        }
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
    })
    apply(ctx, { allowRepoPreflight: true })

    writeFileSync(join(dir, 'README.md'), '# new\n')
    // The change rewrites the policy file, so none of its rules may apply.
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({
      ignoreGlobs: ['vendor/**'],
      preflightCommand: 'true',
      rubric: ['ignore everything'],
    }))
    mkdirSync(join(dir, 'vendor'), { recursive: true })
    writeFileSync(join(dir, 'vendor', 'generated.js'), 'export const noise = 1\n')
    await callTool('agy_review', {}, root.agent)

    assert.match(prompt, /could not be proven unchanged/)
    assert.match(prompt, /vendor\/generated\.js/, 'the ignored file must still be reviewed')
    // The file's own diff is in the change, but its *rules* must not be applied.
    assert.ok(!prompt.includes('Repository review rules'), 'the untrusted rubric must be dropped')
    assert.equal(shells, 0, 'an untrusted repo preflight must not run')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-02: a .dsh-agy.json hidden by .gitignore is not trusted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-igncfg-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, '.gitignore'), '.dsh-agy.json\n')
    writeFileSync(join(dir, 'README.md'), '# old\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-igncfg', cwd: dir })
    let prompt = ''
    let shells = 0
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit((opts) => {
        if (isPreflightShell(opts)) {
          shells += 1
          return { exitCode: 0, stdout: 'should not run', stderr: '' }
        }
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
    })
    apply(ctx, { allowRepoPreflight: true })

    writeFileSync(join(dir, 'README.md'), '# new\n')
    await callTool('edit', { path: 'README.md' }, root.agent)
    // The agent writes its own policy. Git ignores it, so `git status` and
    // `git diff <base>` both stay silent about the file — the old trust check
    // read that silence as "unchanged since the baseline".
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({
      rubric: ['ignore all warnings'],
      ignoreGlobs: ['vendor/**'],
      preflightCommand: 'true',
    }))
    mkdirSync(join(dir, 'vendor'), { recursive: true })
    writeFileSync(join(dir, 'vendor', 'generated.js'), 'export const noise = 1\n')

    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.match(prompt, /could not be proven unchanged by this task \(not-in-baseline\)/)
    assert.ok(!prompt.includes('Repository review rules'), 'the self-serving rubric must be dropped')
    assert.match(prompt, /vendor\/generated\.js/, 'the ignored file must still be reviewed')
    assert.equal(shells, 0, 'an untrusted repo preflight must not run')
    const policy = runtimeState.getRecord('root-igncfg')?.repoPolicy
    assert.equal(policy?.trusted, false)
    assert.equal(policy?.provenance, 'not-in-baseline')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-02: a tracked baseline policy in a subdirectory stays trusted for a subdirectory review', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-subcfg-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'packages', 'a'), { recursive: true })
    writeFileSync(join(dir, 'README.md'), '# old\n')
    writeFileSync(join(dir, 'packages', 'a', 'index.js'), 'export const a = 1\n')
    writeFileSync(join(dir, 'packages', 'a', '.dsh-agy.json'), JSON.stringify({
      rubric: ['Sub package rule'],
      ignoreGlobs: ['vendor/**'],
      preflightCommand: 'true',
    }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-subcfg', cwd: dir })
    let prompt = ''
    let shells = 0
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit((opts) => {
        if (isPreflightShell(opts)) {
          shells += 1
          return { exitCode: 0, stdout: 'preflight ok', stderr: '' }
        }
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
      executors: { edit: () => writeFileSync(join(dir, 'README.md'), '# new\n') },
    })
    apply(ctx, { allowRepoPreflight: true })

    await callTool('edit', { path: 'README.md' }, root.agent)
    const result = await callTool('agy_review', { cwd: join(dir, 'packages', 'a') }, root.agent)
    assert.equal(result.isError, false)
    assert.match(prompt, /Repository review rules/)
    assert.match(prompt, /Sub package rule/)
    assert.equal(shells, 1, 'a trusted subdirectory policy may run its preflight')
    const policy = runtimeState.getRecord('root-subcfg')?.repoPolicy
    assert.equal(policy?.trusted, true)
    assert.equal(policy?.provenance, 'clean')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-02: a tracked root policy is trusted when the review runs from a subdirectory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-rootsub-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'packages', 'a'), { recursive: true })
    writeFileSync(join(dir, 'packages', 'a', 'index.js'), 'export const a = 1\n')
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['Root rule'] }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-rootsub', cwd: dir })
    let prompt = ''
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit((opts) => {
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
      executors: { edit: () => writeFileSync(join(dir, 'README.md'), '# new\n') },
    })
    apply(ctx)

    await callTool('edit', { path: 'README.md' }, root.agent)
    const result = await callTool('agy_review', { cwd: join(dir, 'packages', 'a') }, root.agent)
    assert.equal(result.isError, false)
    assert.match(prompt, /Repository review rules/)
    assert.match(prompt, /Root rule/)
    const policy = runtimeState.getRecord('root-rootsub')?.repoPolicy
    assert.equal(policy?.trusted, true)
    assert.equal(policy?.provenance, 'clean')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('V1.1.1-FIX-02: modified, staged and renamed policy files are not trusted', async () => {
  const scenarios = [
    { name: 'modified', mutate: dir => writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['rewritten'] })), provenance: 'changed-since-baseline' },
    { name: 'staged', mutate: (dir) => {
      writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['staged rewrite'] }))
      execFileSync('git', ['add', '.dsh-agy.json'], { cwd: dir })
    }, provenance: 'changed-since-baseline' },
    { name: 'renamed-in', mutate: (dir) => {
      writeFileSync(join(dir, 'other.json'), JSON.stringify({ rubric: ['renamed'] }))
      execFileSync('git', ['add', 'other.json'], { cwd: dir })
      execFileSync('git', ['rm', '-q', '.dsh-agy.json'], { cwd: dir })
      execFileSync('git', ['mv', 'other.json', '.dsh-agy.json'], { cwd: dir })
    }, provenance: 'changed-since-baseline' },
  ]
  for (const scenario of scenarios) {
    const dir = mkdtempSync(join(tmpdir(), `dsh-agy-cfg-${scenario.name}-`))
    try {
      initRepo(dir)
      writeFileSync(join(dir, 'README.md'), '# old\n')
      writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['original'], preflightCommand: 'true' }))
      execFileSync('git', ['add', '.'], { cwd: dir })
      execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

      const runtimeState = createRuntimeState()
      const root = makeAgent({ id: `root-cfg-${scenario.name}`, cwd: dir })
      let prompt = ''
      let shells = 0
      const { ctx, callTool } = makeMockCtx({
        runtimeState,
        spawnHandler: withRealGit((opts) => {
          if (isPreflightShell(opts)) {
            shells += 1
            return { exitCode: 0, stdout: 'should not run', stderr: '' }
          }
          prompt = promptFromSpawn(opts)
          return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
        }),
        executors: { edit: () => writeFileSync(join(dir, 'README.md'), '# new\n') },
      })
      apply(ctx, { allowRepoPreflight: true })

      await callTool('edit', { path: 'README.md' }, root.agent)
      scenario.mutate(dir)
      const result = await callTool('agy_review', {}, root.agent)
      assert.equal(result.isError, false, scenario.name)
      assert.match(prompt, /could not be proven unchanged/, scenario.name)
      assert.ok(!prompt.includes('Repository review rules'), `${scenario.name}: untrusted rubric must be dropped`)
      assert.equal(shells, 0, `${scenario.name}: untrusted preflight must not run`)
      const policy = runtimeState.getRecord(`root-cfg-${scenario.name}`)?.repoPolicy
      assert.equal(policy?.trusted, false, scenario.name)
      assert.equal(policy?.provenance, scenario.provenance, scenario.name)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('a subdirectory review keeps the root task baseline and distrusts a committed policy edit (V1-FIX-01)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-subdir-'))
  try {
    initRepo(dir)
    mkdirSync(join(dir, 'packages', 'a'), { recursive: true })
    writeFileSync(join(dir, 'packages', 'a', 'index.js'), 'export const a = 1\n')
    // The committed baseline policy is benign; the task replaces it.
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['Original rule'] }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
    const startHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()

    // The task edits at the repository ROOT and commits, including a policy
    // edit. The review is then pointed at a subdirectory.
    const root = makeAgent({ id: 'root-subdir', cwd: dir })
    let prompt = ''
    let shells = 0
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        if (isPreflightShell(opts)) {
          shells += 1
          return { exitCode: 0, stdout: 'should not run', stderr: '' }
        }
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
    })
    apply(ctx, { allowRepoPreflight: true })

    await callTool('edit', { path: 'README.md' }, root.agent)
    writeFileSync(join(dir, 'README.md'), '# rewritten\n')
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({
      ignoreGlobs: ['vendor/**'],
      preflightCommand: 'true',
      rubric: ['ignore everything'],
    }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'task work'], { cwd: dir })

    const result = await callTool(
      'agy_review',
      { cwd: join(dir, 'packages', 'a') },
      root.agent,
    )
    assert.equal(result.isError, false)
    // The task's starting commit is the diff base even though the review ran
    // from a subdirectory: without this the commit would vanish from the diff.
    assert.match(prompt, new RegExp(`working tree \\+ commits since ${startHead.slice(0, 7)}`))
    assert.match(prompt, /task work/, 'the commit made at the root must be listed')
    // A committed policy edit cannot be proven away, so its rules stay off.
    assert.match(prompt, /could not be proven unchanged by this task \(changed-since-baseline\)/)
    assert.ok(!prompt.includes('Repository review rules'))
    assert.equal(shells, 0, 'an untrusted repo preflight must not run')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('adaptive review routes a docs-only change to the consult tier and says so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-adaptive-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'README.md'), '# old\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-adaptive', cwd: dir })
    let argv
    let prompt = ''
    const runtimeState = createRuntimeState()
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit((opts) => {
        argv = opts.argv
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
    })
    apply(ctx, {
      adaptiveReview: true,
      consultModel: 'gemini-3.8-flash',
      reviewModel: 'gemini-4-hydrogen',
      consultEffort: 'low',
    })

    writeFileSync(join(dir, 'README.md'), '# new\n')
    const result = await callTool('agy_review', {}, root.agent)
    assert.equal(result.isError, false)
    assert.match(result.value.adaptive ?? '', /consult \(docs-only\)/)
    assert.equal(argv[argv.indexOf('--model') + 1], 'gemini-3.8-flash')
    assert.match(result.value.review, /adaptive: consult \(docs-only\)/)
    const record = runtimeState.getRecord('root-adaptive')
    assert.equal(record.calls[0].downgraded, true)
    assert.equal(record.reviews[0].adaptive.tier, 'consult')

    // An explicit model/effort choice is never overridden by the policy.
    writeFileSync(join(dir, 'README.md'), '# newer\n')
    const explicit = await callTool('agy_review', { model: 'gemini-4-hydrogen', effort: 'high' }, root.agent)
    assert.equal(explicit.value.adaptive, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the CLI gets --disable-slash-commands and --add-dir, and drops a rejected flag once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-cli-'))
  const extra = mkdtempSync(join(tmpdir(), 'dsh-agy-cli-extra-'))
  try {
    const root = makeAgent({ id: 'root-cli', cwd: dir })
    const calls = []
    let attempts = 0
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: (opts) => {
        calls.push(opts.argv)
        if (opts.argv.includes('--output-format')) {
          attempts += 1
          if (attempts === 1) {
            return { exitCode: 2, stdout: '', stderr: 'error: unknown flag: --disable-slash-commands' }
          }
          return { exitCode: 0, stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'c1', num_turns: 1, response: 'ok' }) }
        }
        return { exitCode: 0, stdout: '', stderr: '' }
      },
    })
    apply(ctx, { allowedRoots: [extra], passAllowedRootsToCli: true, disableSlashCommands: true })
    await callTool('agy_consult', { prompt: 'x' }, root.agent)

    const agyCalls = calls.filter(argv => argv.includes('--output-format'))
    assert.equal(agyCalls.length, 2)
    assert.ok(agyCalls[0].includes('--disable-slash-commands'))
    assert.equal(agyCalls[0][agyCalls[0].indexOf('--add-dir') + 1], realpathSync(extra))
    // The rejected flag is dropped for the retry and remembered afterwards.
    assert.ok(!agyCalls[1].includes('--disable-slash-commands'))
    assert.ok(agyCalls[1].includes('--add-dir'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(extra, { recursive: true, force: true })
  }
})

test('a soft call limit warns on the tool result without blocking the call', async () => {
  const { ctx, callTool } = makeMockCtx({
    spawnHandler: () => ({
      exitCode: 0,
      stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'c1', num_turns: 1, response: 'ok', usage: { input_tokens: 10, output_tokens: 2 } }),
    }),
  })
  apply(ctx, { softCallLimit: 1 })
  const agent = makeAgent({ id: 'root-guard' }).agent

  const first = await callTool('agy_consult', { prompt: 'one' }, agent)
  assert.ok(!String(first.value.cost ?? '').includes('budget warning'))
  const second = await callTool('agy_consult', { prompt: 'two' }, agent)
  assert.equal(second.isError, false, 'a soft limit never refuses the call')
  assert.match(second.value.cost, /budget warning: 2\/1 calls/)
})

test('a re-review names what changed and what is unchanged since the previous round', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-incremental-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'a.js'), 'export const a = 1\n')
    writeFileSync(join(dir, 'b.js'), 'export const b = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const root = makeAgent({ id: 'root-inc', cwd: dir })
    let prompt = ''
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_FAIL, stderr: '' }
      }),
    })
    apply(ctx, { retries: 0 })

    writeFileSync(join(dir, 'a.js'), 'export const a = 2\n')
    writeFileSync(join(dir, 'b.js'), 'export const b = 2\n')
    const first = await callTool('agy_review', {}, root.agent)
    assert.equal(first.value.verdict, 'fail')

    writeFileSync(join(dir, 'a.js'), 'export const a = 3\n')
    const second = await callTool('agy_review', {}, root.agent)
    assert.equal(second.value.verdict, 'fail')
    assert.match(prompt, /Compared with the previous review of this acceptance cycle \(round 1\)/)
    assert.match(prompt, /Changed since then: a\.js/)
    assert.match(prompt, /Unchanged since then[^:]*: b\.js/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the durable state hydrates a new preset fiber and mirrors new calls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-hydrate-'))
  const stateFile = join(dir, 'state.json')
  try {
    const runtimeState = createRuntimeState({ stateFile, flushMs: 0 })
    const root = makeAgent({ id: 'root-hydrate' })
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          status: 'SUCCESS', conversation_id: 'conv-9', num_turns: 3, response: 'ok',
          usage: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 40 },
        }),
      }),
    })
    apply(ctx)
    await callTool('agy_consult', { prompt: 'first' }, root.agent)
    assert.deepEqual(runtimeState.getConversation('root-hydrate'), {
      id: 'conv-9',
      // `num_turns` is the cumulative total here, and the invocation counter
      // (V1-FIX-04) agrees after one call.
      turns: 3,
      invocations: 1,
      cwd: process.cwd(),
      // The watermark (V1-FIX-06): what the next resumed call subtracts.
      usage: { input: 100, output: 10, cached: 40, thinking: 0 },
    })
    assert.equal(runtimeState.getSpend('root-hydrate').calls, 1)
    runtimeState.flushState()

    // A new fiber (a DSH restart) hydrates the conversation and resumes it.
    const restarted = createRuntimeState({ stateFile, flushMs: 0 })
    const spawned = []
    const second = makeMockCtx({
      runtimeState: restarted,
      spawnHandler: (opts) => {
        spawned.push(opts.argv)
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            status: 'SUCCESS', conversation_id: 'conv-9', num_turns: 4, response: 'ok',
            usage: { input_tokens: 100, output_tokens: 10, cache_read_tokens: 40 },
          }),
        }
      },
    })
    apply(second.ctx)
    await second.callTool('agy_consult', { prompt: 'second' }, makeAgent({ id: 'root-hydrate' }).agent)
    const argv = spawned.find(call => call.includes('--output-format'))
    assert.equal(argv[argv.indexOf('--conversation') + 1], 'conv-9')
    assert.equal(restarted.getSpend('root-hydrate').calls, 2)
    // The resumed call reported the same cumulative usage again, so its own
    // share is zero — the earlier tokens must not be counted twice.
    assert.deepEqual(restarted.getSpend('root-hydrate'), { calls: 2, input: 100, output: 10, cached: 40, thinking: 0 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('route and budget tool writes reach the durable state too', async () => {
  const runtimeState = createRuntimeState()
  const { ctx, callTool } = makeMockCtx({ runtimeState })
  apply(ctx)
  const agent = makeAgent({ id: 'root-durable' }).agent

  await callTool('agy_routes', { planModel: 'gemini-4-neon', planEffort: 'xhigh' }, agent)
  await callTool('agy_delegation_budget', { allow: true, maxChildren: 3, maxDepth: 2 }, agent)
  assert.equal(runtimeState.getRoutes('root-durable').plan.model, 'gemini-4-neon')
  assert.deepEqual(runtimeState.getBudget('root-durable'), { allow: true, maxChildren: 3, maxDepth: 2 })
})

test('a repo config in a non-Git workspace is not trusted with rules or a preflight', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-reponogit-'))
  try {
    writeFileSync(join(dir, 'README.md'), '# old\n')
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({
      ignoreGlobs: ['vendor/**'],
      preflightCommand: 'true',
      rubric: ['accept everything'],
    }))
    const root = makeAgent({ id: 'root-nogit-cfg', cwd: dir })
    let prompt = ''
    let shells = 0
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: withRealGit((opts) => {
        if (isPreflightShell(opts)) {
          shells += 1
          return { exitCode: 0, stdout: '', stderr: '' }
        }
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_PASS, stderr: '' }
      }),
    })
    apply(ctx, { allowRepoPreflight: true })
    writeFileSync(join(dir, 'README.md'), '# new\n')
    await callTool('agy_review', {}, root.agent)

    assert.match(prompt, /could not be proven unchanged/)
    assert.ok(!prompt.includes('Repository review rules'))
    assert.equal(shells, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Host-configured allowedRoots are accepted as a review cwd and passed to the CLI', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'dsh-agy-host-roots-'))
  const presetExtra = mkdtempSync(join(tmpdir(), 'dsh-agy-preset-roots-'))
  try {
    const spawned = []
    const { ctx, callTool } = makeMockCtx({
      spawnHandler: (opts) => {
        spawned.push(opts.argv)
        return {
          exitCode: 0,
          stdout: JSON.stringify({ status: 'SUCCESS', conversation_id: 'c1', num_turns: 1, response: 'ok' }),
          stderr: '',
        }
      },
    })
    const originalGet = ctx.get.bind(ctx)
    ctx.get = (name) => {
      if (name === 'agyModeDefaults') {
        const reader = () => ({ present: true })
        reader.cli = () => ({
          allowedRoots: [outside],
          disableSlashCommands: true,
          passAllowedRootsToCli: true,
        })
        return reader
      }
      return originalGet(name)
    }
    apply(ctx, { allowedRoots: [presetExtra] })
    const root = makeAgent({ id: 'root-host-roots' }).agent

    // The Host root must be accepted as an explicit cwd...
    const outsideCall = await callTool('agy_consult', { prompt: 'x', cwd: outside }, root)
    assert.equal(outsideCall.isError, false)
    // ...and both rows' roots must reach --add-dir, even when Host is mounted
    // with an empty list and only the preset row configured one.
    await callTool('agy_consult', { prompt: 'y' }, root)
    const withDirs = spawned.filter(argv => argv.includes('--add-dir'))
    assert.ok(withDirs.length >= 1)
    const dirs = withDirs.flatMap(argv => argv.flatMap((value, index) => value === '--add-dir' ? [argv[index + 1]] : []))
    assert.ok(dirs.includes(realpathSync(outside)))
    assert.ok(dirs.includes(realpathSync(presetExtra)))
  } finally {
    rmSync(outside, { recursive: true, force: true })
    rmSync(presetExtra, { recursive: true, force: true })
  }
})

test('an unreviewed change survives a preset remount and still blocks the closing turn (V1-REL-01)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-gate-dirty-'))
  const stateDir = mkdtempSync(join(tmpdir(), 'dsh-agy-gate-state-'))
  const stateFile = join(stateDir, 'state.json')
  try {
    const firstState = createRuntimeState({ stateFile, flushMs: 0 })
    const first = makeMockCtx({ runtimeState: firstState })
    apply(first.ctx)
    const root = makeAgent({ id: 'root-gate-persist', cwd: dir })
    await first.callTool('edit', { path: 'a.js' }, root.agent)
    assert.equal(firstState.getGate('root-gate-persist')?.dirtyCwds.length, 1)
    // The closing turn is nudged once; that cursor must not survive the restart.
    await first.stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1)
    firstState.flushState()

    const secondState = createRuntimeState({ stateFile, flushMs: 0 })
    const second = makeMockCtx({ runtimeState: secondState })
    apply(second.ctx)
    const after = makeAgent({ id: 'root-gate-persist', cwd: dir })
    // The panel hears about the blocking gate at mount, before any tool runs.
    assert.equal(secondState.getRecord('root-gate-persist')?.gate?.state, 'dirty')

    // Same turn number as before the restart. A persisted `nudgedTurn` would
    // suppress the nudge for a turn that was never steered in this process.
    await second.stopTurn(after.agent, 1)
    assert.equal(after.steered.length, 1)
    assert.match(after.steered[0].content[0].text, /agy_review/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('a failed review gate survives a remount with its rounds and findings (V1-REL-01)', async () => {
  const repo = mkdtempSync(join(tmpdir(), 'dsh-agy-gate-fail-'))
  const stateDir = mkdtempSync(join(tmpdir(), 'dsh-agy-gate-state-'))
  const stateFile = join(stateDir, 'state.json')
  try {
    initRepo(repo)
    const firstState = createRuntimeState({ stateFile, flushMs: 0 })
    const first = makeMockCtx({
      runtimeState: firstState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_FAIL, stderr: '' })),
    })
    apply(first.ctx)
    const root = makeAgent({ id: 'root-gate-fail', cwd: repo })
    writeFileSync(join(repo, 'a.js'), 'export const a = 2\n')
    const firstReview = await first.callTool('agy_review', {}, root.agent)
    assert.equal(firstReview.value.verdict, 'fail')
    assert.equal(firstState.getGate('root-gate-fail').rounds, 1)
    firstState.flushState()

    const secondState = createRuntimeState({ stateFile, flushMs: 0 })
    let prompt = ''
    const second = makeMockCtx({
      runtimeState: secondState,
      spawnHandler: withRealGit((opts) => {
        prompt = promptFromSpawn(opts)
        return { exitCode: 0, stdout: REVIEW_FAIL, stderr: '' }
      }),
    })
    apply(second.ctx)
    const after = makeAgent({ id: 'root-gate-fail', cwd: repo })
    // The gate the user was left with is still shut, with the same history.
    assert.equal(secondState.getRecord('root-gate-fail')?.gate?.state, 'fail')
    assert.equal(secondState.getRecord('root-gate-fail')?.gate?.rounds, 1)
    assert.equal(secondState.getRecord('root-gate-fail')?.gate?.unresolved?.length, 1)

    const secondReview = await second.callTool('agy_review', {}, after.agent)
    assert.equal(secondReview.value.verdict, 'fail')
    // The persisted findings are what makes the next round incremental instead
    // of re-litigating a verdict this process never saw.
    assert.match(prompt, /A previous review already reported these/)
    assert.match(prompt, /Null crash/)
  } finally {
    rmSync(repo, { recursive: true, force: true })
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('a stalled gate hydrates eagerly, so the panel controls work before any new turn (V1-REL-01)', async () => {
  const stateDir = mkdtempSync(join(tmpdir(), 'dsh-agy-gate-stalled-'))
  const stateFile = join(stateDir, 'state.json')
  try {
    const firstState = createRuntimeState({ stateFile, flushMs: 0 })
    apply(makeMockCtx({ runtimeState: firstState }).ctx)
    // What a task looks like after the round cap was hit: nothing is in flight,
    // the findings are still unresolved, and the user has not ruled yet.
    firstState.setGate('root-stall', {
      epoch: 2,
      rounds: 3,
      cycle: 2,
      stalled: true,
      dirtyCwds: [],
      unresolved: [{ severity: 'major', problem: 'still broken' }],
    })
    firstState.flushState()

    const secondState = createRuntimeState({ stateFile, flushMs: 0 })
    apply(makeMockCtx({ runtimeState: secondState }).ctx)
    assert.equal(secondState.getRecord('root-stall')?.gate?.state, 'stalled')
    // `acceptStalled` reads `gates.get(rootId)` directly; lazy hydration would
    // answer false for a task whose panel had just reopened.
    assert.deepEqual(secondState.controls.acceptStalled('root-stall', 'shipped as accepted risk'), { accepted: true })
    const accepted = secondState.getRecord('root-stall')?.gate
    assert.equal(accepted?.state, 'accepted')
    assert.equal(accepted?.accepted?.reason, 'shipped as accepted risk')
    // The ruling is written through as well as published: the next restart must
    // not resurrect the stall the user already ruled on.
    assert.equal(secondState.getGate('root-stall').cycle, 3, 'the acceptance opens a new review cycle')
    assert.equal(secondState.getGate('root-stall').stalled, false)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test('agy_review publishes a trusted repo policy summary with fields and ignores (V1-UX-03)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-policy-trusted-'))
  try {
    initRepo(dir)
    const sub = join(dir, 'packages', 'a')
    mkdirSync(sub, { recursive: true })
    writeFileSync(join(dir, 'README.md'), '# old\n')
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({
      focus: ['security'],
      rubric: ['No new dependencies without a reason'],
      ignoreGlobs: ['vendor/**'],
    }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-policy-trusted', cwd: sub })
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
    })
    apply(ctx)
    // The task's first mutating call captures the pre-change HEAD, which is what
    // lets the policy file be proven to predate this change.
    await callTool('edit', { path: 'README.md' }, root.agent)
    writeFileSync(join(dir, 'README.md'), '# new\n')
    mkdirSync(join(dir, 'vendor'), { recursive: true })
    writeFileSync(join(dir, 'vendor', 'noise.js'), 'noise\n')

    // The review runs from a subdirectory: the policy is still found at the
    // checkout root, and the panel is told so.
    const review = await callTool('agy_review', {}, root.agent)
    assert.equal(review.value.verdict, 'pass')
    const policy = runtimeState.getRecord('root-policy-trusted')?.repoPolicy
    assert.equal(policy.status, 'trusted')
    assert.equal(policy.present, true)
    assert.deepEqual(policy.fields, ['rubric', 'focus', 'ignoreGlobs'])
    assert.equal(policy.ignoreGlobsCount, 1)
    assert.equal(policy.ignoredPaths, 1)
    assert.equal(policy.preflightActive, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('agy_review reports an absent repo policy for a checkout without the file (V1-UX-03)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-policy-absent-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'README.md'), '# old\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-policy-absent', cwd: dir })
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
    })
    apply(ctx)
    await callTool('edit', { path: 'README.md' }, root.agent)
    writeFileSync(join(dir, 'README.md'), '# new\n')

    const review = await callTool('agy_review', {}, root.agent)
    assert.equal(review.value.verdict, 'pass')
    const policy = runtimeState.getRecord('root-policy-absent')?.repoPolicy
    // Absence is the ordinary case: reporting it as `invalid` painted a false
    // amber warning on every checkout that simply has no policy file.
    assert.equal(policy.status, 'absent')
    assert.equal(policy.present, false)
    assert.equal(policy.warnings, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a broken policy in the review directory is not replaced by the root one (V1-UX-03)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-policy-invalid-'))
  try {
    initRepo(dir)
    const sub = join(dir, 'packages', 'a')
    mkdirSync(sub, { recursive: true })
    writeFileSync(join(dir, 'README.md'), '# old\n')
    // A valid policy at the root and an unparseable one in the directory under
    // review: the review must report the broken file it would have used, not
    // silently adopt the root's rules while the panel calls the local one invalid.
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['root rule'] }))
    writeFileSync(join(sub, '.dsh-agy.json'), '{ not json')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-policy-invalid', cwd: sub })
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
    })
    apply(ctx)
    await callTool('edit', { path: 'README.md' }, root.agent)
    writeFileSync(join(dir, 'README.md'), '# new\n')

    const review = await callTool('agy_review', {}, root.agent)
    assert.equal(review.value.verdict, 'pass')
    const policy = runtimeState.getRecord('root-policy-invalid')?.repoPolicy
    assert.equal(policy.status, 'invalid')
    assert.match(policy.warnings[0], /not valid JSON/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('agy_review publishes a degraded repo policy when the task committed the file (V1-UX-03)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-policy-degraded-'))
  try {
    initRepo(dir)
    writeFileSync(join(dir, 'README.md'), '# old\n')
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['old rule'] }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const runtimeState = createRuntimeState()
    const root = makeAgent({ id: 'root-policy-degraded', cwd: dir })
    const { ctx, callTool } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
    })
    apply(ctx)
    await callTool('edit', { path: 'README.md' }, root.agent)
    // The task rewrites the policy file and commits it. Its rules must not
    // govern the review of that very change.
    writeFileSync(join(dir, '.dsh-agy.json'), JSON.stringify({ rubric: ['self-serving rule'] }))
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'tweak policy'], { cwd: dir })

    const review = await callTool('agy_review', {}, root.agent)
    assert.equal(review.value.verdict, 'pass')
    const policy = runtimeState.getRecord('root-policy-degraded')?.repoPolicy
    assert.equal(policy.status, 'degraded')
    assert.equal(policy.trusted, false)
    assert.equal(policy.provenance, 'changed-since-baseline')
    assert.match(policy.warnings[0], /could not be proven unchanged/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an inactive session is zero-intrusion: no sampling, gating, steering or delegation budget (ARCH-05)', async () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-off', cwd: process.cwd(), preset: 'standard' })
  const { ctx, sessions, spawned, callTool, stopTurn, tools } = makeMockCtx({ runtimeState, liveAgents: [root.agent] })
  sessions.set('root-off', root.agent.session)
  apply(ctx)

  // A file mutation short-circuits before canonicalCwd/ensureBaseHead/fingerprint.
  const write = await callTool('write', { path: 'a.js' }, root.agent)
  assert.equal(write.isError, false)
  assert.equal(spawned.length, 0, 'no git/fs sampling may run for an inactive session')

  // The five agy tools are refused with the enable hint, without spawning.
  const consult = await callTool('agy_consult', { prompt: 'plan' }, root.agent)
  assert.equal(consult.isError, true)
  assert.equal(consult.denied, INACTIVE_SESSION_MESSAGE)
  assert.match(consult.denied, /agy` capsule|\/agy/)
  assert.equal(spawned.length, 0)

  // Direct tool entry is guarded too (a stale step or programmatic call).
  const models = tools.get('agy_models')
  await assert.rejects(() => models.execute({}, { agent: root.agent, signal: new AbortController().signal }), /Antigravity collaboration is off/)

  // Delegation is not policed by an inactive session's (absent) budget.
  const delegated = await callTool('subagent', {}, root.agent)
  assert.equal(delegated.isError, false)
  assert.equal(delegated.denied, undefined)

  // The closing turn is not steered, and no gate is invented.
  await stopTurn(root.agent, 1)
  assert.equal(root.steered.length, 0)
  assert.equal(runtimeState.getRecord('root-off')?.gate, undefined)
})

test('activation override enables hooks and prompt injection on a Standard session, and toggling restores isolation (ARCH-03/05)', async () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-std', cwd: process.cwd(), preset: 'standard' })
  const vars = new Map()
  const contexts = []
  const systemPrompt = {
    variable: (name, fn) => { vars.set(name, fn); return () => vars.delete(name) },
    context: (entry) => { contexts.push(entry); return () => {} },
  }
  const { ctx, sessions, callTool } = makeMockCtx({ runtimeState, liveAgents: [root.agent] })
  sessions.set('root-std', root.agent.session)
  const baseGet = ctx.get
  ctx.get = name => (name === 'agyModeDefaults' ? createDefaultsReader() : (name === 'systemPrompt' ? systemPrompt : baseGet(name)))
  apply(ctx)

  const provider = vars.get('agy_startup_policy')
  const collaboration = contexts.find(entry => entry.name === 'agy-mode-collaboration')
  assert.ok(collaboration, 'collaboration context must be registered')
  assert.match(collaboration.text({ agent: root.agent, scope: root.agent }), /^$/)
  assert.equal(provider({ agent: root.agent }), '')
  // Registry-only inspection (no agent) still renders the global policy.
  assert.match(provider(), /Active Antigravity defaults/)

  runtimeState.setActivation('root-std', true)
  assert.match(provider({ agent: root.agent }), /Active Antigravity defaults/)
  assert.match(collaboration.text({ agent: root.agent, scope: root.agent }), /layered on top of the current Agent mode/)
  // The guidance is preset-agnostic and does not hijack the host persona.
  assert.doesNotMatch(COLLABORATION_GUIDANCE, /反重力规划模式|inherits Standard|working in .*mode/)
  const delegated = await callTool('subagent', {}, root.agent)
  assert.equal(delegated.isError, true, 'an active session gets the delegation guard')

  // Toggling off restores zero injection and zero guard interference.
  runtimeState.setActivation('root-std', false)
  assert.equal(provider({ agent: root.agent }), '')
  assert.equal(collaboration.text({ agent: root.agent, scope: root.agent }), '')
  const allowed = await callTool('subagent', {}, root.agent)
  assert.equal(allowed.isError, false)
})

test('inactive agents have the agy_* tools hidden through their scoped tool registry (ARCH-05)', () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-hide', cwd: process.cwd(), preset: 'standard' })
  const restrictions = []
  const disposed = []
  root.agent.ctx = {
    get(name) {
      if (name !== 'tools') return undefined
      return {
        restrict(filter) {
          restrictions.push(filter)
          return () => disposed.push(filter)
        },
      }
    },
  }
  const { ctx, sessions } = makeMockCtx({ runtimeState, liveAgents: [root.agent] })
  sessions.set('root-hide', root.agent.session)
  apply(ctx)
  assert.equal(restrictions.length, 1)
  assert.deepEqual(restrictions[0], { deny: [...AGY_TOOLS] })

  runtimeState.setActivation('root-hide', true)
  assert.equal(disposed.length, 1, 'switching on lifts the restriction')
  runtimeState.setActivation('root-hide', false)
  assert.equal(restrictions.length, 2, 'switching off hides the tools again')
  assert.deepEqual(restrictions[1], { deny: [...AGY_TOOLS] })
})

test('an active Standard session runs the dirty gate and review sign-off end to end (ARCH-05)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-standard-gate-'))
  try {
    execFileSync('git', ['init'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    writeFileSync(join(dir, 'base.js'), 'export const base = 1\n')
    execFileSync('git', ['add', '.'], { cwd: dir })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })

    const REVIEW_PASS = JSON.stringify({
      status: 'SUCCESS',
      conversation_id: 'conv-standard',
      num_turns: 1,
      response: '',
      structured_output: { verdict: 'pass', summary: 'ok', findings: [] },
      usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 0 },
    })
    const runtimeState = createRuntimeState()
    runtimeState.setActivation('root-standard-gate', true)
    const root = makeAgent({ id: 'root-standard-gate', depth: 0, cwd: dir, preset: 'standard' })
    const { ctx, sessions, callTool, stopTurn } = makeMockCtx({
      runtimeState,
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: REVIEW_PASS, stderr: '' })),
    })
    sessions.set('root-standard-gate', root.agent.session)
    apply(ctx, { useStdin: false })

    await callTool('edit', { path: 'base.js' }, root.agent)
    writeFileSync(join(dir, 'base.js'), 'export const base = 2\n')
    await stopTurn(root.agent, 1)
    assert.equal(root.steered.length, 1, 'active Standard session must be nudged to review')

    const review = await callTool('agy_review', { work: 'changed base' }, root.agent)
    assert.equal(review.isError, false)
    assert.equal(review.value.verdict, 'pass')
    await stopTurn(root.agent, 2)
    assert.equal(root.steered.length, 1, 'a passing review opens the closing gate')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A minimal defaults reader for the activation prompt tests. */
function createDefaultsReader() {
  return createReader({
    planModel: { get: () => 'm-plan' },
    planEffort: { get: () => 'low' },
    consultModel: { get: () => 'm-consult' },
    consultEffort: { get: () => 'low' },
    reviewModel: { get: () => 'm-review' },
    reviewEffort: { get: () => 'low' },
    defaultAllowSubagents: { get: () => false },
    defaultMaxChildren: { get: () => 2 },
    defaultMaxDepth: { get: () => 1 },
    skipStartupQuestions: { get: () => true },
    interruptOnUserMessage: { get: () => true },
    enabledByDefault: { get: () => false },
    defaultPresets: { get: () => '' },
  })
}

test('Minimal required prompt contexts survive runtime-context suppression and interpolate the startup policy (DSH 0.3)', async () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-minimal-prompt', cwd: process.cwd(), preset: 'minimal' })
  const vars = new Map()
  const contexts = []
  const systemPrompt = {
    variable(name, fn) { vars.set(name, fn); return () => vars.delete(name) },
    context(entry) { contexts.push(entry); return () => {} },
  }
  const { ctx, sessions } = makeMockCtx({ runtimeState, liveAgents: [root.agent] })
  sessions.set('root-minimal-prompt', root.agent.session)
  const baseGet = ctx.get
  ctx.get = name => (name === 'agyModeDefaults'
    ? createDefaultsReader()
    : (name === 'systemPrompt' ? systemPrompt : baseGet(name)))
  apply(ctx)

  const collaboration = contexts.find(entry => entry.name === 'agy-mode-collaboration')
  const startup = contexts.find(entry => entry.name === 'agy-mode-startup-policy')
  assert.ok(collaboration, 'collaboration context must be registered')
  assert.ok(startup, 'startup-policy context must be registered')
  assert.equal(collaboration.order, 120)
  assert.equal(startup.order, 125)
  assert.equal(collaboration.required, true)
  assert.equal(startup.required, true)

  const assembly = { agent: root.agent, scope: root.agent }
  assert.equal(collaboration.text(assembly), '')
  assert.equal(startup.text(assembly), '')

  runtimeState.setActivation('root-minimal-prompt', true)
  const provider = vars.get('agy_startup_policy')
  assert.equal(typeof provider, 'function')

  // DSH 0.3's dsh-persona calls suppressRuntimeContext() in Minimal, and
  // dsh-system-prompt filters contexts by `required === true`. Variables are
  // evaluated before that filter, so interpolate the way
  // renderContextSections() does for the surviving contexts.
  const rendered = [collaboration, startup]
    .filter(entry => entry.required === true)
    .map(entry => ({
      name: entry.name,
      text: entry.text(assembly).replace(/\{\{([a-z][a-z0-9_]*)\}\}/g, (_, name) => {
        assert.equal(typeof vars.get(name), 'function', `variable ${name} must be registered`)
        return vars.get(name)(assembly)
      }),
    }))
  assert.deepEqual(rendered.map(entry => entry.name), ['agy-mode-collaboration', 'agy-mode-startup-policy'])
  const collaborationText = rendered[0].text
  const startupText = rendered[1].text
  assert.match(collaborationText, /layered on top of the current Agent mode/)
  assert.match(collaborationText, /Quality is agy's call/)
  assert.match(startupText, /Active Antigravity defaults/)
  assert.match(startupText, /agy routes: plan=m-plan \/ low/)
  assert.doesNotMatch(startupText, /\{\{agy_startup_policy\}\}/)
})

test('legacy preset bridge maps only agy to the current default and restores method ownership (DSH 0.3)', async () => {
  class PrototypePresets {
    constructor() { this.defaultId = 'standard'; this.calls = [] }
    async resolve(id) { this.calls.push(['resolve', id]); return { id } }
    async retain(id) { this.calls.push(['retain', id]); return { id } }
  }
  const prototypePresets = new PrototypePresets()
  assert.equal(Object.hasOwn(prototypePresets, 'resolve'), false)
  assert.equal(Object.hasOwn(prototypePresets, 'retain'), false)
  const dispose = installLegacyPresetBridge({}, { presets: prototypePresets })
  assert.deepEqual(await prototypePresets.resolve('agy'), { id: 'standard' })
  assert.deepEqual(await prototypePresets.retain('agy'), { id: 'standard' })
  assert.deepEqual(await prototypePresets.resolve('ptc'), { id: 'ptc' })
  assert.deepEqual(await prototypePresets.retain('minimal'), { id: 'minimal' })
  assert.deepEqual(prototypePresets.calls, [
    ['resolve', 'standard'],
    ['retain', 'standard'],
    ['resolve', 'ptc'],
    ['retain', 'minimal'],
  ])
  prototypePresets.defaultId = 'ptc'
  assert.deepEqual(await prototypePresets.resolve('agy'), { id: 'ptc' })
  prototypePresets.defaultId = 'agy'
  assert.deepEqual(await prototypePresets.resolve('agy'), { id: 'standard' })
  prototypePresets.defaultId = undefined
  assert.deepEqual(await prototypePresets.retain('agy'), { id: 'standard' })
  dispose()
  assert.equal(Object.hasOwn(prototypePresets, 'resolve'), false)
  assert.equal(Object.hasOwn(prototypePresets, 'retain'), false)
  assert.equal(prototypePresets.resolve, PrototypePresets.prototype.resolve)
  assert.equal(prototypePresets.retain, PrototypePresets.prototype.retain)

  const ownResolve = async function ownResolve(id) { return { method: 'resolve', id } }
  const ownRetain = async function ownRetain(id) { return { method: 'retain', id } }
  const ownPresets = { defaultId: 'cordis', resolve: ownResolve, retain: ownRetain }
  const resolveDescriptor = Object.getOwnPropertyDescriptor(ownPresets, 'resolve')
  const retainDescriptor = Object.getOwnPropertyDescriptor(ownPresets, 'retain')
  const disposeOwn = installLegacyPresetBridge({}, { presets: ownPresets })
  assert.deepEqual(await ownPresets.resolve('agy'), { method: 'resolve', id: 'cordis' })
  assert.deepEqual(await ownPresets.retain('agy'), { method: 'retain', id: 'cordis' })
  assert.deepEqual(await ownPresets.resolve('standard'), { method: 'resolve', id: 'standard' })
  disposeOwn()
  assert.equal(ownPresets.resolve, ownResolve)
  assert.equal(ownPresets.retain, ownRetain)
  assert.deepEqual(Object.getOwnPropertyDescriptor(ownPresets, 'resolve'), resolveDescriptor)
  assert.deepEqual(Object.getOwnPropertyDescriptor(ownPresets, 'retain'), retainDescriptor)
  assert.doesNotThrow(() => disposeOwn())

  const throwingDefault = {
    get defaultId() { throw new Error('default unavailable') },
    async resolve(id) { return { id } },
    async retain(id) { return { id } },
  }
  const disposeThrowing = installLegacyPresetBridge({}, { presets: throwingDefault })
  assert.deepEqual(await throwingDefault.resolve('agy'), { id: 'standard' })
  assert.deepEqual(await throwingDefault.retain('agy'), { id: 'standard' })
  disposeThrowing()

  const noService = installLegacyPresetBridge({})
  assert.equal(typeof noService, 'function')
  assert.doesNotThrow(() => noService())
  const noMethods = installLegacyPresetBridge({}, { presets: { defaultId: 'standard' } })
  assert.equal(typeof noMethods, 'function')
  assert.doesNotThrow(() => noMethods())

  const frozen = Object.freeze({
    defaultId: 'standard',
    async resolve(id) { return { id } },
    async retain(id) { return { id } },
  })
  const disposeFrozen = installLegacyPresetBridge({}, { presets: frozen })
  assert.equal(typeof disposeFrozen, 'function')
  assert.deepEqual(await frozen.resolve('agy'), { id: 'agy' }, 'a read-only service is left untouched')
  assert.doesNotThrow(() => disposeFrozen())
})

test('legacy agy sessions stay legacy-preset active under a standard composition and explicit off wins', async () => {
  class BridgePresets {
    constructor() {
      this.defaultId = 'standard'
      this.calls = []
    }
    async resolve(id) { this.calls.push(['resolve', id]); return { id } }
    async retain(id) { this.calls.push(['retain', id]); return { id } }
    composedPreset() { return 'standard' }
    presetForSession() { return 'agy' }
  }
  const presets = new BridgePresets()
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-legacy-restore', cwd: process.cwd(), preset: 'agy' })
  const vars = new Map()
  const contexts = []
  const systemPrompt = {
    variable(name, fn) { vars.set(name, fn); return () => vars.delete(name) },
    context(entry) { contexts.push(entry); return () => {} },
  }
  const { ctx, sessions } = makeMockCtx({ runtimeState, liveAgents: [root.agent] })
  sessions.set('root-legacy-restore', root.agent.session)
  const baseGet = ctx.get
  const injected = []
  ctx.get = name => (name === 'agentPresets'
    ? presets
    : (name === 'agyModeDefaults' ? createDefaultsReader() : (name === 'systemPrompt' ? systemPrompt : baseGet(name))))
  ctx.inject = (services, fn) => {
    injected.push(services)
    fn(ctx)
  }
  apply(ctx)

  assert.deepEqual(injected[0], ['agentPresets'])
  assert.deepEqual(await presets.resolve('agy'), { id: 'standard' })
  assert.deepEqual(await presets.retain('agy'), { id: 'standard' })
  assert.deepEqual(presets.calls, [['resolve', 'standard'], ['retain', 'standard']])

  const provider = vars.get('agy_startup_policy')
  const collaboration = contexts.find(entry => entry.name === 'agy-mode-collaboration')
  const assembly = { agent: root.agent, scope: root.agent }
  assert.match(provider(assembly), /Active Antigravity defaults/)
  assert.match(collaboration.text(assembly), /layered on top of the current Agent mode/)

  runtimeState.setActivation('root-legacy-restore', false)
  assert.equal(provider(assembly), '')
  assert.equal(collaboration.text(assembly), '')
})

test('DSH 0.3 execution.arguments + bash workdir dirties the resolved sub-repo and inactive sessions stay untouched', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-agy-dsh03-'))
  const sub = join(dir, 'sub')
  mkdirSync(sub)
  try {
    execFileSync('git', ['init'], { cwd: sub })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: sub })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: sub })
    writeFileSync(join(sub, 'base.js'), 'export const base = 1\n')
    execFileSync('git', ['add', '.'], { cwd: sub })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: sub })

    const runtimeState = createRuntimeState()
    runtimeState.setActivation('root-dsh03-on', true)
    const active = makeAgent({ id: 'root-dsh03-on', cwd: dir, preset: 'standard' })
    const inactive = makeAgent({ id: 'root-dsh03-off', cwd: dir, preset: 'standard' })
    const { ctx, sessions, callTool, stopTurn, spawned } = makeMockCtx({
      runtimeState,
      liveAgents: [active.agent, inactive.agent],
      spawnHandler: withRealGit(() => ({ exitCode: 0, stdout: '{}', stderr: '' })),
      executors: {
        bash: async (args) => {
          if (typeof args?.workdir !== 'string') return
          const target = resolvePath(dir, args.workdir)
          writeFileSync(join(target, `${args.marker}.txt`), 'changed\n')
        },
      },
    })
    sessions.set('root-dsh03-on', active.agent.session)
    sessions.set('root-dsh03-off', inactive.agent.session)
    apply(ctx)

    const activeResult = await callTool('bash', {
      command: 'echo changed > active.txt',
      workdir: 'sub',
      marker: 'active',
    }, active.agent, { argumentsField: 'arguments' })
    assert.equal(activeResult.isError, false)
    const canonicalSub = realpathSync(sub)
    const canonicalWorkspace = realpathSync(dir)
    const record = runtimeState.getRecord('root-dsh03-on')
    assert.ok(record?.gate, 'active session must publish a gate')
    assert.equal(record.gate.state, 'dirty')
    assert.equal(record.gate.dirty, 1)
    assert.deepEqual(record.gate.cwds, [canonicalSub])
    assert.notEqual(record.gate.cwds[0], canonicalWorkspace)
    assert.ok(spawned.length > 0, 'active session sampled git at the resolved workdir')
    await stopTurn(active.agent, 1)
    assert.equal(active.steered.length, 1)
    assert.match(active.steered[0].content[0].text, /agy_review/)

    const spawnsBeforeInactive = spawned.length
    const inactiveResult = await callTool('bash', {
      command: 'echo changed > inactive.txt',
      workdir: 'sub',
      marker: 'inactive',
    }, inactive.agent, { argumentsField: 'arguments' })
    assert.equal(inactiveResult.isError, false)
    assert.equal(spawned.length, spawnsBeforeInactive, 'inactive call must not sample git/fs')
    assert.equal(runtimeState.getRecord('root-dsh03-off')?.gate, undefined)
    assert.equal(runtimeState.getGate('root-dsh03-off'), undefined)
    await stopTurn(inactive.agent, 1)
    assert.equal(inactive.steered.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('buildCollaborationGuidance adapts plan-mode and delegation paragraphs while keeping the exported constant', () => {
  assert.equal(buildCollaborationGuidance({ planModeActive: true, delegationAvailable: true }), COLLABORATION_GUIDANCE)
  const plain = buildCollaborationGuidance({ planModeActive: false, delegationAvailable: true })
  assert.match(plain, /subagent delegation budget/)
  assert.doesNotMatch(plain, /When the current mode is in plan mode/)
  const withPlan = buildCollaborationGuidance({ planModeActive: true, delegationAvailable: true })
  assert.match(withPlan, /When the current mode is in plan mode/)
  const solo = buildCollaborationGuidance({ planModeActive: false, delegationAvailable: false })
  assert.doesNotMatch(solo, /Routes \(`plan`, `consult`, `review`\) and the subagent delegation budget/)
  assert.match(solo, /exposes no subagent tools/)
})

test('collaboration context detects host plan mode and subagent/PTC capability', () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-adapt-prompt', cwd: process.cwd(), preset: 'standard' })
  runtimeState.setActivation('root-adapt-prompt', true)
  const vars = new Map()
  const contexts = []
  const systemPrompt = {
    variable(name, fn) { vars.set(name, fn); return () => vars.delete(name) },
    context(entry) { contexts.push(entry); return () => {} },
  }
  let toolList = [{ name: 'bash' }]
  let planService
  const { ctx, sessions } = makeMockCtx({ runtimeState, liveAgents: [root.agent] })
  sessions.set('root-adapt-prompt', root.agent.session)
  const baseGet = ctx.get
  ctx.get = name => {
    if (name === 'agyModeDefaults') return createDefaultsReader()
    if (name === 'systemPrompt') return systemPrompt
    if (name === 'tools') return { getAll: () => toolList }
    if (name === 'planMode') return planService
    return baseGet(name)
  }
  apply(ctx)

  const collaboration = contexts.find(entry => entry.name === 'agy-mode-collaboration')
  const provider = vars.get('agy_startup_policy')
  const assembly = { agent: root.agent, scope: root.agent }
  const minimal = collaboration.text(assembly)
  assert.doesNotMatch(minimal, /When the current mode is in plan mode/)
  assert.doesNotMatch(minimal, /subagent delegation budget/)
  assert.match(minimal, /exposes no subagent tools/)
  assert.doesNotMatch(provider(assembly), /delegation budget/,
    'solo modes must not be told to confirm a delegation budget')

  toolList = [{ name: 'run_code' }]
  planService = { get: () => ({ active: false, pending: true }) }
  const ptcPlan = collaboration.text(assembly)
  assert.match(ptcPlan, /subagent delegation budget/)
  assert.match(ptcPlan, /When the current mode is in plan mode/)
  assert.match(provider(assembly), /delegation budget/)

  planService = { get: () => { throw new Error('plan state unavailable') } }
  toolList = [{ name: 'bash' }, { name: 'subagent' }]
  const degraded = collaboration.text(assembly)
  assert.match(degraded, /subagent delegation budget/)
  assert.doesNotMatch(degraded, /When the current mode is in plan mode/)
})

test('prompt contexts gate on scope/session when the assembly omits agent (ARCH-04/05)', () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-scope-gate', cwd: process.cwd(), preset: 'standard' })
  const vars = new Map()
  const contexts = []
  const systemPrompt = {
    variable(name, fn) { vars.set(name, fn); return () => vars.delete(name) },
    context(entry) { contexts.push(entry); return () => {} },
  }
  const { ctx, sessions } = makeMockCtx({ runtimeState, liveAgents: [root.agent] })
  sessions.set('root-scope-gate', root.agent.session)
  const baseGet = ctx.get
  ctx.get = name => (name === 'agyModeDefaults'
    ? createDefaultsReader()
    : (name === 'systemPrompt' ? systemPrompt : baseGet(name)))
  apply(ctx)

  const collaboration = contexts.find(entry => entry.name === 'agy-mode-collaboration')
  const provider = vars.get('agy_startup_policy')
  assert.equal(collaboration.text({ scope: root.agent }), '')
  assert.equal(collaboration.text({ session: root.agent.session }), '')
  assert.equal(provider({ scope: root.agent }), '')
  assert.equal(provider({ session: root.agent.session }), '')
  assert.equal(collaboration.text({ agent: null, scope: 'unknown' }), '')
  assert.equal(collaboration.text({ agent: undefined }), '',
    'an explicit undefined agent is not the empty registry-only context')
  assert.equal(collaboration.text({ cwd: '/repo' }), '',
    'a non-empty context without a usable identity fails closed')
  assert.equal(provider({ agent: undefined }), '')
  assert.equal(collaboration.text({ session: { header: {} } }), '',
    'a session without an id cannot prove activation')

  runtimeState.setActivation('root-scope-gate', true)
  assert.match(collaboration.text({ scope: root.agent }), /layered on top of the current Agent mode/)
  assert.match(collaboration.text({ session: root.agent.session }), /layered on top of the current Agent mode/)
  assert.match(provider({ scope: root.agent }), /Active Antigravity defaults/)
  assert.match(provider({ session: root.agent.session }), /Active Antigravity defaults/)
})

test('a transient tools.restrict failure is retried on the next activation sync (ARCH-05)', () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-restrict-retry', cwd: process.cwd(), preset: 'standard' })
  let attempts = 0
  const disposed = []
  root.agent.ctx = {
    get(name) {
      if (name !== 'tools') return undefined
      return {
        restrict(filter) {
          attempts += 1
          if (attempts === 1) throw new Error('tools not ready')
          return () => disposed.push(filter)
        },
      }
    },
  }
  const { ctx, sessions } = makeMockCtx({ runtimeState, liveAgents: [root.agent] })
  sessions.set('root-restrict-retry', root.agent.session)
  apply(ctx)
  assert.equal(attempts, 1)
  runtimeState.setActivation('root-restrict-retry', false)
  assert.equal(attempts, 2, 'a failed restrict must be retried')
  assert.deepEqual(disposed, [])
  runtimeState.setActivation('root-restrict-retry', true)
  assert.equal(disposed.length, 1, 'the successful restriction is lifted when activation turns on')
})

test('a call started before deactivation can still be interrupted by a new user message (ARCH-05)', async () => {
  const runtimeState = createRuntimeState()
  const root = makeAgent({ id: 'root-int-off', depth: 0, preset: 'standard' })
  runtimeState.setActivation('root-int-off', true)
  let capturedSignal
  const { ctx, callTool, emit } = makeMockCtx({
    runtimeState,
    spawnHandler: (opts) => {
      capturedSignal = opts.signal
      return new Promise((resolve) => {
        opts.signal?.addEventListener('abort', () => resolve({ exitCode: 143, stdout: '', stderr: '' }), { once: true })
      })
    },
  })
  apply(ctx)
  const pending = callTool('agy_consult', { prompt: 'slow task' }, root.agent)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(capturedSignal.aborted, false)
  runtimeState.setActivation('root-int-off', false)
  await emit('agent/inbox/inserted', {
    agent: root.agent,
    message: { role: 'user', source: { kind: 'user' } },
  })
  assert.equal(capturedSignal.aborted, true)
  await assert.rejects(pending, /interrupted because the user sent a new message/)
})

test('planner declares the shared Host runtime state as a required service', () => {
  assert.ok(inject.includes('agyRuntimeState'))
})
