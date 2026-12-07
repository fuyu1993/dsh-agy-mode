#!/usr/bin/env node
/*
 * Preset inventory drift checker for `dsh-agy-mode`.
 *
 * `cordis.patch.yml` mirrors DSH Standard preset's plugin inventory inside
 * `preset-agy` plus `agy-planner`. When DSH adds, removes, or renames a
 * built-in tool/plugin in `standard.patch.yml`, this script catches the drift
 * instead of letting `dsh-agy-mode` fall behind silently.
 *
 * Zero external dependencies: parses the indented YAML plugin list directly and
 * locates DSH's `standard.patch.yml` via `DSH_STANDARD_PRESET_PATH`, Node
 * module resolution, or the installed macOS/Linux/Windows DSH desktop app.
 */

import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

/** Plugins intentionally added by `preset-agy` beyond Standard. */
export const ALLOWED_EXTRA_IDS = new Set(['agy-planner'])

/**
 * Extract the plugin inventory (including nested `cordis:group` children) from
 * a preset YAML patch file.
 *
 * Returns a flat ordered array of `{ path, id, name, group }`, where `path` is
 * `id` for top-level plugins and `parentId/childId` for group members.
 */
export function extractPresetPlugins(yamlText, presetId) {
  const lines = String(yamlText ?? '').split(/\r?\n/)
  let presetStart = -1
  let presetIndent = -1

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(\s*)-\s+id:\s*['"]?([^'"\s#]+)['"]?\s*$/)
    if (match !== null && match[2] === presetId) {
      presetStart = i
      presetIndent = match[1].length
      break
    }
  }
  if (presetStart < 0) {
    throw new Error(`Could not locate preset "${presetId}" in patch YAML`)
  }

  // Locate `plugins:` inside this preset row.
  let pluginsStart = -1
  let pluginsIndent = -1
  for (let i = presetStart + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.trim().length === 0 || line.trim().startsWith('#')) continue
    const indent = line.search(/\S/)
    if (indent <= presetIndent && /^\s*-\s+id:/.test(line)) break
    const m = line.match(/^(\s*)plugins:\s*$/)
    if (m !== null) {
      pluginsStart = i
      pluginsIndent = m[1].length
      break
    }
  }
  if (pluginsStart < 0) {
    throw new Error(`Could not locate "plugins:" under preset "${presetId}"`)
  }

  const results = []
  let topItemIndent = -1
  let currentTop = undefined
  let currentChild = undefined
  let inBlockScalarIndent = -1

  for (let i = pluginsStart + 1; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue
    const indent = line.search(/\S/)

    // Skip YAML block scalar content (`|`, `|-`, `>`, `>-`).
    if (inBlockScalarIndent >= 0) {
      if (indent > inBlockScalarIndent) continue
      inBlockScalarIndent = -1
    }
    if (/[|>][-+]?\s*$/.test(trimmed)) {
      inBlockScalarIndent = indent
    }

    if (indent <= pluginsIndent) break

    const itemMatch = line.match(/^(\s*)-\s+id:\s*['"]?([^'"\s#]+)['"]?\s*$/)
    if (itemMatch !== null) {
      const itemIndent = itemMatch[1].length
      if (topItemIndent < 0) topItemIndent = itemIndent
      if (itemIndent === topItemIndent) {
        currentTop = { path: itemMatch[2], id: itemMatch[2], name: '', group: false }
        currentChild = undefined
        results.push(currentTop)
      } else if (itemIndent > topItemIndent && currentTop !== undefined) {
        currentChild = { path: `${currentTop.id}/${itemMatch[2]}`, id: itemMatch[2], name: '', group: false }
        results.push(currentChild)
      }
      continue
    }

    const nameMatch = line.match(/^(\s*)name:\s*['"]?([^'"\s#]+)['"]?\s*$/)
    if (nameMatch !== null) {
      const target = currentChild !== undefined && nameMatch[1].length > topItemIndent + 2
        ? currentChild
        : currentTop
      if (target !== undefined && target.name === '') {
        target.name = nameMatch[2]
        if (target.name === 'cordis:group') target.group = true
      }
    }
  }

  return results
}

