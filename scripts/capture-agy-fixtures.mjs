#!/usr/bin/env node
/*
 * Manually record versioned agy fixtures for QA-05. Zero dependencies.
 *
 *   node scripts/capture-agy-fixtures.mjs --version 1.6.4 [--agy <cmd>] [--out test/fixtures/agy] [--record-calls] [--force]
 *   node scripts/capture-agy-fixtures.mjs --check [--out test/fixtures/agy]
 *
 * `--check` is offline: it validates existing manifests, redaction flags and
 * that each recorded help text still matches AGY_HELP_SNAPSHOTS. Recording
 * calls is opt-in because a real --print call consumes account quota.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { AGY_HELP_SNAPSHOTS, compareHelpCapabilities } from '../agy-contracts.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_FIXTURE_ROOT = join(ROOT, 'test', 'fixtures', 'agy')
export const REQUIRED_VERSIONS = ['1.5.17', '1.5.28', '1.6.4']
export const REQUIRED_FILES = [
  'manifest.json', 'version.txt', 'help.txt',
  'stream/consult.ndjson', 'stream/structured.ndjson', 'stream/continuation.ndjson', 'stream/truncated.ndjson', 'stream/plain.txt',
  'stderr/auth.txt', 'stderr/rate-limit.txt', 'stderr/entitlement.txt', 'stderr/workspace-policy.txt',
  'stderr/account-restriction.txt', 'stderr/transient.txt', 'stderr/conversation-lost.txt',
]

/** Scrub personal paths, emails, conversation ids and token-shaped secrets from recorded text. */
export function sanitizeFixtureText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\/Users\/[^/\s"']+/g, '<HOME>')
    .replace(/\/home\/[^/\s"']+/g, '<HOME>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, 'user@example.com')
    .replace(/"conversation_id"\s*:\s*"[^"]+"/g, '"conversation_id":"fixture-conversation"')
    .replace(/\b(?:sk|ghp|gho|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED]')
}

function readIfExists(path) {
  return existsSync(path) ? readFileSync(path, 'utf8').replace(/\r\n?/g, '\n') : undefined
}

/** Validate one version directory offline. Returns a list of human-readable problems. */
export function validateVersionDir(root, version) {
  const dir = join(root, version)
  const problems = []
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [`missing fixture directory: ${dir}`]
  for (const name of REQUIRED_FILES) {
    if (!existsSync(join(dir, name))) problems.push(`${version}: missing ${name}`)
  }
  const manifestText = readIfExists(join(dir, 'manifest.json'))
  if (manifestText !== undefined) {
    try {
      const manifest = JSON.parse(manifestText)
      if (manifest.captureVersion !== 1) problems.push(`${version}: manifest.captureVersion must be 1`)
      if (manifest.agyVersion !== version) problems.push(`${version}: manifest.agyVersion must equal ${version}`)
      if (manifest.redacted !== true) problems.push(`${version}: manifest.redacted must be true`)
      if (!Array.isArray(manifest.files) || manifest.files.length === 0) problems.push(`${version}: manifest.files must be a non-empty array`)
    } catch (error) {
      problems.push(`${version}: manifest.json is invalid JSON: ${String(error?.message ?? error)}`)
    }
  }
  const versionText = readIfExists(join(dir, 'version.txt'))
  if (versionText !== undefined && versionText.trim() !== version) problems.push(`${version}: version.txt contains ${versionText.trim()}`)
  const helpText = readIfExists(join(dir, 'help.txt'))
  if (helpText !== undefined) {
    const result = compareHelpCapabilities(helpText, version)
    if (!result.matched) problems.push(`${version}: help.txt does not match snapshot ${result.snapshotVersion}: ${result.warnings.join('; ')}`)
  }
  const secretPatterns = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bsk-[A-Za-z0-9]{20,}\b/, /\bAIza[0-9A-Za-z_-]{20,}\b/, /\/Users\/[A-Za-z0-9._-]+/, /\/home\/[A-Za-z0-9._-]+/]
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      const target = join(current, entry)
      if (statSync(target).isDirectory()) { walk(target); continue }
      const text = readIfExists(target) ?? ''
      if (secretPatterns.some(pattern => pattern.test(text))) problems.push(`${version}: unredacted value in ${target.slice(dir.length + 1)}`)
    }
  }
  walk(dir)
  return problems
}

