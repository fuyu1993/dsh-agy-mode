/*
 * Antigravity planner mode — the small pieces every server module needs.
 *
 * These used to be copied into each module that needed them: `boundedSet` in
 * four places, the mutating-tool set in two, and the ancestor walk for a Git
 * root in the planner runtime only. Copies drift, and the drift is silent — one
 * module bumps its LRU cap, another keeps the old one, and a change to which
 * tools count as mutating stops applying to the panel (CHORE-02).
 *
 * So this module is a leaf on purpose: it imports nothing from the plugin. Every
 * other server module may import it, and none of them may be imported here — an
 * import in the other direction would make the module graph cyclic for the sake
 * of one Map helper.
 *
 * No DSH imports either: a test can require this file and drive it directly.
 *
 * @module dsh-agy-mode/shared
 */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Maximum tracked task roots per in-memory map, so a long-lived process stays bounded. */
export const MAX_TRACKED_ROOTS = 200

/** Direct file-editing tools whose success always marks the task dirty. */
export const FILE_MUTATING_TOOLS = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor'])

/** Shell/terminal tools that may mutate files (checked via repo fingerprint). */
export const SHELL_TOOLS = new Set(['bash', 'pwsh', 'terminal_send'])

/** Tools whose call means the agent may have changed something worth reviewing. */
export const MUTATING_TOOLS = new Set([...FILE_MUTATING_TOOLS, ...SHELL_TOOLS])

/**
 * Set an entry in a bounded Map, refreshing insertion order as a lightweight LRU.
 *
 * A plain `Map` already keeps insertion order, which is the order this uses:
 * deleting before setting moves the key to the back, so the first key is always
 * the least recently written one.
 *
 * @param map - the Map to write into.
 * @param key - the entry key.
 * @param value - the entry value.
 * @param maxEntries - how many entries the map may keep.
 */
export function boundedSet(map, key, value, maxEntries = MAX_TRACKED_ROOTS) {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

/** Read a Cordis service without letting an absent registry throw. */
function serviceOf(ctx, name) {
  try {
    return ctx?.get?.(name)
  } catch {
    return undefined
  }
}

/**
 * How many live subagent sessions the task has.
 *
 * Returns `undefined` — not zero — when the `agents` service is not available:
 * "unknown" and "none" look the same in the panel otherwise, and a wrong zero
 * would suggest delegations were counted and found absent. A caller that needs a
 * number (the delegation guard) passes `?? 0`; a caller that renders it (the
 * panel) keeps the difference.
 *
 * The walk goes through `parentSession` headers rather than the service's own
 * registry so a resumed or unmanaged child is still counted under its root.
 *
 * @param ctx - a Cordis-like context.
 * @param rootId - the task root session id.
 */
export function liveDescendants(ctx, rootId) {
  if (typeof rootId !== 'string' || rootId.length === 0) return undefined
  const agents = serviceOf(ctx, 'agents')
  if (agents === undefined || typeof agents.list !== 'function') return undefined
  try {
    const seen = new Set([rootId])
    for (let added = true; added;) {
      added = false
      for (const agent of agents.list()) {
        const header = agent?.session?.header
        if (header === undefined) continue
        if (seen.has(header.id) || header.parentSession === undefined) continue
        if (!seen.has(header.parentSession)) continue
        seen.add(header.id)
        added = true
      }
    }
    return seen.size - 1
  } catch {
    return undefined
  }
}

/**
 * Nearest ancestor directory carrying a `.git` marker, without spawning git.
 *
 * The review baseline and the repository policy both key on a checkout's root,
 * so a task that mutates at `/repo` and reviews from `/repo/packages/a` shares
 * one entry. `git rev-parse --show-toplevel` would answer the same question, but
 * this runs on every mutating call and before each preflight, where a subprocess
 * that only answers a layout question is pure overhead.
 *
 * @param start - directory to start from.
 * @returns the root, or `undefined` outside a Git checkout.
 */
export function findRepoRootSync(start) {
  let dir = resolve(start)
  for (;;) {
    try {
      if (existsSync(join(dir, '.git'))) return dir
    } catch {
      return undefined
    }
    const parent = resolve(dir, '..')
    if (parent === dir) return undefined
    dir = parent
  }
}
