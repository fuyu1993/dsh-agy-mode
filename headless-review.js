/*
 * Antigravity planner — standalone headless review CLI (ECO-01).
 *
 * This module never imports DSH/Cordis. It reuses the same review core, repo
 * policy/redaction/preflight modules and pure verdict helpers as the in-DSH
 * runtime, so a pre-push hook or a CI job reaches the same decision as
 * `agy_review`.
 *
 * Compliance model (Google Antigravity Additional Terms of Service):
 *   - local mode (default outside CI): use the user's already signed-in
 *     `agy` on this one machine. It never reads OAuth token files and never
 *     asks for personal OAuth to be shared.
 *   - API mode (default when CI=true, or explicit `--auth-mode api`): spend
 *     through official API/GCP billing only. Every invocation passes a
 *     one-time `--settings '{"modelProvider":"gemini"}'` and inherits the
 *     official credential environment variables listed in
 *     `API_CREDENTIAL_ENV`. Personal OAuth is never a fallback.
 *   - CI guard: `CI=1|true|yes` (case-insensitive) without a compliant
 *     API/GCP credential signal is refused with exit 3 and an explicit
 *     warning; `--auth-mode local` is refused under CI as well.
 *
 * Credential detection rules (presence only; values are never read, logged,
 * printed or passed in argv by this module):
 *   - Gemini API / AI Studio BYOK / Vertex Express API key:
 *     GEMINI_API_KEY, GOOGLE_API_KEY, VERTEX_API_KEY (non-empty after trim)
 *   - Google Cloud / Vertex AI PAYG project:
 *     GOOGLE_CLOUD_PROJECT, GCLOUD_PROJECT (non-empty after trim)
 *     (actual ADC/Workload Identity authorization is enforced by agy/Google)
 *   - Application Default Credentials pointer:
 *     GOOGLE_APPLICATION_CREDENTIALS (non-empty after trim)
 *
 * Output formats: text, json (stable schemaVersion=1), sarif (SARIF 2.1.0 for
 * GitHub Code Scanning) and github (escaped workflow commands). stdout carries
 * only the selected format; human warnings go to stderr.
 *
 * Exit codes: 0 pass or no changes; 1 review failed/blocked (findings, partial
 * review, preflight failure, agy failure, malformed output, diff/base errors);
 * 2 CLI usage error; 3 authentication/compliance refusal.
 *
 * @module dsh-agy-mode/headless-review
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  LOW_PRIORITY_DIFF_RE,
  PROMPT_LIMIT_BYTES,
  STDIN_PROMPT_LIMIT_BYTES,
  clipToUnits,
  porcelainPath,
  prioritizeAndClipDiff,
  promptUnits,
  splitDiffChunks,
} from './agy-git.js'
import { compileGlobs } from './repo-config.js'
import { collectDiffCore, createNodeRunCommand, fetchDiffStatCore, loadReviewRepoPolicyCore } from './review-core.js'
import { compileExtraRedactionRules, redactText } from './planner/redaction.js'
import { buildPreflightEnv, clipPreflightOutput } from './planner/preflight-security.js'
import { parseTestEvidence } from './planner/evidence-parser.js'
import { buildSafetyArgv } from './planner/cli-policy.js'
import { getReviewProfile, isReviewProfileId, mergeReviewProfile } from './review-profiles.js'
import {
  REVIEW_SCHEMA,
  findingIdOf,
  gradingRulesFor,
  preflightSummary,
  renderReview,
  resolveVerdict,
  validateStructuredReview,
} from './planner/review.js'
import { createStreamParser } from './stream-parser.js'

/** Stable JSON schema identifier and version for machine consumers. */
export const HEADLESS_REVIEW_SCHEMA = 'dsh-agy.review'
export const HEADLESS_REVIEW_SCHEMA_VERSION = 1

/** Documented process exit codes. */
export const EXIT_CODES = Object.freeze({
  OK: 0,
  REVIEW_FAILED: 1,
  USAGE_ERROR: 2,
  AUTH_REFUSED: 3,
})

