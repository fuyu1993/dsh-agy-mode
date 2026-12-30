/*
 * Antigravity planner mode — the pure half of the configuration row.
 *
 * Kept apart from `config.js` so it can be tested without a DSH installation:
 * `config.js` imports `@deepseek-ai/schemastery`, which resolves from a profile
 * but not from this checkout, and a test that needs the schema would only run
 * where the plugin happens to be installed.
 *
 * Everything here is data in, data out. No services, no filesystem.
 *
 * @module dsh-agy-mode/config-model
 */

/** Reasoning efforts the CLI accepts, in ascending order. `none` turns thinking off. */
export const AGY_EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * The safety flags the planner's argv actually carries (UX-07).
 *
 * One shared definition, read both by the argv builder in `index.js` and by
 * the doctor's safety posture, so the self-check cannot report a protection
 * the call does not really use. These are the baseline defaults (read-only
 * plan mode with Turbo, no sandbox/deny); the per-call server mode and custom
 * read-only agents are read separately via `readServerMode` / `readAgents`.
 */
export const CLI_SAFETY = Object.freeze({
  readOnlyMode: true,
  sandbox: false,
  turbo: true,
  permissionDeny: false,
  sharedServer: false,
  customReadOnlyAgent: false,
})

/** The tier names this row configures, in the order the form shows them. */
export const TIERS = ['plan', 'consult', 'review']

/**
 * Unwrap one volatile reference, tolerating a plain value.
 *
 * A volatile field is a stable `{ get() }` reference that the Loader updates in
 * place when the page saves. Reading it at `apply()` time would freeze whatever
 * was there at activation, which is exactly the value the page is meant to
 * change — so every read goes through here, at call time.
 * @param value - a volatile reference, or a plain value.
 */
export const unwrap = value => (value !== undefined && value !== null && typeof value.get === 'function' ? value.get() : value)

/**
 * Publish the current choices for one tier.
 *
 * An empty model or an effort outside `AGY_EFFORTS` is dropped rather than
 * forwarded: that is what makes the "CLI default" choice in the form mean
 * "send no flag", instead of sending `--model ""`.
 *
 * @param config - this row's config, whose fields may be volatile references.
 * @param tier - `plan`, `consult` or `review`.
 * @returns the model and effort to use, with unset fields omitted.
 */
export function readTier(config, tier) {
  const modelValue = unwrap(config?.[`${tier}Model`])
  const effortValue = unwrap(config?.[`${tier}Effort`])
  const enabledValue = unwrap(config?.[`${tier}Enabled`])
  return {
    // Missing means enabled: an older row (or a bare fixture) that has no
    // `*Enabled` field must keep every tier runnable.
    enabled: enabledValue !== false,
    ...typeof modelValue === 'string' && modelValue.length > 0 ? { model: modelValue } : {},
    ...typeof effortValue === 'string' && AGY_EFFORTS.includes(effortValue) ? { effort: effortValue } : {},
  }
}

/**
 * Clamp one numeric delegation limit to a safe non-negative integer.
 * @param value - raw volatile or plain value.
 * @param fallback - default when missing or invalid.
 * @param max - upper safety bound.
 */
function clampInt(value, fallback, max) {
  const raw = unwrap(value)
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  return Math.max(0, Math.min(max, Math.trunc(raw)))
}

/**
 * Publish the persisted default delegation budget.
 *
 * Returns `undefined` when the row does not configure any delegation field
 * (e.g., an older config row or a bare test fixture), so callers can tell
 * "no persisted default exists" from "subagents explicitly disabled".
 * @param config - this row's config, whose fields may be volatile references.
 */
export function readDelegationDefaults(config) {
  if (config === undefined || config === null) return undefined
  const rawAllow = unwrap(config.defaultAllowSubagents)
  const rawChildren = unwrap(config.defaultMaxChildren)
  const rawDepth = unwrap(config.defaultMaxDepth)
  if (rawAllow === undefined && rawChildren === undefined && rawDepth === undefined) return undefined
  const maxChildren = clampInt(rawChildren, 2, 16)
  const maxDepth = clampInt(rawDepth, 1, 8)
  const allow = (typeof rawAllow === 'boolean' ? rawAllow : true) && maxChildren > 0 && maxDepth > 0
  return { allow, maxChildren, maxDepth }
}

/**
 * Publish the persisted interactive behaviour switches.
 * @param config - this row's config, whose fields may be volatile references.
 */
export function readBehaviorDefaults(config) {
  const rawSkip = unwrap(config?.skipStartupQuestions)
  const rawInterrupt = unwrap(config?.interruptOnUserMessage)
  return {
    skipStartupQuestions: typeof rawSkip === 'boolean' ? rawSkip : true,
    interruptOnUserMessage: typeof rawInterrupt === 'boolean' ? rawInterrupt : true,
  }
}

