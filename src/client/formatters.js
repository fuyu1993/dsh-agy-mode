    import { TIERS } from './constants.js'

    /**
     * The tier payload one scene applies: `model` and `effort` only
     * (V1.1.1-FIX-09).
     *
     * A scene chooses routes; it must never re-enable a tier the user switched
     * off. The config route merges a tier object field by field, so an omitted
     * `enabled` keeps whatever the user chose. All three scene entry points
     * (plugin page, quick dialog, `/agy`) build their write from this helper so
     * the promise cannot drift between them.
     */
    function sceneTierPayload(preset) {
      const tiers = {}
      if (preset === null || typeof preset !== 'object') return tiers
      for (const tier of TIERS) {
        const route = preset.tiers?.[tier.id]
        if (route === null || route === undefined || typeof route !== 'object') continue
        const entry = {}
        if (typeof route.model === 'string') entry.model = route.model
        if (typeof route.effort === 'string') entry.effort = route.effort
        if (Object.keys(entry).length > 0) tiers[tier.id] = entry
      }
      return tiers
    }

    /** Milliseconds as a short duration. */
    function duration(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—'
      if (ms < 1000) return `${Math.round(ms)}ms`
      const total = Math.round(ms / 1000)
      if (total < 60) return `${total}s`
      const minutes = Math.floor(total / 60)
      const seconds = total % 60
      return seconds === 0 ? `${minutes}m` : `${minutes}m ${String(seconds).padStart(2, '0')}s`
    }


    /** Localized scene-preset label. */
    function presetLabel(id, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      if (id === 'frugal') return lookup('presetFrugal')
      if (id === 'balanced') return lookup('presetBalanced')
      if (id === 'strict') return lookup('presetStrict')
      return String(id ?? '')
    }

    /** Display names of DSH's built-in host presets, matching the mode picker. */
    const HOST_PRESET_NAMES = { standard: 'Standard', ptc: 'PTC', minimal: 'Minimal', cordis: 'Creator', chat: 'Chat' }

    /** One host preset id, rendered the way the panel header shows it (ARCH-06). */
    function hostPresetLabel(id) {
      if (typeof id !== 'string' || id.length === 0) return ''
      if (Object.hasOwn(HOST_PRESET_NAMES, id)) return HOST_PRESET_NAMES[id]
      return id.charAt(0).toUpperCase() + id.slice(1)
    }

    /** Panel header mode label, e.g. `Standard + agy` or `PTC + agy`. */
    function hostModeLabel(preset) {
      if (typeof preset !== 'string' || preset.length === 0) return 'agy'
      if (preset === 'agy') return 'Legacy + agy'
      return `${hostPresetLabel(preset)} + agy`
    }

    /**
     * Whether a snapshot carries any orchestration history. Used to keep a
     * panel readable after collaboration is switched off mid-task; only a
     * session that never did any agy work shows the "not enabled" state.
     */
    function snapshotHasHistory(snapshot) {
      if (snapshot === undefined || snapshot === null) return false
      if (typeof snapshot.hasHistory === 'boolean') return snapshot.hasHistory
      return (Array.isArray(snapshot.calls) && snapshot.calls.length > 0)
        || (Array.isArray(snapshot.reviewHistory) && snapshot.reviewHistory.length > 0)
        || (snapshot.review !== undefined && snapshot.review !== null)
        || (snapshot.plan !== undefined && snapshot.plan !== null)
        || (snapshot.gate !== undefined && snapshot.gate !== null)
        || (snapshot.usage !== undefined && snapshot.usage !== null)
    }

    /** Localized explanation of which rule decided activation. */
    function activeSourceLabel(source, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      if (source === 'session') return lookup('activeSourceSession')
      if (source === 'legacy-preset') return lookup('activeSourceLegacy')
      if (source === 'preset-default') return lookup('activeSourcePreset')
      if (source === 'global-default') return lookup('activeSourceGlobal')
      return ''
    }

    /**
     * Human lines for one doctor report, shared by the plugin page and `/agy`.
     * @param report - `POST /api/agy-mode/doctor`'s answer (or undefined).
     * @param dict - locale lookup.
     */
    function doctorLines(report, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      if (report === undefined || report === null) return []
      const lines = []
      if (report.error !== undefined) lines.push(`${lookup('doctorFailed')}: ${report.error}`)
      if (report.executable?.resolved !== undefined) lines.push(`agy: ${report.executable.resolved}`)
      if (report.version !== undefined) lines.push(`version: ${report.version}`)
      lines.push(`auth: ${report.auth?.status ?? 'unknown'}`)
      if (typeof report.auth?.modelCount === 'number') lines.push(`models: ${report.auth.modelCount}`)
      if (typeof report.auth?.hint === 'string' && report.auth.hint.length > 0) lines.push(report.auth.hint)
      if (typeof report.auth?.message === 'string' && report.auth.message.length > 0) lines.push(report.auth.message)
      const flags = report.flags ?? {}
      lines.push(`${lookup('doctorFlags')}: ${Object.entries(flags).filter(([, on]) => on === true).map(([name]) => name).join(', ') || '—'}`)
      // UX-07: the 1.6.x capability matrix is rendered item by item with a
      // visible on/off mark, not only as a comma-joined list of switches.
      const capabilities = report.capabilities
      if (capabilities !== undefined && capabilities !== null && typeof capabilities === 'object') {
        lines.push(`${lookup('doctorCapabilities')}:`)
        for (const name of ['sandbox', 'settings', 'server', 'agent', 'streamJsonInput', 'usage', 'conversations']) {
          if (typeof capabilities[name] !== 'boolean') continue
          const labelKey = `doctorCap${name.charAt(0).toUpperCase()}${name.slice(1)}`
          lines.push(`  ${capabilities[name] ? '✓' : '✗'} ${lookup(labelKey)}`)
        }
      }
      if (report.server !== undefined && report.server !== null) {
        const statusKey = report.server.status === 'active'
          ? 'serverStatusActive'
          : report.server.status === 'inactive'
            ? 'serverStatusInactive'
            : report.server.status === 'unsupported' ? 'serverStatusUnsupported' : 'serverStatusUnknown'
        const message = typeof report.server.message === 'string' && report.server.message.length > 0 ? ` (${report.server.message})` : ''
        lines.push(`${lookup('doctorServer')}: ${lookup(statusKey)}${message}`)
      }
      // UX-07: safety / compliance posture. A check mark is the safer state for
      // each item; `turbo` is inverted because broad auto-approval is the
      // riskier setting. `sharedServer: false` means the plugin passes no
      // explicit --server (the CLI's own default applies), so it stays neutral.
      const safety = report.safety
      if (safety !== undefined && safety !== null && typeof safety === 'object') {
        const state = value => (value === true ? lookup('safetyOn') : lookup('safetyOff'))
        const mark = safe => (safe ? '✓' : '⚠')
        lines.push(`${lookup('doctorSafety')}:`)
        if (typeof safety.readOnlyMode === 'boolean') lines.push(`  ${mark(safety.readOnlyMode)} ${lookup('safetyReadOnly')}: ${state(safety.readOnlyMode)}`)
        if (typeof safety.sandbox === 'boolean') lines.push(`  ${mark(safety.sandbox)} ${lookup('safetySandbox')}: ${state(safety.sandbox)}`)
        if (typeof safety.turbo === 'boolean') lines.push(`  ${mark(!safety.turbo)} ${lookup('safetyTurbo')}: ${state(safety.turbo)}`)
        if (typeof safety.permissionDeny === 'boolean') lines.push(`  ${mark(safety.permissionDeny)} ${lookup('safetyPermissionDeny')}: ${state(safety.permissionDeny)}`)
        if (typeof safety.sharedServer === 'boolean') lines.push(`  • ${lookup('safetySharedServer')}: ${state(safety.sharedServer)}`)
        if (typeof safety.customReadOnlyAgent === 'boolean') lines.push(`  ${mark(safety.customReadOnlyAgent)} ${lookup('safetyCustomAgent')}: ${state(safety.customReadOnlyAgent)}`)
      }
      lines.push(`${lookup('doctorTools')}: ${typeof report.exposedTools?.toolsCount === 'number' ? report.exposedTools.toolsCount : lookup('doctorNotObserved')}`)
      if (report.stateFile !== undefined) lines.push(`${lookup('doctorStateFile')}: ${report.stateFile.path ?? '—'} (${report.stateFile.persisted === true ? 'on' : 'off'}, ${report.stateFile.roots ?? 0} roots)`)
      if (report.repoConfig !== undefined) {
        // Say "turned off" rather than implying the checkout has no policy: with
        // the switch off, a `.dsh-agy.json` on disk is irrelevant (V1-UX-03).
        if (report.repoConfig.disabled === true) {
          lines.push(`${lookup('doctorRepoConfig')}: ${lookup('repoConfigDisabled')}`)
        } else {
          lines.push(`${lookup('doctorRepoConfig')}: ${report.repoConfig.present === true ? (report.repoConfig.fields ?? []).join(', ') : '—'}`)
          if (typeof report.repoConfig.status === 'string') {
            const provenance = typeof report.repoConfig.provenance === 'string' ? ` (${report.repoConfig.provenance})` : ''
            lines.push(`  - ${lookup('doctorRepoStatus')}: ${report.repoConfig.status}${provenance}`)
          }
        }
        for (const warning of Array.isArray(report.repoConfig.warnings) ? report.repoConfig.warnings : []) {
          lines.push(`  - ${warning}`)
        }
      }
      return lines
    }


    /** Parse text content out of a finished DSH tool-result block. */
    function parseToolResultText(block) {
      if (!block || !Array.isArray(block.content)) return ''
      return block.content
        .map(part => (part?.type === 'text' ? String(part.text ?? '') : ''))
        .filter(Boolean)
        .join('\n')
    }

    /**
     * Toggle an expandable row from the keyboard (Enter / Space).
     *
     * The rows are plain divs with `role="button"`, so without this the
     * keyboard stops at them: focusable, but inert.
     * @param event - the keydown event.
     * @param toggle - flips the row's open state.
     */
    function toggleOnKey(event, toggle) {
      if (event?.key !== 'Enter' && event?.key !== ' ') return
      event.preventDefault?.()
      toggle()
    }

    /**
     * Whether an orchestration fetch answered "no such session" (404) rather
     * than "this host build has no orchestration route" (also 404).
     *
     * The host answers JSON `{ error: 'session not found' }` for the first;
     * the second is whatever an older host's catch-all returns. Only the
     * JSON shape may be treated as the quiet empty state — anything else
     * must surface the restart hint.
     * @param response - the fetch Response.
     * @param body - the parsed JSON body, if any.
     */
    function isSessionMissing404(response, body) {
      if (response?.status !== 404) return false
      const contentType = typeof response.headers?.get === 'function'
        ? String(response.headers.get('content-type') ?? '')
        : ''
      if (contentType.length > 0 && !contentType.includes('application/json')) return false
      return body?.error === 'session not found'
    }

    /**
     * UI-28: clamp the capsule popover inside the viewport and flip it above
     * the capsule when there is more room there than below. Pure so the
     * calculation is testable without a DOM.
     */
    function popoverPosition(rect, viewport, popHeight = 360) {
      const width = Math.min(280, Math.max(0, viewport.width - 16))
      const left = Math.min(Math.max(8, rect.left), Math.max(8, viewport.width - width - 8))
      const gap = 6
      const margin = 8
      const desired = Math.max(120, Number.isFinite(popHeight) ? popHeight : 360)
      const spaceBelow = viewport.height - rect.bottom - gap - margin
      const spaceAbove = rect.top - gap - margin
      const flip = spaceBelow < desired && spaceAbove > spaceBelow
      const maxHeight = Math.max(80, flip ? spaceAbove : spaceBelow)
      const top = flip
        ? Math.max(margin, rect.top - gap - Math.min(desired, maxHeight))
        : rect.bottom + gap
      return {
        position: 'fixed',
        top: `${Math.round(top)}px`,
        left: `${Math.round(left)}px`,
        right: 'auto',
        maxHeight: `${Math.round(maxHeight)}px`,
        overflowY: 'auto',
      }
    }

    /** UI-28: arrow / Home / End traversal for the capsule popover controls. */
    function nextPopoverFocusIndex(key, current, length) {
      if (!Number.isInteger(length) || length <= 0) return -1
      if (key === 'Home') return 0
      if (key === 'End') return length - 1
      if (key === 'ArrowDown' || key === 'ArrowRight') return current < 0 ? 0 : (current + 1) % length
      if (key === 'ArrowUp' || key === 'ArrowLeft') return current < 0 ? length - 1 : (current - 1 + length) % length
      return -1
    }

    /**
     * UI-30: fixed geometry for the shared model dropdown. Flips above the
     * input with a bottom anchor so short / filtered lists stay flush with the
     * field, clamps horizontally inside the viewport, and never reports a
     * max-height larger than the space actually available.
     */
    function modelListPosition(rect, viewport, desiredHeight = 168) {
      const margin = 8
      const gap = 4
      const width = Math.min(Math.max(rect.width, 180), Math.max(0, viewport.width - 16))
      const left = Math.min(Math.max(margin, rect.left), Math.max(margin, viewport.width - width - margin))
      const below = viewport.height - rect.bottom - gap - margin
      const above = rect.top - gap - margin
      const desired = Number.isFinite(desiredHeight) ? Math.max(40, desiredHeight) : 168
      const flip = below < Math.min(desired, 120) && above > below
      const maxHeight = Math.max(0, Math.min(desired, flip ? above : below))
      const base = {
        position: 'fixed',
        left: `${Math.round(left)}px`,
        right: 'auto',
        width: `${Math.round(width)}px`,
        minWidth: 0,
        maxHeight: `${Math.round(maxHeight)}px`,
        zIndex: 2147483100,
      }
      return flip
        ? { ...base, top: 'auto', bottom: `${Math.round(viewport.height - rect.top + gap)}px` }
        : { ...base, top: `${Math.round(rect.bottom + gap)}px`, bottom: 'auto' }
    }

    /** Compact number formatting for token counts and round counts. */
    function formatCount(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '0'
      if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
      if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
      return String(Math.round(value))
    }

    /** Fill `{name}` placeholders in a locale template. */
    function fillTemplate(template, values) {
      return String(template ?? '').replace(/\{(\w+)\}/g, (_match, key) => String(values?.[key] ?? ''))
    }

    /**
     * Shorten one long opaque identifier (a model id, a directory path) by
     * keeping both ends: the tail is what tells two similar routes or paths
     * apart. Strings that fit are returned untouched; a non-positive or
     * non-finite `max` disables truncation. The result never exceeds `max`.
     */
    function middleEllipsis(text, max) {
      const value = text === undefined || text === null ? '' : String(text)
      const limit = Math.trunc(Number(max))
      if (!Number.isFinite(limit) || limit <= 0 || value.length <= limit) return value
      if (limit === 1) return '…'
      if (limit === 2) return `${value[0]}…`
      const keep = limit - 1
      const head = Math.ceil(keep / 2)
      const tail = keep - head
      return `${value.slice(0, head)}…${value.slice(value.length - tail)}`
    }

    /** The effort suffix baked into a model id, e.g. `-high` (UI-25). */
    function modelEffortSuffix(model) {
      if (typeof model !== 'string') return undefined
      const match = /-(none|low|medium|high|xhigh|max)$/.exec(model.trim())
      return match === null ? undefined : match[1]
    }

    /** Structured Markdown fix instructions for the visible findings (UI-24). */
    function fixPromptMarkdown(findings, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      const list = Array.isArray(findings) ? findings.filter(finding => finding !== null && typeof finding === 'object') : []
      if (list.length === 0) return ''
      const lines = [`# ${lookup('orchFixPromptTitle')}`, '']
      list.forEach((finding, index) => {
        const severity = typeof finding.severity === 'string' && finding.severity.length > 0 ? finding.severity : 'major'
        const location = typeof finding.file === 'string' && finding.file.length > 0
          ? `${finding.file}${typeof finding.line === 'number' ? `:${finding.line}` : ''}`
          : ''
        lines.push(`${index + 1}. **[${severityLabel(severity, lookup)}]${location.length > 0 ? ` ${location}` : ''}**`)
        const problem = typeof finding.problem === 'string' ? finding.problem.trim() : ''
        if (problem.length > 0) lines.push(`   - ${lookup('orchFixPromptProblem')}: ${problem}`)
        const fix = typeof finding.fix === 'string' ? finding.fix.trim() : ''
        if (fix.length > 0) lines.push(`   - ${lookup('orchFixPromptFix')}: ${fix}`)
        lines.push('')
      })
      lines.push(lookup('orchFixPromptOutro'))
      return lines.join('\n')
    }

    /**
     * Extract a copyable terminal command from a doctor advice line (UI-27).
     * Backtick spans win; otherwise a known CLI binary plus its ASCII arguments
     * is taken, stopping cleanly at CJK punctuation or prose.
     */
    function doctorAdviceCommand(text) {
      if (typeof text !== 'string' || text.length === 0) return undefined
      const binary = '(?:agy|npm|pnpm|npx|node|git|brew|python3?|pip3?)'
      const backtick = /\`([^\`]+)\`/g
      let match
      while ((match = backtick.exec(text)) !== null) {
        const span = match[1].trim()
        if (new RegExp(`^(?:${binary}|[A-Za-z0-9_./-]+)\\s+--?[A-Za-z0-9-]`).test(span) || new RegExp(`^${binary}(?:\\s|$)`).test(span)) return span
      }
      const command = new RegExp(`\\b${binary}(?:\\s+(?:--?[A-Za-z0-9][\\w-]*|[A-Za-z0-9_./:=@+-]+))*`).exec(text)
      if (command === null) return undefined
      return command[0].trim()
    }

    /** Compact route summary for a scene row in the /agy menu (UI-27). */
    function compactSceneSummary(preset, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      const badgeKeys = { plan: 'tierPlanBadge', consult: 'tierQuickBadge', review: 'tierReviewBadge' }
      return TIERS.map(tier => {
        const route = preset?.tiers?.[tier.id] ?? {}
        const model = typeof route.model === 'string' && route.model.length > 0 ? route.model : '—'
        const effort = typeof route.effort === 'string' && route.effort.length > 0 ? route.effort : lookup('effortDefault')
        return `${lookup(badgeKeys[tier.id])} ${model}·${effort}`
      }).join(' · ')
    }

    /** Whether a scene's declared tier routes match the effective tiers (UI-27). */
    function presetMatchesTiers(preset, tiers) {
      if (preset === null || typeof preset !== 'object' || tiers === null || typeof tiers !== 'object') return false
      return TIERS.every(tier => {
        const route = preset.tiers?.[tier.id]
        if (route === null || route === undefined || typeof route !== 'object') return true
        const actual = tiers[tier.id] ?? {}
        return (route.model === undefined || route.model === actual.model)
          && (route.effort === undefined || route.effort === actual.effort)
      })
    }

    /** Current model first, then models used by scenes, then the rest of the catalog. */
    function orderTierCatalog(catalog, currentModel, presets) {
      const ids = Array.isArray(catalog) ? catalog.filter(id => typeof id === 'string' && id.length > 0) : []
      const out = []
      const seen = new Set()
      const push = id => {
        if (typeof id !== 'string' || id.length === 0 || seen.has(id) || !ids.includes(id)) return
        seen.add(id)
        out.push(id)
      }
      push(currentModel)
      for (const preset of Array.isArray(presets) ? presets : []) {
        for (const tier of TIERS) push(preset?.tiers?.[tier.id]?.model)
      }
      for (const id of ids) push(id)
      return out
    }

    /** Ratio tone for a soft-limit or cache bar: ok / warn (>=70%) / over (>=100%). */
    function usageBarTone(ratio) {
      if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return 'ok'
      if (ratio >= 1) return 'over'
      if (ratio >= 0.7) return 'warn'
      return 'ok'
    }

    /** Display label for a finding severity (data attributes stay English). */
    function severityLabel(severity, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      switch (severity) {
        case 'blocker': return lookup('sevBlocker')
        case 'major': return lookup('sevMajor')
        case 'minor': return lookup('sevMinor')
        case 'nit': return lookup('sevNit')
        default: return severity === undefined || severity === null ? '' : String(severity)
      }
    }

    /** Display label for a review scope. */
    function scopeLabel(scope, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      if (scope === 'diff') return lookup('orchScopeDiff')
      if (scope === 'repo') return lookup('orchScopeRepo')
      return typeof scope === 'string' ? scope : ''
    }

    /**
     * Token bits for one call or the task total.
     *
     * `input` is the *uncached* new input and `cached` is a sibling count of
     * cache reads, not a subset of it, so the share is cached/(input+cached)
     * (V1-FIX-05). It is deliberately not clamped: the earlier `Math.min(100,…)`
     * turned every multi-step `agy_review` into a fake 100% instead of showing
     * the real ratio. A zero cached count still renders whenever input was
     * counted: "no data" and "no hits" must not look the same. Each bit is
     * `{ text }`, plus `{ cache: true, hit }` for the cache-hit badge.
     * @param tokens - `{ input, output, cached, thinking }` or undefined.
     * @param dict - locale lookup (`key => string`).
     */
    function formatTokenBits(tokens, dict) {
      if (tokens === undefined || tokens === null) return []
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      const input = typeof tokens.input === 'number' ? tokens.input : 0
      const bits = [{ text: `${formatCount(input)} ${lookup('orchTokIn')}` }]
      if (typeof tokens.cached === 'number') {
        const cached = typeof tokens.cached === 'number' && Number.isFinite(tokens.cached) ? tokens.cached : 0
        const total = input + cached
        const pct = total > 0 ? Math.round((cached / total) * 100) : 0
        bits.push({
          text: `${lookup('orchTokCached')} ${pct}% (${formatCount(cached)})`,
          cache: true,
          hit: cached > 0,
        })
      }
      bits.push({ text: `${formatCount(tokens.output)} ${lookup('orchTokOut')}` })
      if (typeof tokens.thinking === 'number' && tokens.thinking > 0) {
        bits.push({ text: `${formatCount(tokens.thinking)} ${lookup('orchTokThinking')}` })
      }
      return bits
    }

    /** "第 X 轮 · 第 Y 次评审" for one review entry (full and short forms). */
    function formatReviewCycleLabel(entry, dict, short = false) {
      const cycle = typeof entry?.cycle === 'number' && entry.cycle >= 1 ? Math.trunc(entry.cycle) : 1
      const round = typeof entry?.round === 'number' && entry.round >= 1 ? Math.trunc(entry.round) : 1
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      const template = short ? lookup('orchReviewCycleShort') : lookup('orchReviewCycle')
      return fillTemplate(template, { cycle, round })
    }

    /**
     * One live activity line, e.g. `步骤 3 · agent_response · 正在读取…`.
     *
     * The state and type are not translated: they are the CLI's own vocabulary,
     * and a translated copy would read as a different event than the log shows.
     * @param activity - `{ index?, state?, type?, text? }` from the runtime.
     * @param dict - locale lookup (`key => string`).
     */
    function formatActivity(activity, dict) {
      if (activity === null || typeof activity !== 'object') return ''
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      const facts = []
      if (typeof activity.index === 'number' && Number.isFinite(activity.index)) {
        facts.push(`${lookup('orchActivityStep')} ${activity.index}`)
      }
      if (typeof activity.type === 'string' && activity.type.length > 0) facts.push(activity.type)
      if (typeof activity.state === 'string' && activity.state.length > 0) facts.push(activity.state)
      const text = typeof activity.text === 'string' ? activity.text : ''
      return [facts.join(' · '), text].filter(part => part.length > 0).join(' · ')
    }

    /**
     * A finding as clipboard text: `[severity] file:line problem` + fix.
     *
     * Pure so the exact paste into a follow-up question is pinned by a test; the
     * panel's copy button only supplies the clipboard.
     * @param finding - one normalized finding.
     */
    function findingClipboardText(finding) {
      if (finding === null || typeof finding !== 'object') return ''
      const severity = typeof finding.severity === 'string' && finding.severity.length > 0 ? finding.severity : 'major'
      const location = typeof finding.file === 'string' && finding.file.length > 0
        ? `${finding.file}${typeof finding.line === 'number' ? `:${finding.line}` : ''} `
        : ''
      const problem = typeof finding.problem === 'string' ? finding.problem : ''
      const fix = typeof finding.fix === 'string' && finding.fix.length > 0 ? `\nfix: ${finding.fix}` : ''
      return `[${severity}] ${location}${problem}${fix}`
    }

    /**
     * Classify a failed tool call for the chat card (UI-08), mirroring the
     * server's UX-01 advice order: Workspace policy -> account restriction
     * -> sign-in -> entitlement -> rate limit -> generic. The bundle cannot
     * import the server helpers, so the patterns live here and the strings
     * in the dictionaries.
     * @param text - the failure text (stderr / result content).
     * @param lookup - optional locale lookup; without it the fields are keys.
     */
    function classifyToolError(text, lookup) {
      const raw = String(text ?? '')
      const hostedRemote = /(?:hosted\s+)?remote[-_\s]+agents?/i.test(raw)
        && /(?:disabled?|blocked|forbidden|denied|unauthori[sz]ed|not\s+(?:authori[sz]ed|enabled|available|allowed|permitted|supported)|off\s+by\s+default|default\s+(?:off|disabled)|unavailable|\b403\b)/i.test(raw)
      const workspace = !hostedRemote && (
        (/ai\s+credits?/i.test(raw)
          && /(?:exhaust|exceed|reach|insufficient|used\s*up|out\s+of|depleted|empty|limit)/i.test(raw))
        || /spending\s+(?:limit|cap)|credit\s+(?:limit|balance)|workspace\s+(?:limit|quota|budget)/i.test(raw)
        || (/gemini\s+enterprise/i.test(raw)
          && /(?:disabled?|blocked|not\s+(?:enabled|available|allowed|permitted)|restricted|denied|disallowed|policy|limit|quota|budget)/i.test(raw))
        || (/(?:admins?(?:istrator)?|google\s+workspace|workspace|organi[sz]ation|enterprise)/i.test(raw)
          && /(?:disabled?|blocked|not\s+(?:enabled|available|allowed|permitted)|restricted|denied|disallowed|policy)/i.test(raw)
          && /(?:model|feature|access|ai\s+credits?|usage|request|service|account|tool)/i.test(raw))
      )
      const explicitTerms = /terms?\s+of\s+(?:service|use)|terms?\s+violation|\btos\b/i.test(raw)
      const workspaceContext = /google\s+workspace|workspace|organi[sz]ation|enterprise|administrator|\badmin\b/i.test(raw)
      const accountPolicy = /(?:account|user|subscription)[^\n]{0,60}(?:violat(?:e|ed|es|ion|ing)[^\n]{0,30}(?:terms|polic(?:y|ies))|policy\s+violation)/i.test(raw)
      const restricted = /(?:account|user|subscription)\s+(?:has\s+been|have\s+been|is|was|were|got)\s+(?:permanently\s+|temporarily\s+)?(?:suspend(?:ed)?|restrict(?:ed)?|disabl(?:ed)?|block(?:ed)?|bann?(?:ed)?|flagged|under\s+review)/i.test(raw)
        || /(?:suspend|restrict|disable|block|ban)[a-z]*\s+(?:the\s+|this\s+|your\s+)?(?:google\s+|workspace\s+)?account/i.test(raw)
        || /(?:account|user)\s+(?:is\s+|has\s+been\s+)?(?:under|pending)\s+(?:a\s+)?review/i.test(raw)
        || /(?:account|user)\s+(?:is\s+)?not\s+in\s+good\s+standing/i.test(raw)
        || /\baccount\b[^\n]{0,30}\b(?:suspended|restricted|disabled|blocked|banned|flagged)\b/i.test(raw)
      const account = explicitTerms || (!workspaceContext && (accountPolicy || restricted))
      const auth = /not\s+logged\s+in(?:to)?|logged\s+out|not\s+(?:authenticated|signed\s+in)|unauthenticated|authentication\s+(?:required|failed)|login\s+required|sign\s+in\s+(?:required|to\s+continue)|invalid\s+(?:credentials|token)|auth(?:orization)?\s+(?:required|failed|expired)|please\s+(?:sign|log)\s+in/i.test(raw)
      const entitlement = /\bentitlement\b|not\s+entitled|no\s+entitlement|permission\s+denied|access\s+denied|not\s+authori[sz]ed|forbidden|\b403\b|(?:model|feature)[^\n]{0,40}(?:not\s+(?:available|enabled|found)|disabled|unavailable|not\s+included)|not\s+(?:available|included)\s+(?:on|in)\s+(?:your|this)\s+(?:plan|account|subscription)|upgrade\s+(?:your\s+)?(?:plan|subscription)/i.test(raw)
      const rateLimit = /rate[-\s]?limit|too\s+many\s+requests|\b429\b|resource[_\s-]?exhausted|quota\s+(?:exceeded|exhausted)/i.test(raw)
      const category = hostedRemote ? 'remote-agents' : workspace ? 'workspace' : account ? 'account' : auth ? 'auth' : entitlement ? 'entitlement' : rateLimit ? 'rate-limit' : 'generic'
      const keys = {
        'remote-agents': ['toolErrorRemoteAgentsLabel', 'toolErrorRemoteAgentsHint', 'toolErrorRemoteAgentsAdvice'],
        workspace: ['toolErrorWorkspaceLabel', 'toolErrorWorkspaceHint', 'toolErrorWorkspaceAdvice'],
        account: ['toolErrorAccountLabel', 'toolErrorAccountHint', 'toolErrorAccountAdvice'],
        auth: ['toolErrorAuthLabel', 'toolErrorAuthHint', 'toolErrorAuthAdvice'],
        entitlement: ['toolErrorEntitlementLabel', 'toolErrorEntitlementHint', 'toolErrorEntitlementAdvice'],
        'rate-limit': ['toolErrorRateLimitLabel', 'toolErrorRateLimitHint', 'toolErrorRateLimitAdvice'],
        generic: ['toolErrorGenericLabel', 'toolErrorGenericHint', 'toolErrorGenericAdvice'],
      }[category]
      const localize = typeof lookup === 'function' ? lookup : key => key
      return {
        category,
        labelKey: keys[0],
        hintKey: keys[1],
        adviceKey: keys[2],
        label: localize(keys[0]),
        hint: localize(keys[1]),
        advice: localize(keys[2]),
      }
    }

    /**
     * Duration and token totals that the settled tool block actually carries
     * (UI-08). DSH's block is `{ kind:'tool-result', time, callTime, meta?,
     * content, ... }`; tests and older hosts may also put `durationMs` /
     * `tokens` on it or under `meta` / `result`. Nothing is estimated: a
     * field that is absent stays undefined.
     */
    function toolResultMetrics(block) {
      const nonNegative = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)
      const record = value => (value !== null && typeof value === 'object' ? value : undefined)
      const meta = record(block?.meta)
      const result = record(block?.result)
      let durationMs = nonNegative(block?.durationMs) ?? nonNegative(block?.ms)
        ?? nonNegative(meta?.durationMs) ?? nonNegative(meta?.ms)
        ?? nonNegative(result?.durationMs) ?? nonNegative(result?.ms)
      if (durationMs === undefined) {
        const finishedAt = nonNegative(block?.time) ?? nonNegative(result?.time)
        const startedAt = nonNegative(block?.callTime) ?? nonNegative(result?.callTime)
        if (finishedAt !== undefined && startedAt !== undefined && finishedAt >= startedAt) durationMs = finishedAt - startedAt
      }
      const tokensRaw = block?.tokens ?? meta?.tokens ?? result?.tokens ?? result?.usage
      let tokens
      if (typeof tokensRaw === 'number') {
        if (Number.isFinite(tokensRaw) && tokensRaw > 0) tokens = tokensRaw
      } else if (record(tokensRaw) !== undefined) {
        const sum = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
        const input = sum(tokensRaw.input ?? tokensRaw.input_tokens)
        const output = sum(tokensRaw.output ?? tokensRaw.output_tokens)
        const thinking = sum(tokensRaw.thinking ?? tokensRaw.thinking_tokens)
        const total = input + output + thinking
        const direct = sum(tokensRaw.total ?? tokensRaw.total_tokens ?? tokensRaw.totalTokens)
        tokens = total > 0 ? total : (direct > 0 ? direct : undefined)
      }
      if (durationMs !== undefined && durationMs <= 0) durationMs = undefined
      return { durationMs, tokens }
    }

    /** Non-zero finding counts in display order, for the card header (UI-08). */
    function toolSeverityCounts(findings) {
      const order = ['blocker', 'major', 'minor', 'nit']
      const counts = new Map()
      for (const item of Array.isArray(findings) ? findings : []) {
        const severity = typeof item?.severity === 'string' && item.severity.length > 0 ? item.severity : 'major'
        counts.set(severity, (counts.get(severity) ?? 0) + 1)
      }
      const rows = order.filter(name => (counts.get(name) ?? 0) > 0)
        .map(name => ({ severity: name, count: counts.get(name) }))
      for (const [severity, count] of counts) {
        if (!order.includes(severity) && count > 0) rows.push({ severity, count })
      }
      return rows
    }

    /* @shared-generated:start */
    // Generated from review-parser.js by scripts/sync-client-shared.mjs.
    // Edit the source and run `npm run sync:client`; a test fails on drift.
    /**
     * Parse `agy_review`'s rendered text into verdict, summary, findings and footer.
     *
     * A configured preflight prefixes the rendered text with its own summary line,
     * so the verdict header is not necessarily line 0; the header is found wherever
     * it sits and everything before it is ignored. A soft-budget warning is appended
     * below the verdict but is not part of the review prose, so it is skipped rather
     * than folded into the summary.
     *
     * @param rawText - the tool result text.
     * @param options.extractLocation - true (server) strips a trailing
     *   `(file:line)` into `file`/`line`; false (client card) keeps it inside the
     *   problem, because the card shows the text as the renderer wrote it.
     */
    function parseReviewTextCore(rawText, options) {
      const settings = options === undefined || options === null ? {} : options
      const lines = String(rawText ?? '').split(/\r?\n/)
      const headIndex = lines.findIndex(function (line) {
        return /^agy review:\s*(?:PASS|FAIL|STALE)\b/i.test(line)
      })
      const head = lines[headIndex === -1 ? 0 : headIndex] ?? ''
      let verdict
      if (/^agy review:\s*PASS with notes/i.test(head)) verdict = 'pass_with_notes'
      else if (/^agy review:\s*PASS\b/i.test(head)) verdict = 'pass'
      else if (/^agy review:\s*FAIL\b/i.test(head)) verdict = 'fail'
      else if (/^agy review:\s*STALE\b/i.test(head)) verdict = 'stale'
      const roundMatch = /\(round (\d+)\)/.exec(head)
      const round = roundMatch === null ? undefined : Number(roundMatch[1])
      // V1.1.1-FIX-05: a clipped review prints the PASS/FAIL header agy returned and
      // then the plugin's own PARTIAL REVIEW notice. The marker must survive the
      // text round-trip, or the card badge and the event-log fallback would read the
      // unsigned result as an ordinary pass.
      const partial = lines.some(function (line) { return /^PARTIAL REVIEW\b/.test(line) })

      const findings = []
      const summaryLines = []
      let current
      let currentMode = 'problem'
      let seenFinding = false
      let foot = ''
      let ignoredSection = false
      // Rendered review sections added in v1.5.0 (profile, finding ids, plan
      // acceptance, withdrawn findings, second opinion) are metadata, not review
      // prose. Their header lines and indented detail lines are skipped.
      const isRenderedSection = function (text) {
        return /^(?:Review profile|Finding ids?|Acceptance|Withdrawn|Second opinion)\b/i.test(text)
      }
      for (let index = (headIndex === -1 ? 0 : headIndex) + 1; index < lines.length; index += 1) {
        const line = lines[index]
        const trimmed = line.trim()
        if (trimmed.length === 0) {
          // A blank line ends a continuation and any open metadata section.
          current = undefined
          currentMode = 'problem'
          ignoredSection = false
          continue
        }
        const indented = /^\s/.test(line)
        if (indented) {
          if (ignoredSection) continue
          if (current === undefined) continue
          const fixContinuation = /^fix:\s*(.+)$/i.exec(trimmed)
          if (fixContinuation !== null) {
            currentMode = 'fix'
            const text = fixContinuation[1].trim()
            current.fix = current.fix === undefined || current.fix.length === 0
              ? text
              : `${current.fix} ${text}`
            continue
          }
          if (currentMode === 'fix') {
            current.fix = current.fix === undefined || current.fix.length === 0
              ? trimmed
              : `${current.fix} ${trimmed}`
          } else {
            current.problem = current.problem.length === 0 ? trimmed : `${current.problem} ${trimmed}`
          }
          continue
        }
        const findingMatch = /^- \[(blocker|major|minor|nit)\]\s+(.+)$/i.exec(line)
        if (findingMatch !== null) {
          seenFinding = true
          ignoredSection = false
          current = { severity: findingMatch[1].toLowerCase(), problem: findingMatch[2].trim() }
          currentMode = 'problem'
          findings.push(current)
          continue
        }
        const fixMatch = /^fix:\s+(.+)$/i.exec(trimmed)
        if (fixMatch !== null) {
          if (current !== undefined) {
            currentMode = 'fix'
            const text = fixMatch[1].trim()
            current.fix = current.fix === undefined || current.fix.length === 0
              ? text
              : `${current.fix} ${text}`
          }
          continue
        }
        if (/^scope:\s+/i.test(line)) {
          foot = line.trim()
          current = undefined
          currentMode = 'problem'
          ignoredSection = false
          continue
        }
        if (isRenderedSection(trimmed)) {
          ignoredSection = true
          current = undefined
          currentMode = 'problem'
          continue
        }
        ignoredSection = false
        current = undefined
        currentMode = 'problem'
        if (/^Fix every blocker and major/i.test(line)) continue
        if (/^PARTIAL REVIEW\b/i.test(line)) continue
        if (/^The quality gate stays closed\b/i.test(line)) continue
        if (/^Call agy_review again on the current state\./i.test(line)) continue
        // A soft-budget warning is appended below the verdict, not part of the
        // review prose: folding it into the summary would show it as agy's words.
        if (/^⚠\s*agy budget warning:/i.test(line)) continue
        if (!seenFinding && line.trim().length > 0) summaryLines.push(line.trim())
      }
      if (settings.extractLocation !== false) {
        // `renderReview` appends the location as `- [major] problem (file:12)`;
        // a finding whose location carries no line still parses as
        // `- [minor] problem (file.js)`. A trailing parenthetical only counts as a
        // location when it looks like a path (spaces allowed) and (for the line
        // form) ends in `:digits` — otherwise it is prose such as
        // `- [minor] Missing check (edge case)` and stays in the problem.
        const looksLikePath = function (token) {
          if (typeof token !== 'string') return false
          const value = token.trim()
          if (value.length === 0) return false
          if (value.includes('/') || value.includes('\\')) return true
          return /^[^/\\]+\.[A-Za-z0-9]{1,10}$/.test(value)
        }
        for (const finding of findings) {
          const located = /^(.*)\s\(([^()]+)\)$/.exec(finding.problem)
          if (located === null) continue
          let token = located[2].trim()
          let lineNumber
          const lineMatch = /^(.*):(\d+)$/.exec(token)
          if (lineMatch !== null) {
            token = lineMatch[1].trim()
            lineNumber = Number(lineMatch[2])
          }
          if (token.length === 0) continue
          if (lineNumber === undefined && !looksLikePath(token)) continue
          finding.problem = located[1].trim()
          finding.file = token
          if (lineNumber !== undefined) finding.line = lineNumber
        }
      }
      const parsed = { head, summary: summaryLines.join(' '), findings }
      if (verdict !== undefined) parsed.verdict = verdict
      if (foot.length > 0) parsed.foot = foot
      if (round !== undefined) parsed.round = round
      if (partial) parsed.partial = true
      return parsed
    }
    /* @shared-generated:end */

    /**
     * Parse `agy_review`'s rendered text back into the card's display shape.
     *
     * The parsing rules are generated from `review-parser.js` above (CHORE-01),
     * so the card and the panel cannot disagree about a verdict again. The only
     * difference is intent: the card shows the finding exactly as agy wrote it,
     * so a trailing `(file:line)` stays in the problem text.
     */
    function parseReviewText(rawText) {
      const parsed = parseReviewTextCore(rawText, { extractLocation: false })
      const verdictKind = parsed.partial === true
        ? 'partial'
        : parsed.verdict === 'pass'
          ? 'pass'
          : parsed.verdict === 'pass_with_notes' ? 'notes' : parsed.verdict === 'fail' ? 'fail' : parsed.verdict === 'stale' ? 'stale' : 'unknown'
      return {
        verdictKind,
        head: parsed.head,
        summary: parsed.summary,
        findings: parsed.findings,
        foot: parsed.foot ?? '',
      }
    }

    /**
     * One line naming what this task's `.dsh-agy.json` actually did (V1-UX-03).
     *
     * The status is the runtime's verdict, not the panel's guess: `degraded`
     * means the file exists but this change may have written it, so its rules
     * were dropped. `absent` renders nothing — a checkout without the file has
     * no policy to report, and saying so on every task would be noise.
     * @param policy - the snapshot's `repoPolicy` summary.
     * @param t - the locale lookup.
     */
    function repoPolicyLine(policy, t) {
      if (policy === null || typeof policy !== 'object') return undefined
      const status = policy.status
      if (status !== 'trusted' && status !== 'degraded' && status !== 'invalid' && status !== 'disabled') return undefined
      const label = status === 'trusted' ? t('orchRepoPolicyTrusted')
        : status === 'degraded' ? t('orchRepoPolicyDegraded')
          : status === 'invalid' ? t('orchRepoPolicyInvalid')
            : t('orchRepoPolicyDisabled')
      const bits = [label]
      if (Array.isArray(policy.fields) && policy.fields.length > 0) bits.push(policy.fields.join(', '))
      if (typeof policy.ignoredPaths === 'number' && policy.ignoredPaths > 0) {
        bits.push(fillTemplate(t('orchRepoPolicyIgnored'), { count: policy.ignoredPaths }))
      }
      if (policy.preflightActive === true) bits.push(t('orchRepoPolicyPreflight'))
      // The provenance is the reason for a downgrade, and English in the server
      // (`clean`, `changed-since-baseline`, …): show it verbatim rather than
      // inventing a translation that could disagree with the warning beside it.
      if (status === 'degraded' && typeof policy.provenance === 'string' && policy.provenance.length > 0) {
        bits.push(policy.provenance)
      }
      const warnings = Array.isArray(policy.warnings) ? policy.warnings : []
      return {
        status,
        text: `${t('orchRepoPolicy')}: ${bits.join(' · ')}`,
        warning: warnings.length === 0 ? undefined : warnings[0],
      }
    }

    /** Short model display label for compact pills. */
    function shortModel(model) {
      if (typeof model !== 'string' || model.length === 0) return 'CLI'
      return model.replace(/^gemini-/, 'g-')
    }

    /** One-line gate summary shared by the sticky panel header and the capsule tooltip. */
    function gateSummaryLine(gate, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      if (gate === undefined || gate === null) return undefined
      const state = typeof gate.state === 'string' ? gate.state : 'dirty'
      const stateKey = state === 'clean' ? 'orchGateClean'
        : state === 'reviewing' ? 'orchGateReviewing'
          : state === 'stalled' ? 'orchGateStalled'
            : state === 'accepted' ? 'orchGateAccepted'
              : state === 'fail' ? 'orchGateFail'
                : state === 'stale' ? 'orchGateStale'
                  : 'orchGateDirty'
      const parts = [`${lookup('orchGate')}: ${lookup(stateKey)}`]
      const unresolved = Array.isArray(gate.unresolved) ? gate.unresolved.length : 0
      if (unresolved > 0) parts.push(`${unresolved} ${lookup('orchGateUnresolved')}`)
      else if (typeof gate.dirty === 'number' && gate.dirty > 0) parts.push(`${gate.dirty} ${lookup('orchGateDirtyDirs')}`)
      return parts.join(' · ')
    }

    /**
     * Whether a host input API can accept a review draft (UX-02).
     * Both the newer insertText/captureInsertion pair and the plain setDraft
     * API qualify; a host with only submit() must not grow an insert button.
     */
    function insertDraftAvailable(inputActions) {
      if (inputActions === null || inputActions === undefined) return false
      return typeof inputActions.insertText === 'function' || typeof inputActions.setDraft === 'function'
    }

    /**
     * The follow-up draft for one finding: file:line (when known), problem and
     * suggested fix. Kept pure so both the panel and the tool card agree.
     */
    function findingDraftText(finding, lookup) {
      const t = typeof lookup === 'function' ? lookup : key => key
      if (finding === null || typeof finding !== 'object') return ''
      const location = typeof finding.file === 'string' && finding.file.length > 0
        ? `${finding.file}${typeof finding.line === 'number' ? `:${finding.line}` : ''}`
        : undefined
      const problem = typeof finding.problem === 'string' ? finding.problem : ''
      const fix = typeof finding.fix === 'string' ? finding.fix : ''
      const lines = [t('orchFixPromptTitle')]
      if (location !== undefined) lines.push(`- ${location}`)
      if (problem.length > 0) lines.push(`- ${t('orchFixPromptProblem')}: ${problem}`)
      if (fix.length > 0) lines.push(`- ${t('orchFixPromptFix')}: ${fix}`)
      lines.push(t('orchFixPromptOutro'))
      return lines.join('\n')
    }

    /**
     * Write a draft through the host API, preferring the richer
     * insertText(text, captureInsertion()) path. Never submits.
     */
    function applyFindingDraft(inputActions, text) {
      if (inputActions === null || inputActions === undefined) return undefined
      if (typeof inputActions.insertText === 'function') {
        if (typeof inputActions.captureInsertion === 'function') {
          return inputActions.insertText(text, inputActions.captureInsertion())
        }
        return inputActions.insertText(text)
      }
      if (typeof inputActions.setDraft === 'function') return inputActions.setDraft(text)
      return undefined
    }

    export { HOST_PRESET_NAMES, activeSourceLabel, applyFindingDraft, classifyToolError, compactSceneSummary, doctorAdviceCommand, doctorLines, duration, fillTemplate, findingClipboardText, findingDraftText, fixPromptMarkdown, formatActivity, formatCount, formatReviewCycleLabel, formatTokenBits, gateSummaryLine, hostModeLabel, hostPresetLabel, insertDraftAvailable, isSessionMissing404, middleEllipsis, modelEffortSuffix, modelListPosition, nextPopoverFocusIndex, orderTierCatalog, parseReviewText, parseReviewTextCore, parseToolResultText, popoverPosition, presetLabel, presetMatchesTiers, repoPolicyLine, sceneTierPayload, scopeLabel, severityLabel, shortModel, snapshotHasHistory, toggleOnKey, toolResultMetrics, toolSeverityCounts, usageBarTone }
