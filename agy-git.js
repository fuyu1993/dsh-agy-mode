/*
 * Antigravity planner mode — git and prompt plumbing.
 *
 * Pure helpers over files, `git` output and prompt budgets: no services, no
 * closures over the plugin context, no DSH imports. `index.js` keeps the
 * behaviour (the review gate, the agy transport, the tools) and imports what it
 * needs from here, which is also what lets `node --test` exercise the fiddly
 * parts — unit conversion, diff priority, untracked-file filtering — without a
 * DSH installation.
 *
 * @module dsh-agy-mode/agy-git
 */

import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve, sep } from 'node:path'

/**
 * Byte ceiling for one argv string, per platform.
 *
 * Linux caps a single argument at MAX_ARG_STRLEN (131072 bytes), Windows at
 * ~32k UTF-16 units for the whole command line, and macOS has no per-string
 * limit at all (measured: 1,000,000 bytes passes, 1,200,000 fails with E2BIG).
 * Truncation is measured in characters today, so a CJK diff can occupy three
 * bytes per character and overflow a limit its character count says it fits.
 */
export const PROMPT_LIMIT_BYTES = process.platform === 'linux'
  ? 120_000
  : process.platform === 'win32'
    ? 26_000
    : 500_000

/**
 * Byte ceiling when the prompt is delivered over stdin instead of argv.
 *
 * Stdin bypasses OS argv limits (26KB on Windows, 120KB on Linux) and keeps
 * code/diff text out of process listings (`ps`), while still bounding memory.
 */
export const STDIN_PROMPT_LIMIT_BYTES = 1_000_000

/** Maximum files walked during a lightweight non-Git workspace snapshot. */
export const NON_GIT_MAX_FILES = 200

/** Maximum directory nesting depth for a non-Git workspace snapshot. */
const NON_GIT_MAX_DEPTH = 6

/** Files deprioritized when a large diff must be clipped to fit budget. */
export const LOW_PRIORITY_DIFF_RE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock|go\.sum)$|\.(?:min\.js|min\.css|map|snap)$/i

/**
 * Untracked paths never worth spending review budget on. These are editor and
 * tool state directories, not deliverables: agy reading them costs tokens and
 * tells it nothing about the change under review.
 */
const UNTRACKED_NOISE_RE = /(?:^|\/)(?:\.idea|\.vscode|\.openidea|\.fleet|\.DS_Store|node_modules|coverage|\.nyc_output|dist|build|out|target|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.turbo|\.parcel-cache|\.next|\.nuxt)(?:\/|$)/i

/**
 * How many units one string occupies against a platform prompt budget.
 *
 * win32 counts UTF-16 code units (`CreateProcess` limit) while POSIX counts
 * UTF-8 bytes. Mixing them up is what lets a CJK prompt pass a character check
 * and then fail the spawn.
 */
export function promptUnits(text) {
  return process.platform === 'win32' ? text.length : Buffer.byteLength(text, 'utf8')
}

/**
 * Clip text to a budget measured in `promptUnits`, without splitting a
 * surrogate pair or a multi-byte character in half.
 * @param text - the text to clip.
 * @param limit - maximum units to keep.
 * @param note - appended when clipping happened; `{n}` receives the dropped count.
 */
export function clipToUnits(text, limit, note = '…[truncated {n}]') {
  if (limit <= 0) return ''
  if (promptUnits(text) <= limit) return text
  const suffix = note.replace('{n}', String(promptUnits(text) - limit))
  const budget = Math.max(0, limit - promptUnits(suffix))

  if (process.platform === 'win32') {
    let cut = Math.min(budget, text.length)
    // Never leave a lone high surrogate at the boundary.
    const code = text.charCodeAt(cut - 1)
    if (cut > 0 && code >= 0xd800 && code <= 0xdbff) cut -= 1
    return `${text.slice(0, cut)}${suffix}`
  }

  // Walk whole code points so the cut lands on a UTF-8 boundary.
  let used = 0
  let cut = 0
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8')
    if (used + size > budget) break
    used += size
    cut += char.length
  }
  return `${text.slice(0, cut)}${suffix}`
}