/**
 * Normalize the preset ids listed in `defaultPresets`.
 *
 * The settings form stores a newline-separated string (like `allowedRoots`),
 * while a hand-written profile or test fixture may pass an array. Accept both,
 * trim, drop empties, de-duplicate and bound the list so a typo cannot grow the
 * configuration without limit.
 * @param value - raw volatile or plain value.
 * @returns preset ids in their configured order.
 */
export function normalizeDefaultPresets(value) {
  const raw = unwrap(value)
  const parts = typeof raw === 'string'
    ? raw.split(/[\r\n,]+/)
    : Array.isArray(raw)
      ? raw.map(String)
      : []
  const seen = new Set()
  const out = []
  for (const part of parts) {
    const id = String(part).trim()
    if (id.length === 0 || id.length > 64 || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= 32) break
  }
  return out
}

/**
 * Publish the cross-mode activation defaults.
 *
 * `enabledByDefault` is the process-wide switch: false by default so a plain
 * session is never touched unless the user asks for agy. `defaultPresets` is
 * the optional per-preset allow-list ("only Standard and PTC start active").
 * @param config - this row's config, whose fields may be volatile references.
 */
export function readActivationDefaults(config) {
  return {
    enabledByDefault: unwrap(config?.enabledByDefault) === true,
    defaultPresets: normalizeDefaultPresets(config?.defaultPresets),
  }
}

/**
 * Configuration fields retired by the v1.8.0 compatibility cleanup (ENG-04).
 *
 * They are kept only as a detection list so an old profile can be told what to
 * change; none of them is read by the runtime or accepted by the Config schema.
 */
export const LEGACY_CONFIG_FIELDS = Object.freeze([
  'diffMaxChars',
  'maxPromptChars',
  'secondOpinion',
  'secondOpinionModel',
])

/** Read a raw config field, tolerating volatile references and throwing getters. */
function rawConfigValue(config, key) {
  try {
    if (config === undefined || config === null || typeof config !== 'object') return undefined
    return unwrap(config[key])
  } catch {
    return undefined
  }
}

/** Whether a config object still carries a key at all (even with a falsy value). */
function hasConfigKey(config, key) {
  try {
    return config !== undefined && config !== null && typeof config === 'object' && key in config
  } catch {
    return false
  }
}

/**
 * Detect retired configuration fields and values for a one-time migration notice.
 *
 * Pure data in, data out: the caller decides whether to log once or include the
 * summary in an HTTP/doctor payload. Retired fields are reported by presence,
 * because even a falsy `secondOpinion: false` shows the profile was written for
 * an older version. `largeDiffMode: 'chunked'` is reported separately from the
 * current `repo` / `strict` values.
 * @param config - this row's raw config (volatile or plain values).
 */
export function detectLegacyConfig(config = {}) {
  const fields = LEGACY_CONFIG_FIELDS.filter(field => hasConfigKey(config, field))
  const values = []
  if (rawConfigValue(config, 'largeDiffMode') === 'chunked') {
    values.push("largeDiffMode='chunked'")
  }
  const detected = fields.length > 0 || values.length > 0
  const parts = []
  if (fields.length > 0) parts.push(`retired config field(s): ${fields.join(', ')}`)
  if (values.length > 0) parts.push(`retired config value(s): ${values.join(', ')}`)
  const summary = detected
    ? `dsh-agy-mode v1.8.0 removed the legacy compatibility layer; ${parts.join('; ')} no longer take effect. Rename diffMaxChars -> diffMaxBytes and maxPromptChars -> maxPromptBytes, use largeDiffMode 'repo' or 'strict', and remove secondOpinion/secondOpinionModel from the profile configuration.`
    : ''
  return { detected, fields, values, summary }
}

/**
 * Detect a session still carrying the retired `agy` agent preset.
 *
 * Such sessions are no longer auto-activated. The notice points the user at the
 * current per-session switch and the preset/global activation defaults.
 * @param preset - the session's host preset id, when known.
 */
export function detectLegacyPreset(preset) {
  const detected = preset === 'agy'
  return {
    detected,
    ...detected ? { preset: 'agy' } : {},
    summary: detected
      ? "Legacy agentPreset 'agy' sessions are no longer auto-activated in v1.8.0. Turn the session on explicitly with the agy capsule or /agy, or use enabledByDefault / defaultPresets for the host preset."
      : '',
  }
}

/**
 * Combine the config and session-preset migration detections into one summary.
 *
 * `signature` is stable for the same set of retired inputs, which is what lets
 * the runtime emit one notice per mount instead of once per settings read.
 * @param input.config - raw config row, when available.
 * @param input.preset - session preset id, when available.
 */
export function migrationSummary(input = {}) {
  const configReport = detectLegacyConfig(input.config)
  const presetReport = detectLegacyPreset(input.preset)
  const detected = configReport.detected || presetReport.detected
  const summary = [configReport.summary, presetReport.summary].filter(Boolean).join(' ')
  return {
    detected,
    fields: configReport.fields,
    values: configReport.values,
    ...presetReport.detected ? { preset: 'agy' } : {},
    summary,
    signature: `${configReport.fields.join(',')}|${configReport.values.join(',')}|${presetReport.detected ? 'agy' : ''}`,
  }
}

