/*
 * Antigravity collaboration — Host-level planner runtime (cross-mode, v1.1.0).
 *
 * Judgement belongs to the local Antigravity CLI (`agy`); execution belongs to
 * DSH. This plugin owns the transport, the review gate, the route overrides,
 * and the delegation budget:
 *
 *   agy_consult            one read-only planning or review turn, answer returned
 *   agy_review             structured quality verdict on finished work
 *   agy_models             the model ids and reasoning efforts this `agy` accepts
 *   agy_routes             the user's per-task agy model and effort overrides
 *   agy_delegation_budget  the user's answer on subagents, concurrency and depth
 *
 * Cost matters as much as quality here, so three things are deliberate:
 *
 *   - Three effort tiers. Planning is one expensive shot; a mid-task question
 *     is not. A small question runs on a cheap model at low effort.
 *   - Conversation reuse. agy can resume a conversation (`--conversation`), so
 *     a follow-up does not re-explore the repository from cold.
 *   - Diff first. Sending the working-tree diff costs about the same as letting
 *     agy rediscover it, but the diff is ground truth instead of a guess.
 *
 * Tools are registered as plain definitions with raw JSON Schemas, so this
 * module imports nothing from DSH packages and needs no dependency of its own.
 * The one DSH package this bundle touches is `@deepseek-ai/schemastery`, and
 * only from `config.js` (the Host-level settings row), never from here.
 *
 * @module dsh-agy-mode/planner
 */

import { homedir, tmpdir } from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile, realpath, stat, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createStreamParser, netUsage, normaliseResult } from './stream-parser.js'
import { aggregateGateDirs, reviveGate, serializeGate, snapshotGate } from './orchestration-store.js'
import {
  CLI_SAFETY,
  evaluateCostGuard,
  readActivationDefaults,
  readCliOptions,
  readGuardrails,
  readReviewPolicy,
  resolveSessionActivation,
} from './config-model.js'
import {
  FILE_MUTATING_TOOLS,
  MUTATING_TOOLS,
  SHELL_TOOLS,
  boundedSet,
  findRepoRootSync,
  liveDescendants,
} from './shared.js'

import {
  LOW_PRIORITY_DIFF_RE,
  NON_GIT_MAX_FILES,
  PROMPT_LIMIT_BYTES,
  STDIN_PROMPT_LIMIT_BYTES,
  clipToUnits,
  collectUntrackedDiffs,
  isUntrackedNoise,
  parsePorcelainStatus,
  porcelainPath,
  classifyAdaptiveReview,
  compareDiffSince,
  diffFileDigests,
  prioritizeAndClipDiff,
  promptUnits,
  splitDiffChunks,
  workspaceSnapshot,
} from './agy-git.js'
import { compileGlobs, matchesAny, readRepoConfig } from './repo-config.js'

// Re-exported so the public helpers keep one import path for callers and tests.
export {
  NON_GIT_MAX_FILES,
  PROMPT_LIMIT_BYTES,
  STDIN_PROMPT_LIMIT_BYTES,
  clipToUnits,
  isUntrackedNoise,
  parsePorcelainStatus,
  classifyAdaptiveReview,
  compareDiffSince,
  diffFileDigests,
  prioritizeAndClipDiff,
  promptUnits,
  splitDiffChunks,
  workspaceSnapshot,
} from './agy-git.js'
export { compileGlobs, matchesAny, readRepoConfig } from './repo-config.js'
// CHORE-02: the helper lives in the shared leaf module, but the export path stays
// `index.js` so a caller that imported it here does not have to move.
export { boundedSet } from './shared.js'
export {
  normalizeDefaultPresets,
  readActivationDefaults,
  resolveSessionActivation,
  resolveSessionActive,
} from './config-model.js'

export const name = 'agy-planner'
// Required services only; everything else is read through ctx.get() so the
// plugin still loads on a Host that lacks the optional ones.
// `agyRuntimeState` is provided by the Host configuration row in the same
// bundle. Declaring it makes Cordis hold this row until the shared state is
// available and restart it if that row reloads, instead of caching a stale
// (or missing) object at apply time.
export const inject = ['tools', 'subprocess', 'agyRuntimeState']

/** Reasoning efforts the CLI accepts, in ascending order. `none` turns thinking off. */
export const AGY_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max']

/** Tool names that start delegated work, and so consume the budget. */
const DELEGATION_TOOLS = new Set(['subagent', 'subagent_fork', 'workflow'])

/** The five tools this plugin contributes at the Host layer (ARCH-01/05). */
export const AGY_TOOLS = ['agy_consult', 'agy_review', 'agy_models', 'agy_routes', 'agy_delegation_budget']
const AGY_TOOL_NAMES = new Set(AGY_TOOLS)

const COLLABORATION_OPENING = "An external Antigravity planning and quality-gate layer (`agy`) is active for this session, layered on top of the current Agent mode. The host mode's own persona, tool set, and workflow remain in charge; use the tools your current mode provides, and treat this layer as an addition rather than a replacement."
const COLLABORATION_SPLIT = 'Work is split in two. The local Antigravity CLI (`agy`) owns judgement — inspecting the repository, writing the implementation plan, deciding between approaches, and signing off on quality. You own execution — every edit, command, test run, and commit is your work, done with your own tools. Do not plan by yourself and do not ask agy to change files; it runs read-only.'
const COLLABORATION_ROUTES_WITH_DELEGATION = 'Routes (`plan`, `consult`, `review`) and the subagent delegation budget are configured and persisted by the layer, and the user can change them before or during a conversation through the quick config control, `/agy`, or the Plugins page. Do NOT block the start of a task by asking the user about agy models, your own model, or delegation limits unless startup confirmation is explicitly enabled or the user asks to change them. Use `ask_user_question` only for genuine task ambiguities or user-owned decisions that inspecting the workspace cannot answer. If the user does ask to change routes or delegation limits in chat, call `agy_routes` or `agy_delegation_budget` so they are enforced across turns and subagents.'
const COLLABORATION_ROUTES_SOLO = 'Routes (`plan`, `consult`, `review`) are configured and persisted by the layer, and the user can change them before or during a conversation through the quick config control, `/agy`, or the Plugins page. This host mode exposes no subagent tools, so carry the work out directly rather than delegating it, and do not wait on a delegation budget. Do NOT block the start of a task by asking the user about agy models or your own model unless startup confirmation is explicitly enabled or the user asks to change them. Use `ask_user_question` only for genuine task ambiguities or user-owned decisions that inspecting the workspace cannot answer. If the user does ask to change routes in chat, call `agy_routes` so they are enforced across turns.'
const COLLABORATION_TASK = 'For every task: gather the facts you need by inspection, hand agy a self-contained brief through `agy_consult` (goal, relevant paths, constraints, success criteria), and make its plan the basis of your work. Where the plan is ambiguous, ask agy a follow-up rather than guessing. Implement it with your own tools and verify it the way the project expects.'
const COLLABORATION_COST = 'Spend agy thoughtfully, because the user is paying for it. `agy_consult` has three modes: the default `plan` runs at the planning tier, `quick` runs at the cheap consult tier for a lookup or small decision, and `review` runs at the review tier for prose critique. Use `quick` for anything that is one question with a short answer — do not spend a planning-tier call asking which file defines a function. Follow-ups in one task resume the same agy conversation, so a short question stays short; do not restate context it already has.'
const COLLABORATION_QUALITY = "Quality is agy's call, not yours. Before you report completion, call `agy_review`. By default it collects the working-tree diff (or a non-Git workspace snapshot) itself and sends it, so pass `evidence` with the real test or check output — do not paraphrase it, and never claim a check you did not run. For visual or frontend deliverables, capture rendered screenshots and pass their paths via `screenshots` (and generated files via `artifacts`) so agy inspects the real rendering. Use `scope: \"repo\"` only when agy must follow callers across files, since that costs a cold start."
const COLLABORATION_GATE = 'Treat a blocker or major finding as unfinished work: fix it and review again. The gate stays shut on a failing review, so a turn will not close while agy still fails the work — that is deliberate. A minor finding or nit you may leave, but say so and why. If the review keeps failing after the round cap, stop looping and tell the user what agy objects to, what you changed each round, and what you would do with their guidance. Never report a task as done on your own authority when agy fails it.'
const COLLABORATION_LOOP = "Keep the user in the loop whenever task requirements are ambiguous or when agy's review rejects your work in a way that changes the plan."
const COLLABORATION_PLAN_MODE = "When the current mode is in plan mode, use `agy_consult` to produce the implementation plan: gather facts with the mode's non-mutating reads and searches, give agy a self-contained brief of the goal, constraints and success criteria, and turn its plan into the plan you submit. Do not ask agy to edit files, and follow the host mode's plan-mode rules for presenting the plan."

/**
 * The cross-mode collaboration guidance injected as a dynamic system-prompt
 * context only while the session has agy active (ARCH-04).
 *
 * It deliberately does not claim a persona or a preset: the host preset's own
 * persona, tool set and workflow stay in charge, and this layer only adds the
 * planning/review split, the three cost tiers and the quality gate.
 *
 * The historical full text is kept as an exported constant for callers that
 * reference it directly. The runtime context uses {@link buildCollaborationGuidance}
 * so it can adapt to the current host mode without changing this contract.
 */
export const COLLABORATION_GUIDANCE = [
  COLLABORATION_OPENING,
  '',
  COLLABORATION_SPLIT,
  '',
  COLLABORATION_ROUTES_WITH_DELEGATION,
  '',
  COLLABORATION_TASK,
  '',
  COLLABORATION_COST,
  '',
  COLLABORATION_QUALITY,
  '',
  COLLABORATION_GATE,
  '',
  COLLABORATION_LOOP,
  '',
  COLLABORATION_PLAN_MODE,
].join('\n')

/**
 * Build the collaboration guidance for one assembly.
 *
 * The host mode owns the persona and tools; this layer only adds what applies
 * to that mode. Plan-mode instructions are included only while the host's
 * plan mode is active, and a mode without subagent tools gets direct-execution
 * wording instead of delegation-budget instructions.
 *
 * @param input - host capabilities relevant to this assembly.
 * @param input.planModeActive - whether the host's plan mode is active for this session.
 * @param input.delegationAvailable - whether the host exposes subagent tools (or PTC programs).
 * @returns the guidance text for the dynamic system-prompt context.
 */
export function buildCollaborationGuidance(input = {}) {
  const planModeActive = input?.planModeActive === true
  const delegationAvailable = input?.delegationAvailable !== false
  const parts = [
    COLLABORATION_OPENING,
    '',
    COLLABORATION_SPLIT,
    '',
    delegationAvailable ? COLLABORATION_ROUTES_WITH_DELEGATION : COLLABORATION_ROUTES_SOLO,
    '',
    COLLABORATION_TASK,
    '',
    COLLABORATION_COST,
    '',
    COLLABORATION_QUALITY,
    '',
    COLLABORATION_GATE,
    '',
    COLLABORATION_LOOP,
  ]
  if (planModeActive) parts.push('', COLLABORATION_PLAN_MODE)
  return parts.join('\n')
}

/**
 * Bridge a v1.0.x session that records the retired `agy` preset on the
 * runtime path.
 *
 * Those sessions still carry `agentPreset: 'agy'` in their header/events. The
 * preset roster intentionally no longer contains an `agy` entry, so DSH's
 * `resolve('agy')` / `retain('agy')` would reject before the session could be
 * resumed. This wrapper maps only the exact legacy id to the host's current
 * default preset; every other id passes through untouched. It never registers
 * a preset, so the host mode picker stays free of `agy`, and it never edits
 * session files: the recorded preset remains `'agy'` for the activation model.
 *
 * @param ctx - Host context, used to look up `agentPresets` when not supplied.
 * @param options - optional `{ presets }` service override for tests.
 * @returns a disposer restoring the exact own/prototype method shape.
 */
export function installLegacyPresetBridge(ctx, options = {}) {
  const presets = options?.presets
    ?? (typeof ctx?.get === 'function' ? ctx.get('agentPresets') : undefined)
    ?? ctx?.agentPresets
  if (presets === undefined || presets === null) return () => {}

  const originalResolve = presets.resolve
  const originalRetain = presets.retain
  const canResolve = typeof originalResolve === 'function'
  const canRetain = typeof originalRetain === 'function'
  if (!canResolve && !canRetain) return () => {}

  const keys = ['resolve', 'retain']
  const hadOwn = {}
  const ownDescriptors = {}
  for (const key of keys) {
    hadOwn[key] = Object.prototype.hasOwnProperty.call(presets, key)
    ownDescriptors[key] = hadOwn[key] ? Object.getOwnPropertyDescriptor(presets, key) : undefined
  }

  const fallbackPreset = () => {
    let raw
    try { raw = presets.defaultId } catch { raw = undefined }
    const id = typeof raw === 'string' ? raw.trim() : ''
    // A stale `agy` default (or no default at all) cannot resolve either:
    // fall back to the built-in standard preset.
    return id.length === 0 || id === 'agy' ? 'standard' : id
  }

  const wrap = (original) => function bridgedLegacyPreset(id, ...rest) {
    return original.call(this, id === 'agy' ? fallbackPreset() : id, ...rest)
  }
  const wrappedResolve = canResolve ? wrap(originalResolve) : undefined
  const wrappedRetain = canRetain ? wrap(originalRetain) : undefined
  const restore = (key, wrapper) => {
    if (wrapper === undefined || presets[key] !== wrapper) return
    if (hadOwn[key] && ownDescriptors[key] !== undefined) {
      Object.defineProperty(presets, key, ownDescriptors[key])
    } else {
      delete presets[key]
    }
  }
  try {
    if (wrappedResolve !== undefined) presets.resolve = wrappedResolve
    if (wrappedRetain !== undefined) presets.retain = wrappedRetain
  } catch {
    // A frozen or read-only service is not something this bridge can patch;
    // leave it untouched and let the caller keep its original methods.
    try { restore('resolve', wrappedResolve) } catch {}
    try { restore('retain', wrappedRetain) } catch {}
    return () => {}
  }

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    restore('resolve', wrappedResolve)
    restore('retain', wrappedRetain)
  }
}

/** Refusal text for an agy tool or hook reached while the session is inactive. */
export const INACTIVE_SESSION_MESSAGE = 'Antigravity collaboration is off for this session. Enable it from the `agy` capsule in the header or home screen, or with `/agy`, and try again. The host mode itself is unchanged.'

/** Findings at these severities hold a task back; the rest are notes. */
const BLOCKING = new Set(['blocker', 'major'])

/**
 * Git options that stop path quoting at the source.
 *
 * `core.quotepath` defaults to true, so every non-ASCII byte arrives as a
 * C-quoted octal escape (`"\344\270\255..."`). Those strings then failed the
 * `lstat` in the fingerprint walk and were dropped from whether a task looked
 * changed at all.
 */
const GIT_QUOTEPATH = ['-c', 'core.quotepath=false']


/**
 * How often the streaming reader is drained while `agy` works.
 *
 * A poll, not a listener: `readFrom(offset)` is the seam's incremental API and
 * every drain is a cheap substring read. Half a second is fast enough to feel
 * live in a sidebar polled every two seconds, and slow enough to cost nothing.
 */
const LIVE_ACTIVITY_INTERVAL_MS = 500

/** How much preflight output is echoed back when the command fails. */
const PREFLIGHT_TAIL_CHARS = 1600


/** Schema agy fills for one review, so the verdict is machine-readable. */
const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    verdict: {
      type: 'string',
      enum: ['pass', 'fail'],
      description: 'pass when the work is acceptable as delivered; fail when it must be corrected first.',
    },
    summary: { type: 'string', description: 'One or two sentences on the overall quality.' },
    findings: {
      type: 'array',
      description: 'Concrete defects, risks or missing checks. Empty when the work passes.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor', 'nit'] },
          file: { type: 'string', description: 'Repository-relative path, when the finding is about a file.' },
          line: { type: 'integer' },
          problem: { type: 'string', description: 'What is wrong.' },
          fix: { type: 'string', description: 'What to change.' },
        },
        required: ['severity', 'problem'],
      },
    },
  },
  required: ['verdict', 'summary', 'findings'],
}

// `boundedSet` moved to `shared.js` (CHORE-02) and is re-exported above, so every
// existing import path keeps working.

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

/** The severities a review may name. Anything else is a malformed answer. */
const REVIEW_SEVERITIES = new Set(['blocker', 'major', 'minor', 'nit'])

/** One readable line for an error message, bounded so a runaway answer cannot flood it. */
function previewShape(value) {
  try {
    const text = JSON.stringify(value)
    if (typeof text !== 'string') return String(value)
    return text.length > 240 ? `${text.slice(0, 240)}…` : text
  } catch {
    return String(value)
  }
}

/**
 * Validate agy's structured review output before any verdict is derived.
 *
 * The CLI's `--json-schema` is advisory: a model that answers with `{}`, an
 * unknown `verdict`, a missing `findings` array or findings without a
 * `severity`/`problem` still exits successfully. Deriving a verdict from such an
 * answer used to default to `pass` — the gate opened on a review that never
 * said anything. So this is the runtime gate: anything not *positively* a
 * well-formed review throws, the tool call fails, and the gate stays shut.
 *
 * `fail` with only minor/nit findings remains legal input; `resolveVerdict`
 * turns that into `pass with notes`.
 *
 * @param structured - the `structured_output` agy returned.
 * @returns `{ verdict, summary, findings }` with normalized findings.
 * @throws when the shape cannot be trusted.
 */
export function validateStructuredReview(structured) {
  if (structured === null || typeof structured !== 'object' || Array.isArray(structured)) {
    throw new Error(`agy returned a review that is not an object (got ${previewShape(structured)}). The quality gate stays closed.`)
  }
  if (structured.verdict !== 'pass' && structured.verdict !== 'fail') {
    throw new Error(`agy returned a review without a usable verdict (got ${previewShape(structured.verdict)}); only "pass" or "fail" is accepted. The quality gate stays closed.`)
  }
  if (!Array.isArray(structured.findings)) {
    throw new Error(`agy returned a review without a findings array (got ${previewShape(structured.findings)}). The quality gate stays closed.`)
  }
  const findings = structured.findings.map((finding, index) => {
    const at = `findings[${index}]`
    if (finding === null || typeof finding !== 'object' || Array.isArray(finding)) {
      throw new Error(`agy returned a review whose ${at} is not an object (got ${previewShape(finding)}). The quality gate stays closed.`)
    }
    if (!REVIEW_SEVERITIES.has(finding.severity)) {
      throw new Error(`agy returned a review whose ${at}.severity is not one of blocker/major/minor/nit (got ${previewShape(finding.severity)}). The quality gate stays closed.`)
    }
    // A finding nobody can read is not a finding: an empty `problem` used to be
    // filled with `''` and rendered as a blank blocker.
    if (typeof finding.problem !== 'string' || finding.problem.trim().length === 0) {
      throw new Error(`agy returned a review whose ${at}.problem is empty or not a string (got ${previewShape(finding.problem)}). The quality gate stays closed.`)
    }
    return {
      severity: finding.severity,
      ...typeof finding.file === 'string' && finding.file.length > 0 ? { file: finding.file } : {},
      ...Number.isInteger(finding.line) ? { line: finding.line } : {},
      problem: finding.problem,
      ...typeof finding.fix === 'string' && finding.fix.length > 0 ? { fix: finding.fix } : {},
    }
  })
  return {
    verdict: structured.verdict,
    summary: typeof structured.summary === 'string' ? structured.summary : '',
    findings,
  }
}

/**
 * Decide the gate verdict from agy's structured review output.
 *
 * Fail-closed by construction (V1.1.1-FIX-01): only an explicit `pass` — or a
 * `fail` that raises nothing above a note — opens the gate. An unrecognized
 * verdict is a failure rather than a silent pass.
 *
 * A `fail` carrying only minor/nit notes passes with notes; a `fail` with zero
 * findings still locks the gate so an unexplained failure cannot slip through.
 *
 * @param structured - validated review output (see `validateStructuredReview`).
 */
export function resolveVerdict(structured) {
  if (structured === null || typeof structured !== 'object' || !Array.isArray(structured.findings)) return 'fail'
  const findings = structured.findings
  // Unknown severities are not notes: refuse to rank them, so defense in depth
  // never turns a malformed finding like `critical` into a pass.
  if (findings.some((finding) => finding === null || typeof finding !== 'object' || !REVIEW_SEVERITIES.has(finding.severity))) return 'fail'
  const blocking = findings.some((finding) => BLOCKING.has(finding.severity))
  if (structured?.verdict === 'fail') {
    // An empty `fail` is an unexplained failure: keep the gate shut.
    return findings.length === 0 || blocking ? 'fail' : 'pass'
  }
  if (structured?.verdict !== 'pass') return 'fail'
  return blocking ? 'fail' : 'pass'
}

