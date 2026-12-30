    import { AgyIcon, Eyebrow, React, h, useCallback, useEffect, useRef, useState, useSyncExternalStore } from './ui.js'
    import { EFFORTS, SCENE_PRESETS, TIERS } from './constants.js'
    import { activeSourceLabel, doctorAdviceCommand, doctorLines, fillTemplate, formatCount, middleEllipsis, modelEffortSuffix, modelListPosition, presetLabel, sceneTierPayload, usageBarTone } from './formatters.js'
    import { fetchConfig, postAgents, postConversations, postDoctor, postUsage } from './api.js'
    import { cancelLater, configStore, later, useCopyFeedback } from './store.js'
    import { currentDesktopNotificationPermission, requestDesktopNotificationPermission } from './snapshot-hub.js'

    /**
     * Subscribe one component to the entry's config form.
     * @param form - the configForms entry, or undefined while unavailable.
     */
    function useForm(form) {
      const subscribe = useCallback((notify) => (form === undefined ? () => {} : form.subscribe(notify)), [form])
      const snapshot = useCallback(() => (form === undefined ? undefined : form.getSnapshot()), [form])
      return useSyncExternalStore(subscribe, snapshot, snapshot)
    }

    /** Where the settings page remembers which groups are collapsed (client-only, UI-02). */
    const FOLD_STORAGE_KEY = 'dsh-agy-mode:settings-fold:v1'
    /** Groups that start open; the low-frequency review/diagnostics groups start folded. */
    const SETTINGS_GROUP_OPEN = {
      overview: true,
      models: true,
      behavior: true,
      review: false,
      diagnostics: false,
    }
    /** Quiet period before a typed number/text is written (UI-03). */
    const SAVE_DEBOUNCE_MS = 450
    /** How long a successful per-field note stays before fading out. */
    const SAVE_NOTE_FADE_MS = 4000

    /** Read the remembered fold state, tolerating a missing or broken localStorage. */
    function readFoldState() {
      try {
        if (typeof window === 'undefined' || window === null || window.localStorage === undefined || window.localStorage === null) return {}
        const raw = window.localStorage.getItem(FOLD_STORAGE_KEY)
        if (typeof raw !== 'string' || raw.length === 0) return {}
        const parsed = JSON.parse(raw)
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
      } catch {
        return {}
      }
    }

    /** Persist the fold state; storage failures must never break the page. */
    function writeFoldState(state) {
      try {
        if (typeof window === 'undefined' || window === null || window.localStorage === undefined || window.localStorage === null) return
        window.localStorage.setItem(FOLD_STORAGE_KEY, JSON.stringify(state))
      } catch {}
    }

    /**
     * Status verbs per kind of action: form writes say saved, while the
     * read-only doctor / usage / model-refresh actions must not claim a save.
     */
    const FIELD_STATUS_LABELS = {
      save: { saving: 'saving', ok: 'saved', err: 'saveFailed' },
      doctor: { saving: 'doctorRunning', ok: 'doctorDone', err: 'doctorFailed' },
      stats: { saving: 'statsRefreshing', ok: 'statsRefreshed', err: 'statsFailed' },
      models: { saving: 'modelsRefreshing', ok: 'modelsRefreshed', err: 'modelsFailed' },
      quota: { saving: 'quotaLoading', ok: 'quotaLoaded', err: 'quotaFailed' },
      conversations: { saving: 'conversationsLoading', ok: 'conversationsLoaded', err: 'conversationsFailed' },
    }

    /** Per-field feedback: saving → ✓ done → fades; failure stays with its reason. */
    function FieldStatus({ t, state }) {
      if (state === undefined || state === null) return null
      const labels = FIELD_STATUS_LABELS[state.kind] ?? FIELD_STATUS_LABELS.save
      const kind = state.kind ?? 'save'
      if (state.state === 'saving') {
        return h('span', { className: 'agy-field-status agy-field-status-saving', 'data-kind': kind, role: 'status' }, t(labels.saving))
      }
      if (state.state === 'ok') {
        return h('span', { className: 'agy-field-status agy-field-status-ok', 'data-kind': kind, role: 'status' }, `✓ ${t(labels.ok)}`)
      }
      if (state.state === 'err') {
        const reason = typeof state.message === 'string' && state.message.length > 0 ? `: ${state.message}` : ''
        return h('span', { className: 'agy-field-status agy-field-status-err', 'data-kind': kind, role: 'alert' }, `⚠ ${t(labels.err)}${reason}`)
      }
      return null
    }

    /** One collapsible settings group with an optional header action and aggregate status. */
    function SettingsGroup({ id, title, hint, open, onToggle, actions, status, t, children, hidden, highlighted }) {
      return h('section', {
        className: highlighted === true ? 'agy-group agy-filter-hit' : 'agy-group',
        'data-group': id,
        'data-open': open ? 'true' : 'false',
        hidden: hidden === true ? true : undefined,
        'data-filtered': hidden === true ? 'out' : undefined,
      },
        h('div', { className: 'agy-group-head' },
          h('button', {
            type: 'button',
            className: 'agy-group-toggle',
            'aria-expanded': open ? 'true' : 'false',
            'aria-controls': `agy-group-${id}`,
            onClick: () => onToggle(id),
          },
            h('span', { className: 'agy-group-chev', 'aria-hidden': 'true' },
              h(AgyIcon, { name: 'chevron', size: 14, className: open ? 'agy-chev-open' : undefined })),
            h('span', { className: 'agy-group-title' }, title),
            hint === undefined || hint === null || hint === '' ? null : h('span', { className: 'agy-group-hint' }, hint),
          ),
          h(FieldStatus, { t, state: status }),
          actions === undefined || actions === null
            ? null
            : h('div', { className: 'agy-group-actions' }, actions),
        ),
        open
          ? h('div', {
              className: 'agy-group-body agy-accordion-body',
              id: `agy-group-${id}`,
            }, h('div', { className: 'agy-accordion-inner' }, children))
          : null,
      )
    }

    /** The settings sections shown in the sticky contents rail, in DOM order. */
    const SETTINGS_SECTIONS = [
      { id: 'overview', labelKey: 'groupOverview', icon: 'gauge' },
      { id: 'models', labelKey: 'groupModels', icon: 'spark' },
      { id: 'behavior', labelKey: 'groupBehavior', icon: 'sliders' },
      { id: 'review', labelKey: 'groupReview', icon: 'shield' },
      { id: 'diagnostics', labelKey: 'groupDiagnostics', icon: 'activity' },
    ]

    /** Locale key for a scene card's one-line positioning. */
    function presetTaglineKey(id) {
      if (id === 'frugal') return 'presetTaglineFrugal'
      if (id === 'balanced') return 'presetTaglineBalanced'
      if (id === 'strict') return 'presetTaglineStrict'
      return ''
    }

    /** Compact route rows for a scene card (model + effort per tier). */
    function presetRouteRows(preset, t) {
      return TIERS.map(tier => {
        const route = preset?.tiers?.[tier.id] ?? {}
        return {
          id: tier.id,
          label: t(tier.labelKey),
          model: typeof route.model === 'string' && route.model.length > 0 ? route.model : '—',
          effort: typeof route.effort === 'string' && route.effort.length > 0 ? route.effort : t('effortDefault'),
        }
      })
    }

    /** Whether the saved form already matches a scene's three routes (never its switches). */
    function presetMatchesValue(preset, value) {
      if (preset === null || preset === undefined || value === null || value === undefined) return false
      return TIERS.every(tier => {
        const route = preset.tiers?.[tier.id]
        if (route === undefined || route === null) return true
        const model = value[`${tier.id}Model`] ?? ''
        const effort = value[`${tier.id}Effort`] ?? ''
        return (route.model === undefined || route.model === model)
          && (route.effort === undefined || route.effort === effort)
      })
    }

    /**
     * Sticky settings contents rail.
     *
     * Interaction adapted from LeiBox "Sailing Scroll Contents" (Emir Ayaz):
     * the current section stays highlighted while the card scrolls and a click
     * travels straight to that group. The LeiBox sailboat runtime is not
     * bundled — this plugin is a single-file browser module with no bundler,
     * and a 200 KB decorative scene would not fit the settings page.
     */
    function SettingsNav({ t, active, onSelect, allOpen, onToggleAll, status, filterQuery, onFilterChange, onFilterClear, filterInputRef, matchCount, disabled }) {
      const query = typeof filterQuery === 'string' ? filterQuery : ''
      return h('nav', { className: 'agy-settings-nav', 'aria-label': t('settingsNavLabel') },
        h('div', { className: 'agy-settings-nav-inner' },
          h('div', { className: 'agy-settings-nav-rail' },
            ...SETTINGS_SECTIONS.map(section => h('button', {
              key: section.id,
              type: 'button',
              className: 'agy-settings-nav-item',
              'data-nav': section.id,
              'aria-current': active === section.id ? 'step' : undefined,
              onClick: () => onSelect(section.id),
            },
              h(AgyIcon, { name: section.icon, size: 12 }),
              h('span', null, t(section.labelKey)),
            )),
          ),
          h('div', { className: 'agy-settings-nav-meta' },
            h('div', { className: 'agy-settings-filter-wrap', key: 'filter' }, [
              h('span', { className: 'agy-settings-filter-icon', key: 'icon', 'aria-hidden': 'true' },
                h(AgyIcon, { name: 'search', size: 12 })),
              h('input', {
                key: 'input',
                ref: filterInputRef,
                type: 'search',
                className: 'agy-settings-filter',
                value: query,
                placeholder: t('settingsFilterPlaceholder'),
                'aria-label': t('settingsFilterLabel'),
                disabled: disabled === true,
                spellCheck: false,
                autoComplete: 'off',
                onChange: (event) => onFilterChange?.(String(event?.target?.value ?? '')),
                onKeyDown: (event) => {
                  if (event?.key !== 'Escape') return
                  event.preventDefault?.()
                  onFilterClear?.()
                },
              }),
              query.length > 0
                ? h('button', {
                    key: 'clear',
                    type: 'button',
                    className: 'agy-settings-filter-clear',
                    'aria-label': t('settingsFilterClear'),
                    title: t('settingsFilterClear'),
                    onClick: () => onFilterClear?.(),
                  }, h(AgyIcon, { name: 'close', size: 12 }))
                : null,
            ]),
            query.length > 0
              ? h('span', { className: 'agy-settings-filter-count', key: 'count', role: 'status' },
                  fillTemplate(t('settingsFilterCount'), { count: typeof matchCount === 'number' ? matchCount : 0 }))
              : null,
            h('span', {
              className: 'agy-settings-nav-status',
              'data-tone': status?.tone ?? 'ok',
              role: 'status',
              title: t('settingsAutosave'),
            }, status?.text ?? t('settingsSaved')),
            h('button', {
              type: 'button',
              className: 'agy-btn agy-btn-sm agy-btn-ghost agy-settings-nav-toggle',
              'aria-label': allOpen ? t('settingsCollapseAll') : t('settingsExpandAll'),
              title: allOpen ? t('settingsCollapseAll') : t('settingsExpandAll'),
              onClick: onToggleAll,
            }, allOpen ? t('settingsCollapseAll') : t('settingsExpandAll')),
          ),
        ),
      )
    }

    /**
     * A small debounce scheduler for one field.
     *
     * `later`/`cancelLater` already prefer `window.setTimeout`, so the same
     * helper serves the real page and the hook-shim tests.
     */
    function useDebouncedScheduler() {
      const ref = useRef(undefined)
      if (ref.current === undefined) ref.current = { timer: undefined }
      useEffect(() => () => {
        if (ref.current !== undefined && ref.current.timer !== undefined) {
          cancelLater(ref.current.timer)
          ref.current.timer = undefined
        }
      }, [])
      const cancel = () => {
        if (ref.current === undefined) return
        if (ref.current.timer !== undefined) {
          cancelLater(ref.current.timer)
          ref.current.timer = undefined
        }
      }
      const schedule = (fn, delay) => {
        if (ref.current === undefined) return
        if (ref.current.timer !== undefined) cancelLater(ref.current.timer)
        ref.current.timer = later(() => {
          if (ref.current !== undefined) ref.current.timer = undefined
          fn()
        }, delay)
      }
      return { schedule, cancel }
    }

    /**
     * A bounded integer field (UI-03).
     *
     * The draft is committed on blur, Enter or a short quiet period; a value
     * outside [min, max] is flagged locally and never sent. A failed write
     * clears the draft so the box shows the value that is actually in effect.
     */
    function NumberInput({ id, field, label, value, min, max, fallback, writable, save, status, t, hint, highlight }) {
      const current = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback
      const [draft, setDraft] = useState(undefined)
      const debounce = useDebouncedScheduler()
      const submitRef = useRef(undefined)
      if (submitRef.current === undefined) submitRef.current = { inFlight: undefined }
      const shown = draft ?? String(current)
      const text = draft === undefined ? '' : String(draft).trim()
      const parsed = text === '' ? Number.NaN : Number(text)
      const valid = draft === undefined || (text !== '' && Number.isInteger(parsed) && parsed >= min && parsed <= max)
      const errorText = valid ? undefined : fillTemplate(t('numberRangeHint'), { min, max })
      const describedBy = [
        errorText === undefined ? undefined : `${id}-error`,
        hint === undefined ? undefined : `${id}-hint`,
      ].filter(Boolean).join(' ')

      const commit = async (raw) => {
        debounce.cancel()
        if (raw === undefined) return
        const trimmed = String(raw).trim()
        const next = trimmed === '' ? Number.NaN : Number(trimmed)
        if (!Number.isInteger(next) || next < min || next > max) {
          // Invalid on blur/Enter: revert to the value in effect, keep no request.
          setDraft(undefined)
          return
        }
        const inFlight = submitRef.current.inFlight
        if (next === current && inFlight === undefined) {
          setDraft(undefined)
          return
        }
        // The same value is already being written (a blur or Enter arrived
        // while the debounced write is in flight): never send it twice.
        if (inFlight === next) return
        submitRef.current.inFlight = next
        try {
          await save(field, next)
        } finally {
          if (submitRef.current.inFlight === next) submitRef.current.inFlight = undefined
          // Only clear the draft while it still holds the committed text. If the
          // user typed something newer during the write, their edit stays.
          setDraft(cur => (cur === raw ? undefined : cur))
        }
      }

      return h('div', { className: highlight === true ? 'agy-field agy-filter-hit' : 'agy-field' },
        h('div', { className: 'agy-field-row' },
          h('label', { className: 'agy-hint', htmlFor: id }, label),
          h(FieldStatus, { t, state: status }),
        ),
        h('input', {
          id,
          className: 'agy-input',
          type: 'number',
          min,
          max,
          disabled: !writable,
          value: shown,
          'aria-invalid': valid ? undefined : 'true',
          'aria-describedby': describedBy.length === 0 ? undefined : describedBy,
          onChange: (event) => {
            const next = event.target.value
            setDraft(next)
            const n = String(next).trim() === '' ? Number.NaN : Number(next)
            if (String(next).trim() === '' || !Number.isInteger(n) || n < min || n > max) {
              debounce.cancel()
              return
            }
            debounce.schedule(() => { void commit(next) }, SAVE_DEBOUNCE_MS)
          },
          onBlur: () => { if (draft !== undefined) void commit(draft) },
          onKeyDown: (event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            event.currentTarget.blur()
          },
        }),
        errorText === undefined ? null : h('span', { className: 'agy-field-error', id: `${id}-error`, role: 'alert' }, errorText),
        hint === undefined ? null : h('span', { className: 'agy-hint', id: `${id}-hint` }, hint),
      )
    }

    /** A debounced single-line input or textarea (UI-03). */
    function TextInputField({ id, field, label, value, writable, save, status, t, placeholder, multiline, rows, hint, trim, className, highlight }) {
      const current = typeof value === 'string' ? value : ''
      const [draft, setDraft] = useState(undefined)
      const debounce = useDebouncedScheduler()
      const submitRef = useRef(undefined)
      if (submitRef.current === undefined) submitRef.current = { inFlight: undefined }
      const shown = draft ?? current
      const commit = async (raw) => {
        debounce.cancel()
        if (raw === undefined) return
        const next = trim === true ? String(raw).trim() : String(raw)
        const inFlight = submitRef.current.inFlight
        if (next === current && inFlight === undefined) {
          setDraft(undefined)
          return
        }
        // Same value already being written: a blur/Enter must not duplicate it.
        if (inFlight === next) return
        submitRef.current.inFlight = next
        try {
          await save(field, next)
        } finally {
          if (submitRef.current.inFlight === next) submitRef.current.inFlight = undefined
          // Keep newer keystrokes; only clear a draft that still equals the
          // committed text (success shows the new snapshot, failure rolls back).
          setDraft(cur => (cur === raw ? undefined : cur))
        }
      }
      const shared = {
        id,
        className: className ?? (multiline === true ? 'agy-textarea' : 'agy-input'),
        spellCheck: false,
        autoComplete: 'off',
        disabled: !writable,
        placeholder,
        value: shown,
        'aria-describedby': hint === undefined ? undefined : `${id}-hint`,
        onChange: (event) => {
          const next = event.target.value
          setDraft(next)
          debounce.schedule(() => { void commit(next) }, SAVE_DEBOUNCE_MS)
        },
        onBlur: () => { if (draft !== undefined) void commit(draft) },
      }
      if (multiline !== true) {
        shared.onKeyDown = (event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          event.currentTarget.blur()
        }
      }
      return h('div', { className: highlight === true ? 'agy-field agy-filter-hit' : 'agy-field' },
        h('div', { className: 'agy-field-row' },
          h('label', { className: 'agy-hint', htmlFor: id }, label),
          h(FieldStatus, { t, state: status }),
        ),
        multiline === true
          ? h('textarea', { ...shared, rows: rows ?? 2 })
          : h('input', { ...shared, type: 'text' }),
        hint === undefined ? null : h('span', { className: 'agy-hint', id: `${id}-hint` }, hint),
      )
    }

    /**
     * Shared searchable model combobox (UI-25).
     *
     * Extracted from TierFields so the settings matrix and the quick dialog use
     * the same keyboard, filtering and clear behaviour. The model box stays a
     * free-text combobox: `agy models` answers per account and CLI version, so
     * a closed list would reject an id the CLI accepts. Focusing opens the
     * catalog; typing filters it; ArrowUp / ArrowDown move the active option,
     * Enter selects it (or commits free text through `onCommit`), Escape closes
     * it, and the clear button empties the field in one click.
     */
    function ModelCombobox({
      id, ariaLabel, value, selectedValue, catalog, disabled, placeholder, t,
      fieldId, listId, optionIdPrefix, allowClear, onChange, onCommit,
    }) {
      const [open, setOpen] = useState(false)
      const [active, setActive] = useState(-1)
      const [typed, setTyped] = useState(false)
      const [listStyle, setListStyle] = useState(undefined)
      const inputRef = useRef(undefined)
      const rowRef = useRef(undefined)
      const listRef = useRef(undefined)
      const list = Array.isArray(catalog) ? catalog : []
      const current = typeof value === 'string' ? value : ''
      const selected = typeof selectedValue === 'string' ? selectedValue : current
      const isOpen = open && disabled !== true && list.length > 0
      const query = typed === true ? current.trim().toLowerCase() : ''
      const options = query.length === 0
        ? list
        : list.filter(model => typeof model === 'string' && model.toLowerCase().includes(query))
      const optionId = index => `${optionIdPrefix ?? id}-${index}`
      const close = () => {
        setOpen(false)
        setActive(-1)
        setTyped(false)
        setListStyle(undefined)
      }
      const choose = (model) => {
        close()
        onChange?.(model, { source: 'select', commit: true })
      }
      const commit = () => {
        close()
        if (typeof onCommit === 'function') onCommit(current)
      }
      const focusInList = (node) => {
        const listNode = listRef.current
        if (!listNode || !node) return false
        return node === listNode || (typeof listNode.contains === 'function' && listNode.contains(node))
      }
      const focusInInput = (node) => {
        const input = inputRef.current
        if (!input || !node) return false
        return node === input || (typeof input.contains === 'function' && input.contains(node))
      }
      const blurCommit = (event) => {
        const next = event?.relatedTarget
        const active = typeof document !== 'undefined' && document !== null ? document.activeElement : undefined
        if (focusInList(next) || focusInInput(next)) return
        if (focusInList(active)) return
        if (typeof onCommit === 'function') commit()
        else close()
      }
      // Keep the options list floating above the layout. In a real browser it
      // is portalled into the closest aria-modal dialog (or body) with fixed
      // geometry, so neither a settings group's overflow clipping nor a modal's
      // scroll box can push or cut it while the dialog's accessibility tree
      // still owns the listbox.
      useEffect(() => {
        if (!isOpen) {
          setListStyle(undefined)
          return undefined
        }
        const win = typeof window !== 'undefined' && window !== null ? window : undefined
        const place = () => {
          const row = rowRef.current
          if (row === undefined || row === null || typeof row.getBoundingClientRect !== 'function'
            || win === undefined || typeof win.innerWidth !== 'number' || typeof win.innerHeight !== 'number') return
          try {
            const rect = row.getBoundingClientRect()
            if (rect.bottom <= 0 || rect.top >= win.innerHeight || rect.right <= 0 || rect.left >= win.innerWidth) {
              close()
              return
            }
            const clip = typeof findVerticalScrollParent === 'function' ? findVerticalScrollParent(row) : undefined
            if (clip && clip !== row && typeof clip.getBoundingClientRect === 'function') {
              const bounds = clip.getBoundingClientRect()
              if (rect.bottom <= bounds.top || rect.top >= bounds.bottom
                || rect.right <= bounds.left || rect.left >= bounds.right) {
                close()
                return
              }
            }
            const next = modelListPosition(rect, { width: win.innerWidth, height: win.innerHeight })
            setListStyle(previous => previous
              && previous.top === next.top && previous.bottom === next.bottom
              && previous.left === next.left && previous.width === next.width
              && previous.maxHeight === next.maxHeight
              ? previous
              : next)
          } catch {}
        }
        const onScroll = (event) => {
          if (event?.target === listRef.current) return
          place()
        }
        place()
        win?.addEventListener?.('resize', place)
        win?.addEventListener?.('scroll', onScroll, true)
        return () => {
          win?.removeEventListener?.('resize', place)
          win?.removeEventListener?.('scroll', onScroll, true)
        }
      }, [isOpen])
      const modalHost = rowRef.current !== undefined && rowRef.current !== null
        && typeof rowRef.current.closest === 'function'
        ? rowRef.current.closest('[aria-modal="true"]')
        : undefined
      const portalHost = modalHost ?? (typeof document !== 'undefined' && document !== null ? document.body : undefined)
      let ReactDOM
      try { ReactDOM = require('react-dom') } catch {}
      const canPortal = rowRef.current !== undefined && rowRef.current !== null
        && typeof rowRef.current.getBoundingClientRect === 'function'
        && typeof window !== 'undefined' && window !== null
        && typeof window.innerWidth === 'number' && typeof window.innerHeight === 'number'
        && portalHost !== undefined && portalHost !== null
        && ReactDOM !== undefined && ReactDOM !== null
        && typeof ReactDOM.createPortal === 'function'
      const listProps = {
            className: 'agy-model-list agy-model-list-floating',
            role: 'listbox',
            id: `${listId}-list`,
            key: 'list',
            'aria-label': t('modelPickerListLabel'),
            ref: listRef,
            tabIndex: -1,
            onBlur: blurCommit,
            onKeyDown: (event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              event.stopPropagation?.()
              event.nativeEvent?.stopImmediatePropagation?.()
              try { inputRef.current?.focus?.() } catch {}
              close()
            },
      }
      const listChildren =
            options.length === 0
              ? h('div', { className: 'agy-model-empty' }, t('modelsNoMatch'))
              : options.map((model, index) => h('div', {
                  key: model,
                  id: optionId(index),
                  role: 'option',
                  className: 'agy-model-option',
                  'aria-selected': model === selected ? 'true' : 'false',
                  'data-active': index === active ? 'true' : 'false',
                  // Keep focus in the combobox so a click lands as a selection
                  // instead of blurring the input first.
                  onMouseDown: (event) => event.preventDefault(),
                  onClick: () => choose(model),
                }, model))
      let floatingList = null
      if (isOpen) {
        let portaled = null
        if (canPortal) {
          try {
            portaled = ReactDOM.createPortal(h('div', {
              ...listProps,
              style: listStyle ?? { position: 'fixed', visibility: 'hidden', minWidth: 0 },
            }, listChildren), portalHost)
          } catch { portaled = null }
        }
        floatingList = portaled !== null && portaled !== undefined
          ? portaled
          : h('div', { ...listProps, style: listStyle }, listChildren)
      }
      return h('div', { className: 'agy-model-picker' }, [
        h('div', { className: 'agy-model-input-row', key: 'row', ref: rowRef }, [
          h('input', {
            key: 'input',
            id,
            ref: inputRef,
            className: 'agy-input',
            type: 'text',
            role: 'combobox',
            'aria-label': ariaLabel,
            'aria-expanded': isOpen ? 'true' : 'false',
            'aria-controls': isOpen ? `${listId}-list` : undefined,
            'aria-autocomplete': 'list',
            'aria-activedescendant': isOpen && typeof active === 'number' && active >= 0 && options[active] !== undefined
              ? optionId(active)
              : undefined,
            spellCheck: false,
            autoComplete: 'off',
            disabled: disabled === true,
            placeholder,
            value: current,
            ...(fieldId === undefined ? {} : { 'data-agy-field': fieldId }),
            onChange: (event) => {
              const next = String(event?.target?.value ?? '')
              setTyped(true)
              if (list.length > 0) setOpen(true)
              setActive(-1)
              onChange?.(next, { source: 'input' })
            },
            onFocus: () => {
              setTyped(false)
              if (list.length > 0) setOpen(true)
            },
            onBlur: blurCommit,
            onKeyDown: (event) => {
              if (event.key === 'ArrowDown') {
                if (list.length === 0) return
                event.preventDefault()
                setOpen(true)
                if (options.length > 0) {
                  const at = typeof active === 'number' ? active : -1
                  setActive(Math.min(at + 1, options.length - 1))
                }
                return
              }
              if (event.key === 'ArrowUp') {
                if (list.length === 0) return
                event.preventDefault()
                setOpen(true)
                if (options.length > 0) {
                  const at = typeof active === 'number' && active >= 0 ? active : 0
                  setActive(Math.max(at - 1, 0))
                }
                return
              }
              if (event.key === 'Enter') {
                // Ctrl/⌘+Enter is the dialog's save shortcut: leave it to the
                // modal handler instead of selecting an option first.
                if (event.ctrlKey === true || event.metaKey === true) return
                event.preventDefault()
                if (isOpen && typeof active === 'number' && active >= 0 && options[active] !== undefined) {
                  choose(options[active])
                } else {
                  commit()
                }
                return
              }
              if (event.key === 'Escape' && isOpen) {
                event.preventDefault()
                event.stopPropagation?.()
                event.nativeEvent?.stopImmediatePropagation?.()
                close()
              }
            },
          }),
          allowClear === true && current.length > 0 && disabled !== true
            ? h('button', {
                key: 'clear',
                type: 'button',
                className: 'agy-model-clear',
                'aria-label': t('modelClear'),
                title: t('modelClear'),
                onMouseDown: (event) => event.preventDefault(),
                onClick: () => {
                  close()
                  onChange?.('', { source: 'clear', commit: true })
                  try { inputRef.current?.focus?.() } catch {}
                },
              }, h(AgyIcon, { name: 'close', size: 12 }))
            : null,
        ]),
        floatingList,
      ])
    }

    /**
     * One tier: the enable switch, a searchable inline model picker and the
     * effort select (UI-02 / UI-25).
     *
     * The model picker is the shared ModelCombobox. When the model id ends with
     * an effort suffix (`-high` etc.) the effort select is locked and an inline
     * badge explains that the model name decides the effort.
     */
    /**
     * UI-30: 6-level reasoning-effort control. Wide containers render a compact
     * segmented capsule bar; narrow containers show the native select. Both
     * share the exact same value and disabled/locked contract as before.
     */
    function EffortControl({ id, fieldId, ariaLabel, value, disabled, locked, t, onChange }) {
      const current = typeof value === 'string' ? value : ''
      const options = [
        {
          value: '',
          label: t('effortSegmentDefault'),
          selectLabel: t('effortDefault'),
          title: t('effortDefault'),
        },
        ...EFFORTS.map(level => ({ value: level, label: level })),
      ]
      return h('div', {
        className: 'agy-effort-control',
        'data-locked': locked === true ? 'true' : undefined,
      }, [
        h('div', {
          className: 'agy-effort-segments',
          role: 'group',
          'aria-label': ariaLabel,
          key: 'segments',
        }, options.map(option => h('button', {
          key: option.value || 'default',
          type: 'button',
          className: 'agy-effort-segment',
          'data-effort-option': option.value || 'default',
          'aria-pressed': current === option.value ? 'true' : 'false',
          disabled: disabled === true || locked === true,
          ...(option.title === undefined ? {} : { title: option.title }),
          onClick: () => onChange?.(option.value),
        }, option.label))),
        h('select', {
          key: 'select',
          id,
          className: 'agy-select agy-effort-select',
          'aria-label': ariaLabel,
          ...(fieldId === undefined ? {} : { 'data-agy-field': fieldId }),
          'data-effort-locked': locked === true ? 'true' : undefined,
          disabled: disabled === true || locked === true,
          value: current,
          onChange: (event) => onChange?.(String(event?.target?.value ?? '')),
        }, options.map(option => h('option', {
          key: option.value || 'default',
          value: option.value,
        }, option.selectLabel ?? option.label))),
      ])
    }

    function TierFields({ tier, t, value, catalog, writable, save, statuses }) {
      const [draft, setDraft] = useState(undefined)
      const current = value?.[`${tier.id}Model`]
      const saved = typeof current === 'string' ? current : ''
      const shown = draft ?? saved
      const effortValue = value?.[`${tier.id}Effort`]
      const enabled = value?.[`${tier.id}Enabled`] !== false
      const editable = writable && enabled
      const suffixLocked = modelEffortSuffix(shown) !== undefined
      const effortEditable = editable && !suffixLocked
      const field = `${tier.id}Model`
      const effortField = `${tier.id}Effort`
      const enabledField = `${tier.id}Enabled`
      const listId = `agy-models-${tier.id}`

      const choose = (id) => {
        setDraft(undefined)
        if (id === saved) return
        void save(field, id)
      }

      const commit = async (raw) => {
        if (raw === undefined) return
        const next = String(raw).trim()
        setDraft(undefined)
        if (next === saved) return
        // On success the snapshot carries `next`; on failure the cleared draft
        // shows the saved value again (UI-03 rollback).
        await save(field, next)
      }

      const handleChange = (next, meta) => {
        if (meta?.commit === true) {
          if (meta.source === 'select') choose(next)
          else if (meta.source === 'clear') choose('')
          else void commit(next)
          return
        }
        setDraft(next)
      }

      const rowStatuses = [
        [enabledField, statuses?.[enabledField]],
        [field, statuses?.[field]],
        [effortField, statuses?.[effortField]],
      ].filter(([, state]) => state !== undefined && state !== null)

      return h('div', { className: 'agy-tier agy-tier-row', 'data-tier': tier.id, 'data-enabled': enabled ? 'true' : 'false' },
        h('div', { className: 'agy-tier-line' },
          h('label', { className: 'agy-tier-enable agy-switch', title: t(tier.hintKey) },
            h('input', {
              id: `agy-${tier.id}-enabled`,
              type: 'checkbox',
              role: 'switch',
              checked: enabled,
              disabled: !writable,
              onChange: (event) => { void save(enabledField, event.target.checked) },
            }),
            h('span', { className: 'agy-sr-only' }, t('tierEnabledLabel')),
            h('span', { className: 'agy-tier-name' }, t(tier.labelKey)),
          ),
          h('div', { className: 'agy-field agy-tier-model-field' },
            h('label', { className: 'agy-sr-only', htmlFor: `agy-${tier.id}-model` }, `${t(tier.labelKey)} ${t('model')}`),
            h(ModelCombobox, {
              id: `agy-${tier.id}-model`,
              ariaLabel: `${t(tier.labelKey)} ${t('model')}`,
              value: shown,
              selectedValue: saved,
              catalog,
              disabled: !editable,
              placeholder: t('modelPlaceholder'),
              t,
              listId,
              optionIdPrefix: `agy-model-${tier.id}`,
              allowClear: true,
              onChange: handleChange,
              onCommit: (next) => { if (draft !== undefined) void commit(next) },
            }),
          ),
          h('div', { className: 'agy-field agy-tier-effort-field' },
            h('label', { className: 'agy-sr-only', htmlFor: `agy-${tier.id}-effort` }, `${t(tier.labelKey)} ${t('effort')}`),
            h(EffortControl, {
              id: `agy-${tier.id}-effort`,
              ariaLabel: `${t(tier.labelKey)} ${t('effort')}`,
              value: typeof effortValue === 'string' ? effortValue : '',
              disabled: !editable,
              locked: suffixLocked,
              t,
              onChange: (next) => { void save(effortField, next) },
            }),
            suffixLocked
              ? h('span', { className: 'agy-effort-lock', key: 'effort-lock', title: t('effortFromModel') }, t('effortFromModel'))
              : null,
          ),
        ),
        rowStatuses.length === 0
          ? null
          : h('div', { className: 'agy-tier-status' },
              ...rowStatuses.map(([statusField, state]) => h('span', {
                key: statusField,
                className: 'agy-tier-status-item',
                'data-field': statusField,
              }, h(FieldStatus, { t, state }))),
            ),
      )
    }

    /**
     * The local gate in front of `agy_review`.
     *
     * The command is a shell line and is stored trimmed; the timeout is bounded
     * to 5–3600 seconds so a typo cannot park a review for a day.
     */
    function PreflightFields({ t, value, writable, save, statuses, matches }) {
      const match = text => (typeof matches === 'function' ? matches(text) === true : false)
      return h('div', { className: 'agy-tier' },
        h('div', { className: 'agy-row' },
          h('span', { className: 'agy-row-label' }, t('preflightTitle')),
          h('span', { className: 'agy-hint' }, t('preflightHint')),
        ),
        h('div', { className: 'agy-grid-2' },
          h(TextInputField, {
            id: 'agy-preflight-command',
            field: 'preflightCommand',
            label: t('preflightCommand'),
            value: typeof value?.preflightCommand === 'string' ? value.preflightCommand : '',
            placeholder: t('preflightPlaceholder'),
            writable,
            save,
            status: statuses?.preflightCommand,
            t,
            trim: true,
            highlight: match(`${t('preflightTitle')} ${t('preflightHint')} ${t('preflightCommand')} ${t('preflightPlaceholder')} ${t('preflightNote')}`),
          }),
          h(NumberInput, {
            id: 'agy-preflight-timeout',
            field: 'preflightTimeoutSeconds',
            label: t('preflightTimeout'),
            value: value?.preflightTimeoutSeconds,
            min: 5,
            max: 3600,
            fallback: 180,
            writable,
            save,
            status: statuses?.preflightTimeoutSeconds,
            t,
            highlight: match(`${t('preflightTitle')} ${t('preflightHint')} ${t('preflightTimeout')}`),
          }),
        ),
        h('span', { className: 'agy-hint' }, t('preflightNote')),
      )
    }

    /** Cross-mode activation defaults on the Plugins page (ARCH-06). */
    function ActivationFields({ t, value, writable, save, statuses, matches }) {
      const match = text => (typeof matches === 'function' ? matches(text) === true : false)
      const enabledByDefault = value?.enabledByDefault === true
      const currentPresets = typeof value?.defaultPresets === 'string' ? value.defaultPresets : ''
      return h('div', { className: 'agy-tier' },
        h('div', { className: 'agy-row' },
          h('span', { className: 'agy-row-label' }, t('activationTitle')),
          h('span', { className: 'agy-hint' }, t('activationHint')),
        ),
        h('label', { className: match(`${t('activationTitle')} ${t('activationHint')} ${t('activationGlobal')}`) ? 'agy-check agy-switch agy-filter-hit' : 'agy-check agy-switch' },
          h('input', {
            id: 'agy-activation-global',
            type: 'checkbox',
            role: 'switch',
            className: 'agy-activation-global',
            checked: enabledByDefault,
            disabled: !writable,
            onChange: (event) => { void save('enabledByDefault', event.target.checked) },
          }),
          h('span', null, t('activationGlobal')),
          h(FieldStatus, { t, state: statuses?.enabledByDefault }),
        ),
        h(TextInputField, {
          id: 'agy-default-presets',
          field: 'defaultPresets',
          label: t('activationPresets'),
          value: currentPresets,
          multiline: true,
          rows: 2,
          placeholder: 'standard\nptc',
          writable,
          save,
          status: statuses?.defaultPresets,
          t,
          highlight: match(t('activationPresets')),
        }),
      )
    }

    /** Default delegation budget on the Plugins page (UI-02 group 3). */
    function DelegationFields({ t, value, writable, save, statuses, matches }) {
      const match = text => (typeof matches === 'function' ? matches(text) === true : false)
      const allowSubagents = value?.defaultAllowSubagents !== false
      return h('div', { className: 'agy-tier' },
        h('div', { className: 'agy-row' },
          h('span', { className: 'agy-row-label' }, t('delegationTitle')),
          h('span', { className: 'agy-hint' }, t('delegationDesc')),
        ),
        h('label', { className: match(`${t('delegationTitle')} ${t('delegationDesc')} ${t('allowSubagents')}`) ? 'agy-check agy-switch agy-filter-hit' : 'agy-check agy-switch' },
          h('input', {
            id: 'agy-default-allow-subagents',
            type: 'checkbox',
            role: 'switch',
            checked: allowSubagents,
            disabled: !writable,
            onChange: (event) => { void save('defaultAllowSubagents', event.target.checked) },
          }),
          h('span', null, t('allowSubagents')),
          h(FieldStatus, { t, state: statuses?.defaultAllowSubagents }),
        ),
        h('div', { className: 'agy-grid-2' },
          h(NumberInput, {
            id: 'agy-default-children',
            field: 'defaultMaxChildren',
            label: t('maxChildren'),
            value: value?.defaultMaxChildren,
            min: 0,
            max: 16,
            fallback: 2,
            writable: writable && allowSubagents,
            save,
            status: statuses?.defaultMaxChildren,
            t,
            highlight: match(`${t('delegationTitle')} ${t('delegationDesc')} ${t('maxChildren')}`),
          }),
          h(NumberInput, {
            id: 'agy-default-depth',
            field: 'defaultMaxDepth',
            label: t('maxDepth'),
            value: value?.defaultMaxDepth,
            min: 0,
            max: 8,
            fallback: 1,
            writable: writable && allowSubagents,
            save,
            status: statuses?.defaultMaxDepth,
            t,
            highlight: match(`${t('delegationTitle')} ${t('delegationDesc')} ${t('maxDepth')}`),
          }),
        ),
      )
    }

    /** Startup & interruption switches on the Plugins page (UI-02 group 3). */
    function BehaviorFields({ t, value, writable, save, statuses, matches }) {
      const match = text => (typeof matches === 'function' ? matches(text) === true : false)
      const skipStartup = value?.skipStartupQuestions !== false
      const interruptOnMsg = value?.interruptOnUserMessage !== false
      return h('div', { className: 'agy-tier' },
        h('span', { className: 'agy-row-label' }, t('behaviorTitle')),
        h('label', { className: match(`${t('behaviorTitle')} ${t('skipStartup')} ${t('skipStartupHint')}`) ? 'agy-check agy-switch agy-filter-hit' : 'agy-check agy-switch' },
          h('input', {
            id: 'agy-default-skip-startup',
            type: 'checkbox',
            role: 'switch',
            checked: skipStartup,
            disabled: !writable,
            onChange: (event) => { void save('skipStartupQuestions', event.target.checked) },
          }),
          h('span', null, t('skipStartup')),
          h(FieldStatus, { t, state: statuses?.skipStartupQuestions }),
        ),
        h('span', { className: 'agy-hint' }, t('skipStartupHint')),
        h('label', { className: match(`${t('behaviorTitle')} ${t('interruptOnMsg')} ${t('interruptOnMsgHint')}`) ? 'agy-check agy-switch agy-filter-hit' : 'agy-check agy-switch' },
          h('input', {
            id: 'agy-default-interrupt',
            type: 'checkbox',
            role: 'switch',
            checked: interruptOnMsg,
            disabled: !writable,
            onChange: (event) => { void save('interruptOnUserMessage', event.target.checked) },
          }),
          h('span', null, t('interruptOnMsg')),
          h(FieldStatus, { t, state: statuses?.interruptOnUserMessage }),
        ),
        h('span', { className: 'agy-hint' }, t('interruptOnMsgHint')),
      )
    }

    /**
     * Review and cost policy fields (FEAT-04/05/08/09).
     *
     * Kept in one component so the settings card stays readable: these switches
     * are policy, not model routes, and the Host row's schema is the source of
     * their defaults.
     */
    function PolicyFields({ t, value, writable, save, statuses, matches }) {
      const match = (text) => (typeof matches === 'function' ? matches(text) === true : false)
      // Schema defaults matter here: an unset `allowRepoPreflight` is false, not
      // "anything but false", or the checkbox would claim a trust the schema did
      // not grant and the first click would turn the policy off.
      const check = (field, label, defaultChecked, options = {}) => {
        const hit = match([label, options.extraText].filter(Boolean).join(' '))
        const control = h('label', { className: hit ? 'agy-check agy-switch agy-filter-hit' : 'agy-check agy-switch', key: field },
          h('input', {
            id: `agy-policy-${field}`,
            type: 'checkbox',
            role: 'switch',
            checked: typeof value?.[field] === 'boolean' ? value[field] : defaultChecked,
            disabled: !writable,
            onChange: (event) => { void save(field, event.target.checked) },
          }),
          h('span', null, label),
          options.badge === undefined
            ? null
            : h('span', { className: 'agy-policy-badge', key: 'badge' }, options.badge),
          h(FieldStatus, { t, state: statuses?.[field] }),
        )
        if (options.note === undefined) return control
        return h('div', { className: 'agy-policy-check-block', key: field }, [
          control,
          h('span', { className: 'agy-policy-warn', key: 'note' }, options.note),
        ])
      }
      const passRoots = value?.passAllowedRootsToCli !== false
      const rootsWritable = writable && passRoots
      const rootsHint = passRoots ? undefined : fillTemplate(t('policyLinkedHint'), { label: t('cliPassRoots') })
      const rootsHintText = rootsHint ?? t('cliAllowedRootsHint')
      const adaptiveOn = value?.adaptiveReview === true
      const adaptiveWritable = writable && adaptiveOn
      const adaptiveHint = adaptiveOn ? undefined : fillTemplate(t('policyLinkedHint'), { label: t('adaptiveReview') })
      const callLimit = typeof value?.softCallLimit === 'number' ? value.softCallLimit : 0
      const tokenLimit = typeof value?.softTokenLimit === 'number' ? value.softTokenLimit : 0
      const card = (id, titleKey, children) => h('section', {
        className: 'agy-policy-card',
        'data-policy-card': id,
        key: id,
      }, [
        h('span', { className: 'agy-policy-card-title', key: 'title' }, t(titleKey)),
        ...children,
      ])
      return h('div', { className: 'agy-policy-grid' },
        h('span', { className: 'agy-row-label', key: 'title' }, t('strategyTitle')),
        card('trust', 'policyTrustTitle', [
          check('allowRepoConfig', t('repoConfigAllow'), true),
          check('redactSecrets', t('redactSecrets'), true),
          check('allowRepoPreflight', t('repoPreflightAllow'), false, {
            badge: t('policyRepoPreflightBadge'),
            note: t('policyRepoPreflightWarn'),
            extraText: `${t('policyRepoPreflightBadge')} ${t('policyRepoPreflightWarn')}`,
          }),
        ]),
        card('cli', 'policyCliTitle', [
          h('div', { className: 'agy-field', key: 'server-mode' },
            h('div', { className: 'agy-field-row' },
              h('label', { className: 'agy-hint', htmlFor: 'agy-policy-serverMode' }, t('serverMode')),
              h(FieldStatus, { t, state: statuses?.serverMode }),
            ),
            h('select', {
              id: 'agy-policy-serverMode',
              className: 'agy-select',
              disabled: !writable,
              value: value?.serverMode === 'attach' ? 'attach' : (value?.serverMode === 'no-server' ? 'no-server' : 'standalone'),
              onChange: (event) => { void save('serverMode', event.target.value === 'attach' ? 'attach' : (event.target.value === 'no-server' ? 'no-server' : 'standalone')) },
            }, [
              h('option', { key: 'standalone', value: 'standalone' }, t('serverModeStandalone')),
              h('option', { key: 'attach', value: 'attach' }, t('serverModeAttach')),
              h('option', { key: 'no-server', value: 'no-server' }, t('serverModeNoServer')),
            ]),
            h('span', { className: 'agy-hint' }, t('serverModeHint')),
          ),
          check('disableSlashCommands', t('cliDisableSlash'), true),
          check('cliSandbox', t('cliSandbox'), false),
          check('cliPermissionDeny', t('cliPermissionDeny'), false),
          check('cliTurbo', t('cliTurbo'), true, { note: t('cliTurboOffHint') }),
          check('passAllowedRootsToCli', t('cliPassRoots'), true),
          h(TextInputField, {
            id: 'agy-policy-project',
            field: 'project',
            label: t('project'),
            value: typeof value?.project === 'string' ? value.project : '',
            placeholder: t('projectPlaceholder'),
            writable,
            save,
            status: statuses?.project,
            t,
            trim: true,
            hint: t('projectHint'),
            highlight: match(`${t('project')} ${t('projectPlaceholder')} ${t('projectHint')}`),
          }),
          check('remoteAgent', t('remoteAgent'), false, { note: t('remoteAgentHint') }),
          h(TextInputField, {
            id: 'agy-policy-allowedRoots',
            field: 'allowedRoots',
            label: t('cliAllowedRoots'),
            value: typeof value?.allowedRoots === 'string' ? value.allowedRoots : '',
            multiline: true,
            rows: 2,
            writable: rootsWritable,
            save,
            status: statuses?.allowedRoots,
            t,
            hint: rootsHintText,
            highlight: match(`${t('cliAllowedRoots')} ${rootsHintText}`),
          }),
        ]),
        card('adaptive', 'policyAdaptiveTitle', [
          h('div', { className: 'agy-field', key: 'large-diff-mode' },
            h('div', { className: 'agy-field-row' },
              h('label', { className: 'agy-hint', htmlFor: 'agy-policy-largeDiffMode' }, t('largeDiffMode')),
              h(FieldStatus, { t, state: statuses?.largeDiffMode }),
            ),
            h('select', {
              id: 'agy-policy-largeDiffMode',
              className: 'agy-select',
              disabled: !writable,
              value: value?.largeDiffMode === 'strict' ? 'strict' : 'repo',
              onChange: (event) => { void save('largeDiffMode', event.target.value === 'strict' ? 'strict' : 'repo') },
            }, [
              h('option', { key: 'repo', value: 'repo' }, t('largeDiffRepo')),
              h('option', { key: 'strict', value: 'strict' }, t('largeDiffStrict')),
            ]),
          ),
          check('adaptiveReview', t('adaptiveReview'), false),
          // Separate from the docs switch: a few changed lines in an auth check
          // is not a low-risk change (V1-FIX-02).
          check('adaptiveTinyCode', t('adaptiveTinyCode'), false),
          h('div', { className: 'agy-grid-2', key: 'thresholds' },
            h(NumberInput, {
              id: 'agy-policy-adaptiveMaxLines',
              field: 'adaptiveMaxLines',
              label: t('adaptiveMaxLines'),
              value: value?.adaptiveMaxLines,
              min: 5,
              max: 200,
              fallback: 30,
              writable: adaptiveWritable,
              save,
              status: statuses?.adaptiveMaxLines,
              t,
              hint: adaptiveHint,
              highlight: match(`${t('adaptiveMaxLines')} ${adaptiveHint ?? ''}`),
            }),
            h(NumberInput, {
              id: 'agy-policy-adaptiveDocsMaxLines',
              field: 'adaptiveDocsMaxLines',
              label: t('adaptiveDocsMaxLines'),
              value: value?.adaptiveDocsMaxLines,
              min: 10,
              max: 20000,
              fallback: 400,
              writable: adaptiveWritable,
              save,
              status: statuses?.adaptiveDocsMaxLines,
              t,
              hint: adaptiveHint,
              highlight: match(`${t('adaptiveDocsMaxLines')} ${adaptiveHint ?? ''}`),
            }),
          ),
        ]),
        card('cost', 'policyCostTitle', [
          h('div', { className: 'agy-grid-2', key: 'limits' },
            h(NumberInput, {
              id: 'agy-policy-softCallLimit',
              field: 'softCallLimit',
              label: t('softCallLimit'),
              value: value?.softCallLimit,
              min: 0,
              max: 500,
              fallback: 0,
              writable,
              save,
              status: statuses?.softCallLimit,
              t,
              hint: callLimit === 0 ? t('policyUnlimited') : undefined,
              highlight: match(`${t('softCallLimit')} ${callLimit === 0 ? t('policyUnlimited') : ''}`),
            }),
            h(NumberInput, {
              id: 'agy-policy-softTokenLimit',
              field: 'softTokenLimit',
              label: t('softTokenLimit'),
              value: value?.softTokenLimit,
              min: 0,
              max: 50_000_000,
              fallback: 0,
              writable,
              save,
              status: statuses?.softTokenLimit,
              t,
              hint: tokenLimit === 0 ? t('policyUnlimited') : undefined,
              highlight: match(`${t('softTokenLimit')} ${tokenLimit === 0 ? t('policyUnlimited') : ''}`),
            }),
          ),
        ]),
        card('agents', 'policyAgentsTitle', [
          h(TextInputField, {
            id: 'agy-policy-planAgent',
            field: 'planAgent',
            label: t('planAgent'),
            value: typeof value?.planAgent === 'string' ? value.planAgent : '',
            placeholder: 'dsh-readonly-planner',
            writable,
            save,
            status: statuses?.planAgent,
            t,
            trim: true,
            hint: t('planAgentHint'),
            highlight: match(`${t('planAgent')} ${t('planAgentHint')}`),
          }),
          h(TextInputField, {
            id: 'agy-policy-reviewAgent',
            field: 'reviewAgent',
            label: t('reviewAgent'),
            value: typeof value?.reviewAgent === 'string' ? value.reviewAgent : '',
            placeholder: 'dsh-diff-reviewer',
            writable,
            save,
            status: statuses?.reviewAgent,
            t,
            trim: true,
            hint: t('reviewAgentHint'),
            highlight: match(`${t('reviewAgent')} ${t('reviewAgentHint')}`),
          }),
          h('span', { className: 'agy-hint' }, t('policyAgentsHint')),
        ]),
      )
    }

    /** UX-04: hidden-window desktop notification policy (global). */
    function NotificationFields({ t, value, writable, save, statuses, matches, hasHostNotify }) {
      const enabled = value?.desktopNotifications !== false
      const thresholdWritable = writable && enabled
      const [permission, setPermission] = useState(() => currentDesktopNotificationPermission())
      const match = (text) => (typeof matches === 'function' ? matches(text) === true : false)
      const thresholdHint = enabled ? t('notificationThresholdHint') : fillTemplate(t('policyLinkedHint'), { label: t('desktopNotifications') })
      const syncPermission = () => setPermission(currentDesktopNotificationPermission())
      useEffect(() => {
        if (hasHostNotify === true) return undefined
        syncPermission()
        const view = typeof window !== 'undefined' ? window : undefined
        const doc = typeof document !== 'undefined' ? document : undefined
        view?.addEventListener?.('focus', syncPermission)
        doc?.addEventListener?.('visibilitychange', syncPermission)
        return () => {
          view?.removeEventListener?.('focus', syncPermission)
          doc?.removeEventListener?.('visibilitychange', syncPermission)
        }
      }, [hasHostNotify])
      const askPermission = async () => {
        const result = await requestDesktopNotificationPermission()
        if (result === 'granted' || result === 'denied' || result === 'unsupported') setPermission(result)
        else syncPermission()
      }
      const showPermissionRequest = enabled && hasHostNotify !== true && permission === 'default'
      return h('div', { className: match(`${t('notificationsTitle')} ${t('notificationsHint')}`) ? 'agy-tier agy-filter-hit' : 'agy-tier' },
        h('div', { className: 'agy-row' },
          h('span', { className: 'agy-row-label' }, t('notificationsTitle')),
          h('span', { className: 'agy-hint' }, t('notificationsHint')),
        ),
        h('label', {
          className: match(`${t('desktopNotifications')} ${t('desktopNotificationsHint')}`) ? 'agy-check agy-switch agy-filter-hit' : 'agy-check agy-switch',
          key: 'desktopNotifications',
        },
          h('input', {
            id: 'agy-behavior-desktopNotifications',
            type: 'checkbox',
            role: 'switch',
            checked: enabled,
            disabled: !writable,
            onChange: (event) => {
              const next = event.target.checked
              // Permission is requested only from this explicit user gesture;
              // loading the page or receiving snapshots never prompts.
              if (next && hasHostNotify !== true) void askPermission()
              void save('desktopNotifications', next)
            },
          }),
          h('span', null, t('desktopNotifications')),
          h(FieldStatus, { t, state: statuses?.desktopNotifications }),
        ),
        h('span', { className: 'agy-hint' }, t('desktopNotificationsHint')),
        showPermissionRequest
          ? h('div', { className: 'agy-notify-permission', key: 'notification-permission' }, [
              h('button', {
                id: 'agy-behavior-requestNotificationPermission',
                type: 'button',
                className: 'agy-btn agy-btn-sm',
                onClick: () => { void askPermission() },
              }, t('requestNotificationPermission')),
              h('span', { className: 'agy-hint' }, t('requestNotificationPermissionHint')),
            ])
          : null,
        h(NumberInput, {
          id: 'agy-behavior-notificationThresholdSeconds',
          field: 'notificationThresholdSeconds',
          label: t('notificationThreshold'),
          value: value?.notificationThresholdSeconds,
          min: 1,
          max: 3600,
          fallback: 30,
          writable: thresholdWritable,
          save,
          status: statuses?.notificationThresholdSeconds,
          t,
          hint: thresholdHint,
          highlight: match(`${t('notificationThreshold')} ${thresholdHint}`),
        }),
      )
    }

    /** Whether a usage bucket crosses the configured soft limits (UI-04). */
    function usageOver(bucket, limits) {
      const calls = typeof bucket?.calls === 'number' ? bucket.calls : 0
      const tokens = (typeof bucket?.input === 'number' ? bucket.input : 0)
        + (typeof bucket?.output === 'number' ? bucket.output : 0)
        + (typeof bucket?.thinking === 'number' ? bucket.thinking : 0)
      const callLimit = typeof limits?.softCallLimit === 'number' ? limits.softCallLimit : 0
      const tokenLimit = typeof limits?.softTokenLimit === 'number' ? limits.softTokenLimit : 0
      return {
        calls: callLimit > 0 && calls > callLimit,
        tokens: tokenLimit > 0 && tokens > tokenLimit,
      }
    }

    /**
     * Usage as two metric columns (today / last 7 days) — UI-04.
     *
     * Calls and the token metrics turn yellow when they exceed a configured
     * soft limit (0 means "no limit", the same rule the cost guard uses). The
     * cached share is a percentage, not a budget, so it never marks.
     */
    /**
     * Soft-limit consumption bars plus a cache-hit bar (UI-27).
     *
     * Shared by the settings UsageGrid and the orchestration process usage
     * card: callers pass plain numbers and the same `{ softCallLimit,
     * softTokenLimit }` shape the cost guard reads. A zero limit renders the
     * "no limit" wording instead of an empty bar; the cache bar always renders
     * because it is a ratio, not a budget.
     */
    function UsageBars({ calls, tokens, cachePct, limits, t, context, className, tokenLabel }) {
      const lookup = typeof t === 'function' ? t : (key => key)
      const callValue = typeof calls === 'number' && Number.isFinite(calls) ? calls : 0
      const tokenValue = typeof tokens === 'number' && Number.isFinite(tokens) ? tokens : 0
      const callLimit = typeof limits?.softCallLimit === 'number' && Number.isFinite(limits.softCallLimit)
        ? Math.max(0, limits.softCallLimit)
        : 0
      const tokenLimit = typeof limits?.softTokenLimit === 'number' && Number.isFinite(limits.softTokenLimit)
        ? Math.max(0, limits.softTokenLimit)
        : 0
      const cacheValue = typeof cachePct === 'number' && Number.isFinite(cachePct) ? Math.max(0, cachePct) : 0
      const bar = (key, label, used, limit, displayUsed, displayLimit) => {
        if (!(limit > 0)) {
          return h('div', {
            className: 'agy-usage-bar-row',
            key,
            'data-usage-metric': key,
            'data-unlimited': 'true',
          }, h('span', { className: 'agy-usage-bar-label', key: 'label' }, `${label} · ${lookup('policyUnlimited')}`))
        }
        const ratio = used / limit
        const pct = Math.max(0, Math.round(ratio * 100))
        const clamped = Math.max(0, Math.min(100, pct))
        return h('div', { className: 'agy-usage-bar-row', key, 'data-usage-metric': key }, [
          h('div', { className: 'agy-usage-bar-head', key: 'head' }, [
            h('span', { className: 'agy-usage-bar-label', key: 'label' }, `${label} ${displayUsed}/${displayLimit}`),
            h('span', { className: 'agy-usage-bar-pct', key: 'pct' }, `${pct}%`),
          ]),
          h('div', {
            key: 'bar',
            className: 'agy-usage-bar',
            role: 'progressbar',
            'aria-label': label,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': clamped,
            'data-tone': usageBarTone(ratio),
          }, h('span', { className: 'agy-usage-bar-fill', key: 'fill', style: { width: `${clamped}%` } })),
        ])
      }
      const cacheClamped = Math.max(0, Math.min(100, Math.round(cacheValue)))
      const cacheBar = h('div', { className: 'agy-usage-bar-row', key: 'cache', 'data-usage-metric': 'cache' }, [
        h('div', { className: 'agy-usage-bar-head', key: 'head' }, [
          h('span', { className: 'agy-usage-bar-label', key: 'label' }, lookup('statsCached')),
          h('span', { className: 'agy-usage-bar-pct', key: 'pct' }, `${Math.round(cacheValue)}%`),
        ]),
        h('div', {
          key: 'bar',
          className: 'agy-usage-bar',
          role: 'progressbar',
          'aria-label': lookup('statsCached'),
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': cacheClamped,
          'data-tone': 'info',
        }, h('span', { className: 'agy-usage-bar-fill', key: 'fill', style: { width: `${cacheClamped}%` } })),
      ])
      return h('div', {
        className: className === undefined ? 'agy-usage-bars' : `agy-usage-bars ${className}`,
        ...(context === undefined ? {} : { 'data-usage-context': context }),
      }, [
        bar('calls', lookup('statsCallsLabel'), callValue, callLimit, formatCount(callValue), formatCount(callLimit)),
        bar(
          'tokens',
          typeof tokenLabel === 'string' && tokenLabel.length > 0 ? tokenLabel : lookup('orchTokens'),
          tokenValue,
          tokenLimit,
          formatCount(tokenValue),
          formatCount(tokenLimit),
        ),
        cacheBar,
      ])
    }

    function UsageGrid({ stats, limits, t }) {
      if (stats === undefined || stats === null) {
        return h('span', { className: 'agy-hint' }, t('statsEmpty'))
      }
      let anyOver = false
      const metric = (key, label, value, over) => h('div', {
        key,
        className: 'agy-metric',
        'data-metric': key,
        'data-over': over ? 'true' : 'false',
      },
        h('span', { className: 'agy-metric-label' }, label),
        h('span', { className: 'agy-metric-value' }, value),
      )
      const columns = [
        { id: 'today', title: t('statsToday'), bucket: stats.today ?? {} },
        { id: 'week', title: t('statsWeek'), bucket: stats.week ?? {} },
      ].map(({ id, title, bucket }) => {
        const over = usageOver(bucket, limits)
        anyOver = anyOver || over.calls || over.tokens
        return h('div', { className: 'agy-metric-col', key: id, 'data-bucket': id },
          h('span', { className: 'agy-metric-col-title' }, title),
          h('div', { className: 'agy-metric-grid' },
            metric('calls', t('statsCallsLabel'), formatCount(bucket.calls ?? 0), over.calls),
            metric('input', t('statsInput'), formatCount(bucket.input ?? 0), over.tokens),
            metric('output', t('statsOutput'), formatCount(bucket.output ?? 0), over.tokens),
            metric('thinking', t('statsThinking'), formatCount(bucket.thinking ?? 0), over.tokens),
            metric('cache', t('statsCached'), `${typeof bucket.cacheHitPct === 'number' ? bucket.cacheHitPct : 0}%`, false),
          ),
          h(UsageBars, {
            key: 'bars',
            calls: typeof bucket.calls === 'number' ? bucket.calls : 0,
            tokens: (typeof bucket.input === 'number' ? bucket.input : 0)
              + (typeof bucket.output === 'number' ? bucket.output : 0)
              + (typeof bucket.thinking === 'number' ? bucket.thinking : 0),
            cachePct: typeof bucket.cacheHitPct === 'number' ? bucket.cacheHitPct : 0,
            limits,
            t,
            context: id,
          }),
        )
      })
      return h('div', { className: 'agy-usage' },
        h('div', { className: 'agy-metrics' }, ...columns),
        anyOver ? h('span', { className: 'agy-metric-warn', role: 'status' }, `⚠ ${t('costGuardWarn')}`) : null,
      )
    }

    /** Human-readable byte count for conversation disk usage. */
    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—'
      if (bytes < 1024) return `${Math.round(bytes)} B`
      const units = ['KB', 'MB', 'GB', 'TB']
      let value = bytes / 1024
      let index = 0
      while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1 }
      return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
    }

    /** Normalize a 0..1 or 0..100 percentage for display. */
    function normalPct(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
      const pct = value <= 1 ? value * 100 : value
      return Math.max(0, Math.min(100, Math.round(pct)))
    }

    /** PERF-03: account quota card (personal windows vs Workspace summary). */
    function QuotaPanel({ report, busy, supported, status, onRefresh, t }) {
      if (supported === false || report?.supported === false) {
        return h('div', { id: 'agy-quota-card', className: 'agy-tier agy-quota-card' },
          h('div', { className: 'agy-row' },
            h('span', { className: 'agy-row-label' }, t('quotaTitle')),
            h('span', { className: 'agy-hint' }, t('quotaUnsupported')),
          ),
        )
      }
      const groups = Array.isArray(report?.groups) ? report.groups : []
      const windows = Array.isArray(report?.windows) ? report.windows : []
      const workspace = report?.accountType === 'workspace' && report.workspace !== null && typeof report.workspace === 'object'
        ? report.workspace
        : undefined
      const items = workspace !== undefined && Array.isArray(workspace.items) ? workspace.items : []
      const anyLow = [...windows, ...items].some(item => typeof item?.remainingPercent === 'number' && item.remainingPercent <= 10)
      const bucketRow = (bucket, key) => {
        const pct = normalPct(bucket?.remainingPercent)
        const disabled = bucket?.disabled === true
        return h('div', {
          className: 'agy-quota-bucket',
          key,
          'data-disabled': disabled ? 'true' : 'false',
        }, [
          h('div', { className: 'agy-quota-bucket-head', key: 'head' }, [
            h('span', { className: 'agy-quota-bucket-name', key: 'name' }, bucket?.name ?? t('quotaRemaining')),
            disabled
              ? h('span', { className: 'agy-quota-bucket-pct', key: 'pct' }, t('quotaDisabled'))
              : pct === undefined ? null : h('span', { className: 'agy-quota-bucket-pct', key: 'pct' }, `${pct}% ${t('quotaRemaining')}`),
          ]),
          !disabled && pct !== undefined
            ? h('div', { className: 'agy-usage-bar', key: 'bar', 'data-tone': pct <= 10 ? 'danger' : (pct <= 30 ? 'warning' : 'ok') },
                h('span', { className: 'agy-usage-bar-fill', style: { width: `${pct}%` } }))
            : null,
          typeof bucket?.description === 'string' && bucket.description.length > 0
            ? h('span', { className: 'agy-quota-desc', key: 'desc' }, bucket.description)
            : null,
          !disabled && workspace === undefined && typeof bucket?.resetAt === 'string' && bucket.resetAt.length > 0
            ? h('span', { className: 'agy-quota-reset', key: 'reset' }, `${t('quotaResetAt')}: ${bucket.resetAt}`)
            : null,
        ])
      }
      let body
      if (report === undefined) {
        body = h('span', { className: 'agy-hint', key: 'empty' }, t('quotaHint'))
      } else if (report.ok === false) {
        body = h('div', { className: 'agy-notice agy-notice-err', role: 'alert', key: 'error' }, String(report.error ?? t('quotaFailed')))
      } else if (workspace !== undefined) {
        const headerParts = [workspace.name, workspace.plan].filter(part => typeof part === 'string' && part.length > 0)
        body = h('div', { className: 'agy-quota-body', key: 'workspace' }, [
          h('span', { className: 'agy-quota-account', key: 'account' }, `${t('quotaAccountWorkspace')}${headerParts.length > 0 ? ` · ${headerParts.join(' · ')}` : ''}`),
          typeof workspace.summary === 'string' && workspace.summary.length > 0
            ? h('span', { className: 'agy-quota-desc', key: 'summary' }, workspace.summary)
            : null,
          ...items.map((item, index) => bucketRow(item, `ws-${index}`)),
          items.length === 0 ? h('span', { className: 'agy-hint', key: 'no-items' }, t('quotaEmpty')) : null,
          h('span', { className: 'agy-hint', key: 'admin' }, t('quotaWorkspaceAdminHint')),
        ])
      } else if (groups.length > 0) {
        body = h('div', { className: 'agy-quota-body', key: 'personal' }, [
          h('span', { className: 'agy-quota-account', key: 'account' }, t('quotaAccountPersonal')),
          ...groups.map((group, groupIndex) => h('div', { className: 'agy-quota-group', key: `group-${groupIndex}` }, [
            h('span', { className: 'agy-quota-group-name', key: 'name' }, group?.name ?? t('quotaTitle')),
            typeof group?.description === 'string' && group.description.length > 0
              ? h('span', { className: 'agy-quota-desc', key: 'desc' }, group.description)
              : null,
            ...(Array.isArray(group?.buckets) ? group.buckets : []).map((bucket, bucketIndex) => bucketRow(bucket, `bucket-${groupIndex}-${bucketIndex}`)),
          ])),
        ])
      } else if (windows.length > 0) {
        body = h('div', { className: 'agy-quota-body', key: 'windows' }, [
          h('span', { className: 'agy-quota-account', key: 'account' }, t('quotaAccountPersonal')),
          ...windows.map((bucket, index) => bucketRow(bucket, `window-${index}`)),
        ])
      } else {
        body = h('div', { className: 'agy-quota-body', key: 'message' }, [
          typeof report.message === 'string' && report.message.length > 0
            ? h('span', { className: 'agy-quota-desc', key: 'message' }, report.message)
            : h('span', { className: 'agy-hint', key: 'empty' }, t('quotaEmpty')),
        ])
      }
      return h('div', { id: 'agy-quota-card', className: 'agy-tier agy-quota-card' }, [
        h('div', { className: 'agy-row', key: 'head' },
          h('span', { className: 'agy-row-label' }, t('quotaTitle')),
          h('span', { className: 'agy-hint' }, t('quotaHint')),
          h(FieldStatus, { t, state: status }),
        ),
        h('div', { className: 'agy-actions', key: 'actions' },
          h('button', {
            type: 'button',
            className: 'agy-btn agy-btn-sm agy-quota-refresh',
            disabled: busy === true || status?.state === 'saving',
            onClick: () => { void onRefresh?.() },
          }, busy === true || status?.state === 'saving' ? t('quotaLoading') : t('quotaRefresh')),
        ),
        body,
        anyLow ? h('span', { className: 'agy-hint agy-quota-low', role: 'status', key: 'low' }, t('quotaLowHint')) : null,
      ])
    }

    /** PERF-04: plugin conversation inventory and cleanup controls. */
    function ConversationsPanel({ report, result, busy, supported, status, confirm, onRefresh, onClean, onCompact, onConfirm, onCancel, t }) {
      if (supported === false || report?.supported === false) {
        return h('div', { id: 'agy-conversations-card', className: 'agy-tier agy-conversations-card' },
          h('div', { className: 'agy-row' },
            h('span', { className: 'agy-row-label' }, t('conversationsTitle')),
            h('span', { className: 'agy-hint' }, t('conversationsUnsupported')),
          ),
        )
      }
      const conversations = Array.isArray(report?.pluginConversations) ? report.pluginConversations : []
      const confirmText = confirm === 'compact' ? t('conversationsConfirmCompact') : t('conversationsConfirmClean')
      return h('div', { id: 'agy-conversations-card', className: 'agy-tier agy-conversations-card' }, [
        h('div', { className: 'agy-row', key: 'head' },
          h('span', { className: 'agy-row-label' }, t('conversationsTitle')),
          h('span', { className: 'agy-hint' }, t('conversationsHint')),
          h(FieldStatus, { t, state: status }),
        ),
        h('div', { className: 'agy-actions', key: 'actions' }, [
          h('button', {
            type: 'button',
            className: 'agy-btn agy-btn-sm',
            disabled: busy === true || status?.state === 'saving',
            key: 'refresh',
            onClick: () => { void onRefresh?.() },
          }, busy === true || status?.state === 'saving' ? t('conversationsLoading') : t('conversationsRefresh')),
          h('button', {
            type: 'button',
            className: 'agy-btn agy-btn-sm',
            disabled: busy === true || status?.state === 'saving' || !(report?.recordedCount > 0),
            key: 'compact',
            onClick: () => { void onCompact?.() },
          }, t('conversationsCompact')),
          h('button', {
            type: 'button',
            className: 'agy-btn agy-btn-sm',
            disabled: busy === true || status?.state === 'saving' || !(report?.recordedCount > 0),
            key: 'clean',
            onClick: () => { void onClean?.() },
          }, t('conversationsClean')),
        ]),
        confirm === undefined || confirm === null
          ? null
          : h('div', { className: 'agy-confirm-row', key: 'confirm', role: 'alert' }, [
              h('span', { className: 'agy-confirm-text', key: 'text' }, confirmText),
              h('button', { type: 'button', className: 'agy-btn agy-btn-sm agy-btn-danger', key: 'ok', disabled: busy === true, onClick: () => { void onConfirm?.() } }, t('conversationsConfirm')),
              h('button', { type: 'button', className: 'agy-btn agy-btn-sm', key: 'cancel', disabled: busy === true, onClick: () => { void onCancel?.() } }, t('conversationsCancel')),
            ]),
        report === undefined
          ? h('span', { className: 'agy-hint', key: 'empty' }, t('conversationsHint'))
          : report.ok === false
            ? h('div', { className: 'agy-notice agy-notice-err', role: 'alert', key: 'error' }, String(report.error ?? t('conversationsFailed')))
            : h('div', { className: 'agy-conversations-body', key: 'body' }, [
                h('div', { className: 'agy-conversations-summary', key: 'summary' }, [
                  h('span', { key: 'total' }, `${t('conversationsTotal')}: ${formatCount(report.totalCount ?? 0)}${typeof report.totalText === 'string' && report.totalText.length > 0 ? ` · ${report.totalText}` : ''}`),
                  h('span', { key: 'plugin' }, `${t('conversationsPlugin')}: ${formatCount(report.recordedCount ?? 0)} · ${formatBytes(report.pluginBytes)}`),
                  report.listedPluginCount !== undefined && report.listedPluginCount !== report.recordedCount
                    ? h('span', { className: 'agy-hint', key: 'listed' }, `${t('conversationsPlugin')}: ${formatCount(report.listedPluginCount)}`)
                    : null,
                ]),
                conversations.length === 0
                  ? h('span', { className: 'agy-hint', key: 'none' }, t('conversationsEmpty'))
                  : h('div', { className: 'agy-conversation-list', key: 'list' },
                      ...conversations.slice(0, 8).map((item, index) => h('div', { className: 'agy-conversation-row', key: item?.id ?? index }, [
                        h('span', { className: 'agy-conversation-id', key: 'id' }, middleEllipsis(String(item?.id ?? ''), 20)),
                        h('span', { className: 'agy-conversation-meta', key: 'meta' }, [item?.sizeText, item?.status, item?.modified].filter(Boolean).join(' · ')),
                        typeof item?.title === 'string' && item.title.length > 0 ? h('span', { className: 'agy-conversation-title', key: 'title' }, middleEllipsis(item.title, 60)) : null,
                      ]))),
              ]),
        result !== undefined && result !== null && result.ok === true
          ? h('span', { className: 'agy-hint agy-conversations-result', role: 'status', key: 'result' }, `${t('conversationsCleaned')}: ${formatCount(result.cleaned ?? 0)}`)
          : null,
      ])
    }

    /** OBS-02: 30-day quality trend rendered with pure CSS bars. */
    function QualityTrend({ stats, t }) {
      const quality = stats?.quality
      const trend = Array.isArray(stats?.trend) ? stats.trend : []
      if ((quality === undefined || quality === null) && trend.length === 0) return null
      const metric = (key, label, value) => h('div', { className: 'agy-trend-metric', key, 'data-metric': key }, [
        h('span', { className: 'agy-trend-metric-label', key: 'label' }, label),
        h('span', { className: 'agy-trend-metric-value', key: 'value' }, value),
      ])
      const maxCalls = trend.reduce((max, day) => Math.max(max, typeof day?.calls === 'number' ? day.calls : 0), 0)
      const maxTokens = trend.reduce((max, day) => {
        const tokens = (day?.input ?? 0) + (day?.output ?? 0) + (day?.thinking ?? 0)
        return Math.max(max, tokens)
      }, 0)
      const firstPass = normalPct(quality?.firstRoundPassRate)
      const avgRounds = typeof quality?.avgReviewRounds === 'number' && Number.isFinite(quality.avgReviewRounds)
        ? quality.avgReviewRounds.toFixed(1)
        : '—'
      const severity = quality?.severityDistribution !== null && typeof quality?.severityDistribution === 'object'
        ? quality.severityDistribution
        : (quality?.findingsBySeverity !== null && typeof quality?.findingsBySeverity === 'object' ? quality.findingsBySeverity : undefined)
      const severityText = severity === undefined
        ? '—'
        : ['blocker', 'major', 'minor', 'nit'].map(key => `${key[0].toUpperCase()}:${formatCount(severity[key] ?? 0)}`).join(' ')
      const avgCost = typeof quality?.avgCostPerTask === 'number' && Number.isFinite(quality.avgCostPerTask)
        ? formatCount(Math.round(quality.avgCostPerTask))
        : '—'
      const bars = trend.slice(-30).map((day, index) => {
        const calls = typeof day?.calls === 'number' ? day.calls : 0
        const tokens = (day?.input ?? 0) + (day?.output ?? 0) + (day?.thinking ?? 0)
        const height = maxCalls > 0 ? Math.max(4, Math.round((calls / maxCalls) * 100)) : (maxTokens > 0 ? Math.max(4, Math.round((tokens / maxTokens) * 100)) : 4)
        return h('span', {
          className: 'agy-trend-bar',
          key: day?.date ?? index,
          'data-date': day?.date,
          'data-calls': calls,
          style: { height: `${height}%` },
          title: `${day?.date ?? ''} · ${formatCount(calls)} calls`,
        })
      })
      return h('div', { className: 'agy-quality-trend', 'data-quality-trend': 'true' }, [
        h('div', { className: 'agy-row', key: 'head' },
          h('span', { className: 'agy-row-label' }, t('qualityTrendTitle')),
          h('span', { className: 'agy-hint' }, t('qualityTrendHint')),
        ),
        h('div', { className: 'agy-trend-metrics', key: 'metrics' }, [
          metric('firstPass', t('qualityFirstRoundPass'), firstPass === undefined ? '—' : `${firstPass}%`),
          metric('avgRounds', t('qualityAvgRounds'), avgRounds),
          metric('stalled', t('qualityStalled'), formatCount(quality?.stalledCount ?? 0)),
          metric('accepted', t('qualityAccepted'), formatCount(quality?.acceptedCount ?? 0)),
          metric('severity', t('qualitySeverity'), severityText),
          metric('avgCost', t('qualityAvgCost'), avgCost),
        ]),
        bars.length === 0
          ? h('span', { className: 'agy-hint', key: 'empty' }, t('qualityNoData'))
          : h('div', { className: 'agy-trend-bars', key: 'bars', role: 'img', 'aria-label': t('qualityTrendTitle') }, ...bars),
      ])
    }

    /** PERF-02: explicit `agy agents` probe and template export controls. */
    function AgentsPanel({ t, sessionId }) {
      const [report, setReport] = useState(undefined)
      const [busy, setBusy] = useState(undefined)
      const [error, setError] = useState(undefined)
      const run = async (action) => {
        setBusy(action)
        setError(undefined)
        try {
          const next = await postAgents(sessionId, action)
          setReport(next)
          if (next?.ok === false) setError(String(next.error ?? t('agentsFailed')))
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setBusy(undefined)
        }
      }
      const installed = Array.isArray(report?.installed) ? report.installed : []
      const exported = Array.isArray(report?.exported) ? report.exported : []
      return h('div', { id: 'agy-agents-card', className: 'agy-tier agy-agents-panel' }, [
        h('div', { className: 'agy-row', key: 'head' },
          h('span', { className: 'agy-row-label' }, t('agentsProbeTitle')),
          h('span', { className: 'agy-hint' }, t('agentsProbeHint')),
        ),
        h('div', { className: 'agy-actions', key: 'actions' }, [
          h('button', { type: 'button', className: 'agy-btn agy-btn-sm', key: 'probe', disabled: busy !== undefined, onClick: () => { void run('list') } },
            busy === 'list' ? t('agentsProbing') : t('agentsProbe')),
          h('button', { type: 'button', className: 'agy-btn agy-btn-sm', key: 'export', disabled: busy !== undefined, onClick: () => { void run('export') } },
            busy === 'export' ? t('agentsExporting') : t('agentsExport')),
        ]),
        h('span', { className: 'agy-hint', key: 'templates' }, t('agentsTemplatesHint')),
        error === undefined ? null : h('div', { className: 'agy-notice agy-notice-err', role: 'alert', key: 'error' }, error),
        report?.ok === true && report?.installed !== undefined
          ? h('div', { className: 'agy-agents-result', key: 'installed' }, installed.length === 0
              ? t('agentsNone')
              : `${t('agentsInstalled')}: ${installed.join(', ')}`)
          : null,
        report?.ok === true && exported.length > 0
          ? h('div', { className: 'agy-agents-result', key: 'exported' }, `${t('agentsExportedTo')}: ${report.directory ?? exported[0]}`)
          : null,
      ])
    }

    /**
     * Structured doctor groups for the checklist (UI-04).
     *
     * A report without any of the structured fields (an older Host) yields an
     * empty list, and the renderer falls back to `doctorLines` text. Missing
     * sub-fields are skipped, never thrown on.
     * @returns Array<{ id, title, items: Array<{ id, status, label, detail, advice? }> }>
     */
    function doctorSections(report, dict) {
      const lookup = key => (typeof dict === 'function' ? dict(key) : key)
      if (report === undefined || report === null || typeof report !== 'object') return []
      const groups = []
      const push = (id, titleKey, items) => {
        if (items.length > 0) groups.push({ id, title: lookup(titleKey), items })
      }

      const versionItems = []
      if (typeof report.error === 'string' && report.error.length > 0) {
        versionItems.push({ id: 'error', status: 'fail', label: lookup('doctorFailed'), detail: report.error, advice: lookup('doctorAdviceInstall') })
      }
      if (typeof report.executable?.resolved === 'string' && report.executable.resolved.length > 0) {
        versionItems.push({ id: 'executable', status: 'ok', label: lookup('doctorExecutable'), detail: report.executable.resolved })
      } else if (report.executable !== undefined) {
        versionItems.push({ id: 'executable', status: 'warn', label: lookup('doctorExecutable'), detail: lookup('doctorNotDetected'), advice: lookup('doctorAdviceInstall') })
      }
      if (typeof report.version === 'string' && report.version.length > 0) {
        versionItems.push({ id: 'version', status: 'ok', label: lookup('doctorVersion'), detail: report.version })
      } else if (report.version !== undefined || report.executable !== undefined) {
        versionItems.push({ id: 'version', status: 'warn', label: lookup('doctorVersion'), detail: lookup('doctorNotDetected'), advice: lookup('doctorAdviceInstall') })
      }
      push('version', 'doctorGroupVersion', versionItems)

      const authItems = []
      const auth = report.auth
      if (auth !== undefined && auth !== null && typeof auth === 'object') {
        const status = typeof auth.status === 'string' ? auth.status : 'unknown'
        if (status === 'ok') {
          authItems.push({ id: 'auth', status: 'ok', label: lookup('doctorAuth'), detail: lookup('doctorAuthOk') })
        } else if (status === 'signed-out') {
          authItems.push({
            id: 'auth',
            status: 'fail',
            label: lookup('doctorAuth'),
            detail: lookup('doctorAuthSignedOut'),
            advice: typeof auth.hint === 'string' && auth.hint.length > 0 ? auth.hint : lookup('doctorAdviceLogin'),
          })
        } else if (status === 'error') {
          authItems.push({
            id: 'auth',
            status: 'fail',
            label: lookup('doctorAuth'),
            detail: typeof auth.message === 'string' && auth.message.length > 0 ? auth.message : status,
            advice: lookup('doctorAdviceLogin'),
          })
        } else {
          authItems.push({ id: 'auth', status: 'warn', label: lookup('doctorAuth'), detail: status, advice: lookup('doctorAdviceLogin') })
        }
      }
      push('auth', 'doctorGroupAuth', authItems)

      const modelItems = []
      if (typeof auth?.modelCount === 'number') {
        modelItems.push({
          id: 'models',
          status: auth.modelCount > 0 ? 'ok' : 'warn',
          label: lookup('doctorModels'),
          detail: String(auth.modelCount),
          ...auth.modelCount > 0 ? {} : { advice: lookup('doctorAdviceModels') },
        })
      }
      push('models', 'doctorGroupModels', modelItems)

      const capabilityItems = []
      const capabilities = report.capabilities
      if (capabilities !== undefined && capabilities !== null && typeof capabilities === 'object') {
        for (const name of ['sandbox', 'settings', 'server', 'agent', 'streamJsonInput', 'usage', 'conversations']) {
          if (typeof capabilities[name] !== 'boolean') continue
          const labelKey = `doctorCap${name.charAt(0).toUpperCase()}${name.slice(1)}`
          capabilityItems.push({
            id: `cap-${name}`,
            status: capabilities[name] ? 'ok' : 'warn',
            label: lookup(labelKey),
            detail: capabilities[name] ? lookup('doctorAvailable') : lookup('doctorUnavailable'),
            ...capabilities[name] ? {} : { advice: lookup('doctorAdviceCapability') },
          })
        }
      }
      if (report.server !== undefined && report.server !== null && typeof report.server === 'object') {
        const serverStatus = report.server.status
        const statusKey = serverStatus === 'active'
          ? 'serverStatusActive'
          : serverStatus === 'inactive'
            ? 'serverStatusInactive'
            : serverStatus === 'unsupported' ? 'serverStatusUnsupported' : 'serverStatusUnknown'
        const message = typeof report.server.message === 'string' && report.server.message.length > 0
          ? report.server.message
          : (typeof report.server.error === 'string' && report.server.error.length > 0 ? report.server.error : undefined)
        const known = serverStatus === 'active' || serverStatus === 'inactive'
        capabilityItems.push({
          id: 'server',
          status: known ? 'ok' : 'warn',
          label: lookup('doctorServer'),
          detail: [lookup(statusKey), message].filter(Boolean).join(' · '),
          ...known ? {} : { advice: lookup('doctorAdviceServer') },
        })
      }
      push('capabilities', 'doctorGroupCapabilities', capabilityItems)

      const safetyItems = []
      const safety = report.safety
      if (safety !== undefined && safety !== null && typeof safety === 'object') {
        const state = value => (value === true ? lookup('safetyOn') : lookup('safetyOff'))
        const add = (field, key, safe, adviceKey) => {
          if (typeof safety[field] !== 'boolean') return
          safetyItems.push({
            id: `safety-${field}`,
            status: safe ? 'ok' : 'warn',
            label: lookup(key),
            detail: state(safety[field]),
            ...safe ? {} : { advice: lookup(adviceKey) },
          })
        }
        add('readOnlyMode', 'safetyReadOnly', safety.readOnlyMode === true, 'doctorAdviceSafety')
        add('sandbox', 'safetySandbox', safety.sandbox === true, 'doctorAdviceSafety')
        add('turbo', 'safetyTurbo', safety.turbo !== true, 'doctorAdviceTurbo')
        add('permissionDeny', 'safetyPermissionDeny', safety.permissionDeny === true, 'doctorAdviceSafety')
        if (typeof safety.sharedServer === 'boolean') {
          const attached = safety.sharedServer === true
          safetyItems.push({
            id: 'safety-sharedServer',
            status: attached ? 'warn' : 'ok',
            label: lookup('safetySharedServer'),
            detail: state(safety.sharedServer),
            ...attached ? { advice: lookup('doctorAdviceSharedServerOn') } : {},
          })
        }
        add('customReadOnlyAgent', 'safetyCustomAgent', safety.customReadOnlyAgent === true, 'doctorAdviceSafety')
      }
      push('safety', 'doctorGroupSafety', safetyItems)

      const runtimeItems = []
      if (typeof report.exposedTools?.toolsCount === 'number') {
        runtimeItems.push({ id: 'tools', status: 'ok', label: lookup('doctorTools'), detail: String(report.exposedTools.toolsCount) })
      }
      if (report.stateFile !== undefined && report.stateFile !== null) {
        const persisted = report.stateFile.persisted === true
        runtimeItems.push({
          id: 'stateFile',
          status: persisted ? 'ok' : 'warn',
          label: lookup('doctorStateFile'),
          detail: `${report.stateFile.path ?? '—'} (${persisted ? lookup('safetyOn') : lookup('safetyOff')}, ${report.stateFile.roots ?? 0})`,
          ...persisted ? {} : { advice: lookup('doctorAdviceStateFile') },
        })
      }
      if (report.repoConfig !== undefined && report.repoConfig !== null) {
        if (report.repoConfig.disabled === true) {
          runtimeItems.push({ id: 'repoConfig', status: 'ok', label: lookup('doctorRepoConfig'), detail: lookup('repoConfigDisabled') })
        } else {
          const present = report.repoConfig.present === true
          runtimeItems.push({
            id: 'repoConfig',
            status: present ? 'ok' : 'warn',
            label: lookup('doctorRepoConfig'),
            detail: present ? (Array.isArray(report.repoConfig.fields) ? report.repoConfig.fields.join(', ') : '—') : lookup('doctorNotDetected'),
            ...present ? {} : { advice: lookup('doctorAdviceRepoConfig') },
          })
          if (typeof report.repoConfig.status === 'string') {
            const trusted = report.repoConfig.status === 'trusted'
            runtimeItems.push({
              id: 'repoStatus',
              status: trusted ? 'ok' : 'warn',
              label: lookup('doctorRepoStatus'),
              detail: report.repoConfig.status,
              ...trusted ? {} : { advice: lookup('doctorAdviceRepoConfig') },
            })
          }
          for (const warning of Array.isArray(report.repoConfig.warnings) ? report.repoConfig.warnings : []) {
            runtimeItems.push({ id: `repoWarn-${warning}`, status: 'warn', label: lookup('doctorRepoConfig'), detail: warning })
          }
        }
      }
      push('runtime', 'doctorGroupRuntime', runtimeItems)

      return groups
    }

    /**
     * Render a doctor report as grouped ✓ / ⚠ / ✗ items (UI-04).
     *
     * A report with no structured fields falls back to the classic text lines.
     * The copy button always copies the untouched JSON report.
     */
    function DoctorReport({ report, t }) {
      const lookup = typeof t === 'function' ? t : (key => key)
      const { copied, markCopied, reset: resetCopied } = useCopyFeedback()
      const { copied: copiedCommandFeedback, markCopied: markCommandCopied, reset: resetCommandCopied } = useCopyFeedback()
      const [issuesOnly, setIssuesOnly] = useState(false)
      const [copiedCommand, setCopiedCommand] = useState(undefined)
      // A fresh report (another click) must not keep the old "copied" label or
      // the previous report's issues-only filter.
      useEffect(() => {
        resetCopied()
        resetCommandCopied()
        setCopiedCommand(undefined)
        setIssuesOnly(false)
      }, [report])
      const groups = doctorSections(report, lookup)
      if (groups.length === 0) {
        return h('pre', { className: 'agy-tool-pre' }, doctorLines(report, lookup).join('\n'))
      }
      const counts = { ok: 0, warn: 0, fail: 0 }
      for (const group of groups) {
        for (const item of group.items) {
          if (counts[item.status] !== undefined) counts[item.status] += 1
        }
      }
      const issueCount = counts.warn + counts.fail
      const visibleGroups = issuesOnly === true
        ? groups
            .map(group => ({ ...group, items: group.items.filter(item => item.status !== 'ok') }))
            .filter(group => group.items.length > 0)
        : groups
      const copy = () => {
        const clipboard = typeof navigator !== 'undefined' ? navigator?.clipboard : undefined
        if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
        let payload
        try {
          payload = JSON.stringify(report, null, 2)
        } catch {
          return
        }
        void Promise.resolve(clipboard.writeText(payload)).then(() => markCopied(), () => {})
      }
      const copyCommand = (command) => {
        const clipboard = typeof navigator !== 'undefined' ? navigator?.clipboard : undefined
        if (clipboard === undefined || typeof clipboard.writeText !== 'function' || typeof command !== 'string' || command.length === 0) return
        void Promise.resolve(clipboard.writeText(command)).then(() => {
          setCopiedCommand(command)
          markCommandCopied()
        }, () => {})
      }
      return h('div', { className: 'agy-doctor' }, [
        h('div', { className: 'agy-doctor-toolbar', key: 'toolbar' }, [
          h('span', { className: 'agy-doctor-summary', key: 'summary' }, `✓ ${counts.ok} · ⚠ ${counts.warn} · ✗ ${counts.fail}`),
          h('button', {
            type: 'button',
            key: 'filter',
            className: issuesOnly === true ? 'agy-doctor-filter agy-doctor-filter-on' : 'agy-doctor-filter',
            'aria-pressed': issuesOnly === true ? 'true' : 'false',
            onClick: () => setIssuesOnly(value => value !== true),
          }, `${lookup('doctorIssuesOnly')} ${issueCount}`),
          h('button', {
            type: 'button',
            key: 'copy',
            className: 'agy-btn agy-btn-sm agy-btn-ghost',
            onClick: copy,
          }, copied === true ? lookup('doctorCopied') : lookup('doctorCopyRaw')),
        ]),
        issuesOnly === true && visibleGroups.length === 0
          ? h('div', { className: 'agy-doctor-empty agy-hint', key: 'empty', role: 'status' }, lookup('doctorNoIssues'))
          : null,
        ...visibleGroups.map(group => h('div', { key: group.id, className: 'agy-doctor-group', 'data-group': group.id }, [
          h('span', { className: 'agy-doctor-group-title', key: 'title' }, group.title),
          ...group.items.map((item) => {
            const command = item.advice === undefined ? undefined : doctorAdviceCommand(item.advice)
            return h('div', { key: item.id, className: 'agy-doctor-item', 'data-status': item.status }, [
              h('span', { className: 'agy-doctor-glyph', key: 'glyph' }, item.status === 'ok' ? '✓' : (item.status === 'warn' ? '⚠' : '✗')),
              h('div', { className: 'agy-doctor-item-body', key: 'body' }, [
                h('span', { className: 'agy-doctor-item-label', key: 'label' }, `${item.label}: ${item.detail}`),
                item.advice === undefined
                  ? null
                  : h('div', { className: 'agy-doctor-advice-row', key: 'advice' }, [
                      h('span', { className: 'agy-doctor-advice', key: 'text' }, item.advice),
                      command === undefined
                        ? null
                        : h('button', {
                            type: 'button',
                            className: 'agy-orch-copy agy-doctor-copy-cmd',
                            key: 'cmd',
                            title: `${lookup('doctorCopyCommand')}: ${command}`,
                            'data-command': command,
                            onClick: () => copyCommand(command),
                          }, copiedCommandFeedback === true && copiedCommand === command
                            ? lookup('doctorCopied')
                            : lookup('doctorCopyCommand')),
                    ]),
              ]),
            ])
          }),
        ])),
      ])
    }

    /** Computed style lookup that tolerates the test shim and absent `window`. */
    function computedStyleOf(node) {
      try {
        return typeof window !== 'undefined' && window !== null && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(node)
          : undefined
      } catch {
        return undefined
      }
    }

    /** Nearest ancestor that actually scrolls vertically. */
    function findVerticalScrollParent(element) {
      let node = element?.parentElement
      while (node && node.nodeType !== 9) {
        const style = computedStyleOf(node)
        const overflow = `${style?.overflowY ?? ''} ${style?.overflow ?? ''}`
        if (/(auto|scroll|overlay)/.test(overflow)) return node
        node = node.parentElement
      }
      return undefined
    }

    /**
     * Scroll a settings group to just below the sticky contents rail.
     *
     * `scrollIntoView` only knows about CSS scroll margins; it cannot account
     * for a host scroll container's padding or for a sticky rail whose meta row
     * wraps to a second line. Calculate the target offset from the real
     * container and rail geometry instead, then fall back to window scrolling
     * or `scrollIntoView` when no measurable container exists.
     */
    function scrollSettingsSection(target, nav, reduceMotion = false) {
      if (!target) return false
      const behavior = reduceMotion === true ? 'auto' : 'smooth'
      const gap = 12
      const navRect = nav?.getBoundingClientRect?.()
      const navHeight = Number(navRect?.height) || 0
      const navStyle = nav === undefined || nav === null ? undefined : computedStyleOf(nav)
      const stickyTop = /^(sticky|fixed)$/.test(String(navStyle?.position ?? ''))
        ? (Number.parseFloat(String(navStyle?.top ?? '0')) || 0)
        : 0
      const reserved = navHeight + stickyTop + gap
      const targetRect = target.getBoundingClientRect?.()
      const container = findVerticalScrollParent(target)
      const containerRect = container?.getBoundingClientRect?.()
      if (container && containerRect && targetRect && typeof targetRect.top === 'number' && typeof containerRect.top === 'number') {
        const current = Number.isFinite(container.scrollTop) ? container.scrollTop : 0
        const top = Math.max(0, Math.round(current + targetRect.top - containerRect.top - reserved))
        if (typeof container.scrollTo === 'function') {
          container.scrollTo({ top, behavior })
          return true
        }
        if (typeof container.scrollTop === 'number') {
          container.scrollTop = top
          return true
        }
      }
      const view = typeof window !== 'undefined' && window !== null ? window : undefined
      if (view && targetRect && typeof targetRect.top === 'number' && typeof view.scrollTo === 'function') {
        const doc = typeof document !== 'undefined' && document !== null ? document : undefined
        const root = doc?.scrollingElement ?? doc?.documentElement
        const current = Number.isFinite(root?.scrollTop) ? root.scrollTop : (Number.isFinite(view.scrollY) ? view.scrollY : 0)
        const top = Math.max(0, Math.round(current + targetRect.top - reserved))
        view.scrollTo({ top, behavior })
        return true
      }
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior, block: 'start' })
        return true
      }
      return false
    }

    /**
     * The bundle's configuration card on its Plugins page.
     *
     * UI-02 reorganises it into five collapsible groups (overview, models &
     * scenes, collaboration behaviour, review & safety, diagnostics). The fold
     * state is client-only and survives a reload via localStorage. UI-03 moves
     * save feedback from one page-wide note to each field (and a group summary
     * in the header), with debounced writes and rollback on failure.
     */
    function SettingsCard({ t, sessionId, hasHostNotify }) {
      const form = t.form
      const snapshot = useForm(form)
      const [remote, setRemote] = useState(undefined)
      const [doctor, setDoctor] = useState(undefined)
      const [doctorBusy, setDoctorBusy] = useState(false)
      const [quota, setQuota] = useState(undefined)
      const [quotaBusy, setQuotaBusy] = useState(false)
      const [conversations, setConversations] = useState(undefined)
      const [conversationResult, setConversationResult] = useState(undefined)
      const [conversationConfirm, setConversationConfirm] = useState(undefined)
      const [conversationsBusy, setConversationsBusy] = useState(false)
      const [fieldState, setFieldState] = useState({})
      const [foldState, setFoldState] = useState(readFoldState)
      const [navActive, setNavActive] = useState('overview')
      const [filterQuery, setFilterQuery] = useState('')
      const filterInputRef = useRef(undefined)
      const seqRef = useRef(undefined)
      if (seqRef.current === undefined) seqRef.current = {}
      const fadeRef = useRef(undefined)
      if (fadeRef.current === undefined) fadeRef.current = {}
      const scrollCancelRef = useRef(undefined)
      useEffect(() => {
        let alive = true
        void fetchConfig().then((data) => { if (alive) setRemote(data) }, () => {})
        return () => {
          alive = false
          for (const handle of Object.values(fadeRef.current ?? {})) cancelLater(handle)
          if (fadeRef.current !== undefined) fadeRef.current = {}
          try { scrollCancelRef.current?.() } catch {}
          scrollCancelRef.current = undefined
        }
      }, [])

      // UI-27: '/' jumps to the settings filter unless the user is already
      // typing in a control; Escape in the filter clears it (handled on the
      // input itself). No extra requests are involved.
      useEffect(() => {
        if (typeof document === 'undefined' || document === null || typeof document.addEventListener !== 'function') return undefined
        const onKey = (event) => {
          if (event?.key !== '/' || event.metaKey === true || event.ctrlKey === true || event.altKey === true) return
          const target = event.target
          const tag = typeof target?.tagName === 'string' ? target.tagName.toLowerCase() : ''
          if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable === true) return
          event.preventDefault?.()
          try { filterInputRef.current?.focus?.() } catch {}
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener?.('keydown', onKey)
      }, [])

      // Scroll-spy for the sticky settings rail. IntersectionObserver works
      // inside whichever scroll container the host page provides; test shims
      // without it keep the clicked section highlighted.
      useEffect(() => {
        if (typeof IntersectionObserver !== 'function') return undefined
        if (typeof document === 'undefined' || document === null || typeof document.querySelectorAll !== 'function') return undefined
        const sections = [...document.querySelectorAll('.agy-group[data-group]')]
        if (sections.length === 0) return undefined
        const shown = new Map()
        const observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const entryId = entry?.target?.getAttribute?.('data-group')
            if (typeof entryId !== 'string' || entryId.length === 0) continue
            if (entry.isIntersecting === true) shown.set(entryId, entry.boundingClientRect?.top ?? 0)
            else shown.delete(entryId)
          }
          if (shown.size === 0) return
          const first = [...shown.entries()].sort((a, b) => a[1] - b[1])[0][0]
          if (SETTINGS_SECTIONS.some(section => section.id === first)) setNavActive(first)
        }, { rootMargin: '-12% 0px -72% 0px', threshold: [0, 0.1] })
        for (const section of sections) observer.observe(section)
        return () => observer.disconnect()
      }, [foldState])

      if (form === undefined) {
        return h('div', { className: 'agy-card' },
          h('span', { className: 'agy-hint' }, t.t('noForm')),
        )
      }

      const value = snapshot?.value ?? {}
      const statuses = fieldState ?? {}
      const fold = foldState ?? {}
      const writable = snapshot?.writable === true
      const catalog = typeof value.modelCatalog === 'string' && value.modelCatalog.length > 0
        ? value.modelCatalog.split('\n').filter(id => id.length > 0)
        : []

      const setField = (field, state) => {
        setFieldState((previous) => {
          const base = previous ?? {}
          if (state === undefined) {
            const next = { ...base }
            delete next[field]
            return next
          }
          return { ...base, [field]: state }
        })
      }

      /**
       * Run one write with per-field status and last-write-wins bookkeeping.
       *
       * Each field has its own sequence number: an older save that resolves (or
       * fails) after a newer one for the same field must not overwrite the
       * newer status. Different fields never touch each other's status.
       */
      const runAction = async (field, action, kind = 'save') => {
        const seq = (seqRef.current[field] ?? 0) + 1
        seqRef.current[field] = seq
        const pendingFade = fadeRef.current[field]
        if (pendingFade !== undefined) {
          cancelLater(pendingFade)
          delete fadeRef.current[field]
        }
        setField(field, { state: 'saving', kind })
        try {
          await action()
          if (seqRef.current[field] !== seq) return true
          setField(field, { state: 'ok', kind })
          fadeRef.current[field] = later(() => {
            delete fadeRef.current[field]
            if (seqRef.current[field] === seq) setField(field, undefined)
          }, SAVE_NOTE_FADE_MS)
          return true
        } catch (error) {
          if (seqRef.current[field] !== seq) return true
          const message = typeof error?.message === 'string' && error.message.length > 0
            ? error.message.slice(0, 160)
            : undefined
          setField(field, { state: 'err', kind, message })
          return false
        }
      }

      /** Save one form field (always `set`, never `unset`; empty string is explicit). */
      const save = (field, next) => runAction(field, () => form.set(field, next))

      const persistFold = (next) => {
        setFoldState(next)
        writeFoldState(next)
      }

      const groupOpen = (id) => fold[id] ?? SETTINGS_GROUP_OPEN[id] ?? true

      const setGroupOpen = (id, open) => {
        if (groupOpen(id) === open) return
        persistFold({ ...fold, [id]: open })
      }

      /**
       * Bring one settings section into view after React commits an opened
       * body. Two frames wait for the host's scroll container to lay out the
       * new content before measuring the real target and sticky rail.
       */
      const scrollToSection = (id, targetSelector) => {
        try { scrollCancelRef.current?.() } catch {}
        scrollCancelRef.current = undefined
        const run = () => {
          try {
            if (typeof document === 'undefined' || document === null || typeof document.querySelector !== 'function') return
            const target = typeof targetSelector === 'string' && targetSelector.length > 0
              ? document.querySelector(targetSelector)
              : document.querySelector(`.agy-group[data-group="${id}"]`)
            const nav = document.querySelector('.agy-settings-nav')
            const view = typeof window !== 'undefined' ? window : undefined
            const reduce = typeof view?.matchMedia === 'function'
              ? view.matchMedia('(prefers-reduced-motion: reduce)').matches === true
              : false
            scrollSettingsSection(target, nav, reduce)
          } catch {}
        }
        const view = typeof window !== 'undefined' ? window : undefined
        if (view && typeof view.requestAnimationFrame === 'function') {
          let second
          const first = view.requestAnimationFrame(() => {
            second = view.requestAnimationFrame(() => {
              scrollCancelRef.current = undefined
              run()
            })
          })
          scrollCancelRef.current = () => {
            try { view.cancelAnimationFrame?.(first) } catch {}
            if (second !== undefined) {
              try { view.cancelAnimationFrame?.(second) } catch {}
            }
          }
          return
        }
        const handle = later(run, 0)
        scrollCancelRef.current = () => cancelLater(handle)
      }

      const navigateTo = (id, targetSelector) => {
        setNavActive(id)
        setGroupOpen(id, true)
        scrollToSection(id, targetSelector)
      }

      const toggleGroup = (id) => {
        const open = groupOpen(id)
        setNavActive(id)
        persistFold({ ...fold, [id]: !open })
        if (!open) scrollToSection(id)
      }

      const toggleAllGroups = () => {
        const allOpen = SETTINGS_SECTIONS.every(section => groupOpen(section.id))
        const next = { ...fold }
        for (const section of SETTINGS_SECTIONS) next[section.id] = !allOpen
        persistFold(next)
      }

      const groupStatus = (fields) => {
        const list = fields.map(field => statuses[field]).filter(state => state !== undefined && state !== null)
        if (list.length === 0) return undefined
        const failed = list.find(state => state.state === 'err')
        if (failed !== undefined) return failed
        const busy = list.find(state => state.state === 'saving')
        if (busy !== undefined) return busy
        // Keep the first state's `kind` so a read-only action's header does not
        // turn into a "saved" label (review round 1).
        return list[0]
      }

      /** Ask the Host row to re-read `agy models` (moved to the models group header). */
      const refreshModels = async () => {
        await runAction('models', async () => {
          const data = await configStore.save({ refreshModels: true })
          const result = data?.refreshModels
          if (result !== undefined && result !== null && result.refreshed === false) {
            const reason = typeof result.reason === 'string' && result.reason.length > 0
              ? result.reason
              : t.t('modelsFailed')
            throw new Error(reason)
          }
          if (data !== undefined && (result === undefined || result === null || result.refreshed === true)) setRemote(data)
        }, 'models')
      }

      /**
       * Apply a scene in ONE write.
       *
       * The old handler called `form.set` up to nine times, so one click drove
       * nine DSH profile re-compositions and left a half-applied scene behind if
       * one of them failed (V1-UX-01). `enabled` is deliberately not part of
       * the payload: a scene chooses models, it must not silently re-enable a
       * tier the user switched off.
       */
      const applyPreset = async (preset) => {
        if (preset === undefined) return
        const tiers = sceneTierPayload(preset)
        if (Object.keys(tiers).length === 0) return
        await runAction('scene', async () => {
          const data = await configStore.save({ scope: 'global', tiers })
          if (data !== undefined) setRemote(data)
        })
      }

      /** Re-read the cumulative usage block on demand (V1-UX-01). */
      const refreshStats = async () => {
        await runAction('stats', async () => {
          setRemote(await fetchConfig())
        }, 'stats')
      }

      const runDoctor = async (reveal = false) => {
        setDoctorBusy(true)
        const ok = await runAction('doctor', async () => {
          setDoctor(await postDoctor())
        }, 'doctor')
        setDoctorBusy(false)
        if (reveal === true && ok) {
          navigateTo('diagnostics')
        }
      }

      /** PERF-03: manual account quota probe (never polled). */
      const refreshQuota = async () => {
        setQuotaBusy(true)
        await runAction('quota', async () => {
          const report = await postUsage(sessionId)
          setQuota(report)
          if (report !== undefined && report !== null && report.ok === false) {
            throw new Error(String(report.error ?? t.t('quotaFailed')))
          }
        }, 'quota')
        setQuotaBusy(false)
      }

      /** PERF-04: manual conversation inventory / cleanup. */
      const refreshConversations = async () => {
        setConversationsBusy(true)
        await runAction('conversations', async () => {
          const report = await postConversations(sessionId)
          setConversations(report)
          if (report !== undefined && report !== null && report.ok === false) {
            throw new Error(String(report.error ?? t.t('conversationsFailed')))
          }
        }, 'conversations')
        setConversationsBusy(false)
      }
      const cleanupConversations = async (mode) => {
        setConversationsBusy(true)
        await runAction('conversations', async () => {
          const result = await postConversations(sessionId, mode)
          setConversationResult(result)
          if (result !== undefined && result !== null && result.ok === false) {
            throw new Error(String(result.error ?? t.t('conversationsFailed')))
          }
          setConversationConfirm(undefined)
          const report = await postConversations(sessionId)
          setConversations(report)
        }, 'conversations')
        setConversationsBusy(false)
      }

      // Overview summaries (UI-02 group 1): activation source, check summary,
      // today's usage. All of them are derived from data already fetched on
      // demand — no extra request is issued for the overview.
      const overviewActivation = remote === undefined
        ? t.t('overviewUnknown')
        : `${remote.active === true ? t.t('overviewActiveOn') : t.t('overviewActiveOff')}${typeof remote.activeSource === 'string' && remote.activeSource.length > 0 ? ` · ${activeSourceLabel(remote.activeSource, t.t)}` : ''}`

      let doctorSummary = t.t('overviewDoctorNone')
      let doctorTone = 'muted'
      if (doctor !== undefined) {
        const groups = doctorSections(doctor, t.t)
        if (groups.length === 0) {
          const failed = typeof doctor.error === 'string' && doctor.error.length > 0
          doctorSummary = failed
            ? `${t.t('doctorFailed')}: ${doctor.error}`
            : t.t('doctorTitle')
          doctorTone = failed ? 'danger' : 'muted'
        } else {
          const counts = { ok: 0, warn: 0, fail: 0 }
          for (const group of groups) {
            for (const item of group.items) {
              if (counts[item.status] !== undefined) counts[item.status] += 1
            }
          }
          doctorSummary = fillTemplate(t.t('overviewDoctorSummary'), counts)
          doctorTone = counts.fail > 0 ? 'danger' : (counts.warn > 0 ? 'warning' : 'success')
        }
      }

      const today = remote?.stats?.today
      const overviewUsage = today === undefined
        ? t.t('statsEmpty')
        : fillTemplate(t.t('overviewUsageSummary'), {
            calls: formatCount(today.calls ?? 0),
            tokens: formatCount((today.input ?? 0) + (today.output ?? 0) + (today.thinking ?? 0)),
            hit: typeof today.cacheHitPct === 'number' ? today.cacheHitPct : 0,
          })
      const todayOver = today === undefined
        ? { calls: false, tokens: false }
        : usageOver(today, { softCallLimit: value.softCallLimit, softTokenLimit: value.softTokenLimit })
      const usageTone = todayOver.calls || todayOver.tokens ? 'warning' : 'muted'
      const activationTone = remote === undefined ? 'muted' : (remote.active === true ? 'ok' : 'muted')

      // UI-27 settings filter: match group titles/hints plus every field label
      // and hint rendered in that group, all from the existing dictionaries.
      const filterText = (typeof filterQuery === 'string' ? filterQuery : '').trim().toLowerCase()
      const filterActive = filterText.length > 0
      const matchesText = (text) => filterActive && String(text ?? '').toLowerCase().includes(filterText)
      const groupSearchKeys = {
        overview: ['groupOverview', 'groupOverviewHint', 'overviewActivation', 'overviewDoctor', 'overviewUsage', 'overviewActiveOn', 'overviewActiveOff', 'overviewUnknown', 'overviewDoctorNone', 'overviewDoctorSummary', 'overviewUsageSummary', 'statsEmpty'],
        models: ['groupModels', 'groupModelsHint', 'matrixTier', 'model', 'effort', 'tierPlan', 'tierConsult', 'tierReview', 'tierPlanHint', 'tierConsultHint', 'tierReviewHint', 'modelPlaceholder', 'effortDefault', 'modelHint', 'modelPickerHint', 'listModels', 'presetTitle', 'presetHint', 'presetFrugal', 'presetBalanced', 'presetStrict', 'presetTaglineFrugal', 'presetTaglineBalanced', 'presetTaglineStrict', 'settingsSceneApply', 'settingsSceneActive', 'catalogAt', 'modelsEmpty'],
        behavior: ['groupBehavior', 'groupBehaviorHint', 'activationTitle', 'activationHint', 'activationGlobal', 'activationPresets', 'delegationTitle', 'delegationDesc', 'allowSubagents', 'maxChildren', 'maxDepth', 'behaviorTitle', 'skipStartup', 'skipStartupHint', 'interruptOnMsg', 'interruptOnMsgHint', 'behaviorGlobalHint', 'notificationsTitle', 'notificationsHint', 'desktopNotifications', 'desktopNotificationsHint', 'requestNotificationPermission', 'requestNotificationPermissionHint', 'notificationThreshold', 'notificationThresholdHint'],
        review: ['groupReview', 'groupReviewHint', 'preflightTitle', 'preflightHint', 'preflightCommand', 'preflightPlaceholder', 'preflightTimeout', 'preflightNote', 'strategyTitle', 'policyTrustTitle', 'policyCliTitle', 'policyAdaptiveTitle', 'policyCostTitle', 'policyAgentsTitle', 'policyRepoPreflightBadge', 'policyRepoPreflightWarn', 'policyUnlimited', 'policyLinkedHint', 'repoConfigAllow', 'redactSecrets', 'repoPreflightAllow', 'cliSandbox', 'cliPermissionDeny', 'cliTurbo', 'cliTurboOffHint', 'serverMode', 'serverModeStandalone', 'serverModeAttach', 'serverModeNoServer', 'serverModeHint', 'project', 'projectPlaceholder', 'projectHint', 'remoteAgent', 'remoteAgentHint', 'largeDiffMode', 'largeDiffRepo', 'largeDiffStrict', 'cliDisableSlash', 'cliPassRoots', 'cliAllowedRoots', 'cliAllowedRootsHint', 'adaptiveReview', 'adaptiveTinyCode', 'adaptiveMaxLines', 'adaptiveDocsMaxLines', 'softCallLimit', 'softTokenLimit', 'planAgent', 'planAgentHint', 'reviewAgent', 'reviewAgentHint', 'policyAgentsHint'],
        diagnostics: ['groupDiagnostics', 'groupDiagnosticsHint', 'doctorTitle', 'doctorHint', 'doctorRun', 'doctorRunning', 'statsTitle', 'statsHint', 'statsRefresh', 'statsRefreshing', 'statsToday', 'statsWeek', 'statsCached', 'statsInput', 'statsOutput', 'statsThinking', 'quotaTitle', 'quotaHint', 'conversationsTitle', 'conversationsHint', 'qualityTrendTitle', 'qualityTrendHint'],
      }
      const groupMatches = {}
      for (const section of SETTINGS_SECTIONS) {
        const keys = groupSearchKeys[section.id] ?? [section.labelKey]
        const haystack = [section.labelKey, ...keys].map(key => t.t(key)).join(' ').toLowerCase()
        groupMatches[section.id] = !filterActive || haystack.includes(filterText)
      }
      const matchedGroupCount = SETTINGS_SECTIONS.filter(section => groupMatches[section.id]).length
      const groupExpanded = (id) => (filterActive ? groupMatches[id] === true : groupOpen(id))
      const groupHidden = (id) => filterActive && groupMatches[id] !== true
      const groupHighlighted = (id) => filterActive && groupMatches[id] === true
      const clearFilter = () => setFilterQuery('')

      const readonlyReason = snapshot?.writable !== true
        ? (typeof snapshot?.reason === 'string' && snapshot.reason.length > 0
            ? snapshot.reason
            : (typeof snapshot?.readonlyReason === 'string' && snapshot.readonlyReason.length > 0 ? snapshot.readonlyReason : undefined))
        : undefined

      const summaryIcons = { activation: 'activity', doctor: 'shield', usage: 'gauge' }
      const summaryItem = (key, label, text, tone, onClick) => h('button', {
        type: 'button',
        className: matchesText(`${label} ${text}`) ? 'agy-summary-item agy-filter-hit' : 'agy-summary-item',
        key,
        'data-summary': key,
        'data-tone': tone ?? 'muted',
        title: text,
        onClick,
      },
        h('span', { className: 'agy-summary-label' },
          h(AgyIcon, { name: summaryIcons[key] ?? 'spark', size: 14 }),
          label,
        ),
        h('span', { className: 'agy-summary-value' }, text),
      )

      const scenePresets = Array.isArray(remote?.presets) && remote.presets.length > 0 ? remote.presets : SCENE_PRESETS
      const activePresetId = scenePresets.find(preset => presetMatchesValue(preset, value))?.id
      const savingFields = Object.values(statuses).filter(state => state?.state === 'saving').length
      const failedFields = Object.values(statuses).filter(state => state?.state === 'err').length
      const navStatus = failedFields > 0
        ? { tone: 'danger', text: fillTemplate(t.t('settingsErrorCount'), { count: failedFields }) }
        : savingFields > 0
          ? { tone: 'brand', text: t.t('settingsSavingCount') }
          : { tone: 'ok', text: t.t('settingsSaved') }
      const allGroupsOpen = SETTINGS_SECTIONS.every(section => groupOpen(section.id))
      const tierFields = TIERS.flatMap(tier => [`${tier.id}Model`, `${tier.id}Effort`, `${tier.id}Enabled`])
      const reviewFields = [
        'preflightCommand', 'preflightTimeoutSeconds', 'allowRepoConfig', 'redactSecrets', 'allowRepoPreflight',
        'cliSandbox', 'cliPermissionDeny', 'cliTurbo', 'serverMode', 'project', 'remoteAgent', 'largeDiffMode', 'planAgent', 'reviewAgent',
        'disableSlashCommands', 'passAllowedRootsToCli', 'allowedRoots', 'adaptiveReview',
        'adaptiveTinyCode', 'adaptiveMaxLines', 'adaptiveDocsMaxLines', 'softCallLimit', 'softTokenLimit',
      ]

      return h('div', { className: 'agy-card' },
        h('div', { className: 'agy-head agy-hero' },
          h('span', { className: 'agy-hero-icon', 'aria-hidden': 'true' }, h(AgyIcon, { name: 'spark', size: 22 })),
          h('span', { className: 'agy-hero-copy' },
            h(Eyebrow, { text: t.t('heroEyebrow') }),
            h('span', { className: 'agy-title' }, t.t('title')),
            h('span', { className: 'agy-desc' }, t.t('description')),
          ),
        ),
        h(SettingsNav, {
          t: t.t,
          active: navActive,
          onSelect: navigateTo,
          allOpen: allGroupsOpen,
          onToggleAll: toggleAllGroups,
          status: navStatus,
          filterQuery,
          onFilterChange: setFilterQuery,
          onFilterClear: clearFilter,
          filterInputRef,
          matchCount: matchedGroupCount,
          disabled: snapshot?.writable !== true,
        }),
        snapshot?.writable !== true
          ? h('div', { className: 'agy-readonly-banner', role: 'status' },
              `⚠ ${t.t('readonly')}${readonlyReason === undefined ? '' : ` ${readonlyReason}`}`)
          : null,
        filterActive && matchedGroupCount === 0
          ? h('div', { className: 'agy-filter-empty agy-hint', role: 'status', key: 'filter-empty' }, t.t('settingsFilterEmpty'))
          : null,

        // 1 — overview: activation source, check summary, today's usage.
        h(SettingsGroup, {
          id: 'overview',
          title: t.t('groupOverview'),
          hint: t.t('groupOverviewHint'),
          open: groupExpanded('overview'),
          onToggle: toggleGroup,
          hidden: groupHidden('overview'),
          highlighted: groupHighlighted('overview'),
          t: t.t,
          children: [
          h('div', { className: 'agy-group-summary' },
            summaryItem('activation', t.t('overviewActivation'), overviewActivation, activationTone, () => navigateTo('behavior')),
            summaryItem('doctor', t.t('overviewDoctor'), doctorSummary, doctorTone, () => navigateTo('diagnostics')),
            summaryItem('usage', t.t('overviewUsage'), overviewUsage, usageTone, () => navigateTo('diagnostics', '#agy-stats-card')),
          ),
          h('div', { className: 'agy-overview-actions' },
            h('button', {
              type: 'button',
              className: 'agy-btn agy-btn-sm agy-overview-action',
              'data-action': 'doctor',
              disabled: doctorBusy,
              onClick: () => { void runDoctor(true) },
            }, h(AgyIcon, { name: 'shield', size: 13 }), doctorBusy ? t.t('doctorRunning') : t.t('doctorRun')),
            h('button', {
              type: 'button',
              className: 'agy-btn agy-btn-sm agy-overview-action',
              'data-action': 'stats',
              disabled: statuses.stats?.state === 'saving',
              onClick: () => { void refreshStats() },
            }, h(AgyIcon, { name: 'refresh', size: 13 }), statuses.stats?.state === 'saving' ? t.t('statsRefreshing') : t.t('statsRefresh')),
            h('span', { className: 'agy-hint agy-overview-autosave' }, t.t('settingsAutosave')),
          ),
          ],
        }),

        // 2 — models & scenes: three tiers, scene presets, catalog refresh.
        h(SettingsGroup, {
          id: 'models',
          title: t.t('groupModels'),
          hint: catalog.length === 0 ? t.t('modelsEmpty') : t.t('groupModelsHint'),
          open: groupExpanded('models'),
          onToggle: toggleGroup,
          hidden: groupHidden('models'),
          highlighted: groupHighlighted('models'),
          status: groupStatus([...tierFields, 'scene', 'models']),
          actions: h('button', {
            type: 'button',
            className: 'agy-btn agy-btn-sm',
            disabled: !writable || statuses.models?.state === 'saving',
            onClick: () => { void refreshModels() },
          }, t.t('listModels')),
          t: t.t,
          children: [
          h('div', { className: matchesText([t.t('matrixTier'), t.t('model'), t.t('effort'), ...TIERS.map(tier => `${t.t(tier.labelKey)} ${t.t(tier.hintKey)}`)].join(' ')) ? 'agy-matrix agy-filter-hit' : 'agy-matrix' },
            h('div', { className: 'agy-matrix-head', 'aria-hidden': 'true' },
              h('span', null, t.t('matrixTier')),
              h('span', null, t.t('model')),
              h('span', null, t.t('effort')),
            ),
            ...TIERS.map(tier => h(TierFields, {
              key: tier.id,
              tier,
              t: t.t,
              value,
              catalog,
              writable,
              save,
              statuses,
            })),
          ),
          h('div', { className: 'agy-tier-matrix-hints' },
            catalog.length > 0 ? h('span', { className: 'agy-hint' }, t.t('modelPickerHint')) : null,
            h('span', { className: 'agy-hint' }, t.t('modelHint')),
          ),
          h('div', { className: 'agy-tier' },
            h('div', { className: 'agy-row' },
              h('span', { className: 'agy-row-label' }, t.t('presetTitle')),
              h('span', { className: 'agy-hint' }, t.t('presetHint')),
              h(FieldStatus, { t: t.t, state: statuses.scene }),
            ),
            h('div', { className: 'agy-scene-presets', role: 'group', 'aria-label': t.t('presetTitle') },
              // The built-in list is the fallback, so a failed first config read
              // no longer removes the scene cards (V1-UX-01). The label stays a
              // direct child so existing controls and tests can address it.
              ...scenePresets.map(preset => {
                const active = activePresetId === preset.id
                const routes = presetRouteRows(preset, t.t)
                return h('article', {
                  key: preset.id,
                  className: matchesText(`${presetLabel(preset.id, t.t)} ${t.t(presetTaglineKey(preset.id))} ${t.t('presetTitle')}`) ? 'agy-preset-card agy-filter-hit' : 'agy-preset-card',
                  'data-preset': preset.id,
                  'data-active': active ? 'true' : 'false',
                  'data-disabled': writable ? 'false' : 'true',
                },
                  // Keep the selectable control to the header only. Route rows
                  // are ordinary sibling content, so a host button height rule
                  // can never clip or overlap the preview list.
                  h('button', {
                    type: 'button',
                    className: 'agy-preset-chip',
                    'data-preset': preset.id,
                    'data-active': active ? 'true' : 'false',
                    'aria-pressed': active,
                    'aria-describedby': `agy-preset-routes-${preset.id}`,
                    title: t.t(active ? 'settingsSceneActive' : 'settingsSceneApply'),
                    disabled: !writable,
                    onClick: () => { void applyPreset(preset) },
                  },
                    presetLabel(preset.id, t.t),
                    h('span', { className: 'agy-preset-tagline' }, t.t(presetTaglineKey(preset.id))),
                    h('span', {
                      className: 'agy-preset-check',
                      'aria-hidden': 'true',
                      'data-checked': active ? 'true' : 'false',
                    }, active ? h(AgyIcon, { name: 'check', size: 11 }) : null),
                  ),
                  h('div', { className: 'agy-preset-routes', id: `agy-preset-routes-${preset.id}` }, ...routes.map(route => h('span', {
                    key: route.id,
                    className: 'agy-preset-route',
                    'data-tier': route.id,
                  },
                    h('span', { className: 'agy-preset-route-label' }, route.label),
                    h('span', {
                      className: 'agy-preset-route-model',
                      title: `${route.model} · ${route.effort}`,
                    }, `${middleEllipsis(route.model, 22)} · ${route.effort}`),
                  ))),
                )
              }),
            ),
          ),
          typeof value.modelCatalogAt === 'string' && value.modelCatalogAt.length > 0
            ? h('span', { className: 'agy-hint' }, `${t.t('catalogAt')} ${value.modelCatalogAt}`)
            : null,
          ],
        }),

        // 3 — collaboration behaviour: activation defaults, delegation, startup.
        h(SettingsGroup, {
          id: 'behavior',
          title: t.t('groupBehavior'),
          hint: t.t('groupBehaviorHint'),
          open: groupExpanded('behavior'),
          onToggle: toggleGroup,
          hidden: groupHidden('behavior'),
          highlighted: groupHighlighted('behavior'),
          status: groupStatus(['enabledByDefault', 'defaultPresets', 'defaultAllowSubagents', 'defaultMaxChildren', 'defaultMaxDepth', 'skipStartupQuestions', 'interruptOnUserMessage', 'desktopNotifications', 'notificationThresholdSeconds']),
          t: t.t,
          children: [
          h(ActivationFields, { t: t.t, value, writable, save, statuses, matches: matchesText }),
          h(DelegationFields, { t: t.t, value, writable, save, statuses, matches: matchesText }),
          h(BehaviorFields, { t: t.t, value, writable, save, statuses, matches: matchesText }),
          h(NotificationFields, { t: t.t, value, writable, save, statuses, matches: matchesText, hasHostNotify }),
          ],
        }),

        // 4 — review & safety (folded by default).
        h(SettingsGroup, {
          id: 'review',
          title: t.t('groupReview'),
          hint: t.t('groupReviewHint'),
          open: groupExpanded('review'),
          onToggle: toggleGroup,
          hidden: groupHidden('review'),
          highlighted: groupHighlighted('review'),
          status: groupStatus(reviewFields),
          t: t.t,
          children: [
          h(PreflightFields, { t: t.t, value, writable, save, statuses, matches: matchesText }),
          h(PolicyFields, { t: t.t, value, writable, save, statuses, matches: matchesText }),
          h(AgentsPanel, { t: t.t, sessionId }),
          ],
        }),

        // 5 — diagnostics: full doctor checklist and usage detail (folded by default).
        h(SettingsGroup, {
          id: 'diagnostics',
          title: t.t('groupDiagnostics'),
          hint: t.t('groupDiagnosticsHint'),
          open: groupExpanded('diagnostics'),
          onToggle: toggleGroup,
          hidden: groupHidden('diagnostics'),
          highlighted: groupHighlighted('diagnostics'),
          status: groupStatus(['doctor', 'stats', 'quota', 'conversations']),
          t: t.t,
          children: [
          h('div', { className: matchesText(`${t.t('doctorTitle')} ${t.t('doctorHint')}`) ? 'agy-tier agy-filter-hit' : 'agy-tier' },
            h('div', { className: 'agy-row' },
              h('span', { className: 'agy-row-label' }, t.t('doctorTitle')),
              h('span', { className: 'agy-hint' }, t.t('doctorHint')),
            ),
            h('div', { className: 'agy-actions' },
              h('button', {
                type: 'button',
                className: 'agy-btn agy-btn-sm',
                disabled: doctorBusy,
                onClick: () => { void runDoctor() },
              }, doctorBusy ? t.t('doctorRunning') : t.t('doctorRun')),
              h(FieldStatus, { t: t.t, state: statuses.doctor }),
            ),
            doctor === undefined ? null : h(DoctorReport, { report: doctor, t: t.t }),
          ),
          h('div', {
            id: 'agy-stats-card',
            className: matchesText(`${t.t('statsTitle')} ${t.t('statsHint')}`) ? 'agy-tier agy-filter-hit' : 'agy-tier',
          },
            h('div', { className: 'agy-row' },
              h('span', { className: 'agy-row-label' }, t.t('statsTitle')),
              h('span', { className: 'agy-hint' }, t.t('statsHint')),
              h(FieldStatus, { t: t.t, state: statuses.stats }),
            ),
            h('div', { className: 'agy-actions' },
              h('button', {
                type: 'button',
                className: 'agy-btn agy-btn-sm',
                disabled: statuses.stats?.state === 'saving',
                onClick: () => { void refreshStats() },
              }, statuses.stats?.state === 'saving' ? t.t('statsRefreshing') : t.t('statsRefresh')),
            ),
            h(UsageGrid, {
              stats: remote?.stats,
              limits: { softCallLimit: value.softCallLimit, softTokenLimit: value.softTokenLimit },
              t: t.t,
            }),
            h(QualityTrend, { stats: remote?.stats, t: t.t }),
          ),
          h(QuotaPanel, {
            report: quota,
            busy: quotaBusy,
            supported: doctor?.capabilities?.usage ?? remote?.capabilities?.usage,
            status: statuses.quota,
            onRefresh: refreshQuota,
            t: t.t,
          }),
          h(ConversationsPanel, {
            report: conversations,
            result: conversationResult,
            busy: conversationsBusy,
            supported: doctor?.capabilities?.conversations ?? remote?.capabilities?.conversations,
            status: statuses.conversations,
            confirm: conversationConfirm,
            onRefresh: refreshConversations,
            onClean: () => setConversationConfirm('clean'),
            onCompact: () => setConversationConfirm('compact'),
            onConfirm: () => { if (conversationConfirm !== undefined) void cleanupConversations(conversationConfirm) },
            onCancel: () => setConversationConfirm(undefined),
            t: t.t,
          }),
          ],
        }),
      )
    }

    export { ActivationFields, AgentsPanel, BehaviorFields, ConversationsPanel, DelegationFields, DoctorReport, EffortControl, FIELD_STATUS_LABELS, FOLD_STORAGE_KEY, FieldStatus, ModelCombobox, NumberInput, PolicyFields, PreflightFields, QualityTrend, QuotaPanel, SAVE_DEBOUNCE_MS, SAVE_NOTE_FADE_MS, SETTINGS_GROUP_OPEN, SETTINGS_SECTIONS, SettingsCard, SettingsGroup, SettingsNav, TextInputField, TierFields, UsageBars, UsageGrid, computedStyleOf, doctorSections, findVerticalScrollParent, formatBytes, normalPct, presetMatchesValue, presetRouteRows, presetTaglineKey, readFoldState, scrollSettingsSection, usageOver, useDebouncedScheduler, useForm, writeFoldState }
