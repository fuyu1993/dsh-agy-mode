import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createConfigHandler } from '../config-http.js'
import { createOrchestrationHandler } from '../orchestration-http.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** The published manifest: the single source of truth for what ships. */
const MANIFEST = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

/**
 * The non-JS files the guard must read as well.
 *
 * Four of the removed names can only ever appear here rather than in code:
 * `compactionRetries` and `newFilePreview` are `cordis.patch.yml` config keys,
 * `worktreePrefix` a forge row option, and `dsh-agent-tool-presentation` a
 * dependency name. A `.js`-only scan cannot see any of them.
 */
const MANIFEST_SURFACES = ['cordis.patch.yml', 'package.json']

/**
 * Every JavaScript source the published package ships.
 *
 * Derived from `package.json#files` instead of a hand-kept list: a new
 * root-level module added to `files` is scanned without anyone remembering to
 * extend an array here, which is exactly how the previous list drifted. A
 * directory entry (`scripts`) and a glob (`locale/*.json`) contribute no `.js`
 * by this rule — they are development tooling and dictionaries, not runtime
 * sources — so the derivation stays a `.js` filter plus a join.
 *
 * @param manifest - a `package.json`-shaped object.
 * @returns the shipped `.js` paths, in manifest order.
 */
function shippedSourcesFrom(manifest) {
  return (manifest?.files ?? []).filter(entry => typeof entry === 'string' && entry.endsWith('.js'))
}

/** The shipped `.js` paths of this package. */
const SHIPPED_SOURCES = shippedSourcesFrom(MANIFEST)

/**
 * Interfaces DSH removed by 0.4.0-alpha.1 that this plugin must not reach for.
 *
 * The list is the outcome of the DSH 0.4 audit shipped in v1.1.0 (`docs/ECO-05_DSH_0.4_AUDIT.md`):
 * each entry names the upgrade-guide item that removed it, so a future
 * reintroduction fails here with a pointer to the reason instead of loading and
 * failing at runtime. `outputSchema` and `structured` are deliberately distinct:
 * `structured` is this plugin's own agy stream-json output.
 */
const REMOVED_INTERFACES = [
  // v0.4.0-alpha.1: agentCarrier → scopeTarget(agent, agent)
  ['agentCarrier', 'agent-carrier'],
  // v0.4.0-alpha.1: subagent no longer exports parentAgentOptionsForDelegation
  ['parentAgentOptionsForDelegation', 'subagent-parent-options'],
  // v0.3.0-rc.4: subagent results dropped outputSchema / structured_output
  ['outputSchema', 'subagent-results'],
  // v0.3.0-rc.4: Session Controller dropped the /client/directories entry point
  ["/client/directories", 'session-directory-readers'],
  // v0.3.0-rc.4: agent/request-finish replaced agent/request-error
  ['agent/request-error', 'agent-request-finish-event'],
  // v0.3.0-rc.4: dsh-agent-tool-presentation is no longer shipped
  ['dsh-agent-tool-presentation', 'tool-registry-selector'],
  // v0.4.0-alpha.1: newFilePreview no longer selects the code preview
  ['newFilePreview', 'new-file-preview-removal'],
  // v0.3.0-rc.4: compaction-basic rejects compactionRetries
  ['compactionRetries', 'compaction-basic-retain-keys'],
  // v0.3.0-rc.4: worktree options left the forge panel
  ['forgePanel', 'forge-worktree-split'],
  ['worktreePrefix', 'forge-worktree-split'],
]

/**
 * Cordis 4 associated sub-services are spelled `parent:child` since 0.4.
 *
 * Only the *string key* form is a regression: `ctx.get('connection')` is a plain
 * service name and `client.js`'s `remote.$on(...)` is property access, which the
 * guide keeps on `.` on purpose.
 */
const ASSOCIATED_DOT_KEY = /['"`]((?:remote|connection|uiSession)\.[A-Za-z_$][\w$]*)/

/** Workspace surfaces 0.4 removed with storage v3 (`workspace-environment`). */
const REMOVED_WORKSPACE_SURFACES = [
  'workspaceRegistry',
  'Workspace.path',
  'IWorkspaces',
  'useWorkspaces',
  'workspace/follow',
]

/**
 * The classes {@link classifyJs} assigns to every character.
 *
 * `CODE` is the only class a needle may be found in: everything else is prose (a
 * comment) or a literal body, and a hit there is not a reference to a removed
 * interface. Keeping classes instead of rewriting straight to one string is what
 * lets a single walk serve both guards — comment stripping keeps the literal
 * bodies, call-site matching keeps only the code — with the offsets preserved in
 * both directions, so an index found in the scan is valid in the source it came
 * from.
 */
const CODE = 0
const COMMENT = 1
const STRING = 2
const REGEX_LITERAL = 3
const TEMPLATE = 4

/** Keywords after which a `/` opens a regex literal instead of dividing. */
const REGEX_AFTER_KEYWORD = new Set([
  'await', 'case', 'delete', 'do', 'else', 'in', 'instanceof', 'new', 'of',
  'return', 'throw', 'typeof', 'void', 'yield',
])

/**
 * Whether a `/` right after `token` opens a regex literal.
 *
 * One preceding character is not enough. `return /foo[/*]bar/` puts `n` before
 * the slash, so `[/*]` used to read as a block-comment opener and swallow every
 * line after it (review round 2, N1/CE3), while `/[//]/` cut its own line short
 * (CE4). The *whole* token decides instead: a keyword that expects an expression
 * keeps the regex reading, `}` counts as a statement boundary (CE3's sibling —
 * `if (x) {} /re/.test(y)`), and an identifier, a number or a closing `)`/`]`
 * makes the slash a division so `a / b` stays arithmetic.
 *
 * @param token - last significant token, `''` at the start of a file.
 * @returns whether a regex literal may start here.
 */
function canStartRegex(token) {
  if (token.length === 0) return true
  if (/^[A-Za-z_$][\w$]*$/.test(token)) return REGEX_AFTER_KEYWORD.has(token)
  if (/^[0-9]/.test(token)) return false
  return !/[)\]"'`/]/.test(token)
}

