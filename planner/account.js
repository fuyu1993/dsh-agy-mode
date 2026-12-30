/*
 * Antigravity planner — account quota and conversation hygiene helpers.
 *
 * The CLI is always invoked read-only by the Host through the official
 * `agy usage --json` / `agy conversations list` subcommands. These helpers are
 * pure so both the Host route and the tests can exercise every shape without
 * spawning agy.
 *
 * @module dsh-agy-mode/planner/account
 */

/** Remove links and consumer purchase wording from human-facing quota text. */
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

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const numberIn = (value, min = 0, max = 100) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.max(min, Math.min(max, Math.trunc(value)))
}

/** Parse the CLI envelope and return its command payload. */
function usagePayloadOf(envelope) {
  if (!isRecord(envelope)) return undefined
  const command = isRecord(envelope.command) ? envelope.command : undefined
  if (command?.name === 'usage' || command?.data !== undefined) {
    if (isRecord(command.data)) return command.data
    if (typeof command.data === 'string') {
      try { const parsed = JSON.parse(command.data); if (isRecord(parsed)) return parsed } catch {}
    }
  }
  if (isRecord(envelope.data)) return envelope.data
  return envelope
}

/** Normalize one quota bucket. */
function normalizeBucket(raw, fallbackName = 'Quota') {
  if (!isRecord(raw)) return undefined
  const remainingFraction = typeof raw.remaining_fraction === 'number' && Number.isFinite(raw.remaining_fraction)
    ? Math.max(0, Math.min(1, raw.remaining_fraction))
    : (typeof raw.remainingFraction === 'number' && Number.isFinite(raw.remainingFraction)
        ? Math.max(0, Math.min(1, raw.remainingFraction)) : undefined)
  let remainingPercent
  if (remainingFraction !== undefined) remainingPercent = Math.round(remainingFraction * 100)
  else if (typeof raw.remaining_percent === 'number') remainingPercent = numberIn(raw.remaining_percent)
  else if (typeof raw.remainingPercent === 'number') remainingPercent = numberIn(raw.remainingPercent)
  else if (typeof raw.used_percent === 'number') remainingPercent = numberIn(100 - raw.used_percent)
  else if (typeof raw.usedPercent === 'number') remainingPercent = numberIn(100 - raw.usedPercent)
  else if (typeof raw.used === 'number' && typeof raw.limit === 'number' && raw.limit > 0) {
    remainingPercent = numberIn(((raw.limit - raw.used) / raw.limit) * 100)
  }
  const resetAtRaw = raw.reset_time ?? raw.resetTime ?? raw.resets_at ?? raw.reset_at ?? raw.resetAt
  const resetAt = typeof resetAtRaw === 'string' && resetAtRaw.trim().length > 0 ? resetAtRaw.trim() : undefined
  return {
    ...typeof raw.id === 'string' && raw.id.length > 0 ? { id: raw.id } : {},
    name: sanitizeAccountText(raw.name, 120) ?? sanitizeAccountText(fallbackName, 120) ?? 'Quota',
    ...typeof raw.window === 'string' && raw.window.length > 0 ? { window: raw.window } : {},
    ...sanitizeAccountText(raw.description) ? { description: sanitizeAccountText(raw.description) } : {},
    ...remainingFraction === undefined ? {} : { remainingFraction },
    ...remainingPercent === undefined ? {} : { remainingPercent, usedPercent: 100 - remainingPercent },
    ...resetAt === undefined ? {} : { resetAt },
    ...raw.disabled === true ? { disabled: true } : {},
  }
}

/** Normalize a group of buckets. */
function normalizeGroup(raw, index = 0) {
  if (!isRecord(raw)) return undefined
  const buckets = (Array.isArray(raw.buckets) ? raw.buckets : [])
    .map((bucket, bucketIndex) => normalizeBucket(bucket, `${raw.name ?? `Group ${index + 1}`} ${bucketIndex + 1}`))
    .filter(Boolean)
  const name = sanitizeAccountText(raw.name, 120) ?? `Group ${index + 1}`
  return {
    name,
    ...sanitizeAccountText(raw.description) ? { description: sanitizeAccountText(raw.description) } : {},
    buckets,
  }
}