/**
 * Decode git's C-style quoting of exactly one path token, without trimming
 * unquoted paths: a filename may legitimately end in a space, and git does not
 * quote spaces the way it quotes tabs or non-ASCII bytes.
 * @param raw - one exact token, possibly quoted.
 */
function decodeGitQuotedPath(raw) {
  if (!(raw.startsWith('"') && raw.endsWith('"'))) return raw
  const inner = raw.slice(1, -1)
  const simple = { '\\': '\\', '"': '"', t: '\t', n: '\n', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v' }
  let out = ''
  /** Bytes of one run of octal escapes, decoded together as UTF-8. */
  let octets = []
  const flushOctets = () => {
    if (octets.length === 0) return
    out += Buffer.from(octets).toString('utf8')
    octets = []
  }
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index]
    if (char !== '\\') {
      flushOctets()
      out += char
      continue
    }
    const next = inner.slice(index + 1, index + 4)
    if (/^[0-7]{3}$/.test(next)) {
      octets.push(Number.parseInt(next, 8) & 0xff)
      index += 3
      continue
    }
    flushOctets()
    const escaped = inner[index + 1]
    if (escaped === undefined) {
      out += '\\'
      break
    }
    out += simple[escaped] ?? escaped
    index += 1
  }
  flushOctets()
  return out
}

/**
 * Unquote a git C-quoted path (status porcelain, diff headers, rename lines).
 *
 * With the default `core.quotepath=true`, git escapes every byte outside ASCII
 * as `\NNN` octal, so a Chinese path arrives as `"\344\270\255..."`. Decoding
 * only the C escapes left those bytes as literal backslash text, which then
 * failed `lstat` and was dropped from fingerprints and diffs. Consecutive octal
 * escapes are therefore collected as bytes and decoded as UTF-8 together;
 * mixing them into the string one at a time would split a multi-byte character.
 * @param raw - one path as git printed it, possibly quoted.
 */
export function unquoteGitPath(raw) {
  return decodeGitQuotedPath(String(raw ?? '').trim())
}

/** Read one C-quoted path token starting at `start`, returning its raw span. */
function readGitQuotedToken(text, start) {
  if (text[start] !== '"') return undefined
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (char === '"') return { raw: text.slice(start, index + 1), end: index + 1 }
  }
  return undefined
}

/** Parse `git status --porcelain -uall` output into display lines and untracked paths. */
export function parsePorcelainStatus(stdout) {
  const lines = stdout.split(/\r?\n/).filter(line => line.length >= 4)
  const files = lines.map(line => line.trim())
  const untracked = []
  for (const line of lines) {
    if (!line.startsWith('?? ')) continue
    const path = unquoteGitPath(line.slice(3))
    if (path.length > 0 && !path.endsWith('/')) untracked.push(path)
  }
  return { files, untracked }
}

/**
 * The path out of one trimmed porcelain display line.
 *
 * `parsePorcelainStatus` trims each line (`M  src/a.js` → `M src/a.js`), so the
 * status columns are no longer fixed-width. The path starts after the last
 * whitespace in the leading status run, which is either one or two characters.
 * @param line - one trimmed porcelain line.
 */
export function porcelainPath(line) {
  return unquoteGitPath(line.replace(/^[ MADRCU?!]{1,2}\s+/, ''))
}

/**
 * Decode one path from a `diff --git`-style header line (rename/copy/---/+++).
 * Quoted tokens are decoded exactly; unquoted tokens may carry a trailing tab
 * (git appends one after `---`/`+++` paths) or timestamp, which is dropped.
 */
function decodeDiffHeaderToken(rest) {
  if (rest.startsWith('"')) {
    const token = readGitQuotedToken(rest, 0)
    return token === undefined ? undefined : decodeGitQuotedPath(token.raw)
  }
  const tab = rest.indexOf('\t')
  return tab === -1 ? rest : rest.slice(0, tab)
}

