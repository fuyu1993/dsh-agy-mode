    import { AgyIcon, Eyebrow, h, useEffect, useRef, useState } from './ui.js'
    import { SCENE_PRESETS, TIERS } from './constants.js'
    import { activeSourceLabel, compactSceneSummary, fillTemplate, gateSummaryLine, modelEffortSuffix, nextPopoverFocusIndex, popoverPosition, presetLabel, presetMatchesTiers, repoPolicyLine, sceneTierPayload, shortModel } from './formatters.js'
    import { cancelLater, configStore, later, useConfigState, useStoreVersion } from './store.js'
    import { useOrchestrationSnapshot } from './snapshot-hub.js'
    import { DoctorReport, EffortControl, ModelCombobox } from './settings.js'

    /** Compact status/config pill rendered in hero options and session header. */
    function QuickConfigPill({ sessionId, placement, t }) {
      const state = useConfigState(sessionId)
      const [busy, setBusy] = useState(false)
      const [open, setOpen] = useState(false)
      const [justEnabled, setJustEnabled] = useState(false)
      const [popoverStyle, setPopoverStyle] = useState(undefined)
      const wrapRef = useRef(undefined)
      const pillRef = useRef(undefined)
      const popoverRef = useRef(undefined)
      const flashRef = useRef(undefined)
      // UI-10: read the shared per-session snapshot channel passively. The
      // capsule never starts a poll of its own (request count unchanged); it
      // shows running / gate state whenever a panel or a running tool card is
      // already keeping that channel alive, and keeps the last known state.
      const snapshotState = useOrchestrationSnapshot(state?.active === true ? sessionId : undefined, false)
      useEffect(() => {
        setOpen(false)
        setJustEnabled(false)
      }, [sessionId])
      useEffect(() => {
        if (state?.active !== true) setOpen(false)
      }, [state?.active])
      // UI-28: outside click and Escape close the light popover; Escape
      // returns focus to the capsule so keyboard users never lose place.
      useEffect(() => {
        if (!open) return undefined
        const doc = typeof document !== 'undefined' ? document : undefined
        const onPointer = (event) => {
          const root = wrapRef.current
          try {
            if (root !== undefined && root !== null && typeof root.contains === 'function' && root.contains(event?.target)) return
          } catch {}
          setOpen(false)
        }
        const onKey = (event) => {
          if (event?.key !== 'Escape') return
          event.preventDefault?.()
          setOpen(false)
          try { pillRef.current?.focus?.({ preventScroll: true }) } catch {}
        }
        doc?.addEventListener?.('mousedown', onPointer)
        doc?.addEventListener?.('keydown', onKey)
        return () => {
          doc?.removeEventListener?.('mousedown', onPointer)
          doc?.removeEventListener?.('keydown', onKey)
        }
      }, [open])
      // Move focus to the popover container when it opens; arrow keys then
      // walk its controls and Tab follows normal browser focus order.
      useEffect(() => {
        if (!open) return undefined
        const handle = later(() => {
          try { popoverRef.current?.focus?.({ preventScroll: true }) } catch {}
        }, 0)
        return () => cancelLater(handle)
      }, [open])
      // Clamp the popover inside the viewport when the browser exposes
      // geometry (home hero and session header can sit at either edge).
      useEffect(() => {
        if (!open) {
          setPopoverStyle(undefined)
          return
        }
        const pill = pillRef.current
        const width = typeof window !== 'undefined' && window !== null && typeof window.innerWidth === 'number' ? window.innerWidth : undefined
        const height = typeof window !== 'undefined' && window !== null && typeof window.innerHeight === 'number' ? window.innerHeight : undefined
        if (pill === undefined || pill === null || typeof pill.getBoundingClientRect !== 'function' || width === undefined || height === undefined) return
        try {
          const rect = pill.getBoundingClientRect()
          const measured = popoverRef.current !== undefined && popoverRef.current !== null
            && typeof popoverRef.current.offsetHeight === 'number'
            ? popoverRef.current.offsetHeight
            : 360
          setPopoverStyle(popoverPosition(rect, { width, height }, measured))
        } catch {}
      }, [open])
      useEffect(() => () => {
        if (flashRef.current !== undefined) cancelLater(flashRef.current)
      }, [])
      if (state === undefined) return null
      if (state.active !== true) {
        // ARCH-06: every host mode shows the capsule. Inactive is a quiet
        // grey toggle; one click turns collaboration on for this session.
        const enable = async () => {
          if (busy) return
          setBusy(true)
          try {
            await configStore.setActive(sessionId, true)
            setJustEnabled(true)
            if (flashRef.current !== undefined) cancelLater(flashRef.current)
            flashRef.current = later(() => {
              flashRef.current = undefined
              setJustEnabled(false)
            }, 1500)
          } catch {
            // Leave the capsule in its off state; the next render retries.
          } finally {
            setBusy(false)
          }
        }
        return h('div', {
          className: 'agy-pill-wrap',
          'data-placement': placement ?? 'header',
          ref: wrapRef,
        }, [
          h('button', {
            type: 'button',
            className: 'agy-pill agy-pill-off',
            title: t('pillEnableTitle'),
            'aria-pressed': false,
            'data-active': 'false',
            'data-placement': placement ?? 'header',
            disabled: busy,
            ref: pillRef,
            key: 'pill',
            onClick: enable,
          },
            h('span', { className: 'agy-pill-tag', key: 'tag' }, 'agy'),
            h('span', { className: 'agy-pill-sub', key: 'sub' }, `· ${busy ? t('pillEnabling') : t('pillOff')}`),
          ),
          justEnabled
            ? h('span', { className: 'agy-pill-flash', role: 'status', key: 'flash' }, t('pillEnabledFeedback'))
            : null,
        ])
      }
      // The pill names the first runnable tier; a switched-off plan must
      // not keep advertising itself as the route.
      const tiers = state.effective?.tiers ?? {}
      const plan = tiers.plan ?? {}
      const firstOn = ['plan', 'consult', 'review']
        .map(id => tiers[id] ?? {})
        .find(tier => tier.enabled !== false)
      const pillModel = firstOn?.model ?? plan.model
      const allOff = firstOn === undefined
      const del = state.effective?.delegation ?? { allow: true, maxChildren: 2 }
      const hasOverride = !state.isBlank && (state.session?.hasRoutes || state.session?.hasBudget)
      const subText = del.allow
        ? `${t('quickSubagentsOn')}×${del.maxChildren ?? 2}`
        : t('quickSubagentsOff')
      // UI-10: running / gate-pending / session-override states can stack.
      const snapshot = snapshotState.current ? snapshotState.snapshot : undefined
      const live = snapshot?.live?.status === 'running'
      const gate = snapshot?.gate
      const gateState = typeof gate?.state === 'string' ? gate.state : undefined
      const gatePending = gate !== undefined && gate !== null && (
        gateState === 'dirty' || gateState === 'fail' || gateState === 'stalled'
        || gateState === 'stale' || gateState === 'reviewing'
        || (Array.isArray(gate.unresolved) && gate.unresolved.length > 0)
      )
      const dots = []
      if (hasOverride) {
        dots.push(h('span', { className: 'agy-pill-dot', 'data-kind': 'override', 'aria-hidden': true, key: 'override' }))
      }
      if (live) {
        dots.push(h('span', { className: 'agy-pill-dot agy-pill-dot-live', 'data-kind': 'live', 'aria-hidden': true, key: 'live' }))
      }
      if (gatePending) {
        dots.push(h('span', { className: 'agy-pill-dot agy-pill-dot-gate', 'data-kind': 'gate', 'aria-hidden': true, key: 'gate' }))
      }
      // The hover title summarizes the three tier routes, the activation
      // source, the gate state and the stacked capsule states.
      const routeLines = [
        ['tierPlan', tiers.plan ?? {}],
        ['tierConsult', tiers.consult ?? {}],
        ['tierReview', tiers.review ?? {}],
      ].map(([labelKey, tier]) => {
        const modelText = typeof tier.model === 'string' && tier.model.length > 0 ? tier.model : t('orchNoModel')
        const effortText = typeof tier.effort === 'string' && tier.effort.length > 0 ? ` · ${tier.effort}` : ''
        const offText = tier.enabled === false ? ` (${t('orchSeatDisabled')})` : ''
        return `${t(labelKey)}: ${modelText}${effortText}${offText}`
      })
      const sourceText = typeof state.activeSource === 'string' && state.activeSource.length > 0
        ? activeSourceLabel(state.activeSource, t)
        : undefined
      const gateText = gate !== undefined && gate !== null
        ? gateSummaryLine(gate, t)
        : `${t('orchGate')}: ${t('pillGateNone')}`
      const statusBits = []
      if (live) statusBits.push(t('orchLive'))
      if (hasOverride) statusBits.push(t('pillStateOverride'))
      if (gatePending) statusBits.push(t('pillGatePending'))
      const tooltip = [
        t('quickTitle'),
        ...routeLines,
        `${t('overviewActivation')}: ${sourceText || '—'}`,
        gateText,
        ...statusBits.length === 0 ? [] : [`${t('pillStatus')}: ${statusBits.join(' · ')}`],
      ].join('\n')
      const scenePresets = Array.isArray(state.presets) && state.presets.length > 0
        ? state.presets
        : SCENE_PRESETS
      const applyScene = async (preset) => {
        if (busy) return
        setBusy(true)
        try {
          const payloadTiers = sceneTierPayload(preset)
          if (Object.keys(payloadTiers).length === 0) return
          const scopeKind = state.isBlank === false ? 'session' : 'global'
          await configStore.save({ sessionId, scope: scopeKind, tiers: payloadTiers })
          setOpen(false)
        } catch {
          // Keep the popover open so the user can retry.
        } finally {
          setBusy(false)
        }
      }
      const toggleActive = async (next) => {
        if (busy) return
        setBusy(true)
        try {
          await configStore.setActive(sessionId, next === true)
          if (next !== true) setOpen(false)
        } catch {
          // Keep the popover open on failure.
        } finally {
          setBusy(false)
        }
      }
      const openQuickConfig = () => {
        setOpen(false)
        configStore.openDialog(sessionId, `${placement}:${sessionId ?? ''}`)
      }
      const openOrchestration = () => {
        setOpen(false)
        configStore.openPanel(sessionId)
      }
      const onPopoverKeyDown = (event) => {
        if (event === undefined || event === null) return
        if (event.key === 'Escape') {
          event.preventDefault?.()
          event.stopPropagation?.()
          setOpen(false)
          try { pillRef.current?.focus?.({ preventScroll: true }) } catch {}
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        const root = popoverRef.current
        if (root === undefined || root === null || typeof root.querySelectorAll !== 'function') return
        const list = [...root.querySelectorAll('[data-pill-item]')].filter(node => node?.disabled !== true)
        if (list.length === 0) return
        event.preventDefault?.()
        let active
        try { active = typeof document !== 'undefined' && document !== null ? document.activeElement : undefined } catch {}
        const at = list.indexOf(active)
        const nextIndex = nextPopoverFocusIndex(event.key, at, list.length)
        if (nextIndex < 0) return
        list[nextIndex]?.focus?.()
      }
      const legend = [
        { kind: 'override', label: t('pillStateOverride'), on: hasOverride },
        { kind: 'live', label: t('orchLive'), on: live },
        { kind: 'gate', label: t('pillGatePending'), on: gatePending },
      ]
      const sidebarReady = configStore.sidebarReady() === true
      return h('div', {
        className: 'agy-pill-wrap',
        'data-placement': placement ?? 'header',
        ref: wrapRef,
      }, [
        h('button', {
          type: 'button',
          className: 'agy-pill agy-pill-on',
          title: tooltip,
          'aria-label': tooltip.replace(/\n/g, ' · '),
          'aria-pressed': true,
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          'data-active': 'true',
          'data-placement': placement ?? 'header',
          'data-live': live ? 'true' : 'false',
          'data-gate': gatePending ? 'true' : 'false',
          'data-override': hasOverride ? 'true' : 'false',
          ref: pillRef,
          key: 'pill',
          onClick: () => setOpen(value => value !== true),
        },
          dots.length === 0 ? null : h('span', { className: 'agy-pill-dots', key: 'dots' }, dots),
          h('span', { className: 'agy-pill-tag', key: 'tag' }, 'agy'),
          h('span', { className: 'agy-pill-model', key: 'model' }, allOff ? t('orchSeatDisabled') : shortModel(pillModel)),
          h('span', { className: 'agy-pill-sub', key: 'sub' }, `· ${subText}`),
        ),
        justEnabled
          ? h('span', { className: 'agy-pill-flash', role: 'status', key: 'flash' }, t('pillEnabledFeedback'))
          : null,
        open
          ? h('div', {
              className: 'agy-pill-popover',
              role: 'dialog',
              'aria-label': t('pillPopoverLabel'),
              ref: popoverRef,
              tabIndex: -1,
              key: 'popover',
              style: popoverStyle,
              onKeyDown: onPopoverKeyDown,
            }, [
              h('div', { className: 'agy-pill-pop-head', key: 'head' }, [
                h('span', { className: 'agy-pill-pop-title', key: 'title' }, t('quickTitle')),
                h('span', { className: 'agy-pill-pop-hint', key: 'hint' }, t('pillPopoverHint')),
              ]),
              h('div', {
                className: 'agy-pill-legend',
                role: 'group',
                'aria-label': t('pillLegendTitle'),
                key: 'legend',
              }, legend.map(item => h('span', {
                className: 'agy-pill-legend-item',
                key: item.kind,
                'data-kind': item.kind,
                'data-on': item.on ? 'true' : 'false',
              }, [
                h('span', { className: 'agy-pill-dot', key: 'dot', 'aria-hidden': true }),
                h('span', { key: 'label' }, item.label),
              ]))),
              h('label', { className: 'agy-switch agy-pill-switch', key: 'switch' }, [
                h('span', { key: 'label' }, t('pillSessionSwitch')),
                h('input', {
                  type: 'checkbox',
                  role: 'switch',
                  'data-pill-item': true,
                  checked: state.active === true,
                  disabled: busy,
                  onChange: (event) => { void toggleActive(event?.target?.checked === true) },
                }),
              ]),
              h('div', {
                className: 'agy-pill-scenes',
                role: 'group',
                'aria-label': t('presetTitle'),
                key: 'scenes',
              }, scenePresets.slice(0, 3).map(preset => h('button', {
                key: preset.id,
                type: 'button',
                className: 'agy-pill-scene',
                'data-preset': preset.id,
                'data-pill-item': true,
                'aria-pressed': presetMatchesTiers(preset, tiers) ? 'true' : 'false',
                disabled: busy,
                title: compactSceneSummary(preset, t),
                onClick: () => { void applyScene(preset) },
              }, presetLabel(preset.id, t)))),
              h('div', { className: 'agy-pill-pop-actions', key: 'actions' }, [
                h('button', {
                  type: 'button',
                  className: 'agy-pill-action agy-pill-action-primary',
                  'data-pill-item': true,
                  disabled: busy,
                  key: 'quick',
                  onClick: openQuickConfig,
                }, t('pillOpenQuick')),
                h('button', {
                  type: 'button',
                  className: 'agy-pill-action',
                  'data-pill-item': true,
                  disabled: busy || !sidebarReady,
                  title: sidebarReady ? undefined : t('pillOpenPanelUnavailable'),
                  key: 'panel',
                  onClick: openOrchestration,
                }, t('pillOpenPanel')),
              ]),
            ])
          : null,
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
        : `${state.active === true}:${state.defaults?.activation?.enabledByDefault === true}:${(Array.isArray(state.defaults?.activation?.defaultPresets) ? state.defaults.activation.defaultPresets : []).join('\n')}`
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
          defaultPresets: (Array.isArray(state.defaults?.activation?.defaultPresets)
            ? state.defaults.activation.defaultPresets
            : []).join('\n'),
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
      const presets = Array.isArray(state.presets) ? state.presets : []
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
            defaultPresets: baseline.defaultPresets,
          }))
        }
        setScope(next)
      }
      const applyPresetToDraft = (preset, base) => {
        // Models and efforts only (V1.1.1-FIX-09): a scene must not switch a
        // tier the user turned off back on. The draft keeps its enabled
        // flags, and `onSave` sends them as the user left them.
        const tiers = sceneTierPayload(preset)
        const next = { ...base }
        for (const tier of TIERS) {
          const route = tiers[tier.id]
          if (route === undefined) continue
          if (typeof route.model === 'string') next[`${tier.id}Model`] = route.model
          if (typeof route.effort === 'string') next[`${tier.id}Effort`] = route.effort
        }
        return next
      }
      const applyPreset = (preset) => {
        setDraft(prev => applyPresetToDraft(preset, prev))
      }

      // Previews compare tier routes against the effective tiers loaded
      // with the session, so what a card promises is exactly what Save
      // writes from the draft it produces (models and efforts only).
      const routeText = (model, effort) => {
        const modelText = typeof model === 'string' && model.length > 0 ? model : '—'
        const effortText = typeof effort === 'string' && effort.length > 0 ? effort : t('effortDefault')
        return `${modelText} · ${effortText}`
      }
      const tierChanges = (values) => {
        const savedTiers = state.effective?.tiers ?? {}
        const lines = []
        for (const tier of TIERS) {
          const saved = savedTiers[tier.id] ?? {}
          const beforeModel = typeof saved.model === 'string' ? saved.model : ''
          const beforeEffort = typeof saved.effort === 'string' ? saved.effort : ''
          const afterModel = values[`${tier.id}Model`] ?? ''
          const afterEffort = values[`${tier.id}Effort`] ?? ''
          if (beforeModel === afterModel && beforeEffort === afterEffort) continue
          lines.push({
            id: tier.id,
            text: `${t(tier.labelKey)}: ${routeText(beforeModel, beforeEffort)} → ${routeText(afterModel, afterEffort)}`,
          })
        }
        return lines
      }
      const formatDraftValue = (key, value) => {
        if (typeof value === 'boolean') return value ? t('quickValueOn') : t('quickValueOff')
        if (typeof value === 'number') return String(value)
        const text = String(value ?? '')
        if (text.length === 0) return t('quickValueEmpty')
        if (key === 'defaultPresets') {
          const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
          return lines.length === 0 ? t('quickValueEmpty') : lines.join(', ')
        }
        return text
      }
      const changeLabel = (key) => {
        if (key === 'active') return t('activeSessionOn')
        if (key === 'enabledByDefault') return t('activationGlobal')
        if (key === 'defaultPresets') return t('activationPresets')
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
        if (key === 'defaultPresets') return 'activation-defaultPresets'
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
      const presetPreview = (preset) => tierChanges(applyPresetToDraft(preset, draft))
      const presetActive = (preset) => {
        const next = applyPresetToDraft(preset, draft)
        return TIERS.every(tier => next[`${tier.id}Model`] === draft[`${tier.id}Model`]
          && next[`${tier.id}Effort`] === draft[`${tier.id}Effort`])
      }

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
              defaultPresets: draft.defaultPresets,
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
                h('div', { className: 'agy-field', key: 'presets' },
                  h('label', { className: 'agy-hint', htmlFor: 'agy-quick-activation-defaultPresets' }, t('activationPresets')),
                  h('textarea', {
                    id: 'agy-quick-activation-defaultPresets',
                    className: 'agy-textarea',
                    'data-agy-field': 'activation-defaultPresets',
                    rows: 2,
                    disabled: !globalEditable,
                    placeholder: 'standard\nptc',
                    value: draft.defaultPresets ?? '',
                    onChange: (event) => setDraft(prev => ({ ...prev, defaultPresets: event.target.value })),
                  }),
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
            presets.length === 0
              ? null
              : h('div', { className: 'agy-quick-presets', key: 'presets' },
                  h('span', { className: 'agy-hint' }, `${t('presetTitle')} · ${t('presetHint')}`),
                  h('div', { className: 'agy-quick-scene-grid', role: 'group', 'aria-label': t('presetTitle') },
                    ...presets.map(preset => {
                      const active = presetActive(preset)
                      const changes = presetPreview(preset)
                      const tagline = preset.id === 'frugal'
                        ? t('presetTaglineFrugal')
                        : preset.id === 'balanced'
                          ? t('presetTaglineBalanced')
                          : preset.id === 'strict' ? t('presetTaglineStrict') : ''
                      return h('div', {
                        key: preset.id,
                        className: 'agy-scene-card-box',
                        'data-preset': preset.id,
                        'data-active': active ? 'true' : 'false',
                      },
                        h('button', {
                          type: 'button',
                          className: 'agy-scene-card',
                          'data-preset': preset.id,
                          'aria-pressed': active,
                          'aria-describedby': `agy-scene-preview-${preset.id}`,
                          disabled: saving,
                          onClick: () => applyPreset(preset),
                        },
                          h('span', { className: 'agy-scene-card-label' }, presetLabel(preset.id, t)),
                          h('span', { className: 'agy-scene-card-check', 'aria-hidden': 'true' },
                            active ? h(AgyIcon, { name: 'check', size: 12 }) : null),
                        ),
                        h('span', { className: 'agy-scene-tagline' }, tagline),
                        h('div', { className: 'agy-scene-preview', id: `agy-scene-preview-${preset.id}` },
                          changes.length === 0
                            ? h('span', { className: 'agy-scene-preview-none agy-hint' }, t('quickNoChanges'))
                            : changes.map(change => h('span', {
                                key: change.id,
                                className: 'agy-scene-preview-line',
                                'data-tier': change.id,
                              }, change.text)),
                        ),
                      )
                    }),
                  ),
                ),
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
                const suffixLocked = modelEffortSuffix(tierModel) !== undefined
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
                    h(EffortControl, {
                      ariaLabel: `${t(tier.labelKey)} ${t('effort')}`,
                      fieldId: `${tier.id}-effort`,
                      value: draft[`${tier.id}Effort`],
                      disabled: !tierOn || suffixLocked,
                      locked: suffixLocked,
                      t,
                      onChange: (next) => setDraft(prev => ({ ...prev, [`${tier.id}Effort`]: next })),
                    }),
                    suffixLocked
                      ? h('span', { className: 'agy-effort-lock', key: 'lock', title: t('effortFromModel') }, t('effortFromModel'))
                      : null,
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

    export { QuickConfigDialogHost, QuickConfigPill, QuickFold }
