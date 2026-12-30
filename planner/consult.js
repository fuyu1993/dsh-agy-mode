/*
 * Antigravity planner — consult/review agy invocation, retries, fallbacks, usage and routes.
 *
 * Pure hint/usage helpers are exported for direct tests; the runtime factory owns
 * conversations, spend, locks and active call controllers with injected workspace
 * and activation ports (no Cordis imports).
 */
import { randomUUID } from 'node:crypto'
import { homedir, tmpdir } from 'node:os'
import { realpath, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { AGY_EFFORTS, CLI_SAFETY, evaluateCostGuard, readAgents, readProject, readRemoteAgent, readServerMode } from '../config-model.js'
import { boundedSet } from '../shared.js'
import { clipToUnits } from '../agy-git.js'
import { createStreamParser, netUsage, normaliseResult } from '../stream-parser.js'
import { buildContextArgv, buildSafetyArgv, isUnsupportedFlagError, turboPolicyHint, validateExtraArgs } from './cli-policy.js'

export { AGY_EFFORTS }

const LIVE_ACTIVITY_INTERVAL_MS = 500

/** JSON schema for an opt-in structured plan (REV-04). */
export const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    summary: { type: 'string', description: 'Short overall summary of the plan.' },
    steps: {
      type: 'array',
      description: 'Ordered implementation steps.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          detail: { type: 'string' },
          dependsOn: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional ids of prerequisite steps. Omit to depend on the previous step (sequential default); use [] for an independent step that can run in parallel.',
          },
          files: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional repository-relative file or directory paths owned by this step; used to scope its segmented review.',
          },
        },
        required: ['title'],
      },
    },
    acceptance: {
      type: 'array',
      description: 'Concrete acceptance criteria that a later review can check.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          criterion: { type: 'string' },
        },
        required: ['criterion'],
      },
    },
    risks: {
      type: 'array',
      description: 'Known risks and their mitigations.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
          mitigation: { type: 'string' },
        },
        required: ['text'],
      },
    },
  },
  required: ['steps', 'acceptance', 'risks'],
}

/** Normalize one step entry (string shorthand or object). */
function normalizePlanStep(item, index) {
  if (typeof item === 'string') {
    const title = item.trim()
    return title.length === 0 ? undefined : { id: `s${index + 1}`, title }
  }
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined
  const rawTitle = item.title ?? item.text ?? item.description ?? item.content ?? item.step
  const title = typeof rawTitle === 'string' ? rawTitle.trim() : ''
  if (title.length === 0) return undefined
  const id = typeof item.id === 'string' && item.id.trim().length > 0 ? item.id.trim() : `s${index + 1}`
  const detailSource = item.detail ?? (item.description !== rawTitle ? item.description : undefined)
  const detail = typeof detailSource === 'string' && detailSource.trim().length > 0 ? detailSource.trim() : undefined
  const dependsOn = Array.isArray(item.dependsOn)
    ? [...new Set(item.dependsOn
        .filter(value => typeof value === 'string' && value.trim().length > 0)
        .map(value => value.trim()))].slice(0, 16)
    : undefined
  const files = Array.isArray(item.files)
    ? [...new Set(item.files
        .filter(value => typeof value === 'string' && value.trim().length > 0)
        .map(value => value.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''))
        .filter(value => value.length > 0))].slice(0, 32)
    : undefined
  return {
    id,
    title,
    ...detail === undefined ? {} : { detail },
    ...dependsOn === undefined ? {} : { dependsOn },
    ...files === undefined ? {} : { files },
  }
}

/** Normalize one acceptance criterion (string shorthand or object). */
function normalizePlanAcceptance(item, index) {
  if (typeof item === 'string') {
    const criterion = item.trim()
    return criterion.length === 0 ? undefined : { id: `AC-${index + 1}`, criterion }
  }
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined
  const rawCriterion = item.criterion ?? item.text ?? item.description ?? item.title
  const criterion = typeof rawCriterion === 'string' ? rawCriterion.trim() : ''
  if (criterion.length === 0) return undefined
  const id = typeof item.id === 'string' && item.id.trim().length > 0 ? item.id.trim() : `AC-${index + 1}`
  return { id, criterion }
}

/** Normalize one risk entry (string shorthand or object). */
function normalizePlanRisk(item, index) {
  if (typeof item === 'string') {
    const text = item.trim()
    return text.length === 0 ? undefined : { text }
  }
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined
  const rawText = item.text ?? item.risk ?? item.description ?? item.problem
  const text = typeof rawText === 'string' ? rawText.trim() : ''
  if (text.length === 0) return undefined
  const mitigation = typeof item.mitigation === 'string' && item.mitigation.trim().length > 0
    ? item.mitigation.trim()
    : undefined
  return {
    text,
    ...mitigation === undefined ? {} : { mitigation },
  }
}

/**
 * Validate and normalize agy's structured plan output (REV-04).
 * String entries are accepted for steps/acceptance/risks as well as objects.
 */
export function validateStructuredPlan(structured) {
  if (structured === null || typeof structured !== 'object' || Array.isArray(structured)) {
    throw new Error(`agy returned a plan that is not an object (got ${JSON.stringify(structured)?.slice(0, 200) ?? String(structured)}).`)
  }
  const normalizeList = (list, normalize) => {
    if (!Array.isArray(list)) return []
    const out = []
    for (const item of list) {
      const normalized = normalize(item, out.length)
      if (normalized !== undefined) out.push(normalized)
    }
    return out
  }
  const steps = normalizeList(structured.steps, normalizePlanStep)
  const acceptance = normalizeList(structured.acceptance, normalizePlanAcceptance)
  const risks = normalizeList(structured.risks, normalizePlanRisk)
  const summary = typeof structured.summary === 'string' && structured.summary.trim().length > 0
    ? structured.summary.trim()
    : undefined
  return {
    ...summary === undefined ? {} : { summary },
    steps,
    acceptance,
    risks,
  }
}

/** Render a normalized structured plan as readable model-facing text. */
export function renderStructuredPlan(plan) {
  const normalized = plan !== null && typeof plan === 'object'
    ? validateStructuredPlan(plan)
    : { steps: [], acceptance: [], risks: [] }
  const lines = []
  if (normalized.summary !== undefined) lines.push(normalized.summary, '')
  lines.push('Steps:')
  if (normalized.steps.length === 0) lines.push('  (none)')
  for (let index = 0; index < normalized.steps.length; index += 1) {
    const step = normalized.steps[index]
    const meta = [
      Array.isArray(step.dependsOn) ? `dependsOn: ${step.dependsOn.length === 0 ? '(none)' : step.dependsOn.join(', ')}` : undefined,
      Array.isArray(step.files) && step.files.length > 0 ? `files: ${step.files.join(', ')}` : undefined,
    ].filter(Boolean)
    lines.push(`  ${index + 1}. [${step.id}] ${step.title}${step.detail === undefined ? '' : ` — ${step.detail}`}${meta.length === 0 ? '' : ` (${meta.join('; ')})`}`)
  }
  lines.push('', 'Acceptance criteria:')
  if (normalized.acceptance.length === 0) lines.push('  (none)')
  for (const item of normalized.acceptance) {
    lines.push(`  - [${item.id}] ${item.criterion}`)
  }
  lines.push('', 'Risks:')
  if (normalized.risks.length === 0) lines.push('  (none)')
  for (const risk of normalized.risks) {
    lines.push(`  - ${risk.text}${risk.mitigation === undefined ? '' : ` (mitigation: ${risk.mitigation})`}`)
  }
  return lines.join('\n')
}

/** One collected subprocess stream as text, tolerating a truncated tail. */
const textOf = reader => reader?.readFrom(0).text ?? ''

/**
 * Reconcile a model id with a reasoning effort.
 *
 * agy's model ids carry the effort as a suffix (`gemini-4-hydrogen-high`), and
 * passing `--effort` alongside a suffixed id is rejected as a conflict. So a
 * suffixed id wins: the effort argument is dropped rather than fighting the id.
 * An unsuffixed id (an orchestrator, a raw family name) takes the effort.
 */
