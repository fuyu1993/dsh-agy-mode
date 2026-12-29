#!/usr/bin/env node
/*
 * Assemble `src/client/*` into the single browser bundle `client.js`.
 *
 * A DSH client bundle may only `require` platform seeds (`react`, `react-dom`)
 * and must register itself through `window.__ModuleLoader__.load`. The source
 * modules live as ESM fragments whose relative imports only describe ordering
 * and the dependency graph: they are stripped here and every module body is
 * concatenated inside one factory closure, preserving the original 4-space
 * factory indentation (including raw CSS inside GLOBAL_STYLE).
 *
 * Zero dependencies, like the rest of the build:
 *
 *   node scripts/build-client.mjs           rewrite client.js
 *   node scripts/build-client.mjs --check   exit 1 when client.js is stale
 *
 * @module dsh-agy-mode/scripts/build-client
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { clientSharedBlock, renderSharedBlock } from './sync-client-shared.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(ROOT, 'src', 'client')
const CLIENT = join(ROOT, 'client.js')

/**
 * Topological module order. Dependencies may only point at modules to the left.
 * Keep this list in sync with the import graph; buildClient() verifies it.
 */
export const CLIENT_MODULES = [
  'ui',
  'constants',
  'dict',
  'styles',
  'formatters',
  'markdown',
  'report-export',
  'api',
  'store',
  'snapshot-hub',
  'settings',
  'quick-dialog',
  'tool-view',
  'orchestration-panel',
  'entry',
]

const IMPORT_LINE = /^[ \t]*import\s+([\s\S]*?)\s+from\s+['"](\.\/[^'"]+)['"]\s*;?[ \t]*$/
const IMPORT_START = /^[ \t]*import\b/
const EXPORT_DECL = /^([ \t]*)export\s+((?:async\s+)?(?:function|const|let|var|class)\b.*)$/
const EXPORT_LIST = /^[ \t]*export\s*\{[^}]*\}\s*;?[ \t]*$/

const normalizeEol = text => String(text).replace(/\r\n?/g, '\n')

function parseImportNames(clause) {
  const match = /^\{([\s\S]*)\}$/.exec(clause.trim())
  if (match === null) return undefined
  const parts = match[1].split(',').map(part => part.trim()).filter(Boolean)
  // The concatenating build has no alias table: `import { a as b }` would be
  // silently dropped and turn into a runtime ReferenceError. Reject it instead.
  if (parts.some(part => /\s+as\s+/.test(part))) return undefined
  return parts
}

/** Collect factory-level declarations so two modules cannot silently shadow each other. */
function parseDeclarations(body) {
  const names = []
  const simple = /^ {4}(?:(?:async\s+)?function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)|^ {4}(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/
  const destructured = /^ {4}(?:const|let|var)\s*\{([^}]*)\}/
  for (const line of body.split('\n')) {
    const match = simple.exec(line)
    if (match !== null) {
      names.push(match[1] ?? match[2])
      continue
    }
    const binding = destructured.exec(line)
    if (binding !== null) {
      for (const part of binding[1].split(',')) {
        const name = part.trim().split(/\s*[:=]\s*/)[0].trim()
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) names.push(name)
      }
    }
  }
  return names
}

/** Collect exported top-level identifiers from one source module. */
function parseExports(source) {
  const names = new Set()
  for (const line of normalizeEol(source).split('\n')) {
    const match = /^[ \t]*export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(line)
    if (match !== null) names.add(match[1])
    const list = /^[ \t]*export\s*\{([^}]*)\}\s*;?[ \t]*$/.exec(line)
    if (list !== null) {
      for (const entry of list[1].split(',')) {
        const name = entry.trim().split(/\s+as\s+/)[0].trim()
        if (name) names.add(name)
      }
    }
  }
  return names
}

