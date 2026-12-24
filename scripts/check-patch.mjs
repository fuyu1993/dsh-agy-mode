#!/usr/bin/env node
/*
 * Structure and export consistency guard for `dsh-agy-mode` (ARCH-02).
 *
 * The old `check-preset-drift.mjs` compared `cordis.patch.yml` against the
 * installed DSH Standard preset. v1.1.0 retires `preset-agy` and mounts the
 * planner at the Host/profile layer, so there is no preset inventory to
 * mirror any more. What still needs guarding is this package's own contract:
 *
 *   - `cordis.patch.yml` inserts exactly the two Host rows (`agy-planner-config`
 *     and `agy-planner`), never a preset or an agent-preset mirror;
 *   - each row's plugin name resolves through `package.json#exports` to a file
 *     that exists and declares the matching plugin `name`;
 *   - every config key written in the patch is actually read by that row, and
 *     every export target exists and is published by `package.json#files`.
 *
 * Zero external dependencies: the patch is parsed line by line, like the
 * previous checker. The functions are exported so `node --test` can drive
 * failure cases without touching the real files.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Row ids the Host-level bundle must insert, in order. */
export const EXPECTED_PATCH_ROWS = ['agy-planner-config', 'agy-planner']

/** Package names that would mean the preset mirror came back. */
export const FORBIDDEN_PATCH_MARKERS = ['preset-agy', '@deepseek-ai/dsh-agent-preset']

/** Strip one YAML scalar's surrounding quotes and trailing comment. */
function scalar(raw) {
  let text = String(raw ?? '').trim()
  if (text.startsWith("'")) {
    const end = text.indexOf("'", 1)
    if (end > 0) return text.slice(1, end)
  }
  if (text.startsWith('"')) {
    const end = text.indexOf('"', 1)
    if (end > 0) return text.slice(1, end)
  }
  const hash = text.indexOf(' #')
  if (hash >= 0) text = text.slice(0, hash).trim()
  return text
}

/**
 * Parse the inserted rows of a Cordis patch YAML.
 *
 * Returns every `- id:` row with its indentation and the top-level keys of its
 * `config:` block (for a Host row: `name`, `id`, and the fields directly under
 * `config:`). A full YAML parser is deliberately avoided: the patch dialect is
 * a narrow indented list, and a dependency would defeat the zero-install guard.
 *
 * @param yamlText - contents of `cordis.patch.yml`.
 * @returns `{ rows, insertIndent, hasInsert }`.
 */
export function parsePatchRows(yamlText) {
  const lines = String(yamlText ?? '').split(/\r?\n/)
  const rows = []
  let insertIndent = -1
  let hasInsert = false
  let current
  let inBlockScalarIndent = -1
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue
    const indent = line.search(/\S/)
    if (inBlockScalarIndent >= 0) {
      if (indent > inBlockScalarIndent) continue
      inBlockScalarIndent = -1
    }
    if (/[|>][-+]?\s*$/.test(trimmed)) {
      inBlockScalarIndent = indent
      continue
    }
    const insertMatch = line.match(/^(\s*)-\s+insert:\s*$/)
    if (insertMatch !== null) {
      hasInsert = true
      insertIndent = insertMatch[1].length
      current = undefined
      continue
    }
    if (!hasInsert) continue
    if (indent <= insertIndent && !/^\s*-\s+/.test(line)) {
      insertIndent = -1
      current = undefined
      continue
    }
    const idMatch = line.match(/^(\s*)-\s+id:\s*(.+)$/)
    if (idMatch !== null) {
      if (insertIndent >= 0 && idMatch[1].length <= insertIndent) {
        insertIndent = -1
        current = undefined
        continue
      }
      current = { id: scalar(idMatch[2]), indent: idMatch[1].length, name: undefined, configKeys: [], config: {}, line: index + 1 }
      rows.push(current)
      continue
    }
    if (current === undefined) continue
    if (/^\s*-\s+/.test(line) && indent <= current.indent) {
      current = undefined
      continue
    }
    if (insertIndent >= 0 && indent <= insertIndent) {
      current = undefined
      continue
    }
    const nameMatch = line.match(/^(\s*)name:\s*(.+)$/)
    if (nameMatch !== null && current.name === undefined && nameMatch[1].length === current.indent + 2) {
      current.name = scalar(nameMatch[2])
      continue
    }
    const configMatch = line.match(/^(\s*)config:\s*$/)
    if (configMatch !== null) {
      current.configIndent = configMatch[1].length
      continue
    }
    if (current.configIndent !== undefined && indent === current.configIndent + 2) {
      const field = line.match(/^\s*([A-Za-z0-9_]+):\s*(.*)$/)
      if (field !== null) {
        current.configKeys.push(field[1])
        current.config[field[1]] = scalar(field[2])
      }
    }
  }
  return { rows, hasInsert: hasInsert && rows.length > 0 }
}

/** Resolve one plugin name (`dsh-agy-mode` / `dsh-agy-mode/planner`) through package exports. */
export function exportKeyForPlugin(name, packageName) {
  if (name === packageName) return '.'
  if (typeof name === 'string' && name.startsWith(`${packageName}/`)) return `./${name.slice(packageName.length + 1)}`
  return undefined
}

/**
 * Validate the package's Cordis patch and export contract.
 * @param options - `{ root?, patchText?, packageJson?, readFile? }`.
 * @returns `{ ok, errors, rows }`.
 */