export function reconcileEffort(model, effort) {
  if (model === undefined) return { model, effort }
  const suffix = AGY_EFFORTS.find(candidate => model.endsWith(`-${candidate}`))
  if (suffix === undefined) return { model, effort }
  return { model, effort: undefined, implied: suffix }
}

/** Bound one CLI answer so a runaway plan cannot flood the conversation. */
export function summarise(text, limit = 24000) {
  const value = text.trim()
  return value.length > limit ? `${value.slice(0, limit)}\n…[truncated ${value.length - limit} chars]` : value
}

/**
 * Normalize one usage payload for the panel's call trail.
 *
 * The CLI reports token counts under `*_tokens`; the panel wants four numbers it
 * can render without knowing the CLI's field names. An all-zero payload is
 * dropped rather than shown as `0 in / 0 out`, which would read as a free call.
 *
 * @param usage - agy's usage object, if it reported one.
 * @returns `{ input, output, cached, thinking }` or undefined.
 */
export function tokenSummary(usage) {
  if (usage === null || typeof usage !== 'object') return undefined
  const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  // The CLI has spelled the cached-read count a few ways across versions;
  // read all of them so a rename never silently zeroes the hit rate.
  const cachedTokens = usage.cache_read_tokens ?? usage.cache_read_input_tokens ?? usage.cached_tokens
  const input = number(usage.input_tokens)
  const output = number(usage.output_tokens)
  const cached = number(cachedTokens)
  const thinking = number(usage.thinking_tokens)
  if (input === 0 && output === 0 && cached === 0 && thinking === 0) return undefined
  return { input, output, cached, thinking }
}

/** The launcher reports a signed-out CLI only on stderr; surface it as advice. */
export function authHint(stderr) {
  return /not logged into Antigravity/i.test(stderr)
    ? 'Antigravity CLI is not signed in. Sign in once in a terminal (`agy`, then finish the Google sign-in), then retry.'
    : undefined
}

/**
 * Whether a failure looks transient: only a gateway hiccup is worth another
 * attempt. A throttle or an entitlement problem is not — retrying those spends
 * a process launch and can hammer the very limit that refused the call.
 */
export function transientHint(output) {
  return /(?:\b50[234]\b|overloaded|temporarily unavailable|gateway timeout|try again later)/i.test(output)
}

/**
 * Whether a failure is an entitlement (plan/permission) problem rather than a
 * hiccup. Surfaced as a fast failure: the same call will keep being refused.
 */
export function entitlementHint(output) {
  return /\bentitlement\b|not entitled|no entitlement/i.test(output)
    ? 'Antigravity reports an entitlement problem for this account. Retrying the same call will not help: check the plan in Antigravity, or run this call on another model.'
    : undefined
}

/**
 * Whether a failure is a Google Workspace / Gemini Enterprise policy or budget
 * decision (UX-01). The advice is deliberately Workspace-only: personal plan
 * guidance (and especially consumer credit links) must never be shown here,
 * and an administrator is the only one who can lift these limits.
 *
 * @param output - stderr and/or stream text of a failed call.
 */
export function workspaceHint(output) {
  const text = String(output ?? '')
  const credits = /ai\s+credits?/i.test(text)
    && /(?:exhaust|exceed|reach|insufficient|used\s*up|out\s+of|depleted|empty|limit)/i.test(text)
  const budget = /spending\s+(?:limit|cap)|credit\s+(?:limit|balance)|workspace\s+(?:limit|quota|budget)/i.test(text)
  const admin = /(?:admins?(?:istrator)?|google\s+workspace|workspace|organi[sz]ation|enterprise)/i.test(text)
    && /(?:disabled?|blocked|not\s+(?:enabled|available|allowed|permitted)|restricted|denied|disallowed|policy)/i.test(text)
    && /(?:model|feature|access|ai\s+credits?|usage|request|service|account|tool)/i.test(text)
  if (!(credits || budget || admin)) return undefined
  return 'Antigravity refused this call under a Google Workspace / Gemini Enterprise policy or credit limit (AI Credits, spending limit, or a model disabled by your administrator). Retrying will not help: ask your administrator to adjust the limit or enable the model at gemini.admin.google.com.'
}

/**
 * Actionable diagnosis when Hosted Remote Agents is unavailable (ECO-03).
 *
 * Google Workspace accounts have Hosted Remote Agents off by default, and only
 * an administrator can enable the feature. The hint is static: raw CLI output
 * can include request details or credentials, so none of it is echoed here.
 * @param output - stderr and/or stream text of a failed call.
 */
export function hostedRemoteAgentsHint(output) {
  const text = String(output ?? '')
  if (!/(?:hosted\s+)?remote[-_\s]+agents?/i.test(text)) return undefined
  const denied = /(?:disabled?|blocked|forbidden|denied|unauthori[sz]ed|not\s+(?:authori[sz]ed|enabled|available|allowed|permitted|supported)|off\s+by\s+default|default\s+(?:off|disabled)|unavailable|\b403\b)/i.test(text)
  if (!denied) return undefined
  const workspaceContext = /google\s+workspace|\bworkspace\b|organi[sz]ation|enterprise|admin(?:istrator)?|account|policy/i.test(text)
    || /hosted\s+remote\s+agents?/i.test(text)
  if (!workspaceContext) return undefined
  return 'Hosted Remote Agents is off by default for Google Workspace accounts. Ask your Workspace administrator to enable Hosted Remote Agents at gemini.admin.google.com, then retry (or disable remoteAgent in the plugin settings to run locally).'
}

/**
 * Whether an account looks restricted or flagged for a Terms of Service issue
 * (UX-01). This is a fast failure: retries cannot lift an account restriction
 * and could make the situation worse. The advice points at official guidance
 * only; the plugin does not try to resolve an appeal on the user's behalf.
 *
 * @param output - stderr and/or stream text of a failed call.
 */
export function accountRestrictionHint(output) {
  const text = String(output ?? '')
  // Explicit Terms-of-Service wording is unambiguous.
  const explicitTerms = /terms?\s+of\s+(?:service|use)|terms?\s+violation|\btos\b/i.test(text)
  // A Workspace / enterprise administrator message is a policy decision, not an
  // account restriction, unless it explicitly names the Terms of Service.
  if (!explicitTerms && /google\s+workspace|workspace|organi[sz]ation|enterprise|administrator|\badmin\b/i.test(text)) return undefined
  // A generic "policy violation" needs an account/user context; a content or
  // CLI policy message must not be misread as an account restriction.
  const accountPolicy = /(?:account|user|subscription)[^\n]{0,60}(?:violat(?:e|ed|es|ion|ing)[^\n]{0,30}(?:terms|polic(?:y|ies))|policy\s+violation)/i.test(text)
  // Account-restriction phrasing only: "user requested review" or "user flag
  // --foo" is ordinary CLI output, not a restriction.
  const restricted = /(?:account|user|subscription)\s+(?:has\s+been|have\s+been|is|was|were|got)\s+(?:permanently\s+|temporarily\s+)?(?:suspend(?:ed)?|restrict(?:ed)?|disabl(?:ed)?|block(?:ed)?|bann?(?:ed)?|flagged|under\s+review)/i.test(text)
    || /(?:suspend|restrict|disable|block|ban)[a-z]*\s+(?:the\s+|this\s+|your\s+)?(?:google\s+|workspace\s+)?account/i.test(text)
    || /(?:account|user)\s+(?:is\s+|has\s+been\s+)?(?:under|pending)\s+(?:a\s+)?review/i.test(text)
    || /(?:account|user)\s+(?:is\s+)?not\s+in\s+good\s+standing/i.test(text)
    || /\baccount\b[^\n]{0,30}\b(?:suspended|restricted|disabled|blocked|banned|flagged)\b/i.test(text)
  if (!(explicitTerms || accountPolicy || restricted)) return undefined
  return 'Antigravity reports that this account is restricted or flagged for a Terms of Service issue. Retrying will not help: review the official Antigravity Terms of Service and account appeal guidance before calling again.'
}