/**
 * Parse the two paths of a `diff --git` line.
 *
 * Git only C-quotes the side that needs it (tab, quote, backslash, non-ASCII
 * with `core.quotepath=true`), so a rename can mix quoted and unquoted sides.
 * Spaces and a literal ` b/` are not quoted: for a modification the header is
 * `a/<p> b/<p>`, so the correct boundary is the unique split where both sides
 * decode to the same path. Unequal unquoted sides (a rename whose paths contain
 * spaces) are ambiguous from this line alone and return undefined, letting the
 * caller consult `rename to` / `+++` metadata instead of guessing.
 * @returns the `b/` path (repository-relative) when reliably parseable.
 */
function parseDiffGitHeaderPath(line) {
  const prefix = 'diff --git '
  if (!line.startsWith(prefix)) return undefined
  const payload = line.slice(prefix.length)
  if (payload.length === 0) return undefined
  const strip = (value, expected) => (value.startsWith(expected) && value.length > expected.length ? value.slice(expected.length) : undefined)

  if (payload.startsWith('"')) {
    const first = readGitQuotedToken(payload, 0)
    if (first === undefined || payload[first.end] !== ' ') return undefined
    const secondStart = first.end + 1
    let second
    if (payload[secondStart] === '"') {
      const token = readGitQuotedToken(payload, secondStart)
      if (token === undefined || token.end !== payload.length) return undefined
      second = decodeGitQuotedPath(token.raw)
    } else {
      second = payload.slice(secondStart)
    }
    const left = decodeGitQuotedPath(first.raw)
    if (strip(left, 'a/') === undefined) return undefined
    return strip(second, 'b/')
  }

  // First side unquoted, second side quoted: `a/plain name "b/tab\tname"`.
  for (let at = payload.indexOf(' "b/'); at !== -1; at = payload.indexOf(' "b/', at + 1)) {
    const token = readGitQuotedToken(payload, at + 1)
    if (token === undefined || token.end !== payload.length) continue
    const left = payload.slice(0, at)
    const right = decodeGitQuotedPath(token.raw)
    if (strip(left, 'a/') === undefined) continue
    return strip(right, 'b/')
  }

  // Both sides unquoted: find the ` b/` boundary where the paths agree.
  if (!payload.startsWith('a/')) return undefined
  for (let at = payload.indexOf(' b/', 2); at !== -1; at = payload.indexOf(' b/', at + 1)) {
    const left = payload.slice(2, at)
    const right = payload.slice(at + 3)
    if (left.length > 0 && left === right) return right
  }
  return undefined
}

/**
 * The repository-relative target path of one diff chunk.
 *
 * Understands unquoted headers (including paths with spaces and literal ` b/`),
 * C-quoted sides, mixed quoted/unquoted renames, and falls back to the file
 * metadata lines (`rename to`, `+++ b/...`, `--- a/...`, `rename from`) when
 * the `diff --git` line alone is ambiguous. Header scanning stops at the first
 * hunk or binary marker so added lines that happen to read `+++ b/...` can
 * never masquerade as a path. Returns undefined when no reliable path exists.
 * @param chunk - one diff chunk (or its first header line).
 */
export function diffChunkPath(chunk) {
  const lines = String(chunk ?? '').split(/\r?\n/)
  const fromHeader = parseDiffGitHeaderPath(lines[0] ?? '')
  if (fromHeader !== undefined) return fromHeader

  let target
  let source
  let plus
  let minus
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.startsWith('@@') || line.startsWith('GIT binary patch') || line.startsWith('Binary files ')) break
    const renameTo = /^(?:rename|copy) to (.*)$/.exec(line)
    if (renameTo !== null && target === undefined) {
      target = decodeDiffHeaderToken(renameTo[1])
      continue
    }
    const renameFrom = /^(?:rename|copy) from (.*)$/.exec(line)
    if (renameFrom !== null && source === undefined) {
      source = decodeDiffHeaderToken(renameFrom[1])
      continue
    }
    if (line.startsWith('+++ ') && plus === undefined) {
      const raw = decodeDiffHeaderToken(line.slice(4))
      if (raw !== undefined && raw !== '/dev/null' && raw.startsWith('b/') && raw.length > 2) plus = raw.slice(2)
      continue
    }
    if (line.startsWith('--- ') && minus === undefined) {
      const raw = decodeDiffHeaderToken(line.slice(4))
      if (raw !== undefined && raw !== '/dev/null' && raw.startsWith('a/') && raw.length > 2) minus = raw.slice(2)
    }
  }
  return target ?? plus ?? minus ?? source
}