/** Official credential environment variable families (names only). */
export const API_CREDENTIAL_ENV = Object.freeze({
  apiKeys: Object.freeze(['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'VERTEX_API_KEY']),
  gcpProjects: Object.freeze(['GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT', 'CLOUDSDK_CORE_PROJECT']),
  adc: Object.freeze(['GOOGLE_APPLICATION_CREDENTIALS']),
})

/** Values of CI that mean "continuous integration / shared automation". */
export const CI_TRUTHY_RE = /^(?:1|true|yes)$/i

/** Default review diff budget (same as the runtime's diffMaxBytes default). */
export const DEFAULT_DIFF_BUDGET_UNITS = 160_000
/** Default agy timeout, matching the runtime timeoutSeconds default. */
export const DEFAULT_AGY_TIMEOUT_SECONDS = 900
/** Default repository preflight timeout, matching the runtime default. */
export const DEFAULT_PREFLIGHT_TIMEOUT_SECONDS = 180
/** SARIF 2.1.0 schema URI accepted by GitHub Code Scanning. */
export const SARIF_SCHEMA_URI = 'https://json.schemastore.org/sarif-2.1.0.json'

export const FORMATS = Object.freeze(['text', 'json', 'sarif', 'github'])
export const AUTH_MODES = Object.freeze(['local', 'api'])
export const LARGE_DIFF_MODES = Object.freeze(['repo', 'strict'])

const MODULE_DIR = dirname(fileURLToPath(import.meta.url))

/** Package version for tool metadata; falls back safely if the file is absent. */
export const TOOL_VERSION = (() => {
  try {
    const parsed = JSON.parse(readFileSync(join(MODULE_DIR, 'package.json'), 'utf8'))
    return typeof parsed.version === 'string' && parsed.version.length > 0 ? parsed.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

const TOOL_NAME = 'dsh-agy'
const REVIEW_PROFILE_IDS_KNOWN = ['security', 'performance', 'accessibility', 'api-compatibility']
const KNOWN_POLICY_FIELDS = ['rubric', 'focus', 'profile', 'ignoreGlobs', 'downweightGlobs', 'preflightCommand', 'redactionPatterns']

/** A CLI argument error mapped to exit code 2. */
export class CliUsageError extends Error {
  constructor(message) {
    super(message)
    this.name = 'CliUsageError'
    this.exitCode = EXIT_CODES.USAGE_ERROR
  }
}

const USAGE_TEXT = [
  'Usage:',
  '  dsh-agy review [options]',
  '  dsh-agy --help | --version',
].join('\n')

const HELP_TEXT = [
  USAGE_TEXT,
  '',
  'Run the same diff-first review gate as DSH\'s agy_review, without the DSH runtime.',
  '',
  'Review options:',
  '  --base <ref>          Compare the working tree with <ref>; default: HEAD',
  '  --format <format>     text (default), json, sarif or github',
  '  --auth-mode <mode>    local or api; default: api when CI=1|true|yes, else local',
  '  --cwd <dir>           Repository/package directory to review; default: current directory',
  '  --agy <path>          agy executable override (also DSH_AGY_COMMAND); default: agy',
  '  --large-diff-mode <mode>',
  '                        repo (default) auto-switches an over-budget/clipped diff to one',
  '                        repository-wide review; strict keeps diff-only and marks PARTIAL',
  '  --no-preflight        Do not run the trusted repository preflight command',
  '  -h, --help            Show this help',
  '  --version             Show the dsh-agy version',
  '',
  'Authentication and compliance (Google Antigravity Additional Terms of Service):',
  '  local  Uses the already signed-in agy on this single machine. Personal OAuth',
  '         credentials are never extracted or reused for shared CI.',
  '  api    Uses official API/GCP billing and passes a one-time',
  '         --settings \'{"modelProvider":"gemini"}\' to agy on every call.',
  '  CI=true (or 1/yes) defaults to api. Without a compliant API/GCP credential',
  '  signal the CLI warns on stderr and exits 3; it never falls back to personal',
  '  OAuth. --auth-mode local is also refused while CI is truthy.',
  '',
  '  Credential detection rules (non-empty environment variable values only;',
  '  values are never read, logged or printed):',
  '    GEMINI_API_KEY, GOOGLE_API_KEY, VERTEX_API_KEY',
  '      Gemini API / AI Studio BYOK / Vertex Express API key',
  '    GOOGLE_CLOUD_PROJECT, GCLOUD_PROJECT, CLOUDSDK_CORE_PROJECT',
  '      Google Cloud / Vertex AI PAYG project (ADC/Workload Identity authorized by agy)',
  '    GOOGLE_APPLICATION_CREDENTIALS',
  '      Application Default Credentials pointer',
  '',
  '  A trusted repository preflight command (from .dsh-agy.json) runs by default',
  '  with a minimal allowlisted environment; preflight failure blocks before agy.',
  '',
  'Output formats:',
  '  text    Human-readable review (default)',
  '  json    One JSON object with stable schemaVersion=1 on stdout',
  '  sarif   SARIF 2.1.0 with tool.driver.rules and results for GitHub Code Scanning',
  '  github  GitHub Actions workflow commands with percent-encoded data/properties',
  '',
  'Exit codes:',
  '  0  Review passed, or there were no changes to review',
  '  1  Review failed/blocked: findings, partial review, preflight failure, agy failure,',
  '     malformed output, or base/diff collection error',
  '  2  Usage or argument error',
  '  3  Authentication/compliance refusal (for example CI without API/GCP credentials)',
].join('\n')

export function helpText() {
  return HELP_TEXT
}

export function usageText() {
  return USAGE_TEXT
}

/** Whether CI is truthy by the documented rules. */
export function detectCI(env = process.env) {
  const value = env?.CI
  return typeof value === 'string' && CI_TRUTHY_RE.test(value.trim())
}

function envPresent(env, name) {
  const value = env?.[name]
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * Detect official API/GCP credential signals in the environment.
 * Presence only: credential values are never read into outputs or argv.
 */
export function detectApiCredentials(env = process.env) {
  const keys = API_CREDENTIAL_ENV.apiKeys.filter(name => envPresent(env, name))
  const projects = API_CREDENTIAL_ENV.gcpProjects.filter(name => envPresent(env, name))
  const adc = API_CREDENTIAL_ENV.adc.filter(name => envPresent(env, name))
  const providers = []
  if (keys.includes('GEMINI_API_KEY')) providers.push('gemini-api-key')
  if (keys.some(name => name !== 'GEMINI_API_KEY')) providers.push('vertex-express-api-key')
  if (projects.length > 0) providers.push('google-cloud-project')
  if (adc.length > 0) providers.push('adc')
  const signals = [...keys, ...projects, ...adc]
  return {
    compliant: signals.length > 0,
    providers,
    signals,
    keys,
    projects,
    adc,
  }
}

function credentialAdvice() {
  return 'Set GEMINI_API_KEY (official Gemini API billing; dsh-agy passes --settings \'{"modelProvider":"gemini"}\') or provide Google Cloud/Vertex ADC via GOOGLE_APPLICATION_CREDENTIALS / GOOGLE_CLOUD_PROJECT.'
}

/**
 * Resolve the auth track and enforce the CI compliance guard before any agy
 * process is launched. Never falls back from api to local OAuth.
 */
export function resolveAuth({ requestedMode, env = process.env } = {}) {
  const ci = detectCI(env)
  const mode = requestedMode === undefined ? (ci ? 'api' : 'local') : requestedMode
  const credentials = detectApiCredentials(env)
  if (mode !== 'local' && mode !== 'api') {
    return {
      ok: false,
      mode,
      ci,
      credentials,
      code: 'invalid_auth_mode',
      usageError: true,
      warning: `invalid auth mode ${JSON.stringify(mode)}; expected local or api`,
    }
  }
  if (mode === 'local') {
    if (ci) {
      return {
        ok: false,
        mode,
        ci,
        credentials,
        provider: 'personal-oauth',
        code: 'ci_local_auth_refused',
        warning: 'CI=true detected: refusing local authentication. Personal Antigravity OAuth credentials are for one person on one machine only and must not be used for shared team CI queues; doing so can suspend the account and there is only one appeal. Use --auth-mode api with official API/GCP credentials instead.',
      }
    }
    return { ok: true, mode, ci, credentials, provider: 'local-agy' }
  }
  if (!credentials.compliant) {
    if (ci) {
      return {
        ok: false,
        mode,
        ci,
        credentials,
        provider: 'api',
        code: 'ci_api_credentials_missing',
        warning: `CI=true detected but no compliant API/GCP credentials were found (checked ${API_CREDENTIAL_ENV.apiKeys.join(', ')}, ${API_CREDENTIAL_ENV.gcpProjects.join(', ')}, ${API_CREDENTIAL_ENV.adc.join(', ')}). Personal Antigravity OAuth credentials are not allowed for shared CI; refusing instead of falling back to the local signed-in CLI. ${credentialAdvice()}`,
      }
    }
    return {
      ok: false,
      mode,
      ci,
      credentials,
      provider: 'api',
      code: 'api_credentials_missing',
      warning: `API auth mode requires official API/GCP credentials, but none were found (checked ${API_CREDENTIAL_ENV.apiKeys.join(', ')}, ${API_CREDENTIAL_ENV.gcpProjects.join(', ')}, ${API_CREDENTIAL_ENV.adc.join(', ')}). Refusing instead of falling back to personal OAuth. ${credentialAdvice()}`,
    }
  }
  return { ok: true, mode, ci, credentials, provider: credentials.providers[0] }
}

/** Parse argv into review options; throws CliUsageError (exit 2). */
export function parseCliArgs(argv = []) {
  const args = Array.isArray(argv) ? [...argv] : []
  if (args.length === 0) return { command: null, help: false, version: false }
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    return { command: null, help: true, version: false }
  }
  if (args.length === 1 && (args[0] === '--version' || args[0] === '-v')) {
    return { command: null, help: false, version: true }
  }
  const command = args.shift()
  if (command !== 'review') {
    throw new CliUsageError(`unknown command ${JSON.stringify(command)}; expected review`)
  }
  const options = {
    command: 'review',
    format: 'text',
    authMode: undefined,
    base: undefined,
    cwd: undefined,
    agy: undefined,
    largeDiffMode: undefined,
    preflight: true,
    help: false,
    version: false,
  }
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]
    if (token === '--help' || token === '-h') { options.help = true; continue }
    if (token === '--version' || token === '-v') { options.version = true; continue }
    if (token === '--no-preflight') { options.preflight = false; continue }
    if (!token.startsWith('--')) {
      throw new CliUsageError(`unexpected argument ${JSON.stringify(token)}`)
    }
    let name = token
    let inlineValue
    const eq = token.indexOf('=')
    if (eq !== -1) {
      name = token.slice(0, eq)
      inlineValue = token.slice(eq + 1)
    }
    const takeValue = () => {
      if (inlineValue !== undefined) return inlineValue
      index += 1
      if (index >= args.length) throw new CliUsageError(`option ${name} requires a value`)
      return args[index]
    }
    switch (name) {
      case '--base': {
        const value = takeValue().trim()
        if (value.length === 0) throw new CliUsageError('--base requires a non-empty git ref')
        if (value.startsWith('-') || /[\0\r\n]/.test(value)) {
          throw new CliUsageError(`invalid --base ref ${JSON.stringify(value)}`)
        }
        options.base = value
        break
      }
      case '--format': {
        const value = takeValue().trim().toLowerCase()
        if (!FORMATS.includes(value)) {
          throw new CliUsageError(`invalid --format ${JSON.stringify(value)}; expected ${FORMATS.join(', ')}`)
        }
        options.format = value
        break
      }
      case '--auth-mode': {
        const value = takeValue().trim().toLowerCase()
        if (!AUTH_MODES.includes(value)) {
          throw new CliUsageError(`invalid --auth-mode ${JSON.stringify(value)}; expected ${AUTH_MODES.join(', ')}`)
        }
        options.authMode = value
        break
      }
      case '--cwd': {
        const value = takeValue().trim()
        if (value.length === 0) throw new CliUsageError('--cwd requires a non-empty directory')
        options.cwd = value
        break
      }
      case '--agy': {
        const value = takeValue().trim()
        if (value.length === 0) throw new CliUsageError('--agy requires a non-empty executable')
        options.agy = value
        break
      }
      case '--large-diff-mode': {
        const value = takeValue().trim().toLowerCase()
        if (!LARGE_DIFF_MODES.includes(value)) {
          throw new CliUsageError(`invalid --large-diff-mode ${JSON.stringify(value)}; expected ${LARGE_DIFF_MODES.join(', ')}`)
        }
        options.largeDiffMode = value
        break
      }
      default:
        throw new CliUsageError(`unknown option ${JSON.stringify(name)}`)
    }
  }
  return options
}

/** Run one child process with bounded capture, timeout and abort support. */
function runChildProcess({
  command,
  args = [],
  cwd,
  env,
  stdin,
  signal,
  timeoutMs,
  maxStdout = 8 * 1024 * 1024,
  maxStderr = 512 * 1024,
  spawnImpl = spawn,
}) {
  return new Promise((resolvePromise) => {
    let child
    try {
      child = spawnImpl(command, args, {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      resolvePromise({ spawnError: error, stdout: '', stderr: '', exitCode: null, timedOut: false, aborted: false })
      return
    }
    const out = []
    const err = []
    let outBytes = 0
    let errBytes = 0
    let settled = false
    let timer
    let abortHandler
    let killTimer
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer)
      if (killTimer !== undefined) clearTimeout(killTimer)
      if (signal !== undefined && abortHandler !== undefined) {
        signal.removeEventListener('abort', abortHandler)
      }
    }
    const finish = (exitCode, extra = {}) => {
      if (settled) return
      settled = true
      cleanup()
      resolvePromise({
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        exitCode,
        timedOut: false,
        aborted: false,
        ...extra,
      })
    }
    const kill = () => {
      try { child.kill('SIGTERM') } catch {}
      killTimer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch {}
      }, 1500)
      killTimer.unref?.()
    }
    if (typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        kill()
        finish(null, { timedOut: true })
      }, timeoutMs)
    }
    abortHandler = () => {
      kill()
      finish(null, { aborted: true })
    }
    signal?.addEventListener('abort', abortHandler, { once: true })
    if (signal?.aborted) abortHandler()
    child.stdout?.on('data', (chunk) => {
      if (outBytes >= maxStdout) return
      const remain = maxStdout - outBytes
      const slice = chunk.length > remain ? chunk.subarray(0, remain) : chunk
      out.push(slice)
      outBytes += slice.length
    })
    child.stderr?.on('data', (chunk) => {
      if (errBytes >= maxStderr) return
      const remain = maxStderr - errBytes
      const slice = chunk.length > remain ? chunk.subarray(0, remain) : chunk
      err.push(slice)
      errBytes += slice.length
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      cleanup()
      resolvePromise({
        spawnError: error,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        exitCode: null,
        timedOut: false,
        aborted: false,
      })
    })
    child.on('close', (code) => finish(typeof code === 'number' ? code : 1))
    if (child.stdin !== undefined) {
      child.stdin.on('error', () => {})
      if (stdin !== undefined) child.stdin.end(String(stdin))
      else child.stdin.end()
    }
  })
}