/**
 * Index just past the regex literal starting at `start`, or undefined.
 *
 * A raw line break cannot appear inside a regex literal, so meeting one means the
 * slash divided after all. Reporting that as "not a regex" keeps a misjudgement
 * from eating a whole file, which is the failure mode that actually matters.
 *
 * @param text - JavaScript source.
 * @param start - index of the opening `/`.
 * @returns the index after the closing `/` and its flags, or undefined.
 */
function regexEnd(text, start) {
  let end = start + 1
  let inClass = false
  while (end < text.length) {
    const ch = text[end]
    if (ch === '\\') {
      end += 2
      continue
    }
    if (ch === '\n' || ch === '\r') return undefined
    if (ch === '[') inClass = true
    else if (ch === ']') inClass = false
    else if (ch === '/' && !inClass) {
      end += 1
      while (end < text.length && /[a-z]/i.test(text[end])) end += 1
      return end
    }
    end += 1
  }
  return undefined
}

/**
 * Walk JavaScript source once and label every UTF-16 unit.
 *
 * A context stack, not a flag, is what makes the template case correct: a
 * `` `${ … }` `` interpolation is *code*, so a comment inside it is still a
 * comment (review round 2, N1/CE1) and a nested template or string there must not
 * flip the enclosing backtick state. `${` and its closing `}` are labelled
 * `CODE` on purpose: masking them would unbalance the braces the call-site scan
 * counts.
 *
 * @param text - JavaScript source.
 * @returns one class per character of `text`.
 */
function classifyJs(text) {
  const classes = new Uint8Array(text.length)
  // 上下文栈：`template` 是模板正文，`interp` 是 `${ … }` 里的代码（depth 记花括号层数）。
  const contexts = []
  // 最近一个完整记号与正在累积的词：`/` 是正则还是除号由它们决定，单看一个字符会误判。
  let token = ''
  let word = ''
  let i = 0

  const mark = (from, to, value) => {
    for (let k = from; k < to && k < text.length; k += 1) classes[k] = value
  }
  /** Close the pending word into `token`, then make `ch` the last token. */
  const significant = ch => {
    if (word.length > 0) {
      token = word
      word = ''
    }
    token = ch
  }
  const depthOf = () => contexts[contexts.length - 1]

  while (i < text.length) {
    const kind = contexts.length === 0 ? 'code' : depthOf().kind
    const ch = text[i]

    if (kind === 'template') {
      if (ch === '\\') {
        mark(i, i + 2, TEMPLATE)
        i += 2
        continue
      }
      if (ch === '`') {
        mark(i, i + 1, TEMPLATE)
        i += 1
        contexts.pop()
        token = '`'
        word = ''
        continue
      }
      if (ch === '$' && text[i + 1] === '{') {
        // `${` 与其配对的 `}` 属于代码：掩码时留着，否则调用点的括号层级会错。
        contexts.push({ kind: 'interp', depth: 0 })
        token = '{'
        word = ''
        i += 2
        continue
      }
      mark(i, i + 1, TEMPLATE)
      i += 1
      continue
    }

    const next = text[i + 1]
    if (ch === '/' && next === '/') {
      let end = i
      while (end < text.length && text[end] !== '\n') end += 1
      mark(i, end, COMMENT)
      i = end
      continue
    }
    if (ch === '/' && next === '*') {
      let end = i + 2
      while (end < text.length && !(text[end] === '*' && text[end + 1] === '/')) end += 1
      end = Math.min(text.length, end + 2)
      mark(i, end, COMMENT)
      i = end
      continue
    }
    if (ch === '"' || ch === "'") {
      let end = i + 1
      while (end < text.length) {
        const c = text[end]
        if (c === '\\') {
          end += 2
          continue
        }
        end += 1
        if (c === ch) break
      }
      end = Math.min(end, text.length)
      // 引号本身留作代码：掩码之后 `'   '` 仍然是一个非空实参，参数序号不会塌。
      mark(i + 1, end - 1, STRING)
      i = end
      token = ch
      word = ''
      continue
    }
    if (ch === '`') {
      mark(i, i + 1, TEMPLATE)
      contexts.push({ kind: 'template' })
      i += 1
      continue
    }
    if (ch === '/' && canStartRegex(word.length > 0 ? word : token)) {
      const end = regexEnd(text, i)
      if (end !== undefined) {
        // 两个定界斜杠留作代码，正则正文整体抹掉：`/\)/` 里的右括号不再闭合实参。
        mark(i + 1, end - 1, REGEX_LITERAL)
        i = end
        token = '/'
        word = ''
        continue
      }
      // 未闭合：按除号处理，别把后面的活代码当正则吞掉。
    }
    if (kind === 'interp') {
      if (ch === '{') depthOf().depth += 1
      else if (ch === '}') {
        if (depthOf().depth === 0) {
          contexts.pop()
          token = '}'
          word = ''
          i += 1
          continue
        }
        depthOf().depth -= 1
      }
    }
    if (/[A-Za-z0-9_$]/.test(ch)) word += ch
    else if (!/\s/.test(ch)) significant(ch)
    i += 1
  }
  return classes
}

