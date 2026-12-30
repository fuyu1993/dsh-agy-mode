#!/usr/bin/env node
/**
 * QA-06 — real-DSH smoke for the `dsh-agy-mode` Host + Web bundle.
 *
 * The script answers one question: *does this package actually load, configure
 * and orchestrate on a real DSH binary, in a throwaway DSH home?* Everything it
 * needs is created under a temporary directory; the caller's own
 * `$DSH_HOME`/`~/.dsh` and this repository's sources are never touched.
 *
 * Zero third-party dependencies: only `node:` builtins. Run it with a Node the
 * target DSH supports (`node >= 22.19`).
 *
 *   node scripts/smoke-dsh04/smoke.mjs
 *   node scripts/smoke-dsh04/smoke.mjs --home /tmp/qa06-home --keep
 *   node scripts/smoke-dsh04/smoke.mjs \
 *     --dsh-cmd 'node /tmp/prefix030/node_modules/@deepseek-ai/dsh/lib/bin.js'
 *
 * Exit code: 0 when every executed check passed, 1 otherwise.
 *
 * The checks map to the QA-06 checklist:
 *   A1  npm pack + `dsh plugin add` installs the tarball
 *   A2  `--dump-config` composes both Host rows, with no resolution error
 *   A3  a real boot serves the bundle with no load error (logs are kept)
 *   B4  `/api/agy-mode/config` GET shape + POST write + persisted value
 *   B4a the route's auth policy on this DSH (cookieless request is refused)
 *   B5  the bundle is registered and its config row reads back
 *   C6  per-preset activation (Standard / PTC / Creator / Minimal) via the API
 *   C7  a child session inherits its task root's activation
 *   C8  a legacy `agentPreset: 'agy'` session is no longer auto-activated (retired)
 *   D9  activation survives a process restart
 *   D10 removing and reinstalling the bundle leaves one working route set
 *   E11 the orchestration snapshot route answers with the panel's blocks
 *   F1  the probe (the evidence source for activation) reported no error
 *   F2  `agy-planner` itself activated: its five tools, runtime controls and
 *       prompt contexts exist, and its per-Session tool hiding works
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')

/** Rows that must appear in `--dump-config` (checklist A2). */
const EXPECTED_ROWS = ['agy-planner-config', 'agy-planner']

/** The eight blocks the orchestration panel renders. */
const SNAPSHOT_BLOCKS = ['seats', 'steps', 'todos', 'plan', 'review', 'gate', 'calls', 'usage']

/**
 * The five tools `agy-planner` contributes at the Host layer (ARCH-01/05).
 * F2 asserts them because the HTTP routes are registered by
 * `agy-planner-config` alone: without this, the whole 3.9k-line planner row
 * could fail to activate and every route check would still pass.
 */
const AGY_TOOLS = ['agy_consult', 'agy_review', 'agy_models', 'agy_routes', 'agy_delegation_budget']

/** Prompt contexts `agy-planner` registers while a session is activated (ARCH-04). */
const PROMPT_CONTEXTS = ['agy-mode-collaboration', 'agy-mode-startup-policy']

/** Methods the planner consumes from the shared `agyRuntimeState` record (ARCH-03/06). */
const RUNTIME_METHODS = ['beginCall', 'syncRoot', 'getActivation', 'setActivation', 'onActivationChange']

/** Panel controls `agy-planner` publishes on that record. */
const RUNTIME_CONTROLS = ['interrupt', 'resetConversation', 'acceptStalled', 'resetRounds']

/**
 * Log shapes that mean a row did not activate.
 *
 * `did not activate` / `startup failed` / `failed to import` are the strings
 * `@deepseek-ai/dsh-app-boot` prints (`lib/index.js:5747,5751,5801,5813`); the
 * rest cover a composition or runtime crash that surfaces before the warning.
 */
const LOAD_ERRORS = /(did not activate|startup failed|failed to import|skippedBundles|incompatible|TypeError|ReferenceError|plugin .*(failed|error)|cannot find module|ERR_MODULE_NOT_FOUND|duplicate route|already registered)/i

/** Presets the cross-mode check covers, with the display label used in reports. */
const PRESETS = [
  { id: 'standard', label: 'Standard' },
  { id: 'ptc', label: 'PTC' },
  { id: 'cordis', label: 'Creator' },
  { id: 'minimal', label: 'Minimal' },
]

const HELP = `Real-DSH smoke for dsh-agy-mode.

Usage: node scripts/smoke-dsh04/smoke.mjs [options]

Options:
  --dsh-cmd <cmd>   command that runs the DSH CLI (default: $DSH_CMD or "dsh").
                    A path with spaces is fine; it is run through "sh -c".
  --home <dir>      DSH_HOME to use. Created when missing. Default: a new
                    directory under the system temp dir.
  --profile <name>  profile to install into (default: web).
  --timeout <s>     seconds to wait for a boot (default: 120).
  --pack-only       only npm pack the tarball and exit.
  --keep            keep the DSH_HOME and logs after the run.
  --json            print only the JSON report.
  -h, --help        this text.

The run never reads or writes the caller's own DSH home: every command gets the
temporary DSH_HOME through its environment.`

/**
 * Parse `key=value` / `--flag` style arguments.
 * @param argv - raw process arguments.
 * @returns the resolved options.
 */
function parseArgs(argv) {
  const options = {
    dshCmd: process.env.DSH_CMD ?? 'dsh',
    home: undefined,
    profile: 'web',
    keep: false,
    json: false,
    timeoutSeconds: 120,
    packOnly: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const value = () => {
      const next = argv[index + 1]
      if (next === undefined) throw new Error(`${arg} needs a value`)
      index += 1
      return next
    }
    if (arg === '--dsh-cmd') options.dshCmd = value()
    else if (arg === '--home') options.home = value()
    else if (arg === '--profile') options.profile = value()
    else if (arg === '--timeout') options.timeoutSeconds = Number(value())
    else if (arg === '--keep') options.keep = true
    else if (arg === '--json') options.json = true
    else if (arg === '--pack-only') options.packOnly = true
    else if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP)
      process.exit(0)
    } else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

