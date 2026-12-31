/*
 * Antigravity planner — conversation hygiene helpers.
 *
 * The CLI is always invoked read-only by the Host through the official
 * `agy conversations list` subcommand. These helpers are
 * pure so both the Host route and the tests can exercise every shape without
 * spawning agy.
 *
 * @module dsh-agy-mode/planner/account
 */

/** Remove links and consumer purchase wording from human-facing CLI text. */
export function sanitizeAccountText(value, limit = 800) {
  if (typeof value !== 'string') return undefined
  let text = value.replace(/\s+/g, ' ').trim()
  if (text.length === 0) return undefined
  // Never surface consumer credit purchase links. Keep admin guidance domains
  // (for example gemini.admin.google.com) because Workspace users are told to
  // contact their administrator there.
  text = text
    .replace(/https?:\/\/[^\s)]+/gi, '[link removed]')
    .replace(/(?:one\.google\.com\/ai\/)?credits/gi, (match) => /one\.google\.com/i.test(match) ? '[link removed]' : match)
  // A bare `/credits` path is a purchase link even without a scheme.
  text = text.replace(/(^|[\s(])\/credits\b/gi, '$1[link removed]')
  text = text.replace(/\[link removed\](?:\s*\[link removed\])+/g, '[link removed]').trim()
  if (text.length === 0) return undefined
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

/** Parse a human size such as `579.2 MB` into bytes (binary units). */
export function parseSizeBytes(text) {
  if (typeof text !== 'string') return undefined
  const match = /([\d.]+)\s*(B|KB|MB|GB|TB)?/i.exec(text.trim())
  if (match === null) return undefined
  const value = Number(match[1])
  if (!Number.isFinite(value)) return undefined
  const unit = (match[2] ?? 'B').toUpperCase()
  const scale = { B: 1, KB: 1024, MB: 1024 * 1024, GB: 1024 * 1024 * 1024, TB: 1024 * 1024 * 1024 * 1024 }[unit] ?? 1
  return Math.round(value * scale)
}

/**
 * Parse `agy conversations list` output.
 *
 * The CLI prints a header with the total count/disk usage and one text table row
 * per conversation (`id size modified status title`). Unknown lines are ignored
 * so a future table column still leaves the IDs readable.
 */
export function parseConversationList(text) {
  const raw = typeof text === 'string' ? text : ''
  const lines = raw.split(/\r?\n/)
  const headerMatch = /Saved conversations:\s*(\d+)\s*(?:\(total\s+([^)]+)\))?/i.exec(raw)
  const totalCount = headerMatch === null ? undefined : Number(headerMatch[1])
  const totalText = headerMatch !== null && typeof headerMatch[2] === 'string' ? headerMatch[2].trim() : undefined
  const totalBytes = parseSizeBytes(totalText)
  const conversations = []
  const rowPattern = /^\s*([A-Za-z0-9][A-Za-z0-9._:-]{5,})\s{2,}([\d.]+\s*[KMGTP]?B)\s{2,}(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s{2,}(\S+)\s{2,}(.*)$/i
  for (const line of lines) {
    const match = rowPattern.exec(line)
    if (match === null) continue
    const id = match[1]
    if (/^ID$/i.test(id)) continue
    const sizeText = match[2].replace(/\s+/g, ' ')
    const title = match[5].replace(/\s+/g, ' ').trim()
    conversations.push({
      id,
      sizeText,
      sizeBytes: parseSizeBytes(sizeText),
      modified: match[3],
      status: match[4],
      ...title.length === 0 ? {} : { title: title.length > 160 ? `${title.slice(0, 160)}…` : title },
    })
  }
  return {
    totalCount,
    ...totalText === undefined ? {} : { totalText },
    ...totalBytes === undefined ? {} : { totalBytes },
    conversations,
  }
}

/** Match CLI conversations against the IDs recorded by this plugin. */
export function summarizePluginConversations(parsed, recordedIds, { limit = 100 } = {}) {
  const recorded = new Set([...(recordedIds instanceof Set ? recordedIds : Array.isArray(recordedIds) ? recordedIds : [])]
    .filter(id => typeof id === 'string' && id.length > 0))
  const pluginConversations = []
  let pluginBytes = 0
  for (const item of Array.isArray(parsed?.conversations) ? parsed.conversations : []) {
    if (!recorded.has(item.id)) continue
    pluginConversations.push(item)
    if (typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes)) pluginBytes += item.sizeBytes
    if (pluginConversations.length >= limit) break
  }
  // Recorded IDs absent from the list are still known to the plugin (for example
  // compacted/orphaned records); count them so the user sees what will be cleaned.
  const listed = new Set(pluginConversations.map(item => item.id))
  const missingRecorded = [...recorded].filter(id => !listed.has(id))
  return {
    pluginConversations,
    pluginBytes,
    recordedCount: recorded.size,
    listedPluginCount: pluginConversations.length,
    missingRecordedCount: missingRecorded.length,
    ...missingRecorded.length === 0 ? {} : { missingRecorded: missingRecorded.slice(0, 20) },
  }
}

/** Only IDs recorded in the plugin state are ever forwarded to the CLI. */
export function selectRecordedConversationIds(recordedIds, requestedIds) {
  const recorded = [...new Set((recordedIds instanceof Set ? recordedIds : Array.isArray(recordedIds) ? recordedIds : []).filter(id => typeof id === 'string' && id.length > 0))]
  if (!Array.isArray(requestedIds) || requestedIds.length === 0) return recorded
  const allowed = new Set(recorded)
  return [...new Set(requestedIds.filter(id => typeof id === 'string' && allowed.has(id)))]
}

/** Build the CLI argv for cleaning/compacting selected saved conversations. */
export function buildConversationCleanupArgv(kind, ids) {
  if (kind !== 'clean' && kind !== 'compact') throw new Error(`unsupported conversation action: ${kind}`)
  const list = (Array.isArray(ids) ? ids : []).filter(id => typeof id === 'string' && id.length > 0)
  return ['conversations', kind, '--yes', ...list]
}