/**
 * Replace every character of a blanked class with a space, keeping line breaks.
 *
 * @param text - the source.
 * @param classes - one class per character, as {@link classifyJs} returns them.
 * @param blanked - which class values to blank.
 * @returns a copy of `text` with the same length and the same line numbers.
 */
function blankClasses(text, classes, blanked) {
  const chars = text.split('')
  for (let i = 0; i < chars.length; i += 1) {
    if (!blanked(classes[i])) continue
    if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' '
  }
  return chars.join('')
}

/**
 * Blank JavaScript comments, keeping strings, templates and regex literals.
 *
 * The guard has to read *code*, not prose. Several of these names are discussed
 * in this repository's own comments — `config-http.js` explains why
 * `connection.requestRejection` is gone and why `admit()` is not the answer — so
 * a raw `text.includes()` reports the documentation as a regression. String and
 * regex literals stay intact because some needles only ever appear as literals
 * (`'/client/directories'`, `'agent/request-error'`) and because
 * `.replace(/^\/+|\/+$/g, '')` contains a `//` that is not a comment.
 *
 * A comment becomes spaces rather than nothing: that keeps line numbers and stops
 * two tokens either side of a comment from being glued into a token that never
 * existed.
 *
 * @param text - JavaScript source.
 * @returns the same source with comments replaced by spaces.
 */
function stripJsComments(text) {
  return blankClasses(text, classifyJs(text), value => value === COMMENT)
}

/**
 * Blank every literal as well, leaving only the code.
 *
 * Call-site matching reads this: a call spelled inside a string or a template is
 * not a call site (review round 2, N1/OE2), and a `)` that only exists inside a
 * regex must not close an argument list (OE1). Length and line breaks are
 * preserved, so indices found here still address the original source.
 *
 * @param text - JavaScript source.
 * @returns a same-length copy with literal bodies and comments blanked.
 */
function blankJsLiterals(text) {
  return blankClasses(text, classifyJs(text), value => value !== CODE)
}

/**
 * Remove YAML comments (`#` to end of line, outside a quoted scalar).
 *
 * The bundle patch documents itself heavily, so the same "prose is not code"
 * rule applies to it. Two shapes made the first version lie (review round 2,
 * N1/YE1-YE2):
 *   - a `#` inside a block scalar (`script: |`) is *data*, so the indentation of
 *     `|`/`>` is tracked and the more-indented lines under it are left alone;
 *   - an apostrophe in a plain scalar (`note: don't …`) is not a quote, so a
 *     quote only opens a quoted scalar where a scalar may begin. Inside double
 *     quotes `\"` is skipped.
 *
 * @param text - YAML source.
 * @returns the same source with comments removed.
 */
function stripYamlComments(text) {
  /** A block scalar hangs off `key: |` / `- >`; the indent of that line is enough. */
  const BLOCK_SCALAR = /(?:^|:\s+|-\s+)[|>][+-]?\d*$/
  const out = []
  let blockIndent
  for (const line of text.split('\n')) {
    const indent = line.length - line.trimStart().length
    if (blockIndent !== undefined) {
      // Blank lines and deeper lines are the literal body: `#` there is data.
      if (line.trim().length === 0 || indent > blockIndent) {
        out.push(line)
        continue
      }
      blockIndent = undefined
    }
    const stripped = stripYamlLine(line)
    out.push(stripped)
    if (BLOCK_SCALAR.test(stripped.trimEnd())) blockIndent = indent
  }
  return out.join('\n')
}

/**
 * Remove one YAML line's comment, leaving quoted scalars intact.
 *
 * @param line - one line of YAML.
 * @returns the line with its trailing comment removed.
 */
function stripYamlLine(line) {
  let quote
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quote !== undefined) {
      if (quote === '"' && ch === '\\') i += 1
      else if (ch === quote) quote = undefined
      continue
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i)
    if ((ch === "'" || ch === '"') && scalarStartsAt(line, i)) {
      quote = ch
      continue
    }
  }
  return line
}

/**
 * Whether a quote at `index` opens a quoted scalar.
 *
 * @param line - one line of YAML.
 * @param index - position of the quote.
 * @returns true when the quote follows a value indicator or the indentation.
 */
