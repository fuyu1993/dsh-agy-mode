    import { AgyIcon, Eyebrow, h, useEffect, useRef, useState } from './ui.js'
    import { TIERS } from './constants.js'
    import { activeSourceLabel, fillTemplate, gateSummaryLine, modelEffortSuffix, repoPolicyLine } from './formatters.js'
    import { cancelLater, configStore, later, useConfigState, useStoreVersion } from './store.js'
    import { useOrchestrationSnapshot } from './snapshot-hub.js'
    import { DoctorReport, EffortControl, EffortFixed, ModelCombobox } from './settings.js'

    /** Glyphs pair with state colour so status never relies on colour alone. */
    const AGY_STATUS_MARKS = { off: '○', unknown: '◌', ready: '●', live: '◉', gate: '▲' }

    /** Compact status capsule rendered in hero options and session header. */
    function AgyStatusPill({ sessionId, placement, t }) {
      const state = useConfigState(sessionId)
      const [busy, setBusy] = useState(false)
      // UI-10: read the shared per-session snapshot channel passively. The
      // capsule never starts a poll of its own (request count unchanged); it
      // shows running / gate state whenever a panel or a running tool card is
      // already keeping that channel alive, and keeps the last known state.
      const snapshotState = useOrchestrationSnapshot(state?.active === true ? sessionId : undefined, false)
      if (state === undefined) return null
      const active = state.active === true
      const sidebarReady = configStore.sidebarReady() === true
      const snapshotReady = snapshotState.current === true && snapshotState.loaded === true
        && snapshotState.snapshot !== undefined && snapshotState.snapshot !== null
      const snapshot = snapshotReady ? snapshotState.snapshot : undefined
      const hasOverride = !state.isBlank && (state.session?.hasRoutes || state.session?.hasBudget)
      const status = deriveAgyStatus({ active, snapshotReady, snapshot, hasOverride, sidebarReady })
      const stateMark = AGY_STATUS_MARKS[status.code] ?? '●'
      const stateText = status.code === 'gate'
        ? (status.unresolved > 0
            ? `${t('pillStateGate')} · ${fillTemplate(t('pillUnresolved'), { count: status.unresolved })}`
            : t('pillStateGate'))
        : status.code === 'live' ? t('pillStateLive')
          : status.code === 'ready' ? t('pillStateReady')
            : status.code === 'unknown' ? t('pillStateUnknown')
              : t('pillStateOff')
      const shortState = status.code === 'gate' ? t('pillStateGate')
        : status.code === 'live' ? t('pillStateLive')
          : status.code === 'ready' ? t('pillStateReady')
            : status.code === 'unknown' ? t('pillStateUnknown')
              : t('pillStateOff')
      const statusBits = []
      if (status.live) statusBits.push({ kind: 'live', label: t('orchLive') })
      if (hasOverride && active) statusBits.push({ kind: 'override', label: t('pillStateOverride') })
      if (status.gatePending) statusBits.push({ kind: 'gate', label: t('pillGatePending') })
      const gate = snapshot?.gate
      const sourceText = typeof state.activeSource === 'string' && state.activeSource.length > 0
        ? activeSourceLabel(state.activeSource, t)
        : undefined
      const gateText = status.code === 'unknown'
        ? `${t('orchGate')}: ${t('pillStateUnknown')}`
        : gate !== undefined && gate !== null
          ? gateSummaryLine(gate, t)
          : `${t('orchGate')}: ${t('pillGateNone')}`
      // No model ids in the capsule or its tooltip: the capsule only reports
      // collaboration state and its next click target.
      const tooltip = [
        t('pillStatusTitle'),
        stateText,
        sidebarReady ? t('orchOpenTitle') : t('pillOpenQuick'),
        `${t('overviewActivation')}: ${sourceText || '—'}`,
        gateText,
        ...statusBits.length === 0 ? [] : [`${t('pillStatus')}: ${statusBits.map(bit => bit.label).join(' · ')}`],
      ].join('\n')
      const changeActive = async (next) => {
        if (busy) return
        setBusy(true)
        try {
          await configStore.setActive(sessionId, next === true)
        } catch {
          // Leave the capsule in its current state; the next click retries.
        } finally {
          setBusy(false)
        }
      }
      const openQuickConfig = () => {
        configStore.openDialog(sessionId, `${placement}:${sessionId ?? ''}`)
      }
      const openDefault = () => {
        if (sidebarReady) configStore.openPanel(sessionId)
        else openQuickConfig()
      }
      const pillClass = `agy-pill agy-status-pill ${active ? 'agy-pill-on' : 'agy-pill-off'}`
      return h('div', {
        className: 'agy-pill-wrap',
        'data-placement': placement ?? 'header',
      }, [
        h('div', {
          className: 'agy-pill-group',
          'data-state': status.code,
          'data-active': active ? 'true' : 'false',
          'data-placement': placement ?? 'header',
          key: 'group',
        }, [
          h('button', {
            type: 'button',
            className: pillClass,
            title: tooltip,
            'aria-label': tooltip.replace(/\n/g, ' · '),
            'data-active': active ? 'true' : 'false',
            'data-state': status.code,
            'data-placement': placement ?? 'header',
            'data-live': status.live ? 'true' : 'false',
            'data-gate': status.gatePending ? 'true' : 'false',
            'data-override': hasOverride && active ? 'true' : 'false',
            key: 'pill',
            onClick: openDefault,
          }, [
            h('span', { className: 'agy-pill-state-mark', 'aria-hidden': true, key: 'mark' }, stateMark),
            h('span', { className: 'agy-pill-tag', key: 'tag' }, 'agy'),
            h('span', { className: 'agy-pill-state-label', key: 'label' }, shortState),
            status.code === 'gate' && status.unresolved > 0
              ? h('span', { className: 'agy-pill-count', 'data-count': status.unresolved, key: 'count' }, String(status.unresolved))
              : null,
          ]),
          h('button', {
            type: 'button',
            className: 'agy-status-toggle',
            role: 'switch',
            'aria-checked': active,
            'aria-label': t('pillSessionSwitch'),
            title: active ? t('pillDisableTitle') : t('pillEnableTitle'),
            'data-on': active ? 'true' : 'false',
            disabled: busy,
            key: 'toggle',
            onClick: () => { void changeActive(active !== true) },
          }, h(AgyIcon, { name: 'power', size: 14, className: 'agy-toggle-icon' })),
        ]),
      ])
    }

    /** Quick configuration dialog for routes, delegation budget, and behavior switches. */
    /**
     * A collapsed block of secondary quick-dialog controls. A native
     * details element keeps keyboard behaviour and its fields stay in the
     * DOM for form lookups even while visually folded away.
     */
    function QuickFold({ title, hint, className, children }) {
      return h('details', { className: className === undefined ? 'agy-quick-fold' : `agy-quick-fold ${className}` },
        h('summary', null,
          h('span', { className: 'agy-quick-fold-chev', 'aria-hidden': 'true' }, h(AgyIcon, { name: 'chevron', size: 12 })),
          h('span', { className: 'agy-quick-fold-title' }, title),
          hint === undefined || hint === null || hint === '' ? null : h('span', { className: 'agy-hint' }, hint),
        ),
        h('div', { className: 'agy-quick-fold-body' }, children),
      )
    }

    function QuickConfigDialogHost({ hostId, t }) {
      const ReactDOM = require('react-dom')
      useStoreVersion(configStore)
      const dialog = configStore.getDialog()
      const isOwner = dialog.open && (dialog.hostId === hostId || (dialog.hostId === undefined && hostId === 'sidebar-global'))
      const state = isOwner ? configStore.peek(dialog.sessionId) : undefined
      const doctor = configStore.getDoctor()

      // Register while mounted, so `openDialog` can hand the dialog to a
      // host that actually exists on this screen (a blank home session has
      // only the hero host, not the session header).
      useEffect(() => configStore.registerHost(hostId), [hostId])
      // A global write can drop this session's cache while the dialog is
      // open. Reload it instead of letting the dialog vanish.
      useEffect(() => {
        if (!isOwner || state !== undefined) return
        void configStore.load(dialog.sessionId, false)
      }, [isOwner, dialog.sessionId, state])

      // The write scope is explicit (UI-11): 'session' writes only this
      // session's override, 'global' writes the global defaults. A blank
      // session has no session config to override, so it starts on global.
      const sessionScopeAvailable = state !== undefined && state.isBlank !== true && state.rootId !== undefined
      const [draft, setDraft] = useState(undefined)
      const [baseline, setBaseline] = useState(undefined)
      const [scope, setScope] = useState(sessionScopeAvailable ? 'session' : 'global')
      const [confirmClose, setConfirmClose] = useState(false)
      const [confirmReset, setConfirmReset] = useState(false)
      const [saving, setSaving] = useState(false)
      const [err, setErr] = useState(undefined)
      const [refreshNote, setRefreshNote] = useState(undefined)
      const modalRef = useRef(undefined)

      // Dirty means the draft differs from the values the dialog was
      // rebased on — every editable field counts, not just the tier rows.
      const dirtyKeys = draft !== undefined && baseline !== undefined
        ? Object.keys(baseline).filter(key => draft[key] !== baseline[key])
        : []
      const dirty = dirtyKeys.length > 0

      // The store may refetch while the dialog is open (a preset switch, or
      // another surface writing). Rebasing the draft on that answer is what
      // keeps the controls showing what the task actually uses.
      const effectiveKey = state === undefined ? '' : JSON.stringify(state.effective)
      const activationKey = state === undefined
        ? ''
        : `${state.active === true}:${state.defaults?.activation?.enabledByDefault === true}`
      useEffect(() => {
        if (!isOwner) {
          // Closing resets the visit so a reopen never flashes the discarded
          // draft or a stale confirmation for one frame.
          setDraft(undefined)
          setBaseline(undefined)
          setConfirmClose(false)
          setConfirmReset(false)
          setErr(undefined)
          setRefreshNote(undefined)
          return
        }
        if (state === undefined) return
        const next = {
          active: state.active === true,
          enabledByDefault: state.defaults?.activation?.enabledByDefault === true,
          planModel: state.effective?.tiers?.plan?.model ?? '',
          planEffort: state.effective?.tiers?.plan?.effort ?? '',
          planEnabled: state.effective?.tiers?.plan?.enabled !== false,
          consultModel: state.effective?.tiers?.consult?.model ?? '',
          consultEffort: state.effective?.tiers?.consult?.effort ?? '',
          consultEnabled: state.effective?.tiers?.consult?.enabled !== false,
          reviewModel: state.effective?.tiers?.review?.model ?? '',
          reviewEffort: state.effective?.tiers?.review?.effort ?? '',
          reviewEnabled: state.effective?.tiers?.review?.enabled !== false,
          allow: state.effective?.delegation?.allow !== false,
          maxChildren: state.effective?.delegation?.maxChildren ?? 2,
          maxDepth: state.effective?.delegation?.maxDepth ?? 1,
          skipStartupQuestions: state.effective?.behavior?.skipStartupQuestions !== false,
          interruptOnUserMessage: state.effective?.behavior?.interruptOnUserMessage !== false,
        }
        setDraft(next)
        setBaseline(next)
        setScope(sessionScopeAvailable ? 'session' : 'global')
        setConfirmClose(false)
        setConfirmReset(false)
        setErr(undefined)
      }, [isOwner, state?.rootId, state?.isBlank, effectiveKey, activationKey])

      // Esc closes the dialog like every other modal — unless there are
      // unsaved edits: then it asks inline instead. Esc on a visible
      // confirmation cancels that confirmation, never the dialog.
      useEffect(() => {
        if (!isOwner) return undefined
        const onKey = (event) => {
          if (event.defaultPrevented === true) return
          if (event.key !== 'Escape') return
          if (confirmReset) { setConfirmReset(false); return }
          if (confirmClose && dirty) { setConfirmClose(false); return }
          if (dirty) { setConfirmClose(true); return }
          configStore.closeDialog()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [isOwner, dirty, confirmClose, confirmReset])
      // A confirmation only makes sense while the draft is still dirty:
      // undoing the edit dismisses it instead of leaving it armed.
      useEffect(() => {
        if (!dirty) setConfirmClose(false)
      }, [dirty])
      // A reset confirmation belongs to one session's override; switching
      // sessions or clearing the override disarms it.
      useEffect(() => {
        setConfirmReset(false)
      }, [isOwner, dialog.sessionId, state?.rootId, state?.session?.hasRoutes, state?.session?.hasBudget])
      // Move focus into the modal once a draft exists and hand it back when
      // the dialog closes. Keyboard users no longer land behind the overlay.
      useEffect(() => {
        if (!isOwner || draft === undefined) return undefined
        let previous
        try { previous = typeof document !== 'undefined' && document !== null ? document.activeElement : undefined } catch {}
        const handle = later(() => {
          try { modalRef.current?.focus?.({ preventScroll: true }) } catch {}
        }, 0)
        return () => {
          cancelLater(handle)
          try {
            if (previous !== undefined && previous !== null && previous !== document?.body && typeof previous.focus === 'function') previous.focus()
          } catch {}
        }
      }, [isOwner, dialog.sessionId, draft !== undefined])
      // UI-26: a seat click passes focusTier through openDialog; focus and
      // scroll to that tier's model input after the modal has mounted.
      useEffect(() => {
        if (!isOwner || draft === undefined) return undefined
        const focusTier = dialog.focusTier
        if (typeof focusTier !== 'string' || !TIERS.some(tier => tier.id === focusTier)) return undefined
        const handle = later(() => {
          try {
            const root = modalRef.current
            if (root === undefined || root === null || typeof root.querySelector !== 'function') return
            const input = root.querySelector(`[data-agy-field="${focusTier}-model"]`)
            if (input === null || input === undefined) return
            const details = typeof input.closest === 'function' ? input.closest('details') : undefined
            if (details !== undefined && details !== null) details.open = true
            input.scrollIntoView?.({ block: 'center' })
            input.focus?.()
          } catch {}
        }, 0)
        return () => cancelLater(handle)
      }, [isOwner, dialog.sessionId, dialog.focusTier, draft !== undefined])

      if (!isOwner || state === undefined || draft === undefined) return null
      const policyLine = repoPolicyLine(state.session?.repoPolicy, t)
      const isSessionScope = state.isBlank !== true && state.rootId !== undefined
      const writeScope = isSessionScope && scope === 'session' ? 'session' : 'global'
      const globalEditable = writeScope === 'global'
      const catalog = Array.isArray(state.catalog) ? state.catalog : []
      const hasOverride = isSessionScope && (state.session?.hasRoutes || state.session?.hasBudget)
      const activationSource = activeSourceLabel(state.activeSource, t)
      const requestClose = () => {
        if (dirty) {
          setConfirmReset(false)
          setConfirmClose(true)
        } else configStore.closeDialog()
      }
      const chooseScope = (next) => {
        if (next === 'session' && !isSessionScope) return
        setConfirmReset(false)
        if (next === 'session' && writeScope === 'global' && baseline !== undefined) {
          // Global activation policy is not part of a session save; leaving
          // global scope drops those edits instead of keeping a disabled
          // dirty draft around.
          setDraft(prev => ({
            ...prev,
            enabledByDefault: baseline.enabledByDefault,
          }))
        }
        setScope(next)
      }
      const formatDraftValue = (key, value) => {
        if (typeof value === 'boolean') return value ? t('quickValueOn') : t('quickValueOff')
        if (typeof value === 'number') return String(value)
        const text = String(value ?? '')
        if (text.length === 0) return t('quickValueEmpty')
        return text
      }
      const changeLabel = (key) => {
        if (key === 'active') return t('activeSessionOn')
        if (key === 'enabledByDefault') return t('activationGlobal')
        if (key === 'allow') return t('allowSubagents')
        if (key === 'maxChildren') return t('maxChildren')
        if (key === 'maxDepth') return t('maxDepth')
        if (key === 'skipStartupQuestions') return t('skipStartup')
        if (key === 'interruptOnUserMessage') return t('interruptOnMsg')
        for (const tier of TIERS) {
          if (key === `${tier.id}Enabled`) return `${t(tier.labelKey)} ${t('tierEnabledLabel')}`
          if (key === `${tier.id}Model`) return `${t(tier.labelKey)} ${t('model')}`
          if (key === `${tier.id}Effort`) return `${t(tier.labelKey)} ${t('effort')}`
        }
        return key
      }
      const fieldIdFor = (key) => {
        if (key === 'active') return 'active'
        if (key === 'enabledByDefault') return 'activation-enabledByDefault'
        if (key === 'allow') return 'delegation-allow'
        if (key === 'maxChildren') return 'delegation-maxChildren'
        if (key === 'maxDepth') return 'delegation-maxDepth'
        if (key === 'skipStartupQuestions') return 'behavior-skipStartup'
        if (key === 'interruptOnUserMessage') return 'behavior-interrupt'
        for (const tier of TIERS) {
          if (key === `${tier.id}Enabled`) return `${tier.id}-enabled`
          if (key === `${tier.id}Model`) return `${tier.id}-model`
          if (key === `${tier.id}Effort`) return `${tier.id}-effort`
        }
        return key
      }
      const tierIdFor = (key) => {
        for (const tier of TIERS) {
          if (key === `${tier.id}Enabled` || key === `${tier.id}Model` || key === `${tier.id}Effort`) return tier.id
        }
        return undefined
      }
      // UI-25: one preview line per dirty field, so the list and the
      // "N changes" counter can never disagree.
      const draftChanges = dirtyKeys.map(key => ({
        id: fieldIdFor(key),
        key,
        tierId: tierIdFor(key),
        text: fillTemplate(t('quickChangeLine'), {
          label: changeLabel(key),
          from: formatDraftValue(key, baseline?.[key]),
          to: formatDraftValue(key, draft?.[key]),
        }),
      }))
      const onSave = async () => {
        // UI-25: a clean session-scope save would write an unnecessary
        // session override; block it in the handler as well as the button.
        if (saving || (writeScope === 'session' && !dirty)) return
        setConfirmClose(false)
        setConfirmReset(false)
        setSaving(true)
        setErr(undefined)
        try {
          const payload = {
            sessionId: dialog.sessionId,
            scope: writeScope,
            alsoSaveDefault: writeScope === 'global',
            tiers: {
              plan: { model: draft.planModel, effort: draft.planEffort, enabled: draft.planEnabled },
              consult: { model: draft.consultModel, effort: draft.consultEffort, enabled: draft.consultEnabled },
              review: { model: draft.reviewModel, effort: draft.reviewEffort, enabled: draft.reviewEnabled },
            },
            delegation: {
              allow: draft.allow,
              maxChildren: draft.maxChildren,
              maxDepth: draft.maxDepth,
            },
            behavior: {
              skipStartupQuestions: draft.skipStartupQuestions,
              interruptOnUserMessage: draft.interruptOnUserMessage,
            },
          }
          // Only write the session override when the toggle actually
          // changed, so saving routes does not pin a session that was
          // merely following the default policy.
          if (state.rootId !== undefined && draft.active !== (state.active === true)) {
            payload.sessionActive = draft.active
          }
          // Default activation policy belongs to the global scope only
          // (it used to ride along with the "also save as global default" checkbox).
          if (writeScope === 'global') {
            payload.activation = {
              enabledByDefault: draft.enabledByDefault === true,
            }
          }
          await configStore.save(payload)
          configStore.closeDialog()
        } catch {
          setErr(t('saveFailed'))
        } finally {
          setSaving(false)
        }
      }

      const onReset = async () => {
        setSaving(true)
        setErr(undefined)
        try {
          await configStore.save({ sessionId: dialog.sessionId, scope: 'session', clearSession: true })
          configStore.closeDialog()
        } catch {
          setErr(t('saveFailed'))
        } finally {
          setSaving(false)
        }
      }

      const onRefreshModels = async () => {
        setSaving(true)
        setErr(undefined)
        setRefreshNote(undefined)
        try {
          const data = await configStore.save({ sessionId: dialog.sessionId, refreshModels: true })
          const result = data?.refreshModels
          if (result?.refreshed === false) {
            const reason = typeof result.reason === 'string' && result.reason.length > 0 ? result.reason : undefined
            setErr(reason === undefined ? t('modelsRefreshFailed') : `${t('modelsRefreshFailed')}: ${reason}`)
            setRefreshNote(undefined)
          } else {
            setErr(undefined)
            setRefreshNote(result?.refreshed === true ? t('modelsRefreshed') : undefined)
          }
        } catch (error) {
          const reason = String(error?.message ?? error ?? '')
          setErr(reason.length > 0 && reason !== 'undefined'
            ? `${t('modelsRefreshFailed')}: ${reason}`
            : t('modelsRefreshFailed'))
          setRefreshNote(undefined)
        } finally {
          setSaving(false)
        }
      }

      const revertDraft = () => {
        if (baseline === undefined) return
        setDraft({ ...baseline })
        setErr(undefined)
        setConfirmClose(false)
      }

      const focusDraftField = (fieldId) => {
        try {
          const root = modalRef.current
          if (root === undefined || root === null || typeof root.querySelector !== 'function') return
          let target = root.querySelector(`[data-agy-field="${fieldId}"]`)
          if (target === null || target === undefined) return
          // UI-30: the wide-contained effort control hides its native
          // select, so a diff-line jump lands on the matching segment.
          if (typeof fieldId === 'string' && fieldId.endsWith('-effort') && typeof target.closest === 'function') {
            const control = target.closest('.agy-effort-control')
            const segments = control === null || control === undefined || typeof control.querySelector !== 'function'
              ? undefined
              : control.querySelector('.agy-effort-segments')
            if (segments !== null && segments !== undefined && typeof getComputedStyle === 'function'
              && getComputedStyle(segments).display !== 'none') {
              const active = control.querySelector('.agy-effort-segment[aria-pressed="true"]')
              const fallback = typeof segments.querySelector === 'function' ? segments.querySelector('.agy-effort-segment') : undefined
              target = active ?? fallback ?? target
            }
          }
          let details = typeof target.closest === 'function' ? target.closest('details') : undefined
          if (details === undefined || details === null) {
            let node = target.parentElement
            while (node !== null && node !== undefined) {
              if (String(node.tagName ?? '').toLowerCase() === 'details') { details = node; break }
              node = node.parentElement
            }
          }
          if (details !== undefined && details !== null) details.open = true
          target.scrollIntoView?.({ block: 'center' })
          target.focus?.()
        } catch {}
      }

      const onModalKeyDown = (event) => {
        if (event === undefined || event === null) return
        if (event.key === 'Enter' && (event.metaKey === true || event.ctrlKey === true)) {
          event.preventDefault?.()
          if (!saving && !(writeScope === 'session' && !dirty)) void onSave()
          return
        }
        if (event.key !== 'Tab') return
        const root = event.currentTarget
        if (root === undefined || root === null || typeof root.querySelectorAll !== 'function') return
        const list = [...root.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
          .filter(node => node?.getAttribute?.('aria-hidden') !== 'true')
        if (list.length === 0) { event.preventDefault?.(); return }
        const first = list[0]
        const last = list[list.length - 1]
        let active
        try { active = typeof document !== 'undefined' && document !== null ? document.activeElement : undefined } catch {}
        if (event.shiftKey === true && (active === first || active === root || !list.includes(active))) {
          event.preventDefault?.()
          last.focus?.()
        } else if (event.shiftKey !== true && (active === last || !list.includes(active))) {
          event.preventDefault?.()
          first.focus?.()
        }
      }

      return ReactDOM.createPortal(
        h('div', {
          className: 'agy-overlay',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'agy-quick-title',
          'aria-describedby': 'agy-quick-description',
          onClick: (event) => { if (event.target === event.currentTarget) requestClose() },
        },
          h('div', {
            className: 'agy-modal agy-quick-modal',
            ref: modalRef,
            tabIndex: -1,
            onKeyDown: onModalKeyDown,
          },
            h('button', {
              type: 'button',
              className: 'agy-close',
              'aria-label': t('close'),
              onClick: requestClose,
            }, h(AgyIcon, { name: 'close', size: 16 })),
            h('div', { className: 'agy-quick-head' },
              h('span', { className: 'agy-quick-dialog-head' },
                h('span', { className: 'agy-quick-head-icon', 'aria-hidden': 'true' }, h(AgyIcon, { name: 'spark', size: 15 })),
                h('span', { className: 'agy-quick-head-copy' },
                  h(Eyebrow, { text: t('quickEyebrow') }),
                  h('span', { className: 'agy-quick-title', id: 'agy-quick-title' }, t('quickTitle')),
                ),
              ),
            ),
            h('div', { className: 'agy-quick-scope-bar', key: 'scope' },
              h('div', { className: 'agy-quick-scope-row' },
                h('span', { className: 'agy-row-label' }, t('quickScopeTitle')),
                h('div', {
                  className: 'agy-quick-scope',
                  role: 'group',
                  'aria-label': t('quickScopeTitle'),
                  'data-scope': writeScope,
                },
                  h('button', {
                    type: 'button',
                    className: 'agy-scope-option',
                    'data-scope': 'session',
                    'aria-pressed': writeScope === 'session',
                    disabled: saving || !isSessionScope,
                    onClick: () => chooseScope('session'),
                  }, t('quickScopeSession')),
                  h('button', {
                    type: 'button',
                    className: 'agy-scope-option',
                    'data-scope': 'global',
                    'aria-pressed': writeScope === 'global',
                    disabled: saving,
                    onClick: () => chooseScope('global'),
                  }, t('quickScopeGlobal')),
                ),
              ),
              h('span', { className: 'agy-hint agy-quick-scope-hint', id: 'agy-quick-description' }, isSessionScope ? t('quickScopeHint') : t('quickScopeBlankHint')),
            ),
            h('div', { className: 'agy-quick-sec', key: 'activation' },
              h('span', { className: 'agy-row-label' }, t('activeTitle')),
              state.rootId !== undefined
                ? h('label', { className: 'agy-check agy-switch' },
                    h('input', {
                      type: 'checkbox',
                      role: 'switch',
                      className: 'agy-activation-session',
                      'data-agy-field': 'active',
                      checked: draft.active === true,
                      onChange: (event) => setDraft(prev => ({ ...prev, active: event.target.checked })),
                    }),
                    h('span', null, t('activeSessionOn')),
                  )
                : null,
              activationSource !== ''
                ? h('span', { className: 'agy-hint agy-quick-source' }, `${t('overviewActivation')}: ${activationSource}`)
                : null,
              state.rootId !== undefined && state.session?.activeOverride !== null && state.session?.activeOverride !== undefined
                ? h('button', {
                    type: 'button',
                    className: 'agy-btn',
                    disabled: saving,
                    onClick: async () => {
                      setSaving(true)
                      setErr(undefined)
                      try {
                        await configStore.save({ sessionId: dialog.sessionId, scope: 'session', clearActive: true })
                      } catch {
                        setErr(t('saveFailed'))
                      } finally {
                        setSaving(false)
                      }
                    },
                  }, t('activeClearOverride'))
                : null,
              state.rootId !== undefined ? h('span', { className: 'agy-hint' }, t('activeSessionHint')) : null,
              h(QuickFold, {
                key: 'global-defaults',
                className: 'agy-quick-global-defaults',
                title: t('activationTitle'),
                hint: draft.enabledByDefault === true ? t('quickGlobalOn') : t('quickGlobalOff'),
                children: [
                h('span', { className: 'agy-hint', key: 'hint' }, t('activationHint')),
                writeScope === 'session'
                  ? h('button', {
                      type: 'button',
                      className: 'agy-btn agy-btn-sm agy-quick-switch-global',
                      key: 'switch-global',
                      onClick: () => chooseScope('global'),
                    }, t('quickSwitchGlobal'))
                  : null,
                h('label', { className: 'agy-check agy-switch', key: 'toggle' },
                  h('input', {
                    type: 'checkbox',
                    role: 'switch',
                    className: 'agy-activation-global',
                    'data-agy-field': 'activation-enabledByDefault',
                    checked: draft.enabledByDefault === true,
                    disabled: !globalEditable,
                    onChange: (event) => setDraft(prev => ({ ...prev, enabledByDefault: event.target.checked })),
                  }),
                  h('span', null, t('activationGlobal')),
                ),
                !globalEditable
                  ? h('span', { className: 'agy-hint', key: 'scope' }, t('activationScopeHint'))
                  : null,
                ],
              }),
            ),
            doctor.loading === true || doctor.report !== undefined || doctor.error !== undefined
              ? h('div', { className: 'agy-quick-sec', key: 'doctor' },
                  h('span', { className: 'agy-hint' }, doctor.loading === true ? t('doctorRunning') : t('doctorTitle')),
                  doctor.report === undefined
                    ? null
                    : h(DoctorReport, { report: doctor.report, t }),
                  doctor.error === undefined
                    ? null
                    : h('span', { className: 'agy-note agy-note-err' }, `${t('doctorFailed')}: ${doctor.error}`),
                )
              : null,
            draftChanges.length === 0
              ? null
              : h('div', { className: 'agy-quick-save-preview', key: 'save-preview' },
                  h('span', { className: 'agy-hint' }, t('quickSaveChanges')),
                  draftChanges.map(change => h('button', {
                    key: change.key,
                    type: 'button',
                    className: 'agy-quick-diff-line',
                    'data-field': change.id,
                    'data-key': change.key,
                    ...(change.tierId === undefined ? {} : { 'data-tier': change.tierId }),
                    title: t('quickSaveChanges'),
                    onClick: () => focusDraftField(change.id),
                  }, change.text)),
                ),
            h('div', { className: 'agy-quick-sec' },
              h('span', { className: 'agy-quick-section-title' }, t('quickRoutesTitle')),
              ...TIERS.map(tier => {
                const tierOn = draft[`${tier.id}Enabled`] !== false
                const tierModel = draft[`${tier.id}Model`] ?? ''
                const suffix = modelEffortSuffix(tierModel)
                const suffixLocked = suffix !== undefined
                return h('div', {
                  key: tier.id,
                  className: 'agy-quick-tier',
                  'data-tier': tier.id,
                  'data-focused': dialog.focusTier === tier.id ? 'true' : 'false',
                },
                  h('label', { className: 'agy-quick-tier-label agy-switch agy-switch-inline' },
                    h('input', {
                      type: 'checkbox',
                      role: 'switch',
                      className: 'agy-tier-toggle',
                      'data-agy-field': `${tier.id}-enabled`,
                      checked: tierOn,
                      onChange: (event) => setDraft(prev => ({ ...prev, [`${tier.id}Enabled`]: event.target.checked })),
                    }),
                    h('span', { className: 'agy-row-label' }, t(tier.labelKey)),
                  ),
                  h(ModelCombobox, {
                    id: `agy-quick-${tier.id}-model`,
                    ariaLabel: `${t(tier.labelKey)} ${t('model')}`,
                    value: tierModel,
                    selectedValue: tierModel,
                    catalog,
                    disabled: !tierOn,
                    placeholder: t('modelPlaceholder'),
                    t,
                    fieldId: `${tier.id}-model`,
                    listId: `agy-quick-models-${tier.id}`,
                    optionIdPrefix: `agy-quick-model-${tier.id}`,
                    allowClear: true,
                    onChange: (next) => setDraft(prev => ({ ...prev, [`${tier.id}Model`]: next })),
                  }),
                  h('div', { className: 'agy-quick-effort-field', key: 'effort' }, [
                    suffixLocked
                      ? h(EffortFixed, {
                          key: 'fixed',
                          ariaLabel: `${t(tier.labelKey)} ${t('effort')}`,
                          effort: suffix,
                          disabled: !tierOn,
                          t,
                        })
                      : h(EffortControl, {
                          key: 'control',
                          ariaLabel: `${t(tier.labelKey)} ${t('effort')}`,
                          fieldId: `${tier.id}-effort`,
                          value: draft[`${tier.id}Effort`],
                          disabled: !tierOn,
                          t,
                          onChange: (next) => setDraft(prev => ({ ...prev, [`${tier.id}Effort`]: next })),
                        }),
                  ]),
                )
              }),
              h('div', { className: 'agy-actions' },
                h('button', { type: 'button', className: 'agy-btn', disabled: saving, onClick: onRefreshModels }, t('listModels')),
              ),
            ),
            h(QuickFold, {
              key: 'advanced',
              className: 'agy-quick-advanced',
              title: t('quickAdvancedTitle'),
              hint: t('quickAdvancedHint'),
              children: [
            h('div', { className: 'agy-quick-sec', key: 'delegation' },
              h('label', { className: 'agy-check agy-switch' },
                h('input', {
                  type: 'checkbox',
                  role: 'switch',
                  'data-agy-field': 'delegation-allow',
                  checked: draft.allow,
                  onChange: (event) => setDraft(prev => ({ ...prev, allow: event.target.checked })),
                }),
                h('span', null, t('allowSubagents')),
              ),
              h('div', { className: 'agy-grid-2' },
                h('div', { className: 'agy-field' },
                  h('label', { className: 'agy-hint', htmlFor: 'agy-quick-delegation-maxChildren' }, t('maxChildren')),
                  h('input', {
                    id: 'agy-quick-delegation-maxChildren',
                    className: 'agy-input',
                    type: 'number',
                    'data-agy-field': 'delegation-maxChildren',
                    min: 0,
                    max: 16,
                    disabled: !draft.allow,
                    value: draft.maxChildren,
                    onChange: (event) => {
                      const v = Number.parseInt(event.target.value, 10)
                      if (Number.isFinite(v)) setDraft(prev => ({ ...prev, maxChildren: Math.max(0, Math.min(16, v)) }))
                    },
                  }),
                ),
                h('div', { className: 'agy-field' },
                  h('label', { className: 'agy-hint', htmlFor: 'agy-quick-delegation-maxDepth' }, t('maxDepth')),
                  h('input', {
                    id: 'agy-quick-delegation-maxDepth',
                    className: 'agy-input',
                    type: 'number',
                    'data-agy-field': 'delegation-maxDepth',
                    min: 0,
                    max: 8,
                    disabled: !draft.allow,
                    value: draft.maxDepth,
                    onChange: (event) => {
                      const v = Number.parseInt(event.target.value, 10)
                      if (Number.isFinite(v)) setDraft(prev => ({ ...prev, maxDepth: Math.max(0, Math.min(8, v)) }))
                    },
                  }),
                ),
              ),
            ),
            h('div', { className: 'agy-quick-sec', key: 'behavior' },
              h('div', { className: 'agy-quick-sec-head', key: 'head' }, [
                h('span', { className: 'agy-row-label', key: 'title' }, t('behaviorTitle')),
                h('span', { className: 'agy-scope-badge', key: 'badge', title: t('behaviorGlobalHint') }, t('quickGlobalBadge')),
              ]),
              h('label', { className: 'agy-check agy-switch' },
                h('input', {
                  type: 'checkbox',
                  role: 'switch',
                  'data-agy-field': 'behavior-skipStartup',
                  checked: draft.skipStartupQuestions,
                  onChange: (event) => setDraft(prev => ({ ...prev, skipStartupQuestions: event.target.checked })),
                }),
                h('span', null, t('skipStartup')),
              ),
              h('label', { className: 'agy-check agy-switch' },
                h('input', {
                  type: 'checkbox',
                  role: 'switch',
                  'data-agy-field': 'behavior-interrupt',
                  checked: draft.interruptOnUserMessage,
                  onChange: (event) => setDraft(prev => ({ ...prev, interruptOnUserMessage: event.target.checked })),
                }),
                h('span', null, t('interruptOnMsg')),
              ),
              h('span', { className: 'agy-hint' }, t('behaviorGlobalHint')),
            ),
              ],
            }),
            policyLine === undefined
              ? null
              : h('div', { className: 'agy-quick-repo-policy', 'data-status': policyLine.status, key: 'repo-policy' }, [
                  h('span', { className: 'agy-hint agy-quick-repo-policy-text', key: 'text' }, policyLine.text),
                  policyLine.warning === undefined
                    ? null
                    : h('span', { className: 'agy-hint agy-quick-repo-policy-warn', key: 'warn' }, policyLine.warning),
                ]),
            err ? h('div', { className: 'agy-note agy-note-err', role: 'alert' }, err) : null,
            refreshNote === undefined
              ? null
              : h('div', { className: 'agy-note agy-quick-refresh-note', role: 'status' }, refreshNote),
            h('div', { className: 'agy-quick-foot' },
              confirmClose && dirty
                ? h('div', { className: 'agy-quick-confirm', role: 'group', 'aria-labelledby': 'agy-quick-confirm-text', key: 'confirm' },
                    h('span', { className: 'agy-quick-confirm-text', id: 'agy-quick-confirm-text', role: 'alert' }, t('quickDiscardConfirm')),
                    h('div', { className: 'agy-actions' },
                      h('button', {
                        type: 'button',
                        className: 'agy-btn agy-quick-confirm-cancel',
                        onClick: () => setConfirmClose(false),
                      }, t('quickKeepEditing')),
                      h('button', {
                        type: 'button',
                        className: 'agy-btn agy-btn-danger agy-quick-confirm-discard',
                        onClick: () => configStore.closeDialog(),
                      }, t('quickDiscard')),
                    ),
                  )
                : null,
              confirmReset && hasOverride
                ? h('div', { className: 'agy-quick-confirm agy-quick-reset-confirm', role: 'group', 'aria-labelledby': 'agy-quick-reset-confirm-text', key: 'reset-confirm' },
                    h('span', { className: 'agy-quick-confirm-text', id: 'agy-quick-reset-confirm-text', role: 'alert' }, t('quickResetConfirm')),
                    h('div', { className: 'agy-actions' },
                      h('button', {
                        type: 'button',
                        className: 'agy-btn agy-quick-reset-cancel',
                        disabled: saving,
                        onClick: () => setConfirmReset(false),
                      }, t('orchCancel')),
                      h('button', {
                        type: 'button',
                        className: 'agy-btn agy-btn-danger agy-quick-reset-confirm-action',
                        disabled: saving,
                        onClick: () => { setConfirmReset(false); void onReset() },
                      }, t('quickResetConfirmAction')),
                    ),
                  )
                : null,
              h('div', { className: 'agy-quick-foot-info' },
                dirty
                  ? h('span', { className: 'agy-quick-dirty', role: 'status' }, t('quickDirty'))
                  : null,
                dirty
                  ? h('span', { className: 'agy-quick-dirty-count' }, fillTemplate(t('quickDirtyCount'), { count: dirtyKeys.length }))
                  : null,
                dirty
                  ? h('button', {
                      type: 'button',
                      className: 'agy-btn agy-btn-sm agy-quick-revert',
                      disabled: saving,
                      onClick: revertDraft,
                    }, t('quickRevertAll'))
                  : null,
              ),
              hasOverride
                ? h('div', { className: 'agy-quick-foot-danger', key: 'danger' },
                    h('button', {
                      type: 'button',
                      className: 'agy-btn agy-btn-sm agy-btn-danger agy-quick-reset',
                      disabled: saving,
                      onClick: () => { setConfirmClose(false); setConfirmReset(true) },
                    }, t('quickResetSession')),
                  )
                : null,
              h('div', { className: 'agy-actions agy-quick-foot-actions' },
                h('span', { className: 'agy-quick-shortcut', title: t('quickShortcutSave') }, t('quickShortcutSave')),
                h('button', {
                  type: 'button',
                  className: 'agy-btn agy-btn-primary agy-quick-save',
                  disabled: saving || (writeScope === 'session' && !dirty),
                  title: writeScope === 'session' && !dirty ? t('quickNoChanges') : t('quickShortcutSave'),
                  'aria-keyshortcuts': 'Control+Enter Meta+Enter',
                  onClick: onSave,
                }, saving ? t('saving') : (writeScope === 'session' && !dirty ? t('quickNoChanges') : t('quickSave'))),
              ),
            ),
          ),
        ),
        document.body,
      )
    }

    export { AgyStatusPill, QuickConfigDialogHost, QuickFold }