/**
 * Run one command, capturing stdout/stderr, with a timeout.
 * @param command - shell command line executed with `sh -c`.
 * @param args - positional arguments appended ("$@").
 * @param options - working directory, environment additions and timeout.
 * @returns exit code, stdout and stderr.
 */
function run(command, args = [], options = {}) {
  const timeoutMs = (options.timeoutSeconds ?? 300) * 1000
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn('sh', ['-c', `${command} "$@"`, 'smoke', ...args], {
      cwd: options.cwd ?? REPO_ROOT,
      env: { ...process.env, ...options.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      rejectRun(new Error(`timed out after ${timeoutMs}ms: ${command} ${args.join(' ')}`))
    }, timeoutMs)
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', error => {
      clearTimeout(timer)
      rejectRun(error)
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolveRun({ code, stdout, stderr })
    })
  })
}

/**
 * Read a file, returning a fallback instead of throwing when it is absent.
 * @param path - file to read.
 * @param fallback - value returned when the read fails.
 * @returns the text, or the fallback.
 */
async function readText(path, fallback = '') {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return fallback
  }
}

/**
 * Wait until `predicate` returns a truthy value or the deadline passes.
 * @param predicate - called every 250 ms; its value is returned on success.
 * @param timeoutMs - deadline in milliseconds.
 * @returns the last truthy value, or undefined.
 */
async function waitFor(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value) return value
    await new Promise(done => setTimeout(done, 250))
  }
  return undefined
}

/**
 * Record one check and echo it when not in JSON mode.
 * @param report - the accumulating report.
 * @param id - checklist id.
 * @param title - short check name.
 * @param status - 'pass', 'fail' or 'skip'.
 * @param detail - one-line evidence.
 * @param extra - optional structured evidence.
 */
function record(report, id, title, status, detail, extra) {
  report.checks.push({ id, title, status, detail, ...extra === undefined ? {} : { extra } })
  const badge = status === 'pass' ? 'PASS' : status === 'fail' ? 'FAIL' : 'SKIP'
  if (!report.options.json) process.stdout.write(`  [${badge}] ${id} ${title}${detail ? ` — ${detail}` : ''}\n`)
}

/**
 * Log in to a booted web profile: exchange the launch token for one session
 * cookie, the way a browser does on first load.
 * @param base - `http://host:port`.
 * @param token - the launch token printed by `dsh web`.
 * @returns the Cookie header value.
 */
async function mintCookie(base, token) {
  const response = await fetch(`${base}/?token=${token}`, { redirect: 'manual' })
  const cookies = response.headers.getSetCookie?.() ?? []
  if (cookies.length === 0) throw new Error(`token exchange returned ${response.status} without a cookie`)
  return cookies.map(value => value.split(';')[0]).join('; ')
}

/**
 * GET one plugin route with the session cookie.
 * @param base - server origin.
 * @param path - route path including its query.
 * @param cookie - Cookie header value.
 * @returns status and parsed JSON body (or the raw text when it is not JSON).
 */
async function getJson(base, path, cookie) {
  const response = await fetch(`${base}${path}`, { headers: { cookie } })
  const text = await response.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = text
  }
  return { status: response.status, body, text }
}

/**
 * POST one plugin route with the session cookie.
 * @param base - server origin.
 * @param path - route path.
 * @param cookie - Cookie header value.
 * @param payload - JSON body.
 * @returns status and parsed JSON body.
 */
async function postJson(base, path, cookie, payload) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const text = await response.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = text
  }
  return { status: response.status, body, text }
}

/**
 * Install the packed tarball into the isolated profile.
 * @param context - shared run state.
 * @param tarball - absolute path of the packed `.tgz`.
 * @returns exit code and combined output.
 */
async function installBundle(context, tarball) {
  const result = await run(context.dshCmd, ['plugin', '--profile', context.profile, 'add', tarball], {
    cwd: context.workDir,
    env: context.env,
    timeoutSeconds: 300,
  })
  return { ...result, output: `${result.stdout}\n${result.stderr}` }
}

/**
 * Read the installed profile's manifest.
 * @param context - shared run state.
 * @returns the parsed package.json, or undefined.
 */