/** Human-readable one-line migration notice for logs. */
export function formatLegacyMigrationNotice(report) {
  const summary = typeof report?.summary === 'string' ? report.summary : ''
  return summary.length > 0 ? `[dsh-agy-mode] Migration notice (v1.8.0): ${summary}` : ''
}

/**
 * Single source of truth for whether one session has agy active.
 *
 * Precedence, strongest first:
 *   1. a session's explicit on/off override (`source: 'session'`);
 *   2. the preset-default allow-list (`source: 'preset-default'`);
 *   3. the global default (`source: 'global-default'`).
 *
 * The historical `preset === 'agy'` compatibility branch was removed in
 * v1.8.0: an old session follows the same defaults as every other preset and
 * never activates by its recorded preset id alone.
 *
 * @param input.override - the session override (`true`, `false`, or undefined).
 * @param input.preset - the session's current host preset id.
 * @param input.defaults - activation defaults (`{ enabledByDefault, defaultPresets }`)
 *   or a full `readAllConfig()` answer carrying `.activation`.
 * @returns `{ active, source }`.
 */
export function resolveSessionActivation(input = {}) {
  const defaults = input.defaults?.activation ?? input.defaults ?? {}
  const enabledByDefault = unwrap(defaults.enabledByDefault) === true
  const defaultPresets = normalizeDefaultPresets(defaults.defaultPresets)
  const preset = typeof input.preset === 'string' && input.preset.length > 0 ? input.preset : undefined
  const override = input.override

  if (override === true) return { active: true, source: 'session' }
  if (override === false) return { active: false, source: 'session' }
  if (preset !== undefined && defaultPresets.includes(preset)) return { active: true, source: 'preset-default' }
  return { active: enabledByDefault, source: 'global-default' }
}

/**
 * Boolean shorthand for {@link resolveSessionActivation}.
 *
 * The optional fourth argument is the session override; when omitted it is
 * looked up from `defaults.sessionOverrides` (a Map, plain object, or getter)
 * when one is supplied, so a caller holding the runtime state can pass it in.
 * @param rootId - task root session id (used only for the override lookup).
 * @param preset - the session's current host preset id.
 * @param defaults - activation defaults or a full config snapshot.
 * @param override - explicit session override.
 */
export function resolveSessionActive(rootId, preset, defaults, override) {
  let effective = override
  if (effective === undefined && rootId !== undefined && defaults?.sessionOverrides !== undefined) {
    const source = defaults.sessionOverrides
    if (typeof source === 'function') effective = source(rootId)
    else if (typeof source.get === 'function') effective = source.get(rootId)
    else if (typeof source === 'object' && source !== null) effective = source[rootId]
  }
  return resolveSessionActivation({ override: effective, preset, defaults }).active
}

/** Default timeout for the `agy_review` preflight command, in seconds. */
export const PREFLIGHT_DEFAULT_SECONDS = 180

/**
 * Publish the preflight command that runs before an `agy_review`.
 *
 * An empty command means "no preflight", not "run an empty shell line": the
 * review must reach agy exactly as it did before this field existed.
 * @param config - this row's config, whose fields may be volatile references.
 * @returns `{ command?, timeoutSeconds }`.
 */
export function readPreflight(config) {
  const rawCommand = unwrap(config?.preflightCommand)
  const rawTimeout = unwrap(config?.preflightTimeoutSeconds)
  const command = typeof rawCommand === 'string' && rawCommand.trim().length > 0 ? rawCommand.trim() : undefined
  const timeoutSeconds = typeof rawTimeout === 'number' && Number.isFinite(rawTimeout)
    ? Math.max(1, Math.min(3600, Math.trunc(rawTimeout)))
    : PREFLIGHT_DEFAULT_SECONDS
  return {
    ...command === undefined ? {} : { command },
    timeoutSeconds,
  }
}

/** One-click scene presets, shared by the quick dialog and `/agy`. */
export const SCENE_PRESETS = [
  {
    id: 'frugal',
    tiers: {
      plan: { model: 'gemini-3.8-flash', effort: 'medium' },
      // `none` is the reason a cost-saving scene exists: a quick lookup needs speed
      // and a small bill, not deep thinking (UX-01).
      consult: { model: 'gemini-3.8-flash', effort: 'none' },
      review: { model: 'gemini-3.8-flash', effort: 'medium' },
    },
  },
  {
    id: 'balanced',
    tiers: {
      plan: { model: 'gemini-4-hydrogen', effort: 'high' },
      consult: { model: 'gemini-3.8-flash', effort: 'low' },
      review: { model: 'gemini-4-hydrogen', effort: 'high' },
    },
  },
  {
    id: 'strict',
    tiers: {
      plan: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
      consult: { model: 'gemini-4-hydrogen', effort: 'medium' },
      review: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
    },
  },
]

