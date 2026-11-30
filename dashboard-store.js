/*
 * Antigravity planner mode — the dashboard's telemetry store.
 *
 * Two kinds of data live here, deliberately separated:
 *
 *   live    calls in flight: tier, model, elapsed time, and a bounded ring of
 *           console lines. In memory only — a console stream is worth watching,
 *           not worth keeping, and it can contain repository content.
 *   ledger  one record per finished call: tool, tier, model, duration, tokens,
 *           verdict. Appended as JSONL under `$DSH_HOME/agy-mode/`.
 *
 * Prompt text, diffs and model replies are never stored. That keeps the ledger
 * small enough to load at startup, keeps repository content out of `~/.dsh`, and
 * means a dashboard can be opened without waiting on anything.
 *
 * Node builtins only (`fs`, `os`, `path`), like `config-model.js` and
 * `stream-parser.js`, so `node --test` exercises all of it — including the
 * corruption and compaction paths, which are the ones that only fail in
 * production.
 *
 * @module dsh-agy-mode/dashboard-store
 */

import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Records kept in the ledger before it is compacted. */
const MAX_RECORDS = 2000

/** Records retained after compaction, newest first. */
const KEEP_RECORDS = 1500

/** Distinct task roots retained after compaction, matching the plugin's own cap. */
const MAX_ROOTS = 200

/** Console lines kept per live call. */
const CONSOLE_LIMIT = 200

/** Finished calls whose console is kept in this process for the detail view. */
const RETAINED_CONSOLES = 10

/** Directory mode: the ledger names repositories and models, not for everyone. */
const DIR_MODE = 0o700

/** File mode, matching the directory. */
const FILE_MODE = 0o600

/**
 * Where the ledger lives.
 *
 * `DSH_HOME` is honoured because that is what a relocated DSH uses; otherwise
 * `~/.dsh`, which is where every other plugin on this machine keeps its state.
 * @param override - a directory to use instead, for tests.
 */
export function defaultStorageDir(override) {
  if (typeof override === 'string' && override.length > 0) return override
  const home = process.env.DSH_HOME
  const base = typeof home === 'string' && home.trim().length > 0 ? home.trim() : join(homedir(), '.dsh')
  return join(base, 'agy-mode')
}

/** A short, collision-resistant id for one call. */
function callIdFactory() {
  const seen = new Map()
  return (prefix = 'call') => {
    const ms = Date.now()
    const count = (seen.get(ms) ?? 0) + 1
    seen.set(ms, count)
    if (seen.size > 64) seen.delete(seen.keys().next().value)
    return `${prefix}-${ms.toString(36)}-${count}`
  }
}

/** Clamp a token count to something a human can trust. */
const tokens = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0)

/**
 * Create the store.
 *
 * @param options - `{ storageDir, now, idFactory }` are injectable so tests do
 *   not depend on the clock, the home directory, or wall-clock ordering.
 */