/**
 * Clip a unified diff to a budget, keeping source files ahead of lockfiles
 * and generated bundles so noise does not crowd out real code changes.
 * @param diffText - the unified diff.
 * @param maxUnits - budget in `measure` units.
 * @param measure - unit counter; defaults to `promptUnits`.
 */
export function prioritizeAndClipDiff(diffText, maxUnits, measure = promptUnits, options = {}) {
  const highPriority = options.highPriorityFiles instanceof Set
    ? options.highPriorityFiles
    : new Set(Array.isArray(options.highPriorityFiles) ? options.highPriorityFiles : [])
  const downweight = Array.isArray(options.downweightMatchers) ? options.downweightMatchers : []
  const downweighted = file => file !== undefined && downweight.some(matcher => matcher instanceof RegExp && matcher.test(file))
  if (measure(diffText) <= maxUnits) return { diff: diffText, omittedFiles: [] }

  const chunks = diffText.split(/^(?=diff --git )/m).filter(chunk => chunk.length > 0)
  if (chunks.length <= 1) {
    const omitted = chunks.length === 1 ? [diffChunkPath(chunks[0])].filter(Boolean) : []
    return {
      diff: clipToUnits(diffText, maxUnits, `\n…[diff truncated at ${maxUnits} units; {n} omitted]`),
      omittedFiles: omitted,
    }
  }

  // Three tiers, most valuable first: files new since the previous review are
  // what the next round must judge; repo-config downweights sink below the rest.
  const high = []
  const primary = []
  const secondary = []
  const low = []
  for (const chunk of chunks) {
    const file = diffChunkPath(chunk)
    if (file !== undefined && highPriority.has(file)) high.push({ file, chunk })
    else if (file !== undefined && downweighted(file)) low.push({ file, chunk })
    else if (file !== undefined && LOW_PRIORITY_DIFF_RE.test(file)) secondary.push({ file, chunk })
    else primary.push({ file, chunk })
  }

  const kept = []
  const omittedFiles = []
  let used = 0
  const reserve = 256
  const limit = Math.max(0, maxUnits - reserve)

  for (const item of [...high, ...primary, ...secondary, ...low]) {
    const size = measure(item.chunk)
    if (used + size <= limit) {
      kept.push(item.chunk)
      used += size
      continue
    }
    if (kept.length === 0 && limit > 0) {
      kept.push(clipToUnits(item.chunk, limit, '\n…[file diff truncated]'))
      used = limit
    }
    if (item.file !== undefined) omittedFiles.push(item.file)
  }

  const suffix = omittedFiles.length === 0
    ? ''
    : `\n…[diff truncated at ${maxUnits} units; omitted/clipped files: ${omittedFiles.join(', ')}]`
  return { diff: `${kept.join('')}${suffix}`, omittedFiles }
}

/**
 * Split one unified diff into per-file chunks with a stable digest.
 *
 * The digest is what makes a re-review incremental: the same file with the same
 * content hashes identically two rounds apart, while a fixed file does not.
 * @param diffText - one unified diff, possibly several files.
 */