/**
 * Account-aware model preferences for each scene and tier, most preferred first.
 *
 * `agy models` lists the ids the signed-in account may actually use. Hard-coding
 * a flagship id would fail with an entitlement error on a Free / Starter
 * account, so the presets are resolved against that catalog before they are
 * offered (UX-01). Each list ends in hydrogen, and the resolver finally falls
 * back to the first catalog entry, so it can never name a model the account is
 * not entitled to.
 */
const SCENE_MODEL_PREFERENCES = {
  frugal: {
    plan: ['gemini-3.8-flash', 'gemini-4-hydrogen'],
    consult: ['gemini-3.8-flash', 'gemini-4-hydrogen'],
    review: ['gemini-3.8-flash', 'gemini-4-hydrogen'],
  },
  balanced: {
    plan: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-pro-orchestrator', 'gemini-4-hydrogen'],
    consult: ['gemini-3.8-flash', 'gemini-4-carbon', 'gemini-pro-orchestrator', 'gemini-4-neon', 'gemini-4-hydrogen'],
    review: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-pro-orchestrator', 'gemini-4-hydrogen'],
  },
  strict: {
    plan: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-pro-orchestrator', 'gemini-4-hydrogen'],
    consult: ['gemini-4-carbon', 'gemini-pro-orchestrator', 'gemini-4-neon', 'gemini-4-hydrogen'],
    review: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-pro-orchestrator', 'gemini-4-hydrogen'],
  },
}

/**
 * Find the catalog entry for one preferred model family.
 *
 * `agy models` may list a plain id (`gemini-4-neon`) or ids carrying their own
 * effort suffix (`gemini-4-neon-high`). Prefer the plain id, then the variant
 * whose suffix matches the tier's effort, then any suffixed variant of the
 * family. A suffixed id overrides `--effort`, so the matching variant is the
 * closest thing to the requested effort.
 * @param catalog - normalized, non-empty list of model ids.
 * @param base - preferred base model id.
 * @param effort - the tier's effort, used to pick a matching suffixed variant.
 */
function pickCatalogModel(catalog, base, effort) {
  if (catalog.includes(base)) return base
  const prefix = `${base}-`
  if (typeof effort === 'string' && catalog.includes(`${base}-${effort}`)) return `${base}-${effort}`
  const variants = catalog.filter(id => id.startsWith(prefix) && AGY_EFFORTS.includes(id.slice(prefix.length)))
  if (variants.length === 0) return undefined
  const targetIdx = typeof effort === 'string' ? AGY_EFFORTS.indexOf(effort) : -1
  if (targetIdx === -1) return variants[0]
  // Pick the closest effort in AGY_EFFORTS order; ties prefer the lighter tier
  // so a cost-saving preset requesting `none` lands on `-low`, never `-high`.
  return variants.reduce((best, id) => {
    const bestIdx = AGY_EFFORTS.indexOf(best.slice(prefix.length))
    const curIdx = AGY_EFFORTS.indexOf(id.slice(prefix.length))
    const bestDist = Math.abs(bestIdx - targetIdx)
    const curDist = Math.abs(curIdx - targetIdx)
    if (curDist < bestDist || (curDist === bestDist && curIdx < bestIdx)) return id
    return best
  })
}

/**
 * Resolve the one-click scene presets against the account's model catalog.
 *
 * Pure data in, data out: the config row stores only the raw catalog string, so
 * every caller (plugin page, quick dialog and `/agy`) receives the same
 * account-specific presets in its config response. An empty catalog means the
 * account's models are not known yet, and the static defaults are returned.
 *
 * @param catalog - model ids from `agy models` (usually `modelCatalog` in the row).
 * @returns presets with `{ id, tiers: { plan, consult, review } }`; the effort of
 *   every tier is preserved, only `model` is resolved against the catalog.
 */
export function resolveScenePresets(catalog) {
  const available = Array.isArray(catalog)
    ? [...new Set(catalog.map(id => (typeof id === 'string' ? id.trim() : '')).filter(id => id.length > 0))]
    : []
  const cloneStatic = () => SCENE_PRESETS.map(preset => ({
    id: preset.id,
    tiers: Object.fromEntries(Object.entries(preset.tiers).map(([tier, route]) => [tier, { ...route }])),
  }))
  // An unknown catalog (never refreshed, or a failed probe) cannot say which
  // models the account may use; the documented defaults remain the fallback.
  if (available.length === 0) return cloneStatic()
  return SCENE_PRESETS.map(preset => {
    const preferences = SCENE_MODEL_PREFERENCES[preset.id] ?? {}
    const tiers = {}
    for (const [tier, route] of Object.entries(preset.tiers)) {
      const preferred = preferences[tier] ?? [route.model, 'gemini-4-hydrogen']
      let model = available[0]
      for (const candidate of preferred) {
        const found = pickCatalogModel(available, candidate, route.effort)
        if (found !== undefined) {
          model = found
          break
        }
      }
      tiers[tier] = { ...route, model }
    }
    return { id: preset.id, tiers }
  })
}

