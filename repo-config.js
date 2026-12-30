/*
 * Antigravity planner mode — repository-level review policy.
 *
 * A checkout may carry a `.dsh-agy.json` that answers the questions the Host
 * row cannot: this repository's review red lines, the focus reviewers should
 * keep, paths that are noise here, and the command that proves the tree works.
 * The file belongs to the project, so it travels with the code instead of
 * living in one user's profile.
 *
 * It is also a file the *agent* can edit, which is why everything here is
 * bounded and why the caller must decide what to trust: the parser only
 * normalizes, and `index.js` refuses the parts that could weaken the gate when
 * the file was touched by the change under review.
 *
 * No DSH imports; a test drives the parser and the glob matcher directly.
 *
 * @module dsh-agy-mode/repo-config
 */

import { lstat, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

/** File name at the repository root. */
export const REPO_CONFIG_NAME = '.dsh-agy.json'
/** Refuse anything larger: this is policy, not data. */
export const MAX_REPO_CONFIG_BYTES = 32 * 1024

/**
 * Single source of truth for the `.dsh-agy.json` contract. The runtime parser
 * below and the published JSON Schema (`schema/dsh-agy.schema.json`, generated
 * by `scripts/build-repo-schema.mjs`) both read these bounds, so the editor
 * contract and the tolerant runtime normalization cannot drift apart.
 */
export const REPO_CONFIG_SPEC = Object.freeze({
  rubric: Object.freeze({
    type: 'string-list',
    maxItems: 10,
    maxLength: 240,
    default: Object.freeze([]),
    description: 'Review red lines the repository wants every review to check.',
  }),
  focus: Object.freeze({
    type: 'string-list',
    maxItems: 8,
    maxLength: 80,
    default: Object.freeze([]),
    description: 'Review focus areas such as security, tests or migration safety.',
  }),
  profile: Object.freeze({
    type: 'string',
    maxLength: 40,
    pattern: '^[a-z0-9-]+$',
    description: 'Optional built-in review profile id applied by default (for example security, performance, accessibility or api-compatibility).',
  }),
  ignoreGlobs: Object.freeze({
    type: 'string-list',
    maxItems: 32,
    maxLength: 160,
    default: Object.freeze([]),
    description: 'Repository-relative globs kept out of the review diff entirely.',
  }),
  downweightGlobs: Object.freeze({
    type: 'string-list',
    maxItems: 32,
    maxLength: 160,
    default: Object.freeze([]),
    description: 'Globs whose diff hunks are deprioritized when the diff must be clipped.',
  }),
  redactionPatterns: Object.freeze({
    type: 'string-list',
    maxItems: 16,
    maxLength: 160,
    default: Object.freeze([]),
    description: 'Extra regular expressions appended to the built-in secret redaction detectors; built-ins cannot be disabled.',
  }),
  preflightCommand: Object.freeze({
    type: 'string',
    maxLength: 500,
    pattern: '\\S',
    description: 'Local verification command run before review when repo preflight is enabled and the file is trusted.',
  }),
})

/**
 * Maximum number of directory layers considered in one monorepo lookup.
 *
 * The walk goes from the repository root down to the review directory. A
 * pathological checkout cannot make a single review read an unbounded number
 * of policy files: the root layer and the deepest layers still participate,
 * while skipped middle layers are reported in a warning by the caller.
 */
export const MAX_REPO_CONFIG_LAYERS = 32

const MAX_RUBRIC = REPO_CONFIG_SPEC.rubric.maxItems
const MAX_RUBRIC_CHARS = REPO_CONFIG_SPEC.rubric.maxLength
const MAX_FOCUS = REPO_CONFIG_SPEC.focus.maxItems
const MAX_FOCUS_CHARS = REPO_CONFIG_SPEC.focus.maxLength
const MAX_GLOBS = REPO_CONFIG_SPEC.ignoreGlobs.maxItems
const MAX_GLOB_CHARS = REPO_CONFIG_SPEC.ignoreGlobs.maxLength
const MAX_REDACTION_PATTERNS = REPO_CONFIG_SPEC.redactionPatterns.maxItems
const MAX_REDACTION_PATTERN_CHARS = REPO_CONFIG_SPEC.redactionPatterns.maxLength
const MAX_PREFLIGHT_CHARS = REPO_CONFIG_SPEC.preflightCommand.maxLength

/** Escape one glob segment for a regular expression. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Compile one glob (`*`, `**`, `?`) into an anchored RegExp.
 *
 * The translation is linear in the pattern — no nested quantifiers — so a
 * hostile pattern cannot make the matcher backtrack exponentially.
 * @param pattern - repository-relative glob.
 */
export function compileGlob(pattern) {
  let source = ''
  let index = 0
  while (index < pattern.length) {
    const char = pattern[index]
    if (char === '*') {
      if (pattern[index + 1] === '*') {
        // `**/` matches any number of directories, `**` matches anything.
        if (pattern[index + 2] === '/') {
          source += '(?:.*/)?'
          index += 3
        } else {
          source += '.*'
          index += 2
        }
      } else {
        source += '[^/]*'
        index += 1
      }
    } else if (char === '?') {
      source += '[^/]'
      index += 1
    } else {
      source += escapeRegExp(char)
      index += 1
    }
  }
  try {
    return new RegExp(`^${source}$`)
  } catch {
    return undefined
  }
}

/**
 * Compile the patterns of one config field.
 * @param patterns - raw glob strings.
 */
export function compileGlobs(patterns) {
  if (!Array.isArray(patterns)) return []
  const out = []
  for (const pattern of patterns.slice(0, MAX_GLOBS)) {
    if (typeof pattern !== 'string' || pattern.trim().length === 0) continue
    const compiled = compileGlob(pattern.trim())
    if (compiled !== undefined) out.push(compiled)
  }
  return out
}

/** Whether a repository-relative path matches any compiled glob. */
export function matchesAny(matchers, relPath) {
  if (!Array.isArray(matchers) || matchers.length === 0) return false
  const path = String(relPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
  return matchers.some(matcher => matcher instanceof RegExp && matcher.test(path))
}

/** Keep the strings of one bounded list. */
function strings(value, maxItems, maxChars) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (text.length === 0) continue
    out.push(text.length > maxChars ? text.slice(0, maxChars) : text)
    if (out.length >= maxItems) break
  }
  return out
}