/**
 * The advice to append to a failed call, in priority order (UX-01).
 *
 * Workspace policy comes before account restriction: an admin-disabled
 * Workspace account or an enterprise policy message would otherwise read as a
 * ToS restriction. Both come before the generic entitlement and rate-limit
 * hints because their messages often mention a limit, a 403 or an entitlement
 * as well; the most specific diagnosis must win.
 * @param output - stderr and/or stream text of a failed call.
 */
export function failureHint(output) {
  return turboPolicyHint(output)
    ?? hostedRemoteAgentsHint(output)
    ?? workspaceHint(output)
    ?? accountRestrictionHint(output)
    ?? authHint(output)
    ?? entitlementHint(output)
    ?? rateLimitHint(output)
}

/**
 * Whether a failure is a rate limit. Retried by the caller (a human) after the
 * limit resets, not by the plugin after 400ms.
 */
export function rateLimitHint(output) {
  return /rate.?limit|too many requests|\b429\b/i.test(output)
    ? 'Antigravity rate-limited this call. Wait for the limit to reset before retrying; the plugin does not retry a throttle immediately.'
    : undefined
}

/**
 * Whether the CLI refused to resume the conversation itself.
 *
 * Only this justifies dropping the conversation and starting cold. A generic
 * failure (a bad model, a 503) used to discard a healthy conversation as well,
 * which turned one bad call into a cold restart for the rest of the task.
 */
export function conversationLost(output) {
  return /(?:conversation|session)[^\n]{0,80}(?:not found|unknown|invalid|expired|does not exist|no such|cannot be found|closed)/i.test(output)
    || /(?:cannot|unable to|failed to)\s+(?:resume|continue|find)\s+(?:the\s+)?(?:conversation|session)/i.test(output)
    || /invalid (?:conversation|session)(?: id)?/i.test(output)
}

/** Whether CLI output is an administrator / Workspace policy refusal. */
function isCliPolicyRefusal(text) {
  return /(?:policy|policies|administrator|\badmin\b|organi[sz]ation|enterprise|managed|google\s+workspace)[^\n]{0,80}(?:does\s+not\s+allow|disallow|block|forbid|deny|restrict|refus|not\s+(?:allowed|permitted|enabled))/i.test(text)
    || /(?:not\s+(?:allowed|permitted|enabled)|blocked|forbidden|denied|restricted)[^\n]{0,60}(?:policy|policies|administrator|organi[sz]ation|enterprise|workspace)/i.test(text)
}

/**
 * Whether a failed attach looks like the shared local CLI server is missing or
 * unreachable (PERF-01). Only consulted after a call that actually passed
 * `--server`, so an unrelated connection error cannot trigger the fallback.
 * @param haystack - combined stderr/stdout of the failed attempt.
 */