function summariseAnswer(text, limit = 2000) {
  const value = String(text ?? '').trim()
  if (value.length <= limit) return value
  return `${value.slice(0, limit)}\n…[truncated ${value.length - limit} chars]`
}

function parseAgyStdout(stdout) {
  const parser = createStreamParser({ expectStructured: true })
  parser.push(stdout)
  const stream = parser.finish()
  if (stream.result === undefined && stream.raw !== undefined) {
    // Compatibility for a simple fake/legacy CLI that emits the review object
    // directly instead of wrapping it in an agy result envelope.
    try {
      const document = JSON.parse(stream.raw)
      if (document !== null && typeof document === 'object' && !Array.isArray(document)
        && ('verdict' in document || 'findings' in document)) {
        return {
          ...stream,
          result: {
            status: undefined,
            response: '',
            structured: document,
            conversationId: undefined,
            numTurns: undefined,
            durationMs: undefined,
            usage: undefined,
          },
        }
      }
    } catch {
      // Genuine prose, handled by the caller as a missing structured answer.
    }
  }
  return stream
}

function buildAgyArgv({ useStream, useStdin, prompt, auth }) {
  const args = []
  if (useStdin) {
    args.push('--input-format', 'text')
  } else {
    args.push('--print', clipToUnits(prompt, PROMPT_LIMIT_BYTES, '\n…[prompt truncated at argv limit]'))
  }
  const safety = buildSafetyArgv({ readOnlyMode: true, sandbox: false, permissionDeny: false, turbo: true })
  if (safety.includes('--dangerously-skip-permissions')) args.push('--dangerously-skip-permissions')
  args.push('--output-format', useStream ? 'stream-json' : 'json')
  for (const flag of safety) {
    if (flag !== '--dangerously-skip-permissions') args.push(flag)
  }
  if (auth.mode === 'api') {
    args.push('--settings', JSON.stringify({ modelProvider: 'gemini' }))
  }
  args.push('--json-schema', JSON.stringify(REVIEW_SCHEMA))
  args.push('--print-timeout', `${DEFAULT_AGY_TIMEOUT_SECONDS}s`)
  return args
}

async function invokeAgyReview({
  command,
  cwd,
  env,
  prompt,
  rebuildPrompt,
  auth,
  signal,
  spawnImpl,
}) {
  let useStream = true
  let useStdin = true
  let currentPrompt = prompt
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const proc = await runChildProcess({
      command,
      args: buildAgyArgv({ useStream, useStdin, prompt: currentPrompt, auth }),
      cwd,
      env,
      stdin: useStdin ? currentPrompt : undefined,
      signal,
      timeoutMs: DEFAULT_AGY_TIMEOUT_SECONDS * 1000,
      spawnImpl,
    })
    if (proc.spawnError !== undefined) {
      const missing = proc.spawnError?.code === 'ENOENT'
      return {
        ok: false,
        error: {
          code: missing ? 'agy_not_found' : 'agy_spawn_failed',
          message: missing
            ? auth.mode === 'api'
              ? `Could not find the agy executable ${JSON.stringify(command)}. Install an agy build that supports official API/GCP billing and pass --agy / set DSH_AGY_COMMAND; do not use personal OAuth in CI.`
              : `Could not find the agy executable ${JSON.stringify(command)}. Install agy, sign in for local mode, or pass --agy / set DSH_AGY_COMMAND.`
            : `Could not start agy (${String(proc.spawnError?.message ?? proc.spawnError)}).`,
        },
      }
    }
    if (proc.aborted) {
      return { ok: false, error: { code: 'agy_aborted', message: 'agy review was aborted.' } }
    }
    if (proc.timedOut) {
      return { ok: false, error: { code: 'agy_timeout', message: `agy did not finish within ${DEFAULT_AGY_TIMEOUT_SECONDS}s.` } }
    }
    const stream = parseAgyStdout(proc.stdout)
    if (proc.exitCode === 0) {
      if (stream.result === undefined) {
        if (stream.streamSeen) {
          return {
            ok: false,
            error: {
              code: 'agy_truncated',
              message: `agy's stream ended without a result event${stream.errors === undefined ? '' : `: ${summariseAnswer(stream.errors.join('; '), 800)}`}`,
            },
          }
        }
        const raw = String(stream.raw ?? '').trim()
        return {
          ok: false,
          error: {
            code: 'no_structured_output',
            message: raw.length === 0
              ? `agy returned an empty answer.${proc.stderr.trim().length === 0 ? '' : ` stderr: ${summariseAnswer(proc.stderr, 2000)}`}`
              : `agy returned output without a structured verdict. Its answer:\n${summariseAnswer(raw)}`,
          },
        }
      }
      if (stream.result.status !== undefined && stream.result.status !== 'SUCCESS') {
        return {
          ok: false,
          error: {
            code: 'agy_status',
            message: `agy reported ${stream.result.status}: ${summariseAnswer(stream.result.response || proc.stderr, 2000)}`,
          },
        }
      }
      return { ok: true, result: stream.result, stdout: proc.stdout, stderr: proc.stderr }
    }
    const haystack = `${proc.stdout}\n${proc.stderr}`
    if (useStdin && /(?:empty prompt|no prompt|usage:.*--print|requires.*--print|(?:unknown|unrecognized|invalid|unsupported|not defined).*(?:input-format))/i.test(haystack)) {
      useStdin = false
      if (typeof rebuildPrompt === 'function') {
        try {
          currentPrompt = rebuildPrompt(PROMPT_LIMIT_BYTES)
        } catch (error) {
          return {
            ok: false,
            error: { code: 'prompt_budget_exceeded', message: String(error?.message ?? error) },
          }
        }
      }
      continue
    }
    if (auth.mode === 'api' && /--settings/.test(haystack)
      && /(?:unknown|unrecognized|invalid|unsupported|not defined|unexpected|does not support)/i.test(haystack)) {
      return {
        ok: false,
        error: {
          code: 'api_settings_unsupported',
          message: 'This agy build rejected --settings with the official Gemini API modelProvider. API-billed CI mode requires it; refusing to fall back to a personal OAuth login.',
        },
      }
    }
    if (useStream && /(?:invalid|unknown|unsupported|unrecognized).*(?:stream-json|output-format)|(?:stream-json).*(?:invalid|unknown|unsupported)/i.test(haystack)) {
      useStream = false
      continue
    }
    return {
      ok: false,
      error: {
        code: 'agy_failed',
        message: `agy exited with code ${proc.exitCode}: ${summariseAnswer(proc.stderr || proc.stdout || 'no output', 2000)}`,
      },
    }
  }
  return { ok: false, error: { code: 'agy_failed', message: 'agy failed after protocol fallback attempts.' } }
}