/**
 * Extract the file paths a patch touches.
 *
 * Used only to attribute a `write`/`edit`/`apply_patch` call to the directory
 * it actually targets (V1.1.1-FIX-04). Both patch dialects are understood:
 * `*** Update File:` / `*** Add File:` / `*** Delete File:` / `*** Move to:`
 * and unified `diff --git a/… b/…` / `+++ b/…` headers. Anything else yields no
 * paths, and the caller falls back to the workspace directory.
 */
export function patchFilePaths(text) {
  const out = []
  for (const line of String(text ?? '').split(/\r?\n/)) {
    let match = /^\*\*\* (?:Update|Add|Delete) File:\s*(.+?)\s*$/.exec(line)
    if (match !== null) { out.push(match[1]); continue }
    match = /^\*\*\* Move to:\s*(.+?)\s*$/.exec(line)
    if (match !== null) { out.push(match[1]); continue }
    match = /^diff --git a\/.+? b\/(.+)$/.exec(line)
    if (match !== null) { out.push(match[1]); continue }
    match = /^\+\+\+ b\/(.+?)\s*$/.exec(line)
    if (match !== null) out.push(match[1])
  }
  return out
}

/** Bound one CLI answer so a runaway plan cannot flood the conversation. */
export function summarise(text, limit = 24000) {
  const value = text.trim()
  return value.length > limit ? `${value.slice(0, limit)}\n…[truncated ${value.length - limit} chars]` : value
}

/**
 * Bound one CLI answer from its head, the way `summarise` does; this keeps the
 * **tail** instead. Preflight failures put the failing assertion at the end of a
 * test log, so clipping the head (as `summarise` correctly does for answers)
 * would hand the caller the setup noise and lose the line it needs.
 * @param text - raw output.
 * @param limit - characters to keep.
 */
export function tailClipped(text, limit = PREFLIGHT_TAIL_CHARS) {
  const value = String(text ?? '').trim()
  if (value.length <= limit) return value
  return `…[truncated ${value.length - limit} chars]\n${value.slice(-limit)}`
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
  return workspaceHint(output)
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

/** One collected subprocess stream as text, tolerating a truncated tail. */
const textOf = reader => reader?.readFrom(0).text ?? ''

const text = (value) => [{ type: 'text', text: value }]

/** A JSON-Schema object node with the given properties (all optional unless listed). */
const objectSchema = (properties, required = []) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  ...required.length === 0 ? {} : { required },
})


/** Render one review as model-facing text, strongest findings first. */
export function renderReview(review, { round, cost, scope, adaptive }) {
  const order = { blocker: 0, major: 1, minor: 2, nit: 3 }
  const findings = [...review.findings].sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9))
  const blocking = findings.filter((finding) => BLOCKING.has(finding.severity))
  const notes = findings.length === 0
    ? 'agy review: PASS'
    : 'agy review: PASS with notes'
  const head = review.verdict === 'pass'
    ? notes
    : review.verdict === 'stale'
      // A pass that no longer covers what is on disk (V1.1.1-FIX-06): the gate
      // is shut and the history says exactly that.
      ? `agy review: STALE — the workspace changed while the review was running, so this pass does not cover the current state (round ${round})`
      : `agy review: FAIL — ${blocking.length} blocking finding(s) remain (round ${round})`
  const body = findings.map((finding) => {
    const where = finding.file === undefined
      ? ''
      : ` (${finding.file}${finding.line === undefined ? '' : `:${finding.line}`})`
    const fix = finding.fix === undefined ? '' : `\n   fix: ${finding.fix}`
    return `- [${finding.severity}] ${finding.problem}${where}${fix}`
  })
  const foot = [
    review.verdict === 'fail' ? 'Fix every blocker and major, then call agy_review again.' : undefined,
    review.verdict === 'stale' ? 'Call agy_review again on the current state.' : undefined,
    `scope: ${scope}${adaptive === undefined ? '' : ` · adaptive: ${adaptive}`}${cost === undefined ? '' : ` · ${cost}`}`,
  ].filter(line => line !== undefined)
  return [head, review.summary, ...body, '', ...foot].join('\n')
}

/**
 * One line describing a passing preflight, for the tool card and the panel.
 *
 * Kept pure and exported so the wording is pinned by a test instead of drifting
 * between the result, the record and the rendered text.
 * @param preflight - `{ command, ms }` from `runPreflight`.
 */