/**
 * How the adaptive review policy is read (FEAT-08, V1-FIX-02).
 *
 * `adaptiveReview` covers the docs-only path; a small *source* change needs its
 * own `adaptiveTinyCode` opt-in, because a five-line edit to an auth check is
 * not a low-risk change. `adaptiveDocsMaxLines` puts a ceiling on the docs
 * branch so a mass documentation rewrite cannot be judged on the cheap tier.
 */
export function readReviewPolicy(config) {
  const wholeNumber = (raw, min, max, fallback) => (typeof raw === 'number' && Number.isFinite(raw)
    ? Math.max(min, Math.min(max, Math.trunc(raw)))
    : fallback)
  return {
    adaptiveReview: unwrap(config?.adaptiveReview) === true,
    adaptiveTinyCode: unwrap(config?.adaptiveTinyCode) === true,
    adaptiveMaxLines: wholeNumber(unwrap(config?.adaptiveMaxLines), 5, 200, 30),
    adaptiveDocsMaxLines: wholeNumber(unwrap(config?.adaptiveDocsMaxLines), 10, 20_000, 400),
  }
}

/** Soft per-task spend limits (FEAT-09). */
export function readGuardrails(config) {
  const calls = unwrap(config?.softCallLimit)
  const tokens = unwrap(config?.softTokenLimit)
  return {
    softCallLimit: typeof calls === 'number' && Number.isFinite(calls) ? Math.max(0, Math.min(500, Math.trunc(calls))) : 0,
    softTokenLimit: typeof tokens === 'number' && Number.isFinite(tokens)
      ? Math.max(0, Math.min(50_000_000, Math.trunc(tokens)))
      : 0,
  }
}

/** CLI linkage switches and extra readable roots (FEAT-05). */
export function readCliOptions(config) {
  const rawRoots = unwrap(config?.allowedRoots)
  // The Host config row stores this as a newline-separated string (a form
  // field); a hand-written profile or fixture may pass a string array. Accept
  // both so the same policy reaches the CLI whichever shape configured it.
  const roots = typeof rawRoots === 'string'
    ? rawRoots.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0).slice(0, 16)
    : Array.isArray(rawRoots)
      ? rawRoots.map(String).map(line => line.trim()).filter(line => line.length > 0).slice(0, 16)
      : []
  return {
    allowedRoots: roots,
    disableSlashCommands: unwrap(config?.disableSlashCommands) !== false,
    passAllowedRootsToCli: unwrap(config?.passAllowedRootsToCli) !== false,
  }
}

/** Repo-level configuration switches (FEAT-04). */
export function readRepoPolicy(config) {
  return {
    allowRepoConfig: unwrap(config?.allowRepoConfig) !== false,
    allowRepoPreflight: unwrap(config?.allowRepoPreflight) === true,
  }
}

/**
 * SEC-03: the official CLI permission posture the planner's argv carries.
 *
 * Defaults match `CLI_SAFETY` (read-only plan mode + Turbo, no sandbox/deny)
 * so existing profiles keep their exact argv; managed Workspace users can turn
 * Turbo off and enable the OS sandbox plus session-scoped deny rules.
 * @param config - the config row, whose fields may be volatile references.
 */
export function readCliSafety(config) {
  return {
    readOnlyMode: true,
    sandbox: unwrap(config?.cliSandbox) === true,
    turbo: unwrap(config?.cliTurbo) !== false,
    permissionDeny: unwrap(config?.cliPermissionDeny) === true,
    sharedServer: false,
    customReadOnlyAgent: false,
  }
}

/** Maximum length of a custom agent name accepted from configuration. */
export const AGENT_NAME_MAX_LENGTH = 80

/**
 * The safe alphabet the CLI accepts for an `--agent` name. A leading hyphen
 * is refused as well so a configured name can never look like a CLI flag.
 */
const AGENT_NAME_PATTERN = /^(?!-)[A-Za-z0-9._-]+$/

/**
 * Sanitize one configured custom agent name (PERF-02).
 *
 * The name is passed straight to `agy --agent`, so only the CLI's own safe-name
 * alphabet is accepted. Trimming happens first; an empty, oversized or unsafe
 * value becomes the empty string, which means "do not pass the flag". This
 * helper never throws, even for a throwing volatile getter.
 * @param value - raw volatile or plain value.
 */
function sanitizeAgentName(value) {
  let raw
  try {
    raw = unwrap(value)
  } catch {
    return ''
  }
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > AGENT_NAME_MAX_LENGTH) return ''
  return AGENT_NAME_PATTERN.test(trimmed) ? trimmed : ''
}

