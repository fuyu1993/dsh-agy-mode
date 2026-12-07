window.__ModuleLoader__.load({
  id: 'dsh-agy-mode',
  factory: (require) => {
    /**
     * Antigravity planner mode — browser half.
     *
     * One surface: the model and reasoning-effort card on this bundle's page in
     * Plugins. The tool half of this plugin lives inside the agent preset and
     * has no UI; the values edited here reach it through the Host row
     * `agy-planner-config`, which republishes them for the preset row to read on
     * the next call.
     *
     * Plain JavaScript on purpose: nothing from a Harness Client package is
     * imported, every colour is a `--dsw-alias-*` token with a `light-dark`
     * fallback so a renamed token still renders, and the only stylesheet is the
     * plugin-owned one this module injects once, under its `agy-` prefix.
     */

    const React = require('react')
    const h = React.createElement
    /*
     * Every view is inlined below rather than required from a sibling file. A
     * client bundle may only `require` platform seeds (`react`, `react-dom`) or
     * another package id: the loader's require misses the module table for a
     * relative path, and a module that is not itself wrapped in
     * `window.__ModuleLoader__.load` cannot be loaded as a chunk either. Verified
     * against the installed `dsh-client-modules`.
     */
    const { useState, useCallback, useEffect, useRef, useSyncExternalStore } = React

    /** Profile entry id of the Host configuration row; also the settings namespace. */
    const ENTRY_ID = 'agy-planner-config'
    /** Locale namespace, matching what `ctx.locale.register` below declares. */
    const NS = 'agyMode'

    /** Reasoning efforts `agy` accepts, in the order the CLI documents them. */
    const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

    /** The three cost tiers this configuration sets, with their field prefixes. */
    const TIERS = [
      { id: 'plan', labelKey: 'tierPlan', hintKey: 'tierPlanHint' },
      { id: 'consult', labelKey: 'tierConsult', hintKey: 'tierConsultHint' },
      { id: 'review', labelKey: 'tierReview', hintKey: 'tierReviewHint' },
    ]

    const zh = {
      title: 'agy 模型与思考强度',
      description: '规划、快问、审核三档分别使用哪个 agy 模型和多高的思考强度。保存后下一次 agy 调用即生效，不必新建任务。',
      tierPlan: '规划档',
      tierPlanHint: 'agy_consult 默认走这一档：出实现方案。',
      tierConsult: '快问档',
      tierConsultHint: 'agy_consult 传 mode: "quick" 时走这一档，用于一句话就能答完的问题。',
      tierReview: '审核档',
      tierReviewHint: 'agy_review 质量闸门走这一档。',
      model: '模型',
      effort: '思考强度',
      modelPlaceholder: '留空 = 用 CLI 默认模型',
      effortDefault: 'CLI 默认',
      modelHint: '模型 id 以强度结尾（如 -high）时会自带强度，此时强度选项不生效。留空两项即交给 CLI 决定。',
      listModels: '重新读取本机模型',
      modelsTitle: '本机 agy 可用模型（点一下填入当前聚焦的档位）',
      fillModelHint: '填入当前聚焦的那一档模型输入框',
      modelsEmpty: '还没读到模型列表，点「重新读取」再试；agy 未安装或未登录时会读不到。',
      catalogAt: '读取于',
      noForm: '配置服务未就绪，此页面暂时无法编辑。',
      readonly: '当前配置不可写。',
      saving: '保存中…',
      saved: '已保存',
      saveFailed: '保存失败，请重试。',
      close: '关闭',
      delegationTitle: '默认子代理预算',
      delegationDesc: '持久化保存后，新任务直接生效，无需每次开工前重复询问。',
      allowSubagents: '允许派发子代理',
      maxChildren: '最大并发数',
      maxDepth: '最大递归深度',
      behaviorTitle: '启动与打断行为',
      skipStartup: '沿用默认配置（跳过开场确认）',
      skipStartupHint: '开启后不再在每个新会话开场弹四连问，直接按默认模型与子代理预算开工。',
      interruptOnMsg: '发新消息时中止运行中的 agy',
      interruptOnMsgHint: '等待 agy 回复期间如果你发送了新消息，立即终止旧的 agy 子进程并优先响应最新需求。',
      behaviorGlobalHint: '启动与打断是全局设置，保存后对所有会话生效。',
      quickTitle: 'Antigravity 快捷配置',
      quickSubagentsOn: '子代理',
      quickSubagentsOff: '禁子代理',
      quickDefaultBadge: '默认',
      quickSessionBadge: '本会话',
      quickScopeSession: '仅本次会话生效',
      quickScopeGlobal: '保存为全局默认',
      quickAlsoDefault: '同时存为全局默认',
      quickResetSession: '恢复全局默认',
      quickSave: '保存',
      cmdLabel: 'Antigravity 配置',
      cmdDesc: '切换 agy 三档模型、思考强度与子代理预算',
      cmdSearch: '搜索 agy 模型或操作…',
      cmdEmpty: '暂无可选项',
      cmdNoMatch: '未找到匹配项',
      cmdOpenDialog: '打开完整快捷配置…',
      cmdOpenDialogDetail: '调整规划/快问/审核三档模型、子代理预算与打断开关',
      cmdToggleSubagents: '切换子代理权限',
      cmdResetSession: '清除本会话覆盖（恢复默认）',
      cmdGroupPlan: '切换规划档模型 (plan)',
      cmdGroupConsult: '切换快问档模型 (consult)',
      cmdGroupReview: '切换审核档模型 (review)',
      toolRunning: '思考中',
      toolInterruptHint: '发送新消息可随时打断',
      toolPass: 'PASS',
      toolPassNotes: 'PASS · 有备注',
      toolFail: 'FAIL',
      toolError: '失败',
      toolFindings: '项问题',
      toolBlocking: '项阻塞',
      toolPromptLabel: '请求内容',
      toolOutputLabel: 'agy 回复',
      toolFindingsLabel: '评审问题',
      toolNoConsole: '正在等待 agy 输出…',
      tierQuickBadge: '快问',
      tierPlanBadge: '规划',
      tierReviewBadge: '审核',
    }

    const en = {
      title: 'agy model and reasoning effort',
      description: 'Which agy model and how much reasoning each of the three tiers uses. A save applies to the next agy call; no new task needed.',
      tierPlan: 'Planning',
      tierPlanHint: 'The tier agy_consult uses by default, to produce an implementation plan.',
      tierConsult: 'Quick consult',
      tierConsultHint: 'The tier agy_consult uses with mode: "quick", for a question with a short answer.',
      tierReview: 'Review',
      tierReviewHint: 'The tier the agy_review quality gate uses.',
      model: 'Model',
      effort: 'Reasoning effort',
      modelPlaceholder: 'Blank uses the CLI default model',
      effortDefault: 'CLI default',
      modelHint: 'A model id ending in an effort (such as -high) carries its own, and the effort choice stops applying. Leaving both blank lets the CLI decide.',
      listModels: 'Read the model list again',
      modelsTitle: 'agy models on this machine (a click fills the tier you last focused)',
      fillModelHint: 'Fill the model box of the tier you last focused',
      modelsEmpty: 'No model list yet. Press the button again; an uninstalled or signed-out agy cannot be read.',
      catalogAt: 'read at',
      noForm: 'The configuration service is not ready, so this page cannot be edited right now.',
      readonly: 'This configuration is not writable.',
      saving: 'Saving…',
      saved: 'Saved',
      saveFailed: 'The save did not land. Try again.',
      close: 'Close',
      delegationTitle: 'Default delegation budget',
      delegationDesc: 'Persisted defaults apply to new tasks automatically without repeating startup questions.',
      allowSubagents: 'Allow subagents',
      maxChildren: 'Max concurrent',
      maxDepth: 'Max depth',
      behaviorTitle: 'Startup & interruption',
      skipStartup: 'Use defaults (skip startup confirmation)',
      skipStartupHint: 'Start work directly with saved model routes and delegation budget instead of asking upfront.',
      interruptOnMsg: 'Abort running agy on new user message',
      interruptOnMsgHint: 'Stop an in-flight agy process immediately when you send a new message so the agent pivots right away.',
      behaviorGlobalHint: 'Startup and interruption are global settings; a save applies to every session.',
      quickTitle: 'Antigravity quick config',
      quickSubagentsOn: 'subagents',
      quickSubagentsOff: 'no subagents',
      quickDefaultBadge: 'default',
      quickSessionBadge: 'session',
      quickScopeSession: 'This session only',
      quickScopeGlobal: 'Global defaults',
      quickAlsoDefault: 'Also save as global default',
      quickResetSession: 'Reset to defaults',
      quickSave: 'Save',
      cmdLabel: 'Antigravity config',
      cmdDesc: 'Switch agy tier models, reasoning effort, and the delegation budget',
      cmdSearch: 'Search agy models or actions…',
      cmdEmpty: 'No options available',
      cmdNoMatch: 'No matching options',
      cmdOpenDialog: 'Open full quick config…',
      cmdOpenDialogDetail: 'Configure plan/consult/review tiers, delegation budget & switches',
      cmdToggleSubagents: 'Toggle subagents',
      cmdResetSession: 'Reset session overrides to defaults',
      cmdGroupPlan: 'Switch plan model',
      cmdGroupConsult: 'Switch quick-consult model',
      cmdGroupReview: 'Switch review model',
      toolRunning: 'thinking',
      toolInterruptHint: 'send a message to interrupt',
      toolPass: 'PASS',
      toolPassNotes: 'PASS · notes',
      toolFail: 'FAIL',
      toolError: 'failed',
      toolFindings: 'finding(s)',
      toolBlocking: 'blocking',
      toolPromptLabel: 'Request',
      toolOutputLabel: 'agy response',
      toolFindingsLabel: 'Findings',
      toolNoConsole: 'Waiting for agy output…',
      tierQuickBadge: 'quick',
      tierPlanBadge: 'plan',
      tierReviewBadge: 'review',
    }


    /**
     * Subscribe one component to the entry's config form.
     * @param form - the configForms entry, or undefined while unavailable.
     */
    function useForm(form) {
      const subscribe = useCallback((notify) => (form === undefined ? () => {} : form.subscribe(notify)), [form])
      const snapshot = useCallback(() => (form === undefined ? undefined : form.getSnapshot()), [form])
      return useSyncExternalStore(subscribe, snapshot, snapshot)
    }

    /**
     * One tier's two controls.
     *
     * The model box is a free-text input with a `datalist`, not a `select`:
     * `agy models` answers per account and per CLI version, so a closed list
     * would reject an id the CLI accepts. The datalist offers the ids this row
     * actually read from the machine while still accepting a typed one.
     *
     * An empty model or the empty effort option means "let the CLI decide";
     * that is stored as an empty string rather than unset, because unsetting
     * reverts the field to the row's configured default instead.
     */
    function TierFields({ tier, t, value, catalog, writable, save, onFocusTier }) {
      const [draft, setDraft] = useState(undefined)
      const current = value?.[`${tier.id}Model`]
      const shown = draft ?? (typeof current === 'string' ? current : '')
      const effortValue = value?.[`${tier.id}Effort`]
      const listId = `agy-models-${tier.id}`

      const commitModel = async () => {
        if (draft === undefined || draft === (current ?? '')) return
        setDraft(undefined)
        // Stored as-is, including the empty string: that is the "CLI default"
        // choice, and `readTier` drops it before the call.
        await save(`${tier.id}Model`, draft.trim())
      }

      return h('div', { className: 'agy-tier' },
        h('div', { className: 'agy-row' },
          h('span', { className: 'agy-row-label' }, t(tier.labelKey)),
          h('span', { className: 'agy-hint' }, t(tier.hintKey)),
        ),
        h('div', { className: 'agy-field' },
          h('label', { className: 'agy-hint', htmlFor: `agy-${tier.id}-model` }, t('model')),
          h('input', {
            id: `agy-${tier.id}-model`,
            className: 'agy-input',
            type: 'text',
            list: catalog.length > 0 ? listId : undefined,
            spellCheck: false,
            autoComplete: 'off',
            disabled: !writable,
            placeholder: t('modelPlaceholder'),
            value: shown,
            onChange: (event) => setDraft(event.target.value),
            onBlur: commitModel,
            onFocus: () => onFocusTier?.(tier.id),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.blur()
              }
            },
          }),
          catalog.length > 0
            ? h('datalist', { id: listId }, ...catalog.map(id => h('option', { key: id, value: id })))
            : null,
        ),
        h('div', { className: 'agy-field' },
          h('label', { className: 'agy-hint', htmlFor: `agy-${tier.id}-effort` }, t('effort')),
          h('select', {
            id: `agy-${tier.id}-effort`,
            className: 'agy-select',
            disabled: !writable,
            value: typeof effortValue === 'string' ? effortValue : '',
            onChange: (event) => save(`${tier.id}Effort`, event.target.value),
          },
            h('option', { value: '' }, t('effortDefault')),
            ...EFFORTS.map(level => h('option', { key: level, value: level }, level)),
          ),
        ),
        h('span', { className: 'agy-hint' }, t('modelHint')),
      )
    }

    /** The bundle's configuration card on its Plugins page. */
    function SettingsCard({ t }) {
      const form = t.form
      const snapshot = useForm(form)
      const [saving, setSaving] = useState(false)
      const [note, setNote] = useState(undefined)

      if (form === undefined) return h('div', { className: 'agy-card' }, h('span', { className: 'agy-hint' }, t.t('noForm')))

      const value = snapshot?.value ?? {}
      const writable = snapshot?.writable === true && !saving
      const catalog = typeof value.modelCatalog === 'string' && value.modelCatalog.length > 0
        ? value.modelCatalog.split('\n').filter(id => id.length > 0)
        : []

      const save = async (field, next) => {
        setSaving(true)
        setNote(undefined)
        try {
          // Always `set`, never `unset`: unsetting reverts the field to the
          // row's configured default, and the empty string is the explicit
          // "let the CLI decide" value the schema documents.
          await form.set(field, next)
          setNote('ok')
        } catch {
          setNote('err')
        } finally {
          setSaving(false)
        }
      }

      /** Which tier a click in the model list fills in. */
      const focusedTier = useRef('plan')

      /**
       * Ask the Host row to re-read `agy models`.
       *
       * This goes over the config route rather than a volatile nonce field: the
       * Host used to poll that field every second, which is a timer per profile
       * to serve one button press.
       */
      const refreshModels = async () => {
        setSaving(true)
        setNote(undefined)
        try {
          await postConfig({ refreshModels: true })
          setNote('ok')
        } catch {
          setNote('err')
        } finally {
          setSaving(false)
        }
      }

      const allowSubagents = value.defaultAllowSubagents !== false
      const maxChildren = typeof value.defaultMaxChildren === 'number' && Number.isFinite(value.defaultMaxChildren)
        ? value.defaultMaxChildren
        : 2
      const maxDepth = typeof value.defaultMaxDepth === 'number' && Number.isFinite(value.defaultMaxDepth)
        ? value.defaultMaxDepth
        : 1
      const skipStartup = value.skipStartupQuestions !== false
      const interruptOnMsg = value.interruptOnUserMessage !== false

      return h('div', { className: 'agy-card' },
        h('div', { className: 'agy-head' },
          h('span', { className: 'agy-title' }, t.t('title')),
          h('span', { className: 'agy-desc' }, t.t('description')),
        ),
        ...TIERS.map(tier => h(TierFields, {
          key: tier.id,
          tier,
          t: t.t,
          value,
          catalog,
          writable,
          save,
          onFocusTier: (tierId) => { focusedTier.current = tierId },
        })),
        h('div', { className: 'agy-tier' },
          h('div', { className: 'agy-row' },
            h('span', { className: 'agy-row-label' }, t.t('delegationTitle')),
            h('span', { className: 'agy-hint' }, t.t('delegationDesc')),
          ),
          h('label', { className: 'agy-check' },
            h('input', {
              type: 'checkbox',
              checked: allowSubagents,
              disabled: !writable,
              onChange: (event) => save('defaultAllowSubagents', event.target.checked),
            }),
            h('span', null, t.t('allowSubagents')),
          ),
          h('div', { className: 'agy-grid-2' },
            h('div', { className: 'agy-field' },
              h('label', { className: 'agy-hint', htmlFor: 'agy-default-children' }, t.t('maxChildren')),
              h('input', {
                id: 'agy-default-children',
                className: 'agy-input',
                type: 'number',
                min: 0,
                max: 16,
                disabled: !writable || !allowSubagents,
                value: maxChildren,
                onChange: (event) => {
                  const parsed = Number.parseInt(event.target.value, 10)
                  if (Number.isFinite(parsed)) void save('defaultMaxChildren', Math.max(0, Math.min(16, parsed)))
                },
              }),
            ),
            h('div', { className: 'agy-field' },
              h('label', { className: 'agy-hint', htmlFor: 'agy-default-depth' }, t.t('maxDepth')),
              h('input', {
                id: 'agy-default-depth',
                className: 'agy-input',
                type: 'number',
                min: 0,
                max: 8,
                disabled: !writable || !allowSubagents,
                value: maxDepth,
                onChange: (event) => {
                  const parsed = Number.parseInt(event.target.value, 10)
                  if (Number.isFinite(parsed)) void save('defaultMaxDepth', Math.max(0, Math.min(8, parsed)))
                },
              }),
            ),
          ),
        ),
        h('div', { className: 'agy-tier' },
          h('span', { className: 'agy-row-label' }, t.t('behaviorTitle')),
          h('label', { className: 'agy-check' },
            h('input', {
              type: 'checkbox',
              checked: skipStartup,
              disabled: !writable,
              onChange: (event) => save('skipStartupQuestions', event.target.checked),
            }),
            h('span', null, t.t('skipStartup')),
          ),
          h('span', { className: 'agy-hint' }, t.t('skipStartupHint')),
          h('label', { className: 'agy-check' },
            h('input', {
              type: 'checkbox',
              checked: interruptOnMsg,
              disabled: !writable,
              onChange: (event) => save('interruptOnUserMessage', event.target.checked),
            }),
            h('span', null, t.t('interruptOnMsg')),
          ),
          h('span', { className: 'agy-hint' }, t.t('interruptOnMsgHint')),
        ),
        h('div', { className: 'agy-actions' },
          h('button', { type: 'button', className: 'agy-btn', disabled: !writable, onClick: refreshModels }, t.t('listModels')),
          saving ? h('span', { className: 'agy-note' }, t.t('saving')) : null,
          !saving && note === 'ok' ? h('span', { className: 'agy-note agy-note-ok' }, t.t('saved')) : null,
          note === 'err' ? h('span', { className: 'agy-note agy-note-err' }, t.t('saveFailed')) : null,
          !writable && snapshot?.writable !== true ? h('span', { className: 'agy-hint' }, t.t('readonly')) : null,
        ),
        h('div', { className: 'agy-field' },
          h('span', { className: 'agy-hint' }, catalog.length === 0 ? t.t('modelsEmpty') : t.t('modelsTitle')),
          catalog.length === 0
            ? null
            : h('div', { className: 'agy-chips' },
              ...catalog.map(id => h('button', {
                key: id,
                type: 'button',
                className: `agy-chip${value[`${focusedTier.current}Model`] === id ? ' agy-chip-on' : ''}`,
                disabled: !writable,
                title: t.t('fillModelHint'),
                onClick: () => { void save(`${focusedTier.current}Model`, id) },
              }, id)),
            ),
          catalog.length > 0 && typeof value.modelCatalogAt === 'string' && value.modelCatalogAt.length > 0
            ? h('span', { className: 'agy-hint' }, `${t.t('catalogAt')} ${value.modelCatalogAt}`)
            : null,
        ),
      )
    }

    /** Route the Host row registers for the quick-configuration API. */
    const ROUTE = '/api/agy-mode'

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

    /** Fetch live configuration + session preset status. */
    async function fetchConfig(sessionId) {
      const suffix = typeof sessionId === 'string' && sessionId.length > 0
        ? `?sessionId=${encodeURIComponent(sessionId)}`
        : ''
      const response = await fetch(`${ROUTE}/config${suffix}`, {
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Persist global defaults or update per-session overrides. */
    async function postConfig(payload) {
      const response = await fetch(`${ROUTE}/config`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Globally injected stylesheet: the settings card, the quick dialog and the inline tool cards. */
    const GLOBAL_STYLE = `
.agy-card{display:flex;flex-direction:column;gap:14px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary,light-dark(#0f1115,#f9fafb))}
.agy-head{display:flex;flex-direction:column;gap:2px}
.agy-title{font-size:13px;font-weight:600}
.agy-desc{font-size:12px;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-tier{display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:10px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26))}
.agy-row{display:flex;align-items:center;gap:8px}
.agy-row-label{flex:0 0 auto;min-width:64px;font-size:12px;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-field{display:flex;flex-direction:column;gap:4px;flex:1 1 auto;min-width:0}
.agy-input,.agy-select{box-sizing:border-box;width:100%;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48));border-radius:6px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));color:inherit;font:inherit}
.agy-input:focus-visible,.agy-select:focus-visible,.agy-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#247bbf);outline-offset:1px}
.agy-input:disabled,.agy-select:disabled{opacity:.6;cursor:not-allowed}
.agy-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
.agy-btn{display:inline-flex;align-items:center;height:26px;padding:0 10px;border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48));border-radius:6px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));color:inherit;font:inherit;font-size:12px;cursor:pointer}
.agy-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-3,light-dark(#eef1f6,#21262f))}
.agy-btn:disabled{opacity:.55;cursor:not-allowed}
.agy-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.agy-note{font-size:12px}
.agy-note-ok{color:var(--dsw-alias-state-success-primary,light-dark(#1a7f5a,#4cc38a))}
.agy-note-err{color:var(--dsw-alias-state-error-primary,light-dark(#c02b45,#ef6b7e))}
.agy-chips{display:flex;flex-wrap:wrap;gap:6px;padding:8px 10px;max-height:150px;overflow:auto;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:8px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b))}
.agy-chip{height:22px;padding:0 8px;border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48));border-radius:6px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26));color:inherit;font:inherit;font-family:var(--dsw-alias-font-family-mono,ui-monospace,monospace);font-size:11px;cursor:pointer}
.agy-chip:hover:not(:disabled){background:var(--dsw-alias-bg-layer-3,light-dark(#eef1f6,#21262f))}
.agy-chip:disabled{opacity:.55;cursor:not-allowed}
.agy-chip-on{border-color:var(--dsw-alias-brand-primary,#247bbf);color:var(--dsw-alias-brand-primary,#247bbf)}
.agy-check{display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px}
.agy-check input{margin:0;accent-color:var(--dsw-alias-brand-primary,#247bbf)}
.agy-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.agy-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:light-dark(rgba(15,17,21,.34),rgba(0,0,0,.58))}
.agy-modal{position:relative;width:min(880px,100%);max-height:86vh;overflow:auto;padding:18px 20px;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:14px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));box-shadow:0 18px 48px light-dark(rgba(15,17,21,.18),rgba(0,0,0,.6))}
.agy-close{position:absolute;top:10px;inset-inline-end:12px;width:26px;height:26px;border:none;border-radius:6px;background:transparent;color:inherit;font-size:18px;line-height:1;cursor:pointer}
.agy-close:hover{background:var(--dsw-alias-bg-layer-2,light-dark(#f2f4f7,#1a1e26))}
.agy-pill{display:inline-flex;align-items:center;gap:6px;height:26px;max-width:260px;padding:0 9px;border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48));border-radius:999px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));color:var(--dsw-alias-label-primary,light-dark(#0f1115,#f9fafb));font:inherit;font-size:11px;line-height:1;cursor:pointer;white-space:nowrap}
.agy-pill:hover{background:var(--dsw-alias-bg-layer-2,light-dark(#f2f4f7,#1a1e26))}
.agy-pill-tag{font-family:var(--dsw-alias-font-family-mono,ui-monospace,monospace);font-weight:600;color:var(--dsw-alias-brand-primary,#247bbf)}
.agy-pill-model{overflow:hidden;text-overflow:ellipsis;max-width:130px}
.agy-pill-sub{color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
.agy-pill-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-brand-primary,#247bbf)}
.agy-quick-modal{width:min(560px,100%);display:flex;flex-direction:column;gap:12px;font-size:12px;color:var(--dsw-alias-label-primary,light-dark(#0f1115,#f9fafb))}
.agy-quick-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-inline-end:28px}
.agy-quick-title{font-size:14px;font-weight:600}
.agy-quick-sec{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:10px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26))}
.agy-quick-tier{display:grid;grid-template-columns:64px minmax(0,1fr) 104px;align-items:center;gap:8px}
.agy-quick-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.agy-btn-primary{background:var(--dsw-alias-brand-primary,#247bbf);border-color:var(--dsw-alias-brand-primary,#247bbf);color:#fff}
.agy-btn-primary:hover:not(:disabled){opacity:.9;background:var(--dsw-alias-brand-primary,#247bbf)}
.agy-tool{display:flex;flex-direction:column;gap:6px;margin:2px 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary,light-dark(#0f1115,#f9fafb))}
.agy-tool-head{display:flex;align-items:center;gap:8px;width:100%;padding:6px 10px;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:8px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26));color:inherit;font:inherit;text-align:left;cursor:pointer}
.agy-tool-head-static{cursor:default}
.agy-tool-head:hover:not(.agy-tool-head-static){background:var(--dsw-alias-bg-layer-3,light-dark(#eef1f6,#21262f))}
.agy-tool-badge{display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.02em;flex:none;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48))}
.agy-tool-badge-plan{color:var(--dsw-alias-brand-primary,#247bbf)}
.agy-tool-badge-quick{color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-tool-badge-review{color:var(--dsw-alias-state-warning-primary,light-dark(#b45309,#d9a441))}
.agy-tool-verdict{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;font-size:10px;font-weight:600;flex:none}
.agy-tool-verdict-pass{color:var(--dsw-alias-state-success-primary,light-dark(#1a7f4b,#5ac489));background:var(--dsw-alias-state-success-surface,light-dark(#e8f6ee,#12281d))}
.agy-tool-verdict-notes{color:var(--dsw-alias-state-warning-primary,light-dark(#b45309,#d9a441));background:light-dark(#fef3c7,#2b2110)}
.agy-tool-verdict-fail{color:var(--dsw-alias-state-danger-primary,light-dark(#b3261e,#e0736b));background:light-dark(#fdecea,#2c1517)}
.agy-tool-title{font-family:var(--dsw-alias-font-family-mono,ui-monospace,monospace);font-weight:600;flex:none}
.agy-tool-meta{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc))}
.agy-tool-timer{flex:none;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
.agy-tool-live-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--dsw-alias-state-success-primary,light-dark(#1a7f4b,#5ac489));animation:agy-pulse 1.4s ease-in-out infinite}
@keyframes agy-pulse{0%,100%{opacity:1}50%{opacity:.35}}
.agy-tool-body{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:8px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b))}
.agy-tool-sec{font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc));margin-bottom:3px}
.agy-tool-pre{margin:0;padding:8px;max-height:260px;overflow:auto;border-radius:6px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26));font-family:var(--dsw-alias-font-family-mono,ui-monospace,monospace);font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-word}
.agy-tool-finding{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:6px;background:var(--dsw-alias-bg-layer-2,light-dark(#f7f8fa,#1a1e26));font-size:11px}
.agy-tool-finding-head{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.agy-tool-sev{padding:0 5px;border-radius:4px;font-size:10px;font-weight:600;text-transform:uppercase}
.agy-tool-sev-blocker,.agy-tool-sev-major{color:var(--dsw-alias-state-danger-primary,light-dark(#b3261e,#e0736b));background:light-dark(#fdecea,#2c1517)}
.agy-tool-sev-minor,.agy-tool-sev-nit{color:var(--dsw-alias-state-warning-primary,light-dark(#b45309,#d9a441));background:light-dark(#fef3c7,#2b2110)}
.agy-tool-fix{color:var(--dsw-alias-label-secondary,light-dark(#5c6270,#a8aebc));padding-inline-start:6px}
.agy-tool-chev{flex:none;transition:transform .12s;font-size:11px;color:var(--dsw-alias-label-tertiary,light-dark(#7b8291,#8f96a5))}
`

    /** Parse text content out of a finished DSH tool-result block. */
    function parseToolResultText(block) {
      if (!block || !Array.isArray(block.content)) return ''
      return block.content
        .map(part => (part?.type === 'text' ? String(part.text ?? '') : ''))
        .filter(Boolean)
        .join('\n')
    }

    /** Parse `agy_review`'s rendered text back into verdict, summary, findings, and footer. */
    function parseReviewText(rawText) {
      const lines = String(rawText ?? '').split(/\r?\n/)
      const head = lines[0] ?? ''
      let verdictKind = 'unknown'
      if (/^agy review:\s*PASS with notes/i.test(head)) verdictKind = 'notes'
      else if (/^agy review:\s*PASS\b/i.test(head)) verdictKind = 'pass'
      else if (/^agy review:\s*FAIL\b/i.test(head)) verdictKind = 'fail'

      const findings = []
      const summaryLines = []
      let foot = ''
      let current = undefined
      let seenFinding = false
      for (let i = 1; i < lines.length; i += 1) {
        const line = lines[i]
        const findingMatch = line.match(/^- \[(blocker|major|minor|nit)\]\s+(.+)$/i)
        if (findingMatch !== null) {
          seenFinding = true
          current = { severity: findingMatch[1].toLowerCase(), problem: findingMatch[2], fix: undefined }
          findings.push(current)
          continue
        }
        const fixMatch = line.match(/^\s+fix:\s+(.+)$/i)
        if (fixMatch !== null && current !== undefined) {
          current.fix = fixMatch[1]
          continue
        }
        if (/^scope:\s+/i.test(line)) {
          foot = line
          continue
        }
        if (/^Fix every blocker and major/i.test(line)) continue
        if (!seenFinding && line.trim().length > 0) summaryLines.push(line.trim())
      }
      return {
        verdictKind,
        head,
        summary: summaryLines.join(' '),
        findings,
        foot,
      }
    }

    /** Shared client store for agy config, session preset state, and modal hosts. */
    function createConfigStore() {
      const cache = new Map()
      const inflight = new Map()
      const listeners = new Set()
      let dialogState = { open: false, sessionId: undefined, hostId: undefined }
      let version = 0

      const notify = () => {
        version += 1
        for (const fn of listeners) {
          try { fn() } catch {}
        }
      }

      const keyOf = sid => (typeof sid === 'string' && sid.length > 0 ? sid : '__global__')

      const load = async (sessionId, force = false) => {
        const key = keyOf(sessionId)
        if (!force && cache.has(key)) return cache.get(key)
        if (!force && inflight.has(key)) return inflight.get(key)
        const pending = fetchConfig(sessionId).then((data) => {
          cache.set(key, data)
          notify()
          return data
        }).catch(() => cache.get(key)).finally(() => {
          inflight.delete(key)
        })
        inflight.set(key, pending)
        return pending
      }

      const save = async (payload) => {
        const data = await postConfig(payload)
        const key = keyOf(payload?.sessionId)
        cache.set(key, data)
        if (payload?.scope === 'global' || payload?.alsoSaveDefault === true) {
          // A global write changes every other session's effective routes, and
          // patching just `defaults` in place would leave their `effective` tiers
          // stale. Dropping the entry makes the next read refetch the truth.
          for (const k of [...cache.keys()]) {
            if (k === key) continue
            cache.delete(k)
          }
        }
        notify()
        return data
      }

      return {
        subscribe(fn) {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        getVersion: () => version,
        peek: (sessionId) => cache.get(keyOf(sessionId)),
        isActive: (sessionId) => cache.get(keyOf(sessionId))?.active === true,
        load,
        save,
        openDialog(sessionId, hostId) {
          dialogState = { open: true, sessionId, hostId }
          void load(sessionId, true)
          notify()
        },
        closeDialog() {
          if (!dialogState.open) return
          dialogState = { open: false, sessionId: undefined, hostId: undefined }
          notify()
        },
        getDialog: () => dialogState,
      }
    }

    /** Short model display label for compact pills. */
    function shortModel(model) {
      if (typeof model !== 'string' || model.length === 0) return 'CLI'
      return model.replace(/^gemini-/, 'g-')
    }

    return {
      name: 'dsh-agy-mode',
      // `configForms` is the only data path for the Plugins page; the quick
      // configuration UI reaches the Host through `/api/agy-mode`.
      inject: ['slots', 'locale', 'configForms'],

      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'agy-mode:dictionaries')
        const t = ctx.locale.bind(NS)

        const form = ctx.configForms.get(ENTRY_ID)
        const configStore = createConfigStore()

        // React immediately when the user switches agent presets in the hero or session.
        try {
          const remote = ctx.get?.('remote')
          if (remote?.$on) {
            ctx.effect(() => remote.$on('agent-preset/selected', (sessionId) => {
              void configStore.load(sessionId, true)
            }), 'agy-mode:preset-listener')
          }
        } catch {}

        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-agy-mode',
          locale: NS,
        }, (props) => h(SettingsCard, { ...props, t: { ...t, t, form } })))

        function useStoreVersion(store) {
          const [ver, setVer] = useState(() => store.getVersion())
          useEffect(() => store.subscribe(() => setVer(store.getVersion())), [store])
          return ver
        }

        function useConfigState(sessionId) {
          useStoreVersion(configStore)
          useEffect(() => {
            void configStore.load(sessionId, false)
          }, [sessionId])
          return configStore.peek(sessionId)
        }

        /** Compact status/config pill rendered in hero options and session header. */
        function QuickConfigPill({ sessionId, placement }) {
          const state = useConfigState(sessionId)
          if (state?.active !== true) return null
          const plan = state.effective?.tiers?.plan ?? {}
          const del = state.effective?.delegation ?? { allow: true, maxChildren: 2 }
          const hasOverride = !state.isBlank && (state.session?.hasRoutes || state.session?.hasBudget)
          const subText = del.allow
            ? `${t('quickSubagentsOn')}×${del.maxChildren ?? 2}`
            : t('quickSubagentsOff')
          return h('button', {
            type: 'button',
            className: 'agy-pill',
            title: t('quickTitle'),
            onClick: () => configStore.openDialog(sessionId, `${placement}:${sessionId ?? ''}`),
          },
            hasOverride ? h('span', { className: 'agy-pill-dot', 'aria-hidden': true }) : null,
            h('span', { className: 'agy-pill-tag' }, 'agy'),
            h('span', { className: 'agy-pill-model' }, shortModel(plan.model)),
            h('span', { className: 'agy-pill-sub' }, `· ${subText}`),
          )
        }

        /** Quick configuration dialog for routes, delegation budget, and behavior switches. */
        function QuickConfigDialogHost({ hostId }) {
          const ReactDOM = require('react-dom')
          useStoreVersion(configStore)
          const dialog = configStore.getDialog()
          const isOwner = dialog.open && (dialog.hostId === hostId || (dialog.hostId === undefined && hostId === 'sidebar-global'))
          const state = isOwner ? configStore.peek(dialog.sessionId) : undefined

          const [draft, setDraft] = useState(undefined)
          const [alsoDefault, setAlsoDefault] = useState(false)
          const [saving, setSaving] = useState(false)
          const [err, setErr] = useState(undefined)

          // The store may refetch while the dialog is open (a preset switch, or
          // another surface writing). Rebasing the draft on that answer is what
          // keeps the controls showing what the task actually uses.
          const effectiveKey = state === undefined ? '' : JSON.stringify(state.effective)
          useEffect(() => {
            if (!isOwner || state === undefined) return
            setDraft({
              planModel: state.effective?.tiers?.plan?.model ?? '',
              planEffort: state.effective?.tiers?.plan?.effort ?? '',
              consultModel: state.effective?.tiers?.consult?.model ?? '',
              consultEffort: state.effective?.tiers?.consult?.effort ?? '',
              reviewModel: state.effective?.tiers?.review?.model ?? '',
              reviewEffort: state.effective?.tiers?.review?.effort ?? '',
              allow: state.effective?.delegation?.allow !== false,
              maxChildren: state.effective?.delegation?.maxChildren ?? 2,
              maxDepth: state.effective?.delegation?.maxDepth ?? 1,
              skipStartupQuestions: state.effective?.behavior?.skipStartupQuestions !== false,
              interruptOnUserMessage: state.effective?.behavior?.interruptOnUserMessage !== false,
            })
            setAlsoDefault(false)
            setErr(undefined)
          }, [isOwner, state?.rootId, state?.isBlank, effectiveKey])

          // Esc closes the dialog, which is what every other modal in the app does.
          useEffect(() => {
            if (!isOwner) return undefined
            const onKey = (event) => {
              if (event.key === 'Escape') configStore.closeDialog()
            }
            document.addEventListener('keydown', onKey)
            return () => document.removeEventListener('keydown', onKey)
          }, [isOwner])

          if (!isOwner || state === undefined || draft === undefined) return null
          const isSessionScope = state.isBlank !== true && state.rootId !== undefined
          const catalog = Array.isArray(state.catalog) ? state.catalog : []
          const hasOverride = isSessionScope && (state.session?.hasRoutes || state.session?.hasBudget)


          const onSave = async () => {
            setSaving(true)
            setErr(undefined)
            try {
              await configStore.save({
                sessionId: dialog.sessionId,
                scope: isSessionScope ? 'session' : 'global',
                alsoSaveDefault: isSessionScope ? alsoDefault : true,
                tiers: {
                  plan: { model: draft.planModel, effort: draft.planEffort },
                  consult: { model: draft.consultModel, effort: draft.consultEffort },
                  review: { model: draft.reviewModel, effort: draft.reviewEffort },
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
              })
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
            try {
              await configStore.save({ sessionId: dialog.sessionId, refreshModels: true })
            } catch {
              setErr(t('saveFailed'))
            } finally {
              setSaving(false)
            }
          }

          return ReactDOM.createPortal(
            h('div', {
              className: 'agy-overlay',
              role: 'dialog',
              'aria-modal': 'true',
              onClick: (event) => { if (event.target === event.currentTarget) configStore.closeDialog() },
            },
              h('div', { className: 'agy-modal agy-quick-modal' },
                h('button', {
                  type: 'button',
                  className: 'agy-close',
                  'aria-label': t('close'),
                  onClick: () => configStore.closeDialog(),
                }, '×'),
                h('div', { className: 'agy-quick-head' },
                  h('span', { className: 'agy-quick-title' }, t('quickTitle')),
                  h('span', { className: 'agy-hint' }, isSessionScope ? t('quickScopeSession') : t('quickScopeGlobal')),
                ),
                h('div', { className: 'agy-quick-sec' },
                  ...TIERS.map(tier => {
                    const listId = `agy-quick-models-${tier.id}`
                    return h('div', { key: tier.id, className: 'agy-quick-tier' },
                      h('span', { className: 'agy-row-label' }, t(tier.labelKey)),
                      h('div', null,
                        h('input', {
                          className: 'agy-input',
                          type: 'text',
                          list: catalog.length > 0 ? listId : undefined,
                          placeholder: t('modelPlaceholder'),
                          value: draft[`${tier.id}Model`],
                          onChange: (event) => setDraft(prev => ({ ...prev, [`${tier.id}Model`]: event.target.value })),
                        }),
                        catalog.length > 0
                          ? h('datalist', { id: listId }, ...catalog.map(id => h('option', { key: id, value: id })))
                          : null,
                      ),
                      h('select', {
                        className: 'agy-select',
                        value: draft[`${tier.id}Effort`],
                        onChange: (event) => setDraft(prev => ({ ...prev, [`${tier.id}Effort`]: event.target.value })),
                      },
                        h('option', { value: '' }, t('effortDefault')),
                        ...EFFORTS.map(level => h('option', { key: level, value: level }, level)),
                      ),
                    )
                  }),
                  h('div', { className: 'agy-actions' },
                    h('button', { type: 'button', className: 'agy-btn', disabled: saving, onClick: onRefreshModels }, t('listModels')),
                  ),
                ),
                h('div', { className: 'agy-quick-sec' },
                  h('label', { className: 'agy-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: draft.allow,
                      onChange: (event) => setDraft(prev => ({ ...prev, allow: event.target.checked })),
                    }),
                    h('span', null, t('allowSubagents')),
                  ),
                  h('div', { className: 'agy-grid-2' },
                    h('div', { className: 'agy-field' },
                      h('span', { className: 'agy-hint' }, t('maxChildren')),
                      h('input', {
                        className: 'agy-input',
                        type: 'number',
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
                      h('span', { className: 'agy-hint' }, t('maxDepth')),
                      h('input', {
                        className: 'agy-input',
                        type: 'number',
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
                h('div', { className: 'agy-quick-sec' },
                  h('label', { className: 'agy-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: draft.skipStartupQuestions,
                      onChange: (event) => setDraft(prev => ({ ...prev, skipStartupQuestions: event.target.checked })),
                    }),
                    h('span', null, t('skipStartup')),
                  ),
                  h('label', { className: 'agy-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: draft.interruptOnUserMessage,
                      onChange: (event) => setDraft(prev => ({ ...prev, interruptOnUserMessage: event.target.checked })),
                    }),
                    h('span', null, t('interruptOnMsg')),
                  ),
                  h('span', { className: 'agy-hint' }, t('behaviorGlobalHint')),
                ),
                err ? h('div', { className: 'agy-note agy-note-err' }, err) : null,
                h('div', { className: 'agy-quick-foot' },
                  isSessionScope
                    ? h('label', { className: 'agy-check' },
                      h('input', {
                        type: 'checkbox',
                        checked: alsoDefault,
                        onChange: (event) => setAlsoDefault(event.target.checked),
                      }),
                      h('span', null, t('quickAlsoDefault')),
                    )
                    : h('span', { className: 'agy-hint' }, t('quickScopeGlobal')),
                  h('div', { className: 'agy-actions' },
                    hasOverride
                      ? h('button', { type: 'button', className: 'agy-btn', disabled: saving, onClick: onReset }, t('quickResetSession'))
                      : null,
                    h('button', { type: 'button', className: 'agy-btn agy-btn-primary', disabled: saving, onClick: onSave }, saving ? t('saving') : t('quickSave')),
                  ),
                ),
              ),
            ),
            document.body,
          )
        }

        /** Inline chat tool card for `agy_consult` and `agy_review` (elapsed time + collapsible verdict). */
        function AgyToolView({ toolName, block, useDisclosure }) {
          const disclosure = typeof useDisclosure === 'function' ? useDisclosure() : { expanded: false, toggle: () => {} }
          const done = block !== undefined && block !== null && 'kind' in block
          const running = !done
          const startedAtRef = useRef(Date.now())
          const [now, setNow] = useState(() => Date.now())

          const parsedArgs = (() => {
            if (!done) {
              const readArg = name => (typeof block?.args?.text === 'function' ? block.args.text(name) : undefined)
              return {
                mode: readArg('mode'),
                prompt: readArg('prompt') ?? readArg('work') ?? readArg('requirements') ?? '',
                model: readArg('model'),
                effort: readArg('effort'),
              }
            }
            try {
              const obj = JSON.parse(block?.call?.argsRaw ?? '{}')
              return {
                mode: typeof obj.mode === 'string' ? obj.mode : undefined,
                prompt: obj.prompt ?? obj.work ?? obj.requirements ?? '',
                model: typeof obj.model === 'string' ? obj.model : undefined,
                effort: typeof obj.effort === 'string' ? obj.effort : undefined,
              }
            } catch {
              return { mode: undefined, prompt: '', model: undefined, effort: undefined }
            }
          })()

          const tier = toolName === 'agy_review'
            ? 'review'
            : (parsedArgs.mode === 'quick' ? 'quick' : (parsedArgs.mode === 'review' ? 'review' : 'plan'))
          const tierLabel = tier === 'quick' ? t('tierQuickBadge') : (tier === 'review' ? t('tierReviewBadge') : t('tierPlanBadge'))

          useEffect(() => {
            if (!running) return
            const tick = setInterval(() => setNow(Date.now()), 1000)
            return () => clearInterval(tick)
          }, [running])

          if (running) {
            const elapsedMs = Math.max(0, now - startedAtRef.current)
            const secs = Math.floor(elapsedMs / 1000)
            const modelText = [parsedArgs.model, parsedArgs.effort].filter(Boolean).join(' / ')
            const metaParts = [modelText, t('toolRunning')]
            if (secs >= 15) metaParts.push(t('toolInterruptHint'))
            return h('div', { className: 'agy-tool' },
              h('div', { className: 'agy-tool-head agy-tool-head-static', role: 'status' },
                h('span', { className: 'agy-tool-live-dot', 'aria-hidden': true }),
                h('span', { className: `agy-tool-badge agy-tool-badge-${tier}` }, tierLabel),
                h('span', { className: 'agy-tool-title' }, toolName),
                h('span', { className: 'agy-tool-meta' }, metaParts.filter(Boolean).join(' · ')),
                h('span', { className: 'agy-tool-timer' }, duration(Math.max(1000, elapsedMs))),
              ),
            )
          }

          const rawOut = parseToolResultText(block)
          const isError = block?.isError === true || block?.kind === 'error'
          const isReview = toolName === 'agy_review' && !isError
          const parsedReview = isReview ? parseReviewText(rawOut) : undefined

          let verdictBadge = null
          if (isError) {
            verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-fail' }, t('toolError'))
          } else if (parsedReview !== undefined) {
            if (parsedReview.verdictKind === 'pass') {
              verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-pass' }, t('toolPass'))
            } else if (parsedReview.verdictKind === 'notes') {
              verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-notes' }, t('toolPassNotes'))
            } else if (parsedReview.verdictKind === 'fail') {
              verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-fail' }, t('toolFail'))
            }
          }

          const metaSummary = (() => {
            if (isError) return rawOut.split(/\r?\n/)[0] ?? ''
            if (parsedReview !== undefined) {
              const count = parsedReview.findings.length
              const countStr = count > 0 ? `${count} ${t('toolFindings')}` : ''
              return [countStr, parsedReview.summary || parsedReview.head].filter(Boolean).join(' · ')
            }
            const firstPrompt = String(parsedArgs.prompt ?? '').replace(/\s+/g, ' ').trim()
            return [parsedArgs.model, firstPrompt].filter(Boolean).join(' · ')
          })()

          return h('div', { className: 'agy-tool' },
            h('button', {
              type: 'button',
              className: 'agy-tool-head',
              'aria-expanded': disclosure.expanded === true,
              onClick: () => disclosure.toggle?.(),
            },
              h('span', { className: `agy-tool-badge agy-tool-badge-${tier}` }, tierLabel),
              h('span', { className: 'agy-tool-title' }, toolName),
              verdictBadge,
              h('span', { className: 'agy-tool-meta' }, metaSummary),
              h('span', {
                className: 'agy-tool-chev',
                style: { transform: disclosure.expanded ? 'rotate(90deg)' : 'none' },
              }, '▸'),
            ),
            disclosure.expanded
              ? h('div', { className: 'agy-tool-body' },
                parsedReview !== undefined && parsedReview.findings.length > 0
                  ? h('div', null,
                    h('div', { className: 'agy-tool-sec' }, `${t('toolFindingsLabel')} (${parsedReview.findings.length})`),
                    ...parsedReview.findings.map((item, idx) => h('div', { key: idx, className: 'agy-tool-finding' },
                      h('div', { className: 'agy-tool-finding-head' },
                        h('span', { className: `agy-tool-sev agy-tool-sev-${item.severity}` }, item.severity),
                        h('span', null, item.problem),
                      ),
                      item.fix ? h('div', { className: 'agy-tool-fix' }, `fix: ${item.fix}`) : null,
                    )),
                  )
                  : null,
                parsedArgs.prompt
                  ? h('div', null,
                    h('div', { className: 'agy-tool-sec' }, t('toolPromptLabel')),
                    h('pre', { className: 'agy-tool-pre' }, String(parsedArgs.prompt)),
                  )
                  : null,
                rawOut
                  ? h('div', null,
                    h('div', { className: 'agy-tool-sec' }, t('toolOutputLabel')),
                    h('pre', { className: 'agy-tool-pre' }, rawOut),
                  )
                  : null,
              )
              : null,
          )
        }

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
          h(QuickConfigPill, { sessionId: props?.sessionId, placement: 'hero' }),
          h(QuickConfigDialogHost, { hostId: `hero:${props?.sessionId ?? ''}` }),
        )))

        // Mid-conversation quick config pill in the session header.
        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'agy-header-config',
          order: -15,
          locale: NS,
          inject: sessionId => ({ sessionId }),
        }, (props) => h(React.Fragment, null,
          h(QuickConfigPill, { sessionId: props?.sessionId, placement: 'header' }),
          h(QuickConfigDialogHost, { hostId: `header:${props?.sessionId ?? ''}` }),
        )))

        // Inline tool cards for `agy_consult` and `agy_review` inside chat transcripts.
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'agy_consult',
          locale: NS,
        }, (props) => h(AgyToolView, {
          toolName: 'agy_consult',
          block: props?.block,
          useDisclosure: props?.useDisclosure,
        })))

        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'agy_review',
          locale: NS,
        }, (props) => h(AgyToolView, {
          toolName: 'agy_review',
          block: props?.block,
          useDisclosure: props?.useDisclosure,
        })))

        // `/agy` slash command (works both before and during a conversation).
        ctx.inject?.(['commandUi'], (scope) => {
          const commandUi = scope.get('commandUi')
          if (commandUi === undefined) return
          scope.effect(() => commandUi.register({
            name: 'agy',
            label: () => t('cmdLabel'),
            description: () => t('cmdDesc'),
            available: (session) => configStore.isActive(session?.sessionId),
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
                const del = st?.effective?.delegation ?? { allow: true, maxChildren: 2, maxDepth: 1 }
                const planCur = st?.effective?.tiers?.plan?.model
                const consultCur = st?.effective?.tiers?.consult?.model
                const reviewCur = st?.effective?.tiers?.review?.model
                const rows = [
                  {
                    id: '__open_dialog__',
                    label: t('cmdOpenDialog'),
                    detail: t('cmdOpenDialogDetail'),
                  },
                  {
                    id: '__toggle_subagents__',
                    label: `${t('cmdToggleSubagents')} (${del.allow ? `${t('quickSubagentsOn')}×${del.maxChildren}` : t('quickSubagentsOff')})`,
                  },
                ]
                if (st?.isBlank !== true && (st?.session?.hasRoutes || st?.session?.hasBudget)) {
                  rows.push({ id: '__reset_session__', label: t('cmdResetSession') })
                }
                const catalog = Array.isArray(st?.catalog) ? st.catalog : []
                for (const id of catalog) {
                  rows.push({
                    id: `plan:${id}`,
                    label: id,
                    group: { name: 'plan', label: t('cmdGroupPlan') },
                    ...planCur === id ? { active: true } : {},
                  })
                }
                for (const id of catalog) {
                  rows.push({
                    id: `consult:${id}`,
                    label: id,
                    group: { name: 'consult', label: t('cmdGroupConsult') },
                    ...consultCur === id ? { active: true } : {},
                  })
                }
                for (const id of catalog) {
                  rows.push({
                    id: `review:${id}`,
                    label: id,
                    group: { name: 'review', label: t('cmdGroupReview') },
                    ...reviewCur === id ? { active: true } : {},
                  })
                }
                return rows
              },
              onSelect: async (option, session) => {
                const sid = session?.sessionId
                if (option.id === '__open_dialog__') {
                  configStore.openDialog(sid, undefined)
                  return
                }
                const st = configStore.peek(sid)
                const scopeKind = st?.isBlank === false ? 'session' : 'global'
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
  },
})