function scalarStartsAt(line, index) {
  let k = index - 1
  while (k >= 0 && /\s/.test(line[k])) k -= 1
  // Line start, `key:`, `- item`, and the flow indicators `[`, `{`, `,`.
  return k < 0 || /[:,[{-]/.test(line[k])
}

/** Read one file the way the guard must see it: code without prose. */
function guardText(relative) {
  const text = readFileSync(join(ROOT, relative), 'utf8')
  if (relative.endsWith('.js')) return stripJsComments(text)
  if (relative.endsWith('.yml') || relative.endsWith('.yaml')) return stripYamlComments(text)
  return text
}

/** Every surface the guard inspects: the shipped sources plus the two manifests. */
function guardEntries() {
  const paths = [...new Set([...SHIPPED_SOURCES, ...MANIFEST_SURFACES])]
  return paths.map(path => ({ path, text: guardText(path) }))
}

/** The shipped sources as plain `(path, text)` pairs, for the per-needle guards. */
const ENTRIES = guardEntries()

/**
 * Report every removed name still present in `entries`.
 *
 * Kept as a function over entries so the comment-stripping behaviour can be
 * proven on synthetic input instead of only on the repository.
 */
function removedHits(entries) {
  const found = []
  for (const { path, text } of entries) {
    for (const [needle, guide] of REMOVED_INTERFACES) {
      if (text.includes(needle)) found.push(`${path} still references ${needle} (${guide})`)
    }
  }
  return found
}

/**
 * Split the arguments of the call whose `(` sits at `openIndex`.
 *
 * The nesting is read from the literal-blanked copy, so a bracket that only
 * exists inside a regex (`s.replace(/\)/g, "")`) cannot close the argument list
 * early and drop the third argument (review round 2, N1/OE1). Each argument is
 * then sliced out of the *original* source, so a failure message still quotes the
 * real literal instead of a run of spaces.
 *
 * @param text - the source the call was found in.
 * @param openIndex - index of its opening `(`.
 * @returns the argument sources, or undefined when the call never closes.
 */
function callArgumentsAt(text, openIndex) {
  const scan = blankJsLiterals(text)
  const args = []
  let start = openIndex + 1
  let depth = 0
  for (let i = openIndex; i < scan.length; i += 1) {
    const ch = scan[i]
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1
      if (depth === 1) start = i + 1
      continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1
      if (depth === 0) {
        args.push(text.slice(start, i))
        return args.filter(arg => arg.trim().length > 0)
      }
      continue
    }
    if (ch === ',' && depth === 1) {
      args.push(text.slice(start, i))
      start = i + 1
    }
  }
  return undefined
}

/** Parse `major.minor.patch[-prerelease]` into comparable parts. */
function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(version).trim())
  if (match === null) throw new Error(`not a version: ${version}`)
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    identifiers: match[4] === undefined ? [] : match[4].split('.'),
  }
}

/** Compare two versions by semver precedence, prerelease tags included. */
function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  for (let i = 0; i < 3; i += 1) {
    if (a.core[i] !== b.core[i]) return a.core[i] < b.core[i] ? -1 : 1
  }
  // A release outranks any prerelease of the same core version.
  if (a.identifiers.length === 0 || b.identifiers.length === 0) {
    if (a.identifiers.length === b.identifiers.length) return 0
    return a.identifiers.length === 0 ? 1 : -1
  }
  const length = Math.max(a.identifiers.length, b.identifiers.length)
  for (let i = 0; i < length; i += 1) {
    const leftId = a.identifiers[i]
    const rightId = b.identifiers[i]
    if (leftId === undefined) return -1
    if (rightId === undefined) return 1
    const leftNumeric = /^\d+$/.test(leftId)
    const rightNumeric = /^\d+$/.test(rightId)
    if (leftNumeric && rightNumeric) {
      if (Number(leftId) !== Number(rightId)) return Number(leftId) < Number(rightId) ? -1 : 1
      continue
    }
    // Numeric identifiers sort below alphanumeric ones.
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
    if (leftId !== rightId) return leftId < rightId ? -1 : 1
  }
  return 0
}

/**
 * Whether `version` satisfies the `>=lower <upper` range the manifest must carry.
 *
 * A range the Host reads is `semver.satisfies(version, range, { includePrerelease: true })`
 * (`dsh-app-boot/lib/index.js:1423-1425`); this is the same predicate for the two
 * comparators this package is allowed to use, so the boundary itself is tested
 * rather than the string that expresses it.
 */
function satisfiesRange(version, range) {
  const comparators = String(range).trim().split(/\s+/)
  assert.equal(comparators.length, 2, `engines.dsh must be one lower and one upper bound, got ${range}`)
  return comparators.every(comparator => {
    const match = /^(>=|<=|>|<)(.+)$/.exec(comparator)
    assert.ok(match !== null, `unsupported comparator ${comparator}`)
    const order = compareVersions(version, match[2])
    if (match[1] === '>=') return order >= 0
    if (match[1] === '>') return order > 0
    if (match[1] === '<=') return order <= 0
    return order < 0
  })
}

test('no shipped source reaches for an interface DSH removed by 0.4.0-alpha.1', () => {
  assert.deepEqual(removedHits(ENTRIES), [])
})