export function isServerUnavailableError(haystack) {
  const text = String(haystack ?? '')
  if (text.length === 0) return false
  const missing = /\bno\s+(?:running\s+|active\s+|shared\s+|local\s+|cli\s+)*(?:server|daemon)\b/i.test(text)
    || /\b(?:server|daemon)\b[^\n]{0,60}\b(?:not\s+(?:running|started|available|reachable|found|listening)|unavailable|unreachable|refused|disconnected|down)\b/i.test(text)
    || /\b(?:cannot|can't|could\s+not|unable\s+to|failed\s+to)\s+(?:connect|attach|reach)\b[^\n]{0,80}\b(?:server|daemon)\b/i.test(text)
    || /\b(?:connect|dial)\b[^\n]{0,80}\b(?:server|daemon)\b[^\n]{0,80}\b(?:failed|refused|error)\b/i.test(text)
    || /\bECONNREFUSED\b/i.test(text)
    || /\bconnection\s+refused\b/i.test(text)
  if (!missing) return false
  // A Workspace/administrator policy refusal is a diagnosis, not a missing
  // server, and must surface instead of silently falling back.
  return !isCliPolicyRefusal(text)
}

/**
 * Whether a failed call looks like the requested custom agent is unknown,
 * missing or not installed (PERF-02). Policy refusals are excluded so an
 * administrator decision is reported rather than silently retried away.
 * @param haystack - combined stderr/stdout of the failed attempt.
 */
export function isAgentUnavailableError(haystack) {
  const text = String(haystack ?? '')
  if (text.length === 0) return false
  const missing = /\b(?:unknown|invalid|no\s+such|missing|unrecognized|unsupported)\s+(?:custom\s+)?agent\b/i.test(text)
    || /\b(?:custom\s+)?agent\b[^\n]{0,80}\b(?:not\s+(?:found|installed|configured|available|known)|does\s+not\s+exist|unknown|invalid|unavailable|unrecognized)\b/i.test(text)
    || /\b(?:cannot|can't|could\s+not|unable\s+to|failed\s+to)\s+(?:load|find|resolve|use|select)\b[^\n]{0,60}\b(?:custom\s+)?agent\b/i.test(text)
    || /\b(?:agent|subagent)\b[^\n]{0,80}\b(?:not\s+(?:found|installed|configured|available|known)|does\s+not\s+exist|no\s+such)\b/i.test(text)
    || /\bno\s+(?:custom\s+)?agents?\s+(?:are\s+)?(?:available|found|installed|configured)\b/i.test(text)
  if (!missing) return false
  return !isCliPolicyRefusal(text)
}

/** Whether an error actually names a flag (with dashes), not just its word. */
function flagErrorMentions(haystack, name) {
  const escaped = String(name ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (escaped.length === 0) return false
  return new RegExp(`(?:^|[\\s"'=:(,])(?:--?)${escaped}(?=$|[\\s"'=:,.)])`, 'i').test(String(haystack ?? ''))
}

export function createConsultRuntime({ ctx, config, settings, sharedRuntimeState, persistedState, orchestrationReady, rootIdOf, assertSessionActive, workspace, runCommand, syncOrchestration }) {
  const {
    timeoutSeconds, extraArgs, resolveCommand, resolveTierRoute, isTierEnabled,
    tierDisabledMessage, reuseConversations, maxConversationTurns, argvPromptLimit,
    stdinPromptLimit, resolveCliOptions, resolveCliSafety, resolveServerMode, resolveAgents, resolveProject, resolveRemoteAgent, configuredAllowedRoots, resolveGuardrails, routes, retries,
  } = settings
  const { assertAllowedCwd, resolveCwd, canonicalCwd } = workspace

  /** agy conversations, keyed by the task root. */
  const conversations = new Map()
  /** Accumulated agy spend per task root. */
  const spends = new Map()
  /** Active per-root abort controllers so a new user message can interrupt in-flight agy calls. */
  const activeControllers = new Map()
  /** Per-task-root mutex so parallel calls do not race on the same agy conversation. */
  const conversationLocks = new Map()

  for (const [key, value] of Array.isArray(persistedState?.conversations) ? persistedState.conversations : []) {
    boundedSet(conversations, key, value)
  }
  for (const [key, value] of Array.isArray(persistedState?.spends) ? persistedState.spends : []) {
    boundedSet(spends, key, value)
  }

  /** Whether this agy build accepts --output-format stream-json. */
  let streamJsonSupported = true
  /** Whether this agy build accepts the prompt on stdin. */
  let stdinPromptSupported = config.useStdin !== false
  /** Whether this CLI accepts --disable-slash-commands / --add-dir. */
  let slashDisableSupported = true
  let addDirSupported = true
  /** SEC-03: optional safety flags; older CLIs that reject one are retried without it. */
  let sandboxSupported = true
  let settingsSupported = true
  /** PERF-01: attach may be unsupported or find no running server; remembered. */
  let serverAttachAvailable = true
  /** PERF-01: older CLIs that reject --no-server are remembered. */
  let noServerSupported = true
  /** Last resolved server mode, so an explicit config change re-arms attach. */
  let lastServerMode
  /** PERF-02: older CLIs that reject --agent are remembered. */
  let agentFlagSupported = true
  /** PERF-02: agent names reported unknown/missing are never retried. */
  const unavailableAgents = new Set()
  /** ECO-03: older CLIs that reject --project / --remote-agent are remembered. */
  let projectFlagSupported = true
  let remoteAgentFlagSupported = true

  /** Normalized CLI safety posture; older settings objects fall back to CLI_SAFETY. */
  function currentCliSafety() {
    const raw = (typeof resolveCliSafety === 'function' ? resolveCliSafety() : undefined) ?? CLI_SAFETY
    return {
      readOnlyMode: raw.readOnlyMode !== false,
      sandbox: raw.sandbox === true,
      permissionDeny: raw.permissionDeny === true,
      turbo: raw.turbo !== false,
    }
  }

  /** Remember one task's agy conversation, locally and on disk. */
  function rememberConversation(rootId, value) {
    if (rootId === undefined) return
    boundedSet(conversations, rootId, value)
    sharedRuntimeState?.setConversation?.(rootId, value)
  }

  /** Forget one task's agy conversation, locally and on disk. */
  function forgetConversation(rootId) {
    if (rootId === undefined) return false
    const existed = conversations.delete(rootId)
    sharedRuntimeState?.deleteConversation?.(rootId)
    return existed
  }

  function recordSpend(rootId, usage) {
    const spend = spends.get(rootId) ?? { calls: 0, input: 0, output: 0, cached: 0, thinking: 0 }
    const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
    const payload = usage !== null && typeof usage === 'object' ? usage : {}
    const tokens = {
      input: number(payload.input_tokens),
      output: number(payload.output_tokens),
      cached: number(payload.cache_read_tokens ?? payload.cache_read_input_tokens ?? payload.cached_tokens),
      thinking: number(payload.thinking_tokens),
    }
    spend.calls += 1
    spend.input += tokens.input
    spend.output += tokens.output
    spend.cached += tokens.cached
    spend.thinking += tokens.thinking
    boundedSet(spends, rootId, spend)
    // Mirror into the durable store: its spend copy drives the restart-surviving
    // total and the cross-session day buckets, and the same `calls: 1` keeps the
    // soft-budget check in step with the in-memory total.
    sharedRuntimeState?.recordUsage?.(rootId, { calls: 1, ...tokens })
  }

  function costLine(rootId) {
    const spend = spends.get(rootId)
    if (spend === undefined || spend.calls === 0) return undefined
    const scale = value => (value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value))
    // A CLI answer with no usage payload (or a zero increment) still counts as a
    // call: say so without printing a misleading `0 in, 0 out` (V1.1.1-FIX-07).
    const totalTokens = spend.input + spend.output + spend.cached + spend.thinking
    if (totalTokens === 0) return `agy so far: ${spend.calls} call(s), no token usage reported`
    // `in` is the uncached new input; `cached` is a sibling count of cache
    // reads, so the hit rate is cached/(input+cached) and is never clamped
    // (V1-FIX-05). Clamping hid an impossible >100% instead of showing it.
    const totalIn = spend.input + spend.cached
    const cached = totalIn > 0 ? ` (${Math.round((spend.cached / totalIn) * 100)}% cached)` : ''
    const thinking = spend.thinking > 0 ? `, ${scale(spend.thinking)} thinking` : ''
    return `agy so far: ${spend.calls} call(s), ${scale(spend.input)} in${cached}, ${scale(spend.output)} out${thinking}`
  }

  async function withRootLock(key, fn) {
    if (key === undefined) return fn()
    const prev = conversationLocks.get(key) ?? Promise.resolve()
    let release
    const gate = new Promise(resolve => { release = resolve })
    const chain = prev.then(() => gate, () => gate)
    conversationLocks.set(key, chain)
    await prev.catch(() => {})
    try {
      return await fn()
    } finally {
      release()
      if (conversationLocks.get(key) === chain) conversationLocks.delete(key)
    }
  }

  function guardLine(rootId) {
    const guard = evaluateCostGuard(spends.get(rootId), resolveGuardrails())
    if (guard === undefined) return undefined
    const parts = []
    if (guard.calls !== undefined) parts.push(`${guard.calls.used}/${guard.calls.limit} calls`)
    if (guard.tokens !== undefined) parts.push(`${guard.tokens.used}/${guard.tokens.limit} tokens`)
    return `⚠ agy budget warning: ${parts.join(', ')} — soft limit, the call was allowed`
  }

  function interruptActiveCalls(rootId, reason) {
    const active = activeControllers.get(rootId)
    if (active === undefined || active.size === 0) return 0
    let count = 0
    for (const entry of active) {
      if (entry.interrupted) continue
      entry.interrupted = true
      if (typeof reason === 'string' && reason.length > 0) entry.reason = reason
      count += 1
      try {
        entry.controller.abort(new Error(entry.reason ?? 'Interrupted by a new user message'))
      } catch {
        // Already aborted.
      }
    }
    return count
  }

  async function runAgy(args, exec, { purpose, mode, schema, prompt: initialPrompt, rebuildPrompt, route, stateless = false }) {
    if (args.effort !== undefined && !AGY_EFFORTS.includes(args.effort)) {
      throw new Error(`unknown reasoning effort ${JSON.stringify(args.effort)}; use one of ${AGY_EFFORTS.join(', ')}`)
    }
    // SEC-03: validate extraArgs before resolving or spawning anything, so a
    // rejected mode override / internal flag never reaches the CLI.
    const safety = currentCliSafety()
    const checkedExtraArgs = validateExtraArgs(extraArgs, safety)
    if (checkedExtraArgs.rejected.length > 0) {
      throw new Error(`extraArgs rejected by the CLI safety policy: ${checkedExtraArgs.rejected.map(entry => entry.message).join('; ')}`)
    }
    const safeExtraArgs = checkedExtraArgs.args
    let prompt = initialPrompt
    // Validate the directory only when the caller named one: the default is the
    // session's own workspace, which the user already scoped. Checking it here
    // rather than inside `resolveCwd` keeps that helper synchronous for the
    // tools/execute middleware. The canonical form is taken INSIDE the root
    // lock: `canonicalCwd` awaits `realpath`, and awaiting it before the lock
    // let two concurrent calls reach the lock in completion order instead of
    // call order. A session opened through a symlinked path still lands on the
    // same conversation key as an explicit `cwd`.
    const requestedCwd = args.cwd === undefined
      ? resolveCwd(args, exec)
      : await assertAllowedCwd(resolveCwd(args, exec), exec)
    const rootId = exec.agent === undefined ? undefined : rootIdOf(exec.agent)
    // `route` lets one call run on another tier's model without changing what
    // the call *is* (adaptive review). The tier switch checks already happened.
    const tier = resolveTierRoute(rootId, route ?? purpose)
    // A model id that already carries the effort wins over the tier's effort.
    const { model, effort } = reconcileEffort(args.model ?? tier.model, args.effort ?? tier.effort)

    /** Wall-clock start of the call, reported so a review can show its duration. */
    const startedAt = Date.now()

    // The panel's call trail starts here rather than at the tool: a call that
    // waits on the per-root lock is already a fact the user should see.
    const callId = orchestrationReady && rootId !== undefined
      ? sharedRuntimeState.beginCall(rootId, {
          tier: purpose,
          mode: mode ?? purpose,
          model,
          effort,
          cwd: requestedCwd,
          ...route === undefined || route === purpose ? {} : { route, downgraded: true },
        })
      : undefined
    /** Finish the recorded call exactly once, whichever way this attempt ends. */
    let callFinished = false
    const finishCall = (result) => {
      if (callFinished || callId === undefined) return
      callFinished = true
      sharedRuntimeState.endCall(rootId, callId, result)
    }
    /**
     * Publish one live step to the panel, throttled.
     *
     * agy's stream-json emits a step update per model/tool move, sometimes many
     * per second. The panel polls every two seconds, so writing each one would
     * only churn the shared record; a state or step change always goes through,
     * and within the same step at most one write per drain interval.
     */
    let lastActivityKey
    let lastActivityAt = 0
    const publishActivity = (activity) => {
      if (rootId === undefined || callId === undefined) return
      if (typeof sharedRuntimeState?.updateCallActivity !== 'function') return
      const key = `${activity?.index ?? ''}:${activity?.state ?? ''}:${activity?.type ?? ''}`
      const at = Date.now()
      if (key === lastActivityKey && at - lastActivityAt < LIVE_ACTIVITY_INTERVAL_MS) return
      lastActivityKey = key
      lastActivityAt = at
      sharedRuntimeState.updateCallActivity(rootId, callId, activity)
    }

    let executable
    try {
      executable = await ctx.subprocess.resolveExecutable(resolveCommand(), undefined, exec.signal)
    } catch (error) {
      // A missing CLI is a failed call like any other, but this happens before
      // the locked section whose catch closes the recorded call — so without
      // this the panel keeps a permanently spinning entry.
      finishCall({ ok: false, error: String(error?.message ?? error) })
      throw error
    }

    // Register the controller before queueing on the root lock. A second call
    // for the same task waits in that queue, and a new user message must be able
    // to cancel it while it waits — not only once it has started a process.
    const callController = new AbortController()
    const controllerEntry = { controller: callController, interrupted: false }
    const onParentAbort = () => {
      try { callController.abort(exec.signal?.reason) } catch {}
    }
    if (exec.signal?.aborted) onParentAbort()
    else exec.signal?.addEventListener('abort', onParentAbort, { once: true })
    let bucket
    if (rootId !== undefined) {
      bucket = activeControllers.get(rootId)
      if (bucket === undefined) {
        bucket = new Set()
        activeControllers.set(rootId, bucket)
      }
      bucket.add(controllerEntry)
    }
    const releaseController = () => {
      exec.signal?.removeEventListener('abort', onParentAbort)
      if (bucket === undefined) return
      bucket.delete(controllerEntry)
      if (bucket.size === 0) activeControllers.delete(rootId)
    }
    const interruptedError = () => new Error(
      controllerEntry.reason
      ?? 'agy call was interrupted because the user sent a new message. Read and address the user\'s latest message first, then call agy again if still needed.',
    )
    const wasInterrupted = () => controllerEntry.interrupted || callController.signal.aborted

    const runOnce = async () => {
      // Canonical here, inside the root lock for stateful calls: the symlink
      // form is what a session's header carries, and two calls must be
      // serialized in the order they were made, not in the order their
      // `realpath` syscalls happened to finish.
      const cwd = args.cwd === undefined ? await canonicalCwd(requestedCwd) : requestedCwd
      try {
        // Cancelled while queued: do not spend a turn on it anyway.
        if (wasInterrupted()) throw interruptedError()
        const logFile = join(tmpdir(), `dsh-agy-${process.pid}-${randomUUID().slice(0, 8)}.log`)

        // PERF-01/02: resolve live configuration once per call. The fallback
        // state above is process-wide so later calls skip a failed flag; a
        // serverMode change re-arms attach so a config edit is always obeyed.
        const requestedServerMode = typeof resolveServerMode === 'function' ? resolveServerMode() : readServerMode(config)
        const serverMode = requestedServerMode === 'attach' || requestedServerMode === 'no-server'
          ? requestedServerMode
          : 'standalone'
        if (serverMode !== lastServerMode) {
          lastServerMode = serverMode
          if (serverMode === 'attach') serverAttachAvailable = true
        }
        const agents = readAgents(typeof resolveAgents === 'function' ? resolveAgents() : config)
        const agentName = purpose === 'plan' ? agents.planAgent : (purpose === 'review' ? agents.reviewAgent : '')
        const project = typeof resolveProject === 'function' ? resolveProject() : readProject(config)
        const remoteAgent = typeof resolveRemoteAgent === 'function' ? resolveRemoteAgent() : readRemoteAgent(config)
        let serverFallback = false
        let agentFallback = false
        let projectFallback = false
        let remoteAgentFallback = false
        const fallbackNotice = () => {
          const lines = []
          if (project.length > 0 && (!projectFlagSupported || projectFallback)) {
            lines.push('installed agy does not support --project; this call ran without the configured project')
          }
          if (remoteAgent && (!remoteAgentFlagSupported || remoteAgentFallback)) {
            lines.push('installed agy does not support --remote-agent; this call ran without Hosted Remote Agents')
          }
          return lines.length === 0 ? undefined : `Notice: ${lines.join('; ')}.`
        }
        const fallbackMarkers = () => ({
          ...serverFallback || (serverMode === 'attach' && !serverAttachAvailable) ? { serverFallback: true } : {},
          ...agentFallback || (agentName.length > 0 && (!agentFlagSupported || unavailableAgents.has(agentName)))
            ? { agentFallback: true, agentFallbackName: agentName }
            : {},
          ...project.length > 0 && (!projectFlagSupported || projectFallback)
            ? { projectFallback: true, projectFallbackName: project }
            : {},
          ...remoteAgent && (!remoteAgentFlagSupported || remoteAgentFallback)
            ? { remoteAgentFallback: true }
            : {},
          ...fallbackNotice() === undefined ? {} : { notice: fallbackNotice() },
        })

        // Extra readable roots for the CLI (FEAT-05). Resolved once per call:
        // only real directories inside no particular boundary are passed, and
        // the workspace itself is excluded because it is already the cwd.
        const cliOptions = resolveCliOptions()
        const cliRoots = []
        if (cliOptions.passAllowedRootsToCli === true) {
          for (const candidate of configuredAllowedRoots(cwd).slice(0, 8)) {
            try {
              const real = await realpath(candidate)
              if (real === cwd || cliRoots.includes(real)) continue
              const info = await stat(real)
              if (info.isDirectory()) cliRoots.push(real)
            } catch {
              // A configured root that no longer exists must not fail the call.
            }
          }
        }

        /**
         * One attempt. `resume` is the conversation id to continue, if any.
         *
         * While the process runs, its collected stdout is drained incrementally
         * so `step_update` events can publish the live activity line; the parser
         * still settles the final result after exit. A reader without the offset
         * protocol is read once, exactly as before.
         */
        const attempt = async (resume, useStream, useStdin) => {
          const argv = [executable]
          if (useStdin) {
            argv.push('--input-format', 'text')
          } else {
            // Bound at send time: a stdin→argv fallback may have rebuilt the
            // prompt for the smaller argv budget (`rebuildPrompt`).
            argv.push('--print', clipToUnits(prompt, argvPromptLimit, `\n…[prompt truncated at ${argvPromptLimit} units to fit the CLI argv limit]`))
          }
          // SEC-03: official safety flags from one shared builder. Turbo stays
          // before --output-format and the rest after it so the default argv
          // matches v1.3.2 byte-for-byte; sandbox/settings are opt-in.
          const safetyFlags = buildSafetyArgv(safety, { sandbox: sandboxSupported, settings: settingsSupported })
          if (safetyFlags.includes('--dangerously-skip-permissions')) argv.push('--dangerously-skip-permissions')
          argv.push('--output-format', useStream ? 'stream-json' : 'json')
          for (const flag of safetyFlags) {
            if (flag !== '--dangerously-skip-permissions') argv.push(flag)
          }
          // PERF-01: attach to the shared local CLI server or explicitly opt
          // out; standalone keeps the historical argv byte-for-byte.
          if (serverMode === 'attach' && serverAttachAvailable) argv.push('--server')
          else if (serverMode === 'no-server' && noServerSupported) argv.push('--no-server')
          // PERF-02: only the plan and review tiers use the configured
          // read-only custom agent; quick consult keeps the default agent.
          if (agentName.length > 0 && agentFlagSupported && !unavailableAgents.has(agentName)) {
            argv.push('--agent', agentName)
          }
          // ECO-03: optional project context and Hosted Remote Agents. These
          // are additive to the read-only plan flags and cwd allow-list above.
          argv.push(...buildContextArgv({
            project: projectFlagSupported && !projectFallback ? project : '',
            remoteAgent: remoteAgent && remoteAgentFlagSupported && !remoteAgentFallback,
          }))
          if (model !== undefined) argv.push('--model', model)
          if (effort !== undefined) argv.push('--effort', effort)
          // Slash/skill expansion in print mode can turn diff text into a
          // command; the flag stops that. Old CLIs are detected and retried.
          if (cliOptions.disableSlashCommands === true && slashDisableSupported) argv.push('--disable-slash-commands')
          if (cliRoots.length > 0 && addDirSupported) {
            for (const dir of cliRoots) argv.push('--add-dir', dir)
          }
          if (timeoutSeconds > 0) argv.push('--print-timeout', `${timeoutSeconds}s`)
          if (schema !== undefined) argv.push('--json-schema', JSON.stringify(schema))
          if (resume !== undefined) argv.push('--conversation', resume)
          if (safeExtraArgs.length > 0) argv.push(...safeExtraArgs)
          // Per-call log outside the checkout so concurrent runs never contend.
          argv.push('--log-file', logFile)

          // Only a call that asked for `--json-schema` may unwrap a JSON
          // `response`: an unstructured answer that happens to be JSON is text.
          const parser = createStreamParser({
            expectStructured: schema !== undefined,
            onActivity: publishActivity,
          })
          const handle = ctx.subprocess.spawn({
            argv,
            cwd,
            stdio: {
              stdin: useStdin
                ? { data: clipToUnits(prompt, stdinPromptLimit, `\n…[prompt truncated at ${stdinPromptLimit} units]`) }
                : 'ignore',
              stdout: { maxBytes: 4 * 1024 * 1024 },
              stderr: { maxBytes: 256 * 1024 },
            },
            graceMs: 5000,
            signal: callController.signal,
          })

          // Drain the collected stdout while the process runs: this is what turns
          // `step_update` events into the panel's live activity. A reader without
          // the offset protocol (an older host, a test double) keeps the old
          // read-once-after-exit behaviour.
          const reader = handle.collected?.stdout
          let offset = 0
          let incremental = false
          let drainTimer
          const drain = (final) => {
            if (reader === undefined || typeof reader.readFrom !== 'function') return
            const read = reader.readFrom(offset)
            if (read === null || typeof read !== 'object' || typeof read.nextOffset !== 'number') return
            incremental = true
            if (typeof read.text !== 'string' || read.text.length === 0) return
            // Only complete lines while the process runs: a delta that stops in
            // the middle of a UTF-8 sequence decodes to replacement characters,
            // which would corrupt that JSON line permanently. The final drain
            // reads the settled buffer, where the stream end is a safe boundary.
            if (!final && !read.text.endsWith('\n')) return
            parser.push(read.text)
            offset = read.nextOffset
          }
          if (useStream && typeof setInterval === 'function') {
            drainTimer = setInterval(() => {
              // A reader that throws must not become an uncaught exception in the
              // timer: the call itself would still settle, but the process would
              // crash first.
              try { drain(false) } catch {}
            }, LIVE_ACTIVITY_INTERVAL_MS)
            drainTimer.unref?.()
          }
          let exitCode
          try {
            ({ exitCode } = await handle.done)
          } finally {
            if (drainTimer !== undefined) clearInterval(drainTimer)
            if (incremental) {
              drain(true)
            } else if (reader !== undefined) {
              const settled = textOf(reader)
              if (settled.length > 0) parser.push(settled)
            }
          }
          const stream = parser.finish()
          return {
            exitCode,
            stream,
            initToolsCount: stream.initToolsCount,
            stderr: textOf(handle.collected.stderr),
            // Kept for the legacy path: one string to report and to classify.
            get stdout() {
              return stream.result !== undefined ? '' : (stream.raw ?? '')
            },
          }
        }

        // Reuse the conversation only when enabled, same cwd, and under turn cap.
        //
        // `turns` is the max of two counters (V1-FIX-04): some CLI builds report
        // `num_turns` as the conversation's cumulative total while others report
        // the turn count of the single `--print` call (always 1). Either counter
        // reaching the cap must rotate, so the larger of the two is used — an
        // `invocations`-only reading would keep resuming a conversation whose
        // reported turn count is already over the limit.
        const key = rootId
        const known = reuseConversations && !stateless && key !== undefined ? conversations.get(key) : undefined
        const counterOf = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
        const turnsUsed = known === undefined
          ? 0
          : Math.max(counterOf(known.turns), counterOf(known.invocations))
        let resume = known !== undefined && known.cwd === cwd && turnsUsed < maxConversationTurns ? known.id : undefined
        if (!stateless && key !== undefined && resume === undefined) {
          forgetConversation(key)
          syncOrchestration(key)
        }

        // Stream-json is what makes structured output and usage readable, and
        // stdin avoids argv length caps and process-table leakage. Either one
        // falls back cleanly once if an older CLI build does not accept it.
        let useStream = streamJsonSupported
        let useStdin = stdinPromptSupported
        let output
        let transientAttempts = 0
        // This review may have queued behind a call that already learned the CLI
        // needs argv. Its prompt was built for the larger stdin budget, so
        // rebuild it for argv now — the end-clip below would otherwise drop the
        // rubric, requirements and evidence first.
        if (!useStdin && typeof rebuildPrompt === 'function') {
          prompt = await rebuildPrompt(argvPromptLimit)
        }
        try {
          for (; ;) {
            try {
              output = await attempt(resume, useStream, useStdin)
            } catch (spawnError) {
              if (wasInterrupted()) throw interruptedError()
              if (useStdin && /stdin/i.test(String(spawnError?.message ?? spawnError))) {
                useStdin = false
                stdinPromptSupported = false
                if (typeof rebuildPrompt === 'function') prompt = await rebuildPrompt(argvPromptLimit)
                continue
              }
              throw spawnError
            }
            if (wasInterrupted()) throw interruptedError()
            if (output.exitCode === 0) break
            const haystack = `${output.stream?.raw ?? ''}\n${output.stderr}`
            // An older CLI that rejects stdin / --input-format must fall back to --print argv.
            if (useStdin && /(?:empty prompt|no prompt|usage:.*--print|requires.*--print|(?:unknown|unrecognized|invalid|unsupported|not defined).*(?:input-format))/i.test(haystack)) {
              useStdin = false
              stdinPromptSupported = false
              if (typeof rebuildPrompt === 'function') prompt = await rebuildPrompt(argvPromptLimit)
              continue
            }
            // FEAT-05 flags are optional: an older CLI that rejects one is
            // retried without it, exactly once, like the stream-json fallback.
            if (slashDisableSupported && /disable-slash-commands/i.test(haystack)
              && /(?:unknown|unrecognized|invalid|unsupported|not defined|unexpected)/i.test(haystack)) {
              slashDisableSupported = false
              continue
            }
            if (addDirSupported && /add-dir/i.test(haystack)
              && /(?:unknown|unrecognized|invalid|unsupported|not defined|unexpected)/i.test(haystack)) {
              addDirSupported = false
              continue
            }
            // SEC-03 flags are optional: an older CLI that rejects --sandbox or
            // --settings is retried once without that capability. Each flag is
            // disabled at most once, so this cannot loop.
            if (safety.sandbox && sandboxSupported && isUnsupportedFlagError(haystack, '--sandbox')) {
              sandboxSupported = false
              continue
            }
            if ((safety.sandbox || safety.permissionDeny) && settingsSupported && isUnsupportedFlagError(haystack, '--settings')) {
              settingsSupported = false
              continue
            }
            // PERF-01: an older CLI that rejects --server/--no-server, or an
            // attach with no running shared server, drops the flag and retries
            // once in this same call (one accounting entry, one finishCall).
            const serverFlagUnsupported = flagErrorMentions(haystack, 'server') && isUnsupportedFlagError(haystack, '--server')
            if (serverMode === 'attach' && serverAttachAvailable
              && (serverFlagUnsupported || isServerUnavailableError(haystack))) {
              serverAttachAvailable = false
              serverFallback = true
              continue
            }
            if (serverMode === 'no-server' && noServerSupported
              && flagErrorMentions(haystack, 'no-server') && isUnsupportedFlagError(haystack, '--no-server')) {
              noServerSupported = false
              serverFallback = true
              continue
            }
            // PERF-02: an older CLI without --agent, or an agent that is not
            // installed/unknown, retries once without it. A missing name is
            // remembered individually; a missing flag disables every agent.
            const agentFlagUnsupported = flagErrorMentions(haystack, 'agent') && isUnsupportedFlagError(haystack, '--agent')
            if (agentName.length > 0 && agentFlagSupported && !unavailableAgents.has(agentName)
              && (agentFlagUnsupported || isAgentUnavailableError(haystack))) {
              if (agentFlagUnsupported) agentFlagSupported = false
              unavailableAgents.add(agentName)
              agentFallback = true
              continue
            }
            // ECO-03: optional flags fall back once, exactly like serverMode /
            // agent. A Workspace policy refusal is deliberately excluded by
            // isUnsupportedFlagError so it surfaces with administrator advice.
            if (project.length > 0 && projectFlagSupported && !projectFallback
              && flagErrorMentions(haystack, 'project') && isUnsupportedFlagError(haystack, '--project')) {
              projectFlagSupported = false
              projectFallback = true
              continue
            }
            if (remoteAgent && remoteAgentFlagSupported && !remoteAgentFallback
              && flagErrorMentions(haystack, 'remote-agent') && isUnsupportedFlagError(haystack, '--remote-agent')) {
              remoteAgentFlagSupported = false
              remoteAgentFallback = true
              continue
            }
            // An older CLI that does not know the format must not fail the task.
            if (useStream && /(?:invalid|unknown|unsupported|unrecognized).*(?:stream-json|output-format)|(?:stream-json).*(?:invalid|unknown|unsupported)/i.test(haystack)) {
              useStream = false
              streamJsonSupported = false
              continue
            }
            // A signed-out CLI, an entitlement problem or a throttle is not a
            // hiccup: retrying costs a launch, can hammer the limit, and must
            // not throw away a healthy conversation. Fail fast with advice and
            // keep `resume` so signing in later continues the same context.
            if (failureHint(haystack) !== undefined) {
              break
            }
            // A gateway hiccup is worth another attempt on the same conversation.
            if (transientAttempts < retries && transientHint(haystack) && !callController.signal.aborted) {
              transientAttempts += 1
              await new Promise(resolve => setTimeout(resolve, 400 * transientAttempts))
              continue
            }
            // Only a conversation the CLI says it cannot resume justifies a
            // cold start; any other failure keeps it for the next call.
            if (resume !== undefined && conversationLost(haystack)) {
              forgetConversation(key)
              resume = undefined
              continue
            }
            break
          }

          if (output.exitCode !== 0) {
            const haystack = `${output.stream?.raw ?? ''}\n${output.stderr}`
            const hint = failureHint(haystack)
            const transient = transientHint(haystack)
            throw new Error(`agy exited with code ${output.exitCode}${hint === undefined ? '' : `. ${hint}`}${
              hint === undefined && transient ? ' The gateway looked temporarily unavailable; retrying the same call later may work, or run it on another model.' : ''
            }\n${summarise(output.stderr, 4000)}`)
          }
        } finally {
          await unlink(logFile).catch(() => {})
        }

        const streamed = output.stream
        // FEAT-05: the init event lists the CLI's tools, so the doctor's tool
        // count costs nothing — it is recorded from every real call.
        if (typeof output.initToolsCount === 'number') {
          sharedRuntimeState?.setLastCliInit?.({ toolsCount: output.initToolsCount, observedAt: Date.now() })
        }
        const parsed = streamed?.result
        if (parsed === undefined && streamed?.streamSeen === true) {
          // The stream started and never produced a result: a truncated run. Falling
          // through to the legacy path would report the raw events as prose.
          throw new Error(`agy's stream ended without a result event${streamed.errors === undefined ? '' : `: ${summarise(streamed.errors.join('; '), 800)}`}`)
        }
        if (parsed === undefined) {
          // Not stream-json: either an older CLI's single object, or plain prose.
          // `stream.raw` holds whatever did not parse as an event.
          const raw = streamed?.raw ?? ''
          let legacy
          try {
            legacy = JSON.parse(raw)
          } catch {
            const plain = summarise(raw)
            if (plain.length === 0) {
              const hint = failureHint(`${output.stream?.raw ?? ''}\n${output.stderr}`)
              throw new Error(`agy returned an empty answer.${hint === undefined ? ` stderr: ${summarise(output.stderr, 2000)}` : ` ${hint}`}`)
            }
            // V1.1.1-FIX-07: a CLI build that prints raw prose (no JSON envelope,
            // no usage) is still a successful call. Count it and publish the
            // spend before the cost line is read, or pure-text calls would never
            // move `calls`, the day buckets or the soft-call limit.
            if (rootId !== undefined) {
              recordSpend(rootId, undefined)
              syncOrchestration(rootId)
            }
            finishCall({ ok: true })
            return {
              plain,
              model,
              effort,
              cost: [rootId === undefined ? undefined : costLine(rootId), fallbackNotice()].filter(Boolean).join('\n') || undefined,
              durationMs: Math.max(0, Date.now() - startedAt),
              ...fallbackMarkers(),
            }
          }
          return finishFromResult(
            normaliseResult(legacy, legacy.conversation_id, { expectStructured: schema !== undefined }),
            raw,
          )
        }
        return finishFromResult(parsed, streamed.raw ?? '')

        /**
         * Shared tail for both paths: validate the status, remember the
         * conversation, account the tokens, and shape the tool's return value.
         * @param result - a normalised result.
         * @param raw - unpreprocessed text, for error reporting.
         */
        function finishFromResult(result, raw) {
          if (result === undefined) {
            throw new Error(`agy returned output this plugin could not read: ${summarise(raw, 2000)}`)
          }
          if (result.status !== undefined && result.status !== 'SUCCESS') {
            throw new Error(`agy reported ${result.status}: ${summarise(result.response || output.stderr, 2000)}`)
          }
          // A resumed call reports the whole conversation's cumulative usage on
          // current CLI builds, so only the difference from the watermark
          // recorded for that same conversation belongs to this call
          // (V1-FIX-06). The watermark lives on the conversation entry, which is
          // already persisted, so a restart does not re-count either.
          const priorConversation = stateless || key === undefined ? undefined : conversations.get(key)
          const cumulative = tokenSummary(result.usage)
          const continued = priorConversation !== undefined
            && resume !== undefined
            && priorConversation.id === result.conversationId
          const accountedUsage = netUsage(result.usage, continued ? priorConversation.usage : undefined)
          // A continued call that reports no usage must not drop the watermark:
          // the next resumed call would then lack a baseline and count the whole
          // cumulative total again.
          const nextWatermark = cumulative ?? (continued ? priorConversation.usage : undefined)
          if (!stateless && reuseConversations && key !== undefined && typeof result.conversationId === 'string') {
            const priorCalls = continued
              ? (typeof priorConversation.invocations === 'number' && Number.isFinite(priorConversation.invocations)
                ? priorConversation.invocations
                : (typeof priorConversation.turns === 'number' ? priorConversation.turns : 0))
              : 0
            const invocations = priorCalls + 1
            const reportedTurns = typeof result.numTurns === 'number' && Number.isFinite(result.numTurns)
              ? result.numTurns
              : 0
            rememberConversation(key, {
              id: result.conversationId,
              // Whichever reading of `num_turns` this CLI build uses, the larger
              // of the two counters reaches `maxConversationTurns` in time.
              turns: Math.max(invocations, reportedTurns),
              invocations,
              cwd,
              // The cumulative counters of the whole conversation: what the next
              // resumed call subtracts from what it reports.
              ...nextWatermark === undefined ? {} : { usage: nextWatermark },
            })
          }
          // Shape the tool's return value here rather than in a shared helper:
          // `model`, `effort` and `costLine` are per-call, so a helper outside this
          // closure would have to take four parameters to do the same job.
          const answer = typeof result.response === 'string' && result.response.length > 0 ? result.response : raw
          const plain = summarise(answer)
          // An empty answer with no structured output is a failure the caller
          // must see, not a success with nothing in it. Checked BEFORE spend is
          // recorded, so a failed call is not counted (V1.1.1-FIX-07).
          if (result.structured === undefined && plain.length === 0) {
            const hint = failureHint(`${output.stream?.raw ?? ''}\n${output.stderr}`)
            throw new Error(`agy returned no structured output and an empty answer.${hint === undefined ? '' : ` ${hint}`}`)
          }
          if (rootId !== undefined) {
            recordSpend(rootId, accountedUsage)
            // Publish at once so the panel's "续接 N/12 轮" counts the turn that
            // just happened, and the spend it reports includes that turn.
            syncOrchestration(rootId)
          }
          const usage = accountedUsage === undefined ? undefined : JSON.stringify(accountedUsage)
          const cost = [rootId === undefined ? undefined : costLine(rootId), fallbackNotice()].filter(Boolean).join('\n') || undefined
          const tokens = tokenSummary(accountedUsage)
          finishCall({
            ok: true,
            tokens,
            conversationTurns: result.numTurns,
          })
          // A plan is the one answer the panel keeps as its own section: it is
          // what the agent was told to implement, and it is the only agy output
          // a later reader needs verbatim.
          if (purpose === 'plan' && result.structured === undefined) {
            sharedRuntimeState?.recordPlan?.(rootId, { text: plain, model, effort })
          }
          const durationMs = Math.max(0, Date.now() - startedAt)
          if (result.structured === undefined) return { plain, model, effort, usage, cost, tokens, durationMs, ...fallbackMarkers() }
          return { structured: result.structured, plain, model, effort, usage, cost, tokens, durationMs, ...fallbackMarkers() }
        }
      } finally {
        releaseController()
      }
    }
      // `stateless` (SEC-03 / REV-01 independent review) skips the per-root mutex and
    // conversation reuse so independent chunks can run concurrently; spend,
    // activity and abort handling still apply.
    const running = stateless ? runOnce() : withRootLock(rootId, runOnce)
    // A rejected attempt is one recorded call that errored, so the panel never
    // leaves it spinning; the success paths close their own entry.
    return running.catch((error) => {
      finishCall({ ok: false, error: String(error?.message ?? error) })
      throw error
    })
  }

  async function executeConsult(args, exec) {
  assertSessionActive(exec)
  const mode = args.mode ?? 'plan'
  const purpose = mode === 'quick' ? 'consult' : (mode === 'review' ? 'review' : 'plan')
  // Tier switched off in quick config: refuse before any subprocess so
  // the caller handles this step directly instead of burning a call.
  const rootId = exec.agent === undefined ? undefined : rootIdOf(exec.agent)
  if (!isTierEnabled(rootId, purpose)) throw new Error(tierDisabledMessage(purpose))
  const prompt = mode === 'review'
    ? `Review the work described below as a skeptical senior engineer. Report concrete defects, risks and missing tests with file paths and line numbers. Do not modify any file.\n\n${args.prompt}`
    : args.prompt
  const wantStructured = mode === 'plan' && args.structured === true
  const result = await runAgy(args, exec, {
    purpose,
    mode,
    prompt,
    ...wantStructured ? { schema: PLAN_SCHEMA } : {},
  })
  const guard = rootId === undefined ? undefined : guardLine(rootId)
  const cost = [result.cost, guard].filter(Boolean).join('\n')
  const base = {
    text: result.plain,
    ...result.model === undefined ? {} : { model: result.model },
    ...result.effort === undefined ? {} : { effort: result.effort },
    ...result.usage === undefined ? {} : { usage: result.usage },
    ...cost.length === 0 ? {} : { cost },
  }
  if (!wantStructured) return base
  if (result.structured === undefined) {
    throw new Error(`agy did not return a structured plan. Its answer:\n${result.plain}`)
  }
  const plan = validateStructuredPlan(result.structured)
  const text = renderStructuredPlan(plan)
  if (rootId !== undefined) {
    sharedRuntimeState?.recordPlan?.(rootId, {
      text,
      model: result.model,
      effort: result.effort,
      structured: true,
      ...plan.summary === undefined ? {} : { summary: plan.summary },
      steps: plan.steps,
      acceptance: plan.acceptance,
      risks: plan.risks,
    })
  }
  return { ...base, text, structured: plan }
  }

  async function executeModels(_args, exec) {
  assertSessionActive(exec)
  const { exitCode, stdout, stderr } = await runCommand([resolveCommand(), 'models'], homedir(), exec.signal, 256 * 1024)
  if (exitCode !== 0) {
    const hint = failureHint(stderr)
    throw new Error(`agy models exited with code ${exitCode}${hint === undefined ? '' : `. ${hint}`}: ${summarise(stderr, 2000)}`)
  }
  const models = stdout
    .split('\n')
    .map(line => line.split('\t')[0].trim())
    .filter(line => line.length > 0)
  const rootId = exec.agent === undefined ? undefined : rootIdOf(exec.agent)
  const fmt = (tier) => `${tier.model ?? '(cli default)'} / ${tier.effort ?? '(model default)'}`
  const defaults = {
    plan: fmt(resolveTierRoute(rootId, 'plan')),
    consult: fmt(resolveTierRoute(rootId, 'consult')),
    review: fmt(resolveTierRoute(rootId, 'review')),
  }
  return { models, efforts: [...AGY_EFFORTS], defaults }
  }

  async function executeRoutes(args, exec) {
  assertSessionActive(exec)
  if (exec.agent === undefined) throw new Error('agy_routes needs a calling agent')
  for (const key of ['planEffort', 'consultEffort', 'reviewEffort']) {
    if (args[key] !== undefined && !AGY_EFFORTS.includes(args[key])) {
      throw new Error(`unknown reasoning effort ${JSON.stringify(args[key])}; use one of ${AGY_EFFORTS.join(', ')}`)
    }
  }
  for (const key of ['planEnabled', 'consultEnabled', 'reviewEnabled']) {
    if (args[key] !== undefined && typeof args[key] !== 'boolean') {
      throw new Error(`${key} must be a boolean`)
    }
  }
  const rootId = rootIdOf(exec.agent)
  const prev = (sharedRuntimeState?.getRoutes?.(rootId) ?? routes.get(rootId)) ?? {}
  const next = {
    plan: {
      model: args.planModel ?? prev.plan?.model,
      effort: args.planEffort ?? prev.plan?.effort,
      enabled: args.planEnabled ?? prev.plan?.enabled,
    },
    consult: {
      model: args.consultModel ?? prev.consult?.model,
      effort: args.consultEffort ?? prev.consult?.effort,
      enabled: args.consultEnabled ?? prev.consult?.enabled,
    },
    review: {
      model: args.reviewModel ?? prev.review?.model,
      effort: args.reviewEffort ?? prev.review?.effort,
      enabled: args.reviewEnabled ?? prev.review?.enabled,
    },
  }
  // Write through the shared setter so the choice is also persisted: a
  // direct map write was lost on restart.
  if (typeof sharedRuntimeState?.setRoutes === 'function') sharedRuntimeState.setRoutes(rootId, next)
  else boundedSet(routes, rootId, next)
  // Republish immediately so the panel's seat rows show the new routes
  // now, not at the next gate transition.
  syncOrchestration(rootId)
  const fmt = (tier) => {
    if (tier.enabled === false) return 'DISABLED'
    const resolved = reconcileEffort(tier.model, tier.effort)
    return `${resolved.model ?? '(cli default)'} / ${resolved.effort ?? resolved.implied ?? '(model default)'}`
  }
  return {
    plan: fmt(resolveTierRoute(rootId, 'plan')),
    consult: fmt(resolveTierRoute(rootId, 'consult')),
    review: fmt(resolveTierRoute(rootId, 'review')),
  }
  }

  return {
    runCommand,
    runAgy,
    interruptActiveCalls,
    rememberConversation,
    forgetConversation,
    getConversation: rootId => rootId === undefined ? undefined : conversations.get(rootId),
    getSpend: rootId => rootId === undefined ? undefined : spends.get(rootId),
    hasActiveCalls: rootId => activeControllers.has(rootId),
    isStdinPromptSupported: () => stdinPromptSupported,
    withRootLock,
    costLine,
    guardLine,
    executeConsult,
    executeModels,
    executeRoutes,
  }
}