/**
 * Normalize a parsed `.dsh-agy.json`.
 *
 * Unknown keys are ignored; `allowedRoots` is deliberately *dropped* with a
 * warning: this file is agent-writable, and letting it widen the directories
 * `agy` may read would be a sandbox escape. Roots come from the Host row only.
 * `redactSecrets` is likewise ignored: repository config may append redaction
 * patterns, never disable the built-in detectors.
 * @param raw - parsed JSON value.
 * @returns `{ config?, warnings }`.
 */
export function normalizeRepoConfig(raw) {
  const warnings = []
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { warnings: ['repo config is not a JSON object; ignored'] }
  }
  if (raw.allowedRoots !== undefined) {
    warnings.push('allowedRoots in .dsh-agy.json is ignored on purpose; configure it on the Plugins page')
  }
  if (raw.redactSecrets !== undefined) {
    warnings.push('redactSecrets in .dsh-agy.json is ignored on purpose; built-in secret redaction cannot be disabled from the repository')
  }
  const config = {}
  const rubric = strings(raw.rubric, MAX_RUBRIC, MAX_RUBRIC_CHARS)
  if (rubric.length > 0) config.rubric = rubric
  const focus = strings(raw.focus, MAX_FOCUS, MAX_FOCUS_CHARS)
  if (focus.length > 0) config.focus = focus
  if (typeof raw.profile === 'string') {
    const profile = raw.profile.trim().toLowerCase()
    if (profile.length >= 1 && profile.length <= REPO_CONFIG_SPEC.profile.maxLength
      && new RegExp(REPO_CONFIG_SPEC.profile.pattern).test(profile)) {
      config.profile = profile
    }
  }
  const ignoreGlobs = strings(raw.ignoreGlobs, MAX_GLOBS, MAX_GLOB_CHARS)
  if (ignoreGlobs.length > 0) config.ignoreGlobs = ignoreGlobs
  const downweightGlobs = strings(raw.downweightGlobs, MAX_GLOBS, MAX_GLOB_CHARS)
  if (downweightGlobs.length > 0) config.downweightGlobs = downweightGlobs
  const redactionPatterns = strings(raw.redactionPatterns, MAX_REDACTION_PATTERNS, MAX_REDACTION_PATTERN_CHARS)
  if (redactionPatterns.length > 0) config.redactionPatterns = redactionPatterns
  if (typeof raw.preflightCommand === 'string') {
    const command = raw.preflightCommand.trim()
    if (command.length > 0) config.preflightCommand = command.slice(0, MAX_PREFLIGHT_CHARS)
  }
  return { ...Object.keys(config).length === 0 ? {} : { config }, warnings }
}

