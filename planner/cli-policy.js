/*
 * Antigravity planner — official CLI safety policy (SEC-03).
 *
 * The CLI is kept inside its documented, Google-compliant parameter surface:
 * read-only plan mode, optional OS sandbox, optional session-scoped permission
 * deny rules, configurable Turbo, and a guard on user-supplied `extraArgs`.
 * Pure functions; no settings files are ever written.
 *
 * @module dsh-agy-mode/planner/cli-policy
 */

/**
 * Official `permissions.deny` rules injected for the session.
 *
 * Deliberately narrow: write/execute/download tools and destructive shell
 * commands only. `command(*)`, `read_file(*)` and invented tool names are not
 * part of the official surface and must not appear here.
 */
export const DEFAULT_DENY_RULES = Object.freeze([
  'write_file(*)',
  'execute_url(*)',
  'download_url(*)',
  'command(rm)',
  'command(mv)',
  'command(chmod)',
  'command(chown)',
  'command(sudo)',
  'command(git commit)',
  'command(git push)',
  'command(git reset)',
  'command(git clean)',
  'command(git checkout)',
])

/** Default posture: read-only plan mode + Turbo, no sandbox or deny rules. */
export const DEFAULT_CLI_SAFETY_POLICY = Object.freeze({
  readOnlyMode: true,
  sandbox: false,
  permissionDeny: false,
  turbo: true,
})

const INTERNAL_FLAGS = new Set([
  'cloud_code_endpoint',
  'override_user_agent_name',
  'use_stubby_auth',
  'is_google3_workspace',
])

/** Internal flags that consume a following value token. */
const INTERNAL_VALUE_FLAGS = new Set(['cloud_code_endpoint', 'override_user_agent_name'])

/**
 * Flags owned by plugin configuration, never by user `extraArgs`.
 *
 * Letting `extraArgs` carry `--agent` or `--server` would bypass the
 * `planAgent` / `reviewAgent` / `serverMode` settings (and the fallback and
 * read-only-agent guarantees tied to them), so they fail closed like the
 * undocumented internal flags.
 */
const MANAGED_FLAGS = new Map([
  ['agent', '--agent is managed by the plugin configuration (planAgent / reviewAgent) and is not allowed in extraArgs'],
  ['server', '--server is managed by the plugin configuration (serverMode) and is not allowed in extraArgs'],
  ['no_server', '--no-server is managed by the plugin configuration (serverMode) and is not allowed in extraArgs'],
  ['project', '--project is managed by the plugin configuration (project) and is not allowed in extraArgs'],
  ['remote_agent', '--remote-agent is managed by the plugin configuration (remoteAgent) and is not allowed in extraArgs'],
])

/** Managed flags whose separate value token belongs to the flag, not to positional args. */
const MANAGED_VALUE_FLAGS = new Set(['agent', 'project'])

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function parseFlagToken(token) {
  if (typeof token !== 'string' || !token.startsWith('-') || token === '-' || token === '--') return undefined
  const double = token.startsWith('--')
  const body = token.slice(double ? 2 : 1)
  if (body.length === 0) return undefined
  const equals = body.indexOf('=')
  const rawName = equals === -1 ? body : body.slice(0, equals)
  if (rawName.length === 0) return undefined
  return {
    double,
    body,
    rawName,
    normalized: rawName.toLowerCase().replace(/-/g, '_'),
    hasInlineValue: equals !== -1,
    inlineValue: equals === -1 ? undefined : body.slice(equals + 1),
  }
}

/**
 * Validate `extraArgs` against the CLI safety policy.
 *
 * Rejects (fail closed) mode overrides other than `plan`, undocumented internal
 * flags, Turbo when policy has Turbo disabled, and flags that would disable a
 * policy-required sandbox. Accepted flags are returned unchanged and in order.
 *
 * @param rawArgs - configured extra arguments.
 * @param policy - CLI safety posture (`turbo`, `sandbox`, ...).
 * @returns `{ args: string[], rejected: Array<{ index, arg, value?, reason, message }> }`.
 */
