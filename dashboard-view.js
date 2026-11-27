/*
 * Antigravity planner mode — the dashboard card's view layer.
 *
 * Kept out of `client.js` because that file is one `__ModuleLoader__.load`
 * factory: everything in it is evaluated as a unit, so a component this size
 * would bury the existing settings card. This module exports plain components
 * that `client.js` requires by name.
 *
 * No DSH client package is imported. React arrives as an argument, and every
 * colour is a `--dsw-alias-*` token with a `light-dark(...)` fallback, matching
 * the settings card: the card follows the system colour scheme because that is
 * how the host stylesheet works, not because this code detects a theme.
 *
 * The data is read from this bundle's own Host route
 * (`/api/agy-dashboard/snapshot`). It is not pushed through volatile config,
 * because each of those writes recomposes the whole profile configuration — far
 * too heavy for the polling a live panel needs.
 *
 * @module dsh-agy-mode/dashboard-view
 */

/** Route the Host row registers. */
const ROUTE = '/api/agy-dashboard'

/** Poll cadence while the panel is open and idle, in milliseconds. */
const POLL_IDLE_MS = 4000

/** Poll cadence while a call is running: the console is worth watching. */
const POLL_LIVE_MS = 500

/** Scale a token count for a tile. */
export function scale(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '0'
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value))
}