/** Normalize one layer's directory prefix to a repository-relative POSIX path. */
function normalizeLayerDir(relDir) {
  const raw = String(relDir ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
  if (raw === '' || raw === '.') return ''
  return raw.split('/').filter(segment => segment !== '' && segment !== '.').join('/')
}

/**
 * Validate one glob declared by a nested (non-root) package policy.
 *
 * Nested layers are less authoritative than the repository root and describe
 * one subtree, so their globs must stay inside that subtree. Rejected are:
 * absolute paths (POSIX or drive-qualified), Windows drive/UNC forms,
 * backslash-separated traversals, any `..` path segment, NUL/control
 * characters, and leading-negation globs (`!foo`), which would silently
 * invert the allow-by-ignore contract.
 *
 * @param pattern - raw glob string from a nested `.dsh-agy.json`.
 * @returns `{ ok: true, value }` with a normalized POSIX pattern, or
 *   `{ ok: false, reason }`.
 */
export function validateScopedRepoGlob(pattern) {
  const raw = typeof pattern === 'string' ? pattern.trim() : ''
  if (raw.length === 0) return { ok: false, reason: 'empty pattern' }
  if (raw.includes('\0') || /[\r\n]/.test(raw)) return { ok: false, reason: 'control characters are not allowed' }
  if (raw.startsWith('!')) return { ok: false, reason: 'negated patterns are not allowed' }
  if (isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.startsWith('/')) {
    return { ok: false, reason: 'absolute paths are not allowed' }
  }
  const normalized = raw.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return { ok: false, reason: 'absolute paths are not allowed' }
  }
  let value = normalized
  while (value.startsWith('./')) value = value.slice(2)
  if (value.length === 0) return { ok: false, reason: 'empty pattern' }
  if (value.startsWith('!')) return { ok: false, reason: 'negated patterns are not allowed' }
  if (value.split('/').some(segment => segment === '..')) {
    return { ok: false, reason: '".." traversal is not allowed' }
  }
  return { ok: true, value }
}

/**
 * Scope a nested layer's glob to its package directory.
 *
 * The repository-relative result starts with the layer prefix, so a compiled
 * matcher cannot address the repository root, a sibling package or anything
 * outside the layer's own subtree. The root layer (empty prefix) passes its
 * patterns through untouched.
 * A nested pattern that already starts with its own repository-relative
 * directory prefix is accepted as-is (idempotent), so a package policy may use
 * either package-relative globs (the common convention) or the same
 * repository-relative spelling as the root policy without being double-
 * prefixed. A pattern for another directory never escapes: without this
 * layer's exact prefix it is treated as package-relative and scoped.
 *
 * @param relDir - repository-relative directory of the layer (POSIX or native).
 * @param pattern - raw glob.
 * @returns `{ ok, value? }` or `{ ok: false, reason }`.
 */
export function scopeRepoGlob(relDir, pattern) {
  const base = normalizeLayerDir(relDir)
  if (base === '') return { ok: true, value: String(pattern ?? '').trim() }
  const checked = validateScopedRepoGlob(pattern)
  if (!checked.ok) return checked
  const prefix = `${base}/`
  return { ok: true, value: checked.value.startsWith(prefix) ? checked.value : `${prefix}${checked.value}` }
}

/**
 * Merge normalized repository policy layers from root to leaf.
 *
 * Semantics (ECO-02), chosen so a less authoritative nested layer can only add
 * advisory or stricter rules and never remove what an upper layer demanded:
 *   - `rubric`, `focus`: appended root→leaf, de-duplicated, capped at the
 *     schema limits.
 *   - `ignoreGlobs`: appended root→leaf. Each nested layer's globs are
 *     validated and prefixed with that layer's directory, so they can only
 *     ignore paths inside their own package. Rejected globs are reported in
 *     `warnings` and dropped.
 *   - `downweightGlobs`: same scoped append semantics as `ignoreGlobs`; they
 *     only change clipping priority and never remove files from a review.
 *   - `redactionPatterns`: appended root→leaf (redaction is tightening only;
 *     built-in detectors cannot be disabled), capped at the schema limit.
 *   - `profile`, `preflightCommand`: scalar overrides; the deepest trusted
 *     layer that sets the field wins, otherwise the value is inherited from
 *     the nearest upper layer that set it.
 *
 * The function expects already normalized per-layer configs (limits and types
 * are enforced by `normalizeRepoConfig` for each file) and re-applies every
 * final count/length bound so the merged contract matches the schema.
 *
 * @param layers - array of `{ relDir, config, label? }`, root first.
 * @returns `{ config?, warnings }`.
 */