/**
 * Compare `standardPlugins` against `agyPlugins` and report any unexpected drift.
 */
export function diffPresetPlugins(standardPlugins, agyPlugins, { allowedExtra = ALLOWED_EXTRA_IDS } = {}) {
  const stdMap = new Map(standardPlugins.map(item => [item.path, item]))
  const agyMap = new Map(agyPlugins.map(item => [item.path, item]))

  const missing = []
  const extra = []
  const changed = []

  for (const [path, item] of stdMap.entries()) {
    const candidate = agyMap.get(path)
    if (candidate === undefined) {
      missing.push({ path, expectedName: item.name })
    } else if (candidate.name !== item.name) {
      changed.push({ path, expectedName: item.name, actualName: candidate.name })
    }
  }

  for (const [path, item] of agyMap.entries()) {
    if (!stdMap.has(path) && !allowedExtra.has(path)) {
      extra.push({ path, actualName: item.name })
    }
  }

  return {
    ok: missing.length === 0 && extra.length === 0 && changed.length === 0,
    missing,
    extra,
    changed,
    standardCount: standardPlugins.length,
    agyCount: agyPlugins.length,
  }
}

/**
 * Locate and read DSH's `standard.patch.yml` from the local environment.
 * Returns `{ source, content }` or `undefined` when no DSH installation is found.
 */
export function loadStandardPresetYaml() {
  const envPath = process.env.DSH_STANDARD_PRESET_PATH
  if (typeof envPath === 'string' && envPath.trim().length > 0 && existsSync(envPath)) {
    return { source: envPath, content: readFileSync(envPath, 'utf8') }
  }

  // Try Node module resolution (works inside a DSH profile or workspace).
  try {
    const req = createRequire(import.meta.url)
    const resolved = req.resolve('@deepseek-ai/dsh-web-app/presets/standard.patch.yml')
    return { source: resolved, content: readFileSync(resolved, 'utf8') }
  } catch {
    // Fall through to packaged desktop app.
  }

  // macOS packaged desktop app (`app.asar` readable via ELECTRON_RUN_AS_NODE).
  const macAppBin = '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness'
  const macAsarPath = '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-web-app/presets/standard.patch.yml'
  if (process.platform === 'darwin' && existsSync(macAppBin)) {
    try {
      const content = execFileSync(macAppBin, [
        '-e',
        `process.stdout.write(require('node:fs').readFileSync(${JSON.stringify(macAsarPath)}, 'utf8'))`,
      ], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        encoding: 'utf8',
        timeout: 10_000,
      })
      if (content.includes('preset-standard')) {
        return { source: macAsarPath, content }
      }
    } catch {
      // Ignore and report unavailable.
    }
  }

  return undefined
}

const isCli = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isCli) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)))
  const agyPatchPath = join(root, 'cordis.patch.yml')
  const agyYaml = readFileSync(agyPatchPath, 'utf8')
  const standard = loadStandardPresetYaml()
  if (standard === undefined) {
    console.error('[check-preset-drift] Could not locate @deepseek-ai/dsh-web-app/presets/standard.patch.yml. Set DSH_STANDARD_PRESET_PATH to run this check.')
    process.exit(2)
  }
  const stdPlugins = extractPresetPlugins(standard.content, 'preset-standard')
  const agyPlugins = extractPresetPlugins(agyYaml, 'preset-agy')
  const report = diffPresetPlugins(stdPlugins, agyPlugins)
  if (report.ok) {
    console.log(`[check-preset-drift] OK: preset-agy matches preset-standard (${report.standardCount} standard entries + ${report.agyCount - report.standardCount} allowed agy entry).`)
    console.log(`  source: ${standard.source}`)
    process.exit(0)
  }
  console.error('[check-preset-drift] DRIFT DETECTED between preset-standard and preset-agy:')
  for (const item of report.missing) console.error(`  - MISSING in preset-agy: ${item.path} (${item.expectedName})`)
  for (const item of report.extra) console.error(`  - UNEXPECTED EXTRA in preset-agy: ${item.path} (${item.actualName})`)
  for (const item of report.changed) console.error(`  - CHANGED package for ${item.path}: expected ${item.expectedName}, got ${item.actualName}`)
  process.exit(1)
}