/** Milliseconds as a short duration. */
export function duration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const total = Math.round(ms / 1000)
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${String(seconds).padStart(2, '0')}s`
}

/**
 * Cache-hit percentage for the input composition bar.
 *
 * Returns undefined when there is nothing to divide, so the view can omit the
 * bar rather than draw 0% over a division by zero.
 */
export function cachePercent(totals) {
  const input = totals?.input
  if (typeof input !== 'number' || input <= 0) return undefined
  const cached = typeof totals.cached === 'number' ? totals.cached : 0
  return Math.max(0, Math.min(100, Math.round((cached / input) * 1000) / 10))
}

/**
 * Which tasks the history picker offers.
 *
 * The running task leads: it is what the user is watching. Everything else keeps
 * the order the Host already decided, so this function never re-sorts.
 */
export function historyChoices(snapshot) {
  const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : []
  return tasks.map(task => ({
    rootId: task.rootId,
    label: task.cwd === undefined ? task.rootId : task.cwd.split('/').filter(Boolean).pop() ?? task.rootId,
    calls: task.calls ?? 0,
    live: Array.isArray(snapshot?.activeCalls)
      ? snapshot.activeCalls.some(call => call.rootId === task.rootId)
      : false,
  }))
}

/**
 * Fetch one snapshot.
 * @param query - `{ rootId, consoleCallId, consoleSince }`.
 */
export async function fetchSnapshot(query = {}) {
  const params = new URLSearchParams()
  if (query.rootId !== undefined) params.set('rootId', query.rootId)
  if (query.consoleCallId !== undefined) params.set('consoleCallId', query.consoleCallId)
  if (query.consoleSince !== undefined) params.set('consoleSince', String(query.consoleSince))
  const suffix = params.toString().length > 0 ? `?${params}` : ''
  const response = await fetch(`${ROUTE}/snapshot${suffix}`, {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

/** Ask the Host to re-read the quota. */
export async function refreshQuota() {
  const response = await fetch(`${ROUTE}/quota/refresh`, { method: 'POST', credentials: 'same-origin' })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

/**
 * Build the dashboard's components.
 *
 * @param React - the React instance the loader handed `client.js`.
 * @param strings - the locale table for this card.
 * @returns `{ DashboardPanel, useDashboard }`.
 */
export function createDashboardView(React, strings) {
  const { createElement: h, useCallback, useEffect, useRef, useState } = React
  const t = key => (strings === undefined ? key : (strings[key] ?? key))

  /**
   * Poll the snapshot for one task.
   *
   * The interval follows what is happening: idle while nothing runs, fast while
   * a call is in flight. Polling stops entirely when the document is hidden,
   * which is the difference between a panel that costs nothing in the background
   * and one that keeps a laptop awake.
   */
  function useDashboard(selectedRootId) {
    const [snapshot, setSnapshot] = useState(undefined)
    const [error, setError] = useState(undefined)
    const [paused, setPaused] = useState(false)
    const sinceRef = useRef(0)
    const consoleCallRef = useRef(undefined)

    const read = useCallback(async (query) => {
      try {
        const next = await fetchSnapshot(query)
        setSnapshot(next)
        setError(undefined)
        return next
      } catch (failure) {
        // Keep the last good snapshot on screen: a flicker to empty on one
        // failed poll reads as "the dashboard broke".
        setError(String(failure?.message ?? failure))
        return undefined
      }
    }, [])

    useEffect(() => {
      let cancelled = false
      let timer
      const tick = async () => {
        if (cancelled) return
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          timer = setTimeout(tick, POLL_IDLE_MS)
          return
        }
        const next = await read({
          rootId: selectedRootId,
          consoleCallId: consoleCallRef.current,
          consoleSince: sinceRef.current,
        })
        if (next !== undefined) {
          const live = Array.isArray(next.activeCalls) && next.activeCalls.length > 0
          // Follow the newest running call's console automatically, so the panel
          // shows something without the user picking a call first.
          if (live && consoleCallRef.current === undefined) consoleCallRef.current = next.activeCalls[0].id
          if (next.console !== undefined) sinceRef.current = next.console.nextSince ?? 0
          timer = setTimeout(tick, live ? POLL_LIVE_MS : POLL_IDLE_MS)
        } else {
          timer = setTimeout(tick, POLL_IDLE_MS)
        }
      }
      timer = setTimeout(tick, 0)
      return () => { cancelled = true; if (timer !== undefined) clearTimeout(timer) }
    }, [read, selectedRootId, paused])

    return { snapshot, error, refresh: () => read({ rootId: selectedRootId }), pause: () => setPaused(value => !value), paused }
  }

  /** One stat tile. */
  function Tile({ label, sub, value }) {
    return h('div', { className: 'agy-dash-tile' },
      h('div', { className: 'agy-dash-tile-label' }, label),
      h('div', { className: 'agy-dash-tile-value' }, value),
      sub === undefined ? null : h('div', { className: 'agy-dash-tile-sub' }, sub),
    )
  }

  /** The quota block: bars show *remaining*, so a fuller bar is better. */
  function QuotaBlock({ quota }) {
    if (quota === undefined) return h('div', { className: 'agy-dash-empty' }, t('quotaUnknown'))
    if (quota.status !== 'ok') {
      return h('div', { className: 'agy-dash-empty' }, `${t('quotaUnavailable')}${quota.error === undefined ? '' : ` · ${quota.error}`}`)
    }
    return h('div', { className: 'agy-dash-quota' },
      ...(quota.groups ?? []).map(group => h('div', { key: group.name, className: 'agy-dash-group' },
        h('div', { className: 'agy-dash-group-name' }, group.name),
        ...(group.buckets ?? []).map(bucket => {
          const percent = typeof bucket.remaining === 'number' ? Math.round(bucket.remaining * 100) : undefined
          const level = percent === undefined ? 'unknown' : (percent <= 20 ? 'low' : (percent <= 50 ? 'mid' : 'ok'))
          return h('div', { key: bucket.id ?? bucket.name, className: 'agy-dash-bucket' },
            h('span', { className: 'agy-dash-bucket-name' }, bucket.window === 'weekly' ? t('quotaWeekly') : t('quotaFiveHour')),
            h('span', { className: 'agy-dash-track' },
              h('span', { className: `agy-dash-fill agy-dash-fill-${level}`, style: { width: `${percent ?? 0}%` } }),
            ),
            h('span', { className: 'agy-dash-bucket-pct' }, percent === undefined ? '—' : `${percent}%`),
            h('span', { className: 'agy-dash-bucket-reset' }, bucket.beijing ?? '—'),
          )
        }),
      )),
    )
  }

  /** Input composition: cached versus new, from the measured totals. */
  function Composition({ totals }) {
    const percent = cachePercent(totals)
    if (percent === undefined) return null
    return h('div', { className: 'agy-dash-composition' },
      h('div', { className: 'agy-dash-track agy-dash-track-wide' },
        h('span', { className: 'agy-dash-fill agy-dash-fill-cached', style: { width: `${percent}%` } }),
      ),
      h('div', { className: 'agy-dash-legend' },
        h('span', {}, `${t('cached')} ${scale(totals.cached)}`),
        h('span', {}, `${t('newInput')} ${scale(Math.max(0, totals.input - (totals.cached ?? 0)))}`),
        h('span', {}, `${t('hitRate')} ${percent}%`),
      ),
    )
  }

  /** The console, as the last visible lines of a running call. */
  function Console({ console: view }) {
    if (view === undefined) return null
    const lines = Array.isArray(view.lines) ? view.lines : []
    return h('div', { className: 'agy-dash-console' },
      h('div', { className: 'agy-dash-console-head' },
        h('span', {}, t('console')),
        h('span', { className: 'agy-dash-dim' }, view.running === true ? t('running') : t('finished')),
      ),
      lines.length === 0
        ? h('div', { className: 'agy-dash-empty' }, t('consoleEmpty'))
        : h('pre', { className: 'agy-dash-console-body' }, lines.join('\n')),
    )
  }

  /** The call table: the most recent calls of the selected task. */
  function CallTable({ calls }) {
    const rows = Array.isArray(calls) ? calls.slice(-8).reverse() : []
    if (rows.length === 0) return h('div', { className: 'agy-dash-empty' }, t('noCalls'))
    return h('div', { className: 'agy-dash-calls' },
      ...rows.map(call => h('div', { key: call.id, className: 'agy-dash-call' },
        h('span', { className: `agy-dash-tier agy-dash-tier-${call.tier ?? 'other'}` }, call.tier ?? '—'),
        h('span', { className: 'agy-dash-call-tool' }, call.tool ?? 'agy'),
        h('span', { className: 'agy-dash-call-model' }, call.model ?? ''),
        h('span', { className: 'agy-dash-call-dur' }, duration(call.durationMs)),
        h('span', { className: 'agy-dash-call-tokens' }, `${scale(call.usage?.input)} in / ${scale(call.usage?.output)} out`),
        h('span', {
          className: `agy-dash-verdict ${call.status === 'error' ? 'agy-dash-bad' : (call.verdict === 'fail' ? 'agy-dash-warn' : 'agy-dash-good')}`,
        }, call.status === 'error' ? '!' : (call.verdict === 'pass' ? '✓' : (call.verdict === 'fail' ? '!' : '·'))),
      )),
    )
  }

  /**
   * The full panel.
   *
   * `variant` selects the two views the user asked for: the running task
   * (`current`) and the stored history (`history`).
   */
  function DashboardPanel({ strings: shared }) {
    void shared
    const [view, setView] = useState('current')
    const [selected, setSelected] = useState(undefined)
    const [quotaBusy, setQuotaBusy] = useState(false)
    const { snapshot, error, refresh } = useDashboard(selected)

    const totals = snapshot?.task?.totals ?? {}
    const choices = historyChoices(snapshot)
    const activeCount = Array.isArray(snapshot?.activeCalls) ? snapshot.activeCalls.length : 0

    const onRefreshQuota = async () => {
      setQuotaBusy(true)
      try {
        await refreshQuota()
        await refresh()
      } catch {
        // The next poll reports the failure; a toast here would duplicate it.
      } finally {
        setQuotaBusy(false)
      }
    }

    return h('div', { className: 'agy-dash' },
      h('div', { className: 'agy-dash-head' },
        h('div', { className: 'agy-dash-title' },
          t('title'),
          h('span', { className: `agy-dash-pill ${activeCount > 0 ? 'agy-dash-pill-live' : ''}` },
            h('span', { className: 'agy-dash-dot' }),
            activeCount > 0 ? `${activeCount} ${t('running')}` : t('idle'),
          ),
        ),
        h('div', { className: 'agy-dash-tabs' },
          h('button', {
            type: 'button',
            className: `agy-dash-tab ${view === 'current' ? 'agy-dash-tab-on' : ''}`,
            onClick: () => { setSelected(undefined); setView('current') },
          }, t('tabCurrent')),
          h('button', {
            type: 'button',
            className: `agy-dash-tab ${view === 'history' ? 'agy-dash-tab-on' : ''}`,
            onClick: () => setView('history'),
          }, t('tabHistory')),
        ),
      ),

      error === undefined ? null : h('div', { className: 'agy-dash-error' }, `${t('loadFailed')} ${error}`),

      h('div', { className: 'agy-dash-tiles' },
        h(Tile, { label: t('calls'), sub: t('thisTask'), value: String(totals.calls ?? 0) }),
        h(Tile, { label: t('input'), sub: `${t('hitRate')} ${cachePercent(totals) ?? 0}%`, value: scale(totals.input) }),
        h(Tile, { label: t('output'), sub: `${t('thinking')} ${scale(totals.thinking)}`, value: scale(totals.output) }),
        h(Tile, {
          label: t('latency'),
          sub: activeCount > 0 ? `${activeCount} ${t('running')}` : t('finished'),
          value: duration(totals.durationMs),
        }),
      ),

      view === 'history'
        ? h('div', { className: 'agy-dash-history' },
          choices.length === 0
            ? h('div', { className: 'agy-dash-empty' }, t('noHistory'))
            : h('div', { className: 'agy-dash-choices' },
              ...choices.map(choice => h('button', {
                key: choice.rootId,
                type: 'button',
                className: `agy-dash-choice ${selected === choice.rootId ? 'agy-dash-choice-on' : ''}`,
                onClick: () => setSelected(choice.rootId),
              }, `${choice.label} · ${choice.calls} ${t('calls')}${choice.live ? ` · ${t('running')}` : ''}`)),
            ),
        )
        : null,

      h(QuotaBlock, { quota: snapshot?.quota }),
      h('button', {
        type: 'button',
        className: 'agy-dash-btn',
        disabled: quotaBusy,
        onClick: onRefreshQuota,
      }, quotaBusy ? t('refreshing') : t('refreshQuota')),

      h(Composition, { totals }),
      h(CallTable, { calls: snapshot?.task?.calls ?? [] }),
      h(Console, { console: snapshot?.console }),
      h('div', { className: 'agy-dash-foot' }, t('footnote')),
    )
  }

  return { DashboardPanel, useDashboard }
}

/**
 * The card's stylesheet.
 *
 * Every colour is a token with a `light-dark()` fallback, so the card follows the
 * system scheme the same way the host does. Scoped under `agy-dash-` so it cannot
 * collide with another plugin's card.
 */
export const DASHBOARD_STYLE = `
.agy-dash{display:flex;flex-direction:column;gap:12px;font-size:13px;line-height:19px;color:var(--dsw-alias-label-primary,light-dark(#0f1115,#f9fafb))}
.agy-dash-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.agy-dash-title{display:flex;align-items:center;gap:8px;font-weight:600}
.agy-dash-pill{display:inline-flex;align-items:center;gap:6px;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:400;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc));background:var(--dsw-alias-bg-layer-2,light-dark(#f2f4f7,#1a1e26))}
.agy-dash-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,light-dark(#9aa2b1,#767e8d))}
.agy-dash-pill-live{color:var(--dsw-alias-state-success-primary,light-dark(#1a7f4b,#5ac489));background:var(--dsw-alias-state-success-surface,light-dark(#e8f6ee,#12281d))}
.agy-dash-pill-live .agy-dash-dot{background:currentColor}
.agy-dash-tabs{display:flex;gap:4px}
.agy-dash-tab{height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48));border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer}
.agy-dash-tab-on{background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));font-weight:600}
.agy-dash-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}
.agy-dash-tile{padding:10px 12px;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:10px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26))}
.agy-dash-tile-label{font-size:11px;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-dash-tile-value{font-size:22px;font-weight:600;line-height:30px}
.agy-dash-tile-sub{font-size:11px;color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
.agy-dash-group{margin-bottom:8px}
.agy-dash-group-name{font-size:11px;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc));margin-bottom:4px}
.agy-dash-bucket{display:flex;align-items:center;gap:8px;font-size:11px}
.agy-dash-bucket-name{min-width:44px;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-dash-track{position:relative;flex:1 1 auto;min-width:60px;height:8px;border-radius:4px;background:var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));overflow:hidden}
.agy-dash-track-wide{height:12px;border-radius:5px;margin-top:4px}
.agy-dash-fill{position:absolute;inset-inline-start:0;top:0;bottom:0;border-radius:inherit;background:var(--dsw-alias-state-success-primary,light-dark(#1a7f4b,#5ac489))}
.agy-dash-fill-ok{background:var(--dsw-alias-state-success-primary,light-dark(#1a7f4b,#5ac489))}
.agy-dash-fill-mid{background:var(--dsw-alias-state-warning-primary,light-dark(#b45309,#d9a441))}
.agy-dash-fill-low{background:var(--dsw-alias-state-danger-primary,light-dark(#b3261e,#e0736b))}
.agy-dash-fill-cached{background:var(--dsw-alias-state-success-primary,light-dark(#1a7f4b,#5ac489))}
.agy-dash-bucket-pct{min-width:34px;text-align:right;font-variant-numeric:tabular-nums}
.agy-dash-bucket-reset{min-width:118px;color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
.agy-dash-legend{display:flex;gap:12px;margin-top:4px;font-size:11px;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-dash-calls{display:flex;flex-direction:column;gap:4px}
.agy-dash-call{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26));font-size:11px}
.agy-dash-tier{min-width:44px;padding:0 6px;border-radius:4px;text-align:center;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c))}
.agy-dash-call-tool{min-width:74px;font-family:var(--dsw-alias-font-family-mono,ui-monospace,monospace)}
.agy-dash-call-model{flex:1 1 auto;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.agy-dash-call-dur{min-width:38px;text-align:right;color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
.agy-dash-call-tokens{min-width:104px;text-align:right;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-dash-good{color:var(--dsw-alias-state-success-primary,light-dark(#1a7f4b,#5ac489))}
.agy-dash-warn{color:var(--dsw-alias-state-warning-primary,light-dark(#b45309,#d9a441))}
.agy-dash-bad{color:var(--dsw-alias-state-danger-primary,light-dark(#b3261e,#e0736b))}
.agy-dash-console{border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:8px;overflow:hidden}
.agy-dash-console-head{display:flex;justify-content:space-between;padding:5px 8px;font-size:11px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26));color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-dash-console-body{margin:0;padding:8px;max-height:180px;overflow:auto;font-family:var(--dsw-alias-font-family-mono,ui-monospace,monospace);font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-secondary,light-dark(#4a5160,#c3c9d4))}
.agy-dash-history{display:flex;flex-direction:column;gap:6px}
.agy-dash-choices{display:flex;flex-wrap:wrap;gap:6px}
.agy-dash-choice{height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48));border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:11px;cursor:pointer}
.agy-dash-choice-on{background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));font-weight:600}
.agy-dash-btn{align-self:flex-start;height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48));border-radius:6px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));color:inherit;font:inherit;font-size:11px;cursor:pointer}
.agy-dash-btn:disabled{opacity:.55;cursor:default}
.agy-dash-empty{padding:8px 0;font-size:11px;color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
.agy-dash-error{font-size:11px;color:var(--dsw-alias-state-danger-primary,light-dark(#b3261e,#e0736b))}
.agy-dash-dim{color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
.agy-dash-foot{font-size:10px;line-height:15px;color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
`
