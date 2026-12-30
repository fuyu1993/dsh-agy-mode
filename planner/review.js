/*
 * Antigravity planner — diff collection, repo policy trust, preflight and structured review.
 *
 * Pure schema/validation/verdict/render helpers are exported; the runtime factory
 * receives workspace, consult and gate hooks from the composition root.
 */
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { boundedSet, findRepoRootSync } from '../shared.js'
import {
  LOW_PRIORITY_DIFF_RE,
  NON_GIT_MAX_FILES,
  classifyAdaptiveReview,
  clipToUnits,
  collectUntrackedDiffs,
  compareDiffSince,
  diffFileDigests,
  isUntrackedNoise,
  parsePorcelainStatus,
  porcelainPath,
  prioritizeAndClipDiff,
  promptUnits,
  splitDiffChunks,
  workspaceSnapshot,
} from '../agy-git.js'
import { compileGlobs, matchesAny, readRepoConfig } from '../repo-config.js'
import { getReviewProfile, isReviewProfileId, mergeReviewProfile } from '../review-profiles.js'
import { MAX_ARTIFACT_SCAN_CHARS, compileExtraRedactionRules, isSensitiveSecretFile, redactArtifactText, redactDiff, redactText } from './redaction.js'
import { buildPreflightEnv, clipPreflightOutput, hashPreflightCommand } from './preflight-security.js'
import { parseTestEvidence } from './evidence-parser.js'
import { budgetReviewTail } from './prompt-budget.js'
import { buildChunkPrompt, buildReducePrompt, estimateChunkedReviewCost, mergeChunkResults, partitionDiffChunks, runBoundedPool } from './chunked-review.js'

const PREFLIGHT_TAIL_CHARS = 1600
const GIT_QUOTEPATH = ['-c', 'core.quotepath=false']

const textOf = reader => reader?.readFrom(0).text ?? ''

/** Findings at these severities hold a task back; the rest are notes. */
export const BLOCKING = new Set(['blocker', 'major'])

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
          findingId: { type: 'string', description: 'Stable id of this finding when adjudicating a dispute.' },
        },
        required: ['severity', 'problem'],
      },
    },
    acceptance: {
      type: 'array',
      description: 'For each acceptance criterion from the latest structured plan, whether this change satisfies it.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          status: { type: 'string', enum: ['met', 'unmet', 'uncovered'] },
        },
        required: ['id', 'status'],
      },
    },
    disputes: {
      type: 'array',
      description: 'Rulings for each disputed finding: withdraw it or uphold it.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          findingId: { type: 'string' },
          ruling: { type: 'string', enum: ['withdraw', 'uphold'] },
          reason: { type: 'string' },
        },
        required: ['findingId', 'ruling'],
      },
    },
  },
  required: ['verdict', 'summary', 'findings'],
}

/** Schema for the second-opinion call that only re-checks blocker findings. */
const SECOND_OPINION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          findingId: { type: 'string' },
          ruling: { type: 'string', enum: ['confirm', 'dissent'] },
          reason: { type: 'string' },
        },
        required: ['findingId', 'ruling'],
      },
    },
  },
  required: ['decisions'],
}

/** Stable, content-derived finding id (REV-03): f_ + 10 lowercase hex. */
export function findingIdOf(finding = {}) {
  const severity = String(finding?.severity ?? '').trim().toLowerCase()
  const file = String(finding?.file ?? '').replace(/\\/g, '/').trim()
  const line = Number.isInteger(finding?.line) ? finding.line : null
  const problem = String(finding?.problem ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  const digest = createHash('sha256')
    .update(JSON.stringify([severity, file, line, problem]))
    .digest('hex')
    .slice(0, 10)
  return `f_${digest}`
}

/** Validate/normalize the optional dispute list on agy_review. */
export function normalizeDisputeRequests(raw) {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new Error('disputes must be an array of { findingId, reason }')
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('each dispute must be an object with findingId and reason')
    }
    const findingId = typeof item.findingId === 'string' ? item.findingId.trim() : ''
    const reason = typeof item.reason === 'string' ? item.reason.trim() : ''
    if (findingId.length === 0) throw new Error('each dispute needs a non-empty findingId')
    if (reason.length === 0) throw new Error(`dispute for ${findingId} needs a reason`)
    if (seen.has(findingId)) throw new Error(`finding ${findingId} has already been disputed in this request`)
    seen.add(findingId)
    out.push({ findingId, reason: reason.length > 1000 ? reason.slice(0, 1000) : reason })
    if (out.length >= 20) break
  }
  return out
}

