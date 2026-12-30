/*
 * Antigravity planner — shared configuration, tier routing and policy resolution.
 *
 * Pure-ish closure over the Host defaults reader. No Cordis import; every service
 * is read through ctx.get() at call time so volatile plugin-page edits stay live.
 */
import { isAbsolute, resolve } from 'node:path'
import { readAgents, readCliOptions, readCliSafety, readGuardrails, readLargeDiffMode, readNotificationSettings, readProject, readRedactionPolicy, readRemoteAgent, readRepoPolicy, readReviewPolicy, readServerMode } from '../config-model.js'
import { PROMPT_LIMIT_BYTES, STDIN_PROMPT_LIMIT_BYTES } from '../agy-git.js'

export function createSettings(ctx, config = {}, sharedRuntimeState) {
  const command = config.command ?? 'agy'
  const timeoutSeconds = config.timeoutSeconds ?? 900
  const defaultModel = config.defaultModel
  const defaultEffort = config.defaultEffort
  const requireReview = config.requireReview ?? true
  const extraArgs = Array.isArray(config.extraArgs) ? config.extraArgs.map(String) : []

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
  const configuredPromptCap = config.maxPromptBytes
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
    config.diffMaxBytes ?? 160_000,
    stdinPromptLimit,
  )
  /** Extra attempts for a transient gateway or throttle failure. */
  const retries = config.retries ?? 1

  /** Route overrides shared with the Host UI and agy_routes tool. */
  const routes = sharedRuntimeState?.routes ?? new Map()
  /** Whether agy may be pointed outside the session workspace. */
  const allowExternalCwd = config.allowExternalCwd ?? false
  /** Extra roots agy may be pointed at, besides the session workspace. */
  const allowedRoots = Array.isArray(config.allowedRoots) ? config.allowedRoots.map(String) : []

  /**
   * Read one method from the Host configuration row when that row exposes it.
   *
   * The Host row owns these policy blocks; a returned value is used verbatim,
   * never mixed with the planner row's legacy static config. A bare/partial
   * stub without that method falls back per method.
   */
  function hostedMethod(method) {
    const hosted = ctx.get('agyModeDefaults')
    if (hosted === null || hosted === undefined || typeof hosted[method] !== 'function') {
      return { present: false, value: undefined }
    }
    let value
    try {
      value = hosted[method]()
    } catch {
      return { present: false, value: undefined }
    }
    return { present: true, value }
  }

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
    const host = hostedMethod('preflight')
    const hosted = host.present ? host.value : undefined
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
      && typeof repoPolicy?.config?.preflightCommand === 'string' && repoPolicy.config.preflightCommand.trim().length > 0
      ? repoPolicy.config.preflightCommand.trim()
      : undefined
    // The Host row owns both command and timeout when its preflight method is
    // exposed. Legacy config is never consulted in that case; repo preflight
    // remains the separate lowest layer and uses the Host timeout.
    if (host.present) {
      const rawTimeout = hosted?.timeoutSeconds
      const timeoutSeconds = typeof rawTimeout === 'number' && Number.isFinite(rawTimeout)
        ? Math.max(1, Math.min(3600, Math.trunc(rawTimeout)))
        : 180
      if (fromPage !== undefined) return { command: fromPage, timeoutSeconds, source: 'host' }
      if (fromRepo !== undefined) return { command: fromRepo, timeoutSeconds, source: 'repo' }
      return undefined
    }
    if (own !== undefined) {
      const rawTimeout = config.preflightTimeoutSeconds
      const timeoutSeconds = typeof rawTimeout === 'number' && Number.isFinite(rawTimeout)
        ? Math.max(1, Math.min(3600, Math.trunc(rawTimeout)))
        : 180
      return { command: own, timeoutSeconds, source: 'config' }
    }
    // Legacy-only (no Host preflight reader): a trusted repo preflight may run
    // when allowed, with the documented default timeout.
    if (fromRepo !== undefined) return { command: fromRepo, timeoutSeconds: 180, source: 'repo' }
    return undefined
  }

  /** Repo-config switches from the Host row. */
  function resolveRepoPolicy() {
    const hosted = hostedMethod('repo')
    return hosted.present ? hosted.value : readRepoPolicy(config)
  }

  /** Adaptive-review policy from the Host row. */
  function resolveReviewPolicy() {
    const hosted = hostedMethod('reviewPolicy')
    return hosted.present ? hosted.value : readReviewPolicy(config)
  }

  /** CLI linkage options from the Host row. */
  function resolveCliOptions() {
    const hosted = hostedMethod('cli')
    return hosted.present ? hosted.value : readCliOptions(config)
  }

  /** SEC-03: official permission posture (sandbox / deny / Turbo) from the Host row. */
  function resolveCliSafety() {
    const hosted = hostedMethod('safety')
    return hosted.present ? hosted.value : readCliSafety(config)
  }

  /** PERF-01: standalone, attach (--server) or no-server (--no-server). */
  function resolveServerMode() {
    const hosted = hostedMethod('serverMode')
    return hosted.present ? readServerMode({ serverMode: hosted.value }) : readServerMode(config)
  }

  /** PERF-02: optional read-only custom agents for the plan and review tiers. */
  function resolveAgents() {
    const hosted = hostedMethod('agents')
    return readAgents(hosted.present ? hosted.value : config)
  }

  /** ECO-03: optional agy project name; the Host row wins over legacy config. */
  function resolveProject() {
    const hosted = hostedMethod('project')
    return readProject(hosted.present ? { project: hosted.value } : config)
  }

  /** ECO-03: whether Hosted Remote Agents is explicitly opted in. */
  function resolveRemoteAgent() {
    const hosted = hostedMethod('remoteAgent')
    return readRemoteAgent(hosted.present ? { remoteAgent: hosted.value } : config)
  }

  /** UX-04: desktop notification preferences (default on, 30 second threshold). */
  function resolveNotificationSettings() {
    const hosted = hostedMethod('notifications')
    return readNotificationSettings(hosted.present ? hosted.value : config)
  }

  /** REV-01: automatic repo fallback (default) or strict clipping for over-budget diffs. */
  function resolveLargeDiffMode() {
    const hosted = hostedMethod('largeDiffMode')
    if (hosted.present) {
      if (hosted.value === 'strict') return 'strict'
      if (hosted.value === 'repo' || hosted.value === undefined) return 'repo'
      return undefined
    }
    return readLargeDiffMode(config)
  }

  /** SEC-01: secret redaction switch (default on; repo config cannot turn it off). */
  function resolveRedactionPolicy() {
    const hosted = hostedMethod('redaction')
    return hosted.present ? hosted.value : readRedactionPolicy(config)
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
    const hosted = hostedMethod('guardrails')
    return hosted.present ? hosted.value : readGuardrails(config)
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
    const override = rootId === undefined ? undefined : (sharedRuntimeState?.getRoutes?.(rootId) ?? routes.get(rootId))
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

  return {
    command,
    timeoutSeconds,
    defaultModel,
    defaultEffort,
    requireReview,
    extraArgs,
    tiers,
    reuseConversations,
    maxConversationTurns,
    maxReviewRounds,
    argvPromptLimit,
    stdinPromptLimit,
    diffBudgetUnits,
    retries,
    allowExternalCwd,
    allowedRoots,
    routes,
    resolveCommand,
    resolveTierRoute,
    isTierEnabled,
    tierDisabledMessage,
    shouldInterruptOnUserMessage,
    shouldSkipStartupQuestions,
    resolvePreflight,
    resolveRepoPolicy,
    resolveReviewPolicy,
    resolveCliOptions,
    resolveCliSafety,
    resolveServerMode,
    resolveAgents,
    resolveProject,
    resolveRemoteAgent,
    resolveNotificationSettings,
    resolveLargeDiffMode,
    resolveRedactionPolicy,
    configuredAllowedRoots,
    resolveGuardrails,
  }
}