export function splitDiffChunks(diffText) {
  const chunks = String(diffText ?? '').split(/^(?=diff --git )/m).filter(chunk => chunk.length > 0)
  const out = []
  for (const chunk of chunks) {
    // Text before the first `diff --git` header is not a chunk; every header
    // chunk is kept, even when its path cannot be parsed, so an unparseable
    // path can never silently drop part of the change (REV-07).
    if (!chunk.startsWith('diff --git ')) continue
    const file = diffChunkPath(chunk)
    const hash = createHash('sha256').update(chunk).digest('hex').slice(0, 16)
    out.push(file === undefined
      ? { file: undefined, unknownPath: true, chunk, hash }
      : { file, chunk, hash })
  }
  return out
}

/** A `Map<file, hash>` of one diff, for comparing a later round with this one. */
export function diffFileDigests(diffText) {
  const map = new Map()
  for (const { file, hash } of splitDiffChunks(diffText)) {
    // An unparseable chunk has no file key to track; it is kept in the diff but
    // cannot participate in per-file incremental comparison.
    if (typeof file === 'string' && file.length > 0) map.set(file, hash)
  }
  return map
}

/**
 * Compare the current diff's files against a previous review's digests.
 *
 * `chunks` are the chunks actually shown/reviewed this round. A clipped diff
 * only shows part of the change, so the previous round's files that are not in
 * it must not be reported as `reverted`, and files that were not shown must not
 * be reported as `unchanged`. Pass `options.allChunks` (the complete, unclipped
 * diff) when it is available: `reverted` is then computed against those chunks
 * while `unchanged`/`changed` cover only what is actually shown. Without
 * `allChunks`, an incomplete round suppresses the whole comparison and returns
 * empty arrays with `suppressed: true` — callers must skip their incremental
 * wording in that case rather than saying "no file changed".
 *
 * An unparseable chunk has no file name, so when one is present `reverted`
 * cannot be proven for any previous file and is suppressed as well; `changed`
 * and `unchanged` for the named shown files stay accurate.
 *
 * @param chunks - `splitDiffChunks()` for the shown diff.
 * @param previous - the previous review's `Map<file, hash>`, if any.
 * @param options - `{ clipped?: boolean, complete?: boolean, allChunks?: Array }`.
 * @returns `{ changed, unchanged, reverted, suppressed }`.
 */
export function compareDiffSince(chunks, previous, options = {}) {
  const opts = options !== null && typeof options === 'object' ? options : {}
  const shown = Array.isArray(chunks) ? chunks : []
  const hasAll = Array.isArray(opts.allChunks)
  const all = hasAll ? opts.allChunks : shown
  const complete = opts.complete !== false && opts.clipped !== true
  if (!complete && !hasAll) return { changed: [], unchanged: [], reverted: [], suppressed: true }

  const changed = []
  const unchanged = []
  const reverted = []
  for (const item of shown) {
    const file = item?.file
    if (typeof file !== 'string' || file.length === 0) continue
    if (previous instanceof Map && previous.get(file) === item.hash) unchanged.push(file)
    else changed.push(file)
  }
  const hasUnknown = items => items.some((item) => typeof item?.file !== 'string' || item.file.length === 0)
  const allHasUnknown = hasUnknown(all)
  const shownHasUnknown = hasUnknown(shown)
  if (previous instanceof Map && !allHasUnknown) {
    const allFiles = new Set()
    for (const item of all) {
      const file = item?.file
      if (typeof file === 'string' && file.length > 0) allFiles.add(file)
    }
    for (const file of previous.keys()) {
      if (typeof file === 'string' && file.length > 0 && !allFiles.has(file)) reverted.push(file)
    }
  }
  // Reaching here means either the round was complete or `allChunks` was
  // supplied; only an unparseable chunk leaves part of the comparison unproven.
  return { changed, unchanged, reverted, suppressed: allHasUnknown || shownHasUnknown }
}

/** Count added and removed content lines in one unified diff. */
export function countChangedLines(diffText) {
  const matches = String(diffText ?? '').match(/^[+-](?![+-]{2})/gm)
  return matches === null ? 0 : matches.length
}

