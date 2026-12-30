    import { React, h } from './ui.js'
    import { ENTRY_ID, NS, SCENE_PRESETS } from './constants.js'
    import { en, zh } from './dict.js'
    import { GLOBAL_STYLE } from './styles.js'
    import { activeSourceLabel, classifyToolError, compactSceneSummary, doctorAdviceCommand, doctorLines, fillTemplate, findingClipboardText, fixPromptMarkdown, formatActivity, formatCount, formatReviewCycleLabel, formatTokenBits, hostModeLabel, hostPresetLabel, isSessionMissing404, middleEllipsis, modelEffortSuffix, modelListPosition, nextPopoverFocusIndex, orderTierCatalog, parseReviewText, popoverPosition, presetLabel, presetMatchesTiers, repoPolicyLine, sceneTierPayload, scopeLabel, severityLabel, snapshotHasHistory, toggleOnKey, toolResultMetrics, toolSeverityCounts, usageBarTone } from './formatters.js'
    import { COPY_FEEDBACK_MS, bindStores, clampReviewIndex, configStore, createConfigStore, findHostFileOpener, later, openHostFile, pickDialogHost, serviceOf, snapshotHub, useCopyFeedback } from './store.js'
    import { MarkdownDocument, renderMarkdownBlocks } from './markdown.js'
    import { createDesktopNotifier, createSnapshotHub, requestDesktopNotificationPermission } from './snapshot-hub.js'
    import { FOLD_STORAGE_KEY, SAVE_DEBOUNCE_MS, SAVE_NOTE_FADE_MS, SETTINGS_GROUP_OPEN, SettingsCard, doctorSections, scrollSettingsSection, usageOver } from './settings.js'
    import { QuickConfigDialogHost, QuickConfigPill } from './quick-dialog.js'
    import { AgyToolView } from './tool-view.js'
    import { createOrchestrationPanel } from './orchestration-panel.js'

    const clientModule = {
      name: 'dsh-agy-mode',
      // `configForms` is the only data path for the Plugins page; the quick
      // configuration UI reaches the Host through `/api/agy-mode`.
      inject: ['slots', 'locale', 'configForms'],
      // Pure decisions exposed for `node --test`: the loader consumes only
      // `name`, `inject` and `apply`, and these are worth pinning without a
      // live GUI (dialog host choice, review index clamping, keyboard toggle,
      // 404 classification).
      internals: {
        pickDialogHost, clampReviewIndex, toggleOnKey, isSessionMissing404, formatCount, fillTemplate, middleEllipsis,
        severityLabel, scopeLabel, formatTokenBits, formatReviewCycleLabel, formatActivity,
        classifyToolError, toolResultMetrics, toolSeverityCounts,
        findingClipboardText, parseReviewText, repoPolicyLine, presetLabel, SCENE_PRESETS, sceneTierPayload, doctorLines,
        doctorSections, usageOver, FOLD_STORAGE_KEY, SETTINGS_GROUP_OPEN, SAVE_DEBOUNCE_MS, SAVE_NOTE_FADE_MS,
        modelEffortSuffix, fixPromptMarkdown, doctorAdviceCommand, compactSceneSummary, presetMatchesTiers,
        orderTierCatalog, usageBarTone, useCopyFeedback, COPY_FEEDBACK_MS,
        MarkdownDocument, renderMarkdownBlocks,
        hostPresetLabel, hostModeLabel, snapshotHasHistory, activeSourceLabel,
        scrollSettingsSection,
        popoverPosition, nextPopoverFocusIndex, modelListPosition,
        createConfigStore,
        createSnapshotHub, createDesktopNotifier, requestDesktopNotificationPermission,
        // A getter, not a snapshot: the hub is created later in `apply`'s setup
        // and this object literal is evaluated first.
        get snapshotHub() { return snapshotHub },
        get configStore() { return configStore },
      },

      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'agy-mode:dictionaries')
        const t = ctx.locale.bind(NS)

        const form = ctx.configForms.get(ENTRY_ID)
        bindStores(createConfigStore(ctx), createSnapshotHub())
        const orchestration = createOrchestrationPanel({ t, ctx })

        // UX-04: prefer a Host notification capability when one is exposed;
        // otherwise the notifier falls back to the browser Notification API.
        const hostNotificationService = serviceOf(ctx, 'notifications') ?? serviceOf(ctx, 'notification') ?? serviceOf(ctx, 'desktopNotifications')
        let hostNotify
        if (hostNotificationService !== undefined && hostNotificationService !== null) {
          for (const method of ['notify', 'show', 'send']) {
            if (typeof hostNotificationService[method] === 'function') {
              hostNotify = payload => hostNotificationService[method](payload)
              break
            }
          }
        }
        const syncNotificationConfig = (snapshotValue) => {
          const value = snapshotValue ?? form?.getSnapshot?.()?.value
          if (value === undefined || value === null || typeof value !== 'object') return
          snapshotHub?.configureNotifications?.({
            desktopNotifications: value.desktopNotifications !== false,
            thresholdSeconds: typeof value.notificationThresholdSeconds === 'number' ? value.notificationThresholdSeconds : 30,
            t,
            hostNotify,
          })
        }
        syncNotificationConfig()

        // The Plugins page writes volatile fields through the settings form,
        // not the HTTP config route. Refresh cached session snapshots when that
        // form changes so capsules and /agy follow the new activation policy.
        ctx.effect(() => {
          if (form === undefined || typeof form.subscribe !== 'function') return () => {}
          return form.subscribe(() => {
            configStore.refreshAll()
            // A global default change also invalidates live orchestration
            // snapshots (and any idle channel that cached the old answer).
            snapshotHub?.refreshAll?.()
            syncNotificationConfig()
          })
        }, 'agy-mode: config-form-sync')

        ctx.effect(() => () => { snapshotHub?.dispose?.() }, 'agy-mode: snapshot-hub-lifecycle')

        // React immediately when the user switches agent presets in the hero or session.
        try {
          const remote = ctx.get?.('remote')
          if (remote?.$on) {
            ctx.effect(() => remote.$on('agent-preset/selected', (sessionId) => {
              void configStore.load(sessionId, true)
            }), 'agy-mode:preset-listener')
          }
        } catch {}

        // The orchestration tab lives in the right Sidebar. Registration is
        // retried because that service may arrive after this bundle.
        ctx.effect(() => orchestration.installOrchestrationTab(configStore), 'agy-mode: orchestration tab')

        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-agy-mode',
          locale: NS,
        }, (props) => h(React.Fragment, null,
          h(SettingsCard, { ...props, t: { ...t, t, form }, hasHostNotify: typeof hostNotify === 'function' }),
          h(orchestration.OrchestrationSettingsFooter),
        )))


        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-agy-mode', '')
          style.textContent = GLOBAL_STYLE
          document.head.appendChild(style)
          return () => style.remove()
        }, 'agy-mode:global-style')

        // Pre-conversation quick config pill beside the mode selector on home / blank sessions.
        ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
          name: 'conversation.hero.options',
          id: 'agy-hero-config',
          order: 10,
          locale: NS,
          inject: sessionId => ({ sessionId }),
        }, (props) => h(React.Fragment, null,
          h(QuickConfigPill, { sessionId: props?.sessionId, placement: 'hero', t }),
          h(QuickConfigDialogHost, { hostId: `hero:${props?.sessionId ?? ''}`, t }),
        )))

        // Mid-conversation quick config pill in the session header.
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'agy-header-config',
          order: -15,
          locale: NS,
          inject: sessionId => ({ sessionId }),
        }, (props) => h(React.Fragment, null,
          h(QuickConfigPill, { sessionId: props?.sessionId, placement: 'header', t }),
          // The entry to the orchestration panel. Both the pill and this button
          // stay available in every host mode while collaboration is enabled,
          // and stay quiet while it is off.
          h(orchestration.OrchestrationEntryButton, { store: configStore, sessionId: props?.sessionId }),
          h(QuickConfigDialogHost, { hostId: `header:${props?.sessionId ?? ''}`, t }),
        )))

        // Inline tool cards for `agy_consult` and `agy_review` inside chat transcripts.
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'agy_consult',
          locale: NS,
          // The card reads the live activity for its session, so the slot must
          // hand the session id down; without `inject` the prop is undefined.
          inject: sessionId => ({ sessionId }),
        }, (props) => h(AgyToolView, {
          toolName: 'agy_consult',
          block: props?.block,
          useDisclosure: props?.useDisclosure,
          sessionId: props?.sessionId,
          t,
          openFile: findHostFileOpener(ctx) === undefined ? undefined : (file, line) => openHostFile(ctx, file, line),
          inputActions: props?.inputActions,
        })))

        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'agy_review',
          locale: NS,
          inject: sessionId => ({ sessionId }),
        }, (props) => h(AgyToolView, {
          toolName: 'agy_review',
          block: props?.block,
          useDisclosure: props?.useDisclosure,
          sessionId: props?.sessionId,
          t,
          openFile: findHostFileOpener(ctx) === undefined ? undefined : (file, line) => openHostFile(ctx, file, line),
          inputActions: props?.inputActions,
        })))

        // `/agy` slash command (works both before and during a conversation).
        ctx.inject?.(['commandUi'], (scope) => {
          const commandUi = scope.get('commandUi')
          if (commandUi === undefined) return
          scope.effect(() => commandUi.register({
            name: 'agy',
            label: () => t('cmdLabel'),
            description: () => t('cmdDesc'),
            // ARCH-06: `/agy` is available in every host mode; the first row
            // toggles collaboration for this session.
            available: () => true,
            ui: {
              kind: 'popupSelect',
              searchMode: 'fuzzy-label',
              searchLabels: () => ({
                placeholder: t('cmdSearch'),
                empty: t('cmdEmpty'),
                noResults: t('cmdNoMatch'),
              }),
              options: async (session) => {
                const sid = session?.sessionId
                const st = await configStore.load(sid, false)
                const active = st?.active === true
                const inactiveReason = t('cmdInactiveReason')
                const del = st?.effective?.delegation ?? { allow: true, maxChildren: 2, maxDepth: 1 }
                const catalog = Array.isArray(st?.catalog) ? st.catalog : []
                const sessionRoutes = st?.session?.routes
                const hasOverride = st?.isBlank !== true && (st?.session?.hasRoutes || st?.session?.hasBudget)
                const sourceLabel = source => (
                  source === 'session' ? t('cmdSourceSession')
                    : source === 'default' ? t('orchSourceDefault') : t('orchSourceCli')
                )
                // Mirror effectiveTier(): a non-empty task override (and the
                // review → plan fallback) wins over the saved default, and a
                // value no layer supplied is the CLI's own default. A field
                // named as an explicit empty string means "let the CLI decide".
                const tierState = (tier) => {
                  const effective = st?.effective?.tiers?.[tier] ?? {}
                  const model = typeof effective.model === 'string' ? effective.model : ''
                  const effort = typeof effective.effort === 'string' ? effective.effort : ''
                  const specific = sessionRoutes?.[tier]
                  const fallback = tier === 'review' ? sessionRoutes?.plan : undefined
                  // An explicit empty string on the tier's own route stops the
                  // review → plan fallback, exactly like effectiveTier().
                  const fromSession = field => {
                    if (typeof specific?.[field] === 'string') return specific[field].length > 0
                    return typeof fallback?.[field] === 'string' && fallback[field].length > 0
                  }
                  let source = 'cli'
                  if (model.length > 0 || effort.length > 0) {
                    source = (fromSession('model') || fromSession('effort')) ? 'session' : 'default'
                  }
                  return { model, effort, source }
                }
                const rows = []
                const switchGroup = { name: 'switch', label: t('cmdGroupSwitch') }
                rows.push({
                  id: '__toggle_active__',
                  label: active ? t('cmdToggleActiveOn') : t('cmdToggleActiveOff'),
                  detail: active ? t('cmdToggleActiveDetailOn') : t('cmdToggleActiveDetailOff'),
                  group: switchGroup,
                })
                if (hasOverride) {
                  rows.push({
                    id: '__reset_session__',
                    label: t('cmdResetSession'),
                    detail: t('cmdResetSessionDetail'),
                    group: switchGroup,
                  })
                }
                // The panel entry only appears when this host actually has a
                // sidebar to open it in. While collaboration is off the row
                // stays visible with the reason instead of disappearing.
                if (configStore.sidebarReady()) {
                  rows.push({
                    id: '__open_panel__',
                    label: t('cmdOpenPanel'),
                    detail: active ? t('cmdOpenPanelDetail') : `${inactiveReason} · ${t('cmdOpenPanelDetail')}`,
                    group: switchGroup,
                  })
                }
                // Inactive groups state the reason once above the rows instead
                // of repeating it on every option.
                const inactiveGroupLabel = (label) => active ? label : `${label} · ${inactiveReason}`
                const effectiveTiers = st?.effective?.tiers ?? {}
                for (const preset of Array.isArray(st?.presets) ? st.presets : []) {
                  const matched = presetMatchesTiers(preset, effectiveTiers)
                  rows.push({
                    id: `preset:${preset.id}`,
                    label: presetLabel(preset.id, t),
                    detail: compactSceneSummary(preset, t),
                    group: { name: 'scenes', label: inactiveGroupLabel(t('cmdGroupScenes')) },
                    ...matched ? { active: true } : {},
                  })
                }
                for (const tier of ['plan', 'consult', 'review']) {
                  const labelKey = tier === 'plan' ? 'tierPlan' : (tier === 'consult' ? 'tierConsult' : 'tierReview')
                  const current = tierState(tier)
                  const values = {
                    model: current.model.length > 0 ? current.model : t('orchNoModel'),
                    effort: current.effort.length > 0 ? current.effort : t('effortDefault'),
                    source: sourceLabel(current.source),
                  }
                  // While collaboration is off the route is not in effect, so
                  // the group states the one reason instead of a stale route.
                  const groupLabel = active
                    ? fillTemplate(t('cmdGroupTier'), { tier: t(labelKey), ...values })
                    : `${t(labelKey)} · ${inactiveReason}`
                  for (const id of orderTierCatalog(catalog, current.model, st?.presets)) {
                    rows.push({
                      id: `${tier}:${id}`,
                      label: id,
                      // The group header carries the current model, effort and
                      // source once; each row only says what picking it does.
                      detail: current.model === id ? t('cmdCurrentActive') : t('cmdPickTier'),
                      group: { name: tier, label: groupLabel },
                      ...current.model === id ? { active: true } : {},
                    })
                  }
                }
                const subagentsDetail = fillTemplate(t('cmdSubagentsDetail'), {
                  state: del.allow ? t('cmdSubagentsAllow') : t('cmdSubagentsDeny'),
                  children: String(del.maxChildren ?? 2),
                  depth: String(del.maxDepth ?? 1),
                  source: st?.session?.hasBudget === true ? t('cmdSourceSession') : t('orchSourceDefault'),
                })
                rows.push({
                  id: '__toggle_subagents__',
                  label: t('cmdToggleSubagents'),
                  detail: active ? subagentsDetail : `${inactiveReason} · ${subagentsDetail}`,
                  group: { name: 'subagents', label: t('cmdGroupSubagents') },
                })
                const diagnosticsGroup = { name: 'diagnostics', label: t('cmdGroupDiagnostics') }
                rows.push(
                  {
                    id: '__doctor__',
                    label: t('doctorTitle'),
                    detail: t('doctorHint'),
                    group: diagnosticsGroup,
                  },
                  {
                    id: '__open_dialog__',
                    label: t('cmdOpenDialog'),
                    detail: t('cmdOpenDialogDetail'),
                    group: diagnosticsGroup,
                  },
                )
                return rows
              },
              onSelect: async (option, session) => {
                const sid = session?.sessionId
                if (option.id === '__toggle_active__') {
                  const st = configStore.peek(sid) ?? await configStore.load(sid, false)
                  await configStore.setActive(sid, st?.active !== true)
                  return
                }
                if (option.id === '__doctor__') {
                  // Run the check and show it in the dialog that is about to open;
                  // the store keeps loading/result state until it resolves.
                  void configStore.runDoctor(sid)
                  configStore.openDialog(sid)
                  return
                }
                if (option.id === '__open_dialog__') {
                  // Let the store pick a mounted host: the header host is not
                  // rendered on a home / blank session, and naming it there was
                  // why the dialog opened into nothing.
                  configStore.openDialog(sid)
                  return
                }
                const st = configStore.peek(sid) ?? await configStore.load(sid, false)
                const scopeKind = st?.isBlank === false ? 'session' : 'global'
                // Rows that only work while collaboration is on stay in the
                // menu with a reason, but selecting them must not write.
                if (st?.active !== true) {
                  const gated = option.id === '__open_panel__'
                    || option.id === '__toggle_subagents__'
                    || option.id.startsWith('preset:')
                    || option.id.startsWith('plan:')
                    || option.id.startsWith('consult:')
                    || option.id.startsWith('review:')
                  if (gated) return
                }
                if (option.id === '__open_panel__') {
                  configStore.openPanel(sid)
                  return
                }
                if (option.id === '__reset_session__') {
                  await configStore.save({ sessionId: sid, scope: 'session', clearSession: true })
                  return
                }
                if (option.id === '__toggle_subagents__') {
                  const cur = st?.effective?.delegation ?? { allow: true, maxChildren: 2, maxDepth: 1 }
                  const nextAllow = !cur.allow
                  await configStore.save({
                    sessionId: sid,
                    scope: scopeKind,
                    delegation: {
                      allow: nextAllow,
                      maxChildren: nextAllow ? Math.max(1, cur.maxChildren || 2) : 0,
                      maxDepth: nextAllow ? Math.max(1, cur.maxDepth || 1) : 0,
                    },
                  })
                  return
                }
                if (option.id.startsWith('preset:')) {
                  const preset = (Array.isArray(st?.presets) ? st.presets : [])
                    .find(candidate => `preset:${candidate.id}` === option.id)
                  if (preset !== undefined) {
                    // Same payload helper as the dialog and plugin page
                    // (V1.1.1-FIX-09): no `enabled: true`, so a scene never
                    // re-opens a tier the user switched off.
                    const tiers = sceneTierPayload(preset)
                    if (Object.keys(tiers).length > 0) {
                      await configStore.save({ sessionId: sid, scope: scopeKind, tiers })
                    }
                  }
                  return
                }
                if (option.id.startsWith('plan:')) {
                  await configStore.save({
                    sessionId: sid,
                    scope: scopeKind,
                    tiers: { plan: { model: option.id.slice(5) } },
                  })
                  return
                }
                if (option.id.startsWith('consult:')) {
                  await configStore.save({
                    sessionId: sid,
                    scope: scopeKind,
                    tiers: { consult: { model: option.id.slice(8) } },
                  })
                  return
                }
                if (option.id.startsWith('review:')) {
                  await configStore.save({
                    sessionId: sid,
                    scope: scopeKind,
                    tiers: { review: { model: option.id.slice(7) } },
                  })
                }
              },
            },
          }), 'agy-mode: /agy command')
        })
      },
    }

    export { clientModule }
