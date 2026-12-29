/*
 * Antigravity planner — review-input secret detection and redaction (SEC-01).
 *
 * Diff, snapshot and artifact text can carry credentials a repository should
 * never send to agy. This module is a leaf: pure string transforms, no DSH or
 * filesystem imports. Built-in detectors always run; repository-supplied
 * patterns can only append to them, never disable them.
 *
 * @module dsh-agy-mode/planner/redaction
 */

/** Upper bound for repository-supplied extra patterns. */
export const MAX_EXTRA_REDACTION_RULES = 16
/** Upper bound for one repository-supplied pattern. */
export const MAX_EXTRA_REDACTION_PATTERN_CHARS = 160
/** Default scan cap for one artifact's text. */
export const MAX_ARTIFACT_SCAN_CHARS = 256 * 1024

/**
 * Default secret filenames: `.env*` (except check-in templates), `*.pem`,
 * `id_rsa*`, `id_ed25519*`, `*.key`, `*.p12`, `*.pfx`.
 *
 * Matched against a repository-relative path; has no `g` flag so repeated
 * `.test()` calls are state-free.
 */
export const SENSITIVE_FILE_RE = /(?:^|\/)(?:\.env(?:\.(?!example$|sample$|template$)[^/]+)?|.*\.(?:pem|key|p12|pfx)|id_rsa[^/]*|id_ed25519[^/]*)$/i

const REDACTED_RE = /(\[REDACTED:[A-Z0-9_]+\])/g
const MIN_SECRET_VALUE_LENGTH = 10
const MIN_SECRET_ENTROPY = 3.5
const SECRET_TYPES = ['KEY', 'SECRET', 'SECRETS', 'TOKEN', 'PASSWORD', 'PASSWD', 'CREDENTIAL', 'CREDENTIALS', 'PASS', 'PASSCODE', 'APIKEY', 'PRIVATEKEY']

/**
 * Whether a repository-relative path names a default secret file whose content
 * should be omitted from review inputs (the path itself may still be reported).
 * @param relPath - repository-relative path (POSIX or Windows separators).
 */
export function isSensitiveSecretFile(relPath) {
  const normalized = String(relPath ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (normalized.length === 0) return false
  return SENSITIVE_FILE_RE.test(normalized)
}

/** Read a quantifier at `at`, or undefined when none starts there. */
function readQuantifier(pattern, at) {
  const char = pattern[at]
  if (char === '*' || char === '+') return { end: at + 1, unbounded: true }
  if (char === '?') return { end: at + 1, unbounded: false }
  if (char === '{') {
    const match = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(at))
    if (match === null) return undefined
    const min = Number(match[1])
    const max = match[2] === undefined ? min : (match[2] === '' ? Infinity : Number(match[2]))
    if (min > 1000 || (Number.isFinite(max) && max > 1000)) return { end: at + match[0].length, unbounded: true, huge: true }
    return { end: at + match[0].length, unbounded: max > 1 }
  }
  return undefined
}

/**
 * Reject classic nested-quantifier shapes such as `(a+)+`, `(.*)*` or
 * `((?:x)+)+` that allow exponential backtracking. This is a bounded syntactic
 * check, not a regex engine: it tracks whether a group contains a quantifier
 * and whether that group is itself quantified.
 */
export function hasUnsafeNestedQuantifiers(pattern) {
  const source = String(pattern ?? '')
  const stack = [{ inner: false }]
  let inClass = false
  let index = 0
  while (index < source.length) {
    const char = source[index]
    if (char === '\\') {
      index += 2
      continue
    }
    if (inClass) {
      if (char === ']') inClass = false
      index += 1
      continue
    }
    if (char === '[') {
      inClass = true
      index += 1
      continue
    }
    if (char === '(') {
      stack.push({ inner: false })
      index += 1
      continue
    }
    if (char === ')') {
      const group = stack.pop() ?? { inner: false }
      index += 1
      const quantifier = readQuantifier(source, index)
      if (quantifier !== undefined) {
        if (quantifier.huge) return true
        if (group.inner && quantifier.unbounded) return true
        if (quantifier.unbounded) stack[stack.length - 1].inner = true
        index = quantifier.end
      } else if (group.inner) {
        stack[stack.length - 1].inner = true
      }
      continue
    }
    const quantifier = readQuantifier(source, index)
    if (quantifier !== undefined) {
      if (quantifier.huge) return true
      if (quantifier.unbounded) stack[stack.length - 1].inner = true
      index = quantifier.end
      continue
    }
    index += 1
  }
  return false
}