test('the removed-interface guard derives its files from the manifest, patch and manifest included', () => {
  // A guard that scans nothing passes trivially, so the derivation is asserted:
  // a new `.js` listed in `files` is picked up automatically, and the two
  // non-JS surfaces are read even though they carry no `.js` suffix.
  assert.deepEqual(shippedSourcesFrom({ files: ['a.js', 'scripts', 'locale/*.json', 'cordis.patch.yml'] }), ['a.js'])
  assert.deepEqual(shippedSourcesFrom({}), [])
  assert.ok(SHIPPED_SOURCES.includes('index.js'))
  assert.ok(SHIPPED_SOURCES.includes('config-http.js'))
  const paths = ENTRIES.map(entry => entry.path)
  assert.ok(paths.includes('cordis.patch.yml'), 'the bundle patch must be scanned')
  assert.ok(paths.includes('package.json'), 'the manifest must be scanned')
  // The four patch/manifest-level removals are invisible to a `.js`-only scan.
  assert.deepEqual(
    removedHits([{ path: 'cordis.patch.yml', text: 'compactionRetries: 4' }]),
    ['cordis.patch.yml still references compactionRetries (compaction-basic-retain-keys)'],
  )
  assert.deepEqual(
    removedHits([{ path: 'package.json', text: '{"dsh-agent-tool-presentation":"1.0.0"}' }]),
    ['package.json still references dsh-agent-tool-presentation (tool-registry-selector)'],
  )
})

test('the removed-interface guard reads code, not comments or strings it should keep', () => {
  // Regression: the guard used to scan raw text, so explaining in a comment why
  // `agentCarrier` is avoided — the documentation this package wants to keep —
  // turned the suite red.
  assert.deepEqual(removedHits([{ path: 'note.js', text: stripJsComments('// agentCarrier is gone\nconst kept = 1') }]), [])
  assert.deepEqual(removedHits([{ path: 'note.js', text: stripJsComments('/*\n * newFilePreview\n */\nconst kept = 2') }]), [])
  // A hit in live code still fails, and the needle's guide is named.
  assert.deepEqual(
    removedHits([{ path: 'note.js', text: stripJsComments('const scope = agentCarrier(agent)') }]),
    ['note.js still references agentCarrier (agent-carrier)'],
  )
  // Stripping must not eat string literals: these needles only ever appear as
  // strings, and the code that would regress them is a literal too.
  assert.deepEqual(
    removedHits([{ path: 'note.js', text: stripJsComments("fetch('/client/directories')") }]),
    ["note.js still references /client/directories (session-directory-readers)"],
  )
  assert.ok(stripJsComments(".replace(/^\\/+|\\/+$/g, '')").includes('/^\\/+|\\/+$/g'), 'a regex containing `//` must survive')
  assert.ok(stripJsComments("const url = 'http://127.0.0.1/'").includes('http://127.0.0.1/'), 'a URL string must survive')
  // The repository itself is the living case: `config-http.js` explains
  // `connection.requestRejection` in a comment, and that must not count.
  const configHttp = guardText('config-http.js')
  assert.ok(readFileSync(join(ROOT, 'config-http.js'), 'utf8').includes('connection.requestRejection'))
  assert.equal(ASSOCIATED_DOT_KEY.test(configHttp), false)
})

