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
const LOW_PRIORITY_DIFF_RE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock|go\.sum)$|\.(?:min\.js|min\.css|map|snap)$/i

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
 * Unquote a `git status --porcelain` path when git C-quotes special characters.
 *
 * With the default `core.quotepath=true`, git escapes every byte outside ASCII
 * as `\NNN` octal, so a Chinese path arrives as `"\344\270\255..."`. Decoding
 * only the C escapes left those bytes as literal backslash text, which then
 * failed `lstat` and was dropped from fingerprints and diffs. Consecutive octal
 * escapes are therefore collected as bytes and decoded as UTF-8 together;
 * mixing them into the string one at a time would split a multi-byte character.
 * @param raw - one path as git printed it, possibly quoted.
 */
function unquoteGitPath(raw) {
  const trimmed = raw.trim()
  if (!(trimmed.startsWith('"') && trimmed.endsWith('"'))) return trimmed
  const inner = trimmed.slice(1, -1)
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

/** Extract the `b/...` path from a `diff --git` chunk header. */
function diffChunkPath(chunk) {
  const firstLine = chunk.split(/\r?\n/, 1)[0] ?? ''
  const match = firstLine.match(/^diff --git a\/.+ b\/(.+)$/)
  return match === null ? undefined : unquoteGitPath(match[1])
}

/**
 * Clip a unified diff to a budget, keeping source files ahead of lockfiles
 * and generated bundles so noise does not crowd out real code changes.
 * @param diffText - the unified diff.
 * @param maxUnits - budget in `measure` units.
 * @param measure - unit counter; defaults to `promptUnits`.
 */
export function prioritizeAndClipDiff(diffText, maxUnits, measure = promptUnits) {
  if (measure(diffText) <= maxUnits) return { diff: diffText, omittedFiles: [] }

  const chunks = diffText.split(/^(?=diff --git )/m).filter(chunk => chunk.length > 0)
  if (chunks.length <= 1) {
    const omitted = chunks.length === 1 ? [diffChunkPath(chunks[0])].filter(Boolean) : []
    return {
      diff: clipToUnits(diffText, maxUnits, `\n…[diff truncated at ${maxUnits} units; {n} omitted]`),
      omittedFiles: omitted,
    }
  }

  const primary = []
  const secondary = []
  for (const chunk of chunks) {
    const file = diffChunkPath(chunk)
    if (file !== undefined && LOW_PRIORITY_DIFF_RE.test(file)) secondary.push({ file, chunk })
    else primary.push({ file, chunk })
  }

  const kept = []
  const omittedFiles = []
  let used = 0
  const reserve = 256
  const limit = Math.max(0, maxUnits - reserve)

  for (const item of [...primary, ...secondary]) {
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
