/*
 * Antigravity planner — diff collection, repo policy trust, preflight and structured review.
 *
 * Pure schema/validation/verdict/render helpers are exported; the runtime factory
 * receives workspace, consult and gate hooks from the composition root.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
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
        },
        required: ['severity', 'problem'],
      },
    },
  },
  required: ['verdict', 'summary', 'findings'],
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

export function createReviewRuntime({ ctx, config, settings, sharedRuntimeState, workspace, consult, getGate, rootIdOf, assertSessionActive, syncOrchestration }) {
  const {
    resolvePreflight, resolveRepoPolicy, resolveReviewPolicy, diffBudgetUnits,
    argvPromptLimit, stdinPromptLimit, isTierEnabled, tierDisabledMessage,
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
      const work = typeof args.work === 'string' && args.work.trim().length > 0
        ? args.work.trim()
        : undefined
      let tail = [
        work === undefined ? undefined : `What the author says they did: ${work}`,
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
      const budgetCeiling = consult.isStdinPromptSupported() ? stdinPromptLimit : argvPromptLimit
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
  }

  function deleteReviewedDiff(rootId, dirKey) {
    return lastReviewedDiffs.delete(`${rootId}\0${dirKey}`)
  }

  function clearReviewedDiffs(rootId) {
    for (const key of [...lastReviewedDiffs.keys()]) {
      if (key.startsWith(`${rootId}\0`)) lastReviewedDiffs.delete(key)
    }
  }

  return {
    executeReview,
    loadReviewRepoPolicy,
    describeRepoPolicy,
    runPreflight,
    collectNonGitDiff,
    collectDiff,
    getRepoPolicy: rootId => rootId === undefined ? undefined : repoPolicies.get(rootId),
    clearReviewedDiffs,
    deleteReviewedDiff,
    getReviewMeta: value => reviewMetaByValue.get(value),
    deleteReviewMeta: value => reviewMetaByValue.delete(value),
    setReviewMeta: (value, meta) => reviewMetaByValue.set(value, meta),
  }
}