/**
 * Publish the optional read-only custom agents (PERF-02).
 *
 * `planAgent` is passed to plan-purpose calls and `reviewAgent` to review
 * calls; an empty name means the CLI's default agent. Invalid names are
 * silently dropped rather than failing every call, and no error is ever thrown.
 * @param config - this row's config, whose fields may be volatile references.
 * @returns `{ planAgent, reviewAgent }`, both strings (empty when unset).
 */
export function readAgents(config) {
  let planAgent = ''
  let reviewAgent = ''
  try {
    planAgent = sanitizeAgentName(config?.planAgent)
  } catch {
    planAgent = ''
  }
  try {
    reviewAgent = sanitizeAgentName(config?.reviewAgent)
  } catch {
    reviewAgent = ''
  }
  return { planAgent, reviewAgent }
}

/** Maximum length of an agy project name accepted from configuration. */
export const PROJECT_NAME_MAX_LENGTH = 64

/** Conservative project-name alphabet: no flag prefix, whitespace or shell metacharacters. */
const PROJECT_NAME_PATTERN = /^(?!-)[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * Sanitize an optional `--project` value (ECO-03).
 *
 * Trimming happens before validation. Empty, oversized or unsafe names become
 * the empty string, which means "pass no --project flag". Never throws, even
 * for a volatile getter that throws.
 * @param value - raw volatile or plain value.
 */
export function readProject(config) {
  let raw
  try {
    raw = unwrap(config?.project)
  } catch {
    return ''
  }
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > PROJECT_NAME_MAX_LENGTH) return ''
  return PROJECT_NAME_PATTERN.test(trimmed) ? trimmed : ''
}

/**
 * Whether optional Hosted Remote Agents should be requested (ECO-03).
 *
 * Defaults to false. A throwing getter is treated as false; only a real
 * boolean true opts in, so hand-written strings such as "true" cannot pass a
 * CLI switch unexpectedly.
 * @param config - this row's config, whose fields may be volatile references.
 */
export function readRemoteAgent(config) {
  try {
    return unwrap(config?.remoteAgent) === true
  } catch {
    return false
  }
}

/** Default minimum call duration for hidden-window desktop notifications. */
export const NOTIFICATION_THRESHOLD_DEFAULT_SECONDS = 30
export const NOTIFICATION_THRESHOLD_MIN_SECONDS = 1
export const NOTIFICATION_THRESHOLD_MAX_SECONDS = 3600

/**
 * Read the desktop notification preferences (UX-04).
 *
 * Notifications are enabled by default, but only fire while the window is
 * hidden and permission is already granted. The threshold is bounded so a bad
 * hand-written profile cannot notify on every short call or silently disable
 * the duration gate with a negative value.
 * @param config - this row's config, whose fields may be volatile references.
 */
export function readNotificationSettings(config) {
  let enabledRaw
  let thresholdRaw
  try { enabledRaw = unwrap(config?.desktopNotifications) } catch { enabledRaw = undefined }
  try { thresholdRaw = unwrap(config?.notificationThresholdSeconds) } catch { thresholdRaw = undefined }
  const threshold = typeof thresholdRaw === 'number' && Number.isFinite(thresholdRaw)
    ? Math.max(NOTIFICATION_THRESHOLD_MIN_SECONDS, Math.min(NOTIFICATION_THRESHOLD_MAX_SECONDS, Math.trunc(thresholdRaw)))
    : NOTIFICATION_THRESHOLD_DEFAULT_SECONDS
  return {
    desktopNotifications: enabledRaw !== false,
    notificationThresholdSeconds: threshold,
  }
}

/**
 * PERF-01: how `agy` relates to the shared local CLI server.
 *
 * Only `attach` (pass `--server`) and `no-server` (pass `--no-server`) are
 * explicit choices; everything else — including an older row with no field,
 * a legacy value or a bad hand-written config — falls back to `standalone`,
 * which adds no server flag at all.
 * @param config - this row's config, whose fields may be volatile references.
 */
export function readServerMode(config) {
  let raw
  try {
    raw = unwrap(config?.serverMode)
  } catch {
    return 'standalone'
  }
  return raw === 'attach' || raw === 'no-server' ? raw : 'standalone'
}

/**
 * REV-01: how a diff larger than the budget is reviewed.
 * `repo` is the default: over-budget diffs switch to one repository-wide
 * review. `strict` preserves the V1.1.1-FIX-05 clipping behaviour where an
 * omitted file yields a PARTIAL REVIEW. The retired `chunked` value is not
 * mapped to `repo`; it reads as `undefined` (and the Config schema rejects it)
 * so an old value cannot silently take effect.
 * @param config - the config row, whose fields may be volatile references.
 */
export function readLargeDiffMode(config) {
  const raw = unwrap(config?.largeDiffMode)
  if (raw === 'strict') return 'strict'
  if (raw === 'repo' || raw === undefined || raw === '') return 'repo'
  return undefined
}