/** The severities a review may name. Anything else is a malformed answer. */
export const REVIEW_SEVERITIES = new Set(['blocker', 'major', 'minor', 'nit'])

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
    const findingId = typeof finding.findingId === 'string' && finding.findingId.trim().length > 0
      ? finding.findingId.trim()
      : undefined
    const originalSeverity = REVIEW_SEVERITIES.has(finding.originalSeverity) ? finding.originalSeverity : undefined
    const disputeStatus = typeof finding.disputeStatus === 'string' && ['upheld', 'withdrawn'].includes(finding.disputeStatus)
      ? finding.disputeStatus
      : undefined
    const secondOpinion = finding.secondOpinion !== null && typeof finding.secondOpinion === 'object' && !Array.isArray(finding.secondOpinion)
      ? {
          ...typeof finding.secondOpinion.ruling === 'string' ? { ruling: finding.secondOpinion.ruling } : {},
          ...typeof finding.secondOpinion.reason === 'string' ? { reason: finding.secondOpinion.reason } : {},
          ...typeof finding.secondOpinion.model === 'string' ? { model: finding.secondOpinion.model } : {},
        }
      : undefined
    return {
      severity: finding.severity,
      ...typeof finding.file === 'string' && finding.file.length > 0 ? { file: finding.file } : {},
      ...Number.isInteger(finding.line) ? { line: finding.line } : {},
      problem: finding.problem,
      ...typeof finding.fix === 'string' && finding.fix.length > 0 ? { fix: finding.fix } : {},
      ...findingId === undefined ? {} : { findingId },
      ...originalSeverity === undefined ? {} : { originalSeverity },
      ...disputeStatus === undefined ? {} : { disputeStatus },
      ...secondOpinion === undefined || Object.keys(secondOpinion).length === 0 ? {} : { secondOpinion },
    }
  })
  let acceptance
  if (structured.acceptance !== undefined) {
    if (!Array.isArray(structured.acceptance)) {
      throw new Error(`agy returned a review whose acceptance is not an array (got ${previewShape(structured.acceptance)}). The quality gate stays closed.`)
    }
    acceptance = []
    for (const [index, item] of structured.acceptance.entries()) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`agy returned a review whose acceptance[${index}] is not an object. The quality gate stays closed.`)
      }
      if (typeof item.id !== 'string' || item.id.trim().length === 0) {
        throw new Error(`agy returned a review whose acceptance[${index}].id is missing. The quality gate stays closed.`)
      }
      if (item.status !== undefined && !['met', 'unmet', 'uncovered'].includes(item.status)) {
        throw new Error(`agy returned a review whose acceptance[${index}].status is not met/unmet/uncovered. The quality gate stays closed.`)
      }
      acceptance.push({
        id: item.id.trim(),
        ...typeof item.criterion === 'string' && item.criterion.trim().length > 0 ? { criterion: item.criterion.trim() } : {},
        status: item.status ?? 'uncovered',
      })
    }
  }
  let disputes
  if (structured.disputes !== undefined) {
    if (!Array.isArray(structured.disputes)) {
      throw new Error(`agy returned a review whose disputes is not an array (got ${previewShape(structured.disputes)}). The quality gate stays closed.`)
    }
    disputes = []
    for (const [index, item] of structured.disputes.entries()) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`agy returned a review whose disputes[${index}] is not an object. The quality gate stays closed.`)
      }
      if (typeof item.findingId !== 'string' || item.findingId.trim().length === 0) {
        throw new Error(`agy returned a review whose disputes[${index}].findingId is missing. The quality gate stays closed.`)
      }
      if (item.ruling !== 'withdraw' && item.ruling !== 'uphold') {
        throw new Error(`agy returned a review whose disputes[${index}].ruling is not withdraw/uphold. The quality gate stays closed.`)
      }
      disputes.push({
        findingId: item.findingId.trim(),
        ruling: item.ruling,
        ...typeof item.reason === 'string' && item.reason.trim().length > 0 ? { reason: item.reason.trim() } : {},
      })
    }
  }
  return {
    verdict: structured.verdict,
    summary: typeof structured.summary === 'string' ? structured.summary : '',
    findings,
    ...acceptance === undefined ? {} : { acceptance },
    ...disputes === undefined ? {} : { disputes },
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
  const unmetAcceptance = Array.isArray(structured.acceptance)
    && structured.acceptance.some(item => item !== null && typeof item === 'object' && item.status === 'unmet')
  if (unmetAcceptance) return 'fail'
  if (structured?.verdict === 'fail') {
    // An empty `fail` is an unexplained failure: keep the gate shut.
    return findings.length === 0 || blocking ? 'fail' : 'pass'
  }
  if (structured?.verdict !== 'pass') return 'fail'
  return blocking ? 'fail' : 'pass'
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

/** Render one review as model-facing text, strongest findings first. */
export function renderReview(review, options = {}) {
  const { round, cost, scope, adaptive } = options ?? {}
  const collapse = value => String(value ?? '').replace(/\s+/g, ' ').trim()
  const order = { blocker: 0, major: 1, minor: 2, nit: 3 }
  const findings = [...(Array.isArray(review.findings) ? review.findings : [])]
    .sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9))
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
  const lines = [head]
  const profile = typeof review.profile === 'string' && review.profile.length > 0
    ? review.profile
    : (typeof options?.profile === 'string' && options.profile.length > 0 ? options.profile : undefined)
  if (profile !== undefined) lines.push(`Review profile: ${profile}`)
  lines.push(String(review.summary ?? ''))
  if (Array.isArray(review.acceptance) && review.acceptance.length > 0) {
    lines.push('Acceptance criteria:')
    for (const item of review.acceptance) {
      lines.push(`  - [${item?.status ?? 'uncovered'}] ${item?.id ?? ''}${typeof item?.criterion === 'string' && item.criterion.length > 0 ? ` ${collapse(item.criterion)}` : ''}`)
    }
  }
  const optionIds = Array.isArray(options?.findingIds) ? options.findingIds : []
  const idFor = (finding, index) => {
    if (typeof finding.findingId === 'string' && finding.findingId.length > 0) return finding.findingId
    const match = optionIds.find(item => item !== null && typeof item === 'object'
      && typeof item.findingId === 'string'
      && (item.severity === undefined || item.severity === finding.severity)
      && (item.problem === undefined || collapse(item.problem) === collapse(finding.problem))
      && (item.file === undefined || item.file === finding.file)
      && (item.line === undefined || item.line === finding.line))
    if (match !== undefined) return match.findingId
    const positional = optionIds[index]
    if (typeof positional === 'string') return positional
    if (positional !== null && typeof positional === 'object'
      && typeof positional.findingId === 'string'
      && positional.severity === undefined && positional.problem === undefined) return positional.findingId
    return undefined
  }
  for (const [index, finding] of findings.entries()) {
    const where = finding.file === undefined
      ? ''
      : ` (${finding.file}${finding.line === undefined ? '' : `:${finding.line}`})`
    lines.push(`- [${finding.severity}] ${collapse(finding.problem)}${where}`)
    if (finding.fix !== undefined) lines.push(`   fix: ${collapse(finding.fix)}`)
    const id = idFor(finding, index)
    if (id !== undefined) lines.push(`Finding id ${id}`)
  }
  if (Array.isArray(review.withdrawnFindings) && review.withdrawnFindings.length > 0) {
    lines.push('Withdrawn findings:')
    for (const finding of review.withdrawnFindings) {
      const where = finding.file === undefined
        ? ''
        : ` (${finding.file}${finding.line === undefined ? '' : `:${finding.line}`})`
      lines.push(`  - [${finding.severity ?? 'major'}] ${collapse(finding.problem)}${where}${typeof finding.reason === 'string' && finding.reason.length > 0 ? ` — ${collapse(finding.reason)}` : ''}`)
    }
  }
  if (review.secondOpinion !== null && typeof review.secondOpinion === 'object' && !Array.isArray(review.secondOpinion)) {
    const second = review.secondOpinion
    lines.push('Second opinion:')
    lines.push(`  - ${second.model ?? 'second-opinion'} ${second.status ?? ''}${typeof second.reason === 'string' && second.reason.length > 0 ? ` — ${collapse(second.reason)}` : ''}`.trimEnd())
  }
  const foot = [
    review.verdict === 'fail' ? 'Fix every blocker and major, then call agy_review again.' : undefined,
    review.verdict === 'stale' ? 'Call agy_review again on the current state.' : undefined,
    `scope: ${scope}${adaptive === undefined ? '' : ` · adaptive: ${adaptive}`}${cost === undefined ? '' : ` · ${cost}`}`,
  ].filter(line => line !== undefined)
  return [...lines, '', ...foot].join('\n')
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
  // REV-02: when the preflight output was parsed into structured evidence, use
  // its compact summary (runner, passed/failed/skipped, coverage, duration).
  if (preflight.evidence !== undefined && preflight.evidence !== null && preflight.evidence.parsed === true
    && typeof preflight.evidence.summary === 'string' && preflight.evidence.summary.length > 0) {
    return preflight.evidence.summary
  }
  const ms = typeof preflight.ms === 'number' && Number.isFinite(preflight.ms) ? preflight.ms : undefined
  const took = ms === undefined ? '' : ` in ${ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`}`
  return `✓ ${preflight.command}${took}`
}

export function createReviewRuntime({ ctx, config, settings, sharedRuntimeState, workspace, consult, getGate, rootIdOf, assertSessionActive, syncOrchestration, delegation }) {
  const {
    resolvePreflight, resolveRepoPolicy, resolveReviewPolicy, resolveRedactionPolicy, resolveLargeDiffMode,
    resolveGuardrails, diffBudgetUnits, argvPromptLimit, stdinPromptLimit, isTierEnabled, tierDisabledMessage,
    resolveTierRoute,
  } = settings
  const {
    runCommand, canonicalCwd, assertAllowedCwd, assertAllowedFile, resolveCwd, dirtyKeyFor,
    workspaceFor, baselineDir, readBaseHead, getBaseSnapshot,
  } = workspace
  const { runAgy, guardLine } = consult

  /** In-memory previous diff per root+directory, for incremental review. */
  const lastReviewedDiffs = new Map()
  /** Review metadata keyed by the result value object returned by agy_review. */
  const reviewMetaByValue = new WeakMap()
  /** Bounded repo-policy summary per task root. */
  const repoPolicies = new Map()
  /** Repo-sourced preflight commands waiting for the user's one-time confirmation (SEC-02). */
  const pendingPreflights = new Map()
  /** Latest redaction summary per task root, for the panel (SEC-01). */
  const redactions = new Map()
  /** Fallback approvals when a bare runtime double has no durable store methods. */
  const localPreflightApprovals = new Map()
  /** Finding ids already disputed, per task root (REV-03: at most one dispute). */
  const disputedFindings = new Map()

  /** Whether a first-round blocker review is high-risk enough for a second opinion. */
  function isHighRiskChange(collected, args, reviewTier) {
    const efforts = [args?.effort, reviewTier?.effort].filter(effort => typeof effort === 'string')
    // Only an explicitly strict review (the one-click strict scene uses xhigh) or a
    // sensitive path counts: the default 'high' review effort is not high-risk by itself.
    if (efforts.some(effort => ['xhigh', 'max'].includes(effort))) return true
    const parts = []
    if (Array.isArray(collected?.files)) parts.push(...collected.files.map(String))
    if (Array.isArray(collected?.untracked)) parts.push(...collected.untracked.map(String))
    if (Array.isArray(collected?.omittedFiles)) parts.push(...collected.omittedFiles.map(String))
    if (typeof collected?.diff === 'string') {
      for (const line of collected.diff.split(/\r?\n/)) {
        if (line.startsWith('diff --git ') || line.startsWith('+++ ') || line.startsWith('--- ')) parts.push(line)
      }
    }
    const text = parts.join('\n')
    if (text.length === 0) return false
    return /(?:^|[\s/"'])(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|npm-shrinkwrap\.json|Cargo\.(?:toml|lock)|go\.(?:mod|sum)|requirements[^/\s]*\.txt|pyproject\.toml|poetry\.lock|Gemfile(?:\.lock)?|composer\.(?:json|lock)|\.env[^/\s]*|Dockerfile|docker-compose[^/\s]*|(?:auth|authentication|authorization|security|migrations?|permissions?|crypto|config|configuration|settings?)(?:\.[^/\s]+)?)(?:$|[\s/"'])/i.test(text)
  }

  /** SEC-01 options for one review: Host switch plus append-only repo patterns. */
  function redactionOptionsFor(repoPolicy) {
    const policy = typeof resolveRedactionPolicy === 'function' ? resolveRedactionPolicy() : { enabled: true }
    const config = repoPolicy?.trusted === false ? undefined : repoPolicy?.config
    const compiled = compileExtraRedactionRules(config?.redactionPatterns)
    return {
      enabled: policy?.enabled !== false,
      extraRules: compiled.rules,
      warnings: compiled.warnings,
    }
  }

  function rememberRedaction(rootId, stats) {
    if (rootId === undefined) return
    const count = stats?.count ?? 0
    const omittedSecretFiles = Array.isArray(stats?.omittedSecretFiles)
      ? [...new Set(stats.omittedSecretFiles)].slice(0, 20)
      : []
    if (count === 0 && omittedSecretFiles.length === 0) {
      redactions.delete(rootId)
      return
    }
    boundedSet(redactions, rootId, {
      count,
      byType: stats?.byType ?? {},
      omittedSecretFiles,
      at: Date.now(),
    })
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
    const known = ['rubric', 'focus', 'profile', 'ignoreGlobs', 'downweightGlobs', 'preflightCommand', 'redactionPatterns']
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
    const redactionCompiled = compileExtraRedactionRules(loaded.config?.redactionPatterns)
    const redactionWarnings = redactionCompiled.warnings
    if (trusted) {
      return {
        ...loaded,
        root,
        trusted: true,
        provenance,
        warnings: [...(Array.isArray(loaded.warnings) ? loaded.warnings : []), ...redactionWarnings],
      }
    }
    return {
      ...loaded,
      root,
      trusted: false,
      provenance,
      warnings: [
        ...loaded.warnings,
        ...redactionWarnings,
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
    const preflightRootId = exec.agent === undefined ? undefined : rootIdOf(exec.agent)
    // SEC-02: a repository-supplied command runs only after the user confirms
    // this exact command hash once from the orchestration panel.
    if (preflight.source === 'repo') {
      const repoRoot = repoPolicy?.root ?? cwd
      const { key, hash } = hashPreflightCommand(repoRoot, preflight.command)
      const stored = sharedRuntimeState?.getPreflightApproval?.(key) ?? localPreflightApprovals.get(key)
      const approved = stored !== undefined && stored !== null
        && (stored.hash === undefined || stored.hash === hash)
        && (stored.command === undefined || stored.command === preflight.command)
      if (!approved) {
        if (preflightRootId !== undefined) {
          boundedSet(pendingPreflights, preflightRootId, {
            command: preflight.command,
            hash,
            key,
            repoRoot,
            requestedAt: Date.now(),
          })
          syncOrchestration(preflightRootId)
        }
        throw new Error(
          `Repository preflight command is not confirmed yet: ${preflight.command}\n`
          + 'The repository .dsh-agy.json declares this command. For safety it will not run until the user confirms it once in the orchestration panel '
          + '(remembered per repository + command hash). Ask the user to open the orchestration panel and confirm the preflight command, then call agy_review again. '
          + 'No agy_review call was made.',
        )
      }
      if (preflightRootId !== undefined) pendingPreflights.delete(preflightRootId)
    }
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
        // SEC-02: preflight never inherits DSH credentials or unrelated env.
        env: buildPreflightEnv(),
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
      const fullOutput = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n\n')
      // REV-02: parse the full output before clipping so the summary footer
      // (TAP / Jest / pytest / go test) is not lost at the tail boundary.
      const parsedEvidence = parseTestEvidence(fullOutput, { command: preflight.command, ms, exitCode })
      const clipped = clipPreflightOutput(stdout, stderr)
      const tail = clipped.text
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
      return {
        command: preflight.command,
        ms,
        tail,
        exitCode,
        source: preflight.source,
        ...(parsedEvidence.parsed === true ? { evidence: parsedEvidence } : {}),
        ...(clipped.clipped === true ? { clipped: true } : {}),
      }
    } finally {
      clearTimeout(timer)
      exec.signal?.removeEventListener('abort', forwardAbort)
    }
  }

  /**
   * Lightweight non-Git change collector so prototype folders (HTML/SVG/scripts)
   * still get diff-first reviews instead of forcing a cold-start `scope: "repo"`.
   */
  async function collectNonGitDiff(cwd, baseSnapshot, budgetUnits, options = {}) {
    const snap = await workspaceSnapshot(cwd)
    const ignoreMatchers = Array.isArray(options.ignoreMatchers) ? options.ignoreMatchers : []
    const redaction = options.redaction ?? { enabled: true, extraRules: [] }
    const redactEnabled = redaction.enabled !== false
    const changed = []
    const files = []
    const omittedSecretFiles = []
    const currentSet = new Set()
    let repoIgnored = 0

    for (const item of snap.entries) {
      if (matchesAny(ignoreMatchers, item.relPath)) {
        repoIgnored += 1
        continue
      }
      currentSet.add(item.relPath)
      const prev = baseSnapshot?.get(item.relPath)
      // SEC-01: secret-named files never have their content read; only the
      // path is reported so agy can flag the committed secret.
      if (redactEnabled && isSensitiveSecretFile(item.relPath)) {
        const marker = baseSnapshot !== undefined && prev !== undefined && prev.size === item.size && prev.mtimeMs === item.mtimeMs ? 'M' : (prev === undefined ? 'A' : 'M')
        files.push(`${marker} ${item.relPath}`)
        omittedSecretFiles.push(item.relPath)
        continue
      }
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
        redactedCount: 0,
        redactedByType: {},
        omittedSecretFiles: [],
      }
    }

    const collected = await collectUntrackedDiffs(cwd, changed, budgetUnits)
    const redacted = redactText(collected.text, { enabled: redactEnabled, extraRules: redaction.extraRules })
    return {
      empty: false,
      files,
      untracked: changed,
      omittedUntracked: collected.omitted,
      skippedNoise: snap.skippedNoise + collected.skippedNoise,
      diff: redacted.text.trimEnd(),
      stat: snap.truncated ? `Workspace snapshot capped at ${NON_GIT_MAX_FILES} files.` : '',
      commits: '',
      clipped: collected.omitted.length > 0,
      omittedFiles: collected.omitted,
      repoIgnored,
      baseLabel: baseSnapshot === undefined
        ? 'non-git workspace files'
        : 'non-git workspace changes since task start',
      redactedCount: redacted.count,
      redactedByType: redacted.byType,
      omittedSecretFiles,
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
    const redaction = options.redaction ?? { enabled: true, extraRules: [] }
    const redactEnabled = redaction.enabled !== false
    let repoIgnored = 0
    let body = diff.stdout
    if (ignoreMatchers.length > 0 && body.length > 0) {
      // Strip ignored file chunks before the budget is spent on them, so one
      // repo-declared vendored tree cannot crowd real code out of the review.
      const kept = []
      for (const chunk of splitDiffChunks(body)) {
        if (chunk.file !== undefined && matchesAny(ignoreMatchers, chunk.file)) {
          repoIgnored += 1
          continue
        }
        kept.push(chunk.chunk)
      }
      body = kept.join('')
    }
    // SEC-01: sensitive files are omitted (path only) and every remaining
    // secret occurrence is replaced before any budget is spent or prompt built.
    const omittedSecretFiles = []
    let redactedCount = 0
    const redactedByType = {}
    const addRedaction = (result) => {
      redactedCount += result.count ?? 0
      for (const [type, count] of Object.entries(result.byType ?? {})) {
        redactedByType[type] = (redactedByType[type] ?? 0) + count
      }
    }
    const redactedGit = redactDiff(body, {
      enabled: redactEnabled,
      extraRules: redaction.extraRules,
      omitSecretFiles: redactEnabled,
    })
    body = redactedGit.diff
    addRedaction(redactedGit)
    for (const path of redactedGit.omittedSecretFiles ?? []) {
      if (!omittedSecretFiles.includes(path)) omittedSecretFiles.push(path)
    }
    let noiseSkipped = 0
    const keptUntracked = untracked.filter((path) => {
      if (redactEnabled && isSensitiveSecretFile(path)) {
        if (!omittedSecretFiles.includes(path)) omittedSecretFiles.push(path)
        return false
      }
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
      if (omittedSecretFiles.length === 0) {
        return { empty: true, files: [], untracked: keptUntracked, omittedUntracked: [], skippedNoise: 0, diff: '', stat: '', commits, clipped: false, omittedFiles: [], repoIgnored, baseLabel, redactedCount, redactedByType, omittedSecretFiles }
      }
      return {
        empty: false,
        files: files.filter(line => !isUntrackedNoise(porcelainPath(line)) && !matchesAny(ignoreMatchers, porcelainPath(line))),
        untracked: keptUntracked,
        omittedUntracked: [],
        skippedNoise: noiseSkipped,
        diff: '',
        stat: '',
        commits,
        clipped: false,
        omittedFiles: [],
        repoIgnored,
        baseLabel,
        redactedCount,
        redactedByType,
        omittedSecretFiles,
      }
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
          .filter(chunk => chunk.file !== undefined && previousFiles.get(chunk.file) !== chunk.hash)
          .map(chunk => chunk.file)
    const clipped = prioritizeAndClipDiff(body, budgetUnits, promptUnits, { downweightMatchers, highPriorityFiles })
    const remainingBudget = Math.max(0, budgetUnits - promptUnits(clipped.diff))
    const untrackedResult = await collectUntrackedDiffs(cwd, keptUntracked, remainingBudget)
    const redactedUntracked = redactText(untrackedResult.text, { enabled: redactEnabled, extraRules: redaction.extraRules })
    addRedaction(redactedUntracked)
    const combined = [clipped.diff.trimEnd(), redactedUntracked.text.trimEnd()].filter(Boolean).join('\n\n')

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
      redactedCount,
      redactedByType,
      omittedSecretFiles,
    }
  }

  async function executeReview(args, exec) {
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
      let explicitProfileId
      if (args.profile !== undefined && args.profile !== null) {
        const candidate = typeof args.profile === 'string' ? args.profile.trim() : ''
        if (!isReviewProfileId(candidate)) {
          throw new Error(`unknown review profile: ${String(args.profile)}; use one of security, performance, accessibility or api-compatibility`)
        }
        explicitProfileId = candidate
      }
      const rootId = exec.agent === undefined ? undefined : rootIdOf(exec.agent)
      const gateRuntime = getGate()
      const gate = rootId === undefined ? undefined : gateRuntime.gateOf(rootId)
      // The directory's own review state (V1.1.1-FIX-06): its round count,
      // cycle and previous findings belong to this directory, not to the task.
      const dirKey = rootId === undefined ? undefined : await dirtyKeyFor(cwd, workspaceFor(exec))
      const dirState = gate === undefined || dirKey === undefined ? undefined : gateRuntime.dirStateOf(gate, dirKey)
      // The baseline is keyed by the checkout, not by this directory
      // (V1-FIX-01), so a review of a subdirectory still sees the commits the
      // task made at the repository root.
      const baseline = rootId === undefined ? undefined : await baselineDir(cwd)
      const baseHead = rootId === undefined ? undefined : readBaseHead(rootId, baseline, cwd)
      const baseSnapshot = rootId === undefined ? undefined : workspace.getBaseSnapshot(rootId, baseline, cwd)

      const disputesRequest = normalizeDisputeRequests(args.disputes)
      const priorFindings = Array.isArray(dirState?.findings)
        ? dirState.findings
        : (Array.isArray(gate?.findings) ? gate.findings : [])
      if (disputesRequest.length > 0) {
        const historical = new Set(disputedFindings.get(rootId) ?? [])
        const recordedReviews = rootId === undefined ? undefined : sharedRuntimeState?.getRecord?.(rootId)?.reviews
        if (Array.isArray(recordedReviews)) {
          for (const reviewEntry of recordedReviews) {
            if (Array.isArray(reviewEntry?.disputedFindingIds)) {
              for (const id of reviewEntry.disputedFindingIds) {
                if (typeof id === 'string') historical.add(id)
              }
            }
            if (Array.isArray(reviewEntry?.withdrawnFindings)) {
              for (const finding of reviewEntry.withdrawnFindings) {
                if (typeof finding?.findingId === 'string') historical.add(finding.findingId)
              }
            }
          }
        }
        for (const request of disputesRequest) {
          if (historical.has(request.findingId)) {
            throw new Error(`finding ${request.findingId} has already been disputed; a finding may only be disputed once`)
          }
        }
        for (const request of disputesRequest) {
          if (!priorFindings.some(finding => finding?.findingId === request.findingId)) {
            throw new Error(`cannot dispute finding ${request.findingId}: it is not one of the current review findings`)
          }
        }
      }

      // Repository policy (FEAT-04). Loaded before the diff so its ignore and
      // downweight globs can shape collection, and dropped when the change
      // touches the file itself.
      const repoPolicy = await loadReviewRepoPolicy(cwd, baseHead, exec)
      const repoConfig = repoPolicy?.trusted === false ? undefined : repoPolicy?.config
      const repoProfileId = typeof repoConfig?.profile === 'string' && isReviewProfileId(repoConfig.profile)
        ? repoConfig.profile
        : undefined
      const selectedProfileId = explicitProfileId ?? repoProfileId
      const selectedProfile = selectedProfileId === undefined ? undefined : getReviewProfile(selectedProfileId)
      const mergedProfile = mergeReviewProfile({
        profileId: selectedProfileId,
        repoFocus: repoConfig?.focus,
        repoRubric: repoConfig?.rubric,
      })
      const redaction = redactionOptionsFor(repoPolicy)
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
      const omittedArtifacts = []
      let artifactRedactionCount = 0
      const artifactRedactedByType = {}
      for (const rawPath of Array.isArray(args.artifacts) ? args.artifacts : []) {
        if (typeof rawPath !== 'string' || rawPath.trim().length === 0) continue
        const requested = rawPath.trim()
        const item = await assertAllowedFile(requested, cwd, exec)
        // SEC-01: never hand agy a secret-named artifact or one whose small text
        // contains detected credentials; report the path/count only.
        if (redaction.enabled && (isSensitiveSecretFile(item.path ?? requested) || isSensitiveSecretFile(requested))) {
          omittedArtifacts.push(requested)
          continue
        }
        if (redaction.enabled && item.missing !== true && typeof item.path === 'string') {
          try {
            // Bound the read before loading the file: only small text artifacts
            // are worth scanning for credentials.
            const info = await stat(item.path)
            if (info.isFile() && info.size <= MAX_ARTIFACT_SCAN_CHARS) {
              const content = await readFile(item.path, 'utf8')
              if (!content.includes('\0')) {
                const scanned = redactArtifactText(content, requested, redaction)
                if (scanned.omitted === true || scanned.count > 0) {
                  artifactRedactionCount += scanned.count ?? 0
                  for (const [type, count] of Object.entries(scanned.byType ?? {})) {
                    artifactRedactedByType[type] = (artifactRedactedByType[type] ?? 0) + count
                  }
                  omittedArtifacts.push(requested)
                  continue
                }
              }
            }
          } catch {
            // Unreadable or binary artifacts are passed as paths as before; the
            // file-name policy above still keeps secret-named ones out.
          }
        }
        resolvedArtifacts.push(item)
      }

      // The local gate in front of the review. It runs here — before a single
      // diff is collected or an agy process is launched — so a broken build
      // costs seconds instead of a full review round, and a passing one becomes
      // evidence the model did not have to take on the caller's word.
      const preflight = await runPreflight(cwd, exec, repoPolicy)

      const repoFocus = mergedProfile.focus.length > 0
        ? mergedProfile.focus.join(', ')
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
      let extraRedactedCount = 0
      const extraRedactedByType = {}
      const redactForPrompt = (value) => {
        if (typeof value !== 'string' || value.length === 0) return value
        if (redaction.enabled !== true) return value
        const result = redactText(value, { enabled: true, extraRules: redaction.extraRules })
        extraRedactedCount += result.count
        for (const [type, count] of Object.entries(result.byType)) {
          extraRedactedByType[type] = (extraRedactedByType[type] ?? 0) + count
        }
        return result.text
      }
      const work = typeof args.work === 'string' && args.work.trim().length > 0
        ? redactForPrompt(args.work.trim())
        : undefined
      const requirements = args.requirements === undefined ? undefined : redactForPrompt(String(args.requirements))
      const evidence = args.evidence === undefined ? undefined : redactForPrompt(String(args.evidence))
      const preflightTail = preflight === undefined ? undefined : redactForPrompt(preflight.tail)
      const latestPlan = rootId === undefined ? undefined : sharedRuntimeState?.getRecord?.(rootId)?.plan
      const planAcceptance = Array.isArray(latestPlan?.acceptance)
        ? latestPlan.acceptance
            .filter(item => item !== null && typeof item === 'object'
              && typeof item.id === 'string' && item.id.trim().length > 0
              && typeof item.criterion === 'string' && item.criterion.trim().length > 0)
            .map(item => ({ id: item.id.trim(), criterion: item.criterion.trim() }))
        : []
      // REV-07: the grading rules / verdict contract live in one protected
      // section that `budgetReviewTail` never clips. Every other section has an
      // independent cap, so oversized evidence or findings cannot push it out.
      const gradingRulesText = [
        `Weigh hardest: ${focus}.`,
        '',
        'Report only defects you can point at: wrong behaviour, missed cases, broken callers, unclear error handling, missing or inadequate tests, and anything that does not meet the requirement. Do not restate the work back.',
        '',
        'Judge the work against the requirement as stated, not against what you would have designed. A limitation the requirement never asked about is at most a minor note; never a blocker or major. When the requirement sets no contract for a case, say the case is uncovered rather than treating your assumed contract as broken.',
        'Blockers and major findings must be things that make the delivered work wrong, unsafe, or incomplete for what was asked.',
        'The verdict is "pass" when nothing at blocker or major severity remains; minor notes and nits may accompany a pass.',
      ].join('\n')
      const tailSectionsBase = [
        work === undefined ? undefined : { id: 'work', text: `What the author says they did: ${work}` },
        requirements === undefined ? undefined : { id: 'requirements', text: `Must satisfy: ${requirements}` },
        evidence === undefined ? undefined : { id: 'evidence', text: `How they verified it: ${evidence}` },
        preflight === undefined
          ? undefined
          : {
              id: 'preflight',
              text: [
                `The plugin itself already ran this project's preflight command before sending this review (exit 0, ${preflight.ms}ms):`,
                `  $ ${preflight.command}`,
                preflight.evidence?.parsed === true && typeof preflight.evidence.summary === 'string'
                  ? `Structured preflight evidence: ${preflight.evidence.summary}`
                  : undefined,
                preflightTail.length === 0 ? '  (no output)' : preflightTail,
                'Treat that command as genuinely passing rather than merely claimed.',
              ].filter(line => line !== undefined).join('\n'),
            },
        Array.isArray(repoConfig?.rubric) && repoConfig.rubric.length > 0
          ? { id: 'rubric', text: ['Repository review rules (from .dsh-agy.json):', ...repoConfig.rubric.map(rule => `  - ${rule}`)].join('\n') }
          : undefined,
        selectedProfile === undefined
          ? undefined
          : {
              id: 'reviewProfile',
              text: [
                `Review rubric (profile: ${selectedProfile.id}${selectedProfile.label ? ` — ${selectedProfile.label}` : ''}):`,
                ...selectedProfile.focus.length === 0
                  ? []
                  : ['Profile focus:', ...selectedProfile.focus.map(item => `  - ${item}`)],
                ...selectedProfile.rubric.length === 0
                  ? []
                  : ['Profile review rules:', ...selectedProfile.rubric.map(item => `  - ${item}`)],
              ].join('\n'),
            },
        Array.isArray(repoPolicy?.warnings) && repoPolicy.warnings.length > 0
          ? { id: 'repoNotices', text: ['Repository configuration notices:', ...repoPolicy.warnings.map(warning => `  - ${warning}`)].join('\n') }
          : undefined,
        planAcceptance.length === 0
          ? undefined
          : {
              id: 'acceptance',
              text: [
                'Latest structured plan acceptance criteria (return a status for each criterion: met, unmet or uncovered):',
                ...planAcceptance.map(item => `  - [${item.id}] ${item.criterion}`),
              ].join('\n'),
            },
        disputesRequest.length === 0
          ? undefined
          : {
              id: 'disputes',
              text: [
                'The author disputes these findings and asks for a ruling on each (withdraw or uphold):',
                ...disputesRequest.map(request => {
                  const finding = priorFindings.find(item => item?.findingId === request.findingId)
                  const where = typeof finding?.file === 'string' && finding.file.length > 0
                    ? ` (${finding.file}${finding.line === undefined ? '' : `:${finding.line}`})`
                    : ''
                  const problem = typeof finding?.problem === 'string' ? redactForPrompt(finding.problem) : ''
                  const reason = redactForPrompt(String(request.reason))
                  return `  - ${request.findingId} [${finding?.severity ?? 'finding'}] ${problem}${where} — reason: ${reason}`
                }),
              ].join('\n'),
            },
        visualLines.length > 0 ? { id: 'visual', text: visualLines.join('\n') } : undefined,
        // Incremental review: re-litigating findings already reported wastes a
        // full call. Ask about what remains instead.
        dirState !== undefined && dirState.findings !== undefined && dirState.rounds > 0
          ? {
              id: 'previousFindings',
              text: [
                'A previous review already reported these. Check each against the code above and only repeat the ones that still stand:',
                ...dirState.findings.map(finding => `  - ${typeof finding.findingId === 'string' && finding.findingId.length > 0 ? `${finding.findingId} ` : ''}[${finding.severity}] ${finding.problem}${finding.file === undefined ? '' : ` (${finding.file})`}`),
              ].join('\n'),
            }
          : undefined,
      ].filter(Boolean)

      const budgetCeiling = consult.isStdinPromptSupported() ? stdinPromptLimit : argvPromptLimit
      const tailBudget = Math.max(2_000, budgetCeiling - 4_096)
      const preliminaryTail = budgetReviewTail([
        ...tailSectionsBase,
        { id: 'spacer', text: '' },
        { id: 'gradingRules', text: gradingRulesText, protected: true },
      ], tailBudget).tail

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
        preliminaryTail,
      ].join('\n')
      const nonDiffUnits = promptUnits(nonDiffProbe) - promptUnits('DIFF')
      // The room left in this call's prompt, on whichever transport is active.
      // `diffMaxBytes` still caps the diff itself: stdin removes the OS argv
      // ceiling, and without the cap a large change would send the whole budget
      // (up to 1 MB) to agy in a single review.
      const diffBudget = Math.min(diffBudgetUnits, Math.max(1024, budgetCeiling - nonDiffUnits - 512))

      // A diff is ground truth; a description is not. Collect one unless the
      // caller explicitly asks agy to explore the checkout instead.
      const wanted = args.scope ?? 'diff'
      const largeDiffMode = typeof resolveLargeDiffMode === 'function' ? resolveLargeDiffMode() : 'chunked'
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
      // REV-01: in chunked mode collect the complete diff first (up to the git
      // collector's 8 MB ceiling) so every file can be partitioned; strict mode
      // keeps collecting only up to the single-call budget.
      const collectBudget = largeDiffMode === 'chunked' ? Math.max(diffBudget, 8 * 1024 * 1024) : diffBudget
      const collected = wanted === 'diff'
        ? await collectDiff(cwd, exec, baseHead, collectBudget, baseSnapshot, {
            ignoreMatchers,
            downweightMatchers,
            previousFiles: previousReview?.files,
            redaction,
          })
        : undefined
      if (wanted === 'diff' && collected === undefined) {
        throw new Error('agy_review could not collect the working-tree diff (`git diff` exited non-zero). Retry, or call agy_review with scope: "repo" to let agy inspect the checkout itself.')
      }
      const scope = collected !== undefined && !collected.empty ? 'diff' : 'repo'
      if (rootId !== undefined && typeof collected?.repoIgnored === 'number' && collected.repoIgnored > 0) {
        boundedSet(repoPolicies, rootId, {
          ...(repoPolicies.get(rootId) ?? describeRepoPolicy(repoPolicy)),
          ignoredPaths: collected.repoIgnored,
        })
        syncOrchestration(rootId)
      }

      if (wanted !== 'repo' && scope === 'repo' && work === undefined && resolvedScreenshots.length === 0 && resolvedArtifacts.length === 0) {
        throw new Error('No working-tree diff was found and no `work` description was given. Describe what changed, or set scope "repo" to let agy explore.')
      }

      const fullChunks = scope === 'diff' ? splitDiffChunks(collected.diff) : []
      const chunked = largeDiffMode === 'chunked' && scope === 'diff'
        && (promptUnits(collected.diff) > diffBudget || collected.clipped === true)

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

      let partition
      let costEstimate
      if (chunked) {
        // REV-01: partition the complete diff by directory/module into bounded
        // slices. Any omitted file or clipped single hunk still makes the
        // review partial; the gate never treats a slice as the whole change.
        // Measure the chunk wrapper/context overhead and keep each chunk inside
        // both the active transport ceiling and the diff budget (including the
        // smaller argv fallback, in which chunk calls have no prompt rebuild).
        const chunkTransportCeiling = Math.min(budgetCeiling, argvPromptLimit)
        const chunkProbe = buildChunkPrompt(
          { id: 'chunk-1', label: 'probe', files: ['(probe)'], diff: '' },
          { totalFiles: fullChunks.length, coveredFiles: [], omittedFiles: [], chunkCount: 1 },
          preliminaryTail,
        )
        const chunkPromptOverhead = promptUnits(chunkProbe)
        // The final tail (with incremental/redaction notes) may grow beyond the
        // preliminary tail, but is capped by tailBudget and the chunk context
        // clip; reserve exactly that possible growth plus a small wrapper margin.
        const tailGrowthReserve = Math.max(0, Math.min(tailBudget, 16_000) - Math.min(promptUnits(preliminaryTail), 16_000))
        const chunkPromptRoom = Math.max(0, chunkTransportCeiling - chunkPromptOverhead - tailGrowthReserve - 256)
        let chunkBudget = Math.max(128, Math.min(diffBudget, 96_000, chunkPromptRoom))
        partition = partitionDiffChunks(fullChunks, chunkBudget, { maxChunks: 24 })
        // The packed file list can add prompt weight beyond the empty probe;
        // measure each slice's wrapper once and repartition tighter if any
        // slice would exceed the active transport ceiling.
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const maxOverhead = partition.chunks.reduce((max, chunk) => {
            const overhead = promptUnits(buildChunkPrompt(
              { ...chunk, diff: '' },
              partition.coverageManifest,
              preliminaryTail,
            ))
            return Math.max(max, overhead)
          }, chunkPromptOverhead)
          const safeDiffRoom = chunkTransportCeiling - maxOverhead - tailGrowthReserve - 64
          const over = partition.chunks.some(chunk => chunk.units > safeDiffRoom)
          if (!over) break
          const nextBudget = Math.max(128, Math.min(chunkBudget, safeDiffRoom))
          if (nextBudget >= chunkBudget) break
          chunkBudget = nextBudget
          partition = partitionDiffChunks(fullChunks, chunkBudget, { maxChunks: 24 })
        }
        const coverage = partition.coverageManifest
        const partitionPartial = coverage.omittedFiles.length > 0 || partition.chunks.some(chunk => chunk.partial === true)
        if (partitionPartial) {
          for (const file of coverage.omittedFiles) {
            if (!omittedFiles.includes(file)) omittedFiles.push(file)
          }
          for (const chunk of partition.chunks) {
            if (chunk.partial !== true) continue
            for (const file of chunk.files) {
              if (!omittedFiles.includes(file)) omittedFiles.push(file)
            }
          }
          omittedRelevant = omittedFiles.filter(file => !LOW_PRIORITY_DIFF_RE.test(String(file).replace(/\s+\([^()]*\)$/, '')))
          hasOmissions = true
          partialReview = omittedRelevant.length > 0 || omittedFiles.length === 0
        }
        costEstimate = estimateChunkedReviewCost(partition, {
          spend: rootId === undefined ? undefined : consult.getSpend(rootId),
          limits: typeof resolveGuardrails === 'function' ? resolveGuardrails() : {},
        })
      }

      // FEAT-08: opt-in adaptive routing. Only a first-round, diff-scoped,
      // unsupported-by-explicit-choice change is eligible; the tier switches,
      // the schema and the gate all still apply. A chunked review always stays
      // on the review tier.
      const reviewPolicy = resolveReviewPolicy()
      const adaptiveAllowed = reviewPolicy.adaptiveReview === true
        && !chunked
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
      // of the same acceptance cycle. A clipped or partial round (or one whose
      // predecessor was incomplete) never claims reverted/unchanged for files
      // it did not actually compare.
      let incremental
      if (scope === 'diff' && previousReview !== undefined && previousReview.incomplete !== true) {
        const shownChunks = chunked ? fullChunks : splitDiffChunks(collected.diff)
        // REV-07: a clipped/partial collection must not compare a subset of
        // files and call the missing ones "reverted" or "unchanged". Chunked
        // mode can compare the complete chunk set; if collection itself was
        // clipped, suppress incremental wording entirely.
        const incompleteCollection = collected.clipped === true || partialReview
        incremental = compareDiffSince(shownChunks, previousReview.files, chunked
          ? (incompleteCollection ? { clipped: true } : { allChunks: fullChunks })
          : { clipped: incompleteCollection })
        if (incremental.suppressed === true) incremental = undefined
      }
      const incrementalSection = incremental === undefined
        ? undefined
        : {
            id: 'incremental',
            text: [
              `Compared with the previous review of this acceptance cycle (round ${previousReview.round}):`,
              incremental.changed.length === 0
                ? '  No file changed since that review; re-check only what is still broken.'
                : `  Changed since then: ${incremental.changed.join(', ')}`,
              ...incremental.unchanged.length > 0
                ? [`  Unchanged since then (already judged; do not re-litigate): ${incremental.unchanged.join(', ')}`]
                : [],
              ...incremental.reverted.length > 0 ? [`  No longer present: ${incremental.reverted.join(', ')}`] : [],
              'Judge the changed files against the whole requirement; call out anything the earlier round missed.',
            ].join('\n'),
          }

      const totalRedacted = (collected?.redactedCount ?? 0) + artifactRedactionCount + extraRedactedCount
      const redactedByType = {}
      for (const source of [collected?.redactedByType, artifactRedactedByType, extraRedactedByType]) {
        for (const [type, count] of Object.entries(source ?? {})) {
          if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
            redactedByType[type] = (redactedByType[type] ?? 0) + count
          }
        }
      }
      const omittedSecretFiles = [...new Set([...(collected?.omittedSecretFiles ?? []), ...omittedArtifacts])]
      rememberRedaction(rootId, { count: totalRedacted, byType: redactedByType, omittedSecretFiles })
      if (rootId !== undefined && (totalRedacted > 0 || omittedSecretFiles.length > 0)) syncOrchestration(rootId)
      const redactionNotice = totalRedacted > 0 || omittedSecretFiles.length > 0
        ? [
            `Secret redaction (SEC-01): ${totalRedacted} secret occurrence(s) were replaced with [REDACTED:<TYPE>] before sending this review.`,
            omittedSecretFiles.length > 0
              ? `Sensitive files omitted from the diff/artifacts (path only): ${omittedSecretFiles.slice(0, 20).join(', ')}${omittedSecretFiles.length > 20 ? ', …' : ''}`
              : undefined,
            'Treat any committed or exposed secret as a blocker even though the raw value is redacted.',
          ].filter(Boolean).join('\n')
        : undefined
      const tailSections = [
        ...(incrementalSection === undefined ? [] : [incrementalSection, { id: 'spacer', text: '' }]),
        ...tailSectionsBase,
        ...(redactionNotice === undefined ? [] : [{ id: 'redaction', text: redactionNotice, budget: 2_000 }]),
        { id: 'spacer', text: '' },
        { id: 'gradingRules', text: gradingRulesText, protected: true },
      ]
      const tailBudgeted = budgetReviewTail(tailSections, tailBudget)
      const tail = tailBudgeted.tail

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
      } else if (wanted === 'repo') {
        baseLines.push('The caller explicitly requested a repository-wide review (scope: "repo"). Inspect the repository yourself, including the current working-tree changes and relevant callers, and do not assume the written description is accurate.')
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

      let result
      let structured
      let chunksMeta
      let reduceError
      if (chunked) {
        // REV-01 map-reduce: one review-tier call per slice, bounded by the
        // task's subagent concurrency budget, then one lightweight reducer.
        const startedChunkedAt = Date.now()
        const maxChildren = delegation?.effectiveDelegationBudget?.(rootId)?.maxChildren
        const concurrency = Math.max(1, Math.min(4, Number.isFinite(maxChildren) ? Math.trunc(maxChildren) : 2))
        const chunkResults = await runBoundedPool(partition.chunks, concurrency, async (chunk) => {
          const startedAt = Date.now()
          try {
            const response = await runAgy(args, exec, {
              purpose: 'review',
              mode: 'review',
              schema: REVIEW_SCHEMA,
              prompt: buildChunkPrompt(chunk, partition.coverageManifest, tail),
              stateless: true,
            })
            return {
              id: chunk.id,
              label: chunk.label,
              files: chunk.files,
              ...(chunk.partial === true ? { partial: true } : {}),
              ...(response.structured === undefined
                ? { invalid: true, error: 'agy did not return a structured verdict' }
                : { structured: response.structured }),
              ms: response.durationMs ?? Math.max(0, Date.now() - startedAt),
              ...(response.model === undefined ? {} : { model: response.model }),
              ...(response.effort === undefined ? {} : { effort: response.effort }),
              ...(response.tokens === undefined ? {} : { tokens: response.tokens }),
              ...(response.cost === undefined ? {} : { cost: response.cost }),
            }
          } catch (error) {
            return {
              id: chunk.id,
              label: chunk.label,
              files: chunk.files,
              ...(chunk.partial === true ? { partial: true } : {}),
              error: String(error?.message ?? error),
              ms: Math.max(0, Date.now() - startedAt),
            }
          }
        })
        let reduceResponse
        try {
          reduceResponse = await runAgy(args, exec, {
            purpose: 'review',
            mode: 'review',
            schema: REVIEW_SCHEMA,
            prompt: buildReducePrompt(chunkResults, partition.coverageManifest, tail, {
              maxUnits: Math.min(budgetCeiling, argvPromptLimit),
            }),
            stateless: true,
          })
        } catch (error) {
          reduceError = String(error?.message ?? error)
        }
        // A missing or malformed reducer answer must fail closed; an all-pass
        // chunk set with no reducer cannot silently pass the whole review.
        const reduceStructured = reduceResponse?.structured ?? { verdict: 'invalid', summary: '', findings: [] }
        const merged = mergeChunkResults(chunkResults, reduceStructured)
        structured = validateStructuredReview({
          verdict: merged.verdict,
          summary: merged.summary,
          findings: merged.findings,
          ...reduceStructured.acceptance === undefined ? {} : { acceptance: reduceStructured.acceptance },
          ...reduceStructured.disputes === undefined ? {} : { disputes: reduceStructured.disputes },
        })
        chunksMeta = merged.chunks
        const sumTokens = (list) => {
          let total
          for (const tokens of list) {
            if (tokens === undefined || tokens === null) continue
            if (total === undefined) total = { input: 0, output: 0, cached: 0, thinking: 0 }
            total.input += tokens.input ?? 0
            total.output += tokens.output ?? 0
            total.cached += tokens.cached ?? 0
            total.thinking += tokens.thinking ?? 0
          }
          return total
        }
        const aggregateTokens = sumTokens([...chunkResults.map(item => item.tokens), reduceResponse?.tokens])
        const fallbackModel = chunkResults.find(item => typeof item.model === 'string')?.model
        const fallbackEffort = chunkResults.find(item => typeof item.effort === 'string')?.effort
        result = {
          structured,
          plain: '',
          model: reduceResponse?.model ?? fallbackModel,
          effort: reduceResponse?.effort ?? fallbackEffort,
          tokens: aggregateTokens,
          cost: [reduceResponse?.cost, ...chunkResults.map(item => item.cost)].filter(Boolean).join('\n') || undefined,
          durationMs: Math.max(0, Date.now() - startedChunkedAt),
        }
      } else {
        result = await runAgy(args, exec, {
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
        // V1.1.1-FIX-01: the shape is checked before any verdict is derived, so a
        // malformed answer fails the call instead of opening the gate.
        structured = validateStructuredReview(result.structured)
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

      const syntheticFindingIds = new Set()
      let findings = (Array.isArray(structured.findings) ? structured.findings : []).map((finding) => {
        if (typeof finding.findingId === 'string' && finding.findingId.length > 0) {
          return { ...finding, findingId: finding.findingId }
        }
        const synthetic = findingIdOf(finding)
        syntheticFindingIds.add(synthetic)
        return { ...finding, findingId: synthetic }
      })
      const withdrawnFindings = []
      const disputesResult = []
      if (disputesRequest.length > 0) {
        const decisions = Array.isArray(structured.disputes) ? structured.disputes : []
        for (const request of disputesRequest) {
          const decision = decisions.find(item => item.findingId === request.findingId)
          // Fail closed: an unruled dispute stays upheld (blocking) rather than
          // silently withdrawing a finding the reviewer did not retract.
          const ruling = decision?.ruling === 'withdraw' ? 'withdraw' : 'uphold'
          const reason = typeof decision?.reason === 'string' && decision.reason.length > 0
            ? decision.reason
            : request.reason
          disputesResult.push({ findingId: request.findingId, ruling, reason })
          const prior = priorFindings.find(item => item?.findingId === request.findingId)
          if (ruling === 'withdraw') {
            const currentIndex = findings.findIndex(item => item.findingId === request.findingId)
            const currentFinding = currentIndex >= 0 ? findings[currentIndex] : undefined
            if (currentIndex >= 0) findings.splice(currentIndex, 1)
            withdrawnFindings.push({
              ...(prior ?? {}),
              ...(currentFinding ?? {}),
              findingId: request.findingId,
              reason,
            })
          } else {
            const index = findings.findIndex(item => item.findingId === request.findingId)
            if (index >= 0) findings[index] = { ...findings[index], disputeStatus: 'upheld' }
            else if (prior !== undefined) findings.push({ ...prior, disputeStatus: 'upheld' })
          }
        }
        if (rootId !== undefined) {
          let disputed = disputedFindings.get(rootId)
          if (disputed === undefined) {
            disputed = new Set()
          }
          for (const request of disputesRequest) disputed.add(request.findingId)
          boundedSet(disputedFindings, rootId, disputed)
        }
      }
      let acceptance
      if (planAcceptance.length > 0) {
        const returned = new Map()
        if (Array.isArray(structured.acceptance)) {
          for (const item of structured.acceptance) {
            if (item !== null && typeof item === 'object' && typeof item.id === 'string') returned.set(item.id, item)
          }
        }
        acceptance = planAcceptance.map((planItem) => {
          const observed = returned.get(planItem.id)
          const status = observed?.status === 'met' || observed?.status === 'unmet' || observed?.status === 'uncovered'
            ? observed.status
            : 'uncovered'
          return { id: planItem.id, criterion: planItem.criterion, status }
        })
        for (const item of acceptance) {
          if (item.status !== 'unmet') continue
          const problem = `Acceptance criterion not met [${item.id}]: ${item.criterion}`
          if (findings.some(finding => finding.severity === 'major' && finding.problem === problem)) continue
          const synthesized = {
            severity: 'major',
            problem,
            fix: `Satisfy the acceptance criterion: ${item.criterion}`,
          }
          synthesized.findingId = findingIdOf(synthesized)
          findings.push(synthesized)
        }
      }

      let secondOpinionSummary
      const reviewTier = typeof resolveTierRoute === 'function' ? resolveTierRoute(rootId, 'review') : {}
      const blockerFindings = findings.filter(finding => finding.severity === 'blocker')
      if (reviewPolicy.secondOpinion === true
        && blockerFindings.length > 0
        && (dirState?.rounds ?? 0) === 0
        && isHighRiskChange(collected, args, reviewTier)) {
        const configuredSecondModel = typeof reviewPolicy.secondOpinionModel === 'string'
          ? reviewPolicy.secondOpinionModel.trim()
          : ''
        const secondArgs = {
          ...args,
          ...configuredSecondModel.length > 0 ? { model: configuredSecondModel } : {},
        }
        const secondPrompt = [
          'You are a second-opinion reviewer checking only these blocker findings from another reviewer\'s first-round agy_review. Do not re-review the whole change.',
          'For each finding id below, decide whether the blocker is confirmed (ruling: "confirm") or contested (ruling: "dissent"), with a short reason.',
          '',
          'Blocker findings:',
          ...blockerFindings.map((finding) => {
            const where = typeof finding.file === 'string' && finding.file.length > 0
              ? `${finding.file}${finding.line === undefined ? '' : `:${finding.line}`}`
              : '(unknown file)'
            return `- findingId: ${finding.findingId}\n  file: ${where}\n  problem: ${String(finding.problem ?? '').replace(/\s+/g, ' ')}\n  fix: ${typeof finding.fix === 'string' ? finding.fix.replace(/\s+/g, ' ') : '(none)'}`
          }),
          '',
          'Return JSON: { "decisions": [{ "findingId": "...", "ruling": "confirm" | "dissent", "reason": "..." }] }',
        ].join('\n')
        try {
          const secondResponse = await runAgy(secondArgs, exec, {
            purpose: 'review',
            mode: 'second-opinion',
            schema: SECOND_OPINION_SCHEMA,
            prompt: secondPrompt,
            stateless: true,
          })
          const rawDecisions = Array.isArray(secondResponse.structured?.decisions)
            ? secondResponse.structured.decisions
            : []
          const decisions = []
          for (const [index, raw] of rawDecisions.entries()) {
            if (raw === null || typeof raw !== 'object') continue
            let findingId = typeof raw.findingId === 'string' && raw.findingId.length > 0
              ? raw.findingId
              : undefined
            if (findingId === undefined && rawDecisions.length === blockerFindings.length) {
              findingId = blockerFindings[index]?.findingId
            }
            if (typeof findingId !== 'string' || findingId.length === 0) continue
            decisions.push({
              findingId,
              ruling: raw.ruling === 'dissent' ? 'dissent' : 'confirm',
              reason: typeof raw.reason === 'string' ? raw.reason : '',
            })
          }
          if (decisions.length === 0) throw new Error('second opinion returned no decisions')
          let confirmed = 0
          let dissent = 0
          const dissentReasons = []
          for (const blocker of blockerFindings) {
            const decision = decisions.find(item => item.findingId === blocker.findingId)
            const index = findings.findIndex(item => item.findingId === blocker.findingId)
            if (decision === undefined) {
              confirmed += 1
              continue
            }
            const secondModel = secondResponse.model ?? (configuredSecondModel.length > 0 ? configuredSecondModel : reviewTier?.model)
            if (decision.ruling === 'dissent') {
              dissent += 1
              if (decision.reason.length > 0) dissentReasons.push(decision.reason)
              if (index >= 0) {
                findings[index] = {
                  ...findings[index],
                  severity: 'major',
                  originalSeverity: findings[index].originalSeverity ?? findings[index].severity,
                  secondOpinion: {
                    ruling: 'dissent',
                    ...decision.reason.length > 0 ? { reason: decision.reason } : {},
                    model: secondModel ?? '',
                  },
                }
              }
            } else {
              confirmed += 1
              if (index >= 0) {
                findings[index] = {
                  ...findings[index],
                  secondOpinion: {
                    ruling: 'confirm',
                    ...decision.reason.length > 0 ? { reason: decision.reason } : {},
                    model: secondModel ?? '',
                  },
                }
              }
            }
          }
          const secondModel = secondResponse.model ?? (configuredSecondModel.length > 0 ? configuredSecondModel : reviewTier?.model)
          const secondEffort = secondResponse.effort ?? secondArgs.effort ?? reviewTier?.effort ?? ''
          secondOpinionSummary = {
            model: secondModel ?? '',
            effort: secondEffort,
            status: dissent > 0 ? 'dissent' : 'agreed',
            checked: blockerFindings.length,
            confirmed,
            dissent,
            reason: dissent > 0
              ? (dissentReasons.join('; ') || `${dissent} of ${blockerFindings.length} blocker(s) contested`)
              : `${confirmed} blocker(s) confirmed`,
          }
          if (typeof secondResponse.cost === 'string' && secondResponse.cost.length > 0) {
            result = { ...result, cost: secondResponse.cost }
          }
        } catch (error) {
          secondOpinionSummary = {
            model: configuredSecondModel.length > 0 ? configuredSecondModel : (reviewTier?.model ?? ''),
            effort: reviewTier?.effort ?? '',
            status: 'error',
            checked: blockerFindings.length,
            confirmed: 0,
            dissent: 0,
            reason: String(error?.message ?? error).slice(0, 400),
          }
        }
      }

      const effectiveStructured = {
        ...structured,
        findings,
        ...acceptance === undefined ? {} : { acceptance },
      }
      if (withdrawnFindings.length > 0 && findings.length === 0 && effectiveStructured.verdict === 'fail') {
        effectiveStructured.verdict = 'pass'
      }
      const verdict = resolveVerdict(effectiveStructured)
      // Passing reviews keep their historical shape: generated ids exist only
      // to track blocking findings through disputes/second opinion/gate state.
      if (verdict !== 'fail') {
        findings = findings.map((finding) => {
          if (typeof finding.findingId === 'string' && syntheticFindingIds.has(finding.findingId)) {
            const { findingId: _synthetic, ...rest } = finding
            return rest
          }
          return finding
        })
      }
      const summary = structured.summary
      const round = dirState === undefined ? 1 : dirState.rounds + 1
      const cycle = dirState === undefined ? 1 : (typeof dirState.cycle === 'number' && dirState.cycle >= 1 ? dirState.cycle : 1)
      const review = {
        verdict,
        summary,
        findings,
        ...selectedProfileId === undefined ? {} : { profile: selectedProfileId },
        ...acceptance === undefined ? {} : { acceptance },
        ...withdrawnFindings.length === 0 ? {} : { withdrawnFindings },
        ...secondOpinionSummary === undefined ? {} : { secondOpinion: secondOpinionSummary },
      }

      // Gate state and the panel's review trail are settled together by the
      // `tools/execute` middleware (`settleReview`, V1.1.1-FIX-06), which knows
      // whether this directory changed while the review was in flight. The tool
      // only hands it the metadata it needs through `reviewMetaByValue`.

      // The next round in this cycle compares against exactly what this call
      // sent; a pass clears the cycle's baseline because the accepted state is
      // the new baseline (advanceBase already moved HEAD). An incomplete round
      // is marked so the next one suppresses incremental wording instead of
      // reporting false reverted/unchanged files.
      if (scope === 'diff' && reviewKey !== undefined) {
        if (verdict === 'fail' || partialReview) {
          boundedSet(lastReviewedDiffs, reviewKey, {
            cycle,
            round,
            files: diffFileDigests(collected.diff),
            incomplete: collected.clipped === true || partialReview || promptClipped,
          })
        } else lastReviewedDiffs.delete(reviewKey)
      }

      const preflightLine = preflightSummary(preflight)
      const guard = rootId === undefined ? undefined : guardLine(rootId)
      const costText = [result.cost, guard, costEstimate?.warning].filter(Boolean).join('\n') || undefined
      const redactionLine = totalRedacted > 0 || omittedSecretFiles.length > 0
        ? `Redaction: ${totalRedacted} secret occurrence(s) replaced; ${omittedSecretFiles.length} sensitive file(s) omitted (path only)${omittedSecretFiles.length > 0 ? `: ${omittedSecretFiles.slice(0, 20).join(', ')}` : ''}.`
        : undefined
      const chunkLines = chunksMeta === undefined
        ? undefined
        : [
            `Chunked review (${chunksMeta.length} chunk(s), ${costEstimate.estimatedCalls} call(s) including reduce):`,
            ...chunksMeta.map(chunk => `- ${chunk.id} ${chunk.label}: ${chunk.verdict} · ${Math.round(chunk.ms ?? 0)}ms · ${chunk.findingsCount} finding(s)${chunk.error === undefined ? '' : ' · error'}${chunk.invalid === true ? ' · invalid' : ''}`),
          ].join('\n')
      const estimateLine = costEstimate === undefined
        ? undefined
        : `Cost estimate: ~${costEstimate.estimatedCalls} call(s), ~${costEstimate.estimatedInputTokens} input tokens${costEstimate.wouldExceedSoftLimit ? ' · exceeds soft limit (warn only)' : ''}.`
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
        ...selectedProfileId === undefined ? {} : { profile: selectedProfileId },
        ...acceptance === undefined ? {} : { acceptance },
        ...withdrawnFindings.length === 0 ? {} : { withdrawnFindings },
        ...secondOpinionSummary === undefined ? {} : { secondOpinion: secondOpinionSummary },
        ...disputesResult.length === 0 ? {} : { disputes: disputesResult },
        scope,
        round,
        review: renderReview(review, { round, cost: costText, scope, adaptive: adaptiveLabel })
          + (redactionLine === undefined ? '' : `\n\n${redactionLine}`)
          + (chunkLines === undefined ? '' : `\n\n${chunkLines}`)
          + (estimateLine === undefined ? '' : `\n\n${estimateLine}`)
          + (partialNote === undefined ? '' : `\n\n${partialNote}`),
        ...preflightLine === undefined ? {} : { preflight: preflightLine },
        ...adaptiveLabel === undefined ? {} : { adaptive: adaptiveLabel },
        ...costText === undefined ? {} : { cost: costText },
        ...partialReview ? { partial: true, omittedFiles } : {},
        ...totalRedacted > 0 ? { redactedCount: totalRedacted } : {},
        ...omittedSecretFiles.length > 0 ? { omittedSecretFiles } : {},
        ...chunksMeta === undefined
          ? {}
          : {
              chunks: chunksMeta.map(chunk => ({
                ...(typeof chunk.id === 'string' ? { id: chunk.id } : {}),
                ...(typeof chunk.label === 'string' ? { label: chunk.label } : {}),
                ...(Array.isArray(chunk.files) ? { files: chunk.files } : {}),
                verdict: chunk.verdict,
                ...(typeof chunk.ms === 'number' ? { ms: chunk.ms } : {}),
                ...(typeof chunk.findingsCount === 'number' ? { findingsCount: chunk.findingsCount } : {}),
                ...(typeof chunk.error === 'string' && chunk.error.length > 0 ? { error: chunk.error.slice(0, 400) } : {}),
                ...(chunk.invalid === true ? { invalid: true } : {}),
              })),
            },
        ...costEstimate === undefined
          ? {}
          : {
              costEstimate: {
                chunkCount: costEstimate.chunkCount,
                estimatedCalls: costEstimate.estimatedCalls,
                estimatedInputTokens: costEstimate.estimatedInputTokens,
                wouldExceedSoftLimit: costEstimate.wouldExceedSoftLimit,
                ...(costEstimate.warning === undefined ? {} : { warning: costEstimate.warning }),
              },
            },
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
        cost: result.cost ?? costText,
        preflight: preflight === undefined
          ? undefined
          : {
              command: preflight.command,
              ms: preflight.ms,
              ...(preflightLine === undefined ? {} : { summary: preflightLine }),
              ...(preflight.evidence === undefined ? {} : { evidence: preflight.evidence }),
              ...(preflight.clipped === true ? { clipped: true } : {}),
            },
        adaptive: adaptive.eligible ? { reason: adaptive.reason, tier: 'consult', lines: adaptive.lines } : undefined,
        omittedFiles: partialReview ? omittedFiles.slice(0, 40) : undefined,
        redactedCount: totalRedacted,
        chunks: chunksMeta,
        costEstimate,
        chunked: chunked || undefined,
        reduceError,
        profile: selectedProfileId,
        acceptance,
        withdrawnFindings: withdrawnFindings.length === 0 ? undefined : withdrawnFindings,
        secondOpinion: secondOpinionSummary,
        disputes: disputesResult.length === 0 ? undefined : disputesResult,
        disputedFindingIds: disputesRequest.length === 0 ? undefined : disputesRequest.map(request => request.findingId),
      })
      return value
  }

  function deleteReviewedDiff(rootId, dirKey) {
    return lastReviewedDiffs.delete(`${rootId}\0${dirKey}`)
  }

  function clearReviewedDiffs(rootId) {
    for (const key of [...lastReviewedDiffs.keys()]) {
      if (key.startsWith(`${rootId}\0`)) lastReviewedDiffs.delete(key)
    }
  }

  /** SEC-02: the repo preflight command waiting for the user's confirmation, if any. */
  function getPendingPreflight(rootId) {
    return rootId === undefined ? undefined : pendingPreflights.get(rootId)
  }

  /** SEC-02: remember one repository command hash as user-approved. */
  function confirmPreflight(rootId) {
    const pending = rootId === undefined ? undefined : pendingPreflights.get(rootId)
    if (pending === undefined) throw new Error('no repository preflight command is waiting for confirmation')
    const approval = {
      hash: pending.hash,
      command: pending.command,
      repoRoot: pending.repoRoot,
      approvedAt: Date.now(),
    }
    localPreflightApprovals.set(pending.key, approval)
    if (typeof sharedRuntimeState?.setPreflightApproval === 'function') {
      sharedRuntimeState.setPreflightApproval(pending.key, approval)
    }
    pendingPreflights.delete(rootId)
    syncOrchestration(rootId)
    return { approved: true, command: pending.command, hash: pending.hash }
  }

  return {
    executeReview,
    loadReviewRepoPolicy,
    describeRepoPolicy,
    runPreflight,
    collectNonGitDiff,
    collectDiff,
    getRepoPolicy: rootId => rootId === undefined ? undefined : repoPolicies.get(rootId),
    getPendingPreflight,
    confirmPreflight,
    getLastRedaction: rootId => (rootId === undefined ? undefined : redactions.get(rootId)),
    clearReviewedDiffs,
    deleteReviewedDiff,
    getReviewMeta: value => reviewMetaByValue.get(value),
    deleteReviewMeta: value => reviewMetaByValue.delete(value),
    setReviewMeta: (value, meta) => reviewMetaByValue.set(value, meta),
  }
}