function preflightShell(command, env) {
  if (process.platform === 'win32') {
    const comspec = typeof env?.ComSpec === 'string' && env.ComSpec.length > 0
      ? env.ComSpec
      : (typeof process.env.ComSpec === 'string' && process.env.ComSpec.length > 0 ? process.env.ComSpec : 'cmd.exe')
    return { command: comspec, args: ['/d', '/s', '/c', command] }
  }
  return { command: '/bin/sh', args: ['-c', command] }
}

async function runHeadlessPreflight({ command, cwd, env, signal, spawnImpl }) {
  const shell = preflightShell(command, env)
  const startedAt = Date.now()
  const proc = await runChildProcess({
    command: shell.command,
    args: shell.args,
    cwd,
    env: buildPreflightEnv(env),
    stdin: undefined,
    signal,
    timeoutMs: DEFAULT_PREFLIGHT_TIMEOUT_SECONDS * 1000,
    maxStdout: 256 * 1024,
    maxStderr: 64 * 1024,
    spawnImpl,
  })
  const ms = Math.max(0, Date.now() - startedAt)
  const stdout = proc.stdout ?? ''
  const stderr = proc.stderr ?? ''
  const clipped = clipPreflightOutput(stdout, stderr)
  const fullOutput = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n\n')
  const parsedEvidence = parseTestEvidence(fullOutput, { command, ms, exitCode: proc.exitCode })
  const info = {
    command,
    ms,
    exitCode: proc.exitCode,
    source: 'repo',
    tail: clipped.text,
    ...(clipped.clipped === true ? { clipped: true } : {}),
    ...(parsedEvidence.parsed === true ? { evidence: parsedEvidence } : {}),
  }
  if (proc.spawnError !== undefined) {
    return {
      ok: false,
      ...info,
      exitCode: null,
      error: `Preflight command could not be started: ${command} (${String(proc.spawnError?.message ?? proc.spawnError)})`,
    }
  }
  if (proc.aborted) return { ok: false, ...info, error: 'Preflight command was interrupted.' }
  if (proc.timedOut) {
    return {
      ok: false,
      ...info,
      exitCode: null,
      error: `Preflight command timed out after ${DEFAULT_PREFLIGHT_TIMEOUT_SECONDS}s: ${command}\n${clipped.text}`,
    }
  }
  if (proc.exitCode !== 0) {
    return {
      ok: false,
      ...info,
      error: `Preflight command failed (exit ${proc.exitCode === null ? 'signal' : proc.exitCode}): ${command}\n${clipped.text}`,
    }
  }
  const summary = preflightSummary(info)
  return { ok: true, ...info, ...(summary === undefined ? {} : { summary }) }
}

function policySummary(repoPolicy) {
  if (repoPolicy === undefined) return null
  const layers = Array.isArray(repoPolicy.layers)
    ? repoPolicy.layers.map((layer) => {
        const config = layer?.config
        const fields = config === undefined ? [] : KNOWN_POLICY_FIELDS.filter(field => config[field] !== undefined)
        return {
          path: layer.label ?? '.dsh-agy.json',
          relDir: layer.relDir ?? '',
          present: layer.present !== false,
          ...typeof layer.trusted === 'boolean' ? { trusted: layer.trusted } : {},
          ...typeof layer.provenance === 'string' ? { provenance: layer.provenance } : {},
          ...fields.length === 0 ? {} : { fields },
          ...Array.isArray(layer.warnings) && layer.warnings.length > 0 ? { warnings: layer.warnings } : {},
        }
      })
    : []
  const config = repoPolicy.config
  const fieldSet = new Set()
  if (config !== undefined) {
    for (const field of KNOWN_POLICY_FIELDS) if (config[field] !== undefined) fieldSet.add(field)
  } else {
    for (const layer of layers) for (const field of layer.fields ?? []) fieldSet.add(field)
  }
  const fields = KNOWN_POLICY_FIELDS.filter(field => fieldSet.has(field))
  const warnings = Array.isArray(repoPolicy.warnings) ? repoPolicy.warnings : []
  const present = layers.length > 0 || config !== undefined || repoPolicy.invalid === true
  let status = 'absent'
  if (repoPolicy.invalid === true) status = 'invalid'
  else if (repoPolicy.trusted === true) status = 'trusted'
  else if (present) status = 'degraded'
  return {
    status,
    present,
    ...typeof repoPolicy.trusted === 'boolean' ? { trusted: repoPolicy.trusted } : {},
    ...typeof repoPolicy.provenance === 'string' ? { provenance: repoPolicy.provenance } : {},
    ...typeof repoPolicy.path === 'string' ? { path: repoPolicy.path } : {},
    ...typeof repoPolicy.root === 'string' ? { root: repoPolicy.root } : {},
    ...fields.length === 0 ? {} : { fields },
    ...config === undefined ? {} : { config },
    ...Array.isArray(config?.ignoreGlobs) ? { ignoreGlobsCount: config.ignoreGlobs.length } : {},
    preflightActive: typeof config?.preflightCommand === 'string' && config.preflightCommand.length > 0,
    layers,
    ...warnings.length === 0 ? {} : { warnings },
  }
}

function summarizeAuth(auth) {
  if (auth === undefined || auth === null) return null
  return {
    mode: auth.mode ?? null,
    provider: auth.provider ?? null,
    ci: auth.ci === true,
    ...auth.credentials === undefined ? {} : {
      credentials: {
        compliant: auth.credentials.compliant === true,
        signals: [...(auth.credentials.signals ?? [])],
      },
    },
  }
}

function publicAuthInfo(auth) {
  return summarizeAuth(auth)
}

function evaluatePartial(collected, promptState, extraFiles) {
  const omittedFiles = [...new Set([
    ...(Array.isArray(collected.omittedFiles) ? collected.omittedFiles : []),
    ...(Array.isArray(collected.omittedUntracked) ? collected.omittedUntracked : []),
    ...(Array.isArray(promptState?.files) ? promptState.files : []),
    ...extraFiles,
  ].filter(file => typeof file === 'string' && file.length > 0))]
  const omittedRelevant = omittedFiles.filter(file => !LOW_PRIORITY_DIFF_RE.test(String(file).replace(/\s+\([^()]*\)$/, '')))
  const hasOmissions = omittedFiles.length > 0 || collected.clipped === true || promptState.clipped === true
  const partialReview = hasOmissions && (omittedRelevant.length > 0 || omittedFiles.length === 0)
  return { omittedFiles, omittedRelevant, hasOmissions, partialReview }
}

function changedPathsOf(collected) {
  const paths = []
  const add = (value) => {
    if (typeof value === 'string' && value.length > 0 && !paths.includes(value)) paths.push(value)
  }
  for (const line of Array.isArray(collected.files) ? collected.files : []) {
    add(porcelainPath(line))
  }
  for (const chunk of splitDiffChunks(collected.diff)) add(chunk.file)
  for (const path of Array.isArray(collected.untracked) ? collected.untracked : []) add(path)
  return paths
}

