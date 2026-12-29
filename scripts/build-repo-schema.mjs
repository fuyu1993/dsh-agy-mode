#!/usr/bin/env node
/*
 * Generate schema/dsh-agy.schema.json from REPO_CONFIG_SPEC in repo-config.js.
 * Zero dependencies: keeps the editor schema and the tolerant runtime parser on
 * the same bounds without adding a JSON Schema runtime dependency.
 *
 *   node scripts/build-repo-schema.mjs           write the schema file
 *   node scripts/build-repo-schema.mjs --check   exit 1 when it is out of date
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { REPO_CONFIG_SPEC } from '../repo-config.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const SCHEMA_PATH = join(ROOT, 'schema', 'dsh-agy.schema.json')

/** Build the deterministic draft-07 schema object from the runtime spec. */
export function repoSchemaObject(spec = REPO_CONFIG_SPEC) {
  const properties = {
    $schema: {
      type: 'string',
      minLength: 1,
      description: 'JSON Schema reference for editor completion and validation, e.g. ./node_modules/dsh-agy-mode/schema/dsh-agy.schema.json.',
    },
  }
  for (const [name, field] of Object.entries(spec)) {
    if (field.type === 'string-list') {
      properties[name] = {
        type: 'array',
        maxItems: field.maxItems,
        default: [],
        description: field.description,
        items: { type: 'string', minLength: 1, maxLength: field.maxLength },
      }
    } else if (field.type === 'string') {
      properties[name] = {
        type: 'string',
        minLength: 1,
        maxLength: field.maxLength,
        ...(field.pattern === undefined ? {} : { pattern: field.pattern }),
        description: field.description,
      }
    } else {
      throw new Error(`unsupported REPO_CONFIG_SPEC field type: ${name}`)
    }
  }
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    $id: 'https://raw.githubusercontent.com/fuyu1993/dsh-agy-mode/main/schema/dsh-agy.schema.json',
    title: '.dsh-agy.json — dsh-agy-mode repository review policy',
    description: 'Repository-level review policy for dsh-agy-mode. allowedRoots is intentionally rejected here: it may only be configured on the Plugins page.',
    type: 'object',
    additionalProperties: false,
    properties,
  }
}

export function renderRepoSchema(spec = REPO_CONFIG_SPEC) {
  return `${JSON.stringify(repoSchemaObject(spec), null, 2)}\n`
}

function main() {
  const check = process.argv.includes('--check')
  const expected = renderRepoSchema()
  if (check) {
    let actual = ''
    try { actual = readFileSync(SCHEMA_PATH, 'utf8').replace(/\r\n?/g, '\n') } catch {}
    if (actual !== expected) {
      process.stderr.write('schema/dsh-agy.schema.json is out of date; run `npm run build:schema`\n')
      process.exitCode = 1
    }
    return
  }
  mkdirSync(dirname(SCHEMA_PATH), { recursive: true })
  const previous = (() => { try { return readFileSync(SCHEMA_PATH, 'utf8') } catch { return undefined } })()
  if (previous === expected) {
    process.stdout.write('schema/dsh-agy.schema.json already up to date\n')
    return
  }
  writeFileSync(SCHEMA_PATH, expected)
  process.stdout.write('schema/dsh-agy.schema.json updated\n')
}

const invokedDirectly = process.argv[1] !== undefined
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url
if (invokedDirectly) main()