/**
 * SEC-01: whether built-in secret detection/redaction runs before review.
 * Defaults to true; repository `.dsh-agy.json` cannot disable it.
 * @param config - the config row, whose fields may be volatile references.
 */
export function readRedactionPolicy(config) {
  return { enabled: unwrap(config?.redactSecrets) !== false }
}

/**
 * Whether a soft spend limit has been crossed.
 *
 * Soft by design: the panel marks it, the tool output warns, and no call is
 * refused. `0` means "no limit", not "zero allowed".
 *
 * `thinking` counts toward the token total (V1-FIX-03): at `high` and above it
 * is a large share of what the call actually billable, so leaving it out let a
 * task cross its budget without any warning.
 * @param spend - `{ calls, input, output, thinking }`, or undefined before any call.
 * @param limits - `{ softCallLimit, softTokenLimit }`.
 */
export function evaluateCostGuard(spend, limits = {}) {
  if (spend === null || typeof spend !== 'object') return undefined
  const calls = typeof spend.calls === 'number' ? spend.calls : 0
  const tokens = (typeof spend.input === 'number' ? spend.input : 0)
    + (typeof spend.output === 'number' ? spend.output : 0)
    + (typeof spend.thinking === 'number' ? spend.thinking : 0)
  const callLimit = typeof limits.softCallLimit === 'number' ? limits.softCallLimit : 0
  const tokenLimit = typeof limits.softTokenLimit === 'number' ? limits.softTokenLimit : 0
  const overCalls = callLimit > 0 && calls > callLimit
  const overTokens = tokenLimit > 0 && tokens > tokenLimit
  if (!overCalls && !overTokens) return undefined
  return {
    exceeded: true,
    ...overCalls ? { calls: { used: calls, limit: callLimit } } : {},
    ...overTokens ? { tokens: { used: tokens, limit: tokenLimit } } : {},
  }
}

/**
 * Read a complete plain snapshot of the configuration row.
 * @param config - this row's config, whose fields may be volatile references.
 */
export function readAllConfig(config) {
  const catalogRaw = unwrap(config?.modelCatalog)
  const catalogAtRaw = unwrap(config?.modelCatalogAt)
  return {
    tiers: {
      plan: readTier(config, 'plan'),
      consult: readTier(config, 'consult'),
      review: readTier(config, 'review'),
    },
    delegation: readDelegationDefaults(config) ?? { allow: true, maxChildren: 2, maxDepth: 1 },
    behavior: readBehaviorDefaults(config),
    preflight: readPreflight(config),
    reviewPolicy: readReviewPolicy(config),
    guardrails: readGuardrails(config),
    cli: readCliOptions(config),
    safety: readCliSafety(config),
    serverMode: readServerMode(config),
    agents: readAgents(config),
    project: readProject(config),
    remoteAgent: readRemoteAgent(config),
    notifications: readNotificationSettings(config),
    largeDiffMode: readLargeDiffMode(config),
    redaction: readRedactionPolicy(config),
    repo: readRepoPolicy(config),
    activation: readActivationDefaults(config),
    catalog: typeof catalogRaw === 'string' && catalogRaw.length > 0
      ? catalogRaw.split('\n').filter(id => id.length > 0)
      : [],
    catalogAt: typeof catalogAtRaw === 'string' ? catalogAtRaw : '',
    migration: detectLegacyConfig(config),
  }
}

/**
 * Resolve one tier's effective route.
 *
 * Three layers, strongest first: the task's `agy_routes` override, the
 * plugin-page default, then whatever the CLI itself chooses. An override that
 * names a field as empty is an explicit "CLI default" — it stops the row's own
 * default from quietly stepping back in, which is exactly what the user cleared.
 * `review` inherits `plan` when it did not name a field of its own, so one plan
 * choice carries the final quality gate as well.
 *
 * @param defaults - `readAllConfig()`'s answer (or just `{ tiers }`).
 * @param sessionRoutes - the task's override, or undefined.
 * @param tier - `plan`, `consult` or `review`.
 * @returns `{ model?, effort? }`, with unset fields omitted.
 */
export function effectiveTier(defaults, sessionRoutes, tier) {
  const base = defaults?.tiers?.[tier] ?? {}
  const specific = sessionRoutes?.[tier]
  const fallback = tier === 'review' ? sessionRoutes?.plan : undefined
  const pick = (field) => {
    if (specific !== undefined && specific[field] !== undefined) return specific[field] || undefined
    if (fallback !== undefined && fallback[field] !== undefined) return fallback[field] || undefined
    return base[field]
  }
  const model = pick('model')
  const effort = pick('effort')
  // `enabled` never inherits through the review→plan fallback: turning
  // planning off must not silently turn the review gate off with it.
  const enabled = specific?.enabled !== undefined ? specific.enabled : base.enabled
  return {
    enabled: enabled !== false,
    ...model === undefined ? {} : { model },
    ...effort === undefined ? {} : { effort },
  }
}

