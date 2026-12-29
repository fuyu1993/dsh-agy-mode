/*
 * Antigravity planner mode — agy CLI capability snapshots (QA-05).
 *
 * `doctor` already parses `agy --help` into a capability matrix. This module
 * remembers the matrix for the agy versions the plugin was verified against
 * and reports flags/subcommands that disappeared or appeared in a newer build.
 * It is pure and dependency-free so the doctor can use it without adding a CLI
 * probe or network call.
 *
 * Snapshots are derived from recorded `--help` fixtures under
 * `test/fixtures/agy/<version>/help.txt`; tests compare the two so this table
 * cannot silently drift from the fixtures. To add a version run
 * `scripts/capture-agy-fixtures.mjs --version <x.y.z> --out test/fixtures/agy`.
 *
 * @module dsh-agy-mode/agy-contracts
 */
import { parseCliCapabilities } from './config-model.js'

const FLAG_LABELS = Object.freeze({
  stdin: '--input-format',
  streamJson: '--output-format stream-json',
  jsonSchema: '--json-schema',
  disableSlashCommands: '--disable-slash-commands',
  addDir: '--add-dir',
})

const CAPABILITY_LABELS = Object.freeze({
  sandbox: '--sandbox',
  settings: '--settings',
  server: '--server',
  agent: '--agent',
  streamJsonInput: '--input-format stream-json',
  usage: 'usage subcommand',
  conversations: 'conversations subcommand',
})

/** Verified `--help` capability matrices, keyed by the agy version. */
export const AGY_HELP_SNAPSHOTS = Object.freeze({
  '1.5.17': Object.freeze({
    flags: Object.freeze({ stdin: true, streamJson: true, jsonSchema: true, disableSlashCommands: true, addDir: true }),
    capabilities: Object.freeze({ sandbox: false, settings: false, server: false, agent: false, streamJsonInput: false, usage: false, conversations: false }),
  }),
  '1.5.28': Object.freeze({
    flags: Object.freeze({ stdin: true, streamJson: true, jsonSchema: true, disableSlashCommands: true, addDir: true }),
    capabilities: Object.freeze({ sandbox: false, settings: false, server: false, agent: false, streamJsonInput: false, usage: false, conversations: false }),
  }),
  '1.6.4': Object.freeze({
    flags: Object.freeze({ stdin: true, streamJson: true, jsonSchema: true, disableSlashCommands: true, addDir: true }),
    capabilities: Object.freeze({ sandbox: true, settings: true, server: true, agent: true, streamJsonInput: true, usage: true, conversations: true }),
  }),
})

/** Extract the semantic version from `agy --version` style output. */
export function agyVersionOf(value) {
  const match = String(value ?? '').match(/\d+\.\d+\.\d+/)
  return match === null ? undefined : match[0]
}

function compareSemver(left, right) {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return 0
}

/** Pick the exact snapshot, or the newest verified snapshot in the same minor family. */
export function snapshotForAgyVersion(value) {
  const version = agyVersionOf(value)
  if (version === undefined) return undefined
  if (Object.hasOwn(AGY_HELP_SNAPSHOTS, version)) return { version, snapshotVersion: version, snapshot: AGY_HELP_SNAPSHOTS[version] }
  const family = version.split('.').slice(0, 2).join('.')
  const candidates = Object.keys(AGY_HELP_SNAPSHOTS)
    .filter(key => key.startsWith(`${family}.`))
    .sort(compareSemver)
  const latest = candidates.at(-1)
  return latest === undefined ? undefined : { version, snapshotVersion: latest, snapshot: AGY_HELP_SNAPSHOTS[latest] }
}

/**
 * Compare parsed `--help` capabilities with the snapshot for this agy version.
 * `matched` is true only when a snapshot was found and no flag/capability
 * changed. Unknown versions return a warning instead of guessing.
 */
export function compareHelpCapabilities(helpText, version) {
  const parsed = parseCliCapabilities(helpText)
  const resolved = snapshotForAgyVersion(version)
  if (resolved === undefined) {
    const normalized = agyVersionOf(version)
    return {
      version: normalized ?? null,
      snapshotVersion: null,
      matched: false,
      missingFlags: [],
      addedFlags: [],
      missingCapabilities: [],
      addedCapabilities: [],
      warnings: [`no --help capability snapshot for agy ${normalized ?? 'unknown'}; capability drift was not checked`],
    }
  }
  const missingFlags = []
  const addedFlags = []
  const missingCapabilities = []
  const addedCapabilities = []
  for (const [key, expected] of Object.entries(resolved.snapshot.flags)) {
    const actual = parsed.flags[key] === true
    if (expected && !actual) missingFlags.push(key)
    if (!expected && actual) addedFlags.push(key)
  }
  for (const [key, expected] of Object.entries(resolved.snapshot.capabilities)) {
    const actual = parsed.capabilities[key] === true
    if (expected && !actual) missingCapabilities.push(key)
    if (!expected && actual) addedCapabilities.push(key)
  }
  const warnings = [
    ...missingFlags.map(key => `agy --help is missing expected flag ${FLAG_LABELS[key] ?? key} (snapshot ${resolved.snapshotVersion})`),
    ...missingCapabilities.map(key => `agy --help is missing expected capability ${CAPABILITY_LABELS[key] ?? key} (snapshot ${resolved.snapshotVersion})`),
    ...addedFlags.map(key => `agy --help reports a new flag ${FLAG_LABELS[key] ?? key} (snapshot ${resolved.snapshotVersion})`),
    ...addedCapabilities.map(key => `agy --help reports a new capability ${CAPABILITY_LABELS[key] ?? key} (snapshot ${resolved.snapshotVersion})`),
  ]
  return {
    version: resolved.version,
    snapshotVersion: resolved.snapshotVersion,
    matched: warnings.length === 0,
    missingFlags,
    addedFlags,
    missingCapabilities,
    addedCapabilities,
    warnings,
    flags: parsed.flags,
    capabilities: parsed.capabilities,
  }
}