export function validateExtraArgs(rawArgs, policy = {}) {
  const turbo = policy?.turbo !== false
  const sandbox = policy?.sandbox === true
  const list = Array.isArray(rawArgs) ? rawArgs : []
  const args = []
  const rejected = []

  for (let index = 0; index < list.length; index += 1) {
    const raw = list[index]
    if (typeof raw !== 'string') {
      rejected.push({
        index,
        arg: raw,
        reason: 'invalid-arg',
        message: 'extraArgs entries must be strings',
      })
      continue
    }
    if (raw.length === 0) {
      rejected.push({ index, arg: raw, reason: 'empty-arg', message: 'extraArgs must not contain an empty argument' })
      continue
    }
    const flag = parseFlagToken(raw)
    if (flag === undefined) {
      args.push(raw)
      continue
    }

    if (flag.normalized === 'mode') {
      const separate = !flag.hasInlineValue
      const value = separate
        ? (index + 1 < list.length && typeof list[index + 1] === 'string' ? list[index + 1] : undefined)
        : flag.inlineValue
      if (value === 'plan') {
        args.push(raw)
        if (separate && value !== undefined) {
          args.push(value)
          index += 1
        }
      } else {
        rejected.push({
          index,
          arg: raw,
          ...value === undefined ? {} : { value },
          reason: value === undefined || value.length === 0 ? 'missing-value' : 'mode-override',
          message: `--mode ${value ?? ''} is not allowed: agy runs read-only with --mode plan`,
        })
        if (separate && value !== undefined) index += 1
      }
      continue
    }

    if (INTERNAL_FLAGS.has(flag.normalized) || flag.normalized.startsWith('internal')) {
      rejected.push({
        index,
        arg: raw,
        reason: 'internal-flag',
        message: `--${flag.rawName} is an undocumented internal CLI flag and is not allowed`,
      })
      if (!flag.hasInlineValue && INTERNAL_VALUE_FLAGS.has(flag.normalized)
        && index + 1 < list.length && typeof list[index + 1] === 'string' && !list[index + 1].startsWith('-')) {
        index += 1
      }
      continue
    }

    if (MANAGED_FLAGS.has(flag.normalized)) {
      rejected.push({
        index,
        arg: raw,
        reason: 'managed-flag',
        message: MANAGED_FLAGS.get(flag.normalized),
      })
      // `--agent <name>` consumes its value; skip it so a stray name is not
      // mistaken for a positional argument by later policy checks.
      if (!flag.hasInlineValue && MANAGED_VALUE_FLAGS.has(flag.normalized)
        && index + 1 < list.length && typeof list[index + 1] === 'string' && !list[index + 1].startsWith('-')) {
        index += 1
      }
      continue
    }

    if (flag.normalized === 'dangerously_skip_permissions') {
      if (!turbo) {
        rejected.push({
          index,
          arg: raw,
          reason: 'policy-conflict',
          message: '--dangerously-skip-permissions conflicts with the CLI safety policy: Turbo is disabled (cliTurbo: false)',
        })
      } else {
        args.push(raw)
      }
      continue
    }

    if (flag.normalized === 'no_sandbox'
      || (flag.normalized === 'sandbox' && flag.hasInlineValue && /^(?:false|0)$/i.test(flag.inlineValue))) {
      if (sandbox) {
        rejected.push({
          index,
          arg: raw,
          reason: 'policy-conflict',
          message: `${raw.split('=')[0]} conflicts with the CLI safety policy: the terminal sandbox is enabled`,
        })
      } else {
        args.push(raw)
      }
      continue
    }

    if (flag.normalized === 'settings' && sandbox) {
      const separate = !flag.hasInlineValue
      const value = separate
        ? (index + 1 < list.length && typeof list[index + 1] === 'string' ? list[index + 1] : undefined)
        : flag.inlineValue
      if (typeof value === 'string' && /"enable_?terminal_?sandbox"\s*:\s*false/i.test(value)) {
        rejected.push({
          index,
          arg: raw,
          reason: 'policy-conflict',
          message: '--settings would disable the terminal sandbox required by the CLI safety policy',
        })
        if (separate && value !== undefined) index += 1
        continue
      }
    }

    args.push(raw)
  }

  return { args, rejected }
}

/** Whether a capabilities object (or `parseCliCapabilities` result) supports a flag. */
function capability(capabilities, name) {
  if (capabilities === undefined || capabilities === null) return true
  const scope = capabilities.capabilities ?? capabilities
  return scope?.[name] !== false
}

function normalizePolicy(policy) {
  return {
    readOnlyMode: policy?.readOnlyMode !== false,
    sandbox: policy?.sandbox === true,
    permissionDeny: policy?.permissionDeny === true,
    turbo: policy?.turbo !== false,
  }
}

/**
 * Build the safety flag list for one CLI invocation.
 *
 * - `--mode plan` unless `readOnlyMode` is explicitly false;
 * - `--dangerously-skip-permissions` only when `policy.turbo` is true;
 * - `--sandbox` when enabled and the CLI is believed to support it;
 * - one `--settings <json>` carrying `enableTerminalSandbox: true` when sandbox
 *   is enabled and `permissions: { deny: DEFAULT_DENY_RULES }` when permission
 *   deny is enabled, provided the CLI supports `--settings`.
 *
 * Defaults reproduce the v1.3.2 flags exactly (`--dangerously-skip-permissions`
 * and `--mode plan`). Never writes settings files.
 *
 * @param policy - CLI safety posture.
 * @param capabilities - optional `{ sandbox, settings }` or full
 *   `parseCliCapabilities` result; missing means "assume supported".
 * @returns string[] flags in a stable order: Turbo, mode, sandbox, settings.
 */