export function mergeRepoConfigLayers(layers) {
  const warnings = []
  const list = Array.isArray(layers) ? layers : []
  const spec = REPO_CONFIG_SPEC
  const out = {
    rubric: [],
    focus: [],
    ignoreGlobs: [],
    downweightGlobs: [],
    redactionPatterns: [],
  }
  const limits = {
    rubric: [spec.rubric.maxItems, spec.rubric.maxLength],
    focus: [spec.focus.maxItems, spec.focus.maxLength],
    ignoreGlobs: [spec.ignoreGlobs.maxItems, spec.ignoreGlobs.maxLength],
    downweightGlobs: [spec.downweightGlobs.maxItems, spec.downweightGlobs.maxLength],
    redactionPatterns: [spec.redactionPatterns.maxItems, spec.redactionPatterns.maxLength],
  }
  const seen = Object.fromEntries(Object.keys(out).map(field => [field, new Set()]))
  const truncated = new Set()

  const addItem = (field, value, label) => {
    const [maxItems, maxLength] = limits[field]
    if (typeof value !== 'string') return
    const text = value.trim()
    if (text.length === 0) return
    if (text.length > maxLength) {
      warnings.push(`${label} ${field} entry exceeds ${maxLength} characters after scoping; ignored`)
      return
    }
    if (seen[field].has(text)) return
    if (out[field].length >= maxItems) {
      if (!truncated.has(field)) {
        truncated.add(field)
        warnings.push(`${field} exceeds ${maxItems} entries after merging repository layers; extra entries ignored`)
      }
      return
    }
    seen[field].add(text)
    out[field].push(text)
  }

  let profile
  let preflightCommand
  for (const layer of list) {
    const base = normalizeLayerDir(layer?.relDir)
    const config = layer?.config
    if (config === null || typeof config !== 'object' || Array.isArray(config)) continue
    const label = typeof layer?.label === 'string' && layer.label.length > 0
      ? layer.label
      : base === '' ? REPO_CONFIG_NAME : `${base}/${REPO_CONFIG_NAME}`
    for (const field of ['rubric', 'focus', 'redactionPatterns']) {
      if (!Array.isArray(config[field])) continue
      for (const raw of config[field]) addItem(field, raw, label)
    }
    for (const field of ['ignoreGlobs', 'downweightGlobs']) {
      if (!Array.isArray(config[field])) continue
      for (const raw of config[field]) {
        if (base === '') {
          // The root policy is the trust anchor and keeps its historical
          // repository-relative glob syntax verbatim.
          addItem(field, raw, label)
          continue
        }
        const scoped = scopeRepoGlob(base, raw)
        if (!scoped.ok) {
          warnings.push(`${label} ${field} entry ${JSON.stringify(raw)} rejected: ${scoped.reason}`)
          continue
        }
        addItem(field, scoped.value, label)
      }
    }
    if (typeof config.profile === 'string' && config.profile.length > 0) {
      profile = config.profile
    }
    if (typeof config.preflightCommand === 'string' && config.preflightCommand.length > 0) {
      preflightCommand = config.preflightCommand
    }
  }

  const config = {}
  if (out.rubric.length > 0) config.rubric = out.rubric
  if (out.focus.length > 0) config.focus = out.focus
  if (profile !== undefined) config.profile = profile
  if (out.ignoreGlobs.length > 0) config.ignoreGlobs = out.ignoreGlobs
  if (out.downweightGlobs.length > 0) config.downweightGlobs = out.downweightGlobs
  if (out.redactionPatterns.length > 0) config.redactionPatterns = out.redactionPatterns
  if (preflightCommand !== undefined) config.preflightCommand = preflightCommand
  return {
    ...Object.keys(config).length === 0 ? {} : { config },
    warnings,
  }
}

/** Parse raw bytes into the normalized config; exported for tests. */
export function parseRepoConfig(text) {
  if (typeof text !== 'string' || text.trim().length === 0) return { warnings: ['repo config is empty; ignored'] }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return { warnings: ['repo config is not valid JSON; ignored'] }
  }
  return normalizeRepoConfig(parsed)
}

/**
 * Read and normalize a repository's `.dsh-agy.json`.
 *
 * The file must be a regular file (not a symlink) inside `root`; anything else
 * is reported as absent rather than followed. Absence is a normal state, so this
 * never throws.
 * @param root - repository root (or the workspace root outside Git).
 * @returns `{ config?, warnings, path }`.
 */
export async function readRepoConfig(root) {
  const base = resolve(root)
  const path = resolve(base, REPO_CONFIG_NAME)
  const warnings = []
  try {
    const link = await lstat(path)
    if (link.isSymbolicLink() || !link.isFile()) {
      return { warnings: [`${REPO_CONFIG_NAME} is not a regular file; ignored`], path }
    }
    if (link.size > MAX_REPO_CONFIG_BYTES) {
      return { warnings: [`${REPO_CONFIG_NAME} is larger than ${MAX_REPO_CONFIG_BYTES} bytes; ignored`], path }
    }
    const real = await realpath(path)
    // Compare against the canonical root: on macOS /var/… resolves to
    // /private/var/…, and a lexical relative() then wrongly reports an escape.
    let realBase = base
    try {
      realBase = await realpath(base)
    } catch {}
    const rel = relative(realBase, real)
    if (rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) {
      return { warnings: [`${REPO_CONFIG_NAME} resolves outside the repository; ignored`], path }
    }
    const text = await readFile(real, 'utf8')
    return { ...parseRepoConfig(text), path }
  } catch {
    return { path }
  }
}