/** Read and strip one module; imports are validated against the ordered graph. */
function prepareModule(name, sources, exportsByName) {
  const file = join(SRC, `${name}.js`)
  if (!existsSync(file)) return undefined
  const source = normalizeEol(readFileSync(file, 'utf8'))
  const lines = source.split('\n')
  const output = []
  const imports = []
  for (const line of lines) {
    if (IMPORT_START.test(line)) {
      const match = IMPORT_LINE.exec(line)
      if (match === null) {
        throw new Error(`${name}.js: imports must be single-line relative named imports`)
      }
      const names = parseImportNames(match[1])
      const specifier = match[2]
      if (names === undefined) {
        throw new Error(`${name}.js: unsupported import clause "${match[1].trim()}"`)
      }
      const target = specifier.replace(/^\.\//, '').replace(/\.js$/, '')
      imports.push({ target, names })
      continue
    }
    if (EXPORT_LIST.test(line)) continue
    const exported = EXPORT_DECL.exec(line)
    if (exported !== null) {
      output.push(`${exported[1]}${exported[2]}`)
      continue
    }
    if (/^[ \t]*export\b/.test(line)) {
      throw new Error(`${name}.js: unsupported export form: ${line.trim()}`)
    }
    output.push(line)
  }
  const body = output.join('\n').replace(/\n+$/, '')
  return { name, body, imports }
}

/**
 * Build the complete client bundle text in memory.
 * @returns `{ output, modules }` where `modules` lists included module names.
 */
export function buildClient() {
  const present = CLIENT_MODULES.filter(name => existsSync(join(SRC, `${name}.js`)))
  const missing = CLIENT_MODULES.filter(name => !present.includes(name))
  if (missing.length > 0) {
    throw new Error(`missing src/client modules: ${missing.map(name => `${name}.js`).join(', ')}`)
  }
  const sources = new Map()
  const exportsByName = new Map()
  for (const name of present) {
    const source = normalizeEol(readFileSync(join(SRC, `${name}.js`), 'utf8'))
    sources.set(name, source)
    exportsByName.set(name, parseExports(source))
  }

  const bodies = []
  const declarations = new Map()
  let hasFormatters = false
  for (let index = 0; index < present.length; index += 1) {
    const name = present[index]
    const prepared = prepareModule(name, sources, exportsByName)
    for (const imp of prepared.imports) {
      const targetIndex = present.indexOf(imp.target)
      if (targetIndex < 0) throw new Error(`${name}.js imports missing module ./${imp.target}.js`)
      if (targetIndex >= index) {
        throw new Error(`cyclic or out-of-order import: ${name}.js -> ./${imp.target}.js`)
      }
      const targetExports = exportsByName.get(imp.target)
      for (const symbol of imp.names) {
        if (!targetExports?.has(symbol)) {
          throw new Error(`${name}.js imports { ${symbol} } but ./${imp.target}.js does not export it`)
        }
      }
    }
    if (name === 'formatters') {
      hasFormatters = true
      const actual = clientSharedBlock(sources.get(name))
      const expected = renderSharedBlock()
      if (actual !== expected) {
        throw new Error('src/client/formatters.js shared block is out of date with review-parser.js; run `node scripts/sync-client-shared.mjs`')
      }
    }
    for (const symbol of parseDeclarations(prepared.body)) {
      const owner = declarations.get(symbol)
      if (owner !== undefined) {
        throw new Error(`duplicate top-level declaration "${symbol}" in ${owner}.js and ${name}.js`)
      }
      declarations.set(symbol, name)
    }
    bodies.push(prepared.body)
  }

  if (present.at(-1) !== 'entry') throw new Error('entry.js must be the final module')
  if (!hasFormatters) throw new Error('src/client/formatters.js is missing')

  const output = [
    'window.__ModuleLoader__.load({',
    "  id: 'dsh-agy-mode',",
    '  factory: (require) => {',
    ...bodies,
    '    return clientModule',
    '  },',
    '})',
    '',
  ].join('\n')

  if (/^[ \t]*export\b/m.test(output)) throw new Error('built client.js still contains export syntax')
  if (/require\(\s*['"]\./.test(output)) throw new Error('built client.js contains a relative require')
  for (const match of output.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    if (match[1] !== 'react' && match[1] !== 'react-dom') {
      throw new Error(`built client.js requires unsupported module ${match[1]}`)
    }
  }
  return { output, modules: present }
}

const invokedDirectly = process.argv[1] !== undefined
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url

if (invokedDirectly) {
  const check = process.argv.includes('--check')
  const { output, modules } = buildClient()
  if (check) {
    // Match the shared-block guard's Windows tolerance: a CRLF checkout is
    // compared as LF, while all generated content (including final newline)
    // must match byte for byte.
    const actual = normalizeEol(readFileSync(CLIENT, 'utf8'))
    if (actual !== output) {
      process.stderr.write('client.js is out of date with src/client; run `node scripts/build-client.mjs`\n')
      process.exitCode = 1
    } else {
      process.stdout.write(`client.js is up to date (${modules.length} modules)\n`)
    }
  } else {
    const before = existsSync(CLIENT) ? readFileSync(CLIENT, 'utf8') : undefined
    if (before === output) {
      process.stdout.write(`client.js already up to date (${modules.length} modules)\n`)
    } else {
      writeFileSync(CLIENT, output)
      process.stdout.write(`client.js updated (${modules.length} modules)\n`)
    }
  }
}
