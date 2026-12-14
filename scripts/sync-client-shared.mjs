#!/usr/bin/env node
/*
 * Copy the browser-shared slice of `review-parser.js` into `client.js`.
 *
 * A DSH client bundle may only `require` platform seeds, so it cannot import a
 * sibling module: every shared pure function has to be physically present in
 * `client.js`. Hand-copying is how the two review parsers drifted apart in the
 * first place (CHORE-01), so the copy is generated from one source and verified:
 *
 *   node scripts/sync-client-shared.mjs           rewrite client.js in place
 *   node scripts/sync-client-shared.mjs --check   exit 1 when it is out of date
 *
 * Zero dependencies, like the rest of the build: it reads two text files and
 * splices one marked block.
 *
 * @module dsh-agy-mode/scripts/sync-client-shared
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = join(ROOT, 'review-parser.js')
const CLIENT = join(ROOT, 'client.js')

/** Where the copied block starts/ends inside `review-parser.js`. */
const SOURCE_START = '// @client-shared:start'
const SOURCE_END = '// @client-shared:end'
/** Where it is spliced into `client.js`. */
const CLIENT_START = '/* @shared-generated:start */'
const CLIENT_END = '/* @shared-generated:end */'

/**
 * The exact text `client.js` must contain between its generated markers.
 *
 * The block is indented four spaces because `client.js` is one factory body; the
 * indentation is part of the expected string, so a re-indent is caught rather
 * than silently shipped.
 */
export function renderSharedBlock() {
  const source = readFileSync(SOURCE, 'utf8')
  const start = source.indexOf(SOURCE_START)
  const end = source.indexOf(SOURCE_END)
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`${SOURCE} is missing its @client-shared markers`)
  }
  const body = source.slice(start + SOURCE_START.length, end).replace(/^\r?\n/, '').trimEnd()
  const indented = body.split('\n').map(line => (line.length === 0 ? '' : `    ${line}`)).join('\n')
  return [
    '    // Generated from review-parser.js by scripts/sync-client-shared.mjs.',
    '    // Edit the source and run `npm run sync:client`; a test fails on drift.',
    indented,
  ].join('\n')
}

/** The current generated block in `client.js`, or undefined when it is absent. */
export function clientSharedBlock(clientSource = readFileSync(CLIENT, 'utf8')) {
  const start = clientSource.indexOf(CLIENT_START)
  const end = clientSource.indexOf(CLIENT_END)
  if (start === -1 || end === -1 || end < start) return undefined
  return clientSource.slice(start + CLIENT_START.length, end).replace(/^\r?\n/, '').trimEnd()
}

/** Rewrite `client.js` with the current shared block. Returns whether it changed. */
export function syncClient() {
  const source = readFileSync(CLIENT, 'utf8')
  const block = renderSharedBlock()
  const start = source.indexOf(CLIENT_START)
  const end = source.indexOf(CLIENT_END)
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`${CLIENT} is missing its @shared-generated markers`)
  }
  // Keep the whitespace before the end marker: `client.js` is one indented
  // factory body, and a marker left at column zero makes the diff unreadable.
  const suffixStart = source.lastIndexOf('\n', end)
  const suffix = suffixStart === -1 ? `\n${source.slice(end)}` : source.slice(suffixStart)
  const next = `${source.slice(0, start + CLIENT_START.length)}\n${block}${suffix}`
  if (next === source) return false
  writeFileSync(CLIENT, next)
  return true
}

const invokedDirectly = process.argv[1] !== undefined
  && fileURLToPath(import.meta.url) === process.argv[1]

if (invokedDirectly) {
  const check = process.argv.includes('--check')
  if (check) {
    const expected = renderSharedBlock()
    const actual = clientSharedBlock()
    if (actual !== expected) {
      process.stderr.write('client.js shared block is out of date; run `npm run sync:client`\n')
      process.exitCode = 1
    }
  } else {
    const changed = syncClient()
    process.stdout.write(changed ? 'client.js updated from review-parser.js\n' : 'client.js already up to date\n')
  }
}