export function checkPatch(options = {}) {
  const root = options.root ?? ROOT
  const errors = []
  const readText = options.readFile ?? (relative => readFileSync(join(root, relative), 'utf8'))
  const patchText = options.patchText ?? readText('cordis.patch.yml')
  let packageJson = options.packageJson
  if (packageJson === undefined) {
    try { packageJson = JSON.parse(readText('package.json')) } catch (error) {
      return { ok: false, errors: [`package.json is unreadable: ${String(error?.message ?? error)}`], rows: [] }
    }
  }
  const packageName = packageJson?.name ?? 'dsh-agy-mode'

  for (const marker of FORBIDDEN_PATCH_MARKERS) {
    if (patchText.includes(marker)) errors.push(`cordis.patch.yml must not reference the retired preset mirror (${marker})`)
  }
  const { rows } = parsePatchRows(patchText)
  if (!rows.some(row => row.indent === 4)) errors.push('cordis.patch.yml must insert top-level Host rows (indent 4 under `- insert:`)')
  const ids = rows.filter(row => row.indent === 4).map(row => row.id)
  if (JSON.stringify(ids) !== JSON.stringify(EXPECTED_PATCH_ROWS)) {
    errors.push(`cordis.patch.yml inserted rows must be exactly ${EXPECTED_PATCH_ROWS.join(', ')}; found ${ids.join(', ') || '(none)'}`)
  }
  const configRow = rows.find(row => row.id === 'agy-planner-config')
  const plannerRow = rows.find(row => row.id === 'agy-planner')
  if (configRow?.name !== packageName) {
    errors.push(`agy-planner-config must mount ${packageName}; found ${configRow?.name ?? '(missing)'}`)
  }
  if (plannerRow?.name !== `${packageName}/planner`) {
    errors.push(`agy-planner must mount ${packageName}/planner; found ${plannerRow?.name ?? '(missing)'}`)
  }

  const exportsMap = packageJson?.exports ?? {}
  if (packageJson?.main !== './config.js') errors.push('package.json main must be ./config.js')
  if (packageJson?.dsh?.bundle?.patch !== './cordis.patch.yml') errors.push('package.json dsh.bundle.patch must be ./cordis.patch.yml')
  for (const row of [configRow, plannerRow]) {
    if (row === undefined) continue
    const key = exportKeyForPlugin(row.name, packageName)
    const target = key === undefined ? undefined : exportsMap[key]
    if (typeof target !== 'string') {
      errors.push(`package.json exports is missing "${key}" for plugin ${row.name}`)
      continue
    }
    if (!existsSync(join(root, target))) {
      errors.push(`export ${key} points at missing file ${target}`)
      continue
    }
    const source = typeof options.sourceOf === 'function' ? options.sourceOf(target) : readText(target)
    const pluginName = target === './index.js' ? 'agy-planner' : 'agy-planner-config'
    if (!new RegExp(`export\\s+const\\s+name\\s*=\\s*['\"]${pluginName}['\"]`).test(source)) {
      errors.push(`${target} must declare export const name = '${pluginName}'`)
    }
    if (!/export\s+function\s+apply\s*\(/.test(source)) errors.push(`${target} must export an apply(ctx, config) function`)
    if (target === './config.js') {
      for (const keyName of row.configKeys) {
        // Config-row keys must be schema fields, not just a word in a comment
        // or an unrelated local variable.
        if (!new RegExp(`^\\s*${keyName}\\s*:\\s*(?:z\\.|[A-Za-z_$][\\w$]*\\()`, 'm').test(source)) {
          errors.push(`${row.id} config key "${keyName}" is not known to ${target}`)
        }
      }
    } else if (target === './index.js') {
      for (const keyName of row.configKeys) {
        if (!new RegExp(`\\bconfig\\.${keyName}\\b`).test(source)) {
          errors.push(`${row.id} config key "${keyName}" is not known to ${target}`)
        }
      }
    }
  }

  for (const [key, target] of Object.entries(exportsMap)) {
    if (typeof target !== 'string' || !target.startsWith('./') || target.includes('*')) continue
    if (!existsSync(join(root, target))) errors.push(`package.json export ${key} points at missing file ${target}`)
  }
  const files = Array.isArray(packageJson?.files) ? packageJson.files : []
  for (const required of ['cordis.patch.yml', 'config.js', 'index.js', 'client.js', 'docs']) {
    if (!files.includes(required)) errors.push(`package.json files must include ${required}`)
  }
  for (const [key, target] of Object.entries(exportsMap)) {
    if (typeof target !== 'string' || !target.startsWith('./') || target.includes('*')) continue
    const rootFile = target.slice(2).split('/')[0]
    if (files.includes(target.slice(2)) || files.includes(rootFile)) continue
    if (key === './package.json') continue
    errors.push(`export ${key} target ${target} is not covered by package.json files`)
  }
  return { ok: errors.length === 0, errors, rows }
}

function main() {
  const result = checkPatch()
  if (result.ok) {
    console.log(`[check-patch] OK: cordis.patch.yml mounts ${EXPECTED_PATCH_ROWS.join(' + ')} at Host level; exports resolve.`)
    return
  }
  console.error('[check-patch] FAILED:')
  for (const error of result.errors) console.error(`  - ${error}`)
  process.exitCode = 1
}

if (process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main()