test('the comment stripper survives the boundary syntax that used to break it', () => {
  // Every case below is a reproducer from the second review (N1): the syntax does
  // not exist in this repository today, which is exactly why the guard has to be
  // proven on it here rather than only on the files that happen to pass.

  // CE1 — a comment inside a template interpolation is still a comment. It used
  // to survive, so a name mentioned there counted as a live reference.
  const interpolation = stripJsComments('const label = `${ /* agentCarrier */ agent.id }`')
  assert.equal(interpolation.includes('agentCarrier'), false, 'a comment inside `${ … }` must be blanked')
  assert.ok(interpolation.includes('${'), 'the interpolation itself must survive')
  assert.deepEqual(removedHits([{ path: 'note.js', text: interpolation }]), [])
  // The other direction still has to fire: code inside the interpolation is code.
  assert.deepEqual(
    removedHits([{ path: 'note.js', text: stripJsComments('const v = `${ agentCarrier(agent) }`') }]),
    ['note.js still references agentCarrier (agent-carrier)'],
  )
  // A template inside an interpolation must not leave the backtick state flipped.
  const nested = stripJsComments('const s = `a ${ `b ${ x }` } c`\nconst leak = agentCarrier(a)')
  assert.ok(nested.includes('const leak = agentCarrier(a)'), 'a nested template must not swallow the next line')

  // CE3 — `[/*]` inside a regex is not a block-comment opener. The old reader
  // swallowed the rest of the file, so the live reference below vanished.
  const blockInClass = stripJsComments(
    'function f(s) { return /foo[/*]bar/.test(s) }\nconst leak = agentCarrier(agent)\n/* trailing */',
  )
  assert.ok(blockInClass.includes('/foo[/*]bar/'), 'the regex literal must survive whole')
  assert.deepEqual(
    removedHits([{ path: 'note.js', text: blockInClass }]),
    ['note.js still references agentCarrier (agent-carrier)'],
  )
  // CE4 — reading `[//]` as a line comment cut the rest of that line away. The
  // slash after `return` is the one that matters: after `=` the old reader already
  // treated it as a regex, which is why this case is spelled like the review's.
  const lineInClass = stripJsComments('function f() { return /[//]/.test(x) && agentCarrier(a) }')
  assert.ok(lineInClass.includes('/[//]/'))
  assert.deepEqual(
    removedHits([{ path: 'note.js', text: lineInClass }]),
    ['note.js still references agentCarrier (agent-carrier)'],
  )

  // The fix must not turn every slash into a regex: `total / 2` still divides, so
  // a `/* … */` later on that line is still a comment.
  assert.ok(stripJsComments('const half = total / 2 /* keep going */').includes('total / 2'))
  assert.equal(stripJsComments('const half = total / 2 /* agentCarrier */').includes('agentCarrier'), false)

  // The keyword table itself is pinned: these are the tokens after which a slash
  // opens a regex, and the ones after which it divides.
  for (const keyword of ['return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'yield', 'await']) {
    assert.equal(canStartRegex(keyword), true, `a regex may follow ${keyword}`)
  }
  assert.equal(canStartRegex(''), true)
  assert.equal(canStartRegex('}'), true, '`}` ends a statement, so a regex may follow')
  for (const token of ['value', 'value2', '42', ')', ']', '"', "'", '`', '/']) {
    assert.equal(canStartRegex(token), false, `a slash after ${token} divides`)
  }

  // YE1 — `#` inside a block scalar is data, not a comment.
  const blockScalar = stripYamlComments('script: |\n  # compactionRetries: 4\n  echo hi\nnext: 1')
  assert.ok(blockScalar.includes('# compactionRetries: 4'), 'a block-scalar line must survive verbatim')
  assert.ok(blockScalar.includes('next: 1'))
  // …while a real comment on the key line is still removed.
  assert.equal(stripYamlComments('key: value # compactionRetries').includes('compactionRetries'), false)
  // YE2 — an apostrophe in a plain scalar is not a quote, so the trailing comment
  // really is removed instead of being swallowed by an unterminated quote state.
  const apostrophe = stripYamlComments("note: don't touch # compactionRetries")
  assert.ok(apostrophe.includes("don't touch"))
  assert.equal(apostrophe.includes('compactionRetries'), false)
  // A quoted scalar still protects its `#`, and `\"` does not end it early.
  assert.ok(stripYamlComments("note: 'a # b' # compactionRetries").includes("'a # b'"))
  assert.ok(stripYamlComments('note: "a \\" # b" # compactionRetries').includes('"a \\" # b"'))
})

test('the call-site scan reads bracket nesting from code, not from literals', () => {
  // OE1 — the `)` inside `/\)/` closed the argument list early, so a boolean third
  // argument went unnoticed (a silent miss, not a false alarm).
  const escaped = stripJsComments('ctx.on("agent/created", s => s.replace(/\\)/g, ""), true)')
  const sites = callSites(escaped, /\.(?:on|once)\s*\(/g)
  assert.equal(sites.length, 1)
  const args = callArgumentsAt(escaped, sites[0][0])
  assert.equal(args.length, 3, `expected three arguments, got [${args.join(' | ')}]`)
  assert.equal(args[2].trim(), 'true')
  // The argument text comes from the source, so a failure message stays readable.
  assert.ok(args[1].includes('/\\)/g'), `the regex must be quoted from the source, got ${args[1]}`)

  // OE2 — a call spelled inside a string, or a template, is documentation.
  assert.deepEqual(callSites('const doc = "ctx.on(\'ev\', fn, true)"', /\.(?:on|once)\s*\(/g), [])
  assert.deepEqual(callSites('const doc = `ctx.on(\'ev\', fn, true)`', /\.(?:on|once)\s*\(/g), [])
  // …and the real shape is still found, with its three arguments intact.
  const real = callSites("ctx.on('ev', handler, true)", /\.(?:on|once)\s*\(/g)
  assert.equal(real.length, 1)
  assert.equal(callArgumentsAt("ctx.on('ev', handler, true)", real[0][0]).length, 3)
})

/** Count the non-overlapping matches of `pattern` in `text`. */
function countOf(pattern, text) {
  return (text.match(pattern) ?? []).length
}

test('stripping comments leaves every shipped source parseable and complete', () => {
  // The stripper is the foundation of every other guard in this file, so its own
  // safety baseline is asserted: for each `.js` the package publishes, the
  // blanked text must still parse as an ES module and must keep every export,
  // `ctx.on`/`ctx.once` registration and `ctx.tools.register` call. A rewrite
  // that ate a token would disarm the whole file silently.
  const entries = SHIPPED_SOURCES.map(path => {
    const raw = readFileSync(join(ROOT, path), 'utf8')
    return { path, raw, stripped: stripJsComments(raw) }
  })
  assert.equal(entries.length, 15, 'the manifest ships 15 JavaScript sources')
  for (const { path, raw, stripped } of entries) {
    assert.equal(stripped.length, raw.length, `${path}: blanking must preserve offsets`)
    assert.equal(countOf(/^export\s/gm, stripped), countOf(/^export\s/gm, raw), `${path}: an export declaration went missing`)
    assert.equal(countOf(/ctx\.(?:on|once)\(/g, stripped), countOf(/ctx\.(?:on|once)\(/g, raw), `${path}: a ctx.on registration went missing`)
    assert.equal(countOf(/ctx\.tools\.register\(/g, stripped), countOf(/ctx\.tools\.register\(/g, raw), `${path}: a tool registration went missing`)
  }
  // `vm.SourceTextModule` only exists under `--experimental-vm-modules`, so the
  // parse runs in one child process started with that flag: a real parser rather
  // than a heuristic that could agree with the stripper's own mistakes.
  const script = [
    "import vm from 'node:vm'",
    "import { readFileSync } from 'node:fs'",
    "const sources = JSON.parse(readFileSync(0, 'utf8'))",
    'const failed = []',
    'for (const { path, text } of sources) {',
    '  try {',
    '    new vm.SourceTextModule(text, { identifier: path })',
    '  } catch (error) {',
    '    failed.push(`${path}: ${error.message}`)',
    '  }',
    '}',
    'process.stdout.write(JSON.stringify(failed))',
  ].join('\n')
  const check = spawnSync(process.execPath, ['--experimental-vm-modules', '--input-type=module', '-e', script], {
    input: JSON.stringify(entries.map(({ path, stripped }) => ({ path, text: stripped }))),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  assert.equal(check.status, 0, `the syntax check itself failed: ${check.stderr}`)
  assert.deepEqual(JSON.parse(check.stdout), [], 'every stripped source must still parse as a module')
})

test('the DSH compatibility range admits 0.4 and still refuses 0.5', () => {
  // The Host reads `engines.dsh` alone (dsh-app-boot `unmetRequirements`) and
  // compares it with `semver.satisfies(range, { includePrerelease: true })`, so
  // the upper bound has to carry the `-0` sentinel to exclude 0.5 prereleases.
  // The boundaries themselves are asserted, not just the string: `-0` is the
  // only prerelease that sorts below every other `0.5.0` tag.
  const { engines } = MANIFEST
  assert.equal(engines.dsh, '>=0.2.3-alpha.3 <0.5.0-0')
  for (const version of ['0.2.3-alpha.3', '0.2.3', '0.3.0-rc.4', '0.4.0-alpha.1', '0.4.0', '0.4.99']) {
    assert.equal(satisfiesRange(version, engines.dsh), true, `${version} must be admitted`)
  }
  // 0.2.3-alpha.2 sits one prerelease below the lower bound; 0.5.0-0 and its
  // siblings one above the upper bound.
  for (const version of ['0.2.3-alpha.2', '0.2.2', '0.5.0-0', '0.5.0-alpha.0', '0.5.0', '1.0.0']) {
    assert.equal(satisfiesRange(version, engines.dsh), false, `${version} must be refused`)
  }
  // The comparison itself is pinned, or a broken comparator would make every
  // assertion above vacuous.
  assert.equal(compareVersions('0.5.0-0', '0.5.0-alpha.0'), -1)
  assert.equal(compareVersions('0.4.0', '0.4.0-alpha.1'), 1)
  assert.equal(compareVersions('0.2.3-alpha.2', '0.2.3-alpha.3'), -1)
})

test('the documented compatibility range matches the manifest', () => {
  // README and DETAIL both quote the range; a silently widened or narrowed
  // manifest would leave the docs claiming something the gate no longer does.
  const { engines } = MANIFEST
  for (const relative of ['README.md', 'docs/DETAIL.md']) {
    assert.ok(
      readFileSync(join(ROOT, relative), 'utf8').includes(engines.dsh),
      `${relative} must quote engines.dsh ${engines.dsh}`,
    )
  }
})

test('neither HTTP route declares an auth policy that admits an anonymous caller', () => {
  // DSH's web server defaults a route without `auth` to `'required'` and admits
  // it through `webserver/authorize`, so the Host is the gate. Naming it
  // explicitly is fine — DSH's own management routes write `auth: 'required'` —
  // but `auth: 'anonymous'` would publish the configuration and the
  // orchestration panel to anything that can reach the port, and `'deny'` would
  // only break the panel, so neither is allowed.
  const ctx = { get: () => undefined }
  const configRoute = createConfigHandler({ ctx, configBridge: {} }).route
  const orchestrationRoute = createOrchestrationHandler({ ctx, configBridge: {} }).route
  for (const [name, route] of [['config', configRoute], ['orchestration', orchestrationRoute]]) {
    const declared = Object.hasOwn(route, 'auth')
    assert.ok(
      !declared || route.auth === 'required',
      `${name} route auth must be absent or 'required', got ${JSON.stringify(route.auth)}`,
    )
    assert.equal(typeof route.handler, 'function')
  }
  assert.equal(configRoute.kind, 'prefix')
  assert.equal(orchestrationRoute.kind, 'exact')
})

test('no shipped source spells an associated sub-service with a dot', () => {
  // 0.4 `cordis-associate-colon`: associated services are `remote:<ns>`,
  // `connection:authentication`, `uiSession:sessionStatus`. `ctx.get('connection')`
  // is a plain service name and does not match; property access such as
  // `remote.$on(...)` keeps its dot by design and does not match either.
  const found = []
  for (const { path, text } of ENTRIES) {
    const match = ASSOCIATED_DOT_KEY.exec(text)
    if (match !== null) found.push(`${path} still spells the associated service key '${match[1]}'`)
  }
  assert.deepEqual(found, [])
  // The needle itself must still recognise the regression it exists for.
  assert.equal(ASSOCIATED_DOT_KEY.test("ctx.get('connection.authentication')"), true)
  assert.equal(ASSOCIATED_DOT_KEY.test("ctx.get('connection')"), false)
  assert.equal(ASSOCIATED_DOT_KEY.test("ctx.get('uiSession.sessionStatus')"), true)
})

test('no shipped source passes a boolean as the third ctx.on / ctx.once argument', () => {
  // 0.4 `cordis-event-options`: the third argument is an `EventOptions` object,
  // so `ctx.on(name, listener, true)` silently changed meaning. Every listener
  // in this package is a two-argument registration.
  const found = []
  for (const { path, text } of ENTRIES) {
    for (const [openIndex, call] of callSites(text, /\.(?:on|once)\s*\(/g)) {
      const args = callArgumentsAt(text, openIndex)
      if (args === undefined || args.length < 3) continue
      const third = args[2].trim()
      if (third === 'true' || third === 'false') {
        found.push(`${path}: ${call}(${args[0].trim()}, …) passes ${third} as its third argument`)
      }
    }
  }
  assert.deepEqual(found, [])
  // The detector must fire on the shape it is meant to catch.
  const sample = stripJsComments("ctx.on('agent/created', handler, true)")
  const detected = callSites(sample, /\.(?:on|once)\s*\(/g)
  const sampleArgs = callArgumentsAt(sample, detected[0][0])
  assert.equal(sampleArgs.at(-1).trim(), 'true')
})

test('no shipped source reaches for the removed workspace surfaces', () => {
  // 0.4 `workspace-environment`: a workspace owns environments, not a directory,
  // so `Workspace.path`, `status()` and the registry reads are gone and
  // `workspace/follow` is not a thing to declare. Session directories come from
  // the `workingDirectory` service and `session.header.cwd` instead.
  const found = []
  for (const { path, text } of ENTRIES) {
    for (const needle of REMOVED_WORKSPACE_SURFACES) {
      if (text.includes(needle)) found.push(`${path} still references ${needle} (workspace-environment)`)
    }
  }
  assert.deepEqual(found, [])
})

/**
 * Locate calls matching `pattern` and report the opening parenthesis of each.
 *
 * The pattern runs over the literal-blanked copy, so a call spelled inside a
 * string or template — `const doc = "ctx.on('ev', fn, true)"` — is documentation,
 * not a registration (review round 2, N1/OE2). Blanking preserves length, so the
 * returned indices still address the caller's own text.
 *
 * @param text - the source to scan.
 * @param pattern - global regex ending at the call's `(`.
 * @returns `[openIndex, callName]` per match, in source order.
 */
function callSites(text, pattern) {
  const scan = blankJsLiterals(text)
  const sites = []
  pattern.lastIndex = 0
  let match
  while ((match = pattern.exec(scan)) !== null) {
    sites.push([match.index + match[0].length - 1, match[0].replace(/\s*\($/, '')])
    if (match.index === pattern.lastIndex) pattern.lastIndex += 1
  }
  return sites
}

test('a host without requestRejection still only serves a loopback peer', async () => {
  // `requestRejection` was removed in v0.2.2-rc.2, so this is the branch that
  // runs on every currently supported release when no Peer is handed over (an
  // old Host, or a two-argument call). It must stay fail-closed: a socket the
  // plugin cannot place is not evidence of an admitted caller.
  const { rejectionFor } = await import('../config-http.js')
  const ctx = { get: () => ({ authenticate: () => ({ peer: 'unused' }) }) }
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '127.0.0.1' } }), undefined)
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '::1' } }), undefined)
  assert.equal(rejectionFor(ctx, { socket: { remoteAddress: '10.0.0.5' } }), 403)
  assert.equal(rejectionFor(ctx, {}), 403)
})

test('an admitted Peer is authorised as the owner, whatever the socket says', async () => {
  // Host 已认证 ≠ 已授权 owner: `auth: 'required'` only proves that some live
  // Peer called, and 0.4 mints non-owner principals. The loopback fallback above
  // cannot help — a reverse proxy makes every caller look local — so the third
  // handler argument decides.
  const { rejectionFor } = await import('../config-http.js')
  const ctx = { get: () => undefined }
  const loopback = { socket: { remoteAddress: '127.0.0.1' } }
  const remote = { socket: { remoteAddress: '10.0.0.5' } }
  const owner = { principal: { kind: 'owner' } }
  assert.equal(rejectionFor(ctx, loopback, owner), undefined)
  assert.equal(rejectionFor(ctx, remote, owner), undefined)
  assert.equal(rejectionFor(ctx, loopback, { principal: { kind: 'share-viewer' } }), 403)
  assert.equal(rejectionFor(ctx, loopback, {}), 403)
})