export function buildSafetyArgv(policy = {}, capabilities) {
  const normalized = normalizePolicy(policy)
  const sandboxSupported = capability(capabilities, 'sandbox')
  const settingsSupported = capability(capabilities, 'settings')
  const flags = []
  if (normalized.turbo) flags.push('--dangerously-skip-permissions')
  if (normalized.readOnlyMode) flags.push('--mode', 'plan')
  if (normalized.sandbox && sandboxSupported) flags.push('--sandbox')
  if (settingsSupported && (normalized.sandbox || normalized.permissionDeny)) {
    const settings = {}
    if (normalized.sandbox) settings.enableTerminalSandbox = true
    if (normalized.permissionDeny) settings.permissions = { deny: [...DEFAULT_DENY_RULES] }
    flags.push('--settings', JSON.stringify(settings))
  }
  return flags
}

/**
 * Build the optional project / Hosted Remote Agents flags (ECO-03).
 *
 * The values are already sanitized by `readProject` / `readRemoteAgent`; this
 * builder keeps the argv order stable and lets the consult fallback skip a
 * flag the installed CLI build reports as unsupported. Read-only safety flags
 * and `--mode plan` remain the caller's separate, unconditional responsibility.
 *
 * @param options - `{ project, remoteAgent }` from the live configuration.
 * @param capabilities - optional capability map; a false entry suppresses that flag.
 * @returns string[] flags in stable order: project, then remote agent.
 */
export function buildContextArgv(options = {}, capabilities) {
  const flags = []
  const project = typeof options?.project === 'string' ? options.project.trim() : ''
  if (project.length > 0 && /^(?!-)[A-Za-z0-9][A-Za-z0-9._-]*$/.test(project) && capability(capabilities, 'project')) {
    flags.push('--project', project)
  }
  if (options?.remoteAgent === true && capability(capabilities, 'remoteAgent')) flags.push('--remote-agent')
  return flags
}

/**
 * Whether CLI stderr/stdout says it does not recognize an optional flag.
 *
 * Organization/workspace policy refusals ("not supported by your policy") are
 * deliberately excluded so they are diagnosed instead of silently retried away.
 *
 * @param haystack - combined error output.
 * @param flagName - flag name, with or without leading dashes.
 */
export function isUnsupportedFlagError(haystack, flagName) {
  const text = String(haystack ?? '')
  if (text.length === 0) return false
  const name = String(flagName ?? '').replace(/^-+/, '')
  if (name.length === 0) return false
  const escaped = escapeRegExp(name)
  const flagRe = new RegExp(`(?:^|[\\s"'=:(,])(?:--?)?${escaped}(?=$|[\\s"'=:,.)])`, 'm')
  if (!flagRe.test(text)) return false
  const unknownWording = /(?:unknown|unrecognized|unrecognised|invalid|unsupported|not defined|unexpected|flag provided but not defined|no such flag|does not support|not supported|cannot use|can't use)/i.test(text)
  if (!unknownWording) return false
  const explicitUnknown = /(?:unknown|unrecognized|unrecognised|not defined|unexpected|flag provided but not defined|no such flag)/i.test(text)
  const policyRefusal = /(?:policy|policies|administrator|\badmin\b|organisation|organization|workspace|enterprise|managed)/i.test(text)
  return !(policyRefusal && !explicitUnknown)
}

/**
 * Actionable diagnosis when an organization / Workspace policy refuses Turbo.
 *
 * @param haystack - combined error output.
 * @returns the hint, or undefined when the output is not a Turbo policy refusal.
 */
export function turboPolicyHint(haystack) {
  const text = String(haystack ?? '')
  if (text.length === 0) return undefined
  const mentionsTurbo = /--dangerously-skip-permissions|dangerously[\s_-]*skip[\s_-]*permissions|\bturbo\b|bypass(?:ing)?\s+(?:all\s+)?permissions?|permission\s+(?:mode|level|preset)/i.test(text)
  const mentionsPolicy = /(?:policy|policies|administrator|\badmin\b|workspace|organi[sz]ation|enterprise|managed|disallow(?:ed)?|forbid(?:den)?|block(?:ed)?|disabled?|not\s+(?:available|enabled|allowed|permitted|supported)|refus(?:ed|es)|restricted|denied|ceiling)/i.test(text)
  if (!mentionsTurbo || !mentionsPolicy) return undefined
  return 'Antigravity refused Turbo (--dangerously-skip-permissions) under the current organization / Google Workspace policy. Turn off Turbo in the plugin settings (cliTurbo: false) and retry; read-only plan mode, --sandbox and permissions.deny can still protect the call.'
}