/**
 * Compile bounded repository-supplied redaction patterns.
 *
 * Invalid, oversized, empty-matching or potentially exponential patterns are
 * dropped with a warning. The returned rules are append-only by construction:
 * `redactText` always runs the built-ins before them.
 * @param patterns - raw pattern strings from `.dsh-agy.json`.
 * @returns `{ rules: [{ source, regex }], warnings: string[] }`.
 */
export function compileExtraRedactionRules(patterns) {
  const rules = []
  const warnings = []
  if (patterns === undefined || patterns === null) return { rules, warnings }
  if (!Array.isArray(patterns)) {
    warnings.push('redactionPatterns must be a list of regular expression strings; ignored')
    return { rules, warnings }
  }
  if (patterns.length > MAX_EXTRA_REDACTION_RULES) {
    warnings.push(`redactionPatterns has ${patterns.length} entries; only the first ${MAX_EXTRA_REDACTION_RULES} are used`)
  }
  const limit = Math.min(patterns.length, MAX_EXTRA_REDACTION_RULES)
  for (let index = 0; index < limit; index += 1) {
    const raw = patterns[index]
    if (typeof raw !== 'string') {
      warnings.push(`redactionPatterns[${index}] is not a string; ignored`)
      continue
    }
    const source = raw.trim()
    if (source.length === 0) {
      warnings.push(`redactionPatterns[${index}] is empty; ignored`)
      continue
    }
    if (source.length > MAX_EXTRA_REDACTION_PATTERN_CHARS) {
      warnings.push(`redactionPatterns[${index}] exceeds ${MAX_EXTRA_REDACTION_PATTERN_CHARS} characters; ignored`)
      continue
    }
    if (hasUnsafeNestedQuantifiers(source)) {
      warnings.push(`redactionPatterns[${index}] contains unsafe nested quantifiers; ignored`)
      continue
    }
    let regex
    try {
      regex = new RegExp(source, 'g')
    } catch (error) {
      warnings.push(`redactionPatterns[${index}] is not a valid regular expression (${error.message}); ignored`)
      continue
    }
    if (new RegExp(source).test('')) {
      warnings.push(`redactionPatterns[${index}] matches the empty string; ignored`)
      continue
    }
    rules.push({ source, regex })
  }
  return { rules, warnings }
}

/* ------------------------------- built-in detectors ------------------------------- */