export function preflightSummary(preflight) {
  if (preflight === null || typeof preflight !== 'object' || typeof preflight.command !== 'string') return undefined
  const ms = typeof preflight.ms === 'number' && Number.isFinite(preflight.ms) ? preflight.ms : undefined
  const took = ms === undefined ? '' : ` in ${ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`}`
  return `✓ ${preflight.command}${took}`
}

export function apply(ctx, config = {}) {
  const command = config.command ?? 'agy'
  const timeoutSeconds = config.timeoutSeconds ?? 900
  const defaultModel = config.defaultModel
  const defaultEffort = config.defaultEffort
  const requireReview = config.requireReview ?? true
  const extraArgs = Array.isArray(config.extraArgs) ? config.extraArgs.map(String) : []

  /**
   * The executable to run.
   *
   * The Host row is where the plugin page stores an override (and where the
   * model probe reads it), so it wins; this row's own `command` is the
   * configured fallback. Resolved per call because it is a volatile field.
   */
  function resolveCommand() {
    const hosted = ctx.get('agyModeDefaults')
    const fromPage = typeof hosted?.command === 'function' ? hosted.command() : undefined
    return fromPage ?? command
  }

  /**
   * Three tiers, because one effort for everything is either too expensive or
   * too shallow. A plan is the one place a strong model pays for itself; a
   * mid-task lookup does not; the final review is worth the strong route again.
   */
  const tiers = {
    plan: {
      model: config.planModel ?? defaultModel,
      effort: config.planEffort ?? defaultEffort,
    },
    consult: {
      model: config.consultModel ?? defaultModel,
      effort: config.consultEffort ?? 'low',
    },
    review: {
      model: config.reviewModel ?? defaultModel,
      effort: config.reviewEffort ?? config.planEffort ?? defaultEffort,
    },
  }

  /** Whether a follow-up resumes the earlier agy conversation. */
  const reuseConversations = config.reuseConversations ?? true
  /** Turns one conversation may accumulate before a fresh one is started. */
  const maxConversationTurns = config.maxConversationTurns ?? 12
  /** Consecutive failing reviews before the mode stops looping. */
  const maxReviewRounds = config.maxReviewRounds ?? 3
  /**
   * Total prompt budget in `promptUnits` (bytes on POSIX, UTF-16 units on
   * win32). `argvPromptLimit` bounds the legacy `--print` argv path; when
   * delivering prompts over stdin, `stdinPromptLimit` removes the OS argv cap.
   */
  const configuredPromptCap = config.maxPromptBytes ?? config.maxPromptChars
  const argvPromptLimit = Math.min(
    configuredPromptCap ?? PROMPT_LIMIT_BYTES,
    PROMPT_LIMIT_BYTES,
  )
  const stdinPromptLimit = Math.min(
    configuredPromptCap ?? STDIN_PROMPT_LIMIT_BYTES,
    STDIN_PROMPT_LIMIT_BYTES,
  )
  /**
   * Ceiling for the diff on its own. The review prompt is budgeted from the
   * other end (see `agy_review`), so this only bounds `collectDiff` when it is
   * called without an explicit budget.
   */
  const diffBudgetUnits = Math.min(
    config.diffMaxBytes ?? config.diffMaxChars ?? 48_000,
    stdinPromptLimit,
  )
  /** Extra attempts for a transient gateway or throttle failure. */
  const retries = config.retries ?? 1

  /**
   * Shared per-task state hosted on `agy-planner-config` when mounted, so
   * quick UI / `/agy` edits and `agy_routes` / `agy_delegation_budget` tools
   * observe the exact same overrides. Falls back to local maps in standalone
   * tests.
   */
  const sharedRuntimeState = ctx.get('agyRuntimeState')

  /**
   * Restore v1.0.x `agentPreset: 'agy'` sessions without re-registering a
   * preset. `agentPresets` is optional here: the planner still loads on Hosts
   * that do not compose a preset roster.
   */
  const mountLegacyPresetBridge = (scopeCtx) => {
    const presets = scopeCtx?.get?.('agentPresets') ?? scopeCtx?.agentPresets
    if (presets === undefined || presets === null) return
    const dispose = installLegacyPresetBridge(scopeCtx, { presets })
    if (typeof dispose !== 'function') return
    const effectHost = typeof scopeCtx?.effect === 'function' ? scopeCtx : ctx
    if (typeof effectHost?.effect === 'function') {
      effectHost.effect(() => dispose, 'agy-mode.legacy-preset-bridge')
    }
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['agentPresets'], (presetCtx) => {
      mountLegacyPresetBridge(presetCtx)
    })
  } else {
    mountLegacyPresetBridge(ctx)
  }

  /**
   * Whether the shared record can carry orchestration facts.
   *
   * Checked once rather than at every call site: a bare test double and an older
   * Host row both lack the methods, and a call must still reach agy without them.
   */
  const orchestrationReady = typeof sharedRuntimeState?.beginCall === 'function'
    && typeof sharedRuntimeState?.syncRoot === 'function'

  /**
   * Per-task delegation override, keyed by root Session id so every descendant
   * inherits one budget. Falls back to the persisted defaults on
   * `agy-planner-config` when no per-task override has been set.
   */
  const budgets = sharedRuntimeState?.budgets ?? new Map()

  /**
   * Whether agy may be pointed outside the session workspace.
   *
   * agy runs with `--dangerously-skip-permissions` in read-only plan mode, so it
   * can read any file it is pointed at and that content then travels to the
   * model. The session's own filesystem policy does not travel with it, which
   * makes an unvalidated `cwd` a way around the sandbox the user chose.
   */
  const allowExternalCwd = config.allowExternalCwd ?? false
  /** Extra roots agy may be pointed at, besides the session workspace. */
  const allowedRoots = Array.isArray(config.allowedRoots) ? config.allowedRoots.map(String) : []

  /**
   * User-chosen model/effort overrides per task root (`plan`, `consult`, `review`),
   * recorded via `agy_routes` or the quick UI so subagents and compacted turns
   * do not drift back to static defaults.
   */
  const routes = sharedRuntimeState?.routes ?? new Map()

  /**
   * agy conversations, keyed by the task root, so a follow-up resumes instead of
   * restarting. One conversation per task on purpose: a plan, a lookup and a
   * review all concern the same checkout, and splitting them would make agy
   * re-explore a repository it has already read. A conversation is dropped when
   * its directory changes, when it grows past `maxConversationTurns`, or when the
   * CLI cannot resume it.
   */
  const conversations = new Map()

  /**
   * Whether this `agy` build accepts `--output-format stream-json`.
   *
   * Discovered once: a build that rejects it will reject it every time, and
   * retrying on each call would cost an extra process launch per tool call.
   */
  let streamJsonSupported = true

  /**
   * Whether this `agy` build accepts the prompt on stdin (`--input-format text`
   * without `--print`). Discovered once: an older CLI that requires `--print`
   * falls back to argv automatically and stays there.
   */
  let stdinPromptSupported = config.useStdin !== false

  /** Whether this CLI accepts `--disable-slash-commands` / `--add-dir` (FEAT-05). */
  let slashDisableSupported = true
  let addDirSupported = true

  /** Active per-root abort controllers so a new user message can interrupt in-flight agy calls. */
  const activeControllers = new Map()

  /** Per-task-root mutex so parallel calls do not race on the same agy conversation. */
  const conversationLocks = new Map()

  /** Accumulated agy spend per task root, so the cost is visible, not guessed. */
  const spends = new Map()

  /** Base commit SHA captured before first mutation for `(rootId, cwd)`, so mid-task commits stay reviewable. */
  const baseHeads = new Map()

  /**
   * Canonical directory → Git work-tree root, or `null` for a non-Git directory.
   *
   * `baseHeads` is keyed by the repository root rather than by the directory a
   * call happened to use (V1-FIX-01): a task that commits at `/repo` and is then
   * reviewed with `cwd: '/repo/packages/a'` must find that commit. Resolving the
   * root once per canonical directory is enough to know the key.
   */
  const repoRoots = new Map()

  /**
   * The diff each task last sent for review, per `rootId\0cwd` (FEAT-07).
   * In memory on purpose: after a restart the first review of a task is a full
   * one, while the durable conversation makes later rounds incremental again.
   */
  const lastReviewedDiffs = new Map()

  /** Baseline file snapshot captured before first mutation for non-Git `(rootId, cwd)` directories. */
  const baseSnapshots = new Map()

  // FEAT-06: the Host row persists the task state, and the preset rehydrates its
  // own maps from it on mount. The maps stay the fiber's working copy so call
  // sites keep their synchronous reads; every write is mirrored below.
  const persistedState = sharedRuntimeState?.persistedState?.()
  for (const [key, value] of Array.isArray(persistedState?.conversations) ? persistedState.conversations : []) {
    boundedSet(conversations, key, value)
  }
  for (const [key, value] of Array.isArray(persistedState?.baseHeads) ? persistedState.baseHeads : []) {
    boundedSet(baseHeads, key, value)
  }
  for (const [key, value] of Array.isArray(persistedState?.spends) ? persistedState.spends : []) {
    boundedSet(spends, key, value)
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

  /** Remember the pre-task HEAD for one checkout, locally and on disk. */
  function rememberBaseHead(key, sha) {
    boundedSet(baseHeads, key, sha)
    sharedRuntimeState?.setBaseHead?.(key, sha)
  }

  /**
   * Per-task-root review gate state:
   *   dirtyCwds   Map<cwd, epoch> of directories holding unreviewed changes
   *   epoch       monotonically increasing counter, bumped by every real change
   *   unresolved  blocking findings the last review raised and nobody has cleared
   *   rounds      consecutive failing reviews, so a stuck loop stays bounded
   *   nudgedTurn  the turn already steered, so one turn is nudged once
   *   stalled     the round cap was hit; stop steering until new edits happen
   *   findings    findings from the last failing review for incremental re-check
   *
   * `dirtyCwds` replaced a single `dirty` flag because one gate serves a whole
   * task root, and a task whose subagents work in two checkouts was clearing
   * both at once when only one had been reviewed. The `epoch` is what makes a
   * review's "pass" honest: a change that lands while the review is in flight
   * bumps it, so the review's verdict no longer covers what is on disk.
   */
  const gates = new Map()

  /**
   * Review metadata (model, effort, ms, tokens, adaptive, preflight …) keyed by
   * the tool-result value object the review tool returns. The middleware reads
   * it in `settleReview`, where the final verdict is decided and recorded
   * (V1.1.1-FIX-06), without widening the tool's output schema.
   */
  const reviewMetaByValue = new WeakMap()

  /**
   * What this task's `.dsh-agy.json` actually did, per task root (V1-UX-03).
   *
   * The policy is only knowable where the review runs: it depends on the task's
   * base commit (a file the change touched cannot define its own review), on
   * which rules the Host allows, and on how many paths the ignore globs skipped.
   * The panel cannot recompute that without spawning git every two seconds, so
   * the runtime publishes a bounded summary here and `syncOrchestration` carries
   * it to the record.
   */
  const repoPolicies = new Map()

  /** Write one gate's durable half. Debounced by the store; called on transitions only. */
  function persistGate(rootId, gate) {
    if (rootId === undefined || gate === undefined) return
    sharedRuntimeState?.setGate?.(rootId, serializeGate(gate))
  }

  // FEAT-06 / V1-REL-01: rehydrate every gate the Host row persisted. Done
  // eagerly rather than lazily because the panel's "accept as-is" and "reset
  // rounds" controls call `acceptStalledGate` / `resetStalledRounds`, which read
  // `gates` directly — and a user may restart on a stalled task and click before
  // any turn runs.
  for (const entry of Array.isArray(persistedState?.gates) ? persistedState.gates : []) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    const gate = reviveGate(entry[1])
    if (gate !== undefined) boundedSet(gates, entry[0], gate)
  }
  const depthOf = agent => agent.session.header.delegationDepth ?? 0

  /**
   * Walk up `parentSession` links to the task root. The subagent service knows
   * the managed root, but a resumed or unmanaged child may not be registered
   * there, so the header chain keeps the budget shared when it is not.
   */
  function rootIdByHeaders(session) {
    let header = session.header
    const seen = new Set([header.id])
    while (header.parentSession !== undefined && !seen.has(header.parentSession)) {
      const parent = ctx.get('sessions')?.get(header.parentSession)
      if (parent === undefined) return header.parentSession
      seen.add(parent.header.id)
      header = parent.header
    }
    return header.id
  }

  /** Root Session id of the caller's task. */
  function rootIdOf(agent) {
    const subagents = ctx.get('subagents')
    if (subagents !== undefined) {
      try {
        return subagents.rootOf(agent).session.header.id
      } catch {
        // Fall through to the durable header chain.
      }
    }
    return rootIdByHeaders(agent.session)
  }

  /**
   * The host preset recorded for one Session (ARCH-03).
   *
   * Prefers the registry's projection-aware answer and falls back to the
   * header plus any recorded `agent-preset/selected` events, so the planner
   * also works on older hosts without the projection API and in unit tests.
   */
  function presetOfSession(session) {
    if (session === undefined || session === null) return undefined
    try {
      const recorded = ctx.get('agentPresets')?.presetForSession?.(session)
      if (typeof recorded === 'string' && recorded.length > 0) return recorded
    } catch {}
    let preset = session.header?.agentPreset
    try {
      const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
      for (const event of events) {
        if (event?.type !== 'agent-preset/selected') continue
        const value = event.data?.agentPreset
        if (typeof value === 'string' && value.length > 0) preset = value
      }
    } catch {}
    return typeof preset === 'string' && preset.length > 0 ? preset : undefined
  }

  /**
   * The preset a live Agent is composed under, with the Session log as fallback.
   *
   * A v1.0.x session records `agy` while the legacy-preset bridge composes it
   * under the host default (for example `standard`). The recorded identity is
   * what keeps that session on the `legacy-preset` activation branch, so it
   * wins over the fallback composition id.
   */
  function presetOfAgent(agent) {
    if (agent === undefined || agent === null) return undefined
    let composed
    try {
      composed = ctx.get('agentPresets')?.composedPreset?.(agent.ctx)
    } catch {}
    const recorded = presetOfSession(agent.session)
    if (recorded === 'agy') return recorded
    if (typeof composed === 'string' && composed.length > 0) return composed
    return recorded
  }

  /**
   * Resolve one task's activation state (ARCH-03/05).
   *
   * The Host configuration row owns the single source of truth
   * (`resolveSessionActivation`); the planner only reads it. The service is a
   * declared dependency (see `inject`), so a real Host always has the shared
   * state; standalone test fibers can still provide their own.
   */
  function activationFor(rootId, agent) {
    let preset = agent === undefined ? undefined : presetOfAgent(agent)
    if (rootId !== undefined) {
      const rootAgent = ctx.get('agents')?.get?.(rootId)
      if (rootAgent !== undefined && rootAgent !== agent) {
        preset = presetOfAgent(rootAgent) ?? preset
      } else if (rootAgent === undefined) {
        const rootSession = ctx.get('sessions')?.get?.(rootId)
        if (rootSession !== undefined) preset = presetOfSession(rootSession) ?? preset
      }
    }
    const defaults = ctx.get('agyModeDefaults')?.activation?.() ?? readActivationDefaults(config)
    const override = typeof sharedRuntimeState?.getActivation === 'function'
      ? sharedRuntimeState.getActivation(rootId)
      : undefined
    return resolveSessionActivation({
      override,
      preset,
      defaults,
    })
  }

  /** Boolean shorthand for the hook gates. Unknown failures fail closed. */
  function sessionIsActive(rootId, agent) {
    try {
      return activationFor(rootId, agent).active === true
    } catch {
      return false
    }
  }

  /** Agents the planner is watching, so an activation toggle can re-sync them. */
  const trackedAgents = new Map()
  /** Disposer of each inactive agent's tool-mask restriction. */
  const agentToolRestrictions = new Map()

  /**
   * Hide the five `agy_*` tools from one inactive Agent (ARCH-05).
   *
   * DSH's scoped tool registry lets a context restrict inherited tools. The
   * agent scope's own context is such a scope, so an inactive session's tool
   * catalog is exactly the host preset's catalog — no `agy_*` schemas and no
   * tool-guidance tokens. The guard and tool-entry refusal stay in place as
   * the defence for hosts without this API (and for a stale step that declared
   * the tool before the session was switched off).
   */
  function syncAgentTools(agent) {
    if (agent === undefined || agent === null) return
    let rootId
    try { rootId = rootIdOf(agent) } catch { rootId = undefined }
    if (rootId === undefined) rootId = agent.session?.header?.id ?? agent.session?.id
    // Unknown identity fails closed: without a root we cannot prove the session
    // is active, so hiding the tools is the safe (zero-intrusion) default.
    const active = rootId === undefined ? false : sessionIsActive(rootId, agent)
    const existing = agentToolRestrictions.get(agent)
    if (active) {
      if (existing !== undefined) {
        agentToolRestrictions.delete(agent)
        try { existing.dispose?.() } catch {}
      }
      return
    }
    if (existing !== undefined) return
    let dispose
    try {
      // Property access binds the service to the agent's scoped context
      // (Cordis tracks the `ctx` property), which is what makes restrict()
      // apply to this Agent alone.
      const scopedTools = agent.ctx?.tools
        ?? (typeof agent.ctx?.get === 'function' ? agent.ctx.get('tools') : undefined)
      if (scopedTools !== undefined && typeof scopedTools.restrict === 'function') {
        dispose = scopedTools.restrict({ deny: [...AGY_TOOLS] })
      }
    } catch {
      // The guard and tool entry still refuse; only the catalog hiding failed.
    }
    // A transient failure must not lock this agent out of future sync attempts
    // (activation changes, preset switches, or a later lifecycle event retry).
    if (typeof dispose === 'function') agentToolRestrictions.set(agent, { dispose })
  }

  /** Watch one live Agent (and its task root) for catalog hiding. */
  function trackAgent(agent) {
    if (agent === undefined || agent === null || typeof agent !== 'object') return
    let rootId
    try { rootId = rootIdOf(agent) } catch { rootId = agent.session?.header?.id }
    trackedAgents.set(agent, rootId)
    syncAgentTools(agent)
  }

  /** Stop watching one disposed Agent and lift its restriction. */
  function untrackAgent(agent) {
    trackedAgents.delete(agent)
    const existing = agentToolRestrictions.get(agent)
    if (existing === undefined) return
    agentToolRestrictions.delete(agent)
    try { existing.dispose?.() } catch {}
  }

  // Follow agent lifecycle and activation changes. `agent/created` runs before
  // the loop releases queued input, so an inactive session's very first step
  // already sees the host preset's catalog without the five agy tools.
  ctx.effect(() => {
    const disposers = []
    if (typeof ctx.on === 'function') {
      disposers.push(ctx.on('agent/created', ({ agent }) => { trackAgent(agent) }))
      disposers.push(ctx.on('agent/disposed', ({ agent }) => { untrackAgent(agent) }))
      disposers.push(ctx.on('session/event', (session, event) => {
        if (event?.type !== 'agent-preset/selected') return
        const id = session?.id ?? session?.header?.id
        let rootId = id
        try { if (session?.header !== undefined) rootId = rootIdByHeaders(session) } catch {}
        for (const agent of [...trackedAgents.keys()]) {
          if (trackedAgents.get(agent) === rootId || (id !== undefined && agent.session?.id === id)) syncAgentTools(agent)
        }
      }))
    }
    let list = []
    try { list = ctx.get('agents')?.list?.() ?? [] } catch { list = [] }
    for (const agent of Array.isArray(list) ? list : []) trackAgent(agent)
    let unsubscribe = () => {}
    if (typeof sharedRuntimeState?.onActivationChange === 'function') {
      unsubscribe = sharedRuntimeState.onActivationChange((rootId) => {
        for (const agent of [...trackedAgents.keys()]) {
          if (rootId === undefined || trackedAgents.get(agent) === rootId) syncAgentTools(agent)
        }
      })
    }
    return () => {
      try { unsubscribe() } catch {}
      for (const dispose of disposers) {
        try { if (typeof dispose === 'function') dispose() } catch {}
      }
      for (const { dispose } of agentToolRestrictions.values()) {
        try { dispose?.() } catch {}
      }
      agentToolRestrictions.clear()
      trackedAgents.clear()
    }
  }, 'agy-mode.activation-state')

  /** Refuse an agy tool reached without the guard (direct call or stale step). */
  function assertSessionActive(exec) {
    const agent = exec?.agent
    if (agent === undefined) return
    const rootId = rootIdOf(agent)
    if (!sessionIsActive(rootId, agent)) throw new Error(INACTIVE_SESSION_MESSAGE)
  }

  const gateOf = (rootId) => {
    let gate = gates.get(rootId)
    if (gate === undefined) {
      gate = {
        dirtyCwds: new Map(),
        // V1.1.1-FIX-06: per-directory review state, keyed like `baseHeads`.
        // `unresolved`, `findings`, `rounds` and `epoch` below are the aggregate
        // view folded from these; the directory state is the source of truth.
        dirs: new Map(),
        stale: false,
        epoch: 0,
        unresolved: undefined,
        rounds: 0,
        // Acceptance cycle: 1-based count of review rounds since the last
        // pass (or re-arm). `rounds` resets on every pass, so without this
        // the panel's history repeats #1/#2 across cycles and collides.
        cycle: 1,
        nudgedTurn: undefined,
        stalled: false,
        // Set by the panel's "accept as-is" ruling; cleared by the next real
        // change, so an acceptance can never launder later work.
        accepted: undefined,
        findings: undefined,
        // Reviews currently in flight for this root. A shell call arriving
        // during one must be judged by its effect even on an already-dirty
        // directory: otherwise its edit is silently credited to that review.
        reviews: 0,
      }
      boundedSet(gates, rootId, gate)
    }
    return gate
  }

  // Publishing at mount means the panel shows the still-blocking gate (and the
  // restart-surviving spend and budget) before the next tool call, not after it.
  // It runs here, after `gateOf`, because `syncOrchestration` reads it.
  for (const [rootId, gate] of gates) {
    if (gate.dirtyCwds.size === 0 && gate.unresolved === undefined && gate.stalled !== true && gate.accepted === undefined) continue
    syncOrchestration(rootId)
  }

  /**
   * One directory's review state (V1.1.1-FIX-06).
   *
   * A task can span several checkouts and subdirectories. Its blockers, round
   * count, cycle and epoch belong to the directory they were found in: a pass
   * in A must not clear B's blockers, reset B's round cap, or make a concurrent
   * edit of B invalidate A's pass.
   * @param gate - the task gate.
   * @param key - the normalized directory key.
   */
  function dirStateOf(gate, key) {
    let state = gate.dirs.get(key)
    if (state === undefined) {
      state = { epoch: 0, unresolved: undefined, findings: undefined, rounds: 0, cycle: 1, stale: false }
      gate.dirs.set(key, state)
    }
    return state
  }

  /** Recompute the task-level gate view from the per-directory states. */
  function refreshGateView(gate) {
    const aggregate = aggregateGateDirs(gate.dirs)
    gate.unresolved = aggregate.unresolved
    gate.findings = aggregate.findings
    gate.rounds = aggregate.rounds
    gate.cycle = aggregate.cycle
    gate.stale = aggregate.stale
  }

  /**
   * Record that `cwd` now holds an unreviewed change.
   *
   * Bumping the epoch unconditionally is deliberate: a shell call that was not
   * worth fingerprinting (because the gate already knew it was dirty) is still
   * a call that could have touched a file, and a review running concurrently
   * must not be credited with having seen it.
   *
   * The epoch moved here is this directory's alone (V1.1.1-FIX-06): a review of
   * another directory that is in flight stays valid. A real change also re-arms
   * THIS directory after a stall, starting a new acceptance cycle.
   */
  function markDirty(gate, cwd, reason) {
    gate.epoch += 1
    boundedSet(gate.dirtyCwds, cwd, { epoch: gate.epoch, reason })
    const state = dirStateOf(gate, cwd)
    state.epoch = gate.epoch
    // Once real work happens after hitting the round cap, re-arm the task and
    // start a new acceptance cycle (the stall is task-level: the whole loop
    // stopped, so the whole task re-arms).
    if (gate.stalled) {
      gate.stalled = false
      for (const each of gate.dirs.values()) {
        each.rounds = 0
        each.cycle = (typeof each.cycle === 'number' && each.cycle >= 1 ? each.cycle : 1) + 1
      }
    }
    gate.nudgedTurn = undefined
    gate.accepted = undefined
    refreshGateView(gate)
  }

  /**
   * Add one successful call's accounting to the task total (V1.1.1-FIX-07).
   *
   * The call counter and the token counters are separate facts. A pure-text
   * answer carries no `usage`, and a resumed conversation may report a zero
   * increment; both are still calls that were made, spent budget and belong in
   * the day buckets. So `calls` always moves by one and the token fields are
   * added only when the CLI reported them (absent counters add zero, they do
   * not skip the call). Failed and aborted calls never reach this function.
   *
   * @param rootId - the task root.
   * @param usage - `agy`'s usage payload for this call, or undefined.
   */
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

  /** One line of spend, compact enough to ride along with every answer. */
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

  /** Serialize async operations for the same task root to avoid conversation races. */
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

  /** Run one short-lived command in `cwd` and collect its text. */
  async function runCommand(argv, cwd, signal, maxBytes = 1024 * 1024) {
    const executable = await ctx.subprocess.resolveExecutable(argv[0], undefined, signal)
    const handle = ctx.subprocess.spawn({
      argv: [executable, ...argv.slice(1)],
      cwd,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes },
        stderr: { maxBytes: 64 * 1024 },
      },
      graceMs: 3000,
      signal,
    })
    const { exitCode } = await handle.done
    return { exitCode, stdout: textOf(handle.collected.stdout), stderr: textOf(handle.collected.stderr) }
  }

  /**
   * The directory a task's review baseline is keyed by.
   *
   * A Git checkout normalizes to its work-tree root so a task that mutates at
   * `/repo` and reviews from `/repo/packages/a` shares one baseline
   * (V1-FIX-01). A non-Git workspace keeps its own directory, because there the
   * snapshot *is* per directory. The answer is cached per canonical directory,
   * so the extra `git` call happens once per checkout, not once per tool call.
   *
   * The root is found by walking up for a `.git` marker rather than by spawning
   * `git rev-parse --show-toplevel`: this runs on every mutating call and before
   * the review's preflight, where a subprocess that only answers a layout
   * question is pure overhead (and the same walk `loadReviewRepoPolicy` does).
   * @param cwd - canonical directory of the call.
   */
  async function baselineDir(cwd) {
    if (cwd === undefined) return undefined
    if (repoRoots.has(cwd)) return repoRoots.get(cwd) ?? cwd
    const root = findRepoRootSync(cwd)
    const canonicalRoot = root === undefined ? undefined : await canonicalCwd(root)
    boundedSet(repoRoots, cwd, canonicalRoot ?? null)
    return canonicalRoot ?? cwd
  }

  /** The map key one task's baseline is stored under. */
  function baselineKey(rootId, dir) {
    return `${rootId}\0${dir}`
  }

  /**
   * The key a directory's dirtiness and baseline are recorded under.
   *
   * `baseHeads` has always been keyed by the repository root (`baselineDir`)
   * while `dirtyCwds` used the directory the tool call ran in. Inside a Git
   * repository those differed for every subdirectory edit: a review at the root
   * could not find — let alone clear — the dirty entry a shell `workdir` or a
   * file target had written. Both sides now go through this one function
   * (V1.1.1-FIX-04): repository root inside Git, canonical directory otherwise.
   */
  async function dirtyKeyFor(dir, workspace) {
    if (dir === undefined) return undefined
    const root = (await baselineDir(dir)) ?? dir
    // A nested repository is its own checkout: `baselineDir` returns the
    // directory itself when that directory *is* the Git root, so compare with
    // the marker rather than only with `root !== dir`.
    if (root !== dir || findRepoRootSync(dir) !== undefined) return root
    // Not a Git checkout: a target inside the session workspace is attributed
    // to the canonical workspace root, so a review of the workspace clears an
    // edit made in a subdirectory instead of stranding a dirty key that no
    // review at the root would ever delete (V1.1.1-FIX-04 / FIX-06).
    if (workspace !== undefined && workspace !== null) {
      const canonicalWorkspace = await canonicalCwd(workspace)
      const rel = relative(canonicalWorkspace, dir)
      if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) return canonicalWorkspace
    }
    return dir
  }

  /**
   * Read a task's baseline for one directory.
   *
   * The raw-directory key is still consulted as a fallback so a state file
   * written before this key was normalized keeps working instead of forcing one
   * spurious full review.
   * @param rootId - the task root.
   * @param dir - canonical directory, already normalized when it is a checkout.
   * @param rawCwd - the directory the caller used, for the legacy fallback.
   */
  function readBaseHead(rootId, dir, rawCwd) {
    if (rootId === undefined || dir === undefined) return undefined
    const normal = baseHeads.get(baselineKey(rootId, dir))
    if (normal !== undefined) return normal
    return rawCwd === undefined || rawCwd === dir ? undefined : baseHeads.get(baselineKey(rootId, rawCwd))
  }

  /** Capture the initial HEAD commit (or non-Git file snapshot) before first mutation. */
  async function ensureBaseHead(rootId, cwd, signal) {
    if (rootId === undefined || cwd === undefined) return undefined
    const dir = (await baselineDir(cwd)) ?? cwd
    const key = baselineKey(rootId, dir)
    if (baseHeads.has(key)) return baseHeads.get(key)
    // A baseline recorded under the pre-normalization key still counts, and is
    // migrated so the durable state converges on the normalized key.
    if (dir !== cwd && baseHeads.has(baselineKey(rootId, cwd))) {
      const legacy = baseHeads.get(baselineKey(rootId, cwd))
      rememberBaseHead(key, legacy)
      return legacy
    }
    try {
      const head = await runCommand(['git', 'rev-parse', '--verify', 'HEAD'], dir, signal, 4096)
      if (head.exitCode === 0) {
        const sha = head.stdout.trim()
        if (sha.length > 0) {
          rememberBaseHead(key, sha)
          return sha
        }
      }
      const inGit = await runCommand(['git', 'rev-parse', '--is-inside-work-tree'], dir, signal, 1024)
      if (inGit.exitCode === 0) return undefined
    } catch {
      // Not a git repo or git unavailable; fall through to non-Git snapshot.
    }
    if (!baseSnapshots.has(key)) {
      const snap = await workspaceSnapshot(cwd)
      const map = new Map(snap.entries.map(item => [item.relPath, { size: item.size, mtimeMs: item.mtimeMs }]))
      boundedSet(baseSnapshots, key, map)
    }
    return undefined
  }

  /**
   * Move the task's review baseline forward to the state agy just accepted.
   *
   * The baseline means "what was already reviewed". Without this, a long task
   * that commits each stage keeps sending every earlier stage's diff to agy:
   * later reviews pay for it twice and can re-raise findings that were fixed
   * before the previous pass.
   */
  async function advanceBase(rootId, cwd, signal) {
    if (rootId === undefined || cwd === undefined) return
    // Same normalization as `ensureBaseHead`: the baseline belongs to the
    // checkout, not to the directory this review was pointed at.
    const dir = (await baselineDir(cwd)) ?? cwd
    const key = baselineKey(rootId, dir)
    try {
      const head = await runCommand(['git', 'rev-parse', '--verify', 'HEAD'], dir, signal, 4096)
      if (head.exitCode === 0 && head.stdout.trim().length > 0) {
        rememberBaseHead(key, head.stdout.trim())
        baseSnapshots.delete(key)
        return
      }
      const inGit = await runCommand(['git', 'rev-parse', '--is-inside-work-tree'], dir, signal, 1024)
      if (inGit.exitCode === 0) return
    } catch {
      // Not a git checkout (or git is missing); fall through to the snapshot.
    }
    try {
      const snap = await workspaceSnapshot(cwd)
      const map = new Map(snap.entries.map(item => [item.relPath, { size: item.size, mtimeMs: item.mtimeMs }]))
      boundedSet(baseSnapshots, key, map)
    } catch {
      // An unreadable workspace keeps whatever baseline it had.
    }
  }

  /** Compute a lightweight working-tree + HEAD fingerprint (with non-Git snapshot fallback). */
  async function repoFingerprint(cwd, signal) {
    try {
      const status = await runCommand(['git', ...GIT_QUOTEPATH, 'status', '--porcelain', '-uall'], cwd, signal, 512 * 1024)
      if (status.exitCode !== 0) {
        const snap = await workspaceSnapshot(cwd)
        const hash = createHash('sha256')
        hash.update('NON_GIT')
        for (const item of snap.entries) {
          hash.update(`\0${item.relPath}:${item.size}:${item.mtimeMs}`)
        }
        return hash.digest('hex')
      }
      const head = await runCommand(['git', 'rev-parse', '--verify', 'HEAD'], cwd, signal, 4096)

      const hash = createHash('sha256')
      hash.update(head.exitCode === 0 ? head.stdout.trim() : 'UNBORN')
      hash.update('\0')
      hash.update(status.stdout)

      // A clean tree has no tracked change, and `git diff` on it is the most
      // expensive part of the sample. `git status --porcelain` already reported
      // every modified, staged and untracked path, so an empty answer means
      // there is nothing left to hash.
      if (status.stdout.trim().length > 0) {
        const diff = head.exitCode === 0
          ? await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', 'HEAD'], cwd, signal, 4 * 1024 * 1024)
          : await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff'], cwd, signal, 4 * 1024 * 1024)
        if (diff.exitCode !== 0) return undefined
        hash.update('\0')
        hash.update(diff.stdout)

        // Without a HEAD commit `git diff` reports unstaged changes only, so a
        // file staged in a fresh repository hashes identically before and after
        // another edit-plus-stage. Fold the index in for that case.
        if (head.exitCode !== 0) {
          const staged = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--cached'], cwd, signal, 4 * 1024 * 1024)
          if (staged.exitCode === 0) {
            hash.update('\0')
            hash.update(staged.stdout)
          }
        }
      }

      const { untracked } = parsePorcelainStatus(status.stdout)
      const root = resolve(cwd)
      for (const relPath of untracked.slice(0, 200)) {
        // Editor state is excluded from the review diff, so it must not make
        // the repository look changed either.
        if (isUntrackedNoise(relPath)) continue
        const absPath = resolve(root, relPath)
        if (absPath !== root && !absPath.startsWith(`${root}${sep}`)) continue
        try {
          // `lstat`, not `stat`: a symlink's own metadata is what belongs in the
          // fingerprint, and following it would hash a file outside the tree.
          const info = await lstat(absPath)
          hash.update(`\0${relPath}:${info.size}:${info.mtimeMs}`)
        } catch {
          hash.update(`\0${relPath}:missing`)
        }
      }
      return hash.digest('hex')
    } catch {
      try {
        const snap = await workspaceSnapshot(cwd)
        const hash = createHash('sha256')
        hash.update('NON_GIT')
        for (const item of snap.entries) {
          hash.update(`\0${item.relPath}:${item.size}:${item.mtimeMs}`)
        }
        return hash.digest('hex')
      } catch {
        return undefined
      }
    }
  }

  /** The session workspace used to resolve relative tool directories. */
  function workspaceFor(exec) {
    const session = exec?.agent?.session
    const workingDirectory = ctx.get('workingDirectory')
    if (workingDirectory !== undefined && session !== undefined) {
      try {
        const current = workingDirectory.get(session)
        if (typeof current === 'string' && current.length > 0) return current
      } catch {
        // Fall through to the session header.
      }
    }
    return session?.header?.cwd ?? process.cwd()
  }

  /**
   * The directory a tool call actually runs in: explicit `cwd`, else a shell
   * tool's `workdir`, else the session's directory. Both relative forms resolve
   * against the session workspace.
   */
  function resolveCwd(args, exec) {
    const workspace = workspaceFor(exec)
    const explicitCwd = typeof args?.cwd === 'string' ? args.cwd.trim() : ''
    if (explicitCwd.length > 0) {
      return isAbsolute(explicitCwd) ? explicitCwd : resolve(workspace, explicitCwd)
    }
    const workdir = typeof args?.workdir === 'string' ? args.workdir.trim() : ''
    if (workdir.length > 0) {
      return isAbsolute(workdir) ? workdir : resolve(workspace, workdir)
    }
    return workspace
  }

  /**
   * The directories a file-mutating tool call can write into (V1.1.1-FIX-04).
   *
   * A file tool is not run in the session workspace: `write` / `edit` may name
   * any path, including one in another checkout. Attributing that call to the
   * workspace directory hides the edit from the gate until someone reviews the
   * wrong tree. So the target paths are resolved and each one contributes its
   * `dirname`. When no path can be extracted (an unrecognized argument shape)
   * the call is attributed to the workspace conservatively rather than lost.
   *
   * @param args - tool arguments (object, or a raw patch string for `apply_patch`).
   * @param fallbackDir - the directory to attribute when no path is resolvable.
   * @param workspace - the session workspace relative paths resolve against.
   * @returns absolute directories, possibly several for a multi-file patch.
   */
  function resolveFileTargetCwds(args, fallbackDir, workspace) {
    const raws = []
    const push = (value) => {
      if (typeof value !== 'string') return
      const text = value.trim()
      if (text.length > 0) raws.push(text)
    }
    if (typeof args === 'string') {
      for (const p of patchFilePaths(args)) push(p)
    } else if (args !== null && typeof args === 'object') {
      for (const key of ['path', 'file_path', 'filePath', 'filename', 'file', 'target_file', 'targetFile']) push(args[key])
      for (const key of ['patch', 'input', 'diff', 'patchText']) {
        if (typeof args[key] === 'string') {
          for (const p of patchFilePaths(args[key])) push(p)
        }
      }
    }
    const dirs = []
    for (const raw of raws.slice(0, 64)) {
      dirs.push(dirname(isAbsolute(raw) ? raw : resolve(workspace, raw)))
    }
    return dirs.length === 0 ? [fallbackDir] : dirs
  }

  /**
   * Reject a `cwd` agy was pointed at that the session does not own.
   *
   * The comparison uses `realpath` on both sides and `path.relative` for
   * containment: `realpath` collapses `/tmp` → `/private/tmp` on macOS (and
   * any workspace symlink), while `relative` refuses `/repo-2` for `/repo`
   * and catches a Windows drive change, which a `startsWith` test does not.
   *
   * @param requested - the directory agy was asked to explore.
   * @param exec - the tool run context, for the caller's own workspace.
   * @returns the canonical directory to pass to `agy`.
   */
  async function assertAllowedCwd(requested, exec) {
    let target
    try {
      target = await realpath(requested)
    } catch {
      throw new Error(`cwd ${requested} does not exist or is not readable.`)
    }
    if (allowExternalCwd) return target

    const session = exec?.agent?.session
    const workingDirectory = ctx.get('workingDirectory')
    let workspace
    if (workingDirectory !== undefined && session !== undefined) {
      try {
        workspace = workingDirectory.get(session)
      } catch {
        // Fall through to the session header.
      }
    }
    workspace ??= session?.header.cwd
    if (workspace === undefined) return target

    const roots = []
    try {
      roots.push(await realpath(workspace))
    } catch {
      roots.push(resolve(workspace))
    }
    for (const root of configuredAllowedRoots(workspace)) {
      try {
        roots.push(await realpath(root))
      } catch {
        // A configured root that does not exist must not disable the rest.
      }
    }

    const inside = roots.some((root) => {
      const rel = relative(root, target)
      return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
    })
    if (!inside) {
      throw new Error(
        `cwd ${requested} is outside the session workspace ${workspace}. `
        + 'Pass a directory inside it, or set `allowExternalCwd: true` / add it to `allowedRoots` on the agy-planner row.',
      )
    }
    return target
  }

  /**
   * The canonical form of a directory, for use as a map key.
   *
   * `dirtyCwds` and `baseHeads` are keyed by directory, and the same repository
   * reaches them from two sides: a shell tool's cwd and an agy tool's `cwd`.
   * Those strings differ for a symlinked checkout (`/tmp/x` versus
   * `/private/tmp/x` on macOS), which would leave one side's entry invisible to
   * the other. Resolving both collapses them into one entry.
   * @param dir - the directory to canonicalize.
   * @returns the resolved path, or the input when it cannot be resolved.
   */
  async function canonicalCwd(dir) {
    if (dir === undefined) return dir
    // A target directory may not exist yet (a write into a new subdirectory).
    // `realpath` fails there, so resolve the nearest existing ancestor and
    // re-append the rest: `/tmp/x/new` must still land under `/private/tmp/x`
    // (V1.1.1-FIX-04), or the edit would be recorded under a different key
    // than the review that clears it.
    let current = resolve(dir)
    const rest = []
    for (;;) {
      try {
        const real = await realpath(current)
        return rest.length === 0 ? real : join(real, ...rest.reverse())
      } catch {
        const parent = dirname(current)
        if (parent === current) return resolve(dir)
        rest.push(basename(current))
        current = parent
      }
    }
  }

  /**
   * Resolve and validate a file path (screenshot or deliverable artifact) for
   * `agy_review` so callers cannot point agy outside allowed workspace roots.
   */
  async function assertAllowedFile(rawPath, cwd, exec) {
    const resolved = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath)
    let target
    try {
      target = await realpath(resolved)
    } catch {
      return { requested: rawPath, missing: true }
    }
    try {
      const info = await stat(target)
      if (!info.isFile()) return { requested: rawPath, missing: true }
    } catch {
      return { requested: rawPath, missing: true }
    }
    if (!allowExternalCwd) {
      const session = exec?.agent?.session
      const workingDirectory = ctx.get('workingDirectory')
      let workspace
      if (workingDirectory !== undefined && session !== undefined) {
        try { workspace = workingDirectory.get(session) } catch {}
      }
      workspace ??= session?.header.cwd ?? cwd
      const roots = []
      const extraRoots = configuredAllowedRoots(workspace ?? cwd ?? process.cwd())
      for (const candidate of [workspace, cwd, ...extraRoots]) {
        if (candidate === undefined) continue
        try { roots.push(await realpath(candidate)) } catch {}
      }
      const inside = roots.some((root) => {
        const rel = relative(root, target)
        return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
      })
      if (!inside) {
        throw new Error(`review file ${rawPath} is outside the allowed workspace roots.`)
      }
    }
    return { requested: rawPath, path: target, missing: false }
  }

  /** Whether a new user message should abort in-flight agy calls for that task. */
  function shouldInterruptOnUserMessage() {
    const hosted = ctx.get('agyModeDefaults')?.behavior?.()
    if (typeof hosted?.interruptOnUserMessage === 'boolean') return hosted.interruptOnUserMessage
    return config.interruptOnUserMessage ?? true
  }

  /** Whether startup confirmation questions should be skipped in favour of persisted defaults. */
  function shouldSkipStartupQuestions() {
    const hosted = ctx.get('agyModeDefaults')?.behavior?.()
    if (typeof hosted?.skipStartupQuestions === 'boolean') return hosted.skipStartupQuestions
    return config.skipStartupQuestions ?? true
  }

  /**
   * The preflight command that gates `agy_review`, or undefined when unset.
   *
   * The Host row wins over this row's own static fallback for the same reason the
   * model routes do: it is the copy the plugin page edits live.
   */
  function resolvePreflight(repoPolicy) {
    const hosted = ctx.get('agyModeDefaults')?.preflight?.()
    const fromPage = typeof hosted?.command === 'string' && hosted.command.trim().length > 0
      ? hosted.command.trim()
      : undefined
    const own = typeof config.preflightCommand === 'string' && config.preflightCommand.trim().length > 0
      ? config.preflightCommand.trim()
      : undefined
    // A repo-declared preflight is the weakest source by design: the agent can
    // edit that file, so it only runs when the user opted in and the file was
    // not touched by the change under review.
    const repo = resolveRepoPolicy()
    const fromRepo = repoPolicy?.trusted === true && repo.allowRepoPreflight === true
      && typeof repoPolicy?.config?.preflightCommand === 'string' && repoPolicy.config.preflightCommand.length > 0
      ? repoPolicy.config.preflightCommand
      : undefined
    const command = fromPage ?? own ?? fromRepo
    if (command === undefined) return undefined
    const hostedTimeout = hosted?.timeoutSeconds
    const ownTimeout = config.preflightTimeoutSeconds
    const timeoutSeconds = typeof hostedTimeout === 'number' && Number.isFinite(hostedTimeout)
      ? hostedTimeout
      : typeof ownTimeout === 'number' && Number.isFinite(ownTimeout)
        ? ownTimeout
        : 180
    return { command, timeoutSeconds: Math.max(1, Math.min(3600, Math.trunc(timeoutSeconds))) }
  }

  /** Repo-config switches from the Host row. */
  function resolveRepoPolicy() {
    const hosted = ctx.get('agyModeDefaults')?.repo?.()
    if (hosted !== undefined) return hosted
    return {
      allowRepoConfig: config.allowRepoConfig !== false,
      allowRepoPreflight: config.allowRepoPreflight === true,
    }
  }

  /** Adaptive-review policy from the Host row. */
  function resolveReviewPolicy() {
    const hosted = ctx.get('agyModeDefaults')?.reviewPolicy?.()
    return hosted ?? readReviewPolicy(config)
  }

  /** CLI linkage options from the Host row. */
  function resolveCliOptions() {
    const hosted = ctx.get('agyModeDefaults')?.cli?.()
    return hosted ?? readCliOptions(config)
  }

  /**
   * Every extra root the user configured, from the Host row and the planner
   * row fallback, resolved for use.
   *
   * The Host row stores a newline string while a hand-written profile may pass
   * an array; either may be relative to the session workspace. Merging here
   * means `cwd` validation, artifact validation and `--add-dir` all agree on
   * one list.
   * @param base - directory relative entries resolve against.
   */
  function configuredAllowedRoots(base) {
    const cli = resolveCliOptions()
    const merged = []
    const candidates = [
      ...(Array.isArray(cli.allowedRoots) ? cli.allowedRoots : []),
      ...allowedRoots,
    ]
    for (const raw of candidates) {
      if (typeof raw !== 'string') continue
      const text = raw.trim()
      if (text.length === 0) continue
      const resolved = isAbsolute(text) ? text : resolve(base, text)
      if (!merged.includes(resolved)) merged.push(resolved)
      if (merged.length >= 16) break
    }
    return merged
  }

  /** Soft per-task spend limits from the Host row. */
  function resolveGuardrails() {
    const hosted = ctx.get('agyModeDefaults')?.guardrails?.()
    return hosted ?? readGuardrails(config)
  }

  /** The soft-budget warning for this task, or undefined when under the limits. */
  function guardLine(rootId) {
    const guard = evaluateCostGuard(spends.get(rootId), resolveGuardrails())
    if (guard === undefined) return undefined
    const parts = []
    if (guard.calls !== undefined) parts.push(`${guard.calls.used}/${guard.calls.limit} calls`)
    if (guard.tokens !== undefined) parts.push(`${guard.tokens.used}/${guard.tokens.limit} tokens`)
    return `⚠ agy budget warning: ${parts.join(', ')} — soft limit, the call was allowed`
  }

  /**
   * Reduce the loaded repository policy to what the panel can honestly show.
   *
   * Status answers "were the project's rules applied?":
   *   disabled  the Host row turned repository config off entirely
   *   absent    the checkout has no `.dsh-agy.json`
   *   invalid   a file exists but could not be parsed into policy
   *   degraded  a policy was parsed, but this change may have written it, so its
   *             executable and ignore rules were dropped
   *   trusted   the file provably predates the change and its rules applied
   *
   * Warnings are carried verbatim because they name the reason for a downgrade;
   * the store bounds them again before they reach the record.
   * @param repoPolicy - the result of `loadReviewRepoPolicy`, when it ran.
   * @param ignoredPaths - paths the policy's ignore globs kept out of the diff.
   */
  function describeRepoPolicy(repoPolicy, ignoredPaths) {
    const policy = resolveRepoPolicy()
    if (policy.allowRepoConfig === false) return { status: 'disabled' }
    if (repoPolicy === undefined) return { status: 'absent' }
    const config = repoPolicy.config
    const warnings = Array.isArray(repoPolicy.warnings) ? repoPolicy.warnings : []
    const known = ['rubric', 'focus', 'ignoreGlobs', 'downweightGlobs', 'preflightCommand']
    const fields = config === undefined ? [] : known.filter(field => config[field] !== undefined)
    // No file at all is the ordinary case, not a broken one: `readRepoConfig`
    // reports absence as `{ path }` with no warnings. Only a file that exists but
    // could not be parsed is `invalid` — misreporting absence as invalid painted
    // a false warning on every checkout without a `.dsh-agy.json`.
    const status = repoPolicy.trusted === true
      ? 'trusted'
      : config === undefined
        ? (warnings.length > 0 ? 'invalid' : 'absent')
        : 'degraded'
    return {
      status,
      present: config !== undefined,
      ...typeof repoPolicy.trusted === 'boolean' ? { trusted: repoPolicy.trusted } : {},
      ...typeof repoPolicy.provenance === 'string' ? { provenance: repoPolicy.provenance } : {},
      ...typeof repoPolicy.path === 'string' ? { path: repoPolicy.path } : {},
      ...fields.length === 0 ? {} : { fields },
      ...Array.isArray(config?.ignoreGlobs) && config.ignoreGlobs.length > 0
        ? { ignoreGlobsCount: config.ignoreGlobs.length }
        : {},
      ...typeof ignoredPaths === 'number' && ignoredPaths > 0 ? { ignoredPaths } : {},
      ...repoPolicy.trusted === true && policy.allowRepoPreflight === true
        && typeof config?.preflightCommand === 'string' && config.preflightCommand.length > 0
        ? { preflightActive: true }
        : {},
      ...warnings.length === 0 ? {} : { warnings },
    }
  }

  /**
   * Load `.dsh-agy.json` and decide whether this change may be trusted with it.
   *
   * The file is agent-writable, so a change that touches it must not be allowed
   * to define the terms of its own review: its preflight, ignore and downweight
   * rules are disabled then, while the advisory rubric and focus are dropped
   * with it. The caller surfaces the warning in the prompt.
   * @param cwd - the review directory.
   * @param baseHead - the task's pre-change HEAD, so a committed edit is caught.
   * @param exec - the tool run context.
   */
  async function loadReviewRepoPolicy(cwd, baseHead, exec) {
    const policy = resolveRepoPolicy()
    if (policy.allowRepoConfig === false) return undefined
    // Read the review directory first; walk up to the nearest `.git` marker only
    // when that misses, so a subdirectory review still finds the repo policy
    // without spending a subprocess on every review.
    let root = cwd
    let loaded = await readRepoConfig(cwd)
    // A directory's own answer is final when it found a policy *or* a reason to
    // reject one. Walking past a broken `.dsh-agy.json` to a valid one at the
    // root would apply rules the panel is simultaneously reporting as invalid —
    // the doctor checks the same condition, so the two surfaces agree.
    if (loaded.config === undefined && !(Array.isArray(loaded.warnings) && loaded.warnings.length > 0)) {
      const repoRoot = findRepoRootSync(cwd)
      if (repoRoot !== undefined && repoRoot !== cwd) {
        const fromRoot = await readRepoConfig(repoRoot)
        // Adopt the root's answer when it found a policy *or* a reason it was
        // rejected: an unparseable file at the checkout root must not read as
        // "no policy" just because the review ran from a subdirectory.
        if (fromRoot.config !== undefined || (Array.isArray(fromRoot.warnings) && fromRoot.warnings.length > 0)) {
          root = repoRoot
          loaded = fromRoot
        }
      }
    }
    if (loaded.config === undefined) return { ...loaded, root }
    // Fail closed: `trusted` requires positive Git provenance. A non-Git
    // directory, a missing git binary or a failing command cannot prove the
    // file was not written by this task, so its executable/ignore rules stay off.
    //
    // "No baseline" is not trust (V1-FIX-01). The previous revision answered
    // `trusted = true` whenever `baseHead` was unknown, so a task that committed
    // a `.dsh-agy.json` edit at the repository root and then reviewed from a
    // subdirectory — whose key never held a baseline — had that file accepted as
    // policy. Without a baseline there is no way to prove the file predates the
    // task, so the rules are dropped and the warning says so.
    let trusted = false
    // No baseline means no provenance either: the task may have committed the
    // edit, and the review directory alone cannot prove otherwise.
    let provenance = 'no-task-baseline'
    if (typeof baseHead === 'string') {
      provenance = 'git-failed'
      try {
        // The baseline commit's blob is the only authority (V1.1.1-FIX-02).
        // `git status` + `git diff <base> -- .dsh-agy.json` both stay empty for a
        // `.dsh-agy.json` hidden by `.gitignore`: untracked files are invisible
        // to diff, and a path-explicit status does not report ignored ones. The
        // agent could therefore write its own policy and have it trusted.
        //
        // Locate the policy inside the repository first. `git ls-tree` resolves
        // its pathspec relative to `root`, which is exactly the directory the
        // policy was read from, so the literal name below names this file at the
        // baseline commit whether it sits at the top level or in a subdirectory.
        // `ls-tree` answers both questions at once: is there an entry at the
        // baseline, and is it a blob (not a directory or a submodule)?
        const entry = await runCommand(
          ['git', 'ls-tree', baseHead, '--', ':(literal).dsh-agy.json'],
          root,
          exec.signal,
          8 * 1024,
        )
        const blob = entry.exitCode === 0 ? /^\d+ blob ([0-9a-f]+)\t/.exec(entry.stdout) : null
        if (entry.exitCode !== 0) {
          provenance = 'git-failed'
        } else if (blob === null) {
          // Not in the baseline (new or gitignored) — nothing proves it predates
          // the task, so the policy is not trusted.
          provenance = 'not-in-baseline'
        } else {
          // Byte-for-byte against the baseline blob, computed from the working
          // tree file rather than from the index: `assume-unchanged`,
          // `skip-worktree` or a staged copy cannot disguise different content.
          const format = await runCommand(['git', 'rev-parse', '--show-object-format'], root, exec.signal, 4096)
          const algorithm = format.exitCode === 0 && format.stdout.trim() === 'sha256' ? 'sha256' : 'sha1'
          const raw = await readFile(loaded.path)
          const digest = createHash(algorithm).update(`blob ${raw.length}\0`).update(raw).digest('hex')
          if (digest === blob[1]) {
            trusted = true
            provenance = 'clean'
          } else {
            provenance = 'changed-since-baseline'
          }
        }
      } catch {
        provenance = 'git-failed'
      }
    }
    if (trusted) return { ...loaded, root, trusted: true, provenance }
    return {
      ...loaded,
      root,
      trusted: false,
      provenance,
      warnings: [
        ...loaded.warnings,
        `.dsh-agy.json could not be proven unchanged by this task (${provenance}); its preflight, ignore and downweight rules are not applied`,
      ],
    }
  }

  /**
   * Run the project's own check before spending an `agy_review` call.
   *
   * A failing preflight is returned as an error rather than a review: the caller
   * gets the exit code and the tail of the output, which is what it needs to fix
   * the failure, and no agy process is launched. A passing one is returned as
   * evidence — the plugin ran it, so agy may trust it.
   *
   * @param cwd - the checkout the review would judge.
   * @param exec - the tool run context, for cancellation.
   * @returns `{ command, ms, tail, exitCode }` or undefined when unset.
   */
  async function runPreflight(cwd, exec, repoPolicy) {
    const preflight = resolvePreflight(repoPolicy)
    if (preflight === undefined) return undefined
    const startedAt = Date.now()
    const controller = new AbortController()
    const forwardAbort = () => {
      try { controller.abort(exec.signal?.reason) } catch {}
    }
    if (exec.signal?.aborted) forwardAbort()
    else exec.signal?.addEventListener('abort', forwardAbort, { once: true })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { controller.abort(new Error('preflight timed out')) } catch {}
    }, preflight.timeoutSeconds * 1000)
    try {
      // A configured command is a shell line (`pnpm test`, `npm run check && …`),
      // so it is handed to the platform shell rather than split on spaces: the
      // argv form would break every real project's script.
      const shell = process.platform === 'win32'
        ? [process.env.ComSpec ?? 'cmd.exe', '/d', '/s', '/c']
        : ['/bin/sh', '-c']
      const executable = await ctx.subprocess.resolveExecutable(shell[0], undefined, controller.signal)
      const handle = ctx.subprocess.spawn({
        argv: [executable, ...shell.slice(1), preflight.command],
        cwd,
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: 256 * 1024 },
          stderr: { maxBytes: 64 * 1024 },
        },
        graceMs: 5000,
        signal: controller.signal,
      })
      const { exitCode } = await handle.done
      const ms = Math.max(0, Date.now() - startedAt)
      const stdout = textOf(handle.collected?.stdout)
      const stderr = textOf(handle.collected?.stderr)
      const tail = tailClipped([stdout.trim(), stderr.trim()].filter(Boolean).join('\n\n'), PREFLIGHT_TAIL_CHARS)
      if (timedOut) {
        throw new Error(`Preflight command timed out after ${preflight.timeoutSeconds}s: ${preflight.command}\n${tail}`)
      }
      if (exec.signal?.aborted) throw new Error('Preflight command was interrupted with the task.')
      if (exitCode !== 0) {
        throw new Error(
          `Preflight command failed (exit ${exitCode === null ? 'signal' : exitCode}): ${preflight.command}\n${tail}\n\n`
          + 'No agy_review call was made, so no review quota was spent. Fix the failure, then call agy_review again.',
        )
      }
      return { command: preflight.command, ms, tail, exitCode }
    } finally {
      clearTimeout(timer)
      exec.signal?.removeEventListener('abort', forwardAbort)
    }
  }

  /**
   * Abort every in-flight agy call belonging to `rootId`.
   * @param rootId - the task root.
   * @param reason - the model-facing explanation, so a manual interrupt is not
   *   mistaken for the arrival of a new user message.
   */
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

  /** Read the effective delegation budget for a task root (per-task override, else persisted default). */
  function effectiveDelegationBudget(rootId) {
    const override = rootId === undefined ? undefined : budgets.get(rootId)
    if (override !== undefined) return override
    const hosted = ctx.get('agyModeDefaults')?.delegation?.()
    if (hosted !== undefined) return hosted
    return undefined
  }

  /**
   * Publish this task's gate, spend and budget to the shared record the sidebar
   * panel reads.
   *
   * Deliberately a whole-state write rather than a diff: the record is capped
   * and small, and two fibers merging partial diffs into one record is how a
   * panel ends up showing a gate from one turn beside budget from another.
   * Called on the transitions that matter (a change, a verdict, a nudge), not on
   * every tool call.
   */
  function syncOrchestration(rootId) {
    if (!orchestrationReady || rootId === undefined) return
    const spend = spends.get(rootId)
    const known = conversations.get(rootId)
    // Review switched off: the closing gate is inert for this task, and the
    // panel must say so rather than show a live "require review" fact.
    const effectiveRequireReview = requireReview && isTierEnabled(rootId, 'review')
    sharedRuntimeState.syncRoot(rootId, {
      gate: snapshotGate(gateOf(rootId), { maxRounds: maxReviewRounds, requireReview: effectiveRequireReview }),
      ...spend === undefined ? {} : { usage: { ...spend } },
      budget: effectiveDelegationBudget(rootId),
      maxRounds: maxReviewRounds,
      requireReview: effectiveRequireReview,
      // Shown as "续接 N/12 轮"; absent means the next call starts cold, which is
      // exactly what the panel's reset control produces. `null` is written
      // rather than omitted: the record merges patches, so an omitted key would
      // leave the dropped conversation on display.
      conversation: known === undefined ? null : { turns: known.turns, maxTurns: maxConversationTurns },
      // `null` rather than an omitted key, for the same merge reason: a stale
      // verdict about a file the user has since deleted must not linger.
      repoPolicy: repoPolicies.get(rootId) ?? null,
    })
  }

  /**
   * Manual ruling on a stalled gate: accept the work as it stands.
   *
   * This is the one path that lets a task close on findings it never fixed, so it
   * only exists behind a user click in the panel and it records the reason it was
   * taken. The next real change clears the acceptance in `markDirty`.
   * @param rootId - the task root.
   * @param reason - what the user said, already bounded by the route.
   */
  function acceptStalledGate(rootId, reason) {
    const gate = gates.get(rootId)
    if (gate === undefined) return false
    // Only a gate with something outstanding can be accepted; a clean gate has
    // nothing to rule on, and accepting one would only record noise.
    if (gate.dirtyCwds.size === 0 && gate.unresolved === undefined && gate.stalled !== true) return false
    const text = typeof reason === 'string' && reason.trim().length > 0
      ? reason.trim().slice(0, 300)
      : 'accepted by the user from the orchestration panel'
    gate.accepted = { at: Date.now(), reason: text }
    gate.stalled = false
    gate.rounds = 0
    // The next review belongs to a new acceptance cycle: without this the trail
    // reuses `(cycle, round 1)` from the cycle that was just accepted.
    gate.cycle = (typeof gate.cycle === 'number' && gate.cycle >= 1 ? gate.cycle : 1) + 1
    gate.unresolved = undefined
    gate.findings = undefined
    gate.nudgedTurn = undefined
    gate.stale = false
    // Every directory's open state is accepted as-is (V1.1.1-FIX-06).
    for (const state of gate.dirs.values()) {
      state.unresolved = undefined
      state.findings = undefined
      state.rounds = 0
      state.stale = false
      state.cycle = (typeof state.cycle === 'number' && state.cycle >= 1 ? state.cycle : 1) + 1
    }
    gate.dirtyCwds.clear()
    // The accepted state is the baseline now: a later review must not claim
    // "nothing changed since last time" against a round nobody will continue.
    for (const key of [...lastReviewedDiffs.keys()]) {
      if (key.startsWith(`${rootId}\0`)) lastReviewedDiffs.delete(key)
    }
    persistGate(rootId, gate)
    syncOrchestration(rootId)
    return true
  }

  /**
   * Give a stalled task another round of fixes.
   *
   * The gate stays shut (the unresolved findings are kept) but the round counter
   * and the nudge cursor reset, so the closing turn asks for another review
   * instead of silence. The cycle advances, so the panel's trail does not reuse
   * the numbers of the abandoned cycle.
   * @param rootId - the task root.
   */
  function resetStalledRounds(rootId) {
    const gate = gates.get(rootId)
    if (gate === undefined) return false
    gate.stalled = false
    for (const state of gate.dirs.values()) {
      state.rounds = 0
      state.cycle = (typeof state.cycle === 'number' && state.cycle >= 1 ? state.cycle : 1) + 1
    }
    gate.nudgedTurn = undefined
    gate.accepted = undefined
    refreshGateView(gate)
    persistGate(rootId, gate)
    syncOrchestration(rootId)
    return true
  }

  /**
   * The panel's manual controls, published for the Host route to call.
   *
   * The route cannot interrupt a subprocess or drop a conversation itself: both
   * live in this fiber. They are exposed as plain functions on the shared record,
   * never as tools, because the model must not be able to act here — the user
   * clicking in the panel is the only authority these actions answer to.
   */
  const orchestrationControls = {
    interrupt(rootId) {
      return {
        interrupted: interruptActiveCalls(
          rootId,
          'agy call was interrupted by the user from the orchestration panel. Wait for their next instruction before calling agy again.',
        ),
      }
    },
    resetConversation(rootId) {
      const known = rootId === undefined ? undefined : conversations.get(rootId)
      forgetConversation(rootId)
      syncOrchestration(rootId)
      return { hadConversation: known !== undefined, turns: known?.turns }
    },
    acceptStalled(rootId, reason) {
      const accepted = acceptStalledGate(rootId, reason)
      if (!accepted) throw new Error('this task has no review gate to accept')
      return { accepted: true }
    },
    resetRounds(rootId) {
      const reset = resetStalledRounds(rootId)
      if (!reset) throw new Error('this task has no review gate to reset')
      return { reset: true }
    },
  }
  // Published as an effect so unloading this row clears the handles: a stale
  // closure from a disposed fiber would otherwise keep answering the panel's
  // POSTs with an "interrupted: 0" that looks like a working control.
  ctx.effect(() => {
    if (sharedRuntimeState !== undefined && sharedRuntimeState !== null) {
      sharedRuntimeState.controls = orchestrationControls
    }
    return () => {
      if (sharedRuntimeState !== undefined && sharedRuntimeState !== null
        && sharedRuntimeState.controls === orchestrationControls) {
        sharedRuntimeState.controls = undefined
      }
    }
  }, 'agy-mode.orchestration-controls')

  // Enforce the delegation budget on every delegated start. A guard is monotonic:
  // once it denies a call, no later listener can turn that call back on.
  ctx.effect(() => ctx.tools.guard((execution) => {
    if (execution.agent === undefined) return undefined
    const rootId = rootIdOf(execution.agent)
    // ARCH-05: zero intrusion for inactive sessions, and the last line of
    // defence for an agy tool that slipped past the catalog restriction.
    const active = sessionIsActive(rootId, execution.agent)
    if (!active) {
      return AGY_TOOL_NAMES.has(execution.name) ? INACTIVE_SESSION_MESSAGE : undefined
    }
    if (!DELEGATION_TOOLS.has(execution.name)) return undefined
    const budget = effectiveDelegationBudget(rootId)
    if (budget === undefined) {
      return 'No delegation budget has been set for this task. Ask the user (subagents allowed? how many at once? how deep?), then call `agy_delegation_budget`.'
    }
    if (!budget.allow) {
      return 'The task allows no subagents. Carry the work out directly (or enable subagents via `/agy` or `agy_delegation_budget`).'
    }
    const depth = depthOf(execution.agent)
    if (depth + 1 > budget.maxDepth) {
      return `Only ${budget.maxDepth} delegation level(s) are allowed; this agent is already at depth ${depth}. Carry the work out directly.`
    }
    const live = liveDescendants(ctx, rootId) ?? 0
    if (live >= budget.maxChildren) {
      return `Only ${budget.maxChildren} running subagent(s) are allowed and ${live} are running. Wait for one to finish, or carry the work out directly.`
    }
    return undefined
  }), 'agy-mode.delegation-guard')

  // Dynamic startup policy injected into the system prompt so toggling
  // `skipStartupQuestions` on the Plugins page or quick UI takes effect at once.
  ctx.effect(() => {
    const systemPrompt = ctx.get('systemPrompt')
    if (systemPrompt === undefined || typeof systemPrompt.variable !== 'function' || typeof systemPrompt.context !== 'function') {
      return () => {}
    }
    // The provider receives the assembly context: `agent` is the task being
    // assembled for, so per-session `agy_routes` / `agy_delegation_budget`
    // overrides are honoured instead of silently showing the global defaults.
    // Older hosts call the provider with no argument; `rootIdOf` needs a
    // session-shaped agent, so anything unrecognised falls back to the
    // global defaults.
    const rootIdForAssembly = (assemblyContext) => {
      const agent = agentForAssembly(assemblyContext)
      if (agent !== undefined) {
        if (agent.session === undefined || typeof agent.session !== 'object') return undefined
        try {
          return rootIdOf(agent)
        } catch {
          return undefined
        }
      }
      const session = assemblyContext?.session
      if (session !== undefined && session !== null && typeof session === 'object') {
        try {
          return rootIdByHeaders(session)
        } catch {
          return undefined
        }
      }
      return undefined
    }
    const agentForAssembly = (assemblyContext) => {
      const agent = assemblyContext?.agent
      if (agent !== undefined && agent !== null && typeof agent === 'object') return agent
      const scoped = assemblyContext?.scope
      if (scoped !== undefined && scoped !== null && typeof scoped === 'object' && scoped.session !== undefined) return scoped
      return undefined
    }
    /**
     * Whether the host's plan mode is active for this Agent. Standard / PTC /
     * Creator expose `planMode` inside the preset's isolated realm, so the
     * Agent's own context and `agentPresets.serviceFor()` are checked before
     * the Host context. Minimal / Chat have no planMode service at all and
     * safely answer false.
     */
    const planModeActiveFor = (agent) => {
      if (agent === undefined || agent === null || typeof agent !== 'object') return false
      const candidates = []
      try {
        const scoped = agent.ctx?.get?.('planMode')
        if (scoped !== undefined && scoped !== null) candidates.push(scoped)
      } catch {}
      try {
        const serviceFor = ctx.get('agentPresets')?.serviceFor
        const mounted = typeof serviceFor === 'function' ? serviceFor.call(ctx.get('agentPresets'), agent, 'planMode') : undefined
        if (mounted !== undefined && mounted !== null) candidates.push(mounted)
      } catch {}
      try {
        const hosted = ctx.get('planMode')
        if (hosted !== undefined && hosted !== null) candidates.push(hosted)
      } catch {}
      for (const service of candidates) {
        if (service === undefined || service === null || typeof service.get !== 'function') continue
        try {
          const state = service.get(agent)
          if (state === undefined || state === null || typeof state !== 'object') continue
          // `pending` is the selection the next step will present; it wins
          // over the last committed state just as DSH's plan-mode section does.
          if (typeof state.pending === 'boolean') return state.pending === true
          if (typeof state.active === 'boolean') return state.active === true
        } catch {}
      }
      return false
    }
    /**
     * Whether this Agent can delegate work to subagents. PTC exposes only its
     * `run_code` program entry at the top level while programs can call
     * `subagent` bindings, so `run_code` counts as delegation support too.
     */
    const delegationAvailableFor = (agent) => {
      if (agent === undefined || agent === null || typeof agent !== 'object') return true
      let tools
      try { tools = ctx.get('tools') } catch { tools = undefined }
      if (tools === undefined || tools === null) {
        try { tools = agent.ctx?.get?.('tools') } catch { tools = undefined }
      }
      if (tools === undefined || tools === null || typeof tools.getAll !== 'function') return true
      try {
        const entries = tools.getAll(agent)
        if (!Array.isArray(entries)) return true
        return entries.some((entry) => {
          const toolName = entry?.name
          return toolName === 'run_code' || DELEGATION_TOOLS.has(toolName)
        })
      } catch {
        // An unavailable tool view must not silently hide delegation guidance
        // from a mode that may well support it.
        return true
      }
    }
    /**
     * ARCH-04: inactive sessions receive no collaboration guidance and no
     * startup-policy context. Pure registry inspection (no argument at all)
     * keeps the global view so the policy can be rendered directly.
     */
    const activeForAssembly = (assemblyContext) => {
      // Pure registry inspection (no argument at all) still renders the
      // global policy. Any supplied assembly context must prove the session
      // is active; missing identity fails closed.
      if (assemblyContext === undefined || assemblyContext === null) return true
      const agent = agentForAssembly(assemblyContext)
      if (agent !== undefined) {
        if (agent.session === undefined || typeof agent.session !== 'object') return false
        const rootId = rootIdForAssembly(assemblyContext)
        if (rootId === undefined) return false
        return sessionIsActive(rootId, agent)
      }
      const session = assemblyContext?.session
      if (session !== undefined && session !== null && typeof session === 'object') {
        try {
          const rootId = rootIdByHeaders(session)
          if (typeof rootId !== 'string' || rootId.length === 0) return false
          return sessionIsActive(rootId, { session })
        } catch {
          return false
        }
      }
      // Only a truly empty context (`{}`) is the same registry-only preview
      // as no argument. A context carrying any field but no usable identity
      // (for example `{ agent: undefined }` or `{ cwd: '/repo' }`) fails closed.
      if (typeof assemblyContext === 'object' && assemblyContext !== null
        && Object.keys(assemblyContext).length === 0) return true
      return false
    }
    const disposeVar = systemPrompt.variable('agy_startup_policy', (assemblyContext) => {
      if (!activeForAssembly(assemblyContext)) return ''
      const rootId = rootIdForAssembly(assemblyContext)
      const plan = resolveTierRoute(rootId, 'plan')
      const consult = resolveTierRoute(rootId, 'consult')
      const review = resolveTierRoute(rootId, 'review')
      const fmt = tier => tier.enabled === false
        ? 'DISABLED (do not call)'
        : `${tier.model ?? '(cli default)'} / ${tier.effort ?? '(model default)'}`
      const budget = effectiveDelegationBudget(rootId)
      const budgetLine = budget === undefined
        ? 'not configured yet'
        : (budget.allow ? `allowed (max ${budget.maxChildren} concurrent, depth ${budget.maxDepth})` : 'disabled')
      // Minimal and other solo host modes have no subagent tools. Do not tell
      // the model to confirm a delegation budget it cannot use, or to call
      // `agy_delegation_budget` for a mode that will refuse the tool.
      const delegationAvailable = delegationAvailableFor(agentForAssembly(assemblyContext))
      // Name the switched-off tiers explicitly: a route line alone is easy
      // to skim past, and the model must not call a refused tier.
      const offRules = []
      if (plan.enabled === false) offRules.push('planning is off: do not call `agy_consult` in plan mode; handle planning yourself or ask the user.')
      if (consult.enabled === false) offRules.push('quick consult is off: do not call `agy_consult` with mode: "quick".')
      if (review.enabled === false) offRules.push('review is off: do not call `agy_review` (or `agy_consult` with mode: "review"); the closing gate is inert, verify the work yourself.')
      // The opening instruction names agy_consult unqualified, so it may
      // only promise that call when the plan tier itself is runnable.
      const openVerb = plan.enabled !== false
        ? 'proceed directly to inspecting the workspace and calling `agy_consult`'
        : 'proceed directly to inspecting the workspace and working yourself'
      if (shouldSkipStartupQuestions() && budget !== undefined) {
        const confirmTargets = delegationAvailable
          ? 'models, reasoning efforts, or delegation budget'
          : 'models or reasoning efforts'
        const changeTargets = delegationAvailable ? 'models or budgets' : 'models'
        return [
          'Active Antigravity defaults are already configured and persisted:',
          `- agy routes: plan=${fmt(plan)}, consult=${fmt(consult)}, review=${fmt(review)}`,
          ...delegationAvailable ? [`- delegation budget: ${budgetLine}`] : [],
          ...offRules.map(rule => `- ${rule}`),
          `Do NOT ask the user to confirm ${confirmTargets} before starting work — ${openVerb}. Only call \`ask_user_question\` when the task itself has material ambiguity or user-owned product choices you cannot discover by inspection. The user can change ${changeTargets} at any time via the header/hero control, \`/agy\`, or by asking you.`,
        ].join('\n')
      }
      const confirmLines = [
        '1. agy model & reasoning effort,',
        ...delegationAvailable ? ['2. subagent delegation budget (allowed, max concurrent, max depth),'] : [],
      ]
      confirmLines.push(`${confirmLines.length + 1}. any task requirements or ambiguities you cannot discover by inspection.`)
      return [
        'Startup confirmation is enabled (or defaults are incomplete). Before the first piece of real work in a session, call `agy_models` and ask the user once with `ask_user_question` (putting active defaults as the first `(Recommended)` option) to confirm:',
        ...confirmLines,
        ...offRules.map(rule => `- ${rule}`),
        delegationAvailable
          ? 'Then call `agy_routes` (if changed) and `agy_delegation_budget` with their answers.'
          : 'Then call `agy_routes` (if changed) with their answers.',
      ].join('\n')
    })
    const disposeCollaboration = systemPrompt.context({
      name: 'agy-mode-collaboration',
      order: 120,
      required: true,
      text: (assemblyContext) => {
        if (!activeForAssembly(assemblyContext)) return ''
        const agent = agentForAssembly(assemblyContext)
        return buildCollaborationGuidance({
          planModeActive: planModeActiveFor(agent),
          delegationAvailable: delegationAvailableFor(agent),
        })
      },
    })
    const disposeCtx = systemPrompt.context({
      name: 'agy-mode-startup-policy',
      order: 125,
      required: true,
      text: (assemblyContext) => (activeForAssembly(assemblyContext) ? '{{agy_startup_policy}}' : ''),
    })
    return () => {
      disposeCtx?.()
      disposeCollaboration?.()
      disposeVar?.()
    }
  }, 'agy-mode.prompt-context')

  // Cancel any in-flight agy call immediately when the user sends a new message,
  // unless the user disabled interruption in settings.
  ctx.effect(() => ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (agent === undefined) return
    if (message?.role !== 'user' || message?.source?.kind !== 'user') return
    if (!shouldInterruptOnUserMessage()) return
    const rootId = rootIdOf(agent)
    // A call started before collaboration was switched off still belongs to
    // the user: a new message may interrupt it. For ordinary inactive sessions
    // with no in-flight call, keep the zero-intrusion short circuit.
    if (!activeControllers.has(rootId) && !sessionIsActive(rootId, agent)) return
    interruptActiveCalls(rootId)
  }), 'agy-mode.user-interrupt')

  // Track whether the task root changed anything since its last review, and what
  // the last review left unresolved. Keyed by rootId so subagent edits mark
  // the root task dirty too.
  ctx.effect(() => ctx.on('tools/execute', async (execution, next) => {
    const agent = execution.agent
    if (agent === undefined || agent === null) return next()
    const rootId = rootIdOf(agent)
    // ARCH-05: an inactive session is completely untouched — no cwd
    // canonicalization, baseline capture or git/fs fingerprint sampling.
    if (rootId === undefined || !sessionIsActive(rootId, agent)) return next()
    const isMutating = MUTATING_TOOLS.has(execution.name)
    // `agy_review` is not itself a mutation, but it needs the same key to clear
    // the directory its verdict covers, so it resolves one too.
    const needsCwd = isMutating || execution.name === 'agy_review'
    // One canonical directory for this call, used as the key for `baseHeads`
    // and `dirtyCwds`. A symlinked checkout must land on one entry, whoever
    // reopened it.
    // DSH 0.3 dispatches tool executions with `arguments`; older callers and
    // unit fixtures use `args`. Accept both without dropping either shape.
    const executionArgs = execution.args ?? execution.arguments
    const callCwd = needsCwd ? await canonicalCwd(resolveCwd(executionArgs, { agent })) : undefined
    const isShell = SHELL_TOOLS.has(execution.name)
    // V1.1.1-FIX-04: every directory this call can leave dirty. A shell call
    // affects its workdir (`cwd` / `workdir`, resolved by `resolveCwd`); a file
    // tool affects the directory holding each target file, which can belong to
    // another checkout than the session workspace. Keys are normalized exactly
    // like `baseHeads` (repository root inside Git, canonical directory
    // otherwise), so a review at the root clears an edit made from a
    // subdirectory and a review from the subdirectory clears a root edit.
    let targetKeys = []
    const workspace = workspaceFor({ agent })
    if (isMutating) {
      const rawTargets = isShell
        ? [callCwd]
        : resolveFileTargetCwds(executionArgs, callCwd, workspace)
      const keys = []
      for (const dir of rawTargets) {
        if (typeof dir !== 'string' || dir.length === 0) continue
        const canonical = await canonicalCwd(dir)
        const key = await dirtyKeyFor(canonical, workspace)
        if (typeof key === 'string' && key.length > 0) keys.push(key)
      }
      targetKeys = [...new Set(keys.length === 0 ? [await dirtyKeyFor(callCwd, workspace)] : keys)]
      for (const key of targetKeys) {
        await ensureBaseHead(rootId, key, execution.signal)
      }
    }

    // Sample the repository before a shell call so its effect can be measured
    // rather than assumed. Only read when the gate believes it is clean: an
    // already-dirty task does not need the answer, and the check costs three
    // git invocations.
    const reviewCwd = callCwd
    // The normalized key the review's verdict covers (V1.1.1-FIX-04): the same
    // repository-root key the dirty entries are written under.
    const reviewKey = execution.name === 'agy_review' && callCwd !== undefined ? await dirtyKeyFor(callCwd, workspace) : undefined
    // The epoch of THAT directory at the moment agy_review was entered
    // (V1.1.1-FIX-06). The diff is collected inside the tool, after this point,
    // so any later bump of this directory is a change the review cannot have
    // judged; a change in another directory is not this review's concern.
    const reviewEpoch = execution.name === 'agy_review' && rootId !== undefined
      ? (gateOf(rootId).dirs.get(reviewKey)?.epoch ?? 0)
      : undefined
    // Sample the repository before a shell call when the answer can matter: on a
    // clean task (to learn whether this call is what dirtied it) and during an
    // in-flight review (where a read-only command must not appear to change
    // anything, and a mutating one must not be credited to that review).
    const entryGate = rootId === undefined ? undefined : gateOf(rootId)
    const reviewing = entryGate !== undefined && entryGate.reviews > 0
    const alreadyDirty = entryGate !== undefined && targetKeys.some(key => entryGate.dirtyCwds.has(key))
    let before
    if (isShell && agent !== undefined && rootId !== undefined && (!alreadyDirty || reviewing)) {
      before = await repoFingerprint(reviewCwd, execution.signal)
    }

    // Count this review as in flight for the whole of its own execution, so
    // concurrent shell calls are measured rather than assumed. The snapshot is
    // published at once: a review that runs for a while must show up as
    // "reviewing" in the panel rather than only after it finishes.
    let reviewInFlight = false
    // A tier switched off never starts: do not flash a "reviewing" gate for
    // a call the tool itself is about to refuse.
    if (entryGate !== undefined && execution.name === 'agy_review' && isTierEnabled(rootId, 'review')) {
      entryGate.reviews += 1
      reviewInFlight = true
      syncOrchestration(rootId)
    }

    let result
    let reviewThrew = false
    try {
      result = await next()
    } catch (error) {
      reviewThrew = true
      throw error
    } finally {
      // Always release, including on a thrown or rejected review: a leak here
      // would keep sampling fingerprints for the rest of the task.
      if (reviewInFlight) {
        entryGate.reviews = Math.max(0, entryGate.reviews - 1)
        // A review that answered publishes its own verdict below; one that threw
        // or returned an error has to restore the pre-review gate from here.
        if (reviewThrew || result?.isError === true) syncOrchestration(rootId)
      }
    }
    if (agent === undefined || rootId === undefined) return result
    const gate = gateOf(rootId)

    if (execution.name === 'agy_review' && result.isError === false) {
      await settleReview(rootId, gate, reviewKey, reviewEpoch, result.value ?? {}, execution.signal)
      return result
    }

    // V1.1.1-FIX-03: a call that reports an error may still have changed the disk.
    // A formatter, generator or snapshot writer can write files and then exit
    // non-zero; a file tool can fail halfway through. So a shell is measured by
    // its fingerprint whether it reported success or failure, and a failed file
    // tool is marked dirty conservatively.
    if (isMutating) {
      if (isShell) {
        // Only a sampled call can be judged by its effect. `before` is absent
        // when the directory was already dirty and no review was in flight at
        // entry, when there is no agent (a subagent has its own root), or when
        // cwd could not be resolved. Those are the calls whose edit a concurrent
        // review cannot be watching, so recording a successful one unconditionally
        // is safe.
        if (before !== undefined) {
          const after = await repoFingerprint(reviewCwd, execution.signal)
          // Unchanged repository: a read-only command — even one that failed
          // (`grep` exit 1, a missing file). An unavailable reading (not a git
          // repository, git missing) is not evidence of a change either, and
          // treating it as one would demand a review of work that never happened.
          if (after !== undefined && after === before) return result
        } else if (result.isError === true) {
          // No reading to compare against and the call failed: no evidence of a
          // change, so keep the read-only-failure protection.
          return result
        }
      }
      // Attribute the change to every directory the call could touch (a
      // multi-file patch may span several), each under its normalized key.
      for (const key of targetKeys) {
        markDirty(gate, key, FILE_MUTATING_TOOLS.has(execution.name) ? 'edit' : 'shell')
      }
      // Re-arming after the round cap happens in `markDirty`: the stall is
      // task-level, so when it was stalled every directory's round count is
      // reset and the acceptance cycle advances (V1.1.1-FIX-06).
      // An unreviewed change is exactly what a restart must not forget: without
      // this write, closing DSH right after an edit reopened the gate (V1-REL-01).
      persistGate(rootId, gate)
      syncOrchestration(rootId)
    }
    return result
  }), 'agy-mode.review-gate')

  /**
   * The one transition a finished review goes through (V1.1.1-FIX-06).
   *
   * Runs in the `tools/execute` middleware, after the tool returned agy's
   * structured result. It decides whether the verdict still covers what is on
   * disk (the directory epoch was captured before the tool ran), updates that
   * directory's gate state, records the FINAL verdict for the panel, and patches
   * the tool result so the caller and the history hear the same story.
   *
   * @param rootId - the task root.
   * @param gate - the task gate.
   * @param dirKey - normalized directory key the review covered.
   * @param reviewEpoch - that directory's epoch at review entry.
   * @param value - the tool result value (`verdict`, `findings`, `partial`, …).
   * @param signal - abort signal for baseline capture.
   */
  async function settleReview(rootId, gate, dirKey, reviewEpoch, value, signal) {
    const state = dirStateOf(gate, dirKey)
    const meta = reviewMetaByValue.get(value) ?? {}
    const findings = Array.isArray(value.findings) ? value.findings : []
    const blocking = findings.filter((finding) => BLOCKING.has(finding.severity))
    const partial = value.partial === true
    const rawVerdict = value.verdict === 'pass' ? 'pass' : 'fail'
    let finalVerdict = rawVerdict

    gate.nudgedTurn = undefined

    if (rawVerdict === 'pass') {
      if (partial) {
        // V1.1.1-FIX-05: a partial review (a clipped diff, omitted source or
        // config files) cannot sign the work off. Leave the gate dirty and the
        // baseline where it is, and tell the caller how to get a complete one.
        // It also replaces any earlier stale marker: the gate now shows a fail.
        state.stale = false
        const omitted = Array.isArray(value.omittedFiles) ? value.omittedFiles.slice(0, 20) : []
        state.unresolved = [{
          severity: 'major',
          problem: `agy_review only judged part of the change${omitted.length > 0 ? ` (omitted: ${omitted.join(', ')})` : ''}. Call agy_review with scope: "repo", exclude paths that do not belong in this change, or ask the user to accept the incomplete review manually.`,
        }]
      } else if (state.epoch !== reviewEpoch) {
        // A pass only covers the state the review ran against. This directory
        // changed while the review was in flight, so the pass is stale: it
        // neither opens the gate nor counts as a review round, and history says
        // `stale` exactly as the gate does.
        finalVerdict = 'stale'
        state.stale = true
        state.unresolved = [{
          severity: 'major',
          problem: 'the workspace changed while the review was running, so the pass does not cover that change',
        }]
      } else {
        state.unresolved = undefined
        state.findings = undefined
        state.rounds = 0
        state.stale = false
        state.cycle = (typeof state.cycle === 'number' && state.cycle >= 1 ? state.cycle : 1) + 1
        gate.accepted = undefined
        gate.stalled = false
        gate.dirtyCwds.delete(dirKey)
        // The reviewed state is the new baseline: a later review in this task
        // must judge only what lands after it.
        if (typeof dirKey === 'string') lastReviewedDiffs.delete(`${rootId}\0${dirKey}`)
        await advanceBase(rootId, dirKey, signal)
      }
    } else {
      // Keep the gate shut: a fail only clears once a later review passes.
      // This directory's dirty entry is cleared only when nothing else landed
      // during the review; otherwise the in-flight edit is still unseen.
      if (state.epoch === reviewEpoch) gate.dirtyCwds.delete(dirKey)
      state.unresolved = blocking.length > 0 ? blocking : [{ severity: 'major', problem: 'agy reported a failure without naming a finding' }]
      state.rounds += 1
      state.findings = findings
      state.stale = false
    }

    refreshGateView(gate)

    // The panel's review trail is written here, after the epoch check, so an
    // expired pass can never enter the history as an ordinary pass.
    sharedRuntimeState?.recordReview?.(rootId, {
      verdict: finalVerdict,
      notes: findings.length > 0,
      summary: meta.summary ?? value.summary,
      findings,
      round: meta.round ?? value.round,
      cycle: meta.cycle ?? value.cycle,
      scope: meta.scope ?? value.scope,
      model: meta.model,
      effort: meta.effort,
      ms: meta.ms,
      tokens: meta.tokens,
      preflight: meta.preflight,
      adaptive: meta.adaptive,
      partial: partial ? true : undefined,
      omittedFiles: partial ? (meta.omittedFiles ?? value.omittedFiles) : undefined,
    })
    reviewMetaByValue.delete(value)

    if (finalVerdict === 'stale') {
      // Runtime and history tell the same story: the caller sees the stale
      // verdict, not the pass agy emitted before the concurrent change.
      value.verdict = 'stale'
      value.stale = true
      value.review = renderReview(
        { verdict: 'stale', summary: value.summary ?? '', findings },
        { round: value.round, cost: value.cost, scope: value.scope, adaptive: value.adaptive },
      )
    }

    // The panel's gate row is this middleware's verdict, not a recomputation:
    // a client that re-derived it from the diff would disagree the moment a
    // subagent edited another checkout.
    persistGate(rootId, gate)
    syncOrchestration(rootId)
  }

  /** Compose the steering text for one closing turn. */
  function nudgeText(gate) {
    if (gate.unresolved !== undefined) {
      const list = gate.unresolved
        .map((finding) => `[${finding.severity}] ${finding.problem}`)
        .join('; ')
      if (gate.rounds >= maxReviewRounds) {
        return `agy has rejected this work ${gate.rounds} times and the findings are still: ${list}. Stop looping: report the disagreement to the user — what agy objects to, what you changed each round, and what you would do with their guidance. Do not mark the task complete on your own authority.`
      }
      return `agy still rejects this work: ${list}. Fix every blocker and major, then call \`agy_review\` again with the new diff. Do not report the task as done while agy fails it; if you believe a finding is wrong, say why and let the user decide.`
    }
    if (gate.rounds >= maxReviewRounds) return undefined
    return 'Before you report this task as done: the work changed since it was last reviewed, and quality is agy\'s call. Call `agy_review` now (default `scope: diff` sends the working-tree diff for you), include how you verified it, and address every blocker and major finding. If the user asked you not to review, say so and finish.'
  }

  /**
   * A turn must not close on unreviewed — or reviewed-but-unfixed — changes.
   * Steering adds one instruction to the closing turn as a DSH v4 folded
   * `plugin:agy-mode` notice so it never masquerades as a user chat bubble.
   */
  if (requireReview) {
    ctx.effect(() => ctx.on('agent/turn-stopping', async ({ agent, turn }) => {
      if (agent.session.header.parentSession !== undefined && depthOf(agent) > 0) return
      const rootId = rootIdOf(agent)
      // ARCH-05: inactive sessions are never nudged, and no gate is created.
      if (!sessionIsActive(rootId, agent)) return
      // Review tier switched off: demanding a review that will be refused
      // would loop. Dirty tracking above still runs, so re-enabling the
      // tier later finds the unreviewed work waiting.
      if (!isTierEnabled(rootId, 'review')) return
      const gate = gateOf(rootId)
      if (gate.dirtyCwds.size === 0 && gate.unresolved === undefined) return
      if (gate.nudgedTurn === turn) return
      if (gate.stalled) return

      const body = nudgeText(gate)
      if (body === undefined) return
      gate.nudgedTurn = turn
      if (gate.unresolved !== undefined && gate.rounds >= maxReviewRounds) {
        gate.stalled = true
        // Only the stall is durable here; `nudgedTurn` stays in memory, so the
        // write happens only when the gate actually changed state.
        persistGate(rootId, gate)
      }
      syncOrchestration(rootId)
      const summary = gate.unresolved !== undefined
        ? (gate.rounds >= maxReviewRounds
          ? `质量闸门提醒：agy_review 已连续 ${gate.rounds} 轮未通过，请向用户汇报分歧`
          : `质量闸门提醒：agy_review 仍有 ${gate.unresolved.length} 项阻塞问题未修复`)
        : '质量闸门提醒：工作区变更尚未通过 agy_review 验收'
      agent.steer({
        id: randomUUID(),
        role: 'user',
        source: {
          kind: 'plugin:agy-mode',
          form: 'notice',
          summary,
        },
        content: [{ type: 'text', text: body }],
      })
    }), 'agy-mode.review-reminder')
  }

  /**
   * Lightweight non-Git change collector so prototype folders (HTML/SVG/scripts)
   * still get diff-first reviews instead of forcing a cold-start `scope: "repo"`.
   */
  async function collectNonGitDiff(cwd, baseSnapshot, budgetUnits, options = {}) {
    const snap = await workspaceSnapshot(cwd)
    const ignoreMatchers = Array.isArray(options.ignoreMatchers) ? options.ignoreMatchers : []
    const changed = []
    const files = []
    const currentSet = new Set()
    let repoIgnored = 0

    for (const item of snap.entries) {
      if (matchesAny(ignoreMatchers, item.relPath)) {
        repoIgnored += 1
        continue
      }
      currentSet.add(item.relPath)
      const prev = baseSnapshot?.get(item.relPath)
      if (baseSnapshot === undefined) {
        changed.push(item.relPath)
        files.push(`A ${item.relPath}`)
      } else if (prev === undefined) {
        changed.push(item.relPath)
        files.push(`A ${item.relPath}`)
      } else if (prev.size !== item.size || prev.mtimeMs !== item.mtimeMs) {
        changed.push(item.relPath)
        files.push(`M ${item.relPath}`)
      }
    }
    if (baseSnapshot !== undefined) {
      for (const relPath of baseSnapshot.keys()) {
        if (!currentSet.has(relPath)) files.push(`D ${relPath}`)
      }
    }

    if (files.length === 0) {
      return {
        empty: true,
        files: [],
        untracked: [],
        omittedUntracked: [],
        skippedNoise: snap.skippedNoise,
        diff: '',
        stat: '',
        commits: '',
        clipped: false,
        omittedFiles: [],
        repoIgnored,
        baseLabel: 'non-git workspace snapshot',
      }
    }

    const collected = await collectUntrackedDiffs(cwd, changed, budgetUnits)
    return {
      empty: false,
      files,
      untracked: changed,
      omittedUntracked: collected.omitted,
      skippedNoise: snap.skippedNoise + collected.skippedNoise,
      diff: collected.text.trimEnd(),
      stat: snap.truncated ? `Workspace snapshot capped at ${NON_GIT_MAX_FILES} files.` : '',
      commits: '',
      clipped: collected.omitted.length > 0,
      omittedFiles: collected.omitted,
      repoIgnored,
      baseLabel: baseSnapshot === undefined
        ? 'non-git workspace files'
        : 'non-git workspace changes since task start',
    }
  }

  /**
   * Collect what actually changed in the repository (working tree + any commits
   * created since the task's base HEAD + non-binary untracked files), or fall
   * back to a lightweight directory snapshot when `cwd` is not a Git checkout.
   * @param cwd - repository or workspace root.
   * @param exec - tool run context.
   * @param baseHead - HEAD captured before the task's first mutation.
   * @param budgetUnits - cap for the diff body, in `promptUnits`.
   * @param baseSnapshot - non-Git baseline snapshot, if captured.
   */
  async function collectDiff(cwd, exec, baseHead, budgetUnits = diffBudgetUnits, baseSnapshot = undefined, options = {}) {
    let status
    try {
      status = await runCommand(['git', ...GIT_QUOTEPATH, 'status', '--porcelain', '-uall'], cwd, exec.signal)
    } catch {
      return collectNonGitDiff(cwd, baseSnapshot, budgetUnits, options)
    }
    if (status.exitCode !== 0) return collectNonGitDiff(cwd, baseSnapshot, budgetUnits, options)

    let diffRef = 'HEAD'
    let commits = ''
    let baseLabel = 'working tree against HEAD'
    const headCheck = await runCommand(['git', 'rev-parse', '--verify', 'HEAD'], cwd, exec.signal, 4096)
    const hasHead = headCheck.exitCode === 0
    const currentHead = hasHead ? headCheck.stdout.trim() : undefined

    if (hasHead && baseHead !== undefined && baseHead !== currentHead) {
      const checkBase = await runCommand(['git', 'cat-file', '-e', `${baseHead}^{commit}`], cwd, exec.signal, 4096)
      if (checkBase.exitCode === 0) {
        diffRef = baseHead
        baseLabel = `working tree + commits since ${baseHead.slice(0, 7)}`
        const logRes = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'log', '--oneline', `${baseHead}..HEAD`], cwd, exec.signal, 64 * 1024)
        if (logRes.exitCode === 0) commits = logRes.stdout.trim()
      }
    }

    let diff
    if (hasHead) {
      diff = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', diffRef], cwd, exec.signal, 8 * 1024 * 1024)
    } else {
      // No HEAD yet: plain `git diff` reports unstaged changes only, so a file
      // staged in a fresh repository would look unchanged. Both are the change.
      const unstaged = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff'], cwd, exec.signal, 8 * 1024 * 1024)
      const staged = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--cached'], cwd, exec.signal, 8 * 1024 * 1024)
      diff = unstaged.exitCode === 0 && staged.exitCode === 0
        ? { ...unstaged, stdout: `${unstaged.stdout}${staged.stdout}` }
        : unstaged
    }
    if (diff.exitCode !== 0 && hasHead && diffRef !== 'HEAD') {
      diff = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', 'HEAD'], cwd, exec.signal, 8 * 1024 * 1024)
      diffRef = 'HEAD'
      baseLabel = 'working tree against HEAD'
      commits = ''
    }
    if (diff.exitCode !== 0) return undefined

    const { files, untracked } = parsePorcelainStatus(status.stdout)
    const ignoreMatchers = Array.isArray(options.ignoreMatchers) ? options.ignoreMatchers : []
    const downweightMatchers = Array.isArray(options.downweightMatchers) ? options.downweightMatchers : []
    let repoIgnored = 0
    let body = diff.stdout
    if (ignoreMatchers.length > 0 && body.length > 0) {
      // Strip ignored file chunks before the budget is spent on them, so one
      // repo-declared vendored tree cannot crowd real code out of the review.
      const kept = []
      for (const chunk of splitDiffChunks(body)) {
        if (matchesAny(ignoreMatchers, chunk.file)) {
          repoIgnored += 1
          continue
        }
        kept.push(chunk.chunk)
      }
      body = kept.join('')
    }
    let noiseSkipped = 0
    const keptUntracked = untracked.filter((path) => {
      if (isUntrackedNoise(path)) {
        noiseSkipped += 1
        return false
      }
      if (matchesAny(ignoreMatchers, path)) {
        repoIgnored += 1
        return false
      }
      return true
    })
    if (body.trim().length === 0 && keptUntracked.length === 0) {
      return { empty: true, files: [], untracked: keptUntracked, omittedUntracked: [], skippedNoise: 0, diff: '', stat: '', commits, clipped: false, omittedFiles: [], repoIgnored, baseLabel }
    }

    let statText = ''
    if (promptUnits(body) > budgetUnits) {
      const statRes = hasHead
        ? await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--stat', diffRef], cwd, exec.signal, 128 * 1024)
        : await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--stat', '--cached'], cwd, exec.signal, 128 * 1024)
      if (statRes.exitCode === 0) statText = statRes.stdout.trim()
    }

    // Files whose chunk digest differs from the previous review are this
    // round's actual work; keep them ahead of everything else when clipping.
    const previousFiles = options.previousFiles instanceof Map ? options.previousFiles : undefined
    const highPriorityFiles = previousFiles === undefined
      ? []
      : splitDiffChunks(body)
          .filter(chunk => previousFiles.get(chunk.file) !== chunk.hash)
          .map(chunk => chunk.file)
    const clipped = prioritizeAndClipDiff(body, budgetUnits, promptUnits, { downweightMatchers, highPriorityFiles })
    const remainingBudget = Math.max(0, budgetUnits - promptUnits(clipped.diff))
    const untrackedResult = await collectUntrackedDiffs(cwd, keptUntracked, remainingBudget)
    const combined = [clipped.diff.trimEnd(), untrackedResult.text.trimEnd()].filter(Boolean).join('\n\n')

    return {
      empty: false,
      // The touched-file list is what agy reads first, so it must not advertise
      // editor state either: a path listed here but absent from the diff reads
      // as "changed and not shown", which is worse than not listing it.
      files: files.filter(line => !isUntrackedNoise(porcelainPath(line)) && !matchesAny(ignoreMatchers, porcelainPath(line))),
      untracked: keptUntracked.filter(path => !isUntrackedNoise(path)),
      omittedUntracked: untrackedResult.omitted,
      skippedNoise: noiseSkipped + untrackedResult.skippedNoise,
      diff: combined,
      stat: statText,
      commits,
      clipped: clipped.omittedFiles.length > 0 || clipped.diff !== body,
      // Which files were actually left out (V1.1.1-FIX-05): a clipped review
      // must be able to say what it did not read.
      omittedFiles: clipped.omittedFiles,
      repoIgnored,
      baseLabel,
    }
  }

  /** Effective default model & effort for a tier, factoring in task-level `agy_routes` overrides. */
  function resolveTierRoute(rootId, purpose) {
    const base = tiers[purpose] ?? tiers.consult
    // The plugin page writes to the Host `agy-planner-config` row; a value set
    // there outranks this row's static config but not a per-task `agy_routes`
    // choice, because the latter is what the user picked for this task.
    const hosted = ctx.get('agyModeDefaults')?.(purpose) ?? {}
    // `present` means the configuration row is mounted and answered for this
    // tier. A field it left empty is then an explicit "CLI default" choice, so
    // this row's own default must not quietly step back in.
    const answered = hosted.present === true
    const tierBase = {
      model: hosted.model ?? (answered ? undefined : base.model),
      effort: hosted.effort ?? (answered ? undefined : base.effort),
      // Missing (older row / bare fixture) means enabled.
      enabled: hosted.enabled !== false,
    }
    const override = rootId === undefined ? undefined : routes.get(rootId)
    if (override === undefined) return tierBase
    const specific = override[purpose]
    const fallback = purpose === 'review' ? override.plan : undefined
    const pick = (field) => {
      if (specific !== undefined && specific[field] !== undefined) return specific[field] || undefined
      if (fallback !== undefined && fallback[field] !== undefined) return fallback[field] || undefined
      return tierBase[field]
    }
    // `enabled` deliberately stays out of `pick`: inheriting it through the
    // review→plan fallback would let turning planning off silently disable
    // the review gate as well.
    const enabled = specific?.enabled !== undefined ? specific.enabled : tierBase.enabled
    return {
      model: pick('model'),
      effort: pick('effort'),
      enabled: enabled !== false,
    }
  }

  /** Whether one tier may run for this task. Missing config means enabled. */
  function isTierEnabled(rootId, purpose) {
    return resolveTierRoute(rootId, purpose).enabled !== false
  }

  /** Human line for a refused call, naming the tier and how to re-enable it. */
  function tierDisabledMessage(purpose) {
    const label = purpose === 'plan' ? 'planning (agy_consult)'
      : purpose === 'consult' ? 'quick consult (agy_consult mode: "quick")'
        : 'review (agy_review)'
    return `The ${label} tier is turned off in the Antigravity quick config for this task, so this call was not started. Do not retry it: carry out this step directly with your own tools, or ask the user to re-enable the tier (quick config in the session header / hero, or /agy).`
  }

  /**
   * Run one `agy` print-mode turn, resuming the task's conversation when it can.
   * @param args the tool arguments.
   * @param exec the tool run context.
   * @param options.purpose which tier and conversation this call belongs to.
   * @param options.schema a JSON Schema agy must satisfy, for structured output.
   * @param options.prompt the prompt text to send.
   * @param options.rebuildPrompt - optional `limit => prompt`, used when a stdin
   *   call has to fall back to argv: the argv budget is smaller, and clipping the
   *   old prompt from its end would drop exactly the rubric a review needs.
   */
  async function runAgy(args, exec, { purpose, mode, schema, prompt: initialPrompt, rebuildPrompt, route }) {
    if (args.effort !== undefined && !AGY_EFFORTS.includes(args.effort)) {
      throw new Error(`unknown reasoning effort ${JSON.stringify(args.effort)}; use one of ${AGY_EFFORTS.join(', ')}`)
    }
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

    return withRootLock(rootId, async () => {
      // Canonical here, after the lock: the symlink form is what a session's
      // header carries, and two calls must be serialized in the order they were
      // made, not in the order their `realpath` syscalls happened to finish.
      const cwd = args.cwd === undefined ? await canonicalCwd(requestedCwd) : requestedCwd
      try {
        // Cancelled while queued: do not spend a turn on it anyway.
        if (wasInterrupted()) throw interruptedError()
        const logFile = join(tmpdir(), `dsh-agy-${process.pid}-${randomUUID().slice(0, 8)}.log`)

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
          // One shared safety policy with the doctor (UX-07): what the
          // self-check reports as in effect is exactly what the argv carries.
          if (CLI_SAFETY.turbo) argv.push('--dangerously-skip-permissions')
          argv.push('--output-format', useStream ? 'stream-json' : 'json')
          // The CLI's own plan mode is read-only: it may inspect, never modify.
          if (CLI_SAFETY.readOnlyMode) argv.push('--mode', 'plan')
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
          if (extraArgs.length > 0) argv.push(...extraArgs)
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
        const known = reuseConversations && key !== undefined ? conversations.get(key) : undefined
        const counterOf = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
        const turnsUsed = known === undefined
          ? 0
          : Math.max(counterOf(known.turns), counterOf(known.invocations))
        let resume = known !== undefined && known.cwd === cwd && turnsUsed < maxConversationTurns ? known.id : undefined
        if (key !== undefined && resume === undefined) {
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
              cost: rootId === undefined ? undefined : costLine(rootId),
              durationMs: Math.max(0, Date.now() - startedAt),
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
          const priorConversation = key === undefined ? undefined : conversations.get(key)
          const cumulative = tokenSummary(result.usage)
          const continued = priorConversation !== undefined
            && resume !== undefined
            && priorConversation.id === result.conversationId
          const accountedUsage = netUsage(result.usage, continued ? priorConversation.usage : undefined)
          // A continued call that reports no usage must not drop the watermark:
          // the next resumed call would then lack a baseline and count the whole
          // cumulative total again.
          const nextWatermark = cumulative ?? (continued ? priorConversation.usage : undefined)
          if (reuseConversations && key !== undefined && typeof result.conversationId === 'string') {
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
          const cost = rootId === undefined ? undefined : costLine(rootId)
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
          if (result.structured === undefined) return { plain, model, effort, usage, cost, tokens, durationMs }
          return { structured: result.structured, plain, model, effort, usage, cost, tokens, durationMs }
        }
      } finally {
        releaseController()
      }
    // A rejected attempt is one recorded call that errored, so the panel never
    // leaves it spinning; the success paths close their own entry.
    }).catch((error) => {
      finishCall({ ok: false, error: String(error?.message ?? error) })
      throw error
    })
  }

  ctx.tools.register({
    name: 'agy_consult',
    description: 'Ask the local Antigravity CLI (agy) to plan work or to critique it in prose. agy explores the repository read-only; DSH carries out every change itself. Follow-ups in the same task resume the earlier agy conversation, so a short question stays short. agy does not see this conversation, so the prompt must be self-contained. For the quality gate on finished work, use agy_review instead.',
    parameters: objectSchema({
      prompt: {
        type: 'string',
        description: 'Self-contained request: the goal, relevant paths, constraints, and the decision needed.',
      },
      mode: {
        type: 'string',
        enum: ['plan', 'review', 'quick'],
        description: 'plan (default) asks for an implementation plan at the planning tier; review asks for a prose critique; quick is a cheap, low-effort answer for a lookup or a small decision.',
      },
      model: {
        type: 'string',
        description: 'agy model id from agy_models. Omit for the tier default.',
      },
      effort: {
        type: 'string',
        enum: AGY_EFFORTS,
        description: 'Reasoning effort for this consultation. Omit for the tier default.',
      },
      cwd: {
        type: 'string',
        description: 'Directory agy explores. Defaults to the session working directory.',
      },
    }, ['prompt']),
    output: {
      schema: objectSchema({
        text: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string' },
        usage: { type: 'string' },
        cost: { type: 'string' },
      }, ['text']),
      render: (_args, value) => text(value.cost === undefined ? value.text : `${value.text}\n\n${value.cost}`),
    },
    timeoutMs: 60 * 60 * 1000,
    async execute(args, exec) {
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
      const result = await runAgy(args, exec, { purpose, mode, prompt })
      const guard = rootId === undefined ? undefined : guardLine(rootId)
      const cost = [result.cost, guard].filter(Boolean).join('\n')
      return {
        text: result.plain,
        ...result.model === undefined ? {} : { model: result.model },
        ...result.effort === undefined ? {} : { effort: result.effort },
        ...result.usage === undefined ? {} : { usage: result.usage },
        ...cost.length === 0 ? {} : { cost },
      }
    },
  })

  ctx.tools.register({
    name: 'agy_review',
    description: 'Quality gate on finished work: agy returns a structured verdict (pass/fail) with concrete findings, ranked by severity. Call it after implementing and verifying, before reporting completion. By default the working-tree diff (plus new untracked files and any commits made during this task) is collected and sent, so agy judges the real change rather than a description; use scope "repo" only when it must follow callers across files. A failure keeps the gate shut until a later review passes. If the plugin has a preflight command configured it runs first, and a failure refuses the review without spending an agy call. Read-only: agy never changes files.',
    parameters: objectSchema({
      work: {
        type: 'string',
        description: 'What was changed and why. Optional under scope "diff": the diff is collected for you.',
      },
      requirements: {
        type: 'string',
        description: 'What the work must satisfy: the user request, acceptance criteria, or the plan agy produced earlier.',
      },
      evidence: {
        type: 'string',
        description: 'How it was verified: the exact test or check commands and their outcome. Reviews without evidence are weak; paste the real output, not a claim.',
      },
      scope: {
        type: 'string',
        enum: ['diff', 'repo'],
        description: 'diff (default) sends the collected working-tree diff; repo makes agy explore the checkout itself and costs a full cold start.',
      },
      focus: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional aspects to weigh hardest, such as "correctness", "error handling", "tests", "performance", "security", "API compatibility", "visual layout".',
      },
      screenshots: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional paths (workspace-relative or inside allowed roots) to rendered screenshots/images that agy should open and inspect for visual quality.',
      },
      artifacts: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional paths to generated deliverables (HTML, SVG, PDF, logs, reports) for agy to inspect alongside the diff.',
      },
      model: {
        type: 'string',
        description: 'agy model id from agy_models. Omit for the review tier default.',
      },
      effort: {
        type: 'string',
        enum: AGY_EFFORTS,
        description: 'Reasoning effort for this review. Omit for the review tier default.',
      },
      cwd: {
        type: 'string',
        description: 'Directory agy works from. Defaults to the session working directory.',
      },
    }),
    output: {
      schema: objectSchema({
        // `stale` (V1.1.1-FIX-06) is a pass that no longer covers the disk: the
        // settlement replaces the raw verdict with it. `partial`/`omittedFiles`
        // (FIX-05) say the diff was clipped and the gate stayed shut.
        verdict: { type: 'string', enum: ['pass', 'fail', 'stale'] },
        summary: { type: 'string' },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              severity: { type: 'string', enum: ['blocker', 'major', 'minor', 'nit'] },
              file: { type: 'string' },
              line: { type: 'integer' },
              problem: { type: 'string' },
              fix: { type: 'string' },
            },
            required: ['severity', 'problem'],
          },
        },
        scope: { type: 'string' },
        round: { type: 'number' },
        review: { type: 'string' },
        preflight: { type: 'string' },
        adaptive: { type: 'string' },
        cost: { type: 'string' },
        stale: { type: 'boolean' },
        partial: { type: 'boolean' },
        omittedFiles: { type: 'array', items: { type: 'string' } },
      }, ['verdict', 'summary', 'findings', 'scope', 'round', 'review']),
      render: (_args, value) => text(value.preflight === undefined ? value.review : `${value.preflight}\n\n${value.review}`),
    },
    timeoutMs: 60 * 60 * 1000,
    async execute(args, exec) {
      assertSessionActive(exec)
      // Tier switched off in quick config: refuse before collecting a diff
      // or starting a subprocess, so no review is flashed in the panel.
      const reviewRootId = exec.agent === undefined ? undefined : rootIdOf(exec.agent)
      if (!isTierEnabled(reviewRootId, 'review')) throw new Error(tierDisabledMessage('review'))
      // Validate a caller-named directory BEFORE collecting anything: the diff
      // walk runs `git` there and reads untracked files, so refusing later (in
      // `runAgy`) would already have touched a directory this session may not
      // own.
      // Canonical, because `baseHeads` is keyed by the same form the
      // `tools/execute` middleware writes: a symlinked checkout (`/tmp` and
      // `/private/tmp` on macOS) must not resolve to two different entries, or
      // the task's starting commit would be invisible here.
      const cwd = args.cwd === undefined
        ? await canonicalCwd(resolveCwd(args, exec))
        : await assertAllowedCwd(resolveCwd(args, exec), exec)
      if (args.cwd !== undefined) args = { ...args, cwd }
      const rootId = exec.agent === undefined ? undefined : rootIdOf(exec.agent)
      const gate = rootId === undefined ? undefined : gateOf(rootId)
      // The directory's own review state (V1.1.1-FIX-06): its round count,
      // cycle and previous findings belong to this directory, not to the task.
      const dirKey = rootId === undefined ? undefined : await dirtyKeyFor(cwd, workspaceFor(exec))
      const dirState = gate === undefined || dirKey === undefined ? undefined : dirStateOf(gate, dirKey)
      // The baseline is keyed by the checkout, not by this directory
      // (V1-FIX-01), so a review of a subdirectory still sees the commits the
      // task made at the repository root.
      const baseline = rootId === undefined ? undefined : await baselineDir(cwd)
      const baseHead = rootId === undefined ? undefined : readBaseHead(rootId, baseline, cwd)
      const baseSnapshot = rootId === undefined ? undefined : baseSnapshots.get(`${rootId}\0${baseline ?? cwd}`)
        ?? baseSnapshots.get(`${rootId}\0${cwd}`)
      // Repository policy (FEAT-04). Loaded before the diff so its ignore and
      // downweight globs can shape collection, and dropped when the change
      // touches the file itself.
      const repoPolicy = await loadReviewRepoPolicy(cwd, baseHead, exec)
      const repoConfig = repoPolicy?.trusted === false ? undefined : repoPolicy?.config
      // Publish before the preflight and the review run: which rules are in
      // force is most useful exactly when one of those steps is about to fail.
      if (rootId !== undefined) {
        boundedSet(repoPolicies, rootId, describeRepoPolicy(repoPolicy))
        syncOrchestration(rootId)
      }

      // Validate optional screenshot & artifact paths before collecting anything.
      const resolvedScreenshots = []
      for (const rawPath of Array.isArray(args.screenshots) ? args.screenshots : []) {
        if (typeof rawPath === 'string' && rawPath.trim().length > 0) {
          resolvedScreenshots.push(await assertAllowedFile(rawPath.trim(), cwd, exec))
        }
      }
      const resolvedArtifacts = []
      for (const rawPath of Array.isArray(args.artifacts) ? args.artifacts : []) {
        if (typeof rawPath === 'string' && rawPath.trim().length > 0) {
          resolvedArtifacts.push(await assertAllowedFile(rawPath.trim(), cwd, exec))
        }
      }

      // The local gate in front of the review. It runs here — before a single
      // diff is collected or an agy process is launched — so a broken build
      // costs seconds instead of a full review round, and a passing one becomes
      // evidence the model did not have to take on the caller's word.
      const preflight = await runPreflight(cwd, exec, repoPolicy)

      const repoFocus = Array.isArray(repoConfig?.focus) && repoConfig.focus.length > 0
        ? repoConfig.focus.join(', ')
        : undefined
      const baseFocus = 'correctness, error handling, tests, and whether the work actually satisfies the requirement'
      const focus = args.focus === undefined || args.focus.length === 0
        ? (repoFocus === undefined ? baseFocus : `${repoFocus}, ${baseFocus}`)
        : args.focus.join(', ')

      const visualLines = []
      if (resolvedScreenshots.length > 0) {
        visualLines.push('Visual screenshots to inspect (open each image file directly with your file viewer to verify rendered layout, alignment, legibility, clipping, and visual polish):')
        for (const item of resolvedScreenshots) {
          visualLines.push(item.missing
            ? `  - ${item.requested} (missing on disk — flag if visual verification was claimed)`
            : `  - ${item.path}`)
        }
      }
      if (resolvedArtifacts.length > 0) {
        visualLines.push('Generated deliverables / artifacts to inspect:')
        for (const item of resolvedArtifacts) {
          visualLines.push(item.missing
            ? `  - ${item.requested} (missing on disk)`
            : `  - ${item.path}`)
        }
      }

      // The tail carries the requirement, the evidence, visual files and the grading rules —
      // things agy cannot infer from a diff. It is assembled before the diff so
      // the budget can be taken from what is left, because any truncation clips
      // the end.
      let tail = [
        args.work === undefined ? undefined : `What the author says they did: ${args.work}`,
        args.requirements === undefined ? undefined : `Must satisfy: ${args.requirements}`,
        args.evidence === undefined ? undefined : `How they verified it: ${args.evidence}`,
        preflight === undefined
          ? undefined
          : [
              `The plugin itself already ran this project's preflight command before sending this review (exit 0, ${preflight.ms}ms):`,
              `  $ ${preflight.command}`,
              preflight.tail.length === 0 ? '  (no output)' : preflight.tail,
              'Treat that command as genuinely passing rather than merely claimed.',
            ].join('\n'),
        Array.isArray(repoConfig?.rubric) && repoConfig.rubric.length > 0
          ? ['Repository review rules (from .dsh-agy.json):', ...repoConfig.rubric.map(rule => `  - ${rule}`)].join('\n')
          : undefined,
        Array.isArray(repoPolicy?.warnings) && repoPolicy.warnings.length > 0
          ? ['Repository configuration notices:', ...repoPolicy.warnings.map(warning => `  - ${warning}`)].join('\n')
          : undefined,
        visualLines.length > 0 ? visualLines.join('\n') : undefined,
        // Incremental review: re-litigating findings already reported wastes a
        // full call. Ask about what remains instead.
        dirState !== undefined && dirState.findings !== undefined && dirState.rounds > 0
          ? [
            'A previous review already reported these. Check each against the code above and only repeat the ones that still stand:',
            ...dirState.findings.map(finding => `  - [${finding.severity}] ${finding.problem}${finding.file === undefined ? '' : ` (${finding.file})`}`),
          ].join('\n')
          : undefined,
        '',
        `Weigh hardest: ${focus}.`,
        '',
        'Report only defects you can point at: wrong behaviour, missed cases, broken callers, unclear error handling, missing or inadequate tests, and anything that does not meet the requirement. Do not restate the work back.',
        '',
        'Judge the work against the requirement as stated, not against what you would have designed. A limitation the requirement never asked about is at most a minor note; never a blocker or major. When the requirement sets no contract for a case, say the case is uncovered rather than treating your assumed contract as broken.',
        'Blockers and major findings must be things that make the delivered work wrong, unsafe, or incomplete for what was asked.',
        'The verdict is "pass" when nothing at blocker or major severity remains; minor notes and nits may accompany a pass.',
      ].filter(line => line !== undefined).join('\n')

      const preamble = 'You are the quality gate for work another engineer just finished. Judge the code, not the description.'
      // Everything that is not the diff. It is assembled first so the diff gets
      // only what is left: the prompt is truncated at its end, and the tail is
      // exactly the part agy cannot infer from the code.
      const head = [
        `This is the change under review (BASE_LABEL). Files touched:`,
        'FILES',
      ]
      // One pass to learn how much room the non-diff sections will need, with a
      // placeholder diff, so the real budget is measured rather than guessed.
      const nonDiffProbe = [
        preamble,
        '',
        ...head,
        '', 'DIFF',
        tail,
      ].join('\n')
      const nonDiffUnits = promptUnits(nonDiffProbe) - promptUnits('DIFF')
      // The room left in this call's prompt, on whichever transport is active.
      // `diffMaxBytes` still caps the diff itself: stdin removes the OS argv
      // ceiling, and without the cap a large change would send the whole budget
      // (up to 1 MB) to agy in a single review.
      const budgetCeiling = stdinPromptSupported ? stdinPromptLimit : argvPromptLimit
      const diffBudget = Math.min(diffBudgetUnits, Math.max(1024, budgetCeiling - nonDiffUnits - 512))

      // A diff is ground truth; a description is not. Collect one unless the
      // caller explicitly asks agy to explore the checkout instead.
      const wanted = args.scope ?? 'diff'
      const ignoreMatchers = repoConfig === undefined ? [] : compileGlobs(repoConfig.ignoreGlobs)
      const downweightMatchers = repoConfig === undefined ? [] : compileGlobs(repoConfig.downweightGlobs)
      // FEAT-07 needs the previous round *before* clipping, so files changed
      // since then can be kept when the budget is tight.
      const reviewKey = dirKey === undefined ? undefined : `${rootId}\0${dirKey}`
      const previousRound = reviewKey === undefined ? undefined : lastReviewedDiffs.get(reviewKey)
      const previousReview = previousRound !== undefined
        && (dirState?.rounds ?? 0) > 0
        && previousRound.cycle === (dirState?.cycle ?? 1)
        ? previousRound
        : undefined
      const collected = wanted === 'diff'
        ? await collectDiff(cwd, exec, baseHead, diffBudget, baseSnapshot, {
            ignoreMatchers,
            downweightMatchers,
            previousFiles: previousReview?.files,
          })
        : undefined
      const scope = collected !== undefined && !collected.empty ? 'diff' : 'repo'
      if (rootId !== undefined && typeof collected?.repoIgnored === 'number' && collected.repoIgnored > 0) {
        boundedSet(repoPolicies, rootId, {
          ...(repoPolicies.get(rootId) ?? describeRepoPolicy(repoPolicy)),
          ignoredPaths: collected.repoIgnored,
        })
        syncOrchestration(rootId)
      }

      if (scope === 'repo' && args.work === undefined && resolvedScreenshots.length === 0 && resolvedArtifacts.length === 0) {
        throw new Error('No working-tree diff was found and no `work` description was given. Describe what changed, or set scope "repo" to let agy explore.')
      }

      // V1.1.1-FIX-05: an incomplete diff cannot sign the work off. Clipping
      // lockfiles and build artifacts is fine (they are low-signal), but a
      // clipped source/config file, an omitted non-noise untracked file, or a
      // truncation whose omitted path cannot even be named makes the review
      // partial: agy judges what it was shown, yet the gate must stay shut.
      let omittedFiles = scope === 'diff'
        ? [...new Set([
            ...(Array.isArray(collected.omittedFiles) ? collected.omittedFiles : []),
            ...(Array.isArray(collected.omittedUntracked) ? collected.omittedUntracked : []),
          ].filter(file => typeof file === 'string' && file.length > 0))]
        : []
      // Untracked omissions carry an annotation (`notes.txt (partial)`,
      // `logo.png (binary)`); classify on the path itself.
      let omittedRelevant = omittedFiles.filter(file => !LOW_PRIORITY_DIFF_RE.test(String(file).replace(/\s+\([^()]*\)$/, '')))
      let hasOmissions = scope === 'diff' && (omittedFiles.length > 0 || collected.clipped === true)
      let partialReview = hasOmissions && (omittedRelevant.length > 0 || omittedFiles.length === 0)

      // FEAT-08: opt-in adaptive routing. Only a first-round, diff-scoped,
      // unsupported-by-explicit-choice change is eligible; the tier switches,
      // the schema and the gate all still apply.
      const reviewPolicy = resolveReviewPolicy()
      const adaptiveAllowed = reviewPolicy.adaptiveReview === true
        && args.model === undefined && args.effort === undefined
        && resolvedScreenshots.length === 0 && resolvedArtifacts.length === 0
        && (dirState?.rounds ?? 0) === 0
        && scope === 'diff'
        && isTierEnabled(rootId, 'consult') && isTierEnabled(rootId, 'review')
      const adaptive = adaptiveAllowed
        ? classifyAdaptiveReview(collected, {
            enabled: true,
            // Source code needs its own opt-in (V1-FIX-02): few lines is not
            // low risk, and the docs branch has its own size ceiling.
            tinyCode: reviewPolicy.adaptiveTinyCode === true,
            maxLines: reviewPolicy.adaptiveMaxLines,
            docsMaxLines: reviewPolicy.adaptiveDocsMaxLines,
          })
        : { eligible: false }
      const adaptiveLabel = adaptive.eligible ? `consult (${adaptive.reason})` : undefined

      // FEAT-07: compare this round's per-file digests with the previous round
      // of the same acceptance cycle.
      const incremental = scope === 'diff' && previousReview !== undefined
        ? compareDiffSince(splitDiffChunks(collected.diff), previousReview.files)
        : undefined
      if (incremental !== undefined) {
        tail = [
          `Compared with the previous review of this acceptance cycle (round ${previousReview.round}):`,
          incremental.changed.length === 0
            ? '  No file changed since that review; re-check only what is still broken.'
            : `  Changed since then: ${incremental.changed.join(', ')}`,
          ...incremental.unchanged.length > 0
            ? [`  Unchanged since then (already judged; do not re-litigate): ${incremental.unchanged.join(', ')}`]
            : [],
          ...incremental.reverted.length > 0 ? [`  No longer present: ${incremental.reverted.join(', ')}`] : [],
          'Judge the changed files against the whole requirement; call out anything the earlier round missed.',
          '',
          tail,
        ].join('\n')
      }

      // The parts of the prompt that never depend on the diff budget. The
      // assembled prompt is rebuilt per transport from a copy of this.
      const baseLines = [preamble, '']
      if (scope === 'diff') {
        baseLines.push(`This is the change under review (${collected.baseLabel}). Files touched:`)
        baseLines.push(collected.files.map(file => `  ${file}`).join('\n') || '  (committed since task start)')
        if (collected.commits) {
          // The commit list and the stat are not the change itself, so they are
          // clipped rather than allowed to crowd out the diff.
          baseLines.push('', 'Commits created during this task:', clipToUnits(collected.commits, 4_000, '…[more commits omitted]'))
        }
        if (collected.stat) {
          baseLines.push('', 'Diff stat:', clipToUnits(collected.stat, 4_000, '…[stat truncated]'))
        }
        if (collected.omittedUntracked.length > 0) {
          baseLines.push(`Untracked files omitted due to size/binary/budget (open if needed): ${clipToUnits(collected.omittedUntracked.join(', '), 2_000, '…')}`)
        }
        if (collected.skippedNoise > 0) {
          baseLines.push(`Untracked editor/tool state skipped (${collected.skippedNoise} path(s)); it is not part of the change.`)
        }
        if (typeof collected.repoIgnored === 'number' && collected.repoIgnored > 0) {
          baseLines.push(`Repository ignoreGlobs skipped ${collected.repoIgnored} path(s); they are not part of this change.`)
        }
      } else {
        baseLines.push('No diff was available. Inspect the repository yourself; do not assume the description is accurate.')
      }

      const closing = `\n${tail}`

      // V1.1.1-FIX-05: refuse a diff-scoped review that has no room for the
      // diff. Sending the requirement and evidence with a stub in place of the
      // change used to let agy "pass" work it never saw. The gate is untouched.
      if (scope === 'diff') {
        const diffRoomFor = ceiling => ceiling - promptUnits(`${baseLines.join('\n')}\n`) - promptUnits(closing) - 32
        if (diffRoomFor(budgetCeiling) <= 128) {
          throw new Error('agy_review refused a diff-scoped review: the requirement and evidence fill the prompt budget and leave no room for the diff. Shorten `evidence`/`work`, or call `agy_review` with scope: "repo" so agy reads the checkout itself. The quality gate is unchanged.')
        }
      }

      /**
       * Assemble the review prompt for one transport budget.
       *
       * Called twice at most: once for the transport the CLI is expected to
       * accept, and again with the argv budget if an older CLI rejects stdin.
       * Only the diff section is re-clipped — the tail (requirement, evidence,
       * rubric) is appended last and therefore survives in full. Clipping the
       * pre-built prompt from its end, as `runAgy` did before, dropped exactly
       * that tail first.
       * @param ceiling - prompt budget in `promptUnits` for this transport.
       */
      // V1.1.1-FIX-05: the diff can be clipped a second time here — the primary
      // estimate is taken before the tail grows (incremental lines, notices) and
      // the argv fallback has a smaller budget still. Remember that this prompt
      // did not show the whole diff so the settlement treats it as partial.
      let promptClipped = false
      const promptOmitted = []
      const assembleReview = (ceiling) => {
        const lines = [...baseLines]
        const beforeDiff = `${lines.join('\n')}\n`
        const diffRoom = ceiling - promptUnits(beforeDiff) - promptUnits(closing) - 32
        if (scope === 'diff') {
          if (diffRoom <= 128) {
            // Only reachable when a stdin build is rebuilt for the smaller argv
            // budget (the primary ceiling was checked before the call). Refuse
            // rather than send the "change omitted" stub.
            throw new Error('agy_review refused a diff-scoped review: the diff does not fit the argv prompt budget after the requirement and evidence. Shorten `evidence`/`work`, or call `agy_review` with scope: "repo". The quality gate is unchanged.')
          }
          const body = collected.diff.trim() || '(empty)'
          if (promptUnits(body) > diffRoom) {
            const cut = prioritizeAndClipDiff(body, diffRoom, promptUnits)
            promptClipped = true
            for (const file of cut.omittedFiles) {
              if (typeof file === 'string' && file.length > 0 && !promptOmitted.includes(file)) promptOmitted.push(file)
            }
            lines.push('', '```diff', cut.diff, '```')
          } else {
            lines.push('', '```diff', body, '```')
          }
        }
        lines.push(tail)
        return lines.join('\n')
      }

      const result = await runAgy(args, exec, {
        purpose: 'review',
        mode: 'review',
        schema: REVIEW_SCHEMA,
        prompt: assembleReview(budgetCeiling),
        rebuildPrompt: assembleReview,
        ...adaptive.eligible ? { route: 'consult' } : {},
      })
      if (result.structured === undefined) {
        // Without a structured answer there is no verdict to trust: report the
        // prose so the caller can judge, and say the gate did not run.
        throw new Error(`agy did not return a structured verdict. Its answer:\n${result.plain}`)
      }

      // The prompt that was actually sent clipped the diff (V1.1.1-FIX-05):
      // fold what did not fit into the partial-review verdict before the
      // history entry and the gate settlement read it.
      if (promptClipped) {
        for (const file of promptOmitted) {
          if (!omittedFiles.includes(file)) omittedFiles.push(file)
        }
        omittedRelevant = omittedFiles.filter(file => !LOW_PRIORITY_DIFF_RE.test(String(file).replace(/\s+\([^()]*\)$/, '')))
        hasOmissions = true
        partialReview = omittedRelevant.length > 0 || omittedFiles.length === 0
      }

      // V1.1.1-FIX-01: the shape is checked before any verdict is derived, so a
      // malformed answer fails the call instead of opening the gate.
      const structured = validateStructuredReview(result.structured)
      const findings = structured.findings
      const verdict = resolveVerdict(structured)
      const summary = structured.summary
      const round = dirState === undefined ? 1 : dirState.rounds + 1
      const cycle = dirState === undefined ? 1 : (typeof dirState.cycle === 'number' && dirState.cycle >= 1 ? dirState.cycle : 1)
      const review = { verdict, summary, findings }

      // Gate state and the panel's review trail are settled together by the
      // `tools/execute` middleware (`settleReview`, V1.1.1-FIX-06), which knows
      // whether this directory changed while the review was in flight. The tool
      // only hands it the metadata it needs through `reviewMetaByValue`.

      // The next round in this cycle compares against exactly what this call
      // sent; a pass clears the cycle's baseline because the accepted state is
      // the new baseline (advanceBase already moved HEAD).
      if (scope === 'diff' && reviewKey !== undefined) {
        if (verdict === 'fail' || partialReview) {
          boundedSet(lastReviewedDiffs, reviewKey, { cycle, round, files: diffFileDigests(collected.diff) })
        }
        else lastReviewedDiffs.delete(reviewKey)
      }

      const preflightLine = preflightSummary(preflight)
      const guard = rootId === undefined ? undefined : guardLine(rootId)
      const costText = [result.cost, guard].filter(Boolean).join('\n') || undefined
      // V1.1.1-FIX-05: say plainly that the verdict does not cover the whole
      // change. The middleware reads `partial` and refuses to open the gate.
      const partialNote = partialReview
        ? [
            'PARTIAL REVIEW — not signed off: '
              + (omittedRelevant.length > 0
                ? `omitted ${omittedRelevant.length} file(s): ${omittedRelevant.slice(0, 20).join(', ')}${omittedRelevant.length > 20 ? ', …' : ''}`
                : 'part of the diff was clipped'),
            'The quality gate stays closed and the review baseline did not move. Call agy_review again with scope: "repo", exclude paths that do not belong in this change, or ask the user to accept the incomplete review manually.',
          ].join('\n')
        : undefined
      const value = {
        verdict,
        summary,
        // Already normalized and validated by `validateStructuredReview`: no
        // `severity ?? 'minor'` / `problem ?? ''` fallback can fabricate a
        // readable finding out of a malformed one (V1.1.1-FIX-01).
        findings,
        scope,
        round,
        review: renderReview(review, { round, cost: costText, scope, adaptive: adaptiveLabel })
          + (partialNote === undefined ? '' : `\n\n${partialNote}`),
        ...preflightLine === undefined ? {} : { preflight: preflightLine },
        ...adaptiveLabel === undefined ? {} : { adaptive: adaptiveLabel },
        ...costText === undefined ? {} : { cost: costText },
        ...partialReview ? { partial: true, omittedFiles } : {},
      }
      // Hand the settlement transition what only this call knows: model,
      // effort, duration, tokens, preflight timing and the adaptive/routing
      // details. Keyed by the result object itself, so concurrent reviews
      // cannot read each other's metadata.
      reviewMetaByValue.set(value, {
        summary,
        round,
        cycle,
        scope,
        model: result.model,
        effort: result.effort,
        ms: result.durationMs,
        tokens: result.tokens,
        preflight: preflight === undefined ? undefined : { command: preflight.command, ms: preflight.ms },
        adaptive: adaptive.eligible ? { reason: adaptive.reason, tier: 'consult', lines: adaptive.lines } : undefined,
        omittedFiles: partialReview ? omittedFiles.slice(0, 40) : undefined,
      })
      return value
    },
  })

  ctx.tools.register({
    name: 'agy_models',
    description: 'List the models the local Antigravity CLI accepts together with the active default routes, so the user can choose one and its reasoning effort.',
    parameters: objectSchema({}),
    output: {
      schema: objectSchema({
        models: { type: 'array', items: { type: 'string' } },
        efforts: { type: 'array', items: { type: 'string' } },
        defaults: {
          type: 'object',
          additionalProperties: false,
          properties: {
            plan: { type: 'string' },
            consult: { type: 'string' },
            review: { type: 'string' },
          },
          required: ['plan', 'consult', 'review'],
        },
      }, ['models', 'efforts', 'defaults']),
      render: (_args, value) => text(
        `Models:\n${value.models.join('\n')}\n\nReasoning efforts: ${value.efforts.join(', ')}\n\nConfigured defaults:\n  plan: ${value.defaults.plan}\n  consult: ${value.defaults.consult}\n  review: ${value.defaults.review}`,
      ),
    },
    async execute(_args, exec) {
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
    },
  })

  ctx.tools.register({
    name: 'agy_routes',
    description: 'Record the user\'s chosen agy model and reasoning effort for this task (planning, quick consult, and review), so every later call and subagent inherits them automatically instead of relying on memory.',
    parameters: objectSchema({
      planModel: { type: 'string', description: 'Model id for planning (and review fallback if reviewModel is omitted).' },
      planEffort: { type: 'string', enum: AGY_EFFORTS, description: 'Reasoning effort for planning (and review fallback).' },
      consultModel: { type: 'string', description: 'Model id for quick lookups (`mode: quick`). Omit to keep the cheap consult default.' },
      consultEffort: { type: 'string', enum: AGY_EFFORTS, description: 'Reasoning effort for quick lookups.' },
      reviewModel: { type: 'string', description: 'Model id for `agy_review`. Omit to inherit planModel.' },
      reviewEffort: { type: 'string', enum: AGY_EFFORTS, description: 'Reasoning effort for `agy_review`. Omit to inherit planEffort.' },
      planEnabled: { type: 'boolean', description: 'Whether the planning tier may run for this task. False blocks agy_consult (plan mode) before any subprocess starts.' },
      consultEnabled: { type: 'boolean', description: 'Whether the quick tier may run for this task. False blocks agy_consult with mode "quick".' },
      reviewEnabled: { type: 'boolean', description: 'Whether the review tier may run for this task. False blocks agy_review and the closing gate.' },
    }),
    output: {
      schema: objectSchema({
        plan: { type: 'string' },
        consult: { type: 'string' },
        review: { type: 'string' },
      }, ['plan', 'consult', 'review']),
      render: (_args, value) => text(`Active agy routes for this task:\n  plan: ${value.plan}\n  consult: ${value.consult}\n  review: ${value.review}`),
    },
    async execute(args, exec) {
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
      const prev = routes.get(rootId) ?? {}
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
    },
  })

  ctx.tools.register({
    name: 'agy_delegation_budget',
    description: 'Record the user\'s answer about delegated work for this task: whether subagents may run at all, how many may run at once, and how many delegation levels deep they may go. Enforcement is immediate for every later subagent, subagent_fork and workflow call.',
    parameters: objectSchema({
      allow: {
        type: 'boolean',
        description: 'Whether the user allows this task to delegate work to subagents at all.',
      },
      maxChildren: {
        type: 'number',
        description: 'How many subagents may run at the same time. May be 0.',
      },
      maxDepth: {
        type: 'number',
        description: 'How many delegation levels are allowed below you (1 = your direct children only, 0 = you cannot delegate).',
      },
    }, ['allow', 'maxChildren', 'maxDepth']),
    output: {
      schema: objectSchema({
        allow: { type: 'boolean' },
        maxChildren: { type: 'number' },
        maxDepth: { type: 'number' },
      }, ['allow', 'maxChildren', 'maxDepth']),
      render: (_args, value) => text(value.allow
        ? `Delegation allowed: up to ${value.maxChildren} running subagent(s), ${value.maxDepth} level(s) deep.`
        : 'Delegation disabled for this task; all work is carried out directly.'),
    },
    async execute(args, exec) {
      assertSessionActive(exec)
      if (exec.agent === undefined) throw new Error('agy_delegation_budget needs a calling agent')
      const maxChildren = Math.max(0, Math.trunc(args.maxChildren))
      const maxDepth = Math.max(0, Math.trunc(args.maxDepth))
      const allow = Boolean(args.allow) && maxChildren > 0 && maxDepth > 0
      const budget = { allow, maxChildren, maxDepth }
      const rootId = rootIdOf(exec.agent)
      if (typeof sharedRuntimeState?.setBudget === 'function') sharedRuntimeState.setBudget(rootId, budget)
      else boundedSet(budgets, rootId, budget)
      // Same reason as `agy_routes`: the panel reads the shared record, so
      // write the new budget there at once.
      syncOrchestration(rootId)
      return budget
    },
  })
}