/**
 * The value published on the Host context as `agyModeDefaults`.
 *
 * The answer carries `present: true` so the caller can tell "the page says this
 * tier is unset, use the CLI default" from "this row is not mounted at all".
 * Without that distinction a cleared field silently fell back to the row's own
 * default, which is exactly what the user was trying to clear.
 *
 * Helper methods on the function expose the persisted delegation budget and
 * behaviour switches without breaking callers that invoke it directly as a
 * function `agyModeDefaults(tier)`.
 * @param config - this row's config.
 * @returns a function returning one tier's live choices, with `.delegation()`,
 *   `.behavior()` and `.all()` accessors attached.
 */
export function createReader(config) {
  function agyModeDefaults(tier) {
    if (typeof tier !== 'string' || !TIERS.includes(tier)) return {}
    return { present: true, ...readTier(config, tier) }
  }
  agyModeDefaults.delegation = () => readDelegationDefaults(config)
  agyModeDefaults.behavior = () => readBehaviorDefaults(config)
  /** The preflight command and timeout that gate `agy_review`. */
  agyModeDefaults.preflight = () => readPreflight(config)
  agyModeDefaults.reviewPolicy = () => readReviewPolicy(config)
  agyModeDefaults.guardrails = () => readGuardrails(config)
  agyModeDefaults.cli = () => readCliOptions(config)
  agyModeDefaults.safety = () => readCliSafety(config)
  /** PERF-01: standalone (default), attach (--server) or no-server (--no-server). */
  agyModeDefaults.serverMode = () => readServerMode(config)
  /** PERF-02: optional read-only custom agents for the plan and review tiers. */
  agyModeDefaults.agents = () => readAgents(config)
  /** ECO-03: optional agy project and Hosted Remote Agents switch. */
  agyModeDefaults.project = () => readProject(config)
  agyModeDefaults.remoteAgent = () => readRemoteAgent(config)
  /** UX-04: hidden-window desktop notification preferences. */
  agyModeDefaults.notifications = () => readNotificationSettings(config)
  agyModeDefaults.largeDiffMode = () => readLargeDiffMode(config)
  agyModeDefaults.redaction = () => readRedactionPolicy(config)
  agyModeDefaults.repo = () => readRepoPolicy(config)
  /** Cross-mode activation defaults (global switch + preset allow-list). */
  agyModeDefaults.activation = () => readActivationDefaults(config)
  /**
   * The executable override, when the page configured one.
   *
   * Both halves resolve the CLI here: the planner row runs it, and the Host
   * row probes `agy models` with it. Returning undefined means the static
   * fallback ('agy' on PATH) applies.
   */
  agyModeDefaults.command = () => {
    const raw = unwrap(config?.command)
    return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined
  }
  agyModeDefaults.all = () => readAllConfig(config)
  return agyModeDefaults
}

/**
 * Parse one `agy models` answer into ids.
 *
 * The CLI prints `id<TAB>Display name` per line, and a signed-out run answers on
 * stderr with nothing on stdout, so an empty result is a normal outcome rather
 * than an error to raise.
 * @param stdout - raw command output.
 */
export function parseModelCatalog(stdout) {
  return String(stdout ?? '')
    .split(/\r?\n/)
    .map(line => line.split('\t')[0].trim())
    .filter(line => line.length > 0 && !/\s/.test(line))
}

/**
 * Read an `agy --help` answer into the capability matrix the doctor reports
 * (UX-07).
 *
 * `flags` keeps the original five switches so old clients and tests stay
 * honest; `capabilities` is the 1.6.x matrix. Subcommands are matched only at
 * the start of a help line, so a description that happens to contain the word
 * "usage" cannot turn into a false positive.
 *
 * @param helpText - combined stdout/stderr of `agy --help`.
 */
export function parseCliCapabilities(helpText) {
  const text = String(helpText ?? '')
  return {
    flags: {
      stdin: /--input-format/i.test(text),
      streamJson: /stream-json/i.test(text),
      jsonSchema: /--json-schema/i.test(text),
      disableSlashCommands: /--disable-slash-commands/i.test(text),
      addDir: /--add-dir/i.test(text),
    },
    capabilities: {
      sandbox: /(?:^|\s)--sandbox\b/m.test(text),
      settings: /(?:^|\s)--settings\b/m.test(text),
      server: /(?:^|\s)--server\b/m.test(text),
      agent: /(?:^|\s)--agent\b/m.test(text),
      // Same help entry only: a 1.5.x `--input-format` (text) followed on the
      // same line by an unrelated `--output-format stream-json` must not read
      // as streamed *input*. The negative lookahead stops at the next flag.
      streamJsonInput: /--input-format(?:(?!--)[^\n])*\bstream-json\b/i.test(text),
      usage: /^\s*usage\s{2,}\S/m.test(text),
      conversations: /^\s*conversations\s{2,}\S/m.test(text),
    },
  }
}
