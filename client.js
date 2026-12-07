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
     * fallback so a renamed token still renders, and the only stylesheet is a
     * component-owned <style> element under this plugin's `agy-` prefix.
     */

    const React = require('react')
    const h = React.createElement
    /*
     * The dashboard's view layer is inlined below rather than required from a
     * sibling file. A client bundle may only `require` platform seeds (`react`,
     * `react-dom`) or another package id: the loader's require misses the module
     * table for a relative path, and a module that is not itself wrapped in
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
      modelsTitle: '本机 agy 可用模型（点一下填入）',
      modelsEmpty: '还没读到模型列表，点「重新读取」再试；agy 未安装或未登录时会读不到。',
      catalogAt: '读取于',
      noForm: '配置服务未就绪，此页面暂时无法编辑。',
      readonly: '当前配置不可写。',
      saving: '保存中…',
      saved: '已保存',
      saveFailed: '保存失败，请重试。',
      dashTitle: 'agy 运行看板',
      dashTabCurrent: '本次任务',
      dashTabHistory: '历史',
      dashCalls: '调用',
      dashThisTask: '本次任务',
      dashInput: '输入',
      dashOutput: '输出',
      dashThinking: 'thinking',
      dashLatency: '耗时',
      dashHitRate: '缓存命中',
      dashCached: '缓存读',
      dashNewInput: '新增输入',
      dashRunning: '运行中',
      dashIdle: '空闲',
      dashFinished: '已结束',
      dashConsole: 'agy 输出',
      dashConsoleEmpty: '还没有输出行。',
      dashNoCalls: '本次任务还没有已完成的调用。',
      dashNoHistory: '还没有历史记录。',
      dashQuotaWeekly: '周',
      dashQuotaFiveHour: '5 小时',
      dashQuotaUnknown: '额度读取中…',
      dashQuotaUnavailable: '额度不可用',
      dashRefreshQuota: '刷新额度',
      dashRefreshing: '读取中…',
      dashLoadFailed: '读取看板失败：',
      dashFootnote: '额度与 token 来自 agy 自身输出；调用历史存在 ~/.dsh/agy-mode。控制台仅在本次运行内保留。',
      dashOpen: 'agy 运行看板',
      dashClose: '关闭',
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
      quickOpenDash: '运行看板',
      cmdLabel: 'Antigravity 配置',
      cmdDesc: '切换 agy 三档模型、思考强度、子代理预算或打开运行看板',
      cmdSearch: '搜索 agy 模型或操作…',
      cmdEmpty: '暂无可选项',
      cmdNoMatch: '未找到匹配项',
      cmdOpenDialog: '打开完整快捷配置…',
      cmdOpenDialogDetail: '调整规划/快问/审核三档模型、子代理预算与打断开关',
      cmdOpenDash: '打开 agy 运行看板',
      cmdOpenDashDetail: '查看实时控制台、token 统计、缓存命中率与额度',
      cmdToggleSubagents: '切换子代理权限',
      cmdResetSession: '清除本会话覆盖（恢复默认）',
      cmdGroupPlan: '切换规划档模型 (plan)',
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
      modelsTitle: 'agy models on this machine (click to fill in)',
      modelsEmpty: 'No model list yet. Press the button again; an uninstalled or signed-out agy cannot be read.',
      catalogAt: 'read at',
      noForm: 'The configuration service is not ready, so this page cannot be edited right now.',
      readonly: 'This configuration is not writable.',
      saving: 'Saving…',
      saved: 'Saved',
      saveFailed: 'The save did not land. Try again.',
      dashTitle: 'agy runtime',
      dashTabCurrent: 'This task',
      dashTabHistory: 'History',
      dashCalls: 'calls',
      dashThisTask: 'this task',
      dashInput: 'input',
      dashOutput: 'output',
      dashThinking: 'thinking',
      dashLatency: 'latency',
      dashHitRate: 'cache hit',
      dashCached: 'cache read',
      dashNewInput: 'new input',
      dashRunning: 'running',
      dashIdle: 'idle',
      dashFinished: 'finished',
      dashConsole: 'agy output',
      dashConsoleEmpty: 'No output lines yet.',
      dashNoCalls: 'No finished calls in this task yet.',
      dashNoHistory: 'No history yet.',
      dashQuotaWeekly: 'weekly',
      dashQuotaFiveHour: '5h',
      dashQuotaUnknown: 'Reading quota…',
      dashQuotaUnavailable: 'Quota unavailable',
      dashRefreshQuota: 'Refresh quota',
      dashRefreshing: 'Reading…',
      dashLoadFailed: 'Could not read the dashboard: ',
      dashFootnote: 'Quota and tokens come from agy itself; call history is stored under ~/.dsh/agy-mode. The console is kept for this run only.',
      dashOpen: 'agy runtime dashboard',
      dashClose: 'Close',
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
      quickOpenDash: 'Dashboard',
      cmdLabel: 'Antigravity config',
      cmdDesc: 'Switch agy tier models, reasoning effort, delegation budget, or open the dashboard',
      cmdSearch: 'Search agy models or actions…',
      cmdEmpty: 'No options available',
      cmdNoMatch: 'No matching options',
      cmdOpenDialog: 'Open full quick config…',
      cmdOpenDialogDetail: 'Configure plan/consult/review tiers, delegation budget & switches',
      cmdOpenDash: 'Open agy runtime dashboard',
      cmdOpenDashDetail: 'View live console, token totals, cache hit rate & quota',
      cmdToggleSubagents: 'Toggle subagents',
      cmdResetSession: 'Reset session overrides to defaults',
      cmdGroupPlan: 'Switch plan model',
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

    const CSS = `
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
.agy-models{margin:0;padding:8px 10px;max-height:150px;overflow:auto;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:8px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:17px;white-space:pre-wrap;word-break:break-word}
.agy-check{display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px}
.agy-check input{margin:0;accent-color:var(--dsw-alias-brand-primary,#247bbf)}
.agy-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
`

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
    function TierFields({ tier, t, value, catalog, writable, save }) {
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

      /** Ask the Host row to re-read `agy models`; the catalog arrives as config. */
      const refreshModels = () => save('modelProbeNonce', String(Date.now()))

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
        h('style', undefined, CSS),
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
          catalog.length === 0 ? null : h('pre', { className: 'agy-models' }, catalog.join('\n')),
          catalog.length > 0 && typeof value.modelCatalogAt === 'string' && value.modelCatalogAt.length > 0
            ? h('span', { className: 'agy-hint' }, `${t.t('catalogAt')} ${value.modelCatalogAt}`)
            : null,
        ),
      )
    }

    /**
     * The sidebar entry: a compact trigger that opens the panel.
     *
     * The footer seat is narrow (about 40px collapsed), so it shows a glyph and a
     * live dot rather than figures — text there would break the sidebar. The full
     * panel opens over the app, which is the only place with room for it.
     */
    /** Route the Host row registers. */
    const ROUTE = '/api/agy-dashboard'

    /** Poll cadence while the panel is open and idle, in milliseconds. */
    const POLL_IDLE_MS = 4000

    /** Poll cadence while a call is running: the console is worth watching. */
    const POLL_LIVE_MS = 500

  /** Console lines the panel keeps, matching the store's own ring. */
  const CONSOLE_LINES = 200

    /** Scale a token count for a tile. */
    function scale(value) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '0'
      return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value))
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

    /**
     * Cache-hit percentage for the input composition bar.
     *
     * Returns undefined when there is nothing to divide, so the view can omit the
     * bar rather than draw 0% over a division by zero.
     */
    function cachePercent(totals) {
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
    function historyChoices(snapshot) {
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
     * @param query - `{ rootId, sessionId, consoleCallId, consoleSince }`.
     */
    async function fetchSnapshot(query = {}) {
      const params = new URLSearchParams()
      if (query.rootId !== undefined) params.set('rootId', query.rootId)
      if (query.sessionId !== undefined) params.set('sessionId', query.sessionId)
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
    async function refreshQuota() {
      const response = await fetch(`${ROUTE}/quota/refresh`, { method: 'POST', credentials: 'same-origin' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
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

    /**
     * Build the dashboard's components.
     *
     * @param React - the React instance the loader handed `client.js`.
     * @param strings - the locale table for this card.
     * @returns `{ DashboardPanel, useDashboard }`.
     */
    function createDashboardView(React, strings) {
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

        // A generation counter: a response that belonged to a previous task (or a
        // superseded poll) must not overwrite the panel, even briefly.
        const generationRef = useRef(0)

        const read = useCallback(async (query) => {
          const generation = generationRef.current
          try {
            const next = await fetchSnapshot(query)
            if (generation !== generationRef.current) return undefined
            setSnapshot(previous => {
              // Console lines arrive as a delta from `consoleSince`. Replacing the
              // snapshot wholesale would throw away every earlier line and leave
              // the panel showing only the newest one or two.
              if (next.console === undefined) return next
              if (previous === undefined || previous.console === undefined) return next
              if (previous.console.callId !== next.console.callId) return next
              if ((next.console.from ?? 0) === 0) return next
              const merged = [...previous.console.lines, ...next.console.lines]
              return { ...next, console: { ...next.console, lines: merged.slice(-CONSOLE_LINES) } }
            })
            setError(undefined)
            return next
          } catch (failure) {
            // A failure from a superseded poll must not surface either: it would
            // report an error for a task the user already left.
            if (generation !== generationRef.current) return undefined
            // Keep the last good snapshot on screen: a flicker to empty on one
            // failed poll reads as "the dashboard broke".
            setError(String(failure?.message ?? failure))
            return undefined
          }
        }, [])

        // Reset the cursors when the task changes, and only then: pausing toggles
        // the polling effect too, and clearing the offsets there would re-fetch
        // lines that are already on screen.
        useEffect(() => {
          consoleCallRef.current = undefined
          sinceRef.current = 0
          // Invalidate anything already in flight for the previous task.
          generationRef.current += 1
        }, [selectedRootId])

        useEffect(() => {
          let cancelled = false
          let timer
          const tick = async () => {
            if (cancelled) return
            // A paused panel must actually stop asking: otherwise the pause
            // button only stops re-rendering, not the network traffic.
            if (paused) { timer = setTimeout(tick, POLL_IDLE_MS); return }
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
              timer = setTimeout(tick, POLL_IDLE_MS)
              return
            }
            const next = await read({
              rootId: selectedRootId,
              consoleCallId: consoleCallRef.current,
              consoleSince: sinceRef.current,
            })
            // The task may have changed, or the panel unmounted, while this was in
            // flight; a stale response must not touch refs or schedule again.
            if (cancelled) return
            if (next !== undefined) {
              const live = Array.isArray(next.activeCalls) && next.activeCalls.length > 0
              // Follow the newest running call's console automatically, so the panel
              // shows something without the user picking a call first.
              // Follow the newest call, so a second call started later becomes the
              // one on screen instead of the panel sticking to the first forever.
              if (live && !next.activeCalls.some(call => call.id === consoleCallRef.current)) {
                consoleCallRef.current = next.activeCalls[0].id
                sinceRef.current = 0
              }
              if (next.console !== undefined) sinceRef.current = next.console.nextSince ?? 0
              timer = setTimeout(tick, live ? POLL_LIVE_MS : POLL_IDLE_MS)
            } else {
              timer = setTimeout(tick, POLL_IDLE_MS)
            }
          }
          timer = setTimeout(tick, 0)
          return () => { cancelled = true; if (timer !== undefined) clearTimeout(timer) }
        }, [read, selectedRootId, paused])

        return {
          snapshot,
          error,
          // Refresh carries the cursors as well: dropping them would refetch lines
          // already on screen, or lose the tail it has not asked for yet.
          refresh: () => read({
            rootId: selectedRootId,
            consoleCallId: consoleCallRef.current,
            consoleSince: sinceRef.current,
          }),
          pause: () => setPaused(value => !value),
          paused,
        }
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
    const DASHBOARD_STYLE = `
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
    .agy-dash-trigger{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px;border:1px solid var(--dsw-alias-border-primary,light-dark(#d7dbe3,#353b48));border-radius:6px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));color:inherit;font:inherit;font-size:11px;cursor:pointer}
.agy-dash-trigger:hover{background:var(--dsw-alias-bg-layer-2,light-dark(#f2f4f7,#1a1e26))}
.agy-dash-trigger-glyph{font-family:var(--dsw-alias-font-family-mono,ui-monospace,monospace);font-size:11px;letter-spacing:.02em}
.agy-dash-trigger-label{font-size:11px}
.agy-dash-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:light-dark(rgba(15,17,21,.34),rgba(0,0,0,.58))}
.agy-dash-modal{position:relative;width:min(880px,100%);max-height:86vh;overflow:auto;padding:18px 20px;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:14px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));box-shadow:0 18px 48px light-dark(rgba(15,17,21,.18),rgba(0,0,0,.6))}
.agy-dash-close{position:absolute;top:10px;inset-inline-end:12px;width:26px;height:26px;border:none;border-radius:6px;background:transparent;color:inherit;font-size:18px;line-height:1;cursor:pointer}
.agy-dash-close:hover{background:var(--dsw-alias-bg-layer-2,light-dark(#f2f4f7,#1a1e26))}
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
.agy-tool-console{margin:0;padding:6px 10px;border:1px solid var(--dsw-alias-border-secondary,light-dark(#e3e6ec,#2c313c));border-radius:6px;background:var(--dsw-alias-bg-layer-1,light-dark(#ffffff,#12151b));font-family:var(--dsw-alias-font-family-mono,ui-monospace,monospace);font-size:11px;line-height:16px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-secondary,light-dark(#4a5160,#c3c9d4))}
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

    /** Locale keys the dashboard adds, layered over the card's table. */
    function dashStrings(bound) {
      return {
        title: bound('dashTitle'),
        tabCurrent: bound('dashTabCurrent'),
        tabHistory: bound('dashTabHistory'),
        calls: bound('dashCalls'),
        thisTask: bound('dashThisTask'),
        input: bound('dashInput'),
        output: bound('dashOutput'),
        thinking: bound('dashThinking'),
        latency: bound('dashLatency'),
        hitRate: bound('dashHitRate'),
        cached: bound('dashCached'),
        newInput: bound('dashNewInput'),
        running: bound('dashRunning'),
        idle: bound('dashIdle'),
        finished: bound('dashFinished'),
        console: bound('dashConsole'),
        consoleEmpty: bound('dashConsoleEmpty'),
        noCalls: bound('dashNoCalls'),
        noHistory: bound('dashNoHistory'),
        quotaWeekly: bound('dashQuotaWeekly'),
        quotaFiveHour: bound('dashQuotaFiveHour'),
        quotaUnknown: bound('dashQuotaUnknown'),
        quotaUnavailable: bound('dashQuotaUnavailable'),
        refreshQuota: bound('dashRefreshQuota'),
        refreshing: bound('dashRefreshing'),
        loadFailed: bound('dashLoadFailed'),
        footnote: bound('dashFootnote'),
        dashOpen: bound('dashOpen'),
        dashClose: bound('dashClose'),
      }
    }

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
      let dashState = { open: false }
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
          for (const [k, existing] of cache.entries()) {
            if (k === key) continue
            cache.set(k, {
              ...existing,
              defaults: data.defaults,
              catalog: data.catalog,
              catalogAt: data.catalogAt,
            })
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
        openDashboard() {
          dashState = { open: true }
          notify()
        },
        closeDashboard() {
          if (!dashState.open) return
          dashState = { open: false }
          notify()
        },
        getDashboard: () => dashState,
      }
    }

    /** Short model display label for compact pills. */
    function shortModel(model) {
      if (typeof model !== 'string' || model.length === 0) return 'CLI'
      return model.replace(/^gemini-/, 'g-')
    }

    return {
      name: 'dsh-agy-mode',
      // `configForms` is the only data path for the Plugins page; the quick UI
      // and live tool cards also use the Host `/api/agy-dashboard` endpoints.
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

        // The dashboard lives in the sidebar footer, not on this bundle's page:
        // it is something to glance at while working, not a setting.
        const { DashboardPanel } = createDashboardView(React, dashStrings(t))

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
          }, [isOwner, state?.rootId, state?.isBlank])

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
              className: 'agy-dash-overlay',
              role: 'dialog',
              'aria-modal': 'true',
              onClick: (event) => { if (event.target === event.currentTarget) configStore.closeDialog() },
            },
              h('div', { className: 'agy-dash-modal agy-quick-modal' },
                h('button', {
                  type: 'button',
                  className: 'agy-dash-close',
                  'aria-label': t('dashClose'),
                  onClick: () => configStore.closeDialog(),
                }, '×'),
                h('div', { className: 'agy-quick-head' },
                  h('span', { className: 'agy-quick-title' }, t('quickTitle')),
                  h('span', { className: 'agy-dash-pill' }, isSessionScope ? t('quickScopeSession') : t('quickScopeGlobal')),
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
                    h('button', {
                      type: 'button',
                      className: 'agy-btn',
                      onClick: () => { configStore.closeDialog(); configStore.openDashboard() },
                    }, t('quickOpenDash')),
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

        /** Inline chat tool card for `agy_consult` and `agy_review` (live progress + collapsible verdict). */
        function AgyToolView({ toolName, sessionId, block, useDisclosure }) {
          const disclosure = typeof useDisclosure === 'function' ? useDisclosure() : { expanded: false, toggle: () => {} }
          const done = block !== undefined && block !== null && 'kind' in block
          const running = !done
          const startedAtRef = useRef(Date.now())
          const [now, setNow] = useState(() => Date.now())
          const [live, setLive] = useState(undefined)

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

          useEffect(() => {
            if (!running) return
            let cancelled = false
            let timer
            const poll = async () => {
              if (cancelled) return
              try {
                const snap = await fetchSnapshot({ sessionId })
                if (cancelled) return
                const calls = Array.isArray(snap?.activeCalls) ? snap.activeCalls : []
                const match = calls.find(c => c.tool === toolName) ?? calls[0]
                if (match !== undefined) {
                  let lines = Array.isArray(snap?.console?.lines) && snap.console.callId === match.id
                    ? snap.console.lines
                    : []
                  if (lines.length === 0 && match.id !== undefined) {
                    const detail = await fetchSnapshot({ sessionId, consoleCallId: match.id })
                    if (!cancelled && Array.isArray(detail?.console?.lines)) lines = detail.console.lines
                  }
                  if (!cancelled) setLive({ call: match, lines: lines.slice(-3) })
                }
              } catch {
                // Keep quiet on transient poll failures.
              }
              if (!cancelled) timer = setTimeout(poll, 800)
            }
            timer = setTimeout(poll, 150)
            return () => { cancelled = true; if (timer !== undefined) clearTimeout(timer) }
          }, [running, sessionId, toolName])

          if (running) {
            const startedAt = typeof live?.call?.startedAt === 'number' ? live.call.startedAt : startedAtRef.current
            const elapsedMs = Math.max(0, now - startedAt)
            const secs = Math.floor(elapsedMs / 1000)
            const modelText = [live?.call?.model ?? parsedArgs.model, live?.call?.effort ?? parsedArgs.effort].filter(Boolean).join(' / ')
            const metaParts = [modelText, t('toolRunning')]
            if (secs >= 15) metaParts.push(t('toolInterruptHint'))
            const previewLines = Array.isArray(live?.lines) && live.lines.length > 0 ? live.lines : []
            return h('div', { className: 'agy-tool' },
              h('div', { className: 'agy-tool-head agy-tool-head-static', role: 'status' },
                h('span', { className: 'agy-tool-live-dot', 'aria-hidden': true }),
                h('span', { className: `agy-tool-badge agy-tool-badge-${tier}` }, tierLabel),
                h('span', { className: 'agy-tool-title' }, toolName),
                h('span', { className: 'agy-tool-meta' }, metaParts.filter(Boolean).join(' · ')),
                h('span', { className: 'agy-tool-timer' }, duration(Math.max(1000, elapsedMs))),
              ),
              previewLines.length > 0
                ? h('pre', { className: 'agy-tool-console' }, previewLines.join('\n'))
                : null,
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

        /** The sidebar entry, closed over the bound `t` and the built panel. */
        function DashboardTrigger(props) {
          const ReactDOM = require('react-dom')
          const [localOpen, setLocalOpen] = useState(false)
          useStoreVersion(configStore)
          const open = localOpen || configStore.getDashboard().open === true
          const close = () => {
            setLocalOpen(false)
            configStore.closeDashboard()
          }
          const wide = props?.wide === true
          const say = props?.t ?? t
          const Panel = props?.Panel ?? DashboardPanel
          return h(React.Fragment, null,
            h('button', {
              type: 'button',
              className: 'agy-dash-trigger',
              title: say('dashOpen'),
              'aria-label': say('dashOpen'),
              onClick: () => setLocalOpen(value => !value),
            },
              h('span', { className: wide ? 'agy-dash-trigger-label' : 'agy-dash-trigger-glyph' }, 'agy'),
            ),
            h(QuickConfigDialogHost, { hostId: 'sidebar-global' }),
            open
              ? ReactDOM.createPortal(
                h('div', {
                  className: 'agy-dash-overlay',
                  role: 'dialog',
                  'aria-modal': 'true',
                  onClick: (event) => { if (event.target === event.currentTarget) close() },
                },
                  h('div', { className: 'agy-dash-modal' },
                    h('button', {
                      type: 'button',
                      className: 'agy-dash-close',
                      'aria-label': say('dashClose'),
                      onClick: close,
                    }, '×'),
                    h(Panel, {}),
                  ),
                ),
                document.body,
              )
              : null,
          )
        }

        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-agy-dashboard', '')
          style.textContent = DASHBOARD_STYLE
          document.head.appendChild(style)
          return () => style.remove()
        }, 'agy-mode:dashboard-style')

        // Declared here, not in the factory's outer scope: it closes over `t` and
        // `DashboardPanel`, and a trigger outside `apply` throws ReferenceError on
        // first render.
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'agy-mode-dashboard',
          order: 20,
          locale: NS,
        }, (props) => DashboardTrigger({ ...props, t, Panel: DashboardPanel })))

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

        // Inline real-time tool cards for `agy_consult` and `agy_review` inside chat transcripts.
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'agy_consult',
          locale: NS,
          inject: sessionId => ({ sessionId }),
        }, (props) => h(AgyToolView, {
          toolName: 'agy_consult',
          sessionId: props?.sessionId,
          block: props?.block,
          useDisclosure: props?.useDisclosure,
        })))

        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'agy_review',
          locale: NS,
          inject: sessionId => ({ sessionId }),
        }, (props) => h(AgyToolView, {
          toolName: 'agy_review',
          sessionId: props?.sessionId,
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
                const reviewCur = st?.effective?.tiers?.review?.model
                const rows = [
                  {
                    id: '__open_dialog__',
                    label: t('cmdOpenDialog'),
                    detail: t('cmdOpenDialogDetail'),
                  },
                  {
                    id: '__open_dashboard__',
                    label: t('cmdOpenDash'),
                    detail: t('cmdOpenDashDetail'),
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
                if (option.id === '__open_dashboard__') {
                  configStore.openDashboard()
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