export function createDashboardStore(options = {}) {
  const dir = defaultStorageDir(options.storageDir)
  const ledgerPath = join(dir, 'history.jsonl')
  const now = options.now ?? (() => Date.now())
  const nextId = options.idFactory ?? callIdFactory()

  /** Live calls by id. */
  const active = new Map()
  /** Finished calls in this process, newest last; console kept for a few. */
  const recent = []
  /** Persisted records, newest last once loaded. */
  const records = []
  /** `sessionId -> rootId`, so a subagent session resolves to its task. */
  const sessionToRoot = new Map()
  /** Bumped on every observable change; cheap change-detection for the client. */
  let version = 0
  /** Set once hydration has finished, so a snapshot can be taken as complete. */
  let loaded = false
  /** Serialises appends so two calls finishing together cannot interleave. */
  let writeChain = Promise.resolve()

  const bump = () => { version += 1 }

  /**
   * Read the ledger, skipping lines that do not parse.
   *
   * A crash mid-append leaves a partial final line; refusing to start because of
   * it would be the worst possible response, so a bad line is dropped and the
   * rest of the history survives.
   */
  async function load() {
    let text
    try {
      text = await readFile(ledgerPath, 'utf8')
    } catch (error) {
      // A missing ledger is the normal first run, not a failure.
      if (error?.code !== 'ENOENT') throw error
      loaded = true
      bump()
      return { records: 0, skipped: 0 }
    }
    let skipped = 0
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (trimmed.length === 0) continue
      let record
      try {
        record = JSON.parse(trimmed)
      } catch {
        skipped += 1
        continue
      }
      if (record === null || typeof record !== 'object' || typeof record.id !== 'string') {
        skipped += 1
        continue
      }
      // A patch names a record that was written earlier; it is not itself a call.
      if (record.patch === true) {
        const target = records.find(existing => existing.id === record.id)
        if (target !== undefined && typeof record.verdict === 'string') target.verdict = record.verdict
        continue
      }
      records.push(record)
      if (typeof record.sessionId === 'string' && typeof record.rootId === 'string') {
        sessionToRoot.set(record.sessionId, record.rootId)
      }
    }
    loaded = true
    bump()
    return { records: records.length, skipped }
  }

  /** Queue one ledger write; the returned promise settles when it lands. */
  function append(record) {
    writeChain = writeChain.then(async () => {
      await mkdir(dir, { recursive: true, mode: DIR_MODE })
      await appendFile(ledgerPath, `${JSON.stringify(record)}\n`, { mode: FILE_MODE })
    }).catch(error => {
      // A failed write must not wedge the queue for every later call.
      void error
    })
    return writeChain
  }

  /**
   * Trim the ledger when it grows past the cap.
   *
   * Writes a temporary file and renames it over the original, so a crash during
   * compaction cannot leave a half-written history — the failure mode would be
   * losing everything rather than a few old records.
   */
  async function compact() {
    if (records.length <= MAX_RECORDS) return false
    const kept = records.slice(-KEEP_RECORDS)
    // Bound distinct roots as well: a long-lived install accumulates task ids.
    const roots = []
    for (let i = kept.length - 1; i >= 0 && roots.length < MAX_ROOTS; i -= 1) {
      const rootId = kept[i].rootId
      if (typeof rootId === 'string' && !roots.includes(rootId)) roots.push(rootId)
    }
    const trimmed = kept.filter(record => typeof record.rootId !== 'string' || roots.includes(record.rootId))
    const temp = `${ledgerPath}.tmp`
    const body = trimmed.map(record => JSON.stringify(record)).join('\n')
    await mkdir(dir, { recursive: true, mode: DIR_MODE })
    await writeFile(temp, body.length > 0 ? `${body}\n` : '', { mode: FILE_MODE })
    await rename(temp, ledgerPath)
    records.length = 0
    records.push(...trimmed)
    bump()
    return true
  }

  /**
   * Register a call that is starting.
   *
   * @param info - `{ rootId, sessionId, cwd, tool, tier, model, effort }`.
   * @returns the call id the rest of the plugin uses to update it.
   */
  function startCall(info = {}) {
    const id = nextId('call')
    const rootId = typeof info.rootId === 'string' ? info.rootId : undefined
    const sessionId = typeof info.sessionId === 'string' ? info.sessionId : undefined
    if (rootId !== undefined && sessionId !== undefined) sessionToRoot.set(sessionId, rootId)
    const call = {
      id,
      rootId,
      sessionId,
      cwd: typeof info.cwd === 'string' ? info.cwd : undefined,
      tool: typeof info.tool === 'string' ? info.tool : 'agy',
      tier: typeof info.tier === 'string' ? info.tier : undefined,
      model: typeof info.model === 'string' ? info.model : undefined,
      effort: typeof info.effort === 'string' ? info.effort : undefined,
      startedAt: new Date(now()).toISOString(),
      startedMs: now(),
      attempts: 1,
      console: [],
      consoleBase: 0,
      consoleTotal: 0,
      // Live token view from step_update events; the authoritative total arrives
      // with the result event, so this is only ever a preview.
      liveUsage: undefined,
    }
    active.set(id, call)
    bump()
    return id
  }

  /**
   * Append one console line to a live call.
   *
   * The ring is capped here as well as in the parser: two independent caps is
   * redundant but cheap, and this one protects the store whatever calls it.
   */
  function pushConsole(callId, line) {
    const call = active.get(callId)
    if (call === undefined || typeof line !== 'string' || line.length === 0) return
    call.console.push(line)
    // `consoleTotal` never decreases, `consoleBase` is the index of the oldest
    // retained line. Without the pair, a client cursor would eventually point past
    // a ring that had evicted from the front and the live console would freeze.
    call.consoleTotal = (call.consoleTotal ?? 0) + 1
    if (call.console.length > CONSOLE_LIMIT) {
      const drop = call.console.length - CONSOLE_LIMIT
      call.console.splice(0, drop)
      call.consoleBase = (call.consoleBase ?? 0) + drop
    }
    bump()
  }

  /** Note that another attempt is starting (stale conversation, transient error). */
  function markAttempt(callId, reason) {
    const call = active.get(callId)
    if (call === undefined) return
    call.attempts += 1
    if (typeof reason === 'string') pushConsole(callId, `[retry] ${reason}`)
    else bump()
  }

  /** Record a live token preview while the call is still running. */
  function previewUsage(callId, usage) {
    const call = active.get(callId)
    if (call === undefined || usage === undefined || usage === null) return
    call.liveUsage = {
      input: tokens(usage.input_tokens),
      output: tokens(usage.output_tokens),
      cached: tokens(usage.cache_read_tokens),
      thinking: tokens(usage.thinking_tokens),
    }
    bump()
  }

  /**
   * Close a call and append its ledger record.
   *
   * @param callId - from `startCall`.
   * @param outcome - `{ status, usage, verdict, durationMs, error }`.
   * @returns the stored record, or undefined when the call was unknown.
   */
  function finishCall(callId, outcome = {}) {
    const call = active.get(callId)
    if (call === undefined) return undefined
    active.delete(callId)
    const finishedMs = now()
    const record = {
      v: 1,
      id: call.id,
      rootId: call.rootId,
      sessionId: call.sessionId,
      cwd: call.cwd,
      tool: call.tool,
      tier: call.tier,
      model: call.model,
      effort: call.effort,
      startedAt: call.startedAt,
      finishedAt: new Date(finishedMs).toISOString(),
      durationMs: typeof outcome.durationMs === 'number'
        ? Math.max(0, Math.round(outcome.durationMs))
        : Math.max(0, finishedMs - call.startedMs),
      status: typeof outcome.status === 'string' ? outcome.status : 'ok',
      verdict: typeof outcome.verdict === 'string' ? outcome.verdict : undefined,
      attempts: call.attempts,
      usage: outcome.usage === undefined || outcome.usage === null ? undefined : {
        input: tokens(outcome.usage.input_tokens),
        output: tokens(outcome.usage.output_tokens),
        cached: tokens(outcome.usage.cache_read_tokens),
        thinking: tokens(outcome.usage.thinking_tokens),
      },
      error: typeof outcome.error === 'string' ? outcome.error.slice(0, 500) : undefined,
    }
    records.push(record)
    // Keep the console for the last few finished calls so the detail view still
    // has something to show right after a call ends.
    // Keep the ring's base and total with the retained console: without them the
    // last poll after a >200-line call would translate its cursor from 0 and miss
    // the lines emitted just before exit.
    recent.push({
      ...record,
      console: call.console,
      consoleBase: call.consoleBase ?? 0,
      consoleTotal: call.consoleTotal ?? 0,
    })
    if (recent.length > RETAINED_CONSOLES) recent.splice(0, recent.length - RETAINED_CONSOLES)
    // Append first, compact after, both on the same chain: a rename racing an
    // append would drop the record that append was writing.
    void append(record).then(() => { writeChain = writeChain.then(() => compact()).catch(() => {}) })
    bump()
    return record
  }

  /**
   * Attach a verdict to an already-finished call (agy_review resolves it late).
   *
   * The verdict is appended as a patch record rather than by rewriting the whole
   * ledger: a rewrite would have to re-serialise every line, and a crash in the
   * middle of it would lose the history. `load()` replays patches onto the record
   * they name.
   */
  function annotateCall(callId, patch = {}) {
    if (typeof patch.verdict !== 'string') return false
    const target = records.find(record => record.id === callId)
    if (target === undefined) {
      const live = active.get(callId)
      if (live !== undefined) live.verdict = patch.verdict
      return false
    }
    target.verdict = patch.verdict
    void append({ v: 1, patch: true, id: callId, verdict: patch.verdict, at: new Date(now()).toISOString() })
    bump()
    return true
  }

  /** Resolve any session id to the task root it belongs to. */
  function rootOf(sessionId) {
    if (typeof sessionId !== 'string') return undefined
    return sessionToRoot.get(sessionId) ?? sessionId
  }

  /** Every record belonging to one task root, oldest first. */
  function historyOf(rootId) {
    const root = rootOf(rootId)
    return records.filter(record => record.rootId === root)
  }

  /** One line per task, newest activity first, for the history picker. */
  function tasks() {
    const byRoot = new Map()
    // A task whose first call is still running has no ledger record yet, but it
    // is exactly the task the user is watching, so it must appear. Starting from
    // the live set rather than from the ledger is what makes that true.
    for (const call of active.values()) {
      if (typeof call.rootId !== 'string') continue
      byRoot.set(call.rootId, {
        rootId: call.rootId, calls: 0, input: 0, output: 0, cwd: call.cwd,
        lastAt: call.startedAt, verdicts: {},
      })
    }
    for (const record of records) {
      const key = typeof record.rootId === 'string' ? record.rootId : '(unknown)'
      const entry = byRoot.get(key) ?? { rootId: key, calls: 0, input: 0, output: 0, cwd: undefined, lastAt: undefined, verdicts: {} }
      entry.calls += 1
      entry.input += record.usage?.input ?? 0
      entry.output += record.usage?.output ?? 0
      entry.cwd ??= record.cwd
      entry.lastAt = record.finishedAt ?? entry.lastAt
      if (typeof record.verdict === 'string') entry.verdicts[record.verdict] = (entry.verdicts[record.verdict] ?? 0) + 1
      byRoot.set(key, entry)
    }
    // A task with a call in flight sorts first: that is what the user is watching.
    // Ties are broken by root id rather than left to insertion order, because two
    // calls finishing inside the same millisecond would otherwise make the list
    // order depend on which promise settled first.
    const liveRoots = new Set([...active.values()].map(call => call.rootId))
    return [...byRoot.values()].sort((a, b) => {
      const liveA = liveRoots.has(a.rootId) ? 1 : 0
      const liveB = liveRoots.has(b.rootId) ? 1 : 0
      if (liveA !== liveB) return liveB - liveA
      const byTime = String(b.lastAt ?? '').localeCompare(String(a.lastAt ?? ''))
      if (byTime !== 0) return byTime
      return String(a.rootId).localeCompare(String(b.rootId))
    })
  }

  /**
   * The whole panel state in one object, so one request fills the view.
   * @param options - `{ rootId, consoleCallId, quota }`.
   */
  function snapshot(options = {}) {
    // Omitted rootId means "the task the user is looking at": the running one if
    // any, else the most recent. A footer-mounted card has no session id to pass,
    // so this fallback is what makes its default view show something.
    const rootId = options.rootId === undefined
      ? (active.size > 0
        ? [...active.values()][0].rootId
        : (records.at(-1)?.rootId))
      : rootOf(options.rootId)
    const liveCalls = [...active.values()].map(call => ({
      id: call.id,
      rootId: call.rootId,
      tool: call.tool,
      tier: call.tier,
      model: call.model,
      effort: call.effort,
      startedAt: call.startedAt,
      elapsedMs: Math.max(0, now() - call.startedMs),
      attempts: call.attempts,
      liveUsage: call.liveUsage,
      consoleLines: call.console.length,
    }))
    const wanted = options.consoleCallId
    const consoleCall = wanted === undefined
      ? undefined
      : (active.get(wanted) ?? recent.find(record => record.id === wanted))
    return {
      version,
      loaded,
      rootId,
      activeCalls: liveCalls,
      tasks: tasks(),
      task: rootId === undefined ? undefined : summarise(historyOf(rootId)),
      console: consoleCall === undefined ? undefined : {
        callId: consoleCall.id,
        lines: Array.isArray(consoleCall.console) ? [...consoleCall.console] : [],
        // A cursor below `base` would ask for lines that have been evicted.
        base: consoleCall.consoleBase ?? 0,
        total: consoleCall.consoleTotal ?? 0,
        running: active.has(consoleCall.id),
      },
      quota: options.quota,
    }
  }

  /** Aggregate one task's records into the figures the tiles show. */
  function summarise(list) {
    const total = { calls: 0, input: 0, output: 0, cached: 0, thinking: 0, durationMs: 0 }
    for (const record of list) {
      total.calls += 1
      total.input += record.usage?.input ?? 0
      total.output += record.usage?.output ?? 0
      total.cached += record.usage?.cached ?? 0
      total.thinking += record.usage?.thinking ?? 0
      total.durationMs += record.durationMs ?? 0
    }
    return { totals: total, calls: list.slice(-50).map(record => ({ ...record })) }
  }

  return {
    dir,
    ledgerPath,
    load,
    startCall,
    pushConsole,
    markAttempt,
    previewUsage,
    finishCall,
    annotateCall,
    rootOf,
    historyOf,
    tasks,
    snapshot,
    /** Flush pending writes; used on unload and in tests. */
    flush: () => writeChain,
    /** Current version, for change detection in tests. */
    get version() { return version },
    /** Records held in memory, for tests. */
    get recordCount() { return records.length },
  }
}