function looksWorkspace(data) {
  const account = [data.accountType, data.account_type, data.planType, data.plan_type, data.plan, data.tier, data.type, data.subscription]
    .filter(value => typeof value === 'string')
    .join(' ')
  if (/workspace|team|enterprise|business|payg|pay-as-you-go|organization|org\b/i.test(account)) return true
  if (data.workspace !== undefined || data.workspaceName !== undefined || data.workspace_name !== undefined) return true
  for (const key of ['teamQuota', 'team_quota', 'team', 'aiCredits', 'ai_credits', 'workspaceCredits', 'workspace_credits']) {
    if (data[key] !== undefined) return true
  }
  return false
}

function pickWorkspaceText(data) {
  for (const key of ['plan', 'planName', 'plan_name', 'tier', 'accountType', 'account_type', 'type']) {
    if (typeof data[key] === 'string' && data[key].trim().length > 0) return data[key].trim()
  }
  return undefined
}

function normalizeWorkspaceSection(raw) {
  if (Array.isArray(raw)) {
    return raw.map((item, index) => normalizeBucket(item, `Quota ${index + 1}`)).filter(Boolean)
  }
  if (isRecord(raw)) {
    if (Array.isArray(raw.buckets)) return raw.buckets.map((item, index) => normalizeBucket(item, `Quota ${index + 1}`)).filter(Boolean)
    if (Array.isArray(raw.items)) return raw.items.map((item, index) => normalizeBucket(item, `Quota ${index + 1}`)).filter(Boolean)
    const bucket = normalizeBucket(raw)
    return bucket === undefined ? [] : [bucket]
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return [{ name: sanitizeAccountText(raw, 120) ?? 'Workspace quota' }]
  }
  return []
}

/**
 * Parse `agy usage --json`.
 *
 * Personal accounts expose the CLI's groups/buckets (5-hour + weekly windows).
 * Workspace / Team / PAYG accounts are normalized into an informational
 * `workspace` summary without consumer countdown or purchase wording.
 */