async function readProfileManifest(context) {
  const text = await readText(join(context.home, 'profiles', context.profile, 'package.json'))
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * Publish the probe package inside the isolated profile.
 *
 * The probe is evidence, not part of the deliverable under test: it creates the
 * real per-preset Sessions the activation checks need, because the plugin reads
 * a session's preset from a Session DSH itself created. It is reached through a
 * `--patch` overlay so the profile's own patch layer — which the settings
 * service also writes when the smoke POSTs global defaults — stays untouched.
 * @param context - shared run state.
 * @returns the absolute path of the overlay file.
 */
async function installProbe(context) {
  const target = join(context.home, 'profiles', context.profile, 'node_modules', 'qa06-probe')
  await rm(target, { recursive: true, force: true })
  await mkdir(target, { recursive: true })
  await cp(join(HERE, 'probe', 'index.js'), join(target, 'index.js'))
  await writeFile(join(target, 'package.json'), `${JSON.stringify({
    name: 'qa06-probe',
    version: '0.0.0',
    private: true,
    type: 'module',
    main: './index.js',
    exports: { '.': './index.js' },
  }, undefined, 2)}\n`)
  const overlay = join(context.workDir, 'probe.patch.yml')
  await writeFile(overlay, ['- insert:', '    - id: qa06-probe', '      name: qa06-probe', ''].join('\n'))
  return overlay
}

/**
 * Signal a boot's whole process group, when that group still exists.
 *
 * `detached: true` made the spawned shell a group leader, and the DSH CLI is a
 * grandchild of it, so signalling the single child leaves the real server
 * holding the port (the note in {@link boot} says the same).
 * @param pid - the group leader pid.
 * @param signal - signal to send.
 */
function signalGroup(pid, signal) {
  if (typeof pid !== 'number') return
  try {
    process.kill(-pid, signal)
  } catch {
    // The group is already gone; a port sweep still runs.
  }
}

/**
 * List the processes listening on one port, and whether the answer is usable.
 *
 * An empty list only means "nothing is listening" when `lsof` actually ran and
 * matched nothing (exit code 1). A missing `lsof` (exit code 127 or a spawn
 * failure) or a timeout leaves the port unverified, and Z1 must say so instead
 * of reporting a released port it never checked.
 * @param port - the TCP port to inspect.
 * @returns the holder pids plus the reason the answer is untrustworthy, if any.
 */
async function portOwners(port) {
  let result
  try {
    result = await run('lsof', ['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-t'], { timeoutSeconds: 20 })
  } catch (error) {
    return { holders: [], unknown: `lsof failed: ${String(error?.message ?? error)}` }
  }
  const holders = String(result.stdout ?? '')
    .split('\n')
    .map(value => value.trim())
    .filter(value => /^[0-9]+$/.test(value))
  if (holders.length > 0) return { holders, unknown: undefined }
  if (result.code === 1) return { holders, unknown: undefined }
  if (result.code === 127) return { holders, unknown: 'lsof is not installed (exit code 127)' }
  return { holders, unknown: `lsof exited ${String(result.code)}: ${String(result.stderr ?? '').trim().slice(0, 200)}` }
}

/**
 * Terminate whatever still listens on one port and report what remains.
 * @param port - the TCP port to release.
 * @returns the leftover holders plus the guard's trustworthiness.
 */
async function releasePort(port) {
  const first = await portOwners(port)
  if (first.holders.length > 0) {
    for (const holder of first.holders) {
      try { process.kill(Number(holder), 'SIGTERM') } catch { /* already gone */ }
    }
    const released = await waitFor(async () => (await portOwners(port)).holders.length === 0, 5000)
    if (!released) {
      const stubborn = await portOwners(port)
      for (const holder of stubborn.holders) {
        try { process.kill(Number(holder), 'SIGKILL') } catch { /* already gone */ }
      }
    }
  }
  // The last read is the one reported: an earlier `unknown` can be a transient
  // state, while a read taken after the kill attempts is the final word.
  return portOwners(port)
}

/**
 * Start `dsh <profile>` and wait for the URL it prints.
 * @param context - shared run state.
 * @param label - log/probe suffix identifying this boot.
 * @param extra - extra CLI flags (the probe overlay lives here).
 * @returns the base origin, launch token, child process and log path.
 */
async function boot(context, label, extra = []) {
  const serverContext = context
  const logPath = join(context.workDir, `${label}.log`)
  const probeOut = join(context.workDir, `${label}.probe.json`)
  await rm(probeOut, { force: true })
  // `detached` makes the shell a process-group leader. The DSH CLI is a
  // grandchild of this process (sh -> dsh), so signalling only the shell would
  // leave the real server holding its port; `shutdown` signals the group.
  const child = spawn('sh', ['-c', `${context.dshCmd} "$@"`, 'smoke',
    '--profile', context.profile, ...extra,
    '--no-open', '--port', '0', '--host', '127.0.0.1'], {
    cwd: context.workDir,
    env: { ...context.env, QA06_PROBE_OUT: probeOut, QA06_PROBE_GENERATION: label },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  let log = ''
  child.stdout.on('data', chunk => { log += chunk })
  child.stderr.on('data', chunk => { log += chunk })
  const ok = await waitFor(() => /http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/.test(log), context.timeoutSeconds * 1000)
  await writeFile(logPath, log)
  if (!ok) {
    // The group, not the shell: `dsh` is a grandchild and owns the port.
    signalGroup(child.pid, 'SIGKILL')
    throw new Error(`boot "${label}" printed no URL; log: ${logPath}\n${log.slice(-2000)}`)
  }
  const match = log.match(/http:\/\/127\.0\.0\.1:(\d+)\/\?token=(\S+)/)
  const base = `http://127.0.0.1:${match[1]}`
  let cookie
  try {
    cookie = await mintCookie(base, match[2])
  } catch (error) {
    // The server is already listening but this boot never reaches the caller's
    // `servers` list, so the `finally` sweep could not release it: signal the
    // group and run the port sweep here, which also records the port for Z1.
    await shutdown({ child, base, context: serverContext }).catch(() => {})
    throw new Error(`boot "${label}" could not exchange its launch token: ${String(error?.message ?? error)}; log: ${logPath}`)
  }
  return { child, base, cookie, logPath, probeOut, context: serverContext, log: () => log }
}

/**
 * Stop a booted server and wait for it to exit.
 * @param server - value returned by `boot`.
 */
/**
 * Stop a booted server and wait until its port is actually released.
 *
 * Signalling the child is not enough: the desktop CLI can hand the listening
 * socket to a process that outlives the shell this script spawned, which then
 * keeps the port open after the smoke finishes. The port recorded from the
 * startup URL is therefore the authority on 'is it gone', and whatever still
 * holds it is terminated directly.
 * @param server - value returned by `boot`.
 */
async function shutdown(server) {
  if (server === undefined) return
  const pid = server.child.pid
  signalGroup(pid, 'SIGTERM')
  await new Promise(done => setTimeout(done, 1000))
  const port = new URL(server.base).port
  await releasePort(port)
  signalGroup(pid, 'SIGKILL')
  // One more read after the group signal: the shell's death may release the
  // last holder, and the reported state must be the final one. An unusable
  // `lsof` short-circuits the wait, because polling cannot make it trustworthy.
  const settled = await portOwners(port)
  const final = settled.unknown !== undefined
    ? settled
    : await waitFor(async () => {
        const found = await portOwners(port)
        return found.holders.length === 0 && found.unknown === undefined ? found : undefined
      }, 10000) ?? settled
  server.leftover = final.holders
  server.context?.ports?.push({ port, leftover: final.holders, unknown: final.unknown })
}
/**
 * Wait for this boot's probe result and return it.
 *
 * The probe re-runs whenever DSH replaces one of its dependencies, so the file
 * is taken only once it carries a `finishedAt` marker — an earlier generation
 * could otherwise be read mid-flight.
 * @param server - value returned by `boot`.
 * @returns the parsed probe result, or undefined when it never appeared.
 */
async function readProbe(server) {
  const parsed = await waitFor(async () => {
    const text = await readText(server.probeOut, '')
    if (text.length === 0) return undefined
    try {
      const value = JSON.parse(text)
      return value?.finishedAt === undefined ? undefined : value
    } catch {
      return undefined
    }
  }, 90000)
  return parsed
}

/**
 * Pick the activation-relevant fields out of a config payload.
 * @param body - `/api/agy-mode/config` response body.
 * @returns a compact descriptor used in assertions and reports.
 */
function activationOf(body) {
  return {
    active: body?.active,
    activeSource: body?.activeSource,
    preset: body?.preset,
    rootId: body?.rootId,
    sessionOverride: body?.session?.activeOverride,
  }
}

/**
 * Read activation for every probe session through the production route.
 * @param server - booted web server.
 * @param probe - probe result holding the session ids.
 * @returns one descriptor per preset plus the legacy session.
 */
async function readMatrix(server, probe) {
  const rows = []
  for (const preset of PRESETS) {
    const id = probe?.sessions?.[preset.id]?.sessionId
    if (id === undefined) continue
    const result = await getJson(server.base, `/api/agy-mode/config?sessionId=${encodeURIComponent(id)}`, server.cookie)
    // The label must not be spread over: `activationOf` also reports a `preset`
    // (the session's own preset id), which would silently replace the label.
    rows.push({ ...activationOf(result.body), label: preset.label, status: result.status })
  }
  const legacyId = probe?.sessions?.['legacy-agy']?.sessionId
  const legacy = legacyId === undefined
    ? undefined
    : await getJson(server.base, `/api/agy-mode/config?sessionId=${encodeURIComponent(legacyId)}`, server.cookie)
  return { rows, legacy: legacy === undefined ? undefined : { status: legacy.status, ...activationOf(legacy.body) } }
}

/** Main entry point. */
async function main() {
  const options = parseArgs(process.argv.slice(2))
  const report = {
    tool: 'qa06-smoke',
    startedAt: new Date().toISOString(),
    options,
    dshVersion: undefined,
    packageVersion: undefined,
    checks: [],
    findings: [],
    environment: {},
  }

  const home = options.home ?? await mkdtemp(join(tmpdir(), 'dsh-smoke-agy-'))
  const workDir = `${home}-work`
  await mkdir(home, { recursive: true })
  await mkdir(workDir, { recursive: true })
  await mkdir(join(home, 'profiles'), { recursive: true })

  const context = {
    home,
    workDir,
    profile: options.profile,
    dshCmd: options.dshCmd,
    timeoutSeconds: options.timeoutSeconds,
    // Every DSH invocation inherits this; the caller's own home is never used.
    env: {
      DSH_HOME: home,
      npm_config_cache: process.env.npm_config_cache ?? '/tmp/agycache',
      QA06_PROBE_CWD: workDir,
      QA06_PROBE_PRESETS: PRESETS.map(preset => preset.id).join(','),
    },
  }
  context.ports = []
  report.environment = {
    dshHome: home,
    workDir,
    dshCmd: options.dshCmd,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
  }

  if (!options.json) {
    process.stdout.write(`\ndsh-agy-mode real-DSH smoke\n  DSH_HOME: ${home}\n  command:  ${options.dshCmd}\n\n`)
  }

  const servers = []
  try {
    const version = await run(context.dshCmd, ['--version'], { cwd: workDir, env: context.env, timeoutSeconds: 120 })
    report.dshVersion = version.stdout.trim() || version.stderr.trim()
    const manifest = JSON.parse(await readText(join(REPO_ROOT, 'package.json'), '{}'))
    report.packageVersion = manifest.version
    report.engines = manifest.engines
    if (!options.json) process.stdout.write(`  dsh:      ${report.dshVersion}\n  package:  ${manifest.version} (engines.dsh ${manifest.engines?.dsh})\n\n`)

    // ---- A1: pack + install -------------------------------------------------
    const packDir = join(workDir, 'pack')
    await mkdir(packDir, { recursive: true })
    const pack = await run('npm', ['pack', '--pack-destination', packDir], {
      cwd: REPO_ROOT,
      env: { ...process.env, npm_config_cache: context.env.npm_config_cache },
      timeoutSeconds: 180,
    })
    const tarballName = (pack.stdout.match(/^(\S+\.tgz)$/m) ?? [])[1]
    const tarball = tarballName === undefined ? undefined : join(packDir, tarballName)
    if (tarball === undefined || !existsSync(tarball)) {
      record(report, 'A1', 'npm pack + dsh plugin add', 'fail', `npm pack produced no tarball: ${pack.stdout}${pack.stderr}`)
      throw new Error('cannot continue without a tarball')
    }
    report.tarball = tarballName
    if (options.packOnly) {
      if (!options.json) process.stdout.write(`\ntarball: ${tarball}\n`)
      return report
    }

    const install = await installBundle(context, tarball)
    const profileManifest = await readProfileManifest(context)
    const installed = install.code === 0 && profileManifest?.dependencies?.['dsh-agy-mode'] !== undefined
    record(report, 'A1', 'npm pack + dsh plugin add', installed ? 'pass' : 'fail',
      installed
        ? `${tarballName} installed as ${profileManifest.dependencies['dsh-agy-mode']}`
        : `install exited ${install.code}: ${install.output.trim().split('\n').slice(-6).join(' | ')}`)
    if (!installed) throw new Error('installation failed; later checks need it')

    // ---- A2: composed configuration ----------------------------------------
    const dump = await run(context.dshCmd, ['--profile', context.profile, '--dump-config'], {
      cwd: workDir,
      env: context.env,
      timeoutSeconds: 180,
    })
    await writeFile(join(workDir, 'dump-config.yml'), dump.stdout)
    const dumpText = `${dump.stdout}\n${dump.stderr}`
    const missingRows = EXPECTED_ROWS.filter(row => !new RegExp(`^- id: ${row}$`, 'm').test(dump.stdout))
    const resolutionError = /(cannot find module|ERR_MODULE_NOT_FOUND|ENOENT|failed to load|YAMLParseError)/i.exec(dumpText)
    // The exit code belongs in the verdict: a CLI that fails after printing a
    // half-composed tree must not pass on the rows it managed to emit.
    const a2 = dump.code === 0 && missingRows.length === 0 && resolutionError === null
    record(report, 'A2', '--dump-config composes both Host rows', a2 ? 'pass' : 'fail',
      a2
        ? `agy-planner-config + agy-planner present in ${dump.stdout.split('\n').length} composed lines`
        : `exit=${dump.code} missing rows [${missingRows.join(', ')}] resolution error ${resolutionError?.[0] ?? 'none'}`)
    const rowConfig = /^- id: agy-planner-config\n(?: {2}.*\n)+/m.exec(dump.stdout)?.[0] ?? ''
    const volatileFields = ['planModel', 'planEffort', 'consultModel', 'reviewModel', 'enabledByDefault']
      .filter(field => new RegExp(`^ {4}${field}:`, 'm').test(rowConfig))
    // Both halves used to be printed without being judged: `>= 4` accepted a
    // missing field, and the bundle line was decoration.
    const bundleListed = profileManifest?.dsh?.profile?.bundles?.includes('dsh-agy-mode') === true
    record(report, 'B5', 'config row reads back and the bundle is registered', volatileFields.length === 5 && bundleListed ? 'pass' : 'fail',
      `volatile fields [${volatileFields.join(', ')}] (${volatileFields.length}/5); bundle listed=${bundleListed}`)

    // ---- boot with the probe so real Sessions exist -------------------------
    const overlay = await installProbe(context)
    const first = await boot(context, 'boot-1', ['--patch', overlay])
    servers.push(first)

    const probe = await readProbe(first)
    report.probe = probe?.sessions
    report.probeRoster = probe?.roster
    report.probePlanner = probe?.planner

    // ---- A3: real boot -----------------------------------------------------
    // `did not activate` is the line DSH prints when a profile row fails to
    // activate (`dsh-app-boot`), and it used to pass this check unnoticed even
    // though `docs/VERIFICATION.md` claimed the log carried no such warning.
    const loadErrors = LOAD_ERRORS.exec(first.log())
    const index = await fetch(`${first.base}/`, { headers: { cookie: first.cookie } })
    const a3 = loadErrors === null && index.status === 200
    record(report, 'A3', 'real boot serves the bundle', a3 ? 'pass' : 'fail',
      a3 ? `web index ${index.status}, no plugin load error in boot-1.log` : `load error: ${loadErrors?.[0] ?? `index ${index.status}`}`)

    // ---- F1: the probe itself must be clean --------------------------------
    // Every C/E row below reads this file. A probe that half-ran would leave
    // those rows evaluating an empty matrix, which is exactly the false green
    // the review found, so the probe's own verdict is a check of its own.
    const probeErrors = Array.isArray(probe?.errors) ? probe.errors : ['no probe result']
    const resolveAgyId = probe?.roster?.resolveAgy?.id
    const agyPresetAbsent = Array.isArray(probe?.roster?.list) && !probe.roster.list.includes('agy')
    const bridgeRetired = resolveAgyId !== 'standard'
    const f1 = probe?.ok === true && probeErrors.length === 0 && agyPresetAbsent && bridgeRetired
    record(report, 'F1', 'probe created every session and reported no error', f1 ? 'pass' : 'fail',
      probe === undefined
        ? 'no probe result: the qa06-probe row did not activate'
        : `ok=${probe.ok} agyPresetAbsent=${agyPresetAbsent} resolve("agy")->${String(resolveAgyId)}${probe?.roster?.resolveAgyError === undefined ? '' : ` (${probe.roster.resolveAgyError})`} errors [${probeErrors.join(' | ').slice(0, 600)}]`,
      { probeErrors, resolveAgyId, agyPresetAbsent, resolveAgyError: probe?.roster?.resolveAgyError, sessions: Object.keys(probe?.sessions ?? {}) })

    // ---- F2: `agy-planner` itself activated --------------------------------
    // The HTTP routes are registered by `agy-planner-config` alone, so without
    // this check the 3.9k-line planner row could be completely dead while all
    // 18 route/config checks still pass.
    const planner = probe?.planner
    const registration = planner?.tools?.registration
    const notRegistered = AGY_TOOLS.filter(toolName => registration?.agy?.[toolName] !== true)
    const inactiveCatalog = planner?.tools?.inactive
    const activeCatalog = planner?.tools?.active
    const visibleWhileOff = AGY_TOOLS.filter(toolName => inactiveCatalog?.agy?.[toolName] !== false)
    const hiddenWhileOn = AGY_TOOLS.filter(toolName => activeCatalog?.agy?.[toolName] !== true)
    const controls = planner?.runtime?.controls
    const missingMethods = RUNTIME_METHODS.filter(method => planner?.runtime?.methods?.[method] !== true)
    const missingControls = RUNTIME_CONTROLS.filter(control => controls?.functions?.[control] !== true)
    const liveControlsOk = controls?.live?.interrupt?.interrupted === 0
      && controls?.live?.resetConversation?.hadConversation === false
      && (controls?.errors ?? []).length === 0
    const promptEntries = PROMPT_CONTEXTS.map(contextName => [contextName, planner?.prompts?.contexts?.[contextName]])
    const missingPromptContexts = promptEntries.filter(([, entry]) => entry?.registered !== true).map(([contextName]) => contextName)
    // `required: true` is what keeps a context in a Minimal preset (the probe
    // records it per context); losing it drops the guidance silently, so it is part
    // of the verdict instead of a printed extra.
    const notRequiredPromptContexts = promptEntries
      .filter(([, entry]) => entry?.required !== true)
      .map(([contextName]) => contextName)
    // The guidance must render for an activated session and stay empty for an
    // inactive one: non-empty/empty is the per-session injection (ARCH-04).
    const promptRenderWrong = promptEntries
      .filter(([, entry]) => entry?.registered === true && !((entry.active ?? 0) > 0 && entry.inactive === 0))
      .map(([contextName, entry]) => `${contextName} active=${String(entry?.active)} inactive=${String(entry?.inactive)}`)
    const variable = planner?.prompts?.variable
    const variableOk = variable?.registered === true && (variable.active ?? 0) > 0 && variable.inactive === 0
    // The probe switches a Session on for the catalog comparison; it must put
    // the previous override back, or the next generation would read the probe's
    // state instead of the state the restart check wrote.
    const activationRestored = planner?.tools?.toggle?.restored === true
    // The probe's own errors were printed but never judged: a candidate Session
    // whose `agents.get` threw while another one succeeded passed unnoticed.
    const plannerErrors = Array.isArray(planner?.errors) ? planner.errors : []
    const f2 = notRegistered.length === 0
      && visibleWhileOff.length === 0
      && hiddenWhileOn.length === 0
      && missingMethods.length === 0
      && missingControls.length === 0
      && liveControlsOk
      && missingPromptContexts.length === 0
      && notRequiredPromptContexts.length === 0
      && promptRenderWrong.length === 0
      && variableOk
      && activationRestored
      && plannerErrors.length === 0
    record(report, 'F2', 'agy-planner activated: tools, controls and prompt contexts', f2 ? 'pass' : 'fail',
      f2
        ? `five tools registered (${registration?.api ?? 'no api'}) and ${activeCatalog?.entries ?? '?'}-entry catalog shows them on / hides them off; controls [${RUNTIME_CONTROLS.join(', ')}]; contexts [${PROMPT_CONTEXTS.join(', ')}] render active-only and are all \`required\``
        : `unregistered [${notRegistered.join(', ')}] visibleWhileOff [${visibleWhileOff.join(', ')}] hiddenWhileOn [${hiddenWhileOn.join(', ')}] missingMethods [${missingMethods.join(', ')}] missingControls [${missingControls.join(', ')}] liveControls=${liveControlsOk} missingContexts [${missingPromptContexts.join(', ')}] notRequired [${notRequiredPromptContexts.join(', ')}] renderWrong [${promptRenderWrong.join(', ')}] variable=${variableOk} overrideRestored=${activationRestored} plannerErrors [${plannerErrors.join(' | ').slice(0, 400)}]`,
      { registration, inactiveCatalog, activeCatalog, runtime: planner?.runtime, prompts: planner?.prompts })

    // ---- B4: config route --------------------------------------------------
    const blank = await getJson(first.base, '/api/agy-mode/config?sessionId=qa06-unused', first.cookie)
    const shapeOk = blank.status === 200
      && typeof blank.body?.active === 'boolean'
      && typeof blank.body?.activeSource === 'string'
      && typeof blank.body?.defaults === 'object'
      && typeof blank.body?.defaults?.activation?.enabledByDefault === 'boolean'
    record(report, 'B4', 'GET /api/agy-mode/config', shapeOk ? 'pass' : 'fail',
      `${blank.status} ok=${blank.body?.ok} active=${blank.body?.active} activeSource=${blank.body?.activeSource}`)

    // A route that declares no `auth` field gets DSH 0.4's `required` policy, so
    // an unauthenticated socket must be refused while the page's own cookie is
    // accepted. Both halves are recorded: only the pair proves the policy.
    const anonymous = await fetch(`${first.base}/api/agy-mode/config?sessionId=qa06-unused`)
    record(report, 'B4a', 'route auth policy on this DSH', shapeOk && [401, 403].includes(anonymous.status) ? 'pass' : 'fail',
      `cookieless GET -> ${anonymous.status}; cookie GET -> ${blank.status} (page authenticates the request, not the socket)`,
      { anonymousStatus: anonymous.status, authenticatedStatus: blank.status })

    // ---- C6 / C7 / C8: activation matrix -----------------------------------
    const off = await readMatrix(first, probe)
    const allOff = off.rows.length === PRESETS.length
      && off.rows.every(entry => entry.active === false && entry.activeSource === 'global-default')
    record(report, 'C6', 'per-preset activation, defaults off', allOff ? 'pass' : 'fail',
      off.rows.map(entry => `${entry.label}=${entry.active}/${entry.activeSource}`).join(' ') || 'probe produced no sessions')

    // Turn the preset allow-list on for PTC / Creator / Minimal only.
    const allow = await postJson(first.base, '/api/agy-mode/config', first.cookie, {
      scope: 'global',
      activation: { enabledByDefault: false, defaultPresets: 'ptc,cordis,minimal' },
    })
    const on = await readMatrix(first, probe)
    const expected = { Standard: false, PTC: true, Creator: true, Minimal: true }
    const presetDefaultOk = allow.status === 200 && on.rows.length === PRESETS.length
      && on.rows.every(entry => entry.active === expected[entry.label])
      && on.rows.filter(entry => entry.label !== 'Standard').every(entry => entry.activeSource === 'preset-default')
    record(report, 'C6', 'per-preset activation follows the preset allow-list', presetDefaultOk ? 'pass' : 'fail',
      on.rows.map(entry => `${entry.label}=${entry.active}/${entry.activeSource}`).join(' '))
    report.activationMatrix = { defaultsOff: off.rows, presetAllowList: on.rows, legacy: on.legacy }

    // An explicit per-session switch beats the preset default in both directions.
    const standardId = probe?.sessions?.standard?.sessionId
    const legacyId = probe?.sessions?.['legacy-agy']?.sessionId
    const sessionOn = standardId === undefined
      ? undefined
      : await postJson(first.base, '/api/agy-mode/config', first.cookie, { sessionId: standardId, active: true })
    const switchOk = sessionOn?.body?.active === true && sessionOn?.body?.activeSource === 'session'
    record(report, 'C6', 'explicit session switch wins over defaults', switchOk ? 'pass' : 'fail',
      `Standard -> ${sessionOn?.body?.active}/${sessionOn?.body?.activeSource} (override=${sessionOn?.body?.session?.activeOverride})`)

    // ---- C7: child inherits the task root ----------------------------------
    const childId = probe?.sessions?.child?.sessionId
    const child = childId === undefined
      ? undefined
      : await getJson(first.base, `/api/agy-mode/config?sessionId=${encodeURIComponent(childId)}`, first.cookie)
    const childOk = child?.body?.rootId === standardId
      && child?.body?.active === true
      && child?.body?.activeSource === 'session'
    record(report, 'C7', 'child session inherits the task root', childOk ? 'pass' : 'fail',
      child === undefined
        ? 'probe produced no child session'
        : `child rootId=${child.body?.rootId} active=${child.body?.active}/${child.body?.activeSource} (root ${standardId})`)

    // ---- C8: retired legacy `agy` preset -----------------------------------
    // The v1.8.0 contract removed the legacy-preset activation branch and the
    // preset bridge: an old session follows the same defaults as every preset
    // and therefore stays off while the allow-list only names ptc/cordis/minimal.
    const legacyOk = on.legacy?.active === false && on.legacy?.activeSource === 'global-default'
    record(report, 'C8', 'retired legacy agentPreset "agy" no longer auto-activates', legacyOk ? 'pass' : 'fail',
      on.legacy === undefined
        ? 'probe produced no legacy session'
        : `preset=${on.legacy.preset} active=${on.legacy.active}/${on.legacy.activeSource} (resolve("agy") -> ${String(probe?.roster?.resolveAgy?.id)}; bridge retired)`)

    const sessionOff = legacyId === undefined
      ? undefined
      : await postJson(first.base, '/api/agy-mode/config', first.cookie, { sessionId: legacyId, active: false })
    const legacyOffOk = sessionOff?.body?.active === false && sessionOff?.body?.activeSource === 'session'
    record(report, 'C8', 'explicit session switch still applies to a legacy agy session', legacyOffOk ? 'pass' : 'fail',
      sessionOff === undefined ? 'no legacy session' : `legacy -> ${sessionOff.body?.active}/${sessionOff.body?.activeSource}`)

    // ---- E11: orchestration snapshot --------------------------------------
    const snapshot = standardId === undefined
      ? undefined
      : await getJson(first.base, `/api/agy-mode/orchestration?sessionId=${encodeURIComponent(standardId)}`, first.cookie)
    const snapshotBody = snapshot?.body ?? {}
    const present = SNAPSHOT_BLOCKS.filter(block => snapshotBody[block] !== undefined)
    // The route answers for the Session asked about, and that Session was
    // switched on moments ago: asserting both proves the snapshot is this
    // task's, not merely a well-shaped object.
    const contract = standardId !== undefined
      && snapshotBody.sessionId === standardId
      && snapshotBody.active === true
      && snapshotBody.derived !== undefined
      && snapshotBody.budget !== undefined
      && Array.isArray(snapshotBody.seats)
      && Array.isArray(snapshotBody.steps)
    const e11 = snapshot?.status === 200 && contract
    record(report, 'E11', 'orchestration snapshot route', e11 ? 'pass' : 'fail',
      `${snapshot?.status} sessionId=${String(snapshotBody.sessionId)} (asked ${String(standardId)}) active=${String(snapshotBody.active)}; always-on [seats, steps, budget, derived, active] present; data-dependent blocks [${present.join(', ')}] of [${SNAPSHOT_BLOCKS.join(', ')}]`,
      { blocksPresent: present, blocksAbsent: SNAPSHOT_BLOCKS.filter(block => snapshotBody[block] === undefined) })

    // ---- D9: restart keeps state ------------------------------------------
    const beforeRestart = await getJson(first.base, `/api/agy-mode/config?sessionId=${encodeURIComponent(standardId ?? 'qa06-unused')}`, first.cookie)
    await shutdown(first)
    servers.pop()
    const second = await boot(context, 'boot-2', ['--patch', overlay])
    servers.push(second)
    const afterRestart = await getJson(second.base, `/api/agy-mode/config?sessionId=${encodeURIComponent(standardId ?? 'qa06-unused')}`, second.cookie)
    // A 200 alone does not prove the persisted state was read back: `ok` is the
    // route's own verdict, and the values below are the ones just written.
    const defaultsKept = afterRestart.status === 200
      && afterRestart.body?.ok === true
      && afterRestart.body?.defaults?.activation?.defaultPresets?.join(',') === 'ptc,cordis,minimal'
    const overrideKept = standardId !== undefined
      && afterRestart.body?.ok === true
      && afterRestart.body?.session?.activeOverride === true
      && afterRestart.body?.activeSource === 'session'
    record(report, 'D9', 'defaults and session activation survive a restart', defaultsKept && overrideKept ? 'pass' : 'fail',
      `defaultPresets before=[${beforeRestart.body?.defaults?.activation?.defaultPresets}] after=[${afterRestart.body?.defaults?.activation?.defaultPresets}]; override after=${afterRestart.body?.session?.activeOverride} source=${afterRestart.body?.activeSource} (${afterRestart.status})`,
      { probeReused: (await readProbe(second))?.sessions?.standard?.reused === true })

    const orchestrationAfterRestart = standardId === undefined
      ? undefined
      : await getJson(second.base, `/api/agy-mode/orchestration?sessionId=${encodeURIComponent(standardId)}`, second.cookie)
    // A fresh process has not resumed this Session, so the snapshot route
    // answers with its own {"error":"session not found"} while the config route
    // still resolves it: that pair proves the routes were registered again
    // without a duplicate-registration failure.
    //
    // The config answer is part of the verdict, and a snapshot that did answer
    // must be this Session's and structurally complete; only the 404's own
    // error code is accepted as the alternative evidence.
    const restartSnapshot = orchestrationAfterRestart?.body
    const orchestrationReachable = orchestrationAfterRestart?.status === 200
      ? restartSnapshot?.sessionId === standardId && typeof restartSnapshot?.active === 'boolean'
      : restartSnapshot?.ok === false && restartSnapshot?.error === 'session not found'
    const reRegistered = afterRestart.status === 200
      && afterRestart.body?.ok === true
      && orchestrationReachable
    record(report, 'D9', 'routes re-registered once after restart', reRegistered ? 'pass' : 'fail',
      `config ${afterRestart.status} ok=${String(afterRestart.body?.ok)}, orchestration ${orchestrationAfterRestart?.status} (${typeof restartSnapshot === 'object' ? restartSnapshot?.error ?? `sessionId=${String(restartSnapshot?.sessionId)}` : 'non-json'})`,
      { orchestrationReachable, restartSnapshot })
    await shutdown(second)
    servers.pop()

    // ---- B4: the POST write reached durable storage ------------------------
    // `/"activation"/` was not enough. `snapshot()` always serialises that key —
    // even as `[]` — and the probe's own `setActivation` switch-and-restore armed
    // a flush inside boot-1, so an empty array made the old check pass before any
    // POST happened (review round 2, N3). The document is parsed and the two
    // overrides the POSTs wrote are asserted by value; an unparseable file is a
    // failure with its own message, never a silent pass.
    const stateFile = join(home, 'agy-mode-state.json')
    const stateText = await readText(stateFile, '')
    let stateDoc
    let stateParseError
    try {
      stateDoc = JSON.parse(stateText)
    } catch (error) {
      stateParseError = error instanceof Error ? error.message : String(error)
    }
    // The on-disk shape is `[[sessionId, boolean], …]` (`state-store.js` snapshot).
    const activationPairs = Array.isArray(stateDoc?.activation) ? stateDoc.activation : undefined
    const overrideOf = id => activationPairs?.find(pair => Array.isArray(pair) && pair[0] === id)?.[1]
    const standardOverride = standardId === undefined ? undefined : overrideOf(standardId)
    const legacyOverride = legacyId === undefined ? undefined : overrideOf(legacyId)
    const expectedOverrides = `${String(standardId)}=true${legacyId === undefined ? '' : ` and ${String(legacyId)}=false`}`
    const stateOk = activationPairs !== undefined
      && standardId !== undefined
      && standardOverride === true
      && (legacyId === undefined || legacyOverride === false)
    record(report, 'B4', 'POST writes persist inside the isolated DSH_HOME', stateOk ? 'pass' : 'fail',
      stateOk
        ? `${stateFile} stores ${expectedOverrides}`
        : stateParseError !== undefined
          ? `${stateFile} is unparseable (${stateParseError}); expected ${expectedOverrides}`
          : `${stateFile} stores activation ${JSON.stringify(activationPairs ?? null)}; expected ${expectedOverrides}`,
      { standardOverride, legacyOverride, stateParseError })

    // ---- D10: remove + reinstall (reload path) -----------------------------
    const removal = await run(context.dshCmd, ['plugin', '--profile', context.profile, 'remove', 'dsh-agy-mode'], {
      cwd: workDir,
      env: context.env,
      timeoutSeconds: 300,
    })
    const afterRemoval = await readProfileManifest(context)
    const removed = afterRemoval?.dependencies?.['dsh-agy-mode'] === undefined
    const reinstall = await installBundle(context, tarball)
    // No probe overlay here: this boot must look like production, and the route
    // under test answers for an unknown session id.
    const third = await boot(context, 'boot-3')
    servers.push(third)
    const afterReinstall = await getJson(third.base, '/api/agy-mode/config?sessionId=qa06-unused', third.cookie)
    const duplicate = /(duplicate route|already registered)/i.exec(third.log())
    // `ok: true` is the route's own verdict that the config bridge answered:
    // a 200 with {"error":...} or a non-JSON page body would mean the route set
    // below is not the one that used to exist.
    const reinstallAnswered = afterReinstall.status === 200
      && afterReinstall.body?.ok === true
      && typeof afterReinstall.body?.active === 'boolean'
    const d10 = removal.code === 0 && removed && reinstall.code === 0 && reinstallAnswered && duplicate === null
    record(report, 'D10', 'remove + reinstall leaves one working route set', d10 ? 'pass' : 'fail',
      `remove=${removal.code} removed=${removed} reinstall=${reinstall.code} GET=${afterReinstall.status} ok=${String(afterReinstall.body?.ok)} duplicate-route=${duplicate === null ? 'none' : duplicate[0]}`)
    await shutdown(third)
    servers.pop()
  } catch (error) {
    report.findings.push(String(error?.stack ?? error))
    if (!report.checks.some(check => check.status === 'fail')) {
      record(report, 'RUN', 'smoke run', 'fail', String(error?.message ?? error))
    }
  } finally {
    for (const server of servers) await shutdown(server).catch(() => {})
    report.ports = context.ports ?? []
    // Z1 has three outcomes, not two. `lsof` is the only thing that can prove a
    // port was released, so a host without it (or a `lsof` that errored) must
    // report "could not verify" instead of the empty list it never obtained.
    const leaked = report.ports.filter(entry => entry.leftover.length > 0)
    const unverified = report.ports.filter(entry => entry.leftover.length === 0 && entry.unknown !== undefined)
    if (report.ports.length === 0) {
      record(report, 'Z1', 'no listening port left behind', 'skip',
        'no booted server recorded a port, so there was nothing to verify')
    } else if (leaked.length > 0) {
      record(report, 'Z1', 'no listening port left behind', 'fail',
        `still listening: ${leaked.map(entry => `${entry.port}=${entry.leftover.join(',')}`).join(' ')}`)
    } else if (unverified.length > 0) {
      record(report, 'Z1', 'no listening port left behind', 'skip',
        `could not verify ${unverified.map(entry => `${entry.port} (${String(entry.unknown)})`).join(', ')}: the port guard needs lsof`)
    } else {
      record(report, 'Z1', 'no listening port left behind', 'pass',
        `${report.ports.length} boot(s), every port released`)
    }
    report.finishedAt = new Date().toISOString()
    const failed = report.checks.filter(check => check.status === 'fail').length
    report.summary = {
      passed: report.checks.filter(check => check.status === 'pass').length,
      failed,
      skipped: report.checks.filter(check => check.status === 'skip').length,
    }
    const reportPath = join(context.workDir, 'report.json')
    await writeFile(reportPath, `${JSON.stringify(report, undefined, 2)}\n`).catch(() => {})
    if (options.json) {
      process.stdout.write(`${JSON.stringify(report, undefined, 2)}\n`)
    } else {
      process.stdout.write(`\n  passed ${report.summary.passed}, failed ${report.summary.failed}, skipped ${report.summary.skipped}\n`)
      process.stdout.write(`  report: ${reportPath}\n`)
      process.stdout.write(`  DSH_HOME: ${home}${options.keep ? ' (kept)' : ''}\n\n`)
    }
    if (!options.keep) {
      await rm(workDir, { recursive: true, force: true }).catch(() => {})
      await rm(home, { recursive: true, force: true }).catch(() => {})
    }
    process.exitCode = failed === 0 ? 0 : 1
  }
  return report
}

await main()