const PEM_PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g
const AWS_ACCESS_KEY_RE = /\b(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g
const GCP_API_KEY_RE = /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g
const GITHUB_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g
const OPENAI_KEY_RE = /\b(?:sk-proj-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/g
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?![A-Za-z0-9_-])/g
const SECRET_ASSIGNMENT_RE = /(?<![A-Za-z0-9_.-])(["']?)([A-Za-z_][A-Za-z0-9_.-]*)\1(\s*(?::|=(?!=))\s*)(["'`]?)([^\s"'`,;#()\[\]{}]+)\4/g

const FIXED_DETECTORS = [
  { type: 'PRIVATE_KEY', regex: PEM_PRIVATE_KEY_RE },
  { type: 'AWS_ACCESS_KEY', regex: AWS_ACCESS_KEY_RE },
  { type: 'GCP_API_KEY', regex: GCP_API_KEY_RE },
  { type: 'GITHUB_TOKEN', regex: GITHUB_TOKEN_RE },
  { type: 'OPENAI_KEY', regex: OPENAI_KEY_RE },
  { type: 'JWT', regex: JWT_RE },
]

/** Shannon entropy in bits per character. */
function shannonEntropy(text) {
  if (text.length === 0) return 0
  const counts = new Map()
  for (const char of text) {
    counts.set(char, (counts.get(char) ?? 0) + 1)
  }
  let entropy = 0
  for (const count of counts.values()) {
    const probability = count / text.length
    entropy -= probability * Math.log2(probability)
  }
  return entropy
}

/** Split an identifier into uppercase words without matching `monkey` for `KEY`. */
function isSecretAssignmentKey(key) {
  const words = String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(word => word.toUpperCase())
  return words.some(word => SECRET_TYPES.includes(word))
}

function looksLikePlaceholder(value) {
  const text = String(value).trim()
  if (text.length < MIN_SECRET_VALUE_LENGTH) return true
  if (/^\[REDACTED:[A-Z0-9_]+\]$/.test(text)) return true
  // Environment template syntax and obvious dummy strings.
  if (/^(?:<[^>]*>|\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*|%[^%]+%|\{\{[^}]*\}\})$/.test(text)) return true
  if (/^(?:x+|y+|z+|a+|0+|1+|\*+|\.+)$/i.test(text)) return true
  if (/^(?:your|my|example|sample|dummy|fake|mock|test|placeholder|changeme|change[-_]?me|replace[-_]?me|todo|none|null|undefined|true|false|secret|password|passwd|token|api[-_]?key)(?:[-_]?(?:key|token|secret|password|value|here|goes|placeholder))?\d*$/i.test(text)) return true
  // A dotted member expression like `process.env.API_KEY` or `config.secret`
  // is a reference, not a literal secret.
  if (/^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)+$/.test(text)) return true
  return false
}

/* ---------------------------------- redaction helpers ---------------------------------- */

function bump(stats, type) {
  stats.count += 1
  stats.byType[type] = (stats.byType[type] ?? 0) + 1
}

/**
 * Apply one transform to the parts of `text` outside existing placeholders.
 * Protecting placeholders between detectors is what makes redaction idempotent,
 * including for repository rules that match the word "REDACTED".
 */
function mapUnprotected(text, transform) {
  if (text.length === 0) return text
  const parts = text.split(REDACTED_RE)
  let changed = false
  for (let index = 0; index < parts.length; index += 2) {
    const next = transform(parts[index])
    if (next !== parts[index]) {
      parts[index] = next
      changed = true
    }
  }
  return changed ? parts.join('') : text
}

function applyFixedDetector(text, detector, stats) {
  return mapUnprotected(text, (segment) => {
    detector.regex.lastIndex = 0
    return segment.replace(detector.regex, () => {
      bump(stats, detector.type)
      return `[REDACTED:${detector.type}]`
    })
  })
}

function applyAssignmentDetector(text, stats) {
  return mapUnprotected(text, (segment) => {
    SECRET_ASSIGNMENT_RE.lastIndex = 0
    return segment.replace(SECRET_ASSIGNMENT_RE, (match, keyQuote, key, separator, valueQuote, value) => {
      if (!isSecretAssignmentKey(key)) return match
      if (looksLikePlaceholder(value)) return match
      if (shannonEntropy(value) < MIN_SECRET_ENTROPY) return match
      bump(stats, 'HIGH_ENTROPY_SECRET')
      return `${keyQuote}${key}${keyQuote}${separator}${valueQuote}[REDACTED:HIGH_ENTROPY_SECRET]${valueQuote}`
    })
  })
}

/** Normalize caller-provided rules (compiled objects, RegExp or raw strings). */
function normalizeExtraRules(extraRules) {
  if (!Array.isArray(extraRules)) return []
  const rules = []
  for (const entry of extraRules.slice(0, MAX_EXTRA_REDACTION_RULES)) {
    let regex
    if (entry instanceof RegExp) {
      regex = entry.global ? new RegExp(entry.source, entry.flags) : new RegExp(entry.source, `${entry.flags}g`)
    } else if (typeof entry === 'string') {
      const compiled = compileExtraRedactionRules([entry])
      regex = compiled.rules[0]?.regex
    } else if (entry !== null && typeof entry === 'object') {
      if (entry.regex instanceof RegExp && typeof entry.source !== 'string') {
        regex = entry.regex.global ? new RegExp(entry.regex.source, entry.regex.flags) : new RegExp(entry.regex.source, `${entry.regex.flags}g`)
      } else if (typeof entry.source === 'string') {
        const compiled = compileExtraRedactionRules([entry.source])
        regex = compiled.rules[0]?.regex
      }
    }
    if (regex !== undefined) rules.push(regex)
  }
  return rules
}

function applyExtraRule(text, regex, stats) {
  return mapUnprotected(text, (segment) => {
    regex.lastIndex = 0
    return segment.replace(regex, () => {
      bump(stats, 'CUSTOM_RULE')
      return '[REDACTED:CUSTOM_RULE]'
    })
  })
}

/**
 * Redact secrets from arbitrary text.
 *
 * Built-in detectors always run first; `extraRules` are appended and can never
 * disable them. Placeholders are protected between passes, so calling this again
 * on its own output changes nothing and reports zero hits.
 *
 * @param text - input text.
 * @param options - `{ enabled = true, extraRules = [] }`; `enabled: false` still
 *   returns the original text with zero counts.
 * @returns `{ text, count, byType }`.
 */
export function redactText(text, { enabled = true, extraRules = [] } = {}) {
  const source = typeof text === 'string' ? text : String(text ?? '')
  const stats = { count: 0, byType: {} }
  if (enabled === false) return { text: source, count: 0, byType: {} }
  let current = source
  for (const detector of FIXED_DETECTORS) current = applyFixedDetector(current, detector, stats)
  current = applyAssignmentDetector(current, stats)
  for (const regex of normalizeExtraRules(extraRules)) current = applyExtraRule(current, regex, stats)
  return { text: current, count: stats.count, byType: stats.byType }
}

/* ------------------------------------ diff handling ------------------------------------ */

/** Decode git's C-style quoted path (`"a/foo\tbar"`), grouping UTF-8 octal bytes. */
function unquoteGitPath(raw) {
  const value = String(raw ?? '').trim()
  if (!(value.startsWith('"') && value.endsWith('"') && value.length >= 2)) return value
  const inner = value.slice(1, -1)
  let out = ''
  let bytes = []
  const flushBytes = () => {
    if (bytes.length === 0) return
    out += Buffer.from(bytes).toString('utf8')
    bytes = []
  }
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index]
    if (char !== '\\' || index + 1 >= inner.length) {
      flushBytes()
      out += char
      continue
    }
    index += 1
    const next = inner[index]
    if (next === 'n') { flushBytes(); out += '\n' }
    else if (next === 't') { flushBytes(); out += '\t' }
    else if (next === 'r') { flushBytes(); out += '\r' }
    else if (next === '"' || next === '\\') { flushBytes(); out += next }
    else if (/[0-7]/.test(next)) {
      let octal = next
      while (octal.length < 3 && index + 1 < inner.length && /[0-7]/.test(inner[index + 1])) {
        index += 1
        octal += inner[index]
      }
      bytes.push(parseInt(octal, 8) & 0xff)
    } else {
      flushBytes()
      out += next
    }
  }
  flushBytes()
  return out
}

function normalizeDiffPath(raw, prefix) {
  let path = unquoteGitPath(raw).replace(/\\/g, '/').replace(/^\.\//, '')
  if (path === '/dev/null' || path.length === 0) return undefined
  if (prefix !== undefined && path.startsWith(prefix)) path = path.slice(prefix.length)
  return path.length > 0 ? path : undefined
}

/** Extract every repository-relative path a diff chunk mentions. */
function diffChunkPaths(chunk) {
  const paths = []
  const add = (value) => {
    if (typeof value === 'string' && value.length > 0 && !paths.includes(value)) paths.push(value)
  }
  for (const line of chunk.split('\n')) {
    if (line.startsWith('--- ')) {
      add(normalizeDiffPath(line.slice(4), 'a/'))
    } else if (line.startsWith('+++ ')) {
      add(normalizeDiffPath(line.slice(4), 'b/'))
    } else if (line.startsWith('rename from ') || line.startsWith('copy from ')) {
      add(normalizeDiffPath(line.slice(line.indexOf(' from ') + 6)))
    } else if (line.startsWith('rename to ') || line.startsWith('copy to ')) {
      add(normalizeDiffPath(line.slice(line.indexOf(' to ') + 4)))
    }
  }
  // A mode-only or binary chunk has no ---/+++ lines; fall back to its header.
  if (paths.length === 0) {
    const firstLine = chunk.split('\n', 1)[0] ?? ''
    if (firstLine.startsWith('diff --git ')) {
      const rest = firstLine.slice('diff --git '.length)
      if (rest.startsWith('"')) {
        // Quoted tokens, parsed one by one so spaces inside paths stay intact.
        let index = 0
        while (index < rest.length) {
          while (rest[index] === ' ') index += 1
          if (rest[index] === '"') {
            let end = index + 1
            while (end < rest.length) {
              if (rest[end] === '\\') end += 2
              else if (rest[end] === '"') { end += 1; break }
              else end += 1
            }
            const token = rest.slice(index, end)
            const candidate = normalizeDiffPath(token, token.startsWith('"a/') ? 'a/' : token.startsWith('"b/') ? 'b/' : undefined)
            add(candidate)
            index = end
          } else {
            const space = rest.indexOf(' ', index)
            const end = space === -1 ? rest.length : space
            add(normalizeDiffPath(rest.slice(index, end)))
            index = end
          }
        }
      } else {
        const split = rest.lastIndexOf(' b/')
        if (split > 0) {
          add(normalizeDiffPath(rest.slice(0, split), 'a/'))
          add(normalizeDiffPath(rest.slice(split + 1), 'b/'))
        } else {
          const parts = rest.split(' ')
          if (parts.length === 2) {
            add(normalizeDiffPath(parts[0], 'a/'))
            add(normalizeDiffPath(parts[1], 'b/'))
          }
        }
      }
    }
  }
  return paths
}

function splitDiffSegments(diffText) {
  const starts = []
  if (diffText.startsWith('diff --git ')) starts.push(0)
  let from = diffText.startsWith('diff --git ') ? 1 : 0
  for (;;) {
    const found = diffText.indexOf('\ndiff --git ', from)
    if (found === -1) break
    starts.push(found + 1)
    from = found + 1
  }
  if (starts.length === 0) {
    return diffText.length === 0 ? [] : [{ text: diffText, chunk: false }]
  }
  const segments = []
  if (starts[0] > 0) segments.push({ text: diffText.slice(0, starts[0]), chunk: false })
  for (let index = 0; index < starts.length; index += 1) {
    const end = index + 1 < starts.length ? starts[index + 1] : diffText.length
    segments.push({ text: diffText.slice(starts[index], end), chunk: true })
  }
  return segments
}

function pushUnique(list, value) {
  if (!list.includes(value)) list.push(value)
}

/**
 * Prepare a diff for review: omit chunks for sensitive secret files (reporting
 * their paths only) and redact secrets in everything that remains.
 *
 * Self-contained chunk splitting, so this does not depend on `agy-git.js`
 * internals.
 *
 * @param diffText - unified diff text.
 * @param options - `{ enabled = true, extraRules = [], omitSecretFiles = true }`.
 * @returns `{ diff, count, byType, omittedSecretFiles }`.
 */
export function redactDiff(diffText, options = {}) {
  const { enabled = true, extraRules = [], omitSecretFiles = true } = options
  const source = String(diffText ?? '')
  const segments = splitDiffSegments(source)
  const kept = []
  const omittedSecretFiles = []
  for (const segment of segments) {
    if (omitSecretFiles && segment.text.length > 0) {
      // A single non-chunk segment is treated as one unified diff (it may use
      // plain ---/+++ headers); multi-segment input only checks real chunks.
      const mayOmit = segment.chunk || segments.length === 1
      if (mayOmit) {
        const sensitive = diffChunkPaths(segment.text).filter(isSensitiveSecretFile)
        if (sensitive.length > 0) {
          for (const path of sensitive) pushUnique(omittedSecretFiles, path)
          continue
        }
      }
    }
    kept.push(segment.text)
  }
  const redacted = redactText(kept.join(''), { enabled, extraRules })
  return {
    diff: redacted.text,
    count: redacted.count,
    byType: redacted.byType,
    omittedSecretFiles,
  }
}

/**
 * Redact one artifact's text before it enters a prompt.
 *
 * Sensitive-named artifacts are omitted entirely by default (`omitted: true`,
 * empty text). Long inputs are scanned only up to `maxChars` (default
 * {@link MAX_ARTIFACT_SCAN_CHARS}) so a huge file cannot pin the CPU; a
 * `truncated: true` marker is added in that case.
 *
 * @param text - artifact content.
 * @param relPath - repository-relative artifact path used for filename policy.
 * @param options - `{ enabled = true, extraRules = [], omitSecretFiles = true, maxChars = MAX_ARTIFACT_SCAN_CHARS }`.
 * @returns `{ text, count, byType }` plus `omitted` / `truncated` when true.
 */
export function redactArtifactText(text, relPath, options = {}) {
  const {
    enabled = true,
    extraRules = [],
    omitSecretFiles = true,
    maxChars = MAX_ARTIFACT_SCAN_CHARS,
  } = options
  if (omitSecretFiles && isSensitiveSecretFile(relPath)) {
    return { text: '', count: 0, byType: {}, omitted: true }
  }
  const source = typeof text === 'string' ? text : String(text ?? '')
  const limit = typeof maxChars === 'number' && Number.isFinite(maxChars) && maxChars >= 0
    ? Math.floor(maxChars)
    : MAX_ARTIFACT_SCAN_CHARS
  const truncated = source.length > limit
  const redacted = redactText(truncated ? source.slice(0, limit) : source, { enabled, extraRules })
  return {
    ...redacted,
    ...truncated ? { truncated: true } : {},
  }
}