export function parseUsageReport(envelope, { checkedAt } = {}) {
  const base = { checkedAt, accountType: 'unknown' }
  if (!isRecord(envelope)) return { ...base, ok: false, error: 'usage returned a non-object response' }
  if (typeof envelope.status === 'string' && envelope.status !== 'SUCCESS' && envelope.status !== 'OK') {
    const message = sanitizeAccountText(envelope.error ?? envelope.message ?? envelope.response, 400)
    return { ...base, ok: false, error: message ?? `usage returned status ${envelope.status}` }
  }
  let data = usagePayloadOf(envelope)
  if (!isRecord(data)) {
    const response = sanitizeAccountText(envelope.response, 2000)
    return { ...base, ok: response !== undefined, ...response === undefined ? { error: 'usage returned no data' } : { message: response } }
  }
  if (looksWorkspace(data)) {
    const workspace = {}
    const plan = sanitizeAccountText(pickWorkspaceText(data), 120)
    if (plan !== undefined) workspace.plan = plan
    const nameRaw = data.workspaceName ?? data.workspace_name ?? (isRecord(data.workspace) ? data.workspace.name : undefined)
    const name = sanitizeAccountText(nameRaw, 120)
    if (name !== undefined) workspace.name = name
    const summary = sanitizeAccountText(data.summary ?? data.message ?? data.description ?? envelope.response, 800)
    if (summary !== undefined) workspace.summary = summary
    for (const [key, label] of [
      ['teamQuota', 'Team quota'], ['team_quota', 'Team quota'], ['team', 'Team quota'],
      ['aiCredits', 'Workspace AI Credits'], ['ai_credits', 'Workspace AI Credits'],
      ['workspaceCredits', 'Workspace AI Credits'], ['workspace_credits', 'Workspace AI Credits'],
      ['credits', 'Workspace AI Credits'], ['quota', 'Workspace quota'], ['limits', 'Workspace limits'],
    ]) {
      if (data[key] === undefined) continue
      const items = normalizeWorkspaceSection(data[key]).map(item => {
        const baseName = item.name === 'Quota' || item.name.startsWith('Quota ') ? label : item.name
        const name = baseName.toLowerCase().includes(label.toLowerCase()) ? baseName : `${label} — ${baseName}`
        return { ...item, group: label, name }
      })
      if (items.length > 0) {
        workspace.items = [...(workspace.items ?? []), ...items].slice(0, 24)
      }
    }
    if (Array.isArray(data.groups)) {
      const groups = data.groups.map((group, index) => normalizeGroup(group, index)).filter(Boolean)
      const items = []
      for (const group of groups) {
        for (const bucket of group.buckets) {
          // Workspace summaries are informational; never mirror the consumer
          // 5-hour reset countdown into a Workspace account view.
          if (bucket.window === '5h' || /five.?hour|5.?hour/i.test(bucket.name)) continue
          items.push({ ...bucket, name: `${group.name} — ${bucket.name}`, group: group.name, ...group.description === undefined ? {} : { description: bucket.description ?? group.description } })
        }
      }
      if (items.length > 0) workspace.items = [...(workspace.items ?? []), ...items].slice(0, 24)
    }
    if (Array.isArray(workspace.items)) {
      workspace.items = workspace.items.filter(item => item.window !== '5h' && !/five.?hour|5.?hour/i.test(item.name ?? ''))
      if (workspace.items.length === 0) delete workspace.items
    }
    return { ...base, ok: true, supported: true, accountType: 'workspace', workspace }
  }
  // Personal / consumer account: groups -> buckets, or a flat windows list.
  let groups = []
  if (Array.isArray(data.groups)) {
    groups = data.groups.map((group, index) => normalizeGroup(group, index)).filter(Boolean)
  } else if (Array.isArray(data.windows)) {
    groups = [{ name: 'Usage', buckets: data.windows.map((bucket, index) => normalizeBucket(bucket, `Window ${index + 1}`)).filter(Boolean) }]
  } else if (Array.isArray(data.buckets)) {
    groups = [{ name: sanitizeAccountText(data.name, 120) ?? 'Usage', buckets: data.buckets.map((bucket, index) => normalizeBucket(bucket, `Window ${index + 1}`)).filter(Boolean) }]
  } else {
    const buckets = []
    for (const key of ['fiveHour', 'five_hour', 'fiveHourWindow', 'weekly', 'week', 'weeklyWindow', 'session', 'daily']) {
      if (data[key] === undefined) continue
      const value = isRecord(data[key]) ? data[key] : { remaining_percent: typeof data[key] === 'number' ? data[key] : undefined }
      const bucket = normalizeBucket({ ...value, name: value.name ?? key }, key)
      if (bucket !== undefined) buckets.push(bucket)
    }
    if (buckets.length > 0) groups = [{ name: 'Usage', buckets }]
  }
  const windows = []
  for (const group of groups) {
    for (const bucket of group.buckets) {
      windows.push({ ...bucket, group: group.name, ...group.description === undefined ? {} : { groupDescription: group.description } })
    }
  }
  if (groups.length === 0 && windows.length === 0) {
    const message = sanitizeAccountText(data.message ?? data.description ?? envelope.response, 800)
    return { ...base, ok: message !== undefined, ...message === undefined ? { error: 'usage contained no quota data' } : { accountType: 'personal', message } }
  }
  return { ...base, ok: true, supported: true, accountType: 'personal', groups, windows }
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