const DOC_FILE_RE = /\.(?:md|mdx|txt|rst|adoc)$/i
const DOC_BASENAME_RE = /^(?:README|CHANGELOG|CONTRIBUTING|LICENSE)(?:\.[^/]+)?$/i
/** Files whose change could weaken policy, tooling or a build: never auto-downgraded. */
const SENSITIVE_REVIEW_RE = /(?:^|\/)(?:\.dsh-agy\.json|package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock|go\.sum|\.gitlab-ci\.yml)$|\.github\/|\.(?:ya?ml|toml|ini)$/i

/** Default touched-file ceiling for a docs-only downgrade (a mass rewrite is not "tiny"). */
export const ADAPTIVE_DOCS_MAX_FILES = 20
/** Default changed-line ceiling for a docs-only downgrade. */
export const ADAPTIVE_DOCS_MAX_LINES = 400
/** Default touched-file ceiling for an opted-in tiny code downgrade. */
export const ADAPTIVE_CODE_MAX_FILES = 3

/** Whether one review path is documentation rather than code or config. */
export function isDocFile(relPath) {
  const normalized = String(relPath ?? '').replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? normalized
  return DOC_FILE_RE.test(normalized) || DOC_BASENAME_RE.test(base)
}

/** Whether one review path is config/tooling sensitive enough to keep the strong tier. */
export function isSensitiveReviewFile(relPath) {
  const normalized = String(relPath ?? '').replace(/\\/g, '/')
  return SENSITIVE_REVIEW_RE.test(normalized)
}

/**
 * Whether a review this small may run on the cheap consult tier.
 *
 * Deliberately conservative: explicit model/effort, screenshots, artifacts,
 * a re-review after a failure, omitted files or a clipped diff all keep the
 * strong tier. The caller still enforces the tier switches and passes the same
 * schema and gate — only the model changes.
 *
 * Two separate switches, because "few lines" is not "low risk" (V1-FIX-02):
 * documentation only downgrades under `enabled`, while source code needs the
 * explicit `tinyCode` opt-in. The docs branch still has size ceilings — a mass
 * documentation rewrite is not a small change.
 *
 * @param collected - `collectDiff()`'s result.
 * @param options.enabled - the user's opt-in for the docs path.
 * @param options.tinyCode - separate opt-in for a small source change.
 * @param options.maxLines - changed-line ceiling for an opted-in tiny change.
 * @param options.maxFiles - touched-file ceiling for an opted-in tiny change.
 * @param options.docsMaxLines - changed-line ceiling for the docs path.
 * @param options.docsMaxFiles - touched-file ceiling for the docs path.
 */
export function classifyAdaptiveReview(collected, options = {}) {
  const bounded = (raw, fallback, min, max) => (Number.isFinite(raw)
    ? Math.max(min, Math.min(max, Math.trunc(raw)))
    : fallback)
  const maxLines = bounded(options.maxLines, 30, 5, 200)
  const maxFiles = bounded(options.maxFiles, ADAPTIVE_CODE_MAX_FILES, 1, 50)
  const docsMaxLines = bounded(options.docsMaxLines, ADAPTIVE_DOCS_MAX_LINES, 10, 20_000)
  const docsMaxFiles = bounded(options.docsMaxFiles, ADAPTIVE_DOCS_MAX_FILES, 1, 200)
  // Source code never downgrades on size alone; only this explicit switch does.
  const tinyCode = options.tinyCode === true
  if (options.enabled !== true) return { eligible: false }
  if (collected === undefined || collected === null || collected.empty === true) return { eligible: false }
  if (collected.clipped === true) return { eligible: false }
  if (Array.isArray(collected.omittedUntracked) && collected.omittedUntracked.length > 0) return { eligible: false }
  // `collected.files` comes from `git status`, i.e. uncommitted paths only. A
  // task that committed a large or sensitive change and then edited a README
  // would look docs-only if the diff chunks were ignored. Take the union, and
  // split porcelain rename lines (`R old -> new`) into both paths.
  const fromStatus = (Array.isArray(collected.files) ? collected.files : []).flatMap((line) => {
    const raw = String(line).replace(/^[ MADRCU?!]{1,2}\s+/, '')
    if (raw.includes(' -> ')) {
      return raw.split(' -> ').map(part => part.trim().replace(/^"(.*)"$/, '$1'))
    }
    return [porcelainPath(line)]
  })
  const diffChunks = splitDiffChunks(collected.diff)
  const unknownDiffPaths = diffChunks.filter(item => item.file === undefined).length
  const fromDiff = diffChunks.map(chunk => chunk.file).filter(file => typeof file === 'string' && file.length > 0)
  const files = [...new Set([...fromStatus, ...fromDiff])].filter(path => typeof path === 'string' && path.length > 0)
  // An unparseable chunk could hold a sensitive file; never downgrade a diff we
  // cannot attribute per file.
  if (files.length === 0 || unknownDiffPaths > 0 || files.some(isSensitiveReviewFile)) return { eligible: false, files }
  const lines = countChangedLines(collected.diff)
  if (files.every(isDocFile)) {
    if (files.length > docsMaxFiles) return { eligible: false, reason: 'docs-too-many-files', lines, files }
    if (lines > docsMaxLines) return { eligible: false, reason: 'docs-too-large', lines, files }
    return { eligible: true, reason: 'docs-only', lines, files }
  }
  if (!tinyCode) return { eligible: false, reason: 'code-needs-tiny-review-opt-in', lines, files }
  if (lines > 0 && lines <= maxLines && files.length <= maxFiles) {
    return { eligible: true, reason: `${lines} lines`, lines, files }
  }
  return { eligible: false, lines, files }
}