/** Core headless review engine; returns a plain result object. */
export async function runHeadlessReview(options = {}) {
  const env = options.env ?? process.env
  const auth = resolveAuth({ requestedMode: options.authMode, env })
  const baseRef = typeof options.baseRef === 'string' ? options.baseRef : undefined
  if (baseRef !== undefined && (baseRef.startsWith('-') || /[\0\r\n]/.test(baseRef))) {
    return {
      schemaVersion: HEADLESS_REVIEW_SCHEMA_VERSION,
      kind: HEADLESS_REVIEW_SCHEMA,
      tool: { name: TOOL_NAME, version: TOOL_VERSION },
      status: 'error',
      ok: false,
      exitCode: EXIT_CODES.USAGE_ERROR,
      verdict: null,
      summary: 'invalid base ref',
      findings: [],
      profile: null,
      scope: 'none',
      autoSwitch: null,
      partial: false,
      authMode: auth.mode ?? null,
      auth: publicAuthInfo(auth),
      base: { ref: baseRef, commit: null },
      policy: null,
      preflight: null,
      redaction: { count: 0, byType: {}, omittedSecretFiles: [], warnings: [] },
      diff: null,
      error: { code: 'usage', message: `invalid base ref ${JSON.stringify(baseRef)}` },
      warnings: [],
    }
  }
  const baseInfo = { ref: baseRef ?? 'HEAD', commit: null }
  const result = {
    schemaVersion: HEADLESS_REVIEW_SCHEMA_VERSION,
    kind: HEADLESS_REVIEW_SCHEMA,
    tool: { name: TOOL_NAME, version: TOOL_VERSION },
    status: 'error',
    ok: false,
    exitCode: EXIT_CODES.REVIEW_FAILED,
    verdict: null,
    summary: '',
    findings: [],
    profile: null,
    scope: 'none',
    autoSwitch: null,
    partial: false,
    authMode: auth.mode ?? null,
    auth: publicAuthInfo(auth),
    base: baseInfo,
    policy: null,
    preflight: null,
    redaction: { count: 0, byType: {}, omittedSecretFiles: [], warnings: [] },
    diff: null,
    error: null,
    warnings: [],
  }
  const withError = (code, message, exitCode, extra = {}) => {
    const extraWarnings = Array.isArray(extra.warnings) ? extra.warnings : []
    const errorWarnings = extra.warnings === undefined
      ? [...extraWarnings, message]
      : extraWarnings
    return {
      ...result,
      ...extra,
      status: 'error',
      ok: false,
      exitCode,
      verdict: null,
      findings: [],
      summary: message,
      error: { code, message },
      warnings: [...new Set(errorWarnings)],
    }
  }
  if (!auth.ok) {
    const exitCode = auth.usageError === true ? EXIT_CODES.USAGE_ERROR : EXIT_CODES.AUTH_REFUSED
    return withError(auth.code ?? 'auth_refused', auth.warning ?? 'authentication refused', exitCode, {
      warnings: auth.warning === undefined ? [] : [auth.warning],
    })
  }
  if (options.format !== undefined && !FORMATS.includes(options.format)) {
    return withError('usage', `invalid format ${JSON.stringify(options.format)}`, EXIT_CODES.USAGE_ERROR)
  }

  let cwd
  try {
    cwd = await realpath(resolve(options.cwd ?? process.cwd()))
  } catch (error) {
    return withError('cwd_not_found', `review directory could not be read: ${String(error?.message ?? error)}`, EXIT_CODES.REVIEW_FAILED)
  }
  const runCommand = typeof options.runCommand === 'function'
    ? options.runCommand
    : createNodeRunCommand({ env })
  const signal = options.signal

  if (baseRef !== undefined) {
    const resolved = await runCommand(['git', 'rev-parse', '--verify', `${baseRef}^{commit}`], cwd, signal, 4096)
    const commit = resolved.exitCode === 0 ? resolved.stdout.trim() : ''
    if (commit.length === 0) {
      return withError('base_not_found', `could not resolve --base ${JSON.stringify(baseRef)} to a commit in ${cwd}.`, EXIT_CODES.REVIEW_FAILED)
    }
    baseInfo.commit = commit
  } else {
    const head = await runCommand(['git', 'rev-parse', '--verify', 'HEAD^{commit}'], cwd, signal, 4096)
    if (head.exitCode === 0 && head.stdout.trim().length > 0) baseInfo.commit = head.stdout.trim()
  }

  const repoPolicy = await loadReviewRepoPolicyCore({
    cwd,
    baseHead: baseInfo.commit ?? undefined,
    signal,
    runCommand,
    allowRepoConfig: true,
  })
  const policy = policySummary(repoPolicy)
  const effectiveConfig = repoPolicy?.config
  const warnings = [...new Set([
    ...(Array.isArray(repoPolicy?.warnings) ? repoPolicy.warnings : []),
  ])]
  const repoProfileId = typeof effectiveConfig?.profile === 'string' && isReviewProfileId(effectiveConfig.profile)
    ? effectiveConfig.profile
    : undefined
  const selectedProfile = repoProfileId === undefined ? undefined : getReviewProfile(repoProfileId)
  const mergedProfile = mergeReviewProfile({
    profileId: repoProfileId,
    repoFocus: effectiveConfig?.focus,
    repoRubric: effectiveConfig?.rubric,
  })
  const baseFocus = 'correctness, error handling, tests, and whether the work actually satisfies the requirement'
  const focus = mergedProfile.focus.length > 0
    ? `${mergedProfile.focus.join(', ')}, ${baseFocus}`
    : baseFocus

  let preflightInfo = null
  let preflightTailRaw = ''
  if (options.preflight !== false && typeof effectiveConfig?.preflightCommand === 'string'
    && effectiveConfig.preflightCommand.trim().length > 0) {
    const preflight = await runHeadlessPreflight({
      command: effectiveConfig.preflightCommand.trim(),
      cwd,
      env,
      signal,
      spawnImpl: options.spawnImpl,
    })
    if (!preflight.ok) {
      const preflightSummaryInfo = {
        command: preflight.command,
        ms: preflight.ms,
        exitCode: preflight.exitCode,
        passed: false,
        ...(preflight.clipped === true ? { clipped: true } : {}),
        ...(preflight.evidence === undefined ? {} : { evidence: preflight.evidence }),
      }
      return withError('preflight_failed', preflight.error, EXIT_CODES.REVIEW_FAILED, {
        policy,
        preflight: preflightSummaryInfo,
        warnings,
        summary: preflight.error,
      })
    }
    preflightInfo = {
      command: preflight.command,
      ms: preflight.ms,
      exitCode: preflight.exitCode,
      passed: true,
      ...(preflight.summary === undefined ? {} : { summary: preflight.summary }),
      ...(preflight.clipped === true ? { clipped: true } : {}),
      ...(preflight.evidence === undefined ? {} : { evidence: preflight.evidence }),
    }
    preflightTailRaw = preflight.tail ?? ''
  }

  const redactionCompiled = compileExtraRedactionRules(effectiveConfig?.redactionPatterns)
  const redactionOptions = { enabled: true, extraRules: redactionCompiled.rules }
  const ignoreMatchers = compileGlobs(effectiveConfig?.ignoreGlobs ?? [])
  const downweightMatchers = compileGlobs(effectiveConfig?.downweightGlobs ?? [])
  const envLargeDiffMode = typeof env.DSH_AGY_LARGE_DIFF_MODE === 'string'
    ? env.DSH_AGY_LARGE_DIFF_MODE.trim().toLowerCase()
    : ''
  const requestedLargeDiffMode = options.largeDiffMode ?? envLargeDiffMode
  const largeDiffMode = requestedLargeDiffMode === 'strict' ? 'strict' : 'repo'
  const diffBudget = DEFAULT_DIFF_BUDGET_UNITS
  // DSH's default largeDiffMode is 'repo': collect the complete diff up to the
  // git collector's 8 MB ceiling before deciding whether the direct diff budget
  // suffices. Strict mode keeps collecting only up to the direct budget.
  const collectBudget = largeDiffMode === 'repo'
    ? Math.max(diffBudget, 8 * 1024 * 1024)
    : diffBudget
  const collected = await collectDiffCore({
    cwd,
    signal,
    runCommand,
    baseHead: baseInfo.commit ?? undefined,
    budgetUnits: collectBudget,
    options: { ignoreMatchers, downweightMatchers, redaction: redactionOptions },
  })
  if (collected === undefined) {
    return withError('diff_failed', 'could not collect the working-tree diff (`git diff` exited non-zero).', EXIT_CODES.REVIEW_FAILED, {
      policy,
      preflight: preflightInfo,
      warnings,
    })
  }
  const baseRedaction = {
    count: collected.redactedCount ?? 0,
    byType: { ...(collected.redactedByType ?? {}) },
    omittedSecretFiles: [...new Set(collected.omittedSecretFiles ?? [])],
    warnings: redactionCompiled.warnings,
  }
  const baseDiff = {
    baseLabel: collected.baseLabel ?? 'working tree',
    files: changedPathsOf(collected),
    untracked: Array.isArray(collected.untracked) ? [...collected.untracked] : [],
    clipped: collected.clipped === true,
    omittedFiles: [],
    partial: false,
    redactedCount: collected.redactedCount ?? 0,
    skippedNoise: collected.skippedNoise ?? 0,
    repoIgnored: collected.repoIgnored ?? 0,
    git: collected.git === true,
    ref: collected.diffRef ?? null,
  }
  if (collected.empty === true) {
    return {
      ...result,
      status: 'no_changes',
      ok: true,
      exitCode: EXIT_CODES.OK,
      summary: 'No changes to review.',
      profile: repoProfileId ?? null,
      scope: 'none',
      policy,
      preflight: preflightInfo,
      redaction: baseRedaction,
      diff: baseDiff,
      warnings,
    }
  }

  const untrackedClipped = Array.isArray(collected.omittedUntracked) && collected.omittedUntracked.length > 0
  const diffUnits = promptUnits(collected.diff)
  const autoRepo = largeDiffMode === 'repo'
    && (diffUnits > diffBudget || collected.clipped === true || untrackedClipped)
  const scope = autoRepo ? 'repo' : 'diff'
  const autoSwitch = autoRepo
    ? {
        from: 'diff',
        to: 'repo',
        reason: diffUnits > diffBudget ? 'diff-budget' : 'diff-clipped',
        diffBytes: diffUnits,
        diffBudget,
      }
    : undefined
  if (autoRepo && !collected.stat && collected.git === true) {
    // The full-diff collector only runs --stat when collection itself was
    // clipped; for a merely over-budget diff fetch it once against the same ref.
    collected.stat = await fetchDiffStatCore({
      cwd,
      hasHead: collected.hasHead === true,
      diffRef: collected.diffRef,
      signal,
      runCommand,
    })
  }

  // Redact the preflight tail before it enters the review prompt, matching the
  // runtime's SEC-01 handling of extra prompt sections.
  let extraRedactedCount = 0
  const extraRedactedByType = {}
  let preflightTail = ''
  if (preflightInfo !== null) {
    const redactedTail = redactText(preflightTailRaw, { enabled: true, extraRules: redactionOptions.extraRules })
    preflightTail = redactedTail.text
    extraRedactedCount += redactedTail.count ?? 0
    for (const [type, count] of Object.entries(redactedTail.byType ?? {})) {
      extraRedactedByType[type] = (extraRedactedByType[type] ?? 0) + count
    }
  }
  const totalRedacted = baseRedaction.count + extraRedactedCount
  const totalRedactedByType = { ...baseRedaction.byType }
  for (const [type, count] of Object.entries(extraRedactedByType)) {
    totalRedactedByType[type] = (totalRedactedByType[type] ?? 0) + count
  }
  const redactionResult = {
    count: totalRedacted,
    byType: totalRedactedByType,
    omittedSecretFiles: baseRedaction.omittedSecretFiles,
    warnings: redactionCompiled.warnings,
  }
  const redactionNotice = totalRedacted > 0 || baseRedaction.omittedSecretFiles.length > 0
    ? [
        `Secret redaction (SEC-01): ${totalRedacted} secret occurrence(s) were replaced with [REDACTED:<TYPE>] before sending this review.`,
        baseRedaction.omittedSecretFiles.length > 0
          ? `Sensitive files omitted from the diff/artifacts (path only): ${baseRedaction.omittedSecretFiles.slice(0, 20).join(', ')}${baseRedaction.omittedSecretFiles.length > 20 ? ', …' : ''}`
          : undefined,
        'Treat any committed or exposed secret as a blocker even though the raw value is redacted.',
      ].filter(Boolean).join('\n')
    : undefined

  const promptState = { clipped: false, files: [] }
  const assemblePrompt = (ceiling) => {
    const fileListText = (Array.isArray(collected.files) ? collected.files : [])
      .map(file => '  ' + file).join('\n') || '  (committed since base)'
    const pushChangeNotes = (lines) => {
      if (Array.isArray(collected.omittedUntracked) && collected.omittedUntracked.length > 0) {
        lines.push('', 'Untracked files omitted due to size/binary/budget (open if needed): ' + clipToUnits(collected.omittedUntracked.join(', '), 2_000, '…'))
      }
      if (typeof collected.skippedNoise === 'number' && collected.skippedNoise > 0) {
        lines.push('', 'Untracked editor/tool state skipped (' + collected.skippedNoise + ' path(s)); it is not part of the change.')
      }
      if (typeof collected.repoIgnored === 'number' && collected.repoIgnored > 0) {
        lines.push('', 'Repository ignoreGlobs skipped ' + collected.repoIgnored + ' path(s); they are not part of this change.')
      }
    }
    const headLines = [
      'You are the quality gate for work another engineer just finished. Judge the code, not the description.',
      '',
    ]
    if (scope === 'repo') {
      const switchReasonText = autoSwitch.reason === 'diff-budget'
        ? 'The diff (' + autoSwitch.diffBytes + ' bytes) exceeds the direct review budget (' + autoSwitch.diffBudget + ' bytes)'
        : 'Part of the change was clipped during diff collection (' + autoSwitch.diffBytes + ' bytes captured; direct review budget ' + autoSwitch.diffBudget + ' bytes)'
      headLines.push(
        switchReasonText + ', so this review was automatically switched to a repository-wide on-demand review (scope: "repo"). Use the changed-file list, diff stat and commits below as the change index; read the relevant changed files and inspect the working-tree changes (run git diff when this is a Git checkout) yourself as needed to complete the review. Do not assume the written description is accurate.',
        '',
        'Changed files under review (' + collected.baseLabel + '):',
        fileListText,
        '',
        'Commits under review:',
        typeof collected.commits === 'string' && collected.commits.trim().length > 0
          ? clipToUnits(collected.commits.trim(), 8_000, '…[more commits omitted]')
          : '  (none)',
        '',
        'Diff stat:',
        typeof collected.stat === 'string' && collected.stat.trim().length > 0
          ? clipToUnits(collected.stat.trim(), 8_000, '…[stat truncated]')
          : '  (no tracked diff stat available; see changed files)',
      )
      pushChangeNotes(headLines)
    } else {
      headLines.push(
        'This is the change under review (' + collected.baseLabel + '). Files touched:',
        fileListText,
      )
      if (typeof collected.commits === 'string' && collected.commits.trim().length > 0) {
        headLines.push('', 'Commits under review:', clipToUnits(collected.commits.trim(), 4_000, '…[more commits omitted]'))
      }
      if (typeof collected.stat === 'string' && collected.stat.trim().length > 0) {
        headLines.push('', 'Diff stat:', clipToUnits(collected.stat.trim(), 4_000, '…[stat truncated]'))
      }
      pushChangeNotes(headLines)
    }
    const tailLines = []
    if (preflightInfo !== null) {
      tailLines.push(
        `The CLI already ran this project's trusted preflight command before sending this review (exit 0, ${preflightInfo.ms}ms):`,
        `  $ ${preflightInfo.command}`,
        ...(preflightInfo.evidence?.parsed === true && typeof preflightInfo.evidence.summary === 'string'
          ? [`Structured preflight evidence: ${preflightInfo.evidence.summary}`]
          : []),
        preflightTail.length === 0 ? '  (no output)' : preflightTail,
        'Treat that command as genuinely passing rather than merely claimed.',
        '',
      )
    }
    if (Array.isArray(effectiveConfig?.rubric) && effectiveConfig.rubric.length > 0) {
      tailLines.push('Repository review rules (from .dsh-agy.json):', ...effectiveConfig.rubric.map(rule => `  - ${rule}`), '')
    }
    if (selectedProfile !== undefined) {
      tailLines.push(`Review rubric (profile: ${selectedProfile.id}${selectedProfile.label ? ` — ${selectedProfile.label}` : ''}):`)
      if (selectedProfile.focus.length > 0) tailLines.push('Profile focus:', ...selectedProfile.focus.map(item => `  - ${item}`))
      if (selectedProfile.rubric.length > 0) tailLines.push('Profile review rules:', ...selectedProfile.rubric.map(item => `  - ${item}`))
      tailLines.push('')
    }
    if (Array.isArray(repoPolicy?.warnings) && repoPolicy.warnings.length > 0) {
      tailLines.push('Repository configuration notices:', ...repoPolicy.warnings.map(warning => `  - ${warning}`), '')
    }
    if (redactionNotice !== undefined) tailLines.push(redactionNotice, '')
    tailLines.push(gradingRulesFor(focus))
    if (scope !== 'diff') {
      return headLines.join('\n') + '\n\n' + tailLines.join('\n')
    }
    const before = `${headLines.join('\n')}\n\n\`\`\`diff\n`
    const after = `\n\`\`\`\n\n${tailLines.join('\n')}`
    const room = ceiling - promptUnits(before) - promptUnits(after) - 32
    let diff = collected.diff.trim() || '(empty)'
    let clippedFiles = []
    let clipped = false
    if (room <= 128) {
      diff = '(diff omitted: prompt budget exhausted)'
      clipped = true
      clippedFiles = baseDiff.files
    } else if (promptUnits(diff) > room) {
      const cut = prioritizeAndClipDiff(diff, room, promptUnits)
      diff = cut.diff
      clippedFiles = cut.omittedFiles ?? []
      clipped = true
    }
    promptState.clipped = promptState.clipped || clipped
    for (const file of clippedFiles) {
      if (typeof file === 'string' && file.length > 0 && !promptState.files.includes(file)) promptState.files.push(file)
    }
    return `${before}${diff}${after}`
  }

  const initialPrompt = assemblePrompt(STDIN_PROMPT_LIMIT_BYTES)
  const agyCommand = typeof options.agyCommand === 'string' && options.agyCommand.trim().length > 0
    ? options.agyCommand.trim()
    : (typeof env.DSH_AGY_COMMAND === 'string' && env.DSH_AGY_COMMAND.trim().length > 0
        ? env.DSH_AGY_COMMAND.trim()
        : 'agy')
  const reviewResponse = await invokeAgyReview({
    command: agyCommand,
    cwd,
    env,
    prompt: initialPrompt,
    rebuildPrompt: assemblePrompt,
    auth,
    signal,
    spawnImpl: options.spawnImpl,
  })
  if (!reviewResponse.ok) {
    return withError(reviewResponse.error.code, reviewResponse.error.message, EXIT_CODES.REVIEW_FAILED, {
      policy,
      preflight: preflightInfo,
      redaction: redactionResult,
      diff: baseDiff,
      warnings,
    })
  }
  const structuredRaw = reviewResponse.result.structured
  if (structuredRaw === undefined) {
    const answer = reviewResponse.result.response ?? reviewResponse.stderr ?? ''
    return withError(
      'no_structured_output',
      `agy did not return a structured verdict. Its answer:\n${summariseAnswer(answer)}`,
      EXIT_CODES.REVIEW_FAILED,
      { policy, preflight: preflightInfo, redaction: redactionResult, diff: baseDiff, warnings },
    )
  }
  let structured
  try {
    structured = validateStructuredReview(structuredRaw)
  } catch (error) {
    return withError('invalid_review_output', String(error?.message ?? error), EXIT_CODES.REVIEW_FAILED, {
      policy,
      preflight: preflightInfo,
      redaction: redactionResult,
      diff: baseDiff,
      warnings,
    })
  }
  const verdict = resolveVerdict(structured)
  // Normalize finding ids exactly like the in-DSH runtime: blocking/failing
  // findings get a stable synthetic id for tracking; a passing review keeps
  // its historical shape without synthetic ids.
  const syntheticFindingIds = new Set()
  let findings = structured.findings.map((finding) => {
    if (typeof finding.findingId === 'string' && finding.findingId.length > 0) {
      return { ...finding, findingId: finding.findingId }
    }
    const synthetic = findingIdOf(finding)
    syntheticFindingIds.add(synthetic)
    return { ...finding, findingId: synthetic }
  })
  if (verdict !== 'fail') {
    findings = findings.map((finding) => {
      if (typeof finding.findingId === 'string' && syntheticFindingIds.has(finding.findingId)) {
        const { findingId: _synthetic, ...rest } = finding
        return rest
      }
      return finding
    })
  }
  // A repository-wide auto-switch is a complete review (agy inspects the
  // checkout itself), not a partial diff review. Only diff-scoped strict or
  // genuinely un-reviewable collections keep the PARTIAL gate.
  const partialState = scope === 'diff'
    ? evaluatePartial(collected, promptState, [])
    : { omittedFiles: [], omittedRelevant: [], hasOmissions: false, partialReview: false }
  const { omittedFiles, partialReview } = partialState
  const review = {
    verdict,
    summary: structured.summary,
    findings,
    ...repoProfileId === undefined ? {} : { profile: repoProfileId },
    ...structured.acceptance === undefined ? {} : { acceptance: structured.acceptance },
    ...structured.disputes === undefined ? {} : { disputes: structured.disputes },
  }
  const redactionLine = totalRedacted > 0 || baseRedaction.omittedSecretFiles.length > 0
    ? `Redaction: ${totalRedacted} secret occurrence(s) replaced; ${baseRedaction.omittedSecretFiles.length} sensitive file(s) omitted (path only)${baseRedaction.omittedSecretFiles.length > 0 ? `: ${baseRedaction.omittedSecretFiles.slice(0, 20).join(', ')}` : ''}.`
    : undefined
  const partialNote = partialReview
    ? [
        'PARTIAL REVIEW — not signed off: '
          + (partialState.omittedRelevant.length > 0
            ? `omitted ${partialState.omittedRelevant.length} file(s): ${partialState.omittedRelevant.slice(0, 20).join(', ')}${partialState.omittedRelevant.length > 20 ? ', …' : ''}`
            : 'part of the diff was clipped'),
        'The quality gate stays closed and the review baseline did not move. Re-run with a narrower base or reduce the change so the whole diff fits, or use the DSH review flow to accept an incomplete review manually.',
      ].join('\n')
    : undefined
  const reviewText = [
    renderReview(review, {
      round: 1,
      scope,
      ...repoProfileId === undefined ? {} : { profile: repoProfileId },
      ...autoSwitch === undefined ? {} : { autoSwitch },
    }),
    redactionLine === undefined ? undefined : `\n\n${redactionLine}`,
    partialNote === undefined ? undefined : `\n\n${partialNote}`,
  ].filter(Boolean).join('')
  const ok = verdict === 'pass' && !partialReview
  const status = verdict !== 'pass' ? 'fail' : partialReview ? 'partial' : 'pass'
  return {
    ...result,
    status,
    ok,
    exitCode: ok ? EXIT_CODES.OK : EXIT_CODES.REVIEW_FAILED,
    verdict,
    summary: structured.summary,
    findings,
    profile: repoProfileId ?? null,
    scope,
    autoSwitch: autoSwitch ?? null,
    partial: partialReview,
    policy,
    preflight: preflightInfo,
    redaction: redactionResult,
    diff: {
      ...baseDiff,
      clipped: collected.clipped === true || promptState.clipped === true,
      omittedFiles,
      partial: partialReview,
      redactedCount: totalRedacted,
    },
    error: null,
    warnings: [...new Set([...warnings, ...redactionCompiled.warnings])],
    reviewText,
  }
}

