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