/**
 * Whether an untracked path is editor/tool state rather than a deliverable.
 * @param relPath - repository-relative path.
 */
export function isUntrackedNoise(relPath) {
  return UNTRACKED_NOISE_RE.test(relPath)
}

/**
 * Lightweight, symlink-safe snapshot of a non-Git directory.
 *
 * Walks `cwd` up to `maxDepth` / `maxFiles`, skipping `.git`, symlinks, and
 * `UNTRACKED_NOISE_RE` directories so prototype folders (HTML/SVG/scripts)
 * support both read-only shell detection and diff-first reviews.
 * @param cwd - workspace root directory.
 * @param options - `{ maxFiles, maxDepth }`.
 * @returns `{ entries: Array<{ relPath, size, mtimeMs }>, skippedNoise: number, truncated: boolean }`.
 */
export async function workspaceSnapshot(cwd, { maxFiles = NON_GIT_MAX_FILES, maxDepth = NON_GIT_MAX_DEPTH } = {}) {
  const root = resolve(cwd)
  const entries = []
  let skippedNoise = 0
  let truncated = false

  async function walk(dir, prefix, depth) {
    if (entries.length >= maxFiles) {
      truncated = true
      return
    }
    let items
    try {
      items = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    items.sort((a, b) => a.name.localeCompare(b.name))
    for (const item of items) {
      if (entries.length >= maxFiles) {
        truncated = true
        return
      }
      if (item.name === '.git') continue
      const relPath = prefix === '' ? item.name : `${prefix}/${item.name}`
      if (isUntrackedNoise(relPath)) {
        skippedNoise += 1
        continue
      }
      if (item.isSymbolicLink()) continue
      const absPath = join(dir, item.name)
      if (item.isDirectory()) {
        if (depth < maxDepth) await walk(absPath, relPath, depth + 1)
        continue
      }
      if (!item.isFile()) continue
      try {
        const info = await lstat(absPath)
        if (info.isSymbolicLink() || !info.isFile()) continue
        entries.push({ relPath, size: info.size, mtimeMs: Math.trunc(info.mtimeMs) })
      } catch {
        // File vanished mid-walk; ignore.
      }
    }
  }

  await walk(root, '', 0)
  return { entries, skippedNoise, truncated }
}

/**
 * Format untracked non-binary text files into synthetic diff blocks within a
 * unit budget. Editor state directories are skipped before they consume any.
 * @param cwd - repository root.
 * @param untracked - repository-relative untracked paths.
 * @param budgetUnits - budget in `promptUnits`.
 * @param measure - unit counter; defaults to `promptUnits`.
 */
export async function collectUntrackedDiffs(cwd, untracked, budgetUnits, measure = promptUnits) {
  const wanted = untracked.filter(path => !isUntrackedNoise(path))
  const noisy = untracked.filter(path => isUntrackedNoise(path))
  if (wanted.length === 0 || budgetUnits <= 256) {
    return { text: '', omitted: [...wanted], skippedNoise: noisy.length }
  }
  const root = resolve(cwd)
  // `resolve` is not a canonical form: on macOS `/tmp/x` is a symlink to
  // `/private/tmp/x`, so a symlinked `cwd` made every ordinary file look like a
  // symlink (its real path differed from `resolve(cwd, relPath)`) and get
  // skipped. Compare against the real root instead.
  let realRoot
  try {
    realRoot = await realpath(cwd)
  } catch {
    realRoot = root
  }
  const blocks = []
  const omitted = []
  let remaining = budgetUnits

  for (const relPath of wanted) {
    const absPath = resolve(root, relPath)
    if (absPath !== root && !absPath.startsWith(`${root}${sep}`)) {
      omitted.push(relPath)
      continue
    }
    // `resolve` alone does not settle containment: a symlink inside the
    // repository can point anywhere, and both `stat` and `readFile` follow it.
    // An untracked `leak -> ~/.npmrc` would otherwise pass the path check and
    // have its target's bytes quoted into the diff sent to agy. `lstat` sees the
    // link itself, so a symlink is skipped rather than resolved.
    try {
      const link = await lstat(absPath)
      if (link.isSymbolicLink()) {
        omitted.push(`${relPath} (symlink)`)
        continue
      }
    } catch {
      omitted.push(relPath)
      continue
    }
    if (remaining < 200) {
      omitted.push(relPath)
      continue
    }
    let buf
    try {
      const info = await stat(absPath)
      if (!info.isFile()) continue
      if (info.size > 256 * 1024) {
        omitted.push(`${relPath} (${info.size} bytes)`)
        continue
      }
      // Re-check containment immediately before the read: the `lstat` above
      // already rejected a link, but the path could have been swapped for one
      // since. Checking after `readFile` would have read the target first and
      // then discarded it, which is the wrong order for the thing being avoided.
      const real = await realpath(absPath)
      if (real !== resolve(realRoot, relPath)) {
        omitted.push(`${relPath} (symlink)`)
        continue
      }
      buf = await readFile(absPath)
    } catch {
      omitted.push(relPath)
      continue
    }

    // Skip binary files containing NUL bytes in the leading sample.
    const sampleLen = Math.min(buf.length, 4096)
    let isBinary = false
    for (let i = 0; i < sampleLen; i++) {
      if (buf[i] === 0) {
        isBinary = true
        break
      }
    }
    if (isBinary) {
      omitted.push(`${relPath} (binary)`)
      continue
    }

    const content = buf.toString('utf8')
    const lines = content.length === 0 ? [] : content.replace(/\r\n/g, '\n').split('\n')
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
    const body = lines.map(line => `+${line}`).join('\n')
    const header = `diff --git a/${relPath} b/${relPath}\nnew file mode 100644\n--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${lines.length} @@\n`
    const fullBlock = `${header}${body}\n`
    if (measure(fullBlock) <= remaining) {
      blocks.push(fullBlock)
      remaining -= measure(fullBlock)
    } else if (blocks.length === 0 && remaining > measure(header) + 80) {
      const sliceLen = remaining - measure(header) - 64
      blocks.push(`${header}${clipToUnits(body, sliceLen, '\n…[new file truncated]')}\n`)
      remaining = 0
      omitted.push(`${relPath} (partial)`)
    } else {
      omitted.push(relPath)
    }
  }

  // Editor state is reported only as a count: naming those paths would put
  // them back in front of agy, which is what skipping them avoided.
  return { text: blocks.join(''), omitted, skippedNoise: noisy.length }
}