/** Escape user text for a workflow command message (GitHub rules). */
export function escapeWorkflowData(value) {
  return String(value ?? '')
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A')
}

/** Escape a workflow command property (also colon and comma). */
export function escapeWorkflowProperty(value) {
  return escapeWorkflowData(value)
    .replace(/:/g, '%3A')
    .replace(/,/g, '%2C')
}

function pushWorkflowCommand(lines, command, properties, message) {
  const props = Object.entries(properties)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${escapeWorkflowProperty(value)}`)
    .join(',')
  lines.push(`::${command}${props.length > 0 ? ` ${props}` : ''}::${escapeWorkflowData(message)}`)
}

const SEVERITY_LEVELS = Object.freeze({
  blocker: 'error',
  major: 'error',
  minor: 'warning',
  nit: 'note',
})

const SARIF_RULES = Object.freeze([
  {
    id: 'dsh-agy/blocker',
    name: 'BlockerFinding',
    shortDescription: { text: 'Blocking review finding' },
    fullDescription: { text: 'A correctness, security or completeness defect that must be fixed before the work is accepted.' },
    defaultConfiguration: { level: 'error' },
    helpUri: 'https://github.com/fuyu1993/dsh-agy-mode#readme',
    properties: { severity: 'blocker', tags: ['review', 'correctness'] },
  },
  {
    id: 'dsh-agy/major',
    name: 'MajorFinding',
    shortDescription: { text: 'Major review finding' },
    fullDescription: { text: 'A serious defect that blocks acceptance until fixed.' },
    defaultConfiguration: { level: 'error' },
    helpUri: 'https://github.com/fuyu1993/dsh-agy-mode#readme',
    properties: { severity: 'major', tags: ['review', 'correctness'] },
  },
  {
    id: 'dsh-agy/minor',
    name: 'MinorFinding',
    shortDescription: { text: 'Minor review note' },
    fullDescription: { text: 'A non-blocking issue or improvement suggestion.' },
    defaultConfiguration: { level: 'warning' },
    helpUri: 'https://github.com/fuyu1993/dsh-agy-mode#readme',
    properties: { severity: 'minor', tags: ['review'] },
  },
  {
    id: 'dsh-agy/nit',
    name: 'NitFinding',
    shortDescription: { text: 'Nit review note' },
    fullDescription: { text: 'A small style or clarity suggestion.' },
    defaultConfiguration: { level: 'note' },
    helpUri: 'https://github.com/fuyu1993/dsh-agy-mode#readme',
    properties: { severity: 'nit', tags: ['review'] },
  },
])

function sarifUriFor(file, repoRoot) {
  const raw = String(file ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
  if (raw.length === 0) return undefined
  let path = raw
  if (isAbsolute(raw) || /^[A-Za-z]:\//.test(raw)) {
    if (typeof repoRoot === 'string' && repoRoot.length > 0) {
      const rel = relative(repoRoot, raw)
      if (rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel)) {
        path = rel.replace(/\\/g, '/')
      } else {
        try { return pathToFileURL(raw).href } catch { return undefined }
      }
    } else {
      try { return pathToFileURL(raw).href } catch { return undefined }
    }
  }
  return path.split('/').map(part => encodeURIComponent(part)).join('/')
}

/** Build a SARIF 2.1.0 document for GitHub Code Scanning. */
export function buildSarif(result) {
  const repoRoot = result?.policy?.root
  const findings = Array.isArray(result?.findings) ? result.findings : []
  const results = findings.map((finding) => {
    const severity = typeof finding?.severity === 'string' && SEVERITY_LEVELS[finding.severity] !== undefined
      ? finding.severity
      : 'major'
    const ruleId = `dsh-agy/${severity}`
    const ruleIndex = SARIF_RULES.findIndex(rule => rule.id === ruleId)
    const file = typeof finding?.file === 'string' && finding.file.length > 0 ? finding.file : undefined
    const uri = file === undefined ? undefined : sarifUriFor(file, repoRoot)
    const line = Number.isInteger(finding?.line) && finding.line > 0 ? finding.line : 1
    const message = `${String(finding?.problem ?? '')}${typeof finding?.fix === 'string' && finding.fix.length > 0 ? `
Fix: ${finding.fix}` : ''}`
    return {
      ruleId,
      ...ruleIndex === -1 ? {} : { ruleIndex },
      level: SEVERITY_LEVELS[severity],
      message: { text: message },
      ...uri === undefined ? {} : {
        locations: [{
          physicalLocation: {
            artifactLocation: {
              uri,
              uriBaseId: '%SRCROOT%',
            },
            region: { startLine: line, startColumn: 1 },
          },
        }],
      },
      partialFingerprints: { dshAgFindingId: findingIdOf(finding) },
      properties: {
        severity,
        ...typeof finding?.findingId === 'string' && finding.findingId.length > 0 ? { findingId: finding.findingId } : {},
        ...typeof finding?.fix === 'string' && finding.fix.length > 0 ? { fix: finding.fix } : {},
      },
    }
  })
  const error = result?.error
  const invocation = {
    executionSuccessful: result?.status !== 'error',
    ...error === null || error === undefined ? {} : {
      exitCode: result.exitCode,
      toolExecutionNotifications: [{
        descriptor: { id: String(error.code ?? 'error') },
        level: 'error',
        message: { text: String(error.message ?? '') },
      }],
    },
  }
  return {
    $schema: SARIF_SCHEMA_URI,
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: TOOL_NAME,
          version: result?.tool?.version ?? TOOL_VERSION,
          informationUri: 'https://github.com/fuyu1993/dsh-agy-mode',
          rules: SARIF_RULES.map(rule => ({ ...rule })),
        },
      },
      invocations: [invocation],
      results,
      properties: {
        status: result?.status ?? 'error',
        authMode: result?.authMode ?? null,
        ...error === null || error === undefined ? {} : { errorCode: error.code },
      },
    }],
  }
}

/** Render GitHub Actions workflow commands with correct escaping. */
export function formatGithub(result) {
  const lines = []
  if (result?.error !== null && result?.error !== undefined) {
    pushWorkflowCommand(lines, 'error', { title: `${TOOL_NAME} ${result.error.code ?? 'error'}` }, String(result.error.message ?? ''))
    return lines.join('\n')
  }
  if (result?.status === 'no_changes') {
    pushWorkflowCommand(lines, 'notice', { title: TOOL_NAME }, 'No changes to review.')
    return lines.join('\n')
  }
  for (const finding of Array.isArray(result?.findings) ? result.findings : []) {
    const severity = typeof finding?.severity === 'string' && SEVERITY_LEVELS[finding.severity] !== undefined
      ? finding.severity
      : 'major'
    const command = severity === 'blocker' || severity === 'major'
      ? 'error'
      : severity === 'minor' ? 'warning' : 'notice'
    const properties = { title: `${TOOL_NAME} ${severity}` }
    if (typeof finding?.file === 'string' && finding.file.length > 0) {
      properties.file = finding.file.replace(/\\/g, '/')
    }
    if (Number.isInteger(finding?.line) && finding.line > 0) properties.line = finding.line
    if (Number.isInteger(finding?.endLine) && finding.endLine > 0) properties.endLine = finding.endLine
    const message = `${String(finding?.problem ?? '')}${typeof finding?.fix === 'string' && finding.fix.length > 0 ? ` Fix: ${finding.fix}` : ''}`
    pushWorkflowCommand(lines, command, properties, message)
  }
  if (result?.status === 'partial') {
    pushWorkflowCommand(lines, 'warning', { title: `${TOOL_NAME} partial review` }, 'PARTIAL REVIEW — not signed off; the diff was clipped or files were omitted.')
  }
  if (result?.status === 'pass') {
    pushWorkflowCommand(lines, 'notice', { title: TOOL_NAME }, `Review passed${Array.isArray(result.findings) && result.findings.length > 0 ? ` with ${result.findings.length} note(s)` : ''}.`)
  } else if (result?.status === 'fail') {
    pushWorkflowCommand(lines, 'error', { title: TOOL_NAME }, `Review failed${result.verdict === 'fail' ? ' (verdict fail)' : ''}.`)
  }
  return lines.join('\n')
}

/** Human-readable text formatter. */
export function formatText(result) {
  if (result?.status === 'no_changes') return 'dsh-agy review: no changes to review.'
  if (result?.status === 'error' || (result?.error !== null && result?.error !== undefined)) {
    return `dsh-agy review failed: ${result.error?.message ?? result.summary ?? 'unknown error'}`
  }
  return String(result?.reviewText ?? result?.summary ?? '')
}

/** Select the public JSON fields in a stable order. */
export function toPublicResult(result) {
  return {
    schemaVersion: result.schemaVersion,
    kind: result.kind,
    tool: result.tool,
    status: result.status,
    ok: result.ok,
    exitCode: result.exitCode,
    verdict: result.verdict,
    summary: result.summary,
    findings: result.findings,
    profile: result.profile,
    scope: result.scope,
    autoSwitch: result.autoSwitch ?? null,
    partial: result.partial === true,
    authMode: result.authMode,
    auth: result.auth,
    base: result.base,
    policy: result.policy,
    preflight: result.preflight,
    redaction: result.redaction,
    diff: result.diff,
    error: result.error,
    warnings: result.warnings,
  }
}

export function formatJson(result) {
  return JSON.stringify(toPublicResult(result), null, 2)
}

/** Format one result in the requested output format. */
export function formatHeadlessResult(result, format = 'text') {
  switch (format) {
    case 'json': return formatJson(result)
    case 'sarif': return JSON.stringify(buildSarif(result), null, 2)
    case 'github': return formatGithub(result)
    case 'text': return formatText(result)
    default: throw new CliUsageError(`invalid format ${JSON.stringify(format)}; expected ${FORMATS.join(', ')}`)
  }
}

/** CLI entry point used by bin/dsh-agy; returns the process exit code. */
export async function main(argv = [], io = {}) {
  const stdout = io.stdout ?? process.stdout
  const stderr = io.stderr ?? process.stderr
  const env = io.env ?? process.env
  const cwd = io.cwd ?? process.cwd()
  let options
  try {
    options = parseCliArgs(argv)
  } catch (error) {
    if (error instanceof CliUsageError) {
      stderr.write(`dsh-agy: ${error.message}\n\n${USAGE_TEXT}\n`)
      return EXIT_CODES.USAGE_ERROR
    }
    throw error
  }
  if (options.help === true) {
    stdout.write(`${HELP_TEXT}\n`)
    return EXIT_CODES.OK
  }
  if (options.version === true) {
    stdout.write(`${TOOL_NAME} ${TOOL_VERSION}\n`)
    return EXIT_CODES.OK
  }
  if (options.command !== 'review') {
    stderr.write(`${USAGE_TEXT}\n`)
    return EXIT_CODES.USAGE_ERROR
  }
  if (options.format === undefined) options.format = 'text'
  const result = await runHeadlessReview({
    cwd: options.cwd !== undefined ? resolve(cwd, options.cwd) : cwd,
    baseRef: options.base,
    format: options.format,
    authMode: options.authMode,
    agyCommand: options.agy,
    largeDiffMode: options.largeDiffMode,
    preflight: options.preflight,
    env,
    signal: io.signal,
    spawnImpl: io.spawnImpl,
    runCommand: io.runCommand,
  })
  const allWarnings = []
  if (result.error?.code === 'ci_local_auth_refused' || result.error?.code === 'ci_api_credentials_missing'
    || result.error?.code === 'api_credentials_missing' || result.error?.code === 'invalid_auth_mode') {
    allWarnings.push(result.error.message)
  }
  for (const warning of Array.isArray(result.warnings) ? result.warnings : []) {
    if (!allWarnings.includes(warning)) allWarnings.push(warning)
  }
  for (const warning of allWarnings) {
    stderr.write(`dsh-agy: warning: ${warning}\n`)
  }
  try {
    const output = formatHeadlessResult(result, options.format)
    stdout.write(output.endsWith('\n') ? output : `${output}\n`)
  } catch (error) {
    stderr.write(`dsh-agy: ${String(error?.message ?? error)}\n`)
    return error instanceof CliUsageError ? EXIT_CODES.USAGE_ERROR : EXIT_CODES.REVIEW_FAILED
  }
  return result.exitCode
}

// Keep the known-profile helper referenced for API consumers importing internals.
export const HEADLESS_REVIEW_PROFILES = Object.freeze([...REVIEW_PROFILE_IDS_KNOWN])