/** Validate every version directory under root. */
export function validateFixtureRoot(root = DEFAULT_FIXTURE_ROOT) {
  const problems = []
  if (!existsSync(root)) return [`fixture root does not exist: ${root}`]
  const present = readdirSync(root).filter(name => statSync(join(root, name)).isDirectory())
  for (const version of REQUIRED_VERSIONS) {
    if (!present.includes(version)) problems.push(`missing required version: ${version}`)
  }
  for (const version of present) problems.push(...validateVersionDir(root, version))
  return problems
}

function writeFile(target, content) {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, sanitizeFixtureText(content))
}

function runAgy(command, args, timeout = 15_000) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout, maxBuffer: 2 * 1024 * 1024 })
  if (result.error !== undefined) throw result.error
  return { exitCode: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function capture(options) {
  const dir = join(resolve(options.out), options.version)
  if (existsSync(dir) && !options.force) throw new Error(`${dir} already exists; pass --force to overwrite`)
  if (!Object.hasOwn(AGY_HELP_SNAPSHOTS, options.version)) {
    process.stderr.write(`warning: ${options.version} has no AGY_HELP_SNAPSHOTS entry yet; add the parsed capabilities to agy-contracts.js\n`)
  }
  const checked = (label, result) => {
    if (result.exitCode !== 0) {
      const detail = (result.stderr || result.stdout || '').trim().slice(0, 400)
      throw new Error(`${label} failed with exit code ${result.exitCode}${detail.length === 0 ? '' : `: ${detail}`}`)
    }
    return result
  }
  const version = checked('agy --version', runAgy(options.agy, ['--version']))
  const help = checked('agy --help', runAgy(options.agy, ['--help']))
  const files = []
  const write = (name, content) => { writeFile(join(dir, name), content); files.push(name) }
  write('version.txt', `${(version.stdout || version.stderr).trim().split(/\r?\n/)[0]}\n`)
  write('help.txt', `${help.stdout}${help.stderr}`)
  if (options.recordCalls) {
    const consult = checked('agy --print', runAgy(options.agy, ['--print', 'Reply with exactly: OK', '--output-format', 'stream-json'], 120_000))
    write('stream/consult.ndjson', consult.stdout || consult.stderr)
  }
  const manifest = {
    captureVersion: 1,
    agyVersion: options.version,
    source: 'local-binary',
    platform: `${process.platform}-${process.arch}`,
    capturedAt: new Date().toISOString(),
    redacted: true,
    files: files.sort(),
  }
  write('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`)
  process.stdout.write(`captured ${options.version} into ${dir}\n`)
}

export function parseArgs(argv) {
  const options = { agy: 'agy', version: undefined, out: DEFAULT_FIXTURE_ROOT, recordCalls: false, force: false, check: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--check') options.check = true
    else if (arg === '--record-calls') options.recordCalls = true
    else if (arg === '--force') options.force = true
    else if (arg === '--agy' || arg === '--version' || arg === '--out') {
      const value = argv[index + 1]
      if (value === undefined) throw new Error(`missing value for ${arg}`)
      index += 1
      if (arg === '--agy') options.agy = value
      else if (arg === '--version') options.version = value
      else options.out = value
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  return options
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.check) {
    const problems = validateFixtureRoot(resolve(options.out))
    if (problems.length > 0) {
      for (const problem of problems) process.stderr.write(`${problem}\n`)
      process.exitCode = 1
    } else {
      process.stdout.write(`agy fixtures OK (${REQUIRED_VERSIONS.join(', ')})\n`)
    }
    return
  }
  if (options.version === undefined) throw new Error('--version x.y.z is required unless --check is used')
  capture(options)
}

const invokedDirectly = process.argv[1] !== undefined
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url
if (invokedDirectly) {
  try { main() } catch (error) {
    process.stderr.write(`capture-agy-fixtures: ${String(error?.message ?? error)}\n`)
    process.exitCode = 1
  }
}