/*
 * Antigravity planner — preflight command execution hardening (SEC-02).
 *
 * Preflight commands are repository-supplied shell lines. They run with a
 * minimal environment allowlist (so DSH credentials never leak into them), a
 * bounded head+tail output capture, and a deterministic command hash used by the
 * panel's one-time confirmation flow. Pure functions only; the review runtime
 * wires them into its subprocess spawn.
 *
 * @module dsh-agy-mode/planner/preflight-security
 */

import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

/** Exact names kept from the host environment (matched case-insensitively). */
export const PREFLIGHT_ENV_ALLOWLIST = Object.freeze([
  'PATH',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SHELL',
  'ComSpec',
  'SYSTEMROOT',
  'PATHEXT',
  'WINDIR',
  'LANG',
  'TERM',
  'COLORTERM',
  'NO_COLOR',
  'FORCE_COLOR',
  'CI',
  'NODE_ENV',
  'GOPATH',
  'GOROOT',
  'GOMODCACHE',
  'CARGO_HOME',
  'RUSTUP_HOME',
  'VIRTUAL_ENV',
  'PYTHONPATH',
  'JAVA_HOME',
  'NVM_DIR',
  'VOLTA_HOME',
  'PNPM_HOME',
])

/** Locale / desktop path families kept when explicitly set. */
export const PREFLIGHT_ENV_ALLOWLIST_PREFIXES = Object.freeze(['LC_', 'XDG_'])

/**
 * Defense in depth: even if a future allowlist entry looks harmless, any name
 * that smells like a credential is dropped.
 */
export const PREFLIGHT_ENV_DENY_RE = /TOKEN|SECRET|KEY|AUTH|PASS|CREDENTIAL|COOKIE|SESSION/i

const ALLOWLIST_SET = new Set(PREFLIGHT_ENV_ALLOWLIST.map(name => name.toUpperCase()))

/**
 * Build the filtered environment for one preflight subprocess.
 *
 * @param sourceEnv - environment to filter (defaults to `process.env`).
 * @returns a fresh object containing only allowlisted, non-credential entries.
 */
export function buildPreflightEnv(sourceEnv = process.env) {
  const env = {}
  if (sourceEnv === null || typeof sourceEnv !== 'object') return env
  for (const key of Object.keys(sourceEnv)) {
    if (typeof key !== 'string' || key.length === 0) continue
    if (key.includes('\0') || key.includes('=')) continue
    const upper = key.toUpperCase()
    if (PREFLIGHT_ENV_DENY_RE.test(upper)) continue
    const allowed = ALLOWLIST_SET.has(upper)
      || PREFLIGHT_ENV_ALLOWLIST_PREFIXES.some(prefix => upper.startsWith(prefix))
    if (!allowed) continue
    const value = sourceEnv[key]
    if (typeof value !== 'string') continue
    env[key] = value
  }
  return env
}

/** Lexical canonical form of a repository root (mirrored in the command hash). */
function canonicalRoot(repoRoot) {
  const raw = typeof repoRoot === 'string' && repoRoot.length > 0 ? repoRoot : '.'
  let canonical = resolve(raw)
  if (process.platform === 'win32') canonical = canonical.toLowerCase()
  return canonical
}

/**
 * Stable confirmation key for a repository-supplied preflight command.
 *
 * SHA-256 over `<canonical root>\0<trimmed command>`; whitespace around the
 * command and `.`/trailing-slash differences in the root do not create a new
 * key, while any real command or repository change does.
 *
 * @param repoRoot - repository root the command would run in.
 * @param command - shell command line.
 * @returns `{ key, hash }` — both are the same 64-char hex digest, named for
 *   callers that store either a namespaced key or the bare hash.
 */
export function hashPreflightCommand(repoRoot, command) {
  const root = canonicalRoot(repoRoot)
  const trimmed = String(command ?? '').trim()
  const hash = createHash('sha256')
    .update(root, 'utf8')
    .update('\0')
    .update(trimmed, 'utf8')
    .digest('hex')
  return { key: hash, hash }
}

/** Default characters kept from the head of oversized preflight output. */
export const DEFAULT_PREFLIGHT_HEAD_CHARS = 800
/** Default characters kept from the tail of oversized preflight output. */
export const DEFAULT_PREFLIGHT_TAIL_CHARS = 1600

function normalizeCount(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback
}

function isTrimmable(text, index) {
  return /\s/.test(text[index])
}

function trimRange(text) {
  let start = 0
  let end = text.length
  while (start < end && isTrimmable(text, start)) start += 1
  while (end > start && isTrimmable(text, end - 1)) end -= 1
  return { text, start, end }
}

/** Slice `[from, to)` across normalized segments without joining them first. */
function sliceAcross(segments, from, to) {
  let offset = 0
  let out = ''
  for (const segment of segments) {
    const length = segment.end - segment.start
    const segmentStart = offset
    const segmentEnd = offset + length
    if (segmentEnd <= from) {
      offset = segmentEnd
      continue
    }
    if (segmentStart >= to) break
    const localFrom = Math.max(from, segmentStart) - segmentStart
    const localTo = Math.min(to, segmentEnd) - segmentStart
    if (localTo > localFrom) {
      out += segment.text.slice(segment.start + localFrom, segment.start + localTo)
    }
    offset = segmentEnd
    if (offset >= to) break
  }
  return out
}

/**
 * Clip combined preflight stdout/stderr for an error message, keeping both the
 * beginning (command context) and the end (the failing assertion).
 *
 * Only the kept slices are ever concatenated, so multi-megabyte test output
 * never becomes a second full-size copy.
 *
 * @param stdout - captured stdout text.
 * @param stderr - captured stderr text.
 * @param options - `{ headChars = 800, tailChars = 1600 }`.
 * @returns `{ text, clipped, droppedChars }`.
 */
export function clipPreflightOutput(stdout, stderr, options = {}) {
  const headChars = normalizeCount(options.headChars, DEFAULT_PREFLIGHT_HEAD_CHARS)
  const tailChars = normalizeCount(options.tailChars, DEFAULT_PREFLIGHT_TAIL_CHARS)
  const ranges = []
  for (const value of [stdout, stderr]) {
    if (typeof value !== 'string' || value.length === 0) continue
    const range = trimRange(value)
    if (range.end > range.start) ranges.push(range)
  }
  const segments = []
  ranges.forEach((range, index) => {
    if (index > 0) segments.push({ text: '\n\n', start: 0, end: 2 })
    segments.push(range)
  })
  const totalChars = segments.reduce((sum, segment) => sum + (segment.end - segment.start), 0)
  if (totalChars === 0) return { text: '', clipped: false, droppedChars: 0 }
  if (totalChars <= headChars + tailChars) {
    return { text: sliceAcross(segments, 0, totalChars), clipped: false, droppedChars: 0 }
  }
  const head = sliceAcross(segments, 0, headChars)
  const tail = sliceAcross(segments, totalChars - tailChars, totalChars)
  const droppedChars = totalChars - headChars - tailChars
  return {
    text: `${head}\n…[truncated ${droppedChars} chars]…\n${tail}`,
    clipped: true,
    droppedChars,
  }
}
