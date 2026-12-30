window.__ModuleLoader__.load({
  id: 'dsh-agy-mode',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    /** Inline stroke glyphs: weights and baselines no longer depend on platform fonts. */
    const AGY_ICON_PATHS = {
      spark: ['M8 1.6l1.9 4.5 4.5 1.9-4.5 1.9L8 14.4l-1.9-4.5L1.6 8l4.5-1.9z'],
      chevron: ['M6 3.6 10.4 8 6 12.4'],
      close: ['M4.2 4.2l7.6 7.6', 'M11.8 4.2l-7.6 7.6'],
      activity: ['M1.6 8h2.9l2-4.6 3 9.2 2-4.6h2.9'],
      shield: ['M8 1.6l4.9 1.9v4.1c0 3-2 5.1-4.9 6.4-2.9-1.3-4.9-3.4-4.9-6.4V3.5z'],
      gauge: ['M2.6 12.2a5.4 5.4 0 1 1 10.8 0', 'M8 10.2l2.6-3.2'],
      check: ['M3.2 8.4l3.1 3.1 6.5-7'],
      alert: ['M8 2.1 14 12.8H2z', 'M8 6.4v3', 'M8 11.2h.01'],
      sliders: ['M2 4h6', 'M8 4h6', 'M2 12h3', 'M5 12h9', 'M2 8h9', 'M11 8h3'],
      search: ['M7 12.2a5.2 5.2 0 1 0 0-10.4 5.2 5.2 0 0 0 0 10.4z', 'M10.9 10.9 14 14'],
      copy: ['M5.5 5.5h7v8h-7z', 'M3.5 10.5v-7h7'],
      refresh: ['M13.2 6.4A5.7 5.7 0 1 0 13 10.8', 'M13.2 2.7v3.8h-3.8'],
      play: ['M5.2 3.4 12 8l-6.8 4.6z'],
    }

    /** One decorative inline SVG icon (16-unit grid, currentColor stroke). */
    function AgyIcon({ name, size = 16, className }) {
      const paths = AGY_ICON_PATHS[name] ?? []
      return h('svg', {
        className: className === undefined ? 'agy-icon' : `agy-icon ${className}`,
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, ...paths.map((d, index) => h('path', { key: index, d })))
    }
    /**
     * Small bilingual eyebrow. The trailing English subtitle gets its own span
     * so the display typography can style it independently from the Chinese
     * label.
     */
    function Eyebrow({ text }) {
      const raw = String(text ?? '')
      const split = raw.indexOf(' · ')
      if (split < 0) return h('span', { className: 'agy-eyebrow' }, raw)
      return h('span', { className: 'agy-eyebrow' },
        h('span', { className: 'agy-eyebrow-cn' }, raw.slice(0, split)),
        ' · ',
        h('span', { className: 'agy-eyebrow-en' }, raw.slice(split + 3)),
      )
    }
    const { useState, useCallback, useEffect, useRef, useSyncExternalStore } = React
    /** Profile entry id of the Host configuration row; also the settings namespace. */
    const ENTRY_ID = 'agy-planner-config'
    /** Locale namespace, matching what `ctx.locale.register` below declares. */
    const NS = 'agyMode'

    /** Reasoning efforts `agy` accepts, in the order the CLI documents them. */
    const EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max']

    /** The three cost tiers this configuration sets, with their field prefixes. */
    const TIERS = [
      { id: 'plan', labelKey: 'tierPlan', hintKey: 'tierPlanHint' },
      { id: 'consult', labelKey: 'tierConsult', hintKey: 'tierConsultHint' },
      { id: 'review', labelKey: 'tierReview', hintKey: 'tierReviewHint' },
    ]

    /**
     * Scene presets, mirrored from `config-model.js` for the plugin page.
     *
     * The page used to render these buttons from the config response only, so a
     * failed first request removed them entirely. The bundle cannot `require` a
     * server module, so the list is duplicated here and `client-bundle.test.js`
     * asserts the two copies are identical — drift is caught by the suite, not
     * by a user noticing a stale scene.
     */
    const SCENE_PRESETS = [
      {
        id: 'frugal',
        tiers: {
          plan: { model: 'gemini-3.8-flash', effort: 'medium' },
          consult: { model: 'gemini-3.8-flash', effort: 'none' },
          review: { model: 'gemini-3.8-flash', effort: 'medium' },
        },
      },
      {
        id: 'balanced',
        tiers: {
          plan: { model: 'gemini-4-hydrogen', effort: 'high' },
          consult: { model: 'gemini-3.8-flash', effort: 'low' },
          review: { model: 'gemini-4-hydrogen', effort: 'high' },
        },
      },
      {
        id: 'strict',
        tiers: {
          plan: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
          consult: { model: 'gemini-4-hydrogen', effort: 'medium' },
          review: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
        },
      },
    ]

    /** Right-sidebar page identity for the orchestration panel. */
    const ORCH_TAB_ID = 'dsh-agy-mode/orchestration'
    const ORCH_TAB_KIND = 'agy-mode/orchestration'
    /** The sidebar service may arrive after this bundle; retry briefly, then give up. */
    const ORCH_TAB_RETRY_MS = 250
    const ORCH_TAB_MAX_RETRIES = 120
    /** Poll cadence: fast while agy is working, slow when the task is idle. */
    const ORCH_POLL_LIVE_MS = 2_000
    const ORCH_POLL_IDLE_MS = 6_000
    const ORCH_POLL_ERROR_MS = 15_000
    /** If an EventSource never delivers its first ready/snapshot event, fall back to polling. */
    const ORCH_SSE_OPEN_TIMEOUT_MS = 8_000
    const zh = {
      title: '反重力协同（跨模式）',
      description: '叠加在当前宿主预设之上的外部规划、评审与质量闸门层：可配置三档模型与思考强度、默认启用策略（全局或按预设）以及仓库与成本策略。保存后下一次 agy 调用即生效，不必新建任务。',
      heroEyebrow: '反重力协同 · PLUGIN',
      tierPlan: '规划档',
      tierPlanHint: 'agy_consult 默认走这一档：出实现方案。',
      tierConsult: '快问档',
      tierConsultHint: 'agy_consult 传 mode: "quick" 时走这一档，用于一句话就能答完的问题。',
      tierReview: '审核档',
      tierReviewHint: 'agy_review 质量闸门走这一档。',
      matrixTier: '档位',
      model: '模型',
      effort: '思考强度',
      modelPlaceholder: '留空 = 用 CLI 默认模型',
      effortDefault: 'CLI 默认',
      modelHint: '模型 id 以强度结尾（如 -high）时会自带强度，此时强度选项不生效。留空两项即交给 CLI 决定。',
      listModels: '重新读取本机模型',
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
      notificationsTitle: '桌面通知',
      notificationsHint: '仅在窗口不可见时提醒：长时间 agy 调用完成，或质量闸门进入已停下状态；内容只含通用标题，不含提示词、模型或文件信息。',
      desktopNotifications: '启用桌面通知',
      desktopNotificationsHint: '默认开启。只有浏览器已授予通知权限时才会发送；首次打开开关会请求权限，被拒后静默跳过。',
      requestNotificationPermission: '允许桌面通知',
      requestNotificationPermissionHint: '浏览器尚未授予桌面通知权限；点击后由浏览器询问。被拒后会静默跳过，不会自动重复打扰。',
      notificationThreshold: '长调用通知阈值（秒）',
      notificationThresholdHint: 'agy 调用时长超过该秒数才发送完成通知（1–3600 秒，默认 30）。',
      notifyCallTitle: 'Antigravity 调用完成',
      notifyCallBody: '窗口不可见时，一个长时间运行的 agy 调用已完成。',
      notifyGateTitle: 'Antigravity 闸门已停下',
      notifyGateBody: '评审闸门进入已停下状态，需要你回来处理。',
      preflightTitle: '评审前本地预检',
      preflightHint: '改了东西但本地检查还没过时，先别花 agy 的审核额度与等待时间。',
      preflightCommand: '预检命令',
      preflightPlaceholder: '留空 = 不预检；例如 pnpm test 或 npm run check',
      preflightTimeout: '超时（秒）',
      preflightNote: '命令会在评审目录里由插件自己执行：失败或超时直接把日志尾部退回修复，不调用 agy；通过则把真实验证摘要并入送审提示词。',
      quickTitle: '反重力快捷配置',
      quickEyebrow: '快捷配置 · QUICK CONFIG',
      pillOff: '关',
      pillEnableTitle: '开启本会话反重力协同（也可在 /agy 或快捷配置中切换）',
      activeTitle: '反重力协同（跨模式）',
      activeSessionOn: '本会话开启反重力协同',
      activeSessionHint: '关闭后本会话不注入协作提示词、不拦截收尾与子代理，agy_* 工具也从本会话隐藏；宿主模式本身不受影响。',
      activeClearOverride: '恢复跟随预设/全局默认',
      activationTitle: '默认启用策略',
      activationHint: '只决定没有单独开关的会话是否默认开启；任意模式下的会话都可以通过胶囊或 /agy 单独开关。',
      activationGlobal: '全局默认：新会话自动开启',
      activationPresets: '按宿主预设默认开启（每行一个，如 standard、ptc）',
      activationScopeHint: '全局默认当前只读；把「保存作用域」切到「全局默认」后再编辑。',
      activeSourceSession: '本会话单独设置',
      activeSourcePreset: '按宿主预设默认开启',
      activeSourceGlobal: '全局默认',
      quickSubagentsOn: '子代理',
      quickSubagentsOff: '禁子代理',
      quickDefaultBadge: '默认',
      quickSessionBadge: '本会话',
      quickScopeSession: '本会话',
      quickScopeGlobal: '全局默认',
      quickAlsoDefault: '同时存为全局默认',
      quickResetSession: '重置本会话覆盖',
      presetFrugal: '快速省钱',
      presetBalanced: '日常均衡',
      presetStrict: '严格把关',
      presetTaglineFrugal: '更省的模型组合',
      presetTaglineBalanced: '日常的均衡组合',
      presetTaglineStrict: '更强的评审把关',
      presetTitle: '一键场景',
      presetHint: '只改三档模型与强度，不动开关；保存时按当前作用域生效。',
      settingsNavLabel: '设置导航',
      settingsFilterPlaceholder: '筛选设置…（按 / 聚焦）',
      settingsFilterLabel: '筛选设置',
      settingsFilterClear: '清除筛选',
      settingsFilterCount: '{count} 项匹配',
      settingsFilterEmpty: '没有匹配的设置项',
      settingsAutosave: '更改自动保存，下一次 agy 调用生效',
      settingsSavingCount: '正在保存…',
      settingsSaved: '已自动保存',
      settingsErrorCount: '{count} 项保存失败',
      settingsExpandAll: '展开全部',
      settingsCollapseAll: '收起全部',
      settingsSceneApply: '点击应用此场景',
      settingsSceneActive: '当前场景',
      cmdGroupPresets: '一键场景',
      statsTitle: '累计用量',
      statsToday: '今日',
      statsWeek: '近 7 天',
      statsCached: '缓存命中',
      statsThinking: '思考',
      quotaTitle: '账户额度',
      quotaHint: '仅点击时调用官方 agy usage --json，绝不后台轮询；按个人 / Workspace 语义展示。',
      quotaRefresh: '查看账户额度',
      quotaLoading: '查询额度中…',
      quotaLoaded: '额度已更新',
      quotaFailed: '查询额度失败',
      quotaUnsupported: '当前 agy CLI 不支持账户额度查询（自检能力矩阵已标注）。',
      quotaDisabled: '不可用',
      quotaRemaining: '剩余',
      quotaResetAt: '重置时间',
      quotaLowHint: '额度偏低：可手动切换到「快速省钱」场景，不会自动切换。',
      quotaWorkspaceAdminHint: 'Workspace / Team 额度由管理员在 gemini.admin.google.com 管理；如需增额请联系管理员。',
      quotaAccountPersonal: '个人账号额度',
      quotaAccountWorkspace: 'Workspace / Team 账号',
      quotaEmpty: '没有可展示的额度窗口。',
      conversationsTitle: '会话卫生',
      conversationsHint: '手动查看插件创建的 agy 会话占用，并只清理/压缩插件记录过的会话 ID。',
      conversationsRefresh: '刷新会话占用',
      conversationsLoading: '刷新中…',
      conversationsLoaded: '已刷新',
      conversationsFailed: '会话操作失败',
      conversationsCompact: '压缩插件会话',
      conversationsClean: '清理已结束任务的会话',
      conversationsConfirmClean: '确认删除插件记录的会话？这不会影响你自己的其他会话，后续调用将冷启动。',
      conversationsConfirmCompact: '确认压缩插件记录的会话？将保留备份并释放磁盘。',
      conversationsConfirm: '确认执行',
      conversationsCancel: '取消',
      conversationsTotal: '会话总数',
      conversationsPlugin: '插件创建',
      conversationsUnsupported: '当前 agy CLI 不支持会话列表（自检能力矩阵已标注）。',
      conversationsCleaned: '已处理会话',
      conversationsEmpty: '没有发现插件创建的会话。',
      qualityTrendTitle: '近 30 天质量趋势',
      qualityTrendHint: '首轮通过率、平均轮数、停滞/人工放行、问题分布与平均成本（跨重启累计）。',
      qualityFirstRoundPass: '首轮通过率',
      qualityAvgRounds: '平均评审轮数',
      qualityStalled: '停滞次数',
      qualityAccepted: '人工放行',
      qualitySeverity: '问题分布',
      qualityAvgCost: '每任务平均成本',
      qualityNoData: '还没有可展示的趋势数据。',
      statsRefresh: '刷新用量',
      statsEmpty: '还没有调用记录；持久化状态启用后会跨重启累计。',
      doctorTitle: '环境自检',
      doctorHint: '手动运行一次：可执行文件、版本、登录、CLI 能力矩阵、安全水位与暴露工具数，不消耗 agy 额度。',
      doctorRun: '运行自检',
      doctorRunning: '自检中…',
      doctorFailed: '自检失败',
      doctorTools: '暴露工具',
      doctorStateFile: '状态文件',
      doctorRepoConfig: '仓库配置',
      doctorFlags: 'CLI 能力',
      doctorCapabilities: '能力矩阵',
      doctorCapSandbox: '终端沙箱（--sandbox）',
      doctorCapSettings: '会话级设置（--settings）',
      doctorCapServer: '共享本地服务（--server）',
      doctorCapAgent: '自定义 Agent（--agent）',
      doctorCapStreamJsonInput: '多轮流式输入（--input-format stream-json）',
      doctorCapUsage: '账户额度（agy usage）',
      doctorCapConversations: '会话管理（agy conversations）',
      doctorSafety: '安全与合规水位',
      safetyReadOnly: '只读模式（--mode plan）',
      safetySandbox: '终端沙箱（--sandbox）',
      safetyTurbo: 'Turbo（--dangerously-skip-permissions）',
      safetyPermissionDeny: '权限 deny 规则（--settings）',
      safetySharedServer: '显式附着共享本地 server（--server）',
      safetyCustomAgent: '自定义只读 Agent（--agent）',
      safetyOn: '已启用',
      safetyOff: '未启用',
      doctorServer: '共享本地 server',
      serverStatusActive: '运行中',
      serverStatusInactive: '未运行',
      serverStatusUnsupported: '当前 CLI 不支持',
      serverStatusUnknown: '状态未知',
      doctorNotObserved: '尚未观测（跑一次 agy 调用后记录）',
      strategyTitle: '评审与成本策略',
      policyTrustTitle: '仓库信任与命令',
      policyCliTitle: 'CLI 沙箱与工作区',
      policyAdaptiveTitle: '自适应快审',
      policyCostTitle: '成本护栏',
      policyRepoPreflightBadge: '需谨慎',
      policyRepoPreflightWarn: '安全提示：开启后，未被本次改动修改的仓库 .dsh-agy.json 可以指定在评审前自动执行的终端命令。只对可信仓库开启。',
      policyUnlimited: '不限制',
      policyLinkedHint: '需先开启「{label}」',
      repoConfigAllow: '读取仓库 .dsh-agy.json',
      repoConfigDisabled: '已停用',
      doctorRepoStatus: '生效状态',
      repoPreflightAllow: '允许仓库配置的预检命令（仅在该文件未被本次改动修改时）',
      redactSecrets: '送审前自动检测并脱敏密钥',
      cliSandbox: '开启官方 --sandbox 终端沙箱',
      cliPermissionDeny: '注入会话级 permissions.deny 只读规则',
      cliTurbo: '启用 Turbo（--dangerously-skip-permissions）',
      cliTurboOffHint: '受管 Workspace / Gemini Enterprise 锁定权限时请关闭',
      serverMode: '共享本地 server 附着方式',
      serverModeStandalone: '独立运行（默认）',
      serverModeAttach: '附着已有 server（--server）',
      serverModeNoServer: '禁用共享 server（--no-server）',
      serverModeHint: 'attach 在未启动或崩溃时自动回落独立运行；共享服务仅限本机单用户。',
      project: 'agy 项目名（--project）',
      projectPlaceholder: '留空 = 不传 --project',
      projectHint: '可选团队项目上下文；仅允许字母、数字、点、下划线和连字符（以字母或数字开头，最长 64 字符），旧版 CLI 不支持时一次性安全回退。',
      remoteAgent: '启用 Hosted Remote Agents（--remote-agent）',
      remoteAgentHint: '默认关闭。Google Workspace 账号的 Hosted Remote Agents 默认未开启，需管理员在 gemini.admin.google.com 启用；未授权或旧版 CLI 不支持时不会无限重试。',
      policyAgentsTitle: '只读 Custom Agent',
      planAgent: '规划档 Agent（--agent）',
      planAgentHint: '可选：规划/咨询时指定只读自定义 Agent，留空不传。',
      reviewAgent: '审核档 Agent（--agent）',
      reviewAgentHint: '可选：评审时指定只读自定义 Agent，留空不传。',
      policyAgentsHint: 'Agent 不可用或旧版 CLI 不支持时会一次性安全回退，不静默写入用户目录。',
      agentsProbeTitle: '只读 Agent 模板',
      agentsProbeHint: '手动探测本机已安装 Agent，或显式导出标准只读模板到当前仓库 .agents/agents/。',
      agentsProbe: '探测已安装 Agent',
      agentsProbing: '探测中…',
      agentsExport: '导出模板到仓库',
      agentsExporting: '导出中…',
      agentsInstalled: '已安装 Agent',
      agentsNone: '未发现已安装 Agent',
      agentsExportedTo: '已导出到',
      agentsFailed: 'Agent 操作失败',
      agentsTemplatesHint: '模板：dsh-readonly-planner（规划）与 dsh-diff-reviewer（审校）；不会写入用户 home。',
      largeDiffMode: '大改动评审方式',
      largeDiffRepo: '自动转仓库评审（默认）',
      largeDiffStrict: '严格裁剪（PARTIAL REVIEW）',
      cliDisableSlash: '透传 --disable-slash-commands',
      cliPassRoots: '把额外目录以 --add-dir 透传',
      cliAllowedRoots: '额外可读目录（每行一个）',
      cliAllowedRootsHint: '每行一个额外可读目录，评审时以 --add-dir 透传。',
      adaptiveReview: '仅文档改动自动降级快问档评审',
      adaptiveTinyCode: '同时放行极小源码改动（几行≠低风险，默认关闭）',
      adaptiveMaxLines: '极小源码改动行数上限',
      adaptiveDocsMaxLines: '文档分支行数上限',
      softCallLimit: '单任务调用软上限（0=不提醒）',
      softTokenLimit: '单任务 token 软上限（0=不提醒）',
      reviewAdaptive: '降级快审',
      costGuardWarn: '已超过软预算',
      quickSave: '保存',
      cmdLabel: '反重力配置',
      cmdDesc: '开关本会话反重力协同，切换三档模型、思考强度与子代理预算',
      cmdToggleActiveOn: '关闭本会话反重力协同',
      cmdToggleActiveOff: '开启本会话反重力协同',
      cmdToggleActiveDetailOn: '停止注入提示词、隐藏 agy_* 工具并放行收尾',
      cmdToggleActiveDetailOff: '叠加在当前宿主模式之上，启用规划、评审与质量闸门',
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
      toolAbort: '中止',
      toolAborting: '中止中…',
      toolOpenPanel: '看编排',
      toolCopyOutput: '复制输出',
      toolExportMarkdown: '复制为 Markdown',
      toolExportJson: '导出 JSON',
      toolPass: '通过',
      toolPassNotes: '通过 · 有备注',
      toolFail: '未通过',
      toolStale: '已过期',
      toolError: '失败',
      toolFixLabel: '修复建议：',
      toolFindings: '项问题',
      toolBlocking: '项阻塞',
      toolPromptLabel: '请求内容',
      toolOutputLabel: 'agy 回复',
      mdPreview: '预览',
      mdSource: 'Markdown',
      mdViewLabel: 'Markdown 显示方式',
      mdPreviewTitle: '渲染为排版预览',
      mdSourceTitle: '查看 Markdown 源码',
      toolFindingsLabel: '评审问题',
      toolNoConsole: '正在等待 agy 输出…',
      tierQuickBadge: '快问',
      tierPlanBadge: '规划',
      tierReviewBadge: '审核',
      orchTab: '编排',
      orchEyebrow: '任务编排 · ORCHESTRATION',
      orchOpen: '编排',
      orchOpenTitle: '打开编排面板：agy 席位、质量闸门、调用轨迹与步骤流',
      orchLoading: '正在读取编排状态…',
      orchEmpty: '本次任务还没有 agy 编排记录。',
      orchEmptyHint: '发起一次 agy_consult 或 agy_review 后，这里会显示席位、闸门与调用轨迹。',
      orchEmptyAction: '打开快捷配置',
      orchNoProcess: '还没有调用或步骤记录。',
      orchTabConclusion: '结论',
      orchTabProcess: '过程',
      orchTabConfig: '配置',
      orchPlanProgress: '计划与进度',
      orchTodoProgress: '待办进度',
      orchGateViewReview: '查看评审中的问题',
      orchUnavailable: '读不到编排状态：这台 Host 没有提供编排路由。通常是插件已更新但 DSH 还跑着旧的 Host —— 重启 DSH 再试。',
      orchRetry: '重试',
      orchInactiveMode: '本会话尚未开启反重力协同；用标题栏胶囊或 /agy 开启后即可使用编排面板。',
      orchInactiveHistory: '反重力协同已在本会话关闭；以下仅展示历史编排记录。',
      orchNoSession: '没有会话：请先打开一个任务。',
      orchSeats: '席位',
      orchSeatsHint: '点击席位定位并编辑对应档位',
      orchGate: '质量闸门',
      orchPlan: 'agy 计划',
      orchNoPlan: 'agy 还没给出计划。',
      orchReview: '评审',
      orchNoReview: '还没有评审。',
      orchCalls: 'agy 调用',
      orchNoCalls: '还没有 agy 调用。',
      orchBudget: '子代理预算',
      orchSteps: '步骤',
      orchNoSteps: '本回合还没有步骤。',
      orchDerived: '来自会话日志',
      orchLive: '运行中',
      orchSourceSession: '本任务',
      orchSourceDefault: '默认',
      orchSourceCli: 'CLI 默认',
      orchLastUsed: '上次',
      orchGateClean: '已通过',
      orchGateDirty: '待审核',
      orchGateFail: '未通过',
      orchGateStale: '已过期',
      orchGateReviewing: '审核中',
      orchGateStalled: '已停下',
      orchGateRounds: '轮',
      orchGateDirtyDirs: '个目录有未审改动',
      orchGateRequire: '收尾拦截开',
      orchGateNoRequire: '收尾拦截关',
      orchGateUnresolved: '未解决的阻塞项',
      orchGateSettled: '没有未解决项',
      orchGateAccepted: '已人工放行',
      orchRepoPolicy: '仓库策略',
      orchRepoPolicyTrusted: '已生效',
      orchRepoPolicyDegraded: '已降级',
      orchRepoPolicyInvalid: '配置无效（已忽略）',
      orchRepoPolicyDisabled: '已停用',
      orchRepoPolicyIgnored: '已忽略 {count} 项',
      orchRepoPolicyPreflight: '含预检',
      orchActivity: '当前活动',
      orchActivityStep: '步骤',
      orchConversation: '续接轮数',
      orchInterrupt: '中止运行中的 agy',
      orchResetConversation: '重置 agy 会话',
      orchAcceptStalled: '接受现状放行',
      orchResetRounds: '重置轮次继续修复',
      orchResetConversationConfirm: '确认重置本会话的 agy 续接会话？下一轮将冷启动。',
      orchResetRoundsConfirm: '确认重置轮次并继续修复？闸门将重新计轮。',
      orchConfirmReset: '确认重置',
      orchAcceptReason: '放行原因（可选）',
      orchControlFailed: '操作失败',
      orchBusy: '处理中…',
      orchCopy: '复制',
      orchCopyFinding: '复制问题与修复建议',
      orchCopied: '已复制',
      orchCopyFixPrompt: '复制为修复指令',
      orchFixPromptCopied: '修复指令已复制',
      orchFixPromptTitle: '请修复以下评审问题',
      orchFixPromptProblem: '问题',
      orchFixPromptFix: '修复建议',
      orchFixPromptOutro: '修复后请说明改动并重新运行评审。',
      orchReviewPass: '通过',
      orchReviewNotes: '通过 · 有备注',
      orchReviewFail: '未通过',
      orchReviewStale: '已过期',
      orchReviewPartial: '部分评审',
      orchExportMarkdown: '复制为 Markdown',
      orchExportJson: '导出 JSON',
      orchPreflightPending: '仓库预检待确认',
      orchPreflightPendingHint: '来自 .dsh-agy.json；确认一次后按命令哈希记住，命令变化时需重新确认。',
      orchPreflightConfirm: '确认并允许执行',
      orchRedactedNotice: '已脱敏 {count} 处密钥',
      orchFindingNew: '新增',
      orchFindingPersisted: '仍存在',
      orchResolved: '已解决',
      orchPlanVersion: 'v{version}',
      orchReviewCycle: '第 {cycle} 轮 · 第 {round} 次评审',
      orchReviewCycleShort: '第{cycle}轮·第{round}次',
      sevBlocker: '阻塞',
      sevMajor: '严重',
      sevMinor: '次要',
      sevNit: '细微',
      orchScopeDiff: '变更 diff',
      orchScopeRepo: '全仓',
      orchTokIn: '输入',
      orchTokOut: '输出',
      orchTokCached: '命中缓存',
      orchTokThinking: '思考',
      orchSeatDisabled: '已关闭',
      tierEnabledLabel: '启用',
      orchPlanExpand: '展开计划',
      orchPlanCollapse: '收起计划',
      orchBudgetAllow: '允许子代理',
      orchBudgetDeny: '禁止子代理',
      orchBudgetChildren: '并发',
      orchBudgetDepth: '深度',
      orchBudgetLive: '在跑',
      orchUsage: '本次任务',
      orchCallsUnit: '次调用',
      orchCallsNote: '只统计成功完成的 agy 调用，不含失败或中止的调用',
      orchTokens: 'tokens',
      orchSession: '任务',
      orchStepActive: '进行中',
      orchStepError: '失败',
      orchStepCanceled: '已取消',
      orchStepDone: '完成',
      orchStepViewDetail: '点击查看详细',
      orchNoModel: 'CLI 默认',
      orchCallError: '错误',
      orchCallViewDetail: '点击查看详细',
      orchTodos: '清单',
      orchTodoPending: '待办',
      orchTodoActive: '进行中',
      orchTodoDone: '完成',
      orchSettingsTitle: '编排面板',
      orchSettingsHint: '在任意已开启反重力协同的任务里（Standard / PTC / Creator / Minimal 均可），从会话标题栏的「编排」入口打开：席位、质量闸门、agy 计划、评审、调用轨迹与步骤流都在那一页。',
      orchOpenFailedHint: '打不开编排面板：当前没有可用的侧边栏，或本会话尚未开启反重力协同。',
      cmdOpenPanel: '打开编排面板',
      cmdOpenPanelDetail: '查看 agy 席位、质量闸门、调用轨迹与步骤流',
      // v1.2.1 panel keys (UI-05..UI-07)
      orchIdle: '空闲',
      orchShowAll: '展开全部',
      orchShowLess: '收起',
      orchGateDirs: '按目录查看',
      orchGateFiles: '按文件查看',
      orchGateByDir: '按目录',
      orchGateByFile: '按文件',
      orchGateViewLabel: '质量闸门分组方式',
      orchGateNoFile: '未指定文件',
      orchGateFileIssues: '项问题',
      orchGateFilesEmpty: '没有可按文件归类的阻塞项',
      orchGateNextTitle: '下一步',
      orchGateNextDirtyTitle: '等待送审',
      orchGateNextDirtyAdvice: '改动尚未评审；运行 agy_review 送审当前工作区。',
      orchGateNextFailTitle: '需修复 {count} 项未解决项',
      orchGateNextFailAdvice: '修复 blocker / major 后重新送审，闸门保持关闭。',
      orchGateNextStalledTitle: '需要你决定（放行 / 重置轮次）',
      orchGateNextStalledAdvice: '在下方填写原因后确认放行，或重置轮次继续修复。',
      orchGateNextStaleTitle: '改动晚于评审，需要重审',
      orchGateNextStaleAdvice: '工作区在评审期间或之后发生变化，请重新运行 agy_review。',
      orchGateNextPartialTitle: '评审不完整',
      orchGateNextPartialAdvice: '本次评审只覆盖了部分改动；请用 scope: repo 重审，或排除无关文件。',
      orchGateNextPartialAdviceFiles: '评审不完整，省略了 {count} 个文件：{files}。请用 scope: repo 重审，或排除无关文件。',
      orchGateNextReviewingTitle: '审核进行中',
      orchGateNextReviewingAdvice: '等待当前评审结束；期间的新改动不会计入这次通过。',
      orchGateNextAcceptedTitle: '已人工放行',
      orchGateNextAcceptedAdvice: '继续工作即可；任何新改动都会重新打开闸门。',
      orchGateNextCleanTitle: '已通过，无需操作',
      orchGateNextCleanAdvice: '评审覆盖了当前改动，继续工作即可。',
      orchAcceptReasonRequired: '放行需要填写原因',
      orchAcceptConfirm: '再次点击确认放行',
      orchAcceptConfirmHint: '确认后闸门按「已人工放行」处理；任何新改动都会重新打开闸门。',
      orchCancel: '取消',
      orchFilterAll: '全部',
      orchNoMatchingFindings: '没有符合筛选的问题',
      orchSearchFindings: '搜索文件、问题或修复建议',
      orchAllSeverities: '全部级别',
      orchSearchClear: '清除筛选',
      orchCopyAllFindings: '复制当前结果',
      orchAllCopied: '已复制当前结果',
      orchReviewShowing: '显示 {visible} / {total} 项',
      orchProcessFilter: '过程筛选',
      orchProcessAll: '全部',
      orchProcessIssues: '仅看异常',
      orchNoIssues: '没有失败或运行中的记录',
      orchConfigHeroTitle: '本任务生效配置',
      orchConfigHeroHint: '席位与预算来自本会话覆盖和全局默认；修改后下一次调用生效。',
      orchConfigEdit: '打开快捷配置',
      orchCopySummary: '复制任务摘要',
      orchSummaryCopied: '摘要已复制',
      orchInactiveEnable: '打开快捷配置',
      orchExpand: '展开',
      orchCollapse: '收起',
      orchOpenFile: '在编辑器中打开',
      orchTimelineLabel: '评审轮次',
      // v1.2.1 toolcard/status keys (UI-08..UI-09)
      stateLoading: '正在加载编排状态…',
      stateRetryingIn: '{seconds} 秒后重试',
      stateRetryNow: '立即重试',
      stateSessionMissing: '尚未选择任务',
      stateUnavailable: '编排服务暂不可用',
      stateEmpty: '暂无编排记录',
      stateInactive: '反重力协同未开启',
      stateError: '读取编排状态失败',
      stateErrorHint: '轮询没有成功：稍后会自动重试，也可以立即重试。',
      toolTokensShort: '{tokens} tok',
      toolRawOutput: '原始输出（点击展开）',
      toolErrorWorkspaceLabel: 'Workspace 策略',
      toolErrorRemoteAgentsLabel: 'Hosted Remote Agents',
      toolErrorRemoteAgentsHint: 'Google Workspace 账号的 Hosted Remote Agents 默认关闭，或当前账号尚未获授权。',
      toolErrorRemoteAgentsAdvice: '重试不会解决：请管理员在 gemini.admin.google.com 开启 Hosted Remote Agents，或在插件设置中关闭 remoteAgent 后本地运行。',
      toolErrorWorkspaceHint: '反重力按 Google Workspace / Gemini Enterprise 的策略或额度拒绝了这次调用（AI Credits、支出上限，或管理员禁用了该模型）。',
      toolErrorWorkspaceAdvice: '重试不会解决：请管理员在 gemini.admin.google.com 调整额度或启用该模型。',
      toolErrorAccountLabel: '账号受限',
      toolErrorAccountHint: '反重力报告该账号因服务条款问题被限制或标记。',
      toolErrorAccountAdvice: '重试不会解决：请先查看官方 Antigravity 服务条款与账号申诉指引，再决定是否再次调用。',
      toolErrorAuthLabel: '未登录',
      toolErrorAuthHint: 'Antigravity CLI 未登录，或登录状态已失效。',
      toolErrorAuthAdvice: '请先在终端运行 agy 并完成 Google 登录，然后重试。',
      toolErrorEntitlementLabel: '权限 / 套餐',
      toolErrorEntitlementHint: '当前账号或所选模型没有这次调用的权限（entitlement）。',
      toolErrorEntitlementAdvice: '重试同样的调用不会有用：请在 Antigravity 中检查套餐，或换一个模型再试。',
      toolErrorRateLimitLabel: '限流 / 配额',
      toolErrorRateLimitHint: '反重力对这次调用限流，或配额 / 额度已用尽。',
      toolErrorRateLimitAdvice: '请等额度重置后再重试；插件不会自动重试被限流的调用。',
      toolErrorGenericLabel: '调用失败',
      toolErrorGenericHint: '这次 agy 调用失败了。',
      toolErrorGenericAdvice: '展开下方原始输出查看详情；确认 CLI 可用且已登录后再重试。',
      // v1.2.2 capsule/entry keys (UI-10)
      pillGateNone: '暂无闸门记录',
      pillGatePending: '闸门待处理',
      pillStateOverride: '会话覆盖',
      pillStatus: '状态',
      orchEntryUnresolved: '{count} 项未解决',
      // v1.2.2 quick dialog keys (UI-11)
      quickScopeTitle: '保存作用域',
      quickScopeHint: '「本会话」只写当前会话的覆盖；「全局默认」影响所有跟随默认的会话。',
      quickScopeBlankHint: '空白会话还没有会话级配置，只能保存为全局默认。',
      quickSaveChanges: '保存将改动以下设置',
      quickNoChanges: '无改动',
      quickDirty: '未保存的修改',
      quickDiscardConfirm: '有未保存的修改，确定关闭？',
      quickDiscard: '放弃修改',
      quickKeepEditing: '继续编辑',
      quickGlobalOn: '新会话默认开启',
      quickGlobalOff: '新会话默认关闭',
      quickAdvancedTitle: '子代理与行为',
      quickAdvancedHint: '默认预算、开场与打断',
      quickRoutesTitle: '三档路线',
      quickDirtyCount: '{count} 项改动',
      quickRevertAll: '还原更改',
      quickShortcutSave: 'Ctrl/⌘ + Enter 保存',
      quickChangeLine: '{label}：{from} → {to}',
      quickValueOn: '开启',
      quickValueOff: '关闭',
      quickValueEmpty: '（空）',
      quickGlobalBadge: '全局生效',
      quickSwitchGlobal: '切到全局作用域编辑',
      quickResetConfirm: '将清除本会话的全部模型与预算覆盖，确定重置？',
      quickResetConfirmAction: '确认重置',
      effortFromModel: '由模型名决定',
      modelClear: '清空模型输入',
      // v1.2.2 command/narrow keys (UI-12/13)
      cmdGroupSwitch: '开关',
      cmdGroupScenes: '场景',
      cmdGroupSubagents: '子代理',
      cmdGroupDiagnostics: '诊断与配置',
      cmdSceneDetail: '只改三档模型与强度，不动开关',
      cmdResetSessionDetail: '清除本会话的模型与预算覆盖',
      cmdGroupTier: '{tier}：{model} · {effort} · {source}',
      cmdCurrent: '当前：{model} · {effort} · {source}',
      cmdCurrentActive: '当前使用',
      cmdPickTier: '切换到此模型',
      cmdSourceSession: '会话覆盖',
      cmdInactiveReason: '需先开启本会话反重力协同',
      cmdSubagentsAllow: '允许',
      cmdSubagentsDeny: '禁止',
      cmdSubagentsDetail: '{state} · 并发 {children} · 深度 {depth} · {source}',
      groupOverview: '状态概览',
      groupOverviewHint: '激活来源、自检摘要与今日用量',
      groupModels: '模型与场景',
      groupModelsHint: '三档模型、思考强度与一键场景',
      groupBehavior: '协同行为',
      groupBehaviorHint: '默认启用、子代理预算、开场与打断',
      groupReview: '评审与安全',
      groupReviewHint: '预检命令、仓库策略与评审策略',
      groupDiagnostics: '诊断',
      groupDiagnosticsHint: '完整自检与用量明细（仅手动触发）',
      overviewActivation: '激活来源',
      overviewDoctor: '自检摘要',
      overviewUsage: '今日用量',
      overviewActiveOn: '已启用',
      overviewActiveOff: '未启用',
      overviewUnknown: '尚未读取',
      overviewDoctorNone: '尚未运行自检',
      overviewDoctorSummary: '{ok} 项正常 · {warn} 项提醒 · {fail} 项异常',
      overviewUsageSummary: '{calls} 次调用 · {tokens} tokens · 缓存命中 {hit}%',
      statsCallsLabel: '调用',
      statsInput: '输入',
      statsOutput: '输出',
      statsHint: '按今日 / 近 7 天汇总；超过软上限的指标标黄',
      modelPickerHint: '输入可筛选；按 ↓ 选择后回车，或直接键入模型 id。',
      modelPickerListLabel: '本机可用模型',
      modelsNoMatch: '没有匹配的模型',
      numberRangeHint: '请输入 {min}–{max} 之间的整数',
      doctorExecutable: '可执行文件',
      doctorVersion: '版本',
      doctorNotDetected: '未检测到',
      doctorAuth: '登录状态',
      doctorAuthOk: '已登录',
      doctorAuthSignedOut: '未登录 Antigravity',
      doctorModels: '可用模型数',
      doctorGroupVersion: '版本',
      doctorGroupAuth: '登录',
      doctorGroupModels: '模型目录',
      doctorGroupCapabilities: '能力矩阵',
      doctorGroupSafety: '安全与合规水位',
      doctorGroupRuntime: '运行环境',
      doctorAvailable: '可用',
      doctorUnavailable: '当前 CLI 不支持',
      doctorAdviceCapability: '插件会跳过相关参数，基本调用不受影响。',
      doctorAdviceLogin: '在终端运行一次 agy 并完成 Google 登录。',
      doctorAdviceInstall: '确认 agy 已安装并在 PATH 中，或在配置里指定 CLI 路径。',
      doctorAdviceModels: '运行 agy models 检查登录与账户可用模型。',
      doctorAdviceSafety: '这是插件当前的调用方式；需要更强隔离时请升级 CLI 或插件。',
      doctorAdviceTurbo: 'Turbo 会放宽权限确认，请只在可信工作区使用。',
      doctorAdviceServer: 'CLI 不支持或未检测到共享 server，插件会跳过相关参数。',
      doctorAdviceStateFile: '持久化未启用；状态只保留在本次进程内。',
      doctorAdviceRepoConfig: '仓库里没有可用的 .dsh-agy.json；需要时在仓库根目录创建。',
      doctorCopyRaw: '复制原始报告',
      doctorCopied: '已复制',
      doctorIssuesOnly: '仅看提醒与异常',
      doctorNoIssues: '没有提醒或异常',
      doctorCopyCommand: '复制命令',
      doctorDone: '已完成',
      statsRefreshing: '刷新中…',
      statsRefreshed: '已刷新',
      statsFailed: '刷新失败',
      modelsRefreshing: '读取中…',
      modelsRefreshed: '已读取',
      modelsFailed: '读取失败',
      doctorAdviceSharedServerOn: '已显式附着共享本地 server；请确认它是可信的本地进程。',
      // v1.2.6 capsule popover, metadata stacks and role badges (UI-28 / UI-29)
      pillPopoverLabel: '反重力协同状态与快捷操作',
      pillLegendTitle: '状态图例',
      pillSessionSwitch: '本会话协同',
      pillOpenQuick: '完整快捷配置…',
      pillOpenPanel: '打开编排面板',
      pillOpenPanelUnavailable: '当前宿主没有可用的右侧编排面板',
      pillEnabling: '开启中…',
      pillEnabledFeedback: '已开启',
      pillPopoverHint: '↑↓ 切换 · Esc 关闭',
      effortSegmentDefault: '默认',
      metaStackLabel: '状态标签（聚焦或点击展开，Esc 收起）',
      orchRolePlanner: 'agy',
      orchRoleExecutor: 'DSH',
      // v1.5.0 review loop, structured plan and interaction keys
      modelsRefreshFailed: '刷新模型失败',
      orchInsertDraft: '插入草稿',
      orchInserted: '已插入草稿',
      profileSecurity: '安全',
      profilePerformance: '性能',
      profileAccessibility: '可访问性',
      profileApiCompatibility: 'API 兼容性',
      orchDisputeUpheld: '维持',
      orchDisputeWithdrawn: '已撤回',
      orchOriginally: '原为',
      orchWithdrawn: '已撤回',
      orchWithdrawnReason: '原因：{reason}',
      orchAcceptanceSummary: '{met}/{total} 已满足',
      orchAcceptanceMet: '已满足',
      orchAcceptanceUnmet: '未满足',
      orchAcceptanceUncovered: '未覆盖',
      orchFalsePositive: '误报',
      orchFalsePositiveTotal: '累计 {count} 次误报',
      orchFpAdopt: '沉淀为规则',
      orchFpConfirm: '确认将这条规则写入 .dsh-agy.json',
      orchFpConfirmAction: '确认写入',
      orchFpWritten: '已写入 .dsh-agy.json',
      orchFpWriteFailed: '写入失败',
      orchSyncTodos: '同步到待办',
      orchSyncedTodos: '已同步到待办',
      orchPlanSteps: '计划步骤',
      orchPlanAcceptance: '验收标准',
      orchPlanRisks: '风险',
      orchDagTitle: '计划 DAG 编排',
      orchDagHint: '按结构化计划的依赖并行派发子代理；每步完成后做范围分段评审，全部通过后再做一次集成评审。',
      orchDagStart: '启动 DAG 编排',
      orchDagStarting: '启动中…',
      orchDagRerun: '重新运行 DAG',
      orchDagReady: '就绪',
      orchDagRunning: '运行中',
      orchDagReviewing: '集成评审中',
      orchDagCompleted: '已完成',
      orchDagFailed: '未通过',
      orchDagCancelled: '已取消',
      orchDagParallel: '并行',
      orchDagLayer: '层级',
      orchDagNodePending: '待运行',
      orchDagNodeRunning: '子代理运行中',
      orchDagNodeReviewing: '分段评审中',
      orchDagNodeCompleted: '已完成',
      orchDagNodeReviewFailed: '分段评审未通过',
      orchDagNodeFailed: '子代理失败',
      orchDagNodeBlocked: '被阻塞',
      orchDagNodeCancelled: '已取消',
      orchDagDepends: '依赖',
      orchDagFiles: '范围',
      orchDagAgent: '子代理',
      orchDagNoAgent: '尚未派发',
      orchDagSegmentReview: '分段评审',
      orchDagIntegrationReview: '集成评审',
      orchDagPass: 'PASS',
      orchDagFail: 'FAIL',
      orchDagCost: '成本比',
      orchDagCostOk: '≤ 1.2x 目标',
      orchDagCostWarn: '超过 1.2x 目标',
    }

    const en = {
      title: 'Antigravity collaboration (cross-mode)',
      description: 'An external planning, review and quality-gate layer on top of any host preset: configure the three tier models and reasoning effort, default activation policy (global or per preset), repo policy and cost guardrails. A save applies to the next agy call; no new task needed.',
      heroEyebrow: 'ANTIGRAVITY · PLUGIN',
      tierPlan: 'Planning',
      tierPlanHint: 'The tier agy_consult uses by default, to produce an implementation plan.',
      tierConsult: 'Quick consult',
      tierConsultHint: 'The tier agy_consult uses with mode: "quick", for a question with a short answer.',
      tierReview: 'Review',
      tierReviewHint: 'The tier the agy_review quality gate uses.',
      matrixTier: 'Tier',
      model: 'Model',
      effort: 'Reasoning effort',
      modelPlaceholder: 'Blank uses the CLI default model',
      effortDefault: 'CLI default',
      modelHint: 'A model id ending in an effort (such as -high) carries its own, and the effort choice stops applying. Leaving both blank lets the CLI decide.',
      listModels: 'Read the model list again',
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
      notificationsTitle: 'Desktop notifications',
      notificationsHint: 'Only while the window is hidden: notify when a long agy call finishes or the quality gate enters stopped state. Notifications carry generic text only, never prompts, models or file paths.',
      desktopNotifications: 'Enable desktop notifications',
      desktopNotificationsHint: 'On by default. Sent only when notification permission is already granted; turning this switch on for the first time asks for permission, and a refusal is skipped silently.',
      requestNotificationPermission: 'Allow desktop notifications',
      requestNotificationPermissionHint: 'The browser has not granted desktop notification permission yet. Click to let it ask; a refusal is skipped silently and will not prompt automatically again.',
      notificationThreshold: 'Long-call threshold (seconds)',
      notificationThresholdHint: 'Notify about a completed agy call only when it ran longer than this (1–3600 seconds, default 30).',
      notifyCallTitle: 'Antigravity call finished',
      notifyCallBody: 'A long-running agy call finished while the window was hidden.',
      notifyGateTitle: 'Antigravity gate stopped',
      notifyGateBody: 'The review gate entered stopped state and needs your attention.',
      preflightTitle: 'Local preflight before review',
      preflightHint: 'Do not spend an agy review on a tree whose local checks have not passed yet.',
      preflightCommand: 'Preflight command',
      preflightPlaceholder: 'Empty = no preflight; e.g. pnpm test or npm run check',
      preflightTimeout: 'Timeout (seconds)',
      preflightNote: 'The plugin runs the command itself in the review directory: a failure or timeout returns the log tail without calling agy, and a pass folds the real verification summary into the review prompt.',
      quickTitle: 'Antigravity quick config',
      quickEyebrow: 'QUICK CONFIG · ANTIGRAVITY',
      pillOff: 'Off',
      pillEnableTitle: 'Enable Antigravity collaboration for this session (or toggle it in /agy or quick config)',
      activeTitle: 'Antigravity collaboration (cross-mode)',
      activeSessionOn: 'Enable Antigravity collaboration in this session',
      activeSessionHint: 'When off, this session receives no collaboration prompt, no closing-gate or delegation hooks, and the agy_* tools are hidden from it. The host mode itself is unchanged.',
      activeClearOverride: 'Follow preset/global defaults again',
      activationTitle: 'Default activation policy',
      activationHint: 'Only decides whether sessions without an explicit switch start enabled; any mode can still toggle it per session from the capsule or /agy.',
      activationGlobal: 'Global default: new sessions start enabled',
      activationPresets: 'Default on for host presets (one per line, e.g. standard, ptc)',
      activationScopeHint: 'Global defaults are read-only right now; switch the save scope to “Global defaults” to edit them.',
      activeSourceSession: 'Session switch',
      activeSourcePreset: 'Preset default',
      activeSourceGlobal: 'Global default',
      quickSubagentsOn: 'subagents',
      quickSubagentsOff: 'no subagents',
      quickDefaultBadge: 'default',
      quickSessionBadge: 'session',
      quickScopeSession: 'This session',
      quickScopeGlobal: 'Global defaults',
      quickAlsoDefault: 'Also save as global default',
      quickResetSession: 'Reset session overrides',
      presetFrugal: 'Fast & frugal',
      presetBalanced: 'Balanced',
      presetStrict: 'Strict',
      presetTaglineFrugal: 'Lower-cost routes',
      presetTaglineBalanced: 'Everyday balance',
      presetTaglineStrict: 'Stronger review checks',
      presetTitle: 'Scenes',
      presetHint: 'Changes the three tier routes only, in the scope you save.',
      settingsNavLabel: 'Settings sections',
      settingsFilterPlaceholder: 'Filter settings… (/ to focus)',
      settingsFilterLabel: 'Filter settings',
      settingsFilterClear: 'Clear filter',
      settingsFilterCount: '{count} matches',
      settingsFilterEmpty: 'No matching settings',
      settingsAutosave: 'Changes save automatically for the next agy call',
      settingsSavingCount: 'Saving…',
      settingsSaved: 'All changes saved',
      settingsErrorCount: '{count} failed to save',
      settingsExpandAll: 'Expand all',
      settingsCollapseAll: 'Collapse all',
      settingsSceneApply: 'Apply this scene',
      settingsSceneActive: 'Active scene',
      cmdGroupPresets: 'Scenes',
      statsTitle: 'Cumulative usage',
      statsToday: 'Today',
      statsWeek: 'Last 7 days',
      statsCached: 'cache hit',
      statsThinking: 'thinking',
      quotaTitle: 'Account quota',
      quotaHint: 'Runs the official agy usage --json only when clicked (never polled), with personal and Workspace semantics.',
      quotaRefresh: 'View account quota',
      quotaLoading: 'Loading quota…',
      quotaLoaded: 'Quota updated',
      quotaFailed: 'Quota check failed',
      quotaUnsupported: 'This agy CLI does not support account usage (shown in the doctor capability matrix).',
      quotaDisabled: 'disabled',
      quotaRemaining: 'remaining',
      quotaResetAt: 'Resets at',
      quotaLowHint: 'Quota is low: switch to the Frugal scene manually; nothing is changed automatically.',
      quotaWorkspaceAdminHint: 'Workspace / Team quota is managed by your administrator at gemini.admin.google.com; contact them for more quota.',
      quotaAccountPersonal: 'Personal account quota',
      quotaAccountWorkspace: 'Workspace / Team account',
      quotaEmpty: 'No quota windows to display.',
      conversationsTitle: 'Conversation hygiene',
      conversationsHint: 'Manually inspect disk usage of plugin-created agy conversations; cleanup and compact only act on conversation IDs recorded by this plugin.',
      conversationsRefresh: 'Refresh conversation usage',
      conversationsLoading: 'Refreshing…',
      conversationsLoaded: 'Refreshed',
      conversationsFailed: 'Conversation action failed',
      conversationsCompact: 'Compact plugin conversations',
      conversationsClean: 'Clean finished-task conversations',
      conversationsConfirmClean: 'Delete the conversations recorded by this plugin? Your other conversations are untouched; later calls will cold-start.',
      conversationsConfirmCompact: 'Compact the conversations recorded by this plugin? Backups are kept and disk is reclaimed.',
      conversationsConfirm: 'Confirm',
      conversationsCancel: 'Cancel',
      conversationsTotal: 'Total conversations',
      conversationsPlugin: 'Plugin-created',
      conversationsUnsupported: 'This agy CLI does not support conversation listing (shown in the doctor capability matrix).',
      conversationsCleaned: 'Conversations processed',
      conversationsEmpty: 'No plugin-created conversations found.',
      qualityTrendTitle: '30-day quality trend',
      qualityTrendHint: 'First-round pass rate, average rounds, stalls/manual accepts, finding mix and average cost (accumulated across restarts).',
      qualityFirstRoundPass: 'First-round pass rate',
      qualityAvgRounds: 'Average review rounds',
      qualityStalled: 'Stalled',
      qualityAccepted: 'Manual accepts',
      qualitySeverity: 'Findings by severity',
      qualityAvgCost: 'Avg cost per task',
      qualityNoData: 'No trend data to display yet.',
      statsRefresh: 'Refresh usage',
      statsEmpty: 'No calls recorded yet; with the durable state enabled this survives restarts.',
      doctorTitle: 'Environment check',
      doctorHint: 'Runs once on demand: executable, version, login, CLI capability matrix, safety posture and exposed tool count. Spends no agy quota.',
      doctorRun: 'Run check',
      doctorRunning: 'Checking…',
      doctorFailed: 'Check failed',
      doctorTools: 'Exposed tools',
      doctorStateFile: 'State file',
      doctorRepoConfig: 'Repo config',
      doctorFlags: 'CLI capabilities',
      doctorCapabilities: 'Capability matrix',
      doctorCapSandbox: 'Terminal sandbox (--sandbox)',
      doctorCapSettings: 'Session settings (--settings)',
      doctorCapServer: 'Shared local server (--server)',
      doctorCapAgent: 'Custom agent (--agent)',
      doctorCapStreamJsonInput: 'Streamed multi-turn input (--input-format stream-json)',
      doctorCapUsage: 'Account usage (agy usage)',
      doctorCapConversations: 'Conversation management (agy conversations)',
      doctorSafety: 'Safety & compliance posture',
      safetyReadOnly: 'Read-only plan mode (--mode plan)',
      safetySandbox: 'Terminal sandbox (--sandbox)',
      safetyTurbo: 'Turbo (--dangerously-skip-permissions)',
      safetyPermissionDeny: 'Permission deny rules (--settings)',
      safetySharedServer: 'Explicit shared local server (--server)',
      safetyCustomAgent: 'Custom read-only agent (--agent)',
      safetyOn: 'on',
      safetyOff: 'off',
      doctorServer: 'Shared local server',
      serverStatusActive: 'running',
      serverStatusInactive: 'not running',
      serverStatusUnsupported: 'not supported by this CLI',
      serverStatusUnknown: 'unknown',
      doctorNotObserved: 'not observed yet (recorded by the next agy call)',
      strategyTitle: 'Review & cost policy',
      policyTrustTitle: 'Repository trust & commands',
      policyCliTitle: 'CLI sandbox & workspace',
      policyAdaptiveTitle: 'Adaptive fast review',
      policyCostTitle: 'Cost guardrails',
      policyRepoPreflightBadge: 'Use with care',
      policyRepoPreflightWarn: 'Security note: when enabled, a repository .dsh-agy.json untouched by the current diff may specify a terminal command that runs automatically before review. Enable only for trusted repositories.',
      policyUnlimited: 'No limit',
      policyLinkedHint: 'Enable “{label}” first',
      repoConfigAllow: 'Read repo .dsh-agy.json',
      repoConfigDisabled: 'disabled',
      doctorRepoStatus: 'status',
      repoPreflightAllow: 'Allow repo preflight command (only while that file is untouched by this change)',
      redactSecrets: 'Redact secrets before sending to review',
      cliSandbox: 'Enable official --sandbox terminal sandbox',
      cliPermissionDeny: 'Inject session-scoped permissions.deny read-only rules',
      cliTurbo: 'Enable Turbo (--dangerously-skip-permissions)',
      cliTurboOffHint: 'Turn off for managed Workspace / Gemini Enterprise permission caps',
      serverMode: 'Shared local server attachment',
      serverModeStandalone: 'Standalone (default)',
      serverModeAttach: 'Attach running server (--server)',
      serverModeNoServer: 'Disable shared server (--no-server)',
      serverModeHint: 'attach falls back safely to standalone when the server is stopped or unavailable; sharing stays single-user and local.',
      project: 'agy project name (--project)',
      projectPlaceholder: 'Empty = no --project flag',
      projectHint: 'Optional team project context. Letters, digits, dots, underscores and hyphens only (start with a letter or digit, at most 64 characters). Older CLIs fall back safely once.',
      remoteAgent: 'Enable Hosted Remote Agents (--remote-agent)',
      remoteAgentHint: 'Off by default. For Google Workspace accounts Hosted Remote Agents is off by default and must be enabled by an administrator at gemini.admin.google.com; unavailable or older CLIs do not retry forever.',
      policyAgentsTitle: 'Read-only Custom Agents',
      planAgent: 'Plan-tier agent (--agent)',
      planAgentHint: 'Optional read-only custom agent for planning/consult; empty means no flag.',
      reviewAgent: 'Review-tier agent (--agent)',
      reviewAgentHint: 'Optional read-only custom agent for review; empty means no flag.',
      policyAgentsHint: 'An unavailable agent or an older CLI falls back safely once; nothing is written to your home directory.',
      agentsProbeTitle: 'Read-only agent templates',
      agentsProbeHint: 'Probe installed agents manually, or explicitly export the standard read-only templates into this repository’s .agents/agents/.',
      agentsProbe: 'Probe installed agents',
      agentsProbing: 'Probing…',
      agentsExport: 'Export templates to repo',
      agentsExporting: 'Exporting…',
      agentsInstalled: 'Installed agents',
      agentsNone: 'No installed agents found',
      agentsExportedTo: 'Exported to',
      agentsFailed: 'Agent action failed',
      agentsTemplatesHint: 'Templates: dsh-readonly-planner (planning) and dsh-diff-reviewer (review); never writes to your home directory.',
      largeDiffMode: 'Large-diff review mode',
      largeDiffRepo: 'Auto repo review (default)',
      largeDiffStrict: 'Strict clipping (PARTIAL REVIEW)',
      cliDisableSlash: 'Pass --disable-slash-commands',
      cliPassRoots: 'Pass extra roots as --add-dir',
      cliAllowedRoots: 'Extra readable roots (one per line)',
      cliAllowedRootsHint: 'One extra readable root per line, passed to review as --add-dir.',
      adaptiveReview: 'Auto-downgrade docs-only changes to the quick tier',
      adaptiveTinyCode: 'Also allow tiny source changes (few lines ≠ low risk; off by default)',
      adaptiveMaxLines: 'Tiny-source line ceiling',
      adaptiveDocsMaxLines: 'Docs-branch line ceiling',
      softCallLimit: 'Soft call limit per task (0 = off)',
      softTokenLimit: 'Soft token limit per task (0 = off)',
      reviewAdaptive: 'adaptive',
      costGuardWarn: 'soft budget exceeded',
      quickSave: 'Save',
      cmdLabel: 'Antigravity config',
      cmdDesc: 'Toggle Antigravity collaboration for this session and switch tier models, reasoning effort and the delegation budget',
      cmdToggleActiveOn: 'Turn off Antigravity collaboration for this session',
      cmdToggleActiveOff: 'Turn on Antigravity collaboration for this session',
      cmdToggleActiveDetailOn: 'Stop injecting the prompt, hide agy_* tools and release the closing gate',
      cmdToggleActiveDetailOff: 'Layer planning, review and the quality gate on top of the current host mode',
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
      toolAbort: 'Stop',
      toolAborting: 'Stopping…',
      toolOpenPanel: 'Open panel',
      toolCopyOutput: 'Copy output',
      toolExportMarkdown: 'Copy as Markdown',
      toolExportJson: 'Export JSON',
      toolPass: 'PASS',
      toolPassNotes: 'PASS · notes',
      toolFail: 'FAIL',
      toolStale: 'STALE',
      toolError: 'failed',
      toolFixLabel: 'fix: ',
      toolFindings: 'finding(s)',
      toolBlocking: 'blocking',
      toolPromptLabel: 'Request',
      toolOutputLabel: 'agy response',
      mdPreview: 'Preview',
      mdSource: 'Markdown',
      mdViewLabel: 'Markdown view mode',
      mdPreviewTitle: 'Render formatted preview',
      mdSourceTitle: 'Show Markdown source',
      toolFindingsLabel: 'Findings',
      toolNoConsole: 'Waiting for agy output…',
      tierQuickBadge: 'quick',
      tierPlanBadge: 'plan',
      tierReviewBadge: 'review',
      orchTab: 'Orchestration',
      orchEyebrow: 'ORCHESTRATION · ANTIGRAVITY',
      orchOpen: 'Orchestrate',
      orchOpenTitle: 'Open the orchestration panel: agy seats, quality gate, call trail and step flow',
      orchLoading: 'Reading orchestration state…',
      orchEmpty: 'No agy orchestration in this task yet.',
      orchEmptyHint: 'Once an agy_consult or agy_review runs, this panel shows the seats, the gate and the call trail.',
      orchEmptyAction: 'Open quick config',
      orchNoProcess: 'No calls or steps recorded yet.',
      orchTabConclusion: 'Summary',
      orchTabProcess: 'Process',
      orchTabConfig: 'Config',
      orchPlanProgress: 'Plan & progress',
      orchTodoProgress: 'Checklist progress',
      orchGateViewReview: 'View findings in review',
      orchUnavailable: 'Could not read orchestration state: this host does not serve the orchestration route. This usually means the plugin was updated while DSH is still running an older host build; restart DSH and retry.',
      orchRetry: 'Retry',
      orchInactiveMode: 'Antigravity collaboration is not enabled for this session yet. Turn it on from the header capsule or /agy to use the orchestration panel.',
      orchInactiveHistory: 'Antigravity collaboration is off for this session; showing its historical orchestration record only.',
      orchNoSession: 'No session yet: open a task first.',
      orchSeats: 'Seats',
      orchSeatsHint: 'Click a seat to edit that tier',
      orchGate: 'Quality gate',
      orchPlan: 'agy plan',
      orchNoPlan: 'agy has not produced a plan yet.',
      orchReview: 'Review',
      orchNoReview: 'No review yet.',
      orchCalls: 'agy calls',
      orchNoCalls: 'No agy call yet.',
      orchBudget: 'Subagent budget',
      orchSteps: 'Steps',
      orchNoSteps: 'No step in this turn yet.',
      orchDerived: 'from the session log',
      orchLive: 'running',
      orchSourceSession: 'session',
      orchSourceDefault: 'default',
      orchSourceCli: 'CLI default',
      orchLastUsed: 'last',
      orchGateClean: 'passed',
      orchGateDirty: 'needs review',
      orchGateFail: 'failing',
      orchGateStale: 'stale',
      orchGateReviewing: 'reviewing',
      orchGateStalled: 'stopped',
      orchGateRounds: 'round(s)',
      orchGateDirtyDirs: 'unreviewed dir(s)',
      orchGateRequire: 'closing gate on',
      orchGateNoRequire: 'closing gate off',
      orchGateUnresolved: 'Unresolved blockers',
      orchGateSettled: 'Nothing unresolved',
      orchGateAccepted: 'accepted',
      orchRepoPolicy: 'Repo policy',
      orchRepoPolicyTrusted: 'active',
      orchRepoPolicyDegraded: 'degraded',
      orchRepoPolicyInvalid: 'invalid (ignored)',
      orchRepoPolicyDisabled: 'disabled',
      orchRepoPolicyIgnored: '{count} ignored',
      orchRepoPolicyPreflight: 'preflight',
      orchActivity: 'activity',
      orchActivityStep: 'step',
      orchConversation: 'turns',
      orchInterrupt: 'Interrupt running agy',
      orchResetConversation: 'Reset agy conversation',
      orchAcceptStalled: 'Accept as-is',
      orchResetRounds: 'Reset rounds and continue',
      orchResetConversationConfirm: 'Reset the agy conversation for this session? The next call starts cold.',
      orchResetRoundsConfirm: 'Reset the review rounds and continue fixing? The gate starts counting again.',
      orchConfirmReset: 'Confirm reset',
      orchAcceptReason: 'Reason (optional)',
      orchControlFailed: 'Action failed',
      orchBusy: 'working…',
      orchCopy: 'Copy',
      orchCopyFinding: 'Copy problem and fix',
      orchCopied: 'Copied',
      orchCopyFixPrompt: 'Copy as fix instructions',
      orchFixPromptCopied: 'Fix instructions copied',
      orchFixPromptTitle: 'Please fix these review findings',
      orchFixPromptProblem: 'Problem',
      orchFixPromptFix: 'Suggested fix',
      orchFixPromptOutro: 'After fixing, describe the changes and rerun the review.',
      orchReviewPass: 'PASS',
      orchReviewNotes: 'PASS · notes',
      orchReviewFail: 'FAIL',
      orchReviewStale: 'STALE',
      orchReviewPartial: 'PARTIAL',
      orchExportMarkdown: 'Copy as Markdown',
      orchExportJson: 'Export JSON',
      orchPreflightPending: 'Repository preflight awaiting confirmation',
      orchPreflightPendingHint: 'Declared by .dsh-agy.json; confirmation is remembered by command hash and required again when the command changes.',
      orchPreflightConfirm: 'Confirm and allow',
      orchRedactedNotice: 'Redacted {count} secret occurrence(s)',
      orchFindingNew: 'new',
      orchFindingPersisted: 'still present',
      orchResolved: 'Resolved',
      orchPlanVersion: 'v{version}',
      orchReviewCycle: 'Round {cycle} · Review #{round}',
      orchReviewCycleShort: 'R{cycle}·#{round}',
      sevBlocker: 'blocker',
      sevMajor: 'major',
      sevMinor: 'minor',
      sevNit: 'nit',
      orchScopeDiff: 'diff',
      orchScopeRepo: 'repo',
      orchTokIn: 'in',
      orchTokOut: 'out',
      orchTokCached: 'cached',
      orchTokThinking: 'thinking',
      orchSeatDisabled: 'off',
      tierEnabledLabel: 'Enabled',
      orchPlanExpand: 'Expand plan',
      orchPlanCollapse: 'Collapse plan',
      orchBudgetAllow: 'subagents allowed',
      orchBudgetDeny: 'subagents off',
      orchBudgetChildren: 'concurrent',
      orchBudgetDepth: 'depth',
      orchBudgetLive: 'live',
      orchUsage: 'This task',
      orchCallsUnit: 'call(s)',
      orchCallsNote: 'counts successful agy calls only; failed or aborted calls are excluded',
      orchTokens: 'tokens',
      orchSession: 'task',
      orchStepActive: 'running',
      orchStepError: 'failed',
      orchStepCanceled: 'canceled',
      orchStepDone: 'done',
      orchStepViewDetail: 'Click to view details',
      orchNoModel: 'CLI default',
      orchCallError: 'error',
      orchCallViewDetail: 'Click to view details',
      orchTodos: 'Checklist',
      orchTodoPending: 'pending',
      orchTodoActive: 'in progress',
      orchTodoDone: 'done',
      orchSettingsTitle: 'Orchestration panel',
      orchSettingsHint: 'In any task with Antigravity collaboration enabled (Standard, PTC, Creator and Minimal alike), open it from the "Orchestrate" entry in the session header: seats, quality gate, agy plan, reviews, call trail and step flow live there.',
      orchOpenFailedHint: 'Could not open the orchestration panel: no sidebar is available, or Antigravity collaboration is not enabled for this session.',
      cmdOpenPanel: 'Open orchestration panel',
      cmdOpenPanelDetail: 'See agy seats, quality gate, call trail and step flow',
      // v1.2.1 panel keys (UI-05..UI-07)
      orchIdle: 'idle',
      orchShowAll: 'Show all',
      orchShowLess: 'Show less',
      orchGateDirs: 'By directory',
      orchGateFiles: 'By file',
      orchGateByDir: 'Directory',
      orchGateByFile: 'File',
      orchGateViewLabel: 'Quality gate grouping',
      orchGateNoFile: 'No file specified',
      orchGateFileIssues: 'issue(s)',
      orchGateFilesEmpty: 'No blockers with file paths',
      orchGateNextTitle: 'Next step',
      orchGateNextDirtyTitle: 'Waiting for review',
      orchGateNextDirtyAdvice: 'The change has not been reviewed yet; run agy_review to submit the current workspace.',
      orchGateNextFailTitle: 'Fix {count} unresolved finding(s)',
      orchGateNextFailAdvice: 'Fix the blocker / major findings and review again; the gate stays closed.',
      orchGateNextStalledTitle: 'Needs your decision (accept / reset rounds)',
      orchGateNextStalledAdvice: 'Enter a reason below and confirm to accept, or reset the rounds to continue fixing.',
      orchGateNextStaleTitle: 'Changed after review; review again',
      orchGateNextStaleAdvice: 'The workspace changed during or after the review; run agy_review again.',
      orchGateNextPartialTitle: 'Incomplete review',
      orchGateNextPartialAdvice: 'This review covered only part of the change; review again with scope: repo or exclude unrelated files.',
      orchGateNextPartialAdviceFiles: 'Incomplete review: {count} file(s) omitted: {files}. Review again with scope: repo or exclude unrelated files.',
      orchGateNextReviewingTitle: 'Review in progress',
      orchGateNextReviewingAdvice: 'Wait for the current review to finish; changes made meanwhile are not covered by a pass.',
      orchGateNextAcceptedTitle: 'Accepted by you',
      orchGateNextAcceptedAdvice: 'Carry on; any new change reopens the gate.',
      orchGateNextCleanTitle: 'Passed; nothing to do',
      orchGateNextCleanAdvice: 'The review covers the current change; carry on.',
      orchAcceptReasonRequired: 'A reason is required to accept',
      orchAcceptConfirm: 'Click again to confirm',
      orchAcceptConfirmHint: 'Confirming accepts the current state; any new change reopens the gate.',
      orchCancel: 'Cancel',
      orchFilterAll: 'All',
      orchNoMatchingFindings: 'No findings match the filter',
      orchSearchFindings: 'Search files, problems or fixes',
      orchAllSeverities: 'All levels',
      orchSearchClear: 'Clear filters',
      orchCopyAllFindings: 'Copy visible findings',
      orchAllCopied: 'Visible findings copied',
      orchReviewShowing: 'Showing {visible} / {total}',
      orchProcessFilter: 'Process filter',
      orchProcessAll: 'All',
      orchProcessIssues: 'Issues only',
      orchNoIssues: 'No running or failed items',
      orchConfigHeroTitle: 'Effective task configuration',
      orchConfigHeroHint: 'Seats and budget come from session overrides and global defaults; changes apply on the next call.',
      orchConfigEdit: 'Open quick config',
      orchCopySummary: 'Copy task summary',
      orchSummaryCopied: 'Summary copied',
      orchInactiveEnable: 'Open quick config',
      orchExpand: 'Expand',
      orchCollapse: 'Collapse',
      orchOpenFile: 'Open in editor',
      orchTimelineLabel: 'Review rounds',
      // v1.2.1 toolcard/status keys (UI-08..UI-09)
      stateLoading: 'Loading orchestration state…',
      stateRetryingIn: 'Retrying in {seconds}s',
      stateRetryNow: 'Retry now',
      stateSessionMissing: 'No task selected',
      stateUnavailable: 'Orchestration is unavailable',
      stateEmpty: 'No orchestration yet',
      stateInactive: 'Antigravity collaboration is off',
      stateError: 'Could not read orchestration state',
      stateErrorHint: 'The poll did not succeed; it retries automatically on the existing backoff, or you can retry now.',
      toolTokensShort: '{tokens} tok',
      toolRawOutput: 'Raw output (click to expand)',
      toolErrorWorkspaceLabel: 'Workspace policy',
      toolErrorRemoteAgentsLabel: 'Hosted Remote Agents',
      toolErrorRemoteAgentsHint: 'Hosted Remote Agents is off by default for Google Workspace accounts, or this account is not yet authorized.',
      toolErrorRemoteAgentsAdvice: 'Retrying will not help: ask your administrator to enable Hosted Remote Agents at gemini.admin.google.com, or turn off remoteAgent in the plugin settings to run locally.',
      toolErrorWorkspaceHint: 'Antigravity refused this call under a Google Workspace / Gemini Enterprise policy or credit limit (AI Credits, spending limit, or a model disabled by your administrator).',
      toolErrorWorkspaceAdvice: 'Retrying will not help: ask your administrator to adjust the limit or enable the model at gemini.admin.google.com.',
      toolErrorAccountLabel: 'Account restricted',
      toolErrorAccountHint: 'Antigravity reports that this account is restricted or flagged for a Terms of Service issue.',
      toolErrorAccountAdvice: 'Retrying will not help: review the official Antigravity Terms of Service and account appeal guidance before calling again.',
      toolErrorAuthLabel: 'Not signed in',
      toolErrorAuthHint: 'The Antigravity CLI is not signed in, or its session has expired.',
      toolErrorAuthAdvice: 'Sign in once in a terminal (run agy, then finish the Google sign-in), then retry.',
      toolErrorEntitlementLabel: 'Permission / plan',
      toolErrorEntitlementHint: 'This account or model does not have an entitlement for the call.',
      toolErrorEntitlementAdvice: 'Retrying the same call will not help: check the plan in Antigravity, or run this call on another model.',
      toolErrorRateLimitLabel: 'Rate limit / quota',
      toolErrorRateLimitHint: 'Antigravity rate-limited this call, or its quota is exhausted.',
      toolErrorRateLimitAdvice: 'Wait for the limit to reset before retrying; the plugin does not retry a throttle immediately.',
      toolErrorGenericLabel: 'Call failed',
      toolErrorGenericHint: 'This agy call failed.',
      toolErrorGenericAdvice: 'Expand the raw output below for details; check that the CLI is available and signed in, then retry.',
      // v1.2.2 capsule/entry keys (UI-10)
      pillGateNone: 'no gate yet',
      pillGatePending: 'gate pending',
      pillStateOverride: 'session override',
      pillStatus: 'Status',
      orchEntryUnresolved: '{count} unresolved',
      // v1.2.2 quick dialog keys (UI-11)
      quickScopeTitle: 'Save scope',
      quickScopeHint: '“This session” writes only this session’s override; “Global defaults” affects every session that follows the defaults.',
      quickScopeBlankHint: 'A blank session has no session-level config yet, so it can only save global defaults.',
      quickSaveChanges: 'Settings changed on save',
      quickNoChanges: 'No changes',
      quickDirty: 'Unsaved changes',
      quickDiscardConfirm: 'You have unsaved changes. Close anyway?',
      quickDiscard: 'Discard changes',
      quickKeepEditing: 'Keep editing',
      quickGlobalOn: 'New sessions on by default',
      quickGlobalOff: 'New sessions off by default',
      quickAdvancedTitle: 'Subagents & behaviour',
      quickAdvancedHint: 'Default budget, startup and interruption',
      quickRoutesTitle: 'Tier routes',
      quickDirtyCount: '{count} changed',
      quickRevertAll: 'Revert',
      quickShortcutSave: 'Ctrl/⌘ + Enter to save',
      quickChangeLine: '{label}: {from} → {to}',
      quickValueOn: 'On',
      quickValueOff: 'Off',
      quickValueEmpty: '(empty)',
      quickGlobalBadge: 'Applies globally',
      quickSwitchGlobal: 'Switch to global scope to edit',
      quickResetConfirm: 'This clears all model and budget overrides for this session. Reset?',
      quickResetConfirmAction: 'Confirm reset',
      effortFromModel: 'Set by model name',
      modelClear: 'Clear model input',
      // v1.2.2 command/narrow keys (UI-12/13)
      cmdGroupSwitch: 'Switch',
      cmdGroupScenes: 'Scenes',
      cmdGroupSubagents: 'Subagents',
      cmdGroupDiagnostics: 'Diagnostics & config',
      cmdSceneDetail: 'Changes the three tier routes only, not switches',
      cmdResetSessionDetail: 'Clear this session’s model and budget overrides',
      cmdGroupTier: '{tier}: {model} · {effort} · {source}',
      cmdCurrent: 'Current: {model} · {effort} · {source}',
      cmdCurrentActive: 'Current',
      cmdPickTier: 'Use this model',
      cmdSourceSession: 'session override',
      cmdInactiveReason: 'Enable Antigravity collaboration for this session first',
      cmdSubagentsAllow: 'allowed',
      cmdSubagentsDeny: 'denied',
      cmdSubagentsDetail: '{state} · concurrent {children} · depth {depth} · {source}',
      groupOverview: 'Overview',
      groupOverviewHint: 'Activation source, check summary and today’s usage',
      groupModels: 'Models & scenes',
      groupModelsHint: 'Three tiers, reasoning effort and scenes',
      groupBehavior: 'Collaboration behavior',
      groupBehaviorHint: 'Default activation, subagent budget, startup and interruption',
      groupReview: 'Review & safety',
      groupReviewHint: 'Preflight command, repo policy and review policy',
      groupDiagnostics: 'Diagnostics',
      groupDiagnosticsHint: 'Full environment check and usage detail (manual only)',
      overviewActivation: 'Activation',
      overviewDoctor: 'Check summary',
      overviewUsage: 'Today',
      overviewActiveOn: 'enabled',
      overviewActiveOff: 'disabled',
      overviewUnknown: 'not loaded',
      overviewDoctorNone: 'not run yet',
      overviewDoctorSummary: '{ok} ok · {warn} warnings · {fail} failed',
      overviewUsageSummary: '{calls} calls · {tokens} tokens · {hit}% cached',
      statsCallsLabel: 'Calls',
      statsInput: 'Input',
      statsOutput: 'Output',
      statsHint: 'Totals for today and the last 7 days; metrics over a soft limit turn amber',
      modelPickerHint: 'Type to filter; press ↓ then Enter to pick, or type a model id directly.',
      modelPickerListLabel: 'Models available on this machine',
      modelsNoMatch: 'No matching models',
      numberRangeHint: 'Enter a whole number from {min} to {max}',
      doctorExecutable: 'Executable',
      doctorVersion: 'Version',
      doctorNotDetected: 'not detected',
      doctorAuth: 'Login',
      doctorAuthOk: 'signed in',
      doctorAuthSignedOut: 'not signed in to Antigravity',
      doctorModels: 'Models available',
      doctorGroupVersion: 'Version',
      doctorGroupAuth: 'Login',
      doctorGroupModels: 'Model catalog',
      doctorGroupCapabilities: 'Capability matrix',
      doctorGroupSafety: 'Safety & compliance posture',
      doctorGroupRuntime: 'Runtime',
      doctorAvailable: 'available',
      doctorUnavailable: 'not supported by this CLI',
      doctorAdviceCapability: 'The plugin skips the related flag; basic calls still work.',
      doctorAdviceLogin: 'Run agy once in a terminal and finish the Google sign-in.',
      doctorAdviceInstall: 'Make sure agy is installed and on PATH, or set the CLI path in the config.',
      doctorAdviceModels: 'Run agy models to check login and the models your account can use.',
      doctorAdviceSafety: 'This is how the plugin calls the CLI today; upgrade the CLI or plugin for stronger isolation.',
      doctorAdviceTurbo: 'Turbo relaxes permission prompts; use it only in trusted workspaces.',
      doctorAdviceServer: 'The shared server is unsupported or not detected; the plugin skips related flags.',
      doctorAdviceStateFile: 'Durability is off; state lives only in this process.',
      doctorAdviceRepoConfig: 'No usable .dsh-agy.json in this repo; add one at the repo root if needed.',
      doctorCopyRaw: 'Copy raw report',
      doctorCopied: 'Copied',
      doctorIssuesOnly: 'Warnings & failures only',
      doctorNoIssues: 'No warnings or failures',
      doctorCopyCommand: 'Copy command',
      doctorDone: 'done',
      statsRefreshing: 'Refreshing…',
      statsRefreshed: 'Refreshed',
      statsFailed: 'Refresh failed',
      modelsRefreshing: 'Reading…',
      modelsRefreshed: 'Read',
      modelsFailed: 'Read failed',
      doctorAdviceSharedServerOn: 'An explicit shared local server is attached; make sure it is a trusted local process.',
      // v1.2.6 capsule popover, metadata stacks and role badges (UI-28 / UI-29)
      pillPopoverLabel: 'Antigravity collaboration status and quick actions',
      pillLegendTitle: 'Status legend',
      pillSessionSwitch: 'This session collaboration',
      pillOpenQuick: 'Full quick config…',
      pillOpenPanel: 'Open orchestration',
      pillOpenPanelUnavailable: 'This host has no right-sidebar orchestration panel',
      pillEnabling: 'Enabling…',
      pillEnabledFeedback: 'Enabled',
      pillPopoverHint: '↑↓ navigate · Esc close',
      effortSegmentDefault: 'Auto',
      metaStackLabel: 'Status tags (focus or click to expand, Esc to collapse)',
      orchRolePlanner: 'agy',
      orchRoleExecutor: 'DSH',
      // v1.5.0 review loop, structured plan and interaction keys
      modelsRefreshFailed: 'Model refresh failed',
      orchInsertDraft: 'Insert draft',
      orchInserted: 'Draft inserted',
      profileSecurity: 'Security',
      profilePerformance: 'Performance',
      profileAccessibility: 'Accessibility',
      profileApiCompatibility: 'API compatibility',
      orchDisputeUpheld: 'Upheld',
      orchDisputeWithdrawn: 'Withdrawn',
      orchOriginally: 'was',
      orchWithdrawn: 'Withdrawn',
      orchWithdrawnReason: 'Reason: {reason}',
      orchAcceptanceSummary: '{met}/{total} met',
      orchAcceptanceMet: 'met',
      orchAcceptanceUnmet: 'unmet',
      orchAcceptanceUncovered: 'uncovered',
      orchFalsePositive: 'False positive',
      orchFalsePositiveTotal: '{count} false positive(s) total',
      orchFpAdopt: 'Save as rule',
      orchFpConfirm: 'Write this rule to .dsh-agy.json?',
      orchFpConfirmAction: 'Confirm write',
      orchFpWritten: 'Written to .dsh-agy.json',
      orchFpWriteFailed: 'Write failed',
      orchSyncTodos: 'Sync to todos',
      orchSyncedTodos: 'Synced to todos',
      orchPlanSteps: 'Plan steps',
      orchPlanAcceptance: 'Acceptance criteria',
      orchPlanRisks: 'Risks',
      orchDagTitle: 'Plan DAG orchestration',
      orchDagHint: 'Dispatches subagents in parallel along the structured plan; each step gets a scoped segmented review, then one integration review closes the gate.',
      orchDagStart: 'Start DAG orchestration',
      orchDagStarting: 'Starting…',
      orchDagRerun: 'Run DAG again',
      orchDagReady: 'Ready',
      orchDagRunning: 'Running',
      orchDagReviewing: 'Integration review',
      orchDagCompleted: 'Completed',
      orchDagFailed: 'Failed',
      orchDagCancelled: 'Cancelled',
      orchDagParallel: 'parallel',
      orchDagLayer: 'Layer',
      orchDagNodePending: 'Pending',
      orchDagNodeRunning: 'Subagent running',
      orchDagNodeReviewing: 'Segmented review',
      orchDagNodeCompleted: 'Completed',
      orchDagNodeReviewFailed: 'Segment review failed',
      orchDagNodeFailed: 'Subagent failed',
      orchDagNodeBlocked: 'Blocked',
      orchDagNodeCancelled: 'Cancelled',
      orchDagDepends: 'Depends on',
      orchDagFiles: 'Scope',
      orchDagAgent: 'Subagent',
      orchDagNoAgent: 'Not dispatched',
      orchDagSegmentReview: 'Segment review',
      orchDagIntegrationReview: 'Integration review',
      orchDagPass: 'PASS',
      orchDagFail: 'FAIL',
      orchDagCost: 'Cost ratio',
      orchDagCostOk: 'within 1.2x target',
      orchDagCostWarn: 'over 1.2x target',
    }
    /** Globally injected stylesheet: the settings card, the quick dialog and the inline tool cards. */
    const GLOBAL_STYLE = `/* ===== agy design tokens — Deep Blue Whale (深蓝鲸) · the only place with raw colour values ===== */
:root{
--agy-bg-1:light-dark(#ffffff,#232324);
--agy-bg-2:light-dark(#f5f6f7,#151517);
--agy-bg-3:light-dark(#ebeef2,#2c2c2e);
--agy-bg-muted:light-dark(#f5f6f7,#353638);
--agy-bg-brand:light-dark(#edf3fe,#2c2c2e);
--agy-surface-grad:linear-gradient(180deg,var(--agy-bg-1) 0%,var(--agy-bg-2) 100%);
--agy-overlay:light-dark(rgba(15,17,21,.32),rgba(0,0,0,.64));
--agy-shadow-xs:light-dark(rgba(15,17,21,.06),rgba(0,0,0,.45));
--agy-shadow-tint:light-dark(rgba(15,17,21,.06),rgba(0,0,0,.5));
--agy-shadow-hover:light-dark(rgba(15,17,21,.10),rgba(0,0,0,.6));
--agy-shadow-brand:light-dark(rgba(15,17,21,.18),rgba(0,0,0,.5));
--agy-shadow-pop:light-dark(rgba(15,17,21,.20),rgba(0,0,0,.72));
--agy-text-1:light-dark(#0f1115,#f9fafb);
--agy-text-2:light-dark(#43454a,#cfd3d6);
--agy-text-2-strong:light-dark(#353638,#e1e5ee);
--agy-text-3:light-dark(#61666b,#adb2b8);
--agy-border-1:light-dark(rgba(0,0,0,.14),rgba(255,255,255,.16));
--agy-border-2:light-dark(rgba(0,0,0,.08),rgba(255,255,255,.10));
--agy-border-strong:light-dark(rgba(0,0,0,.22),rgba(255,255,255,.24));
--agy-brand:light-dark(#4868b2,#7aaaff);
--agy-brand-bright:light-dark(#4176e6,#7aaaff);
--agy-brand-fill:light-dark(#0f1115,#f9fafb);
--agy-brand-fill-hover:light-dark(#43454a,#ebeef2);
--agy-on-brand:light-dark(#ffffff,#0f1115);
--agy-brand-soft-bg:light-dark(#ebeef2,#2c2c2e);
--agy-brand-soft-2:light-dark(#f5f6f7,#353638);
--agy-brand-soft-border:light-dark(rgba(0,0,0,.18),rgba(255,255,255,.20));
--agy-brand-halo:light-dark(rgba(72,104,178,.12),rgba(122,170,255,.16));
--agy-success-fg:light-dark(#15803d,#4ed17e);
--agy-success-bg:light-dark(#e6faed,#233c2c);
--agy-success-border:light-dark(#b7dfc7,#2f5a40);
--agy-warning-fg:light-dark(#9a5b00,#f7ad31);
--agy-warning-bg:light-dark(#fef5e7,#27241f);
--agy-warning-border:light-dark(#ecd2a2,#665127);
--agy-danger-fg:light-dark(#c62727,#f25a5a);
--agy-danger-bg:light-dark(#fee2e2,#3a1d1d);
--agy-danger-border:light-dark(#f1b8b8,#6b3535);
--agy-info-fg:var(--agy-brand);
--agy-info-bg:var(--agy-brand-soft-bg);
--agy-info-border:var(--agy-brand-soft-border);
--agy-focus:light-dark(#4176e6,#7aaaff);
--agy-focus-ring:2px solid var(--agy-focus);
--agy-focus-halo:light-dark(rgba(65,118,230,.16),rgba(122,170,255,.22));
--agy-gradient-brand:linear-gradient(135deg,var(--agy-brand-fill) 0%,var(--agy-brand-fill-hover) 100%);
--agy-gradient-soft:linear-gradient(135deg,var(--agy-brand-soft-bg) 0%,var(--agy-bg-1) 100%);
--agy-font-display:"Avenir Next","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
--agy-font-sans:"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;
--agy-mono:"SF Mono","Menlo","Monaco","Consolas","Liberation Mono",monospace;
--agy-fs-2xs:10px;
--agy-fs-xs:11px;
--agy-fs-sm:12px;
--agy-fs-base:13px;
--agy-fs-md:14px;
--agy-fs-lg:16px;
--agy-fs-xl:20px;
--agy-lh-tight:1.3;
--agy-lh-base:1.6;
--agy-lh-loose:1.65;
--agy-radius-xs:8px;
--agy-radius-sm:8px;
--agy-radius-md:12px;
--agy-radius-lg:18px;
--agy-radius-pill:999px;
--agy-radius-btn:var(--agy-radius-pill);
--agy-radius-input:var(--agy-radius-md);
--agy-radius-card:var(--agy-radius-md);
--agy-radius-panel:var(--agy-radius-lg);
--agy-space-1:4px;
--agy-space-2:8px;
--agy-space-3:12px;
--agy-space-4:16px;
--agy-space-5:20px;
--agy-space-6:24px;
--agy-card-pad:clamp(18px,2.6vw,24px);
--agy-section-gap:clamp(20px,2.4vw,24px);
--agy-label-track:0.12em;
--agy-dur-fast:160ms;
--agy-dur:240ms;
--agy-ease:cubic-bezier(.2,.8,.2,1);
--agy-hero-surface:linear-gradient(135deg,var(--agy-bg-brand) 0%,var(--agy-bg-1) 58%,var(--agy-bg-1) 100%);
--agy-nav-surface:light-dark(rgba(255,255,255,.9),rgba(35,35,36,.92));
--agy-fs-hero:clamp(22px,2.4vw,26px);
--agy-emboss-highlight:light-dark(rgba(255,255,255,.16),rgba(255,255,255,.35));
--agy-emboss-shade:light-dark(rgba(0,0,0,.35),rgba(0,0,0,.18));
--agy-beam:conic-gradient(from var(--agy-beam-angle,0deg),transparent 0deg 55%,var(--agy-brand-bright) 72%,transparent 88% 360deg);
--agy-beam-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
}

/* ===== base & shared primitives ===== */
.agy-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.agy-icon{display:block;flex:none}
.agy-eyebrow{display:block;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:600;line-height:16px;letter-spacing:var(--agy-label-track);text-transform:uppercase;color:var(--agy-brand)}
.agy-card{display:flex;flex-direction:column;gap:var(--agy-section-gap);padding:var(--agy-card-pad);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-surface-grad);box-shadow:0 1px 2px var(--agy-shadow-xs),0 20px 50px var(--agy-shadow-tint);container-type:inline-size;container-name:agy-settings;font-family:var(--agy-font-sans);font-size:var(--agy-fs-md);line-height:var(--agy-lh-base);color:var(--agy-text-1)}
.agy-head{display:flex;flex-direction:column;gap:var(--agy-space-1)}
.agy-hero{flex-direction:row;align-items:center;gap:var(--agy-space-3)}
.agy-hero-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:46px;height:46px;border:none;border-radius:var(--agy-radius-md);background:var(--agy-gradient-brand);color:var(--agy-on-brand);box-shadow:0 10px 22px var(--agy-shadow-brand)}
.agy-hero-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-xl);line-height:var(--agy-lh-tight);font-weight:700;letter-spacing:-.03em;color:var(--agy-text-1)}
.agy-desc{font-size:var(--agy-fs-base);line-height:var(--agy-lh-loose);color:var(--agy-text-2)}
.agy-hint{font-size:var(--agy-fs-sm);line-height:var(--agy-lh-base);color:var(--agy-text-3)}
.agy-row{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-row-label{flex:0 0 auto;min-width:72px;font-size:var(--agy-fs-base);font-weight:600;color:var(--agy-text-2)}
.agy-field{display:flex;flex-direction:column;gap:var(--agy-space-1);flex:1 1 auto;min-width:0}
.agy-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--agy-space-2)}
.agy-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-note{font-size:var(--agy-fs-base);line-height:var(--agy-lh-base)}
.agy-note-ok{color:var(--agy-success-fg)}
.agy-note-err{color:var(--agy-danger-fg)}
.agy-input,.agy-select{box-sizing:border-box;width:100%;height:34px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-input);background:var(--agy-bg-1);color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-base);transition:border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-textarea{box-sizing:border-box;width:100%;min-height:64px;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-input);background:var(--agy-bg-1);color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-sm);line-height:18px;resize:vertical;transition:border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-input:hover:not(:disabled),.agy-select:hover:not(:disabled),.agy-textarea:hover:not(:disabled){border-color:var(--agy-border-strong)}
.agy-input:focus-visible,.agy-select:focus-visible,.agy-textarea:focus-visible{outline:none;border-color:var(--agy-brand-bright);box-shadow:0 0 0 3px var(--agy-focus-halo)}
.agy-input:disabled,.agy-select:disabled,.agy-textarea:disabled{opacity:.6;cursor:not-allowed}
.agy-check{display:flex;align-items:center;gap:var(--agy-space-2);cursor:pointer;font-size:var(--agy-fs-base);line-height:20px;color:var(--agy-text-1)}
.agy-check input,.agy-tier-enable input,.agy-tier-toggle{margin:0;accent-color:var(--agy-brand-bright);flex:none}

/* buttons: one base + default / primary / ghost / danger × sm / md — all capsules */
.agy-btn,.agy-orch-control,.agy-tool-abort,.agy-orch-copy{display:inline-flex;align-items:center;justify-content:center;gap:var(--agy-space-1);box-sizing:border-box;border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-btn);background:var(--agy-bg-1);color:var(--agy-brand);font-family:inherit;font-weight:600;line-height:1.2;cursor:pointer;white-space:nowrap;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease),transform var(--agy-dur-fast) var(--agy-ease)}
.agy-btn:hover:not(:disabled),.agy-orch-control:hover:not(:disabled),.agy-orch-copy:hover:not(:disabled){background:var(--agy-brand-soft-2);border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-btn:active:not(:disabled),.agy-orch-control:active:not(:disabled),.agy-orch-copy:active:not(:disabled){transform:translateY(1px)}
.agy-btn:disabled,.agy-orch-control:disabled,.agy-tool-abort:disabled,.agy-orch-copy:disabled,.agy-chip:disabled{opacity:.55;cursor:not-allowed}
.agy-btn:focus-visible,.agy-orch-control:focus-visible,.agy-tool-abort:focus-visible,.agy-orch-copy:focus-visible,.agy-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-btn,.agy-btn-md{height:32px;padding:0 var(--agy-space-4);font-size:var(--agy-fs-base)}
.agy-btn-sm,.agy-orch-control,.agy-tool-abort,.agy-orch-copy{height:28px;padding:0 var(--agy-space-3);font-size:var(--agy-fs-sm)}
.agy-btn-ghost,.agy-tool-abort,.agy-orch-copy{background:transparent;border-color:transparent;color:var(--agy-text-2)}
.agy-btn-ghost:hover:not(:disabled),.agy-tool-abort:hover:not(:disabled),.agy-orch-copy:hover:not(:disabled){background:var(--agy-bg-3);border-color:transparent;color:var(--agy-text-1)}
.agy-btn-primary{background-color:var(--agy-brand-fill);background-image:var(--agy-gradient-brand);border-color:transparent;color:var(--agy-on-brand);box-shadow:0 8px 18px var(--agy-shadow-brand)}
.agy-btn-primary:hover:not(:disabled){background-color:var(--agy-brand-fill-hover);border-color:transparent;color:var(--agy-on-brand);box-shadow:0 10px 24px var(--agy-shadow-brand),0 2px 10px var(--agy-shadow-hover);transform:translateY(-1px)}
.agy-btn-primary:active:not(:disabled){transform:translateY(0);box-shadow:0 4px 10px var(--agy-shadow-brand)}
.agy-btn-danger{color:var(--agy-danger-fg);border-color:var(--agy-danger-border);background:var(--agy-bg-1)}
.agy-btn-danger:hover:not(:disabled){background:var(--agy-danger-bg);border-color:var(--agy-danger-fg);color:var(--agy-danger-fg)}

/* chips, segmented options and tags — all capsules */
.agy-chips{display:flex;flex-wrap:wrap;gap:var(--agy-space-2);padding:var(--agy-space-2);max-height:150px;overflow:auto;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2)}
.agy-chip{height:28px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-family:var(--agy-mono);font-size:var(--agy-fs-sm);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-chip:hover:not(:disabled){background:var(--agy-bg-3)}
.agy-chip-on{border-color:var(--agy-brand-soft-border);color:var(--agy-brand);background:var(--agy-brand-soft-bg);font-weight:600}

/* overlay, modal and close button */
.agy-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:var(--agy-space-6);background:var(--agy-overlay);backdrop-filter:blur(4px);animation:agy-fade-in var(--agy-dur) var(--agy-ease) both}
.agy-modal{position:relative;width:min(880px,100%);max-height:86vh;overflow:auto;padding:var(--agy-space-6);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-lg);background:var(--agy-bg-1);box-shadow:0 24px 64px var(--agy-shadow-pop);animation:agy-rise-in var(--agy-dur) var(--agy-ease) both}
.agy-close{position:absolute;top:var(--agy-space-3);inset-inline-end:var(--agy-space-4);display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border:none;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-3);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-close:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-close:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}

/* pills (header / hero capsule and orchestration entry) */
.agy-pill,.agy-orch-pill{display:inline-flex;align-items:center;gap:var(--agy-space-1);height:30px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-sm);font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px var(--agy-shadow-xs);transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-pill{max-width:260px}
.agy-pill:hover,.agy-orch-pill:hover{background:var(--agy-bg-2);border-color:var(--agy-border-strong)}
.agy-pill:focus-visible,.agy-orch-pill:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-pill:disabled{opacity:.6;cursor:default}
.agy-pill-on{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-pill-on:hover{background:var(--agy-brand-soft-2);border-color:var(--agy-brand-soft-border)}
.agy-pill-off{border-color:var(--agy-border-2);background:transparent;color:var(--agy-text-3);box-shadow:none}
.agy-pill-off:hover{background:var(--agy-bg-2)}
.agy-pill-off .agy-pill-tag{color:var(--agy-text-3);font-weight:500}
.agy-pill-tag{font-family:var(--agy-mono);font-weight:700;color:var(--agy-brand)}
.agy-pill-model{overflow:hidden;text-overflow:ellipsis;max-width:130px;font-family:var(--agy-mono);font-size:var(--agy-fs-xs)}
.agy-pill-sub{color:var(--agy-text-3)}
.agy-pill-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--agy-brand-bright)}
.agy-orch-glyph{font-size:var(--agy-fs-sm);color:var(--agy-brand)}

/* quick configuration dialog */
.agy-quick-modal{width:min(680px,100%);display:flex;flex-direction:column;gap:var(--agy-space-4);padding-bottom:0;font-size:var(--agy-fs-base);line-height:var(--agy-lh-base);color:var(--agy-text-1);container-type:inline-size;container-name:agy-quick}
.agy-quick-head{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-3);padding-inline-end:36px}
.agy-quick-dialog-head{display:inline-flex;align-items:center;gap:var(--agy-space-3);min-width:0}
.agy-quick-head-icon{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border:none;border-radius:var(--agy-radius-md);background:var(--agy-gradient-brand);color:var(--agy-on-brand);box-shadow:0 8px 18px var(--agy-shadow-brand)}
.agy-quick-head-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-quick-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-xl);line-height:var(--agy-lh-tight);font-weight:700;letter-spacing:-.03em;color:var(--agy-text-1)}
.agy-quick-sec{display:flex;flex-direction:column;gap:var(--agy-space-3);padding:var(--agy-space-4) 0 0;border:none;border-top:1px solid var(--agy-border-2);border-radius:0;background:transparent}
.agy-quick-section-title{font-size:var(--agy-fs-sm);font-weight:700;line-height:18px;color:var(--agy-text-1)}
.agy-quick-tier{display:grid;grid-template-columns:112px minmax(0,1fr) 108px;align-items:center;gap:var(--agy-space-3)}
.agy-quick-tier-label{display:flex;align-items:center;gap:var(--agy-space-2);cursor:pointer;min-width:0}
.agy-quick-tier-label .agy-row-label{min-width:0}
.agy-quick-scope-bar{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-quick-scope-row{display:flex;align-items:center;gap:var(--agy-space-3);flex-wrap:wrap}
.agy-quick-scope{display:inline-flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2)}
.agy-scope-option{height:28px;padding:0 var(--agy-space-4);border:1px solid transparent;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-sm);font-weight:600;cursor:pointer;white-space:nowrap;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-scope-option:hover:not(:disabled){color:var(--agy-text-1);background:var(--agy-bg-3)}
.agy-scope-option[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand);box-shadow:0 1px 2px var(--agy-shadow-xs)}
.agy-scope-option:disabled{opacity:.5;cursor:not-allowed}
.agy-scope-option:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-quick-source{color:var(--agy-text-2)}
.agy-quick-scope-hint{display:block}
.agy-quick-presets{display:flex;flex-direction:column;gap:var(--agy-space-3);padding:var(--agy-space-4) 0 0;border:0;border-top:1px solid var(--agy-border-2);border-radius:0;background:transparent}
.agy-quick-scene-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-3);align-items:start;counter-reset:agy-scene}
.agy-scene-card-box{position:relative;display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0;padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);counter-increment:agy-scene;transition:border-color var(--agy-dur-fast) var(--agy-ease),background-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-scene-card-box:hover{border-color:var(--agy-brand-soft-border);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-scene-card-box[data-active="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);box-shadow:0 0 0 3px var(--agy-brand-halo)}
.agy-scene-card{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);width:100%;padding:0;border:none;background:transparent;color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-base);font-weight:700;text-align:left;cursor:pointer}
.agy-scene-card-label{display:inline-flex;align-items:baseline;gap:var(--agy-space-2);min-width:0}
.agy-scene-card-label::before{content:counter(agy-scene,decimal-leading-zero);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.08em;color:var(--agy-brand);background:var(--agy-gradient-brand);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.agy-scene-card:hover:not(:disabled){color:var(--agy-brand)}
.agy-scene-tagline{display:block;font-size:var(--agy-fs-xs);line-height:16px;font-weight:400;color:var(--agy-text-3)}
.agy-scene-card[aria-pressed="true"]{color:var(--agy-brand)}
.agy-scene-card:disabled{opacity:.55;cursor:not-allowed}
.agy-scene-card:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-scene-card::before{content:"";position:absolute;inset:0;border-radius:var(--agy-radius-md)}
.agy-scene-card-check{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;border-radius:50%;border:1px solid var(--agy-border-1);background:var(--agy-bg-1);color:var(--agy-text-3)}
.agy-scene-card-box[data-active="true"] .agy-scene-card-check{border-color:var(--agy-brand-bright);background:var(--agy-brand-bright);color:var(--agy-on-brand)}
.agy-scene-card-check .agy-icon{opacity:0}
.agy-scene-card-box[data-active="true"] .agy-scene-card-check .agy-icon{opacity:1}
.agy-scene-preview{display:none;flex-direction:column;gap:var(--agy-space-1);margin-top:var(--agy-space-1);padding-top:var(--agy-space-2);border-top:1px solid var(--agy-border-2);font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-text-2);overflow-wrap:anywhere}
.agy-scene-card-box[data-active="true"] .agy-scene-preview,.agy-scene-card-box:focus-within .agy-scene-preview{display:flex}
.agy-scene-preview-line,.agy-quick-diff-line{font-family:var(--agy-mono);font-size:var(--agy-fs-xs);line-height:16px}
.agy-scene-preview-none{color:var(--agy-text-3)}
.agy-quick-save-preview{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-muted);font-size:var(--agy-fs-sm);line-height:18px}
.agy-quick-diff-line{color:var(--agy-text-2);overflow-wrap:anywhere}
.agy-quick-dirty{display:inline-flex;align-items:center;gap:var(--agy-space-1);font-size:var(--agy-fs-sm);font-weight:600;color:var(--agy-warning-fg)}
.agy-quick-dirty::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--agy-warning-fg)}
.agy-quick-confirm{display:flex;flex-direction:column;gap:var(--agy-space-3);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-md);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-quick-confirm-text{font-size:var(--agy-fs-base);font-weight:600;line-height:20px}
.agy-quick-confirm .agy-btn{color:var(--agy-text-1)}
.agy-quick-confirm .agy-btn-danger{color:var(--agy-danger-fg)}
.agy-quick-foot{position:sticky;bottom:0;z-index:2;display:flex;flex-direction:column;gap:var(--agy-space-2);margin:0 calc(var(--agy-space-6) * -1);padding:var(--agy-space-3) var(--agy-space-6) var(--agy-space-5);border-top:1px solid var(--agy-border-2);background:var(--agy-bg-1)}
.agy-quick-foot>.agy-quick-confirm{flex:1 1 100%}
.agy-quick-foot-info{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;min-width:0}
.agy-quick-foot>.agy-actions{justify-content:flex-end}

/* folds inside the dialog and the settings page */
.agy-quick-fold{display:flex;flex-direction:column;gap:var(--agy-space-2);margin-top:2px;padding-top:var(--agy-space-3);border-top:1px dashed var(--agy-border-2)}
.agy-quick-fold>summary{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;cursor:pointer;list-style:none;color:var(--agy-text-2);font-size:var(--agy-fs-sm);line-height:18px;user-select:none}
.agy-quick-fold>summary::-webkit-details-marker{display:none}
.agy-quick-fold-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;color:var(--agy-text-3);transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-quick-fold[open] .agy-quick-fold-chev{transform:rotate(90deg)}
.agy-quick-fold-title{font-weight:600;color:var(--agy-text-2)}
.agy-quick-fold>summary:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-quick-fold-body{display:flex;flex-direction:column;gap:var(--agy-space-3);padding-top:var(--agy-space-1)}
.agy-quick-advanced{display:flex;flex-direction:column;gap:var(--agy-space-3)}
.agy-quick-advanced>.agy-quick-fold-body>.agy-quick-sec{border-top:0;padding-top:0}
.agy-quick-global-defaults .agy-quick-fold-body{padding-top:0}
.agy-quick-repo-policy,.agy-orch-repo-policy{display:flex;flex-direction:column;gap:2px;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2)}
.agy-quick-repo-policy{padding:var(--agy-space-2) var(--agy-space-3)}
.agy-orch-repo-policy{padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs)}
.agy-quick-repo-policy-text,.agy-orch-repo-policy-text{color:var(--agy-text-2-strong)}
.agy-orch-repo-policy-text{font-size:var(--agy-fs-sm)}
.agy-quick-repo-policy-warn,.agy-orch-repo-policy-warn{color:var(--agy-text-2-strong);overflow-wrap:anywhere}
.agy-orch-repo-policy-warn{font-size:var(--agy-fs-sm)}
.agy-quick-repo-policy[data-status="trusted"] .agy-quick-repo-policy-text,.agy-orch-repo-policy[data-status="trusted"] .agy-orch-repo-policy-text{color:var(--agy-success-fg)}
.agy-quick-repo-policy[data-status="degraded"] .agy-quick-repo-policy-text,.agy-quick-repo-policy[data-status="invalid"] .agy-quick-repo-policy-text,.agy-orch-repo-policy[data-status="degraded"] .agy-orch-repo-policy-text,.agy-orch-repo-policy[data-status="invalid"] .agy-orch-repo-policy-text{color:var(--agy-warning-fg)}

/* ===== settings page: groups, model picker, field feedback, usage, doctor ===== */
.agy-readonly-banner{display:flex;align-items:flex-start;gap:var(--agy-space-2);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-md);background:var(--agy-warning-bg);color:var(--agy-warning-fg);font-size:var(--agy-fs-base);line-height:20px}
.agy-group{display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-group-head{display:flex;align-items:center;gap:var(--agy-space-3);padding:var(--agy-space-3) var(--agy-space-4);border-bottom:1px solid var(--agy-border-2);background:var(--agy-gradient-soft)}
.agy-group[data-open="false"] .agy-group-head{border-bottom:none}
.agy-group-toggle{display:flex;align-items:center;gap:var(--agy-space-2);flex:1 1 auto;min-width:0;padding:var(--agy-space-1) 0;border:none;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:color var(--agy-dur-fast) var(--agy-ease)}
.agy-group-toggle:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-group-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;height:24px;border-radius:var(--agy-radius-xs);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-group-chev .agy-icon,.agy-orch-sec-chev .agy-icon{transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-group-chev .agy-chev-open,.agy-orch-sec-chev .agy-chev-open{transform:rotate(90deg)}
.agy-chev-open{transform:rotate(90deg)}
.agy-group-title{flex:none;font-family:var(--agy-font-display);font-size:var(--agy-fs-lg);line-height:24px;font-weight:700;letter-spacing:-.02em;color:var(--agy-text-1)}
.agy-group-hint{flex:1 1 auto;min-width:0;font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-text-3)}
.agy-group-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex:none;flex-wrap:wrap}
.agy-group-body{display:flex;flex-direction:column;gap:var(--agy-space-3);padding:var(--agy-space-4)}
.agy-group-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-3);align-items:stretch}
.agy-summary-item{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0;padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1);box-shadow:0 1px 2px var(--agy-shadow-xs)}
.agy-summary-label{display:inline-flex;align-items:center;gap:var(--agy-space-2);min-width:0;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);line-height:16px;letter-spacing:.08em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-summary-label .agy-icon{color:var(--agy-brand)}
.agy-summary-value{font-size:var(--agy-fs-base);line-height:20px;font-weight:600;color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-field-status{font-size:var(--agy-fs-sm);line-height:18px;overflow-wrap:anywhere}
.agy-field-status-ok{color:var(--agy-success-fg)}
.agy-field-status-err{color:var(--agy-danger-fg)}
.agy-field-status-saving{color:var(--agy-text-3)}
.agy-field-error{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-danger-fg)}
.agy-field-row{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-model-picker{position:relative;display:flex;flex-direction:column;gap:var(--agy-space-1)}
.agy-model-list{display:flex;flex-direction:column;box-sizing:border-box;max-height:168px;overflow:auto;padding:var(--agy-space-1);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-sm);background:var(--agy-bg-1);box-shadow:0 8px 24px var(--agy-shadow-tint);font-family:var(--agy-font-sans)}
.agy-model-list-floating{position:absolute;top:calc(100% + var(--agy-space-1));inset-inline-start:0;min-width:100%;z-index:30}
.agy-model-option{display:block;width:100%;box-sizing:border-box;padding:var(--agy-space-1) var(--agy-space-3);border:none;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-1);font-family:var(--agy-mono);font-size:var(--agy-fs-sm);line-height:18px;text-align:left;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-model-option:hover,.agy-model-option[data-active="true"]{background:var(--agy-bg-3)}
.agy-model-option[aria-selected="true"]{color:var(--agy-brand);font-weight:700}
.agy-model-option[aria-selected="true"]::before{content:"✓ "}
.agy-model-empty{padding:var(--agy-space-2) var(--agy-space-3);font-size:var(--agy-fs-sm);color:var(--agy-text-3)}
.agy-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--agy-space-3)}
.agy-metric-col{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1);min-width:0}
.agy-metric-col-title{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2)}
.agy-metric-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:var(--agy-space-2)}
.agy-metric{display:flex;flex-direction:column;gap:1px;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2);min-width:0}
.agy-metric[data-over="true"]{border-color:var(--agy-warning-border);background:var(--agy-warning-bg)}
.agy-metric[data-over="true"] .agy-metric-value{color:var(--agy-warning-fg)}
.agy-metric-label{font-size:var(--agy-fs-xs);color:var(--agy-text-3)}
.agy-metric-value{font-family:var(--agy-font-display);font-size:var(--agy-fs-lg);line-height:22px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.02em;color:var(--agy-brand)}
.agy-metric-warn{font-size:var(--agy-fs-sm);color:var(--agy-warning-fg)}
.agy-usage{display:flex;flex-direction:column;gap:var(--agy-space-3)}
.agy-doctor{display:flex;flex-direction:column;gap:var(--agy-space-3)}
.agy-doctor-toolbar{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-doctor-group{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1)}
.agy-doctor-group-title{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2);margin-bottom:var(--agy-space-1)}
.agy-doctor-item{display:flex;align-items:flex-start;gap:var(--agy-space-2);font-size:var(--agy-fs-base);line-height:20px}
.agy-doctor-glyph{flex:none;width:14px;text-align:center;font-weight:700}
.agy-doctor-item[data-status="ok"] .agy-doctor-glyph{color:var(--agy-success-fg)}
.agy-doctor-item[data-status="warn"] .agy-doctor-glyph{color:var(--agy-warning-fg)}
.agy-doctor-item[data-status="fail"] .agy-doctor-glyph{color:var(--agy-danger-fg)}
.agy-doctor-item-body{display:flex;flex-direction:column;gap:1px;flex:1 1 auto;min-width:0}
.agy-doctor-item-label{color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-doctor-item-detail{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-text-3);overflow-wrap:anywhere}
.agy-doctor-advice{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-warning-fg);overflow-wrap:anywhere}
.agy-doctor-summary{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;font-size:var(--agy-fs-sm);color:var(--agy-text-2)}

/* ===== tool cards ===== */
.agy-tool{display:flex;flex-direction:column;gap:var(--agy-space-2);margin:2px 0;font-family:var(--agy-font-sans);font-size:var(--agy-fs-base);line-height:18px;color:var(--agy-text-1)}
.agy-tool-head{display:flex;align-items:center;gap:var(--agy-space-2);width:100%;box-sizing:border-box;padding:10px var(--agy-space-3);border:1px solid var(--agy-border-2);border-inline-start:3px solid var(--agy-border-1);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);color:inherit;font:inherit;text-align:left;cursor:pointer;box-shadow:0 1px 2px var(--agy-shadow-xs);transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-tool-head:hover:not(.agy-tool-head-static){background:var(--agy-bg-2);box-shadow:0 2px 10px var(--agy-shadow-tint)}
.agy-tool-head:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-tool-head-static{cursor:default}
.agy-tool-head-stack{flex-wrap:wrap}
.agy-tool-head-stack .agy-tool-meta{flex-basis:auto}
.agy-tool-head[data-tone="success"]{border-inline-start-color:var(--agy-success-fg);background:color-mix(in srgb,var(--agy-success-bg) 46%,var(--agy-bg-1))}
.agy-tool-head[data-tone="warning"]{border-inline-start-color:var(--agy-warning-fg);background:color-mix(in srgb,var(--agy-warning-bg) 42%,var(--agy-bg-1))}
.agy-tool-head[data-tone="danger"]{border-inline-start-color:var(--agy-danger-fg);background:color-mix(in srgb,var(--agy-danger-bg) 46%,var(--agy-bg-1))}
.agy-tool-head[data-tone="brand"]{border-inline-start-color:var(--agy-brand-bright);background:var(--agy-bg-1)}
.agy-tool-badge{display:inline-flex;align-items:center;padding:2px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;text-transform:uppercase;letter-spacing:.08em;flex:none;background:var(--agy-bg-2);border:1px solid var(--agy-border-2);color:var(--agy-text-2)}
.agy-tool-badge-plan,.agy-tool-badge-review{color:var(--agy-info-fg);border-color:var(--agy-info-border);background:var(--agy-info-bg)}
.agy-tool-badge-quick{color:var(--agy-text-2)}
.agy-tool-verdict{display:inline-flex;align-items:center;padding:2px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.02em;flex:none}
.agy-tool-verdict-pass,.agy-orch-verdict[data-verdict="pass"]{color:var(--agy-success-fg);background:var(--agy-success-bg)}
.agy-tool-verdict-notes,.agy-tool-verdict-stale,.agy-orch-verdict[data-verdict="notes"],.agy-orch-verdict[data-verdict="stale"],.agy-orch-verdict[data-verdict="partial"]{color:var(--agy-warning-fg);background:var(--agy-warning-bg)}
.agy-tool-verdict-fail,.agy-orch-verdict[data-verdict="fail"]{color:var(--agy-danger-fg);background:var(--agy-danger-bg)}
.agy-tool-title{font-family:var(--agy-mono);font-weight:700;flex:none;font-size:var(--agy-fs-sm)}
.agy-tool-meta{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--agy-text-2);font-size:var(--agy-fs-sm)}
.agy-tool-summary{font-variant-numeric:tabular-nums}
.agy-tool-timer{flex:none;font-family:var(--agy-mono);font-size:var(--agy-fs-xs);font-variant-numeric:tabular-nums;color:var(--agy-text-3)}
.agy-tool-abort{flex:none;margin-left:auto}
.agy-tool-abort:hover:enabled{color:var(--agy-danger-fg);background:var(--agy-danger-bg)}
.agy-tool-live-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--agy-success-fg);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-tool-activity{padding:0 var(--agy-space-2) 2px;font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-text-2);word-break:break-word}
.agy-tool-activity-cap{display:-webkit-box;overflow:hidden;max-height:32px;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere}
.agy-tool-body{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-tool-sec{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2);margin-bottom:var(--agy-space-1)}
.agy-tool-pre{margin:0;padding:var(--agy-space-2) var(--agy-space-3);max-height:260px;overflow:auto;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2);font-family:var(--agy-mono);font-size:var(--agy-fs-sm);line-height:18px;white-space:pre-wrap;word-break:break-word}
.agy-md-doc>.agy-tool-pre:not(.agy-md-source){white-space:normal;font-family:var(--agy-font-sans)}

/* Markdown preview + source toggle for plan and tool card answers */
.agy-md-doc{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-md-toolbar{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap;min-width:0}
.agy-md-label{min-width:0;font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2);overflow-wrap:anywhere}
.agy-md-modes{display:inline-flex;align-items:center;gap:2px;margin-inline-start:auto;padding:2px;border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);border:1px solid var(--agy-border-2);max-width:100%}
.agy-md-mode{padding:1px var(--agy-space-2);border:1px solid transparent;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-2xs);font-weight:600;line-height:16px;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-md-mode:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-md-mode[aria-pressed="true"]{background:var(--agy-brand-soft-bg);border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-md-mode:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-md-body{display:flex;flex-direction:column;gap:var(--agy-space-2);min-width:0;font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);line-height:19px;color:var(--agy-text-1);white-space:normal;word-break:normal;overflow-wrap:anywhere}
.agy-md-body>*{min-width:0}
.agy-md-p{margin:0}
.agy-md-h{margin:0;font-family:var(--agy-font-display);font-weight:700;line-height:1.35;color:var(--agy-text-1)}
.agy-md-h1{font-size:var(--agy-fs-lg)}
.agy-md-h2{font-size:var(--agy-fs-md)}
.agy-md-h3{font-size:var(--agy-fs-base)}
.agy-md-h4,.agy-md-h5,.agy-md-h6{font-size:var(--agy-fs-sm)}
.agy-md-list{display:flex;flex-direction:column;gap:2px;margin:0;padding-inline-start:20px}
.agy-md-li{min-width:0}
.agy-md-li>p{margin:0}
.agy-md-li-task{list-style:none;margin-inline-start:-18px}
.agy-md-li>ul,.agy-md-li>ol{margin-top:2px}
.agy-md-quote{display:flex;flex-direction:column;gap:var(--agy-space-1);margin:0;padding:var(--agy-space-1) var(--agy-space-3);border-inline-start:3px solid var(--agy-border-strong);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);color:var(--agy-text-2)}
.agy-md-hr{margin:var(--agy-space-1) 0;border:0;border-top:1px solid var(--agy-border-2)}
.agy-md-code{display:flex;flex-direction:column;gap:2px;min-width:0;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-1);overflow:hidden}
.agy-md-code-lang{padding:2px var(--agy-space-2);border-bottom:1px solid var(--agy-border-2);background:var(--agy-bg-2);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);line-height:16px;letter-spacing:.04em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-md-pre{margin:0;padding:var(--agy-space-2) var(--agy-space-3);overflow:auto;font-family:var(--agy-mono);font-size:var(--agy-fs-xs);line-height:17px;white-space:pre;color:var(--agy-text-1);tab-size:2}
.agy-md-codeblock{font:inherit}
.agy-md-code-inline{padding:1px var(--agy-space-1);border-radius:var(--agy-radius-xs);background:var(--agy-bg-3);font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-md-strong{font-weight:700;color:var(--agy-text-1)}
.agy-md-em{font-style:italic}
.agy-md-del{text-decoration:line-through;color:var(--agy-text-3)}
.agy-md-link{color:var(--agy-brand);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;overflow-wrap:anywhere}
.agy-md-link:hover{color:var(--agy-brand-bright)}
.agy-md-file-link{padding:0;border:none;background:transparent;font:inherit;cursor:pointer;text-align:left}
.agy-md-link-plain{color:var(--agy-text-2);text-decoration:none}
.agy-md-link:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px;border-radius:var(--agy-radius-xs)}
.agy-md-table-wrap{max-width:100%;overflow-x:auto;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-1)}
.agy-md-table{width:100%;border-collapse:collapse;font-size:var(--agy-fs-xs);line-height:17px}
.agy-md-table th,.agy-md-table td{padding:var(--agy-space-1) var(--agy-space-2);border-bottom:1px solid var(--agy-border-2);border-inline-end:1px solid var(--agy-border-2);text-align:left;vertical-align:top;overflow-wrap:anywhere}
.agy-md-table th{background:var(--agy-bg-2);font-weight:700;color:var(--agy-text-1);white-space:nowrap}
.agy-md-table tr:last-child td{border-bottom:0}
.agy-md-table th:last-child,.agy-md-table td:last-child{border-inline-end:0}
.agy-tool-findings{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-tool-finding{display:flex;flex-direction:column;gap:2px;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-2);font-size:var(--agy-fs-sm)}
.agy-tool-finding-head{display:flex;align-items:baseline;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-tool-sev{padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.agy-tool-sev-blocker,.agy-tool-sev-major,.agy-orch-sev[data-sev="blocker"],.agy-orch-sev[data-sev="major"]{color:var(--agy-danger-fg);background:var(--agy-danger-bg)}
.agy-tool-sev-minor,.agy-tool-sev-nit,.agy-orch-sev[data-sev="minor"],.agy-orch-sev[data-sev="nit"]{color:var(--agy-warning-fg);background:var(--agy-warning-bg)}
.agy-tool-fix{color:var(--agy-text-2);padding-inline-start:var(--agy-space-2)}
.agy-tool-chev{display:inline-flex;flex:none;color:var(--agy-text-3);transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-tool-error{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-3);border:1px solid var(--agy-danger-border);border-radius:var(--agy-radius-sm);background:var(--agy-danger-bg);color:var(--agy-danger-fg);font-size:var(--agy-fs-sm);line-height:17px}
.agy-tool-error-hint{font-weight:700}
.agy-tool-error-advice{line-height:17px}
.agy-tool-raw-toggle{cursor:pointer;font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2);padding:2px 0;overflow-wrap:anywhere}
.agy-tool-raw-toggle:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-tool-raw[open] .agy-tool-raw-toggle{margin-bottom:var(--agy-space-1)}

/* shared status view, skeletons and animations */
.agy-status{justify-content:flex-start}
.agy-status-view{display:flex;align-items:flex-start;gap:var(--agy-space-3);box-sizing:border-box;padding:var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-status-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:var(--agy-radius-md);background:var(--agy-brand-soft-bg);color:var(--agy-brand);font-size:var(--agy-fs-base);font-weight:700;line-height:1}
.agy-status[data-tone="danger"] .agy-status-icon{background:var(--agy-danger-bg);color:var(--agy-danger-fg)}
.agy-status[data-tone="warn"] .agy-status-icon{background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-status[data-tone="brand"] .agy-status-icon{background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-status-copy{display:flex;flex-direction:column;gap:var(--agy-space-1);flex:1 1 auto;min-width:0}
.agy-status-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-md);font-weight:700;line-height:20px;letter-spacing:-.01em;color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-status-desc{font-size:var(--agy-fs-sm);line-height:var(--agy-lh-base);color:var(--agy-text-2);overflow-wrap:anywhere}
.agy-status-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;margin-top:var(--agy-space-1)}
.agy-status-count{font-size:var(--agy-fs-sm);color:var(--agy-text-2);font-variant-numeric:tabular-nums}
.agy-skeleton{display:flex;flex-direction:column;gap:var(--agy-space-2);margin-top:var(--agy-space-2)}
.agy-skeleton-bar{display:block;height:10px;border-radius:var(--agy-radius-pill);background:var(--agy-bg-3);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-skeleton-bar[data-span="2"]{width:82%}
.agy-skeleton-bar[data-span="3"]{width:56%}
@keyframes agy-pulse{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes agy-fade-in{from{opacity:0}to{opacity:1}}
@keyframes agy-rise-in{from{opacity:0;transform:translateY(6px) scale(.992)}to{opacity:1;transform:none}}

/* ===== orchestration panel ===== */
/* The panel owns its scrollport: the host pane clips overflow, and top:0 must
   stick the margin box (zero top padding, zero top margin on the sticky block). */
.agy-orch{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;height:100%;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;gap:var(--agy-space-4);padding:0 16px 24px;background:var(--agy-bg-2);font-family:var(--agy-font-sans);font-size:var(--agy-fs-base);line-height:var(--agy-lh-base);color:var(--agy-text-1);container-type:inline-size;container-name:agy-orch}
.agy-orch>*{flex:none}
.agy-orch-status{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;height:100%;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:var(--agy-space-5) var(--agy-space-4);background:var(--agy-bg-2);font-family:var(--agy-font-sans);font-size:var(--agy-fs-base);line-height:18px;color:var(--agy-text-2)}
.agy-orch-head{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-lg);line-height:var(--agy-lh-tight);font-weight:700;letter-spacing:-.02em;color:var(--agy-text-1)}
.agy-orch-mode{padding:2px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-brand);background:var(--agy-brand-soft-bg);border:1px solid var(--agy-brand-soft-border)}
.agy-orch-inactive-note{margin:0;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);color:var(--agy-text-3);font-size:var(--agy-fs-sm);line-height:18px}
.agy-orch-live{width:8px;height:8px;border-radius:50%;flex:none;background:var(--agy-border-1)}
.agy-orch-live[data-live="true"]{background:var(--agy-success-fg);box-shadow:0 0 0 3px color-mix(in srgb,var(--agy-success-fg) 22%,transparent);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-orch-meta{font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-3);font-variant-numeric:tabular-nums}
.agy-orch-derived{font-size:var(--agy-fs-2xs);color:var(--agy-text-3);border:1px dashed var(--agy-border-1);border-radius:var(--agy-radius-pill);padding:1px var(--agy-space-2)}
.agy-orch-sec{display:flex;flex-direction:column;gap:var(--agy-space-2);min-width:0}
.agy-orch-panel-sec{padding:var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-orch-sec-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap;row-gap:2px}
.agy-orch-sec-toggle{display:flex;align-items:center;gap:var(--agy-space-2);flex:1 1 auto;flex-wrap:wrap;row-gap:2px;min-width:0;padding:2px 0;border:none;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-sec-toggle:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-orch-sec-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;border-radius:var(--agy-radius-xs);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-orch-sec-title{font-size:var(--agy-fs-base);font-weight:700;letter-spacing:.01em;color:var(--agy-text-1)}
.agy-orch-sec-hint{font-size:var(--agy-fs-xs);color:var(--agy-text-3)}
.agy-orch-sec-count{flex:none;padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);background:var(--agy-brand-soft-bg);color:var(--agy-brand);font-size:var(--agy-fs-2xs);font-weight:700;line-height:16px;font-variant-numeric:tabular-nums}
.agy-orch-sec-body{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-sub{font-size:var(--agy-fs-sm);line-height:var(--agy-lh-base);color:var(--agy-text-3)}
.agy-orch-seats{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-seat{display:flex;align-items:center;gap:var(--agy-space-2);width:100%;box-sizing:border-box;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2);color:inherit;font:inherit;font-size:var(--agy-fs-sm);text-align:left;cursor:pointer;flex-wrap:wrap;row-gap:2px;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-seat:hover{background:var(--agy-bg-1);border-color:var(--agy-brand-soft-border);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-orch-seat:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-orch-seat[data-enabled="false"]{opacity:.55}
.agy-orch-seat[data-enabled="false"] .agy-orch-seat-model{text-decoration:line-through}
.agy-orch-seat[data-live="true"]{border-color:var(--agy-success-border);background:var(--agy-success-bg)}
.agy-orch-seat-label{flex:0 0 auto;min-width:0;max-width:100%;width:34px;font-weight:700;color:var(--agy-text-2)}
.agy-orch-seat-model{flex:1 1 8em;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);overflow-wrap:anywhere}
.agy-orch-effort{flex:0 0 auto;max-width:100%;padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);border:1px solid var(--agy-border-1);color:var(--agy-text-2);overflow-wrap:anywhere;background:var(--agy-bg-1)}
.agy-orch-src{flex:0 0 auto;max-width:100%;font-size:var(--agy-fs-2xs);color:var(--agy-text-3);overflow-wrap:anywhere}
.agy-orch-src[data-src="session"]{color:var(--agy-brand);font-weight:600}
.agy-orch-gate{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-inline-start:3px solid var(--agy-border-1);border-radius:var(--agy-radius-md);background:var(--agy-bg-2)}
.agy-orch-gate[data-state="fail"]{border-color:var(--agy-danger-border);border-inline-start-color:var(--agy-danger-fg);background:color-mix(in srgb,var(--agy-danger-bg) 55%,var(--agy-bg-1))}
.agy-orch-gate[data-state="stale"],.agy-orch-gate[data-state="dirty"],.agy-orch-gate[data-state="stalled"]{border-color:var(--agy-warning-border);border-inline-start-color:var(--agy-warning-fg);background:color-mix(in srgb,var(--agy-warning-bg) 48%,var(--agy-bg-1))}
.agy-orch-gate[data-state="reviewing"]{border-color:var(--agy-info-border);border-inline-start-color:var(--agy-info-fg);background:color-mix(in srgb,var(--agy-info-bg) 60%,var(--agy-bg-1))}
.agy-orch-gate[data-state="accepted"],.agy-orch-gate[data-state="clean"]{border-color:var(--agy-success-border);border-inline-start-color:var(--agy-success-fg);background:color-mix(in srgb,var(--agy-success-bg) 50%,var(--agy-bg-1))}
.agy-orch-gate-head{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-gate-state{font-weight:700;font-size:var(--agy-fs-base)}
.agy-orch-gate[data-state="clean"] .agy-orch-gate-state,.agy-orch-gate[data-state="accepted"] .agy-orch-gate-state{color:var(--agy-success-fg)}
.agy-orch-gate[data-state="fail"] .agy-orch-gate-state{color:var(--agy-danger-fg)}
.agy-orch-gate[data-state="stale"] .agy-orch-gate-state,.agy-orch-gate[data-state="dirty"] .agy-orch-gate-state,.agy-orch-gate[data-state="stalled"] .agy-orch-gate-state{color:var(--agy-warning-fg)}
.agy-orch-gate[data-state="reviewing"] .agy-orch-gate-state{color:var(--agy-info-fg)}
.agy-orch-activity{display:flex;align-items:baseline;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-brand-soft-border);border-radius:var(--agy-radius-md);background:var(--agy-bg-brand);font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-activity-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--agy-brand-bright);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-orch-activity-label{flex:none;color:var(--agy-text-2);font-weight:600}
.agy-orch-activity-text{flex:1 1 auto;min-width:0;word-break:break-word;color:var(--agy-text-1)}
.agy-orch-controls{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-control-danger{color:var(--agy-danger-fg);border-color:var(--agy-danger-border);background:transparent}
.agy-orch-control-danger:hover:not(:disabled){background:var(--agy-danger-bg);border-color:var(--agy-danger-fg);color:var(--agy-danger-fg)}
.agy-orch-reason{height:28px;flex:1 1 120px;min-width:0;max-width:100%;box-sizing:border-box;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-input);background:var(--agy-bg-1);color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-sm)}
.agy-orch-control-error{font-size:var(--agy-fs-xs);color:var(--agy-danger-fg)}
.agy-orch-repo-policy[data-status="trusted"] .agy-orch-repo-policy-text{color:var(--agy-success-fg)}
.agy-orch-repo-policy[data-status="degraded"] .agy-orch-repo-policy-text,.agy-orch-repo-policy[data-status="invalid"] .agy-orch-repo-policy-text{color:var(--agy-warning-fg)}
.agy-orch-fact{font-size:var(--agy-fs-xs);padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);border:1px solid var(--agy-border-1);color:var(--agy-text-2);background:var(--agy-bg-1);max-width:100%;overflow-wrap:anywhere}
.agy-orch-finding{display:flex;gap:var(--agy-space-2);padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-2);font-size:var(--agy-fs-sm);line-height:17px}
.agy-orch-sev{flex:none;align-self:flex-start;padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.agy-orch-finding-text{flex:1 1 auto;min-width:0;word-break:break-word}
.agy-orch-copy{flex:none;align-self:flex-start;color:var(--agy-text-3)}
.agy-orch-finding-loc{font-family:var(--agy-mono);color:var(--agy-text-3)}
.agy-orch-findings{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-review{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-review-head{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-verdict{padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);font-weight:700}
.agy-orch-review-summary{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-text-2)}
.agy-orch-trail{display:flex;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-trail-chip{padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);border:1px solid var(--agy-border-1);background:var(--agy-bg-1);color:inherit;font:inherit;font-size:var(--agy-fs-xs);cursor:pointer}
.agy-orch-trail-chip[data-active="true"]{border-color:var(--agy-brand-soft-border);color:var(--agy-brand);background:var(--agy-brand-soft-bg)}
.agy-orch-trail-chip[data-verdict="fail"]{border-color:var(--agy-danger-border)}
.agy-orch-trail-chip[data-verdict="stale"],.agy-orch-trail-chip[data-verdict="partial"]{border-color:var(--agy-warning-border)}
.agy-orch-plan{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-plan-trail{display:flex;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-evolution{flex:none;align-self:flex-start;padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);border:1px solid var(--agy-border-1);color:var(--agy-text-2)}
.agy-orch-evolution[data-evolution="new"]{color:var(--agy-brand);border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg)}
.agy-orch-plan-meta{font-size:var(--agy-fs-xs);color:var(--agy-text-3)}
.agy-orch-plan-text{margin:0;padding:var(--agy-space-3);max-height:180px;overflow:auto;border-radius:var(--agy-radius-md);background:var(--agy-bg-2);border:1px solid var(--agy-border-2);font-size:var(--agy-fs-sm);line-height:19px;word-break:break-word;min-width:0}
.agy-orch-plan-text.agy-md-source{font-family:var(--agy-mono);line-height:18px;white-space:pre-wrap}
.agy-orch-plan[data-open="true"] .agy-orch-plan-text{max-height:60vh}
.agy-orch-link{align-self:flex-start;padding:0;border:none;background:transparent;color:var(--agy-brand);font:inherit;font-size:var(--agy-fs-sm);font-weight:600;cursor:pointer;transition:color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-link:hover{color:var(--agy-brand-bright)}
.agy-orch-link:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-orch-calls{display:flex;flex-direction:column}
.agy-orch-call{display:flex;flex-direction:column;min-width:0}
.agy-orch-call+.agy-orch-call{border-top:1px solid var(--agy-border-2)}
.agy-orch-call-head{display:flex;align-items:center;flex-wrap:nowrap;gap:var(--agy-space-2);min-width:0;padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs);font-size:var(--agy-fs-sm);transition:background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-call-head[role="button"]{cursor:pointer}
.agy-orch-call-head[role="button"]:hover,.agy-orch-call[data-open="true"]>.agy-orch-call-head{background:var(--agy-bg-2)}
.agy-orch-call-index{flex:none;min-width:18px;text-align:right;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-call-tier{flex:none;display:inline-flex;align-items:center;height:16px;padding:0 var(--agy-space-1);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);font-weight:700;font-size:var(--agy-fs-2xs);line-height:1;letter-spacing:.02em;text-transform:uppercase;color:var(--agy-text-2)}
.agy-orch-call-tier[data-tier="plan"],.agy-orch-call-tier[data-tier="review"]{color:var(--agy-info-fg)}
.agy-orch-call .agy-orch-fact{flex:none}
.agy-orch-call-model{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-orch-call-metrics{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-call-metric[data-hit="true"]{color:var(--agy-success-fg);font-weight:600}
.agy-orch-call-head:focus-visible{outline:var(--agy-focus-ring);outline-offset:-1px}
.agy-orch-call-ms{flex:none;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-call-state{flex:none;width:12px;text-align:center;font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-call-state[data-state="error"]{color:var(--agy-danger-fg)}
.agy-orch-call-state[data-state="done"]{color:var(--agy-success-fg)}
.agy-orch-call-state[data-state="running"]{color:var(--agy-brand)}
.agy-orch-call-state[data-state="canceled"]{color:var(--agy-text-3)}
.agy-orch-call[data-state="running"] .agy-orch-call-model,.agy-orch-call[data-state="running"] .agy-orch-call-ms{color:var(--agy-brand)}
.agy-orch-call[data-state="error"] .agy-orch-call-model{color:var(--agy-danger-fg)}
.agy-orch-call-detail{display:flex;flex-direction:column;gap:var(--agy-space-1);margin:0 var(--agy-space-2) var(--agy-space-2);padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2);font-size:var(--agy-fs-xs);line-height:17px;color:var(--agy-text-2);word-break:break-word}
.agy-orch-call-error{margin:0;padding:0;max-height:180px;overflow:auto;border:0;background:transparent;color:var(--agy-danger-fg);font-family:var(--agy-mono);font-size:var(--agy-fs-xs);line-height:16px;white-space:pre-wrap;word-break:break-word}
.agy-orch-budget{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-todos{display:flex;flex-direction:column;gap:2px}
.agy-orch-todo{display:flex;align-items:flex-start;gap:var(--agy-space-2);padding:2px var(--agy-space-1);border-radius:var(--agy-radius-xs);font-size:var(--agy-fs-sm);line-height:16px}
.agy-orch-todo-glyph{flex:none;width:12px;text-align:center;font-size:var(--agy-fs-xs);color:var(--agy-text-3)}
.agy-orch-todo[data-state="in_progress"] .agy-orch-todo-glyph{color:var(--agy-brand)}
.agy-orch-todo[data-state="completed"] .agy-orch-todo-glyph{color:var(--agy-success-fg)}
.agy-orch-todo[data-state="completed"] .agy-orch-todo-text{color:var(--agy-text-3);text-decoration:line-through}
.agy-orch-todo-text{flex:1 1 auto;min-width:0;word-break:break-word}
.agy-orch-steps{display:flex;flex-direction:column}
.agy-orch-step-item{min-width:0}
.agy-orch-step-item+.agy-orch-step-item{border-top:1px solid var(--agy-border-2)}
.agy-orch-step{display:flex;align-items:center;flex-wrap:nowrap;gap:var(--agy-space-2);min-width:0;padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs);font-size:var(--agy-fs-sm);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-step:hover,.agy-orch-step-item[data-open="true"]>.agy-orch-step{background:var(--agy-bg-2)}
.agy-orch-step:focus-visible{outline:var(--agy-focus-ring);outline-offset:-1px}
.agy-orch-step-index{flex:none;min-width:18px;text-align:right;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-step-role{flex:none;display:inline-flex;align-items:center;height:16px;padding:0 var(--agy-space-1);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);color:var(--agy-text-2);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;letter-spacing:.02em}
.agy-orch-step-tool{flex:none;max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);font-weight:700;font-size:var(--agy-fs-xs);color:var(--agy-text-1)}
.agy-orch-step-brief{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--agy-text-2);font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-step-detail-inline{color:var(--agy-danger-fg)}
.agy-orch-step-ms{flex:none;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-step-state{flex:none;width:12px;text-align:center;font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-step-state[data-state="done"]{color:var(--agy-success-fg)}
.agy-orch-step-state[data-state="error"]{color:var(--agy-danger-fg)}
.agy-orch-step-state[data-state="running"]{color:var(--agy-brand)}
.agy-orch-step-state[data-state="canceled"]{color:var(--agy-text-3)}
.agy-orch-step[data-state="ACTIVE"] .agy-orch-step-tool,.agy-orch-step[data-state="ACTIVE"] .agy-orch-step-ms{color:var(--agy-brand)}
.agy-orch-step[data-state="ERROR"] .agy-orch-step-tool{color:var(--agy-danger-fg)}
.agy-orch-step[data-state="CANCELED"] .agy-orch-step-tool,.agy-orch-step[data-state="CANCELED"] .agy-orch-step-brief,.agy-orch-step[data-state="CANCELED"] .agy-orch-step-ms{color:var(--agy-text-3)}
.agy-orch-step-detail{margin:0 var(--agy-space-2) var(--agy-space-2);padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2);font-size:var(--agy-fs-xs);line-height:17px;color:var(--agy-text-2);word-break:break-word}
.agy-orch-step-detail-tool{font-family:var(--agy-mono);font-weight:700;line-height:16px;color:var(--agy-text-1)}
.agy-orch-step-detail-brief{white-space:pre-wrap}
.agy-orch-step-detail-error{color:var(--agy-danger-fg);white-space:pre-wrap}
.agy-orch-step-detail-tool+.agy-orch-step-detail-brief,.agy-orch-step-detail-tool+.agy-orch-step-detail-error,.agy-orch-step-detail-brief+.agy-orch-step-detail-error{margin-top:var(--agy-space-1)}
.agy-orch-empty{display:flex;flex-direction:column;gap:var(--agy-space-3);align-items:flex-start;padding:var(--agy-space-4);border:1px dashed var(--agy-border-1);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);font-size:var(--agy-fs-sm);color:var(--agy-text-2)}
.agy-orch-empty-icon{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border:none;border-radius:var(--agy-radius-md);background:var(--agy-gradient-brand);color:var(--agy-on-brand);box-shadow:0 8px 18px var(--agy-shadow-brand)}
.agy-orch-empty-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-orch-empty-title{font-size:var(--agy-fs-base);font-weight:700;line-height:20px;color:var(--agy-text-1)}
.agy-orch-empty-compact{gap:var(--agy-space-1);border-style:solid}
.agy-orch-foot{display:flex;flex-direction:column;gap:2px;padding-top:var(--agy-space-3);border-top:1px solid var(--agy-border-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-orch-foot-meta{font-family:var(--agy-mono);letter-spacing:.04em}
.agy-orch-settings{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-3);flex-wrap:wrap;margin-top:var(--agy-space-3);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-bg-2)}
.agy-orch-settings-text{display:flex;flex-direction:column;gap:2px;min-width:0}

/* v1.2.1 panel sections: sticky top, summary, gate details, findings, timeline */
.agy-orch-top{position:sticky;top:0;z-index:3;display:flex;flex-direction:column;gap:var(--agy-space-2);margin:0 -16px;padding:14px 16px 0;border-bottom:1px solid var(--agy-border-2);background:var(--agy-bg-2)}
.agy-orch-summary{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-orch-summary-row{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap;font-size:var(--agy-fs-sm);color:var(--agy-text-2)}
.agy-orch-summary-run{display:inline-flex;align-items:center;gap:var(--agy-space-1);font-weight:700;color:var(--agy-text-2);min-width:0;max-width:100%;overflow-wrap:anywhere}
.agy-orch-summary-run[data-live="true"]{color:var(--agy-success-fg)}
.agy-orch-summary-gate{padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-weight:600;min-width:0;max-width:100%;overflow-wrap:anywhere}
.agy-orch-summary-gate[data-state="reviewing"]{color:var(--agy-info-fg);background:var(--agy-info-bg)}
.agy-orch-summary-gate[data-state="fail"]{color:var(--agy-danger-fg);background:var(--agy-danger-bg)}
.agy-orch-summary-gate[data-state="dirty"],.agy-orch-summary-gate[data-state="stalled"],.agy-orch-summary-gate[data-state="stale"]{color:var(--agy-warning-fg);background:var(--agy-warning-bg)}
.agy-orch-summary-gate[data-state="clean"],.agy-orch-summary-gate[data-state="accepted"]{color:var(--agy-success-fg);background:var(--agy-success-bg)}
.agy-orch-summary-usage{color:var(--agy-text-3);font-variant-numeric:tabular-nums;min-width:0;max-width:100%;overflow-wrap:anywhere}
.agy-orch-summary-cost{margin:0;font-size:var(--agy-fs-sm)}
.agy-orch-showall{align-self:flex-start;padding:2px var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-sm);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-showall:hover{background:var(--agy-bg-3);border-color:var(--agy-border-strong)}
.agy-orch-showall:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-orch-gate-next{display:flex;flex-direction:column;gap:2px;padding:var(--agy-space-2) var(--agy-space-3);border-radius:var(--agy-radius-sm);background:var(--agy-bg-1);border:1px solid var(--agy-border-2)}
.agy-orch-gate-next-title{font-size:var(--agy-fs-base);font-weight:700;color:var(--agy-text-1)}
.agy-orch-gate-next-advice{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-text-2)}
.agy-orch-gate[data-state="fail"] .agy-orch-gate-next-title{color:var(--agy-danger-fg)}
.agy-orch-gate[data-state="stalled"] .agy-orch-gate-next-title,.agy-orch-gate[data-state="dirty"] .agy-orch-gate-next-title,.agy-orch-gate[data-state="stale"] .agy-orch-gate-next-title{color:var(--agy-warning-fg)}
.agy-orch-gate[data-state="clean"] .agy-orch-gate-next-title,.agy-orch-gate[data-state="accepted"] .agy-orch-gate-next-title{color:var(--agy-success-fg)}
.agy-orch-gate[data-state="reviewing"] .agy-orch-gate-next-title{color:var(--agy-info-fg)}
.agy-orch-gate-dirs-toggle{align-self:flex-start;display:inline-flex;align-items:center;gap:var(--agy-space-1)}
.agy-orch-gate-dirs{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-orch-gate-viewrow{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap;min-width:0}
.agy-orch-gate-viewrow .agy-orch-gate-dirs-toggle{align-self:center}
.agy-orch-gate-viewtabs{display:inline-flex;align-items:center;flex-wrap:wrap;gap:2px;max-width:100%;padding:2px;border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);border:1px solid var(--agy-border-2)}
.agy-orch-gate-viewtab{padding:2px var(--agy-space-2);border:1px solid transparent;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-2xs);font-weight:600;line-height:16px;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-gate-viewtab:hover:not(:disabled){background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-orch-gate-viewtab[aria-pressed="true"]{background:var(--agy-brand-soft-bg);border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-orch-gate-viewtab:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-orch-gate-viewtab:disabled{opacity:.55;cursor:not-allowed}
.agy-orch-gate-dir-list,.agy-orch-gate-file-list{display:flex;flex-direction:column;gap:2px;margin-top:var(--agy-space-1);min-width:0}
.agy-orch-gate-dir{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;row-gap:2px;min-width:0;padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);border:1px solid var(--agy-border-2);font-size:var(--agy-fs-sm)}
.agy-orch-gate-file{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;row-gap:2px;min-width:0;padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);border:1px solid var(--agy-border-2);font-size:var(--agy-fs-sm)}
.agy-orch-gate-dir-state{flex:none;font-weight:700;color:var(--agy-text-2)}
.agy-orch-gate-dir[data-state="fail"] .agy-orch-gate-dir-state{color:var(--agy-danger-fg)}
.agy-orch-gate-dir[data-state="dirty"] .agy-orch-gate-dir-state,.agy-orch-gate-dir[data-state="stale"] .agy-orch-gate-dir-state{color:var(--agy-warning-fg)}
.agy-orch-gate-dir[data-state="clean"] .agy-orch-gate-dir-state{color:var(--agy-success-fg)}
.agy-orch-gate-dir-path,.agy-orch-gate-file-path{flex:1 1 8em;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-3);overflow-wrap:anywhere;text-align:left}
.agy-orch-gate-file-open{align-self:auto;font-weight:600;color:var(--agy-brand);cursor:pointer}
.agy-orch-gate-file-open:hover{color:var(--agy-brand-bright);text-decoration:underline}
.agy-orch-gate-file[data-fileless="true"] .agy-orch-gate-file-path{font-family:inherit;color:var(--agy-text-2)}
.agy-orch-gate-dir-meta,.agy-orch-gate-file-meta{flex:0 1 auto;min-width:0;font-size:var(--agy-fs-2xs);color:var(--agy-text-3);overflow-wrap:anywhere}
.agy-orch-accept-confirm{display:inline-flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-filters{display:flex;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-filter-chip{display:inline-flex;align-items:center;gap:var(--agy-space-1);padding:1px var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-xs);line-height:18px;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-filter-chip:hover{background:var(--agy-bg-3)}
.agy-orch-filter-chip[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);color:var(--agy-brand);background:var(--agy-brand-soft-bg);font-weight:600}
.agy-orch-filter-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-orch-finding-group{display:flex;flex-direction:column;gap:var(--agy-space-1)}
.agy-orch-finding-group-title{font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-orch-finding-main{display:flex;flex-direction:column;gap:2px;flex:1 1 auto;min-width:0}
.agy-orch-finding-text-clamped{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.agy-orch-finding-toggle{align-self:flex-start;font-size:var(--agy-fs-xs)}
.agy-orch-finding-loc-link{padding:0;border:none;background:transparent;font:inherit;cursor:pointer;text-decoration:underline;text-decoration-style:dotted}
.agy-orch-finding-loc-link:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-orch-timeline{display:flex;align-items:center;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-timeline-chip{display:inline-flex;align-items:center;gap:var(--agy-space-1);padding:1px var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-xs);line-height:16px;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-timeline-chip:hover{background:var(--agy-bg-3)}
.agy-orch-timeline-chip[data-active="true"]{border-color:var(--agy-brand-soft-border);color:var(--agy-brand);background:var(--agy-brand-soft-bg)}
.agy-orch-timeline-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-orch-timeline-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--agy-text-3)}
.agy-orch-timeline-chip[data-verdict="pass"] .agy-orch-timeline-dot{background:var(--agy-success-fg)}
.agy-orch-timeline-chip[data-verdict="notes"] .agy-orch-timeline-dot,.agy-orch-timeline-chip[data-verdict="stale"] .agy-orch-timeline-dot,.agy-orch-timeline-chip[data-verdict="partial"] .agy-orch-timeline-dot{background:var(--agy-warning-fg)}
.agy-orch-timeline-chip[data-verdict="fail"] .agy-orch-timeline-dot{background:var(--agy-danger-fg)}
.agy-orch-timeline-label{min-width:0;overflow-wrap:anywhere}
.agy-orch-timeline-verdict{font-weight:700}
.agy-orch-timeline-chip[data-verdict="pass"] .agy-orch-timeline-verdict{color:var(--agy-success-fg)}
.agy-orch-timeline-chip[data-verdict="fail"] .agy-orch-timeline-verdict{color:var(--agy-danger-fg)}
.agy-orch-timeline-chip[data-verdict="notes"] .agy-orch-timeline-verdict,.agy-orch-timeline-chip[data-verdict="stale"] .agy-orch-timeline-verdict,.agy-orch-timeline-chip[data-verdict="partial"] .agy-orch-timeline-verdict{color:var(--agy-warning-fg)}

/* v1.2.2 capsule / entry states */
.agy-pill-dots{display:inline-flex;align-items:center;gap:3px;flex:none}
.agy-pill-dot[data-kind="override"]{background:var(--agy-brand-bright)}
.agy-pill-dot-live{background:var(--agy-success-fg);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-pill-dot-gate{background:var(--agy-warning-fg)}
.agy-pill[data-live="true"]{border-color:var(--agy-success-border)}
.agy-pill[data-gate="true"]{border-color:var(--agy-warning-border)}
.agy-pill[data-placement]{max-width:260px}
.agy-pill[data-placement] .agy-pill-model{max-width:130px}
.agy-orch-entry-count{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 var(--agy-space-1);border-radius:var(--agy-radius-pill);background:var(--agy-warning-bg);color:var(--agy-warning-fg);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;flex:none}

/* v1.2.2 command menu & narrow sidebar */
.agy-orch-sec-title,.agy-orch-sec-hint,.agy-orch-sub,.agy-orch-summary-row,.agy-orch-gate-next-title,.agy-orch-gate-next-advice,.agy-orch-repo-policy-text,.agy-orch-repo-policy-warn{min-width:0;overflow-wrap:anywhere}

/* ===== v1.2.3 polish: brand header, overview tiles, tier matrix, status bands ===== */
.agy-matrix{display:flex;flex-direction:column;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1);overflow:hidden}
.agy-matrix-head{display:grid;grid-template-columns:128px minmax(0,1fr) 112px;gap:var(--agy-space-3);align-items:center;padding:var(--agy-space-2) var(--agy-space-4);border-bottom:1px solid var(--agy-border-2);background:var(--agy-bg-2);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;line-height:16px;letter-spacing:.08em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-tier{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-2)}
.agy-tier-row{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3) var(--agy-space-4);border:none;border-radius:0;background:transparent;transition:background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-tier-row:hover{background:var(--agy-bg-2)}
.agy-tier-row+.agy-tier-row{border-top:1px solid var(--agy-border-2)}
.agy-tier-line{display:grid;grid-template-columns:128px minmax(0,1fr) 112px;gap:var(--agy-space-3);align-items:start;min-width:0}
.agy-tier-enable{display:flex;align-items:center;gap:var(--agy-space-2);min-width:0;min-height:32px;font-size:var(--agy-fs-base);font-weight:700;color:var(--agy-text-1);cursor:pointer}
.agy-tier-row[data-enabled="false"] .agy-tier-enable{color:var(--agy-text-3)}
.agy-tier-name{min-width:0;overflow-wrap:anywhere}
.agy-tier-model-field,.agy-tier-effort-field{min-width:0}
.agy-tier-status{display:flex;flex-wrap:wrap;align-items:center;gap:var(--agy-space-1) var(--agy-space-3);padding-inline-start:24px}
.agy-tier-status-item{display:inline-flex;min-width:0}
.agy-tier-matrix-hints{display:flex;flex-direction:column;gap:2px}
.agy-preset-chip{height:30px;padding:0 var(--agy-space-3);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-sm)}
.agy-orch-tabs{display:flex;align-items:stretch;gap:var(--agy-space-1);margin:0;min-width:0}
.agy-orch-tab{flex:1 1 0;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:var(--agy-space-1);height:36px;padding:0 var(--agy-space-3);border:none;border-radius:var(--agy-radius-md) var(--agy-radius-md) 0 0;background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-sm);font-weight:600;line-height:18px;cursor:pointer;white-space:nowrap;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-tab:hover{color:var(--agy-text-1);background:var(--agy-brand-soft-2)}
.agy-orch-tab[aria-selected="true"]{color:var(--agy-brand);background:var(--agy-brand-soft-bg);font-weight:700}
.agy-orch-tab:focus-visible{outline:var(--agy-focus-ring);outline-offset:-2px;border-radius:var(--agy-radius-xs)}
.agy-orch-tab-label{min-width:0;overflow:hidden;text-overflow:ellipsis}
.agy-orch-tab-badge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 var(--agy-space-1);border-radius:var(--agy-radius-pill);background:var(--agy-brand-fill);color:var(--agy-on-brand);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;flex:none}
.agy-orch-tab-badge[data-tone="danger"]{background:var(--agy-danger-fg);color:var(--agy-bg-1)}
.agy-orch-tab-live{width:6px;height:6px;border-radius:50%;background:var(--agy-success-fg);flex:none;animation:agy-pulse 1.4s ease-in-out infinite}
.agy-orch-tabpanel{display:flex;flex-direction:column;gap:var(--agy-space-4);min-width:0}
.agy-orch-tabpanel[hidden]{display:none!important}
.agy-orch-conclusion-grid,.agy-orch-config-grid{display:flex;flex-direction:column;gap:var(--agy-space-4);min-width:0}
.agy-orch-col-main,.agy-orch-col-side{display:flex;flex-direction:column;gap:var(--agy-space-4);min-width:0}
.agy-orch-usage-card{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--agy-space-1) var(--agy-space-3);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);font-size:var(--agy-fs-sm);line-height:18px;box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-orch-usage-title{font-weight:700;color:var(--agy-text-1)}
.agy-orch-usage-bit{color:var(--agy-text-2);font-variant-numeric:tabular-nums}
.agy-orch-plan-progress{display:flex;flex-direction:column;gap:var(--agy-space-3)}
.agy-orch-dag{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);min-width:0}
.agy-orch-dag-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-dag-title-row{display:flex;align-items:center;flex-wrap:wrap;gap:var(--agy-space-2);min-width:0}
.agy-orch-dag-title{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-1)}
.agy-orch-dag-status,.agy-orch-dag-node-status,.agy-orch-dag-review-verdict{display:inline-flex;align-items:center;padding:1px 6px;border-radius:var(--agy-radius-pill);border:1px solid var(--agy-border-2);background:var(--agy-bg-2);font-size:var(--agy-fs-2xs);font-weight:700;line-height:16px;white-space:nowrap}
.agy-orch-dag-status[data-status="completed"],.agy-orch-dag-node[data-status="completed"] .agy-orch-dag-node-status,.agy-orch-dag-review[data-verdict="pass"] .agy-orch-dag-review-verdict{color:var(--agy-success-fg);border-color:var(--agy-success-fg)}
.agy-orch-dag-status[data-status="failed"],.agy-orch-dag-status[data-status="cancelled"],.agy-orch-dag-node[data-status="failed"] .agy-orch-dag-node-status,.agy-orch-dag-node[data-status="review_failed"] .agy-orch-dag-node-status,.agy-orch-dag-node[data-status="blocked"] .agy-orch-dag-node-status,.agy-orch-dag-review[data-verdict="fail"] .agy-orch-dag-review-verdict{color:var(--agy-danger-fg);border-color:var(--agy-danger-fg)}
.agy-orch-dag-meta,.agy-orch-dag-hint,.agy-orch-dag-node-meta,.agy-orch-dag-node-agent,.agy-orch-dag-node-summary,.agy-orch-dag-review-summary{font-size:var(--agy-fs-xs);color:var(--agy-text-3);min-width:0;overflow-wrap:anywhere}
.agy-orch-dag-hint{line-height:16px}
.agy-orch-dag-cost{display:flex;flex-wrap:wrap;gap:var(--agy-space-2);font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-orch-dag-cost[data-budget="warn"]{color:var(--agy-warning-fg)}
.agy-orch-dag-error{font-size:var(--agy-fs-xs);color:var(--agy-danger-fg);overflow-wrap:anywhere}
.agy-orch-dag-warnings{display:flex;flex-direction:column;gap:2px;font-size:var(--agy-fs-xs);color:var(--agy-warning-fg)}
.agy-orch-dag-layers{display:flex;flex-direction:column;gap:var(--agy-space-2);min-width:0}
.agy-orch-dag-layer{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-orch-dag-layer-label{font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-orch-dag-nodes{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:var(--agy-space-2);min-width:0}
.agy-orch-dag-node{display:flex;flex-direction:column;gap:4px;min-width:0;padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2)}
.agy-orch-dag-node-head{display:flex;align-items:center;flex-wrap:wrap;gap:var(--agy-space-1);min-width:0}
.agy-orch-dag-node-glyph{flex:none;width:12px;text-align:center;color:var(--agy-text-3)}
.agy-orch-dag-node[data-status="completed"] .agy-orch-dag-node-glyph{color:var(--agy-success-fg)}
.agy-orch-dag-node[data-status="running"] .agy-orch-dag-node-glyph,.agy-orch-dag-node[data-status="reviewing"] .agy-orch-dag-node-glyph{color:var(--agy-brand)}
.agy-orch-dag-node[data-status="failed"] .agy-orch-dag-node-glyph,.agy-orch-dag-node[data-status="review_failed"] .agy-orch-dag-node-glyph,.agy-orch-dag-node[data-status="blocked"] .agy-orch-dag-node-glyph{color:var(--agy-danger-fg)}
.agy-orch-dag-node-id{font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-orch-dag-node-title{font-size:var(--agy-fs-sm);font-weight:600;color:var(--agy-text-1);min-width:0;overflow-wrap:anywhere}
.agy-orch-dag-review{display:flex;flex-wrap:wrap;align-items:center;gap:var(--agy-space-1);min-width:0}
.agy-orch-dag-review-label{font-size:var(--agy-fs-2xs);font-weight:700;color:var(--agy-text-3)}
.agy-orch-dag-node-summary{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.agy-orch-dag-node-error{font-size:var(--agy-fs-xs);color:var(--agy-danger-fg);overflow-wrap:anywhere}
.agy-orch-dag-integration{display:flex;flex-direction:column;gap:4px;padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2)}
.agy-orch-dag-block-title{font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-orch-todo-progress{display:flex;flex-direction:column;gap:var(--agy-space-1)}
.agy-orch-todo-progress-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--agy-space-2)}
.agy-orch-progressbar{height:8px;border-radius:var(--agy-radius-pill);background:var(--agy-bg-3);overflow:hidden}
.agy-orch-progressbar-fill{display:block;height:100%;border-radius:inherit;background:var(--agy-gradient-brand)}
.agy-orch-plan-details{min-width:0}
.agy-orch-plan-summary{display:flex;align-items:center;gap:var(--agy-space-2);min-width:0;padding:var(--agy-space-1) 0;list-style:none;cursor:pointer;font-size:var(--agy-fs-sm);font-weight:700;line-height:18px;color:var(--agy-text-2);user-select:none}
.agy-orch-plan-summary::-webkit-details-marker{display:none}
.agy-orch-plan-summary:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-orch-plan-summary-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;color:var(--agy-text-3);transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-plan-details[open] .agy-orch-plan-summary-chev{transform:rotate(90deg)}
.agy-orch-plan-summary-title{min-width:0;overflow-wrap:anywhere}
.agy-orch-plan-details-body{display:flex;flex-direction:column;gap:var(--agy-space-2);padding-top:var(--agy-space-1)}
.agy-orch-gate-unresolved{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-gate-review-link{font-size:var(--agy-fs-sm);font-weight:700}
.agy-orch-tab,.agy-orch-gate-review-link,.agy-orch-plan-summary{transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-tab-chip{display:inline-flex;align-items:center;gap:var(--agy-space-1);font-size:var(--agy-fs-sm)}

/* ===== responsive: settings container, dialog and panel container queries ===== */
@container agy-settings (max-width: 560px) {
.agy-matrix-head{display:none}
.agy-tier-line{grid-template-columns:minmax(0,1fr) 98px;gap:var(--agy-space-2);align-items:start}
.agy-tier-enable{grid-column:1/-1}
.agy-tier-status{padding-inline-start:0}
.agy-tier-effort-field .agy-select,.agy-tier-model-field .agy-input{height:36px}
.agy-group-summary{grid-template-columns:minmax(0,1fr)}
.agy-group-head{flex-wrap:wrap}
}
@container agy-settings (max-width: 420px) {
.agy-tier-line{grid-template-columns:minmax(0,1fr)}
.agy-tier-effort-field{grid-column:1}
}
@media (max-width:420px){.agy-metrics{grid-template-columns:minmax(0,1fr)}}
@container agy-quick (max-width: 560px) {
.agy-quick-scene-grid{grid-template-columns:minmax(0,1fr)}
.agy-quick-tier{grid-template-columns:minmax(0,1fr) 92px;row-gap:var(--agy-space-2)}
.agy-quick-tier-label{grid-column:1/-1}
}
@media (max-width:560px){.agy-quick-scene-grid{grid-template-columns:minmax(0,1fr)}.agy-quick-tier{grid-template-columns:minmax(0,1fr) 92px;row-gap:var(--agy-space-2)}.agy-quick-tier-label{grid-column:1/-1}}

@container agy-orch (max-width: 560px) {
.agy-orch-summary-usage{display:none}
}
@container agy-orch (min-width: 720px) {
.agy-orch-conclusion-grid[data-cols="2"]{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);gap:var(--agy-space-4);align-items:start}
.agy-orch-config-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--agy-space-4);align-items:start}
}
@container agy-orch (max-width: 480px) {
.agy-orch{padding:0 12px 20px}
.agy-orch-top{margin:0 -12px;padding:12px 12px 0}
.agy-orch-tab{height:34px;padding:0 var(--agy-space-2);gap:var(--agy-space-1)}
.agy-orch-seat{gap:var(--agy-space-1) var(--agy-space-2);padding:var(--agy-space-1) var(--agy-space-2)}
.agy-orch-seat-label{width:auto}
.agy-orch-seat .agy-orch-effort{margin-left:auto}
.agy-orch-gate{gap:var(--agy-space-1);padding:var(--agy-space-2)}
.agy-orch-reason{flex:1 1 100%;height:30px}
.agy-orch-call-detail{margin:0 var(--agy-space-1) var(--agy-space-2);padding:var(--agy-space-2)}
.agy-orch-gate-dir,.agy-orch-gate-file{padding:2px var(--agy-space-1)}
.agy-orch-plan-text{padding:var(--agy-space-2)}
.agy-orch-panel-sec{padding:var(--agy-space-3)}
}
@container agy-orch (max-width: 360px) {
.agy-orch{padding:0 10px 18px}
.agy-orch-top{margin:0 -10px;padding:10px 10px 0}
.agy-orch-tab{height:32px}
.agy-orch-sec-head{gap:var(--agy-space-1) var(--agy-space-2)}
.agy-orch-seat{align-items:flex-start}
.agy-orch-seat-label{flex:1 1 auto}
.agy-orch-seat-model{order:4;flex:1 1 100%}
.agy-orch-call-state{margin-left:auto}
.agy-orch-gate-dir-meta,.agy-orch-gate-file-meta{flex:1 1 100%}
.agy-orch-reason{height:32px}
.agy-orch-sec-title{letter-spacing:0}
.agy-orch-summary-cost{max-width:100%;overflow-wrap:anywhere}
.agy-orch-controls{gap:var(--agy-space-1)}
.agy-orch-panel-sec{padding:var(--agy-space-2) var(--agy-space-3)}
}
@container agy-orch (max-width: 280px) {
.agy-orch{padding:0 8px 16px}
.agy-orch-top{margin:0 -8px;padding:8px 8px 0}
.agy-orch-tab{padding:0 var(--agy-space-1);font-size:var(--agy-fs-xs);gap:3px;height:30px}
.agy-orch-seat{padding:var(--agy-space-1)}
.agy-orch-gate{padding:var(--agy-space-2)}
.agy-orch-reason{height:34px}
.agy-orch-fact{padding:0 var(--agy-space-1)}
.agy-orch-gate-next{padding:var(--agy-space-1)}
}

/* ===== motion & accessibility ===== */
@media (prefers-reduced-motion:reduce){
[class^="agy-"],[class*=" agy-"]{animation:none!important;transition:none!important}
}
@media (forced-colors:active){
.agy-chip-on,.agy-pill-on,.agy-orch-seat[data-live="true"],.agy-orch-gate,.agy-scene-card-box[data-active="true"],.agy-orch-tab[aria-selected="true"]{outline:2px solid Highlight;outline-offset:-1px}
.agy-pill-dot,.agy-pill-dot-live,.agy-pill-dot-gate,.agy-tool-live-dot,.agy-orch-live[data-live="true"],.agy-orch-activity-dot,.agy-orch-progressbar-fill,.agy-orch-tab-live{background:Highlight;forced-color-adjust:none}
.agy-tool-verdict,.agy-tool-sev,.agy-orch-sev,.agy-orch-verdict,.agy-orch-summary-gate,.agy-orch-tab-badge,.agy-orch-progressbar{border:1px solid CanvasText}
.agy-btn,.agy-orch-control,.agy-tool-abort,.agy-orch-copy,.agy-input,.agy-select,.agy-textarea,.agy-model-list{border-color:CanvasText}
.agy-doctor-glyph{forced-color-adjust:none}
}
/* ===== UX round: contents rail, actionable scene cards, review tools ===== */
/* Contents-rail interaction adapted from LeiBox Sailing Scroll Contents (Emir Ayaz). */
.agy-card>.agy-hero{position:relative;align-items:flex-start;padding:var(--agy-space-5);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-hero-surface);overflow:hidden}
.agy-card>.agy-hero::after{content:"";position:absolute;inset-block-start:-42px;inset-inline-end:-34px;width:164px;height:164px;border:28px solid var(--agy-brand-soft-bg);border-radius:50%;opacity:.72;pointer-events:none}
.agy-card>.agy-hero>*{position:relative;z-index:1}
.agy-card>.agy-hero .agy-hero-icon{width:50px;height:50px;box-shadow:0 12px 28px var(--agy-shadow-brand)}
.agy-card>.agy-hero .agy-title{font-size:var(--agy-fs-hero);letter-spacing:-.035em}
.agy-hero-copy{gap:var(--agy-space-1)}
.agy-settings-nav{position:sticky;top:0;z-index:5;margin:calc(var(--agy-space-2) * -1) calc(var(--agy-card-pad) * -1) 0;padding:var(--agy-space-2) var(--agy-card-pad);border-block:1px solid var(--agy-border-2);background:var(--agy-nav-surface);backdrop-filter:blur(14px)}
.agy-settings-nav-inner{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2) var(--agy-space-3);flex-wrap:wrap}
.agy-settings-nav-rail{display:flex;align-items:center;gap:2px;flex:1 1 300px;min-width:0;padding:3px;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);overflow-x:auto;scrollbar-width:none}
.agy-settings-nav-rail::-webkit-scrollbar{display:none}
.agy-settings-nav-item{display:inline-flex;align-items:center;gap:var(--agy-space-1);flex:0 0 auto;height:28px;padding:0 var(--agy-space-3);border:1px solid transparent;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);font-weight:600;white-space:nowrap;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-settings-nav-item:hover{background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-settings-nav-item[aria-current="step"]{border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-settings-nav-item:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-settings-nav-meta{display:flex;align-items:center;gap:var(--agy-space-2);flex:0 1 auto;min-width:0;flex-wrap:wrap}
.agy-settings-nav-status{display:inline-flex;align-items:center;gap:var(--agy-space-1);font-size:var(--agy-fs-xs);line-height:16px;font-weight:600;color:var(--agy-text-3);white-space:nowrap}
.agy-settings-nav-status::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--agy-success-fg)}
.agy-settings-nav-status[data-tone="brand"]::before{background:var(--agy-brand-bright);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-settings-nav-status[data-tone="brand"]{color:var(--agy-brand)}
.agy-settings-nav-status[data-tone="danger"]::before{background:var(--agy-danger-fg)}
.agy-settings-nav-status[data-tone="danger"]{color:var(--agy-danger-fg)}
.agy-settings-nav-toggle{height:26px}
.agy-group{scroll-margin-top:96px}
.agy-summary-item{transition:border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-summary-item:hover{border-color:var(--agy-brand-soft-border);box-shadow:0 6px 16px var(--agy-shadow-tint)}
.agy-overview-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;padding-top:var(--agy-space-1)}
.agy-overview-actions .agy-btn{height:30px}
.agy-overview-autosave{margin-inline-start:auto}
.agy-scene-presets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-3);align-items:stretch;margin-top:var(--agy-space-2)}
.agy-preset-card{position:relative;display:flex;flex-direction:column;min-width:0;height:auto;min-height:0;overflow:hidden;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-2);transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-preset-card:has(.agy-preset-chip:hover:not(:disabled)){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);box-shadow:0 4px 12px var(--agy-shadow-tint)}
.agy-preset-card:has(.agy-preset-chip:focus-visible){outline:var(--agy-focus-ring);outline-offset:2px}
.agy-preset-card[data-active="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);box-shadow:0 0 0 2px var(--agy-brand-halo)}
.agy-preset-card[data-disabled="true"]{opacity:.65}
.agy-preset-card[data-disabled="true"] .agy-preset-chip:disabled{opacity:1}
.agy-preset-card .agy-preset-chip{position:static;display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:1px;width:100%;height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;padding:var(--agy-space-2) var(--agy-space-3) var(--agy-space-1)!important;border:none;border-radius:0;background:transparent;color:var(--agy-text-1);font-family:var(--agy-font-display);font-size:var(--agy-fs-md);font-weight:700;line-height:var(--agy-lh-tight);letter-spacing:-.01em;white-space:normal;text-align:left;box-shadow:none;cursor:pointer;transition:color var(--agy-dur-fast) var(--agy-ease)}
.agy-preset-card .agy-preset-chip::before{content:"";position:absolute;inset:0;z-index:1;border-radius:var(--agy-radius-card)}
.agy-preset-card .agy-preset-chip:hover:not(:disabled){background:transparent;color:var(--agy-brand)}
.agy-preset-card .agy-preset-chip[data-active="true"]{color:var(--agy-brand)}
.agy-preset-card .agy-preset-chip:disabled{opacity:.6;cursor:not-allowed}
.agy-preset-card .agy-preset-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:-2px;border-radius:var(--agy-radius-xs)}
.agy-preset-card .agy-preset-chip[data-active="true"]::after{content:none}
.agy-preset-check{position:absolute;inset-block-start:var(--agy-space-2);inset-inline-end:var(--agy-space-3);z-index:2;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border:1px solid var(--agy-border-1);border-radius:50%;background:var(--agy-bg-1);color:var(--agy-on-brand);pointer-events:none}
.agy-preset-check[data-checked="true"]{border-color:var(--agy-brand-bright);background:var(--agy-brand-bright)}
.agy-preset-tagline{font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);font-weight:500;line-height:var(--agy-lh-base);color:var(--agy-text-2)}
.agy-preset-routes{display:flex;flex-direction:column;gap:1px;margin:0 var(--agy-space-3) var(--agy-space-2);padding-top:var(--agy-space-2);border-top:1px dashed var(--agy-border-2);font-family:var(--agy-font-sans);font-size:var(--agy-fs-xs);font-weight:500;line-height:1.5;letter-spacing:0;color:var(--agy-text-3)}
.agy-preset-route{display:flex;align-items:baseline;justify-content:space-between;gap:var(--agy-space-2);min-width:0}
.agy-preset-route-label{flex:none;color:var(--agy-text-2)}
.agy-preset-route-model{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono)}
@container agy-settings (max-width: 640px){
.agy-scene-presets{grid-template-columns:minmax(0,1fr)}
.agy-preset-routes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-2);padding-top:var(--agy-space-1)}
.agy-preset-route{flex-direction:column;align-items:flex-start;gap:0}
.agy-preset-route-model{width:100%}
.agy-settings-nav-rail{flex-wrap:wrap;overflow-x:visible;border-radius:var(--agy-radius-md)}
.agy-settings-nav-item{flex:1 1 auto;justify-content:center}
.agy-settings-nav-meta{flex:1 1 100%;justify-content:space-between}
.agy-overview-autosave{flex:1 1 100%;margin-inline-start:0}
}

/* Tactile press feedback adapted from LeiBox Tactile Push Button (community submission by 少荃). */
.agy-btn-primary{box-shadow:inset 0 1px 0 var(--agy-emboss-highlight),0 8px 18px var(--agy-shadow-brand)}
.agy-btn-primary:active:not(:disabled){transform:translateY(1px) scale(.985);box-shadow:inset 0 2px 5px var(--agy-emboss-shade),0 3px 8px var(--agy-shadow-brand)}
.agy-quick-modal:focus{outline:none}
.agy-quick-save-preview{align-self:stretch}
.agy-quick-diff-line{display:block;width:100%;padding:var(--agy-space-1) var(--agy-space-2);border:1px solid transparent;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-2);font-family:var(--agy-mono);font-size:var(--agy-fs-xs);line-height:16px;text-align:left;cursor:pointer;overflow-wrap:anywhere;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-quick-diff-line:hover{border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-quick-diff-line:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-quick-dirty-count{display:inline-flex;align-items:center;height:22px;padding:0 var(--agy-space-2);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-pill);background:var(--agy-warning-bg);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;color:var(--agy-warning-fg);font-variant-numeric:tabular-nums}
.agy-quick-revert{height:26px}
.agy-quick-foot-actions{gap:var(--agy-space-3)}
.agy-quick-shortcut{font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:500;color:var(--agy-text-3);white-space:nowrap}
@container agy-quick (max-width: 560px){
.agy-quick-shortcut{display:none}
.agy-quick-foot-actions{flex:1 1 100%;justify-content:flex-end}
}

/* Review tools: search, severity chips and copy; process issues-only filter. */
.agy-orch-review-reportrow{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-review-export{height:24px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs)}
.agy-orch-review-export:hover:not(:disabled){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-orch-preflight{color:var(--agy-text-2)}
.agy-orch-redaction{color:var(--agy-warning-fg)}
.agy-orch-preflight-pending{display:flex;flex-direction:column;align-items:flex-start;gap:var(--agy-space-1);flex:1 1 100%;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-md);background:var(--agy-warning-bg)}
.agy-orch-preflight-title{font-weight:600;color:var(--agy-warning-fg)}
.agy-orch-preflight-command{font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-orch-review-tools{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2)}
.agy-orch-review-searchrow{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-review-search-icon{display:inline-flex;align-items:center;justify-content:center;flex:none;margin-inline-start:var(--agy-space-1);color:var(--agy-text-3)}
.agy-orch-review-search{flex:1 1 150px;min-width:0;height:30px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-1);font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm)}
.agy-orch-review-search::placeholder{color:var(--agy-text-3)}
.agy-orch-review-search:focus-visible{outline:none;border-color:var(--agy-brand-bright);box-shadow:0 0 0 3px var(--agy-focus-halo)}
.agy-orch-review-copyall{height:26px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs)}
.agy-orch-review-copyall:hover:not(:disabled){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-orch-sev-filters{display:flex;align-items:center;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-sev-filter{display:inline-flex;align-items:center;height:24px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-sev-filter:hover{border-color:var(--agy-border-strong);color:var(--agy-text-1)}
.agy-orch-sev-filter[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-orch-sev-filter[data-severity="blocker"][aria-pressed="true"],.agy-orch-sev-filter[data-severity="major"][aria-pressed="true"]{border-color:var(--agy-danger-border);background:var(--agy-danger-bg);color:var(--agy-danger-fg)}
.agy-orch-sev-filter[data-severity="minor"][aria-pressed="true"],.agy-orch-sev-filter[data-severity="nit"][aria-pressed="true"]{border-color:var(--agy-warning-border);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-orch-sev-filter:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-orch-review-resultrow{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-review-result{font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);color:var(--agy-text-3);font-variant-numeric:tabular-nums}
.agy-orch-process-bar{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1)}
.agy-orch-process-label{font-size:var(--agy-fs-xs);font-weight:600;color:var(--agy-text-2)}
.agy-orch-process-chips{display:flex;align-items:center;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-process-chip{height:26px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-process-chip:hover{border-color:var(--agy-border-strong);color:var(--agy-text-1)}
.agy-orch-process-chip[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-orch-process-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-orch-config-hero{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-3);flex-wrap:wrap;padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-brand-soft-border);border-radius:var(--agy-radius-panel);background:var(--agy-gradient-soft)}
.agy-orch-config-hero-copy{display:flex;flex-direction:column;gap:2px;flex:1 1 180px;min-width:0}
.agy-orch-config-hero-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-md);font-weight:700;line-height:var(--agy-lh-tight);color:var(--agy-text-1)}
.agy-orch-config-hero-hint{font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-text-2)}
.agy-orch-inactive-note{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-foot{flex-direction:row;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-copy-summary{height:24px;padding:0 var(--agy-space-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-orch-copy-summary:hover:not(:disabled){color:var(--agy-brand)}
@media (forced-colors:active){
.agy-settings-nav-item[aria-current="step"],.agy-preset-chip[data-active="true"],.agy-orch-sev-filter[aria-pressed="true"],.agy-orch-process-chip[aria-pressed="true"],.agy-orch-gate-viewtab[aria-pressed="true"],.agy-md-mode[aria-pressed="true"]{outline:2px solid Highlight;outline-offset:-1px}
}
/* ===== v1.2.5: review fix loop, resolved card, tool actions and copy feedback ===== */
.agy-orch-finding-fix{display:flex;flex-direction:column;gap:2px;margin-top:var(--agy-space-1);padding-top:var(--agy-space-1);border-top:1px dashed var(--agy-border-2);color:var(--agy-text-2);font-size:var(--agy-fs-xs);line-height:16px;overflow-wrap:anywhere}
.agy-orch-finding-fix-label{font-weight:700;color:var(--agy-success-fg)}
.agy-orch-finding-fix-clamped{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.agy-orch-finding-resolved{border-color:var(--agy-success-border);background:color-mix(in srgb,var(--agy-success-bg) 55%,var(--agy-bg-1))}
.agy-orch-resolved{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-2);border:1px solid var(--agy-success-border);border-radius:var(--agy-radius-md);background:color-mix(in srgb,var(--agy-success-bg) 42%,var(--agy-bg-1))}
.agy-orch-resolved-summary{display:flex;align-items:center;gap:var(--agy-space-2);cursor:pointer;font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-success-fg);list-style:none}
.agy-orch-resolved-summary::-webkit-details-marker{display:none}
.agy-orch-resolved-chev{display:inline-flex;transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-resolved[open] .agy-orch-resolved-chev{transform:rotate(90deg)}
.agy-orch-resolved-summary:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-orch-resolved-check{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:var(--agy-success-bg);color:var(--agy-success-fg);border:1px solid var(--agy-success-border)}
.agy-orch-resolved-body{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-resolved-mark{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;border-radius:50%;background:var(--agy-success-bg);color:var(--agy-success-fg);border:1px solid var(--agy-success-border)}
.agy-orch-review-copyfix{height:26px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);color:var(--agy-brand)}
.agy-orch-review-copyfix:hover:not(:disabled){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-tool-head-actions{display:inline-flex;align-items:center;gap:var(--agy-space-1);margin-left:auto;flex:none}
.agy-tool-head-actions .agy-tool-abort{margin-left:0}
.agy-tool-open-panel{display:inline-flex;align-items:center;justify-content:center;gap:var(--agy-space-1);height:28px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-btn);background:var(--agy-bg-1);color:var(--agy-brand);font-family:inherit;font-size:var(--agy-fs-sm);font-weight:600;line-height:1.2;cursor:pointer;white-space:nowrap;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-tool-open-panel:hover:not(:disabled){background:var(--agy-brand-soft-2);border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-tool-open-panel:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-tool-open-panel:disabled{opacity:.55;cursor:not-allowed}
.agy-tool-actions{display:flex;justify-content:flex-end;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-tool-export{height:24px;padding:0 var(--agy-space-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-2)}
.agy-tool-export:hover:not(:disabled){color:var(--agy-brand)}
.agy-tool-copy{height:24px;padding:0 var(--agy-space-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-2)}
.agy-tool-copy:hover:not(:disabled){color:var(--agy-brand)}
/* ===== v1.2.5: shared combobox, policy cards, settings filter, doctor filter and usage bars ===== */
.agy-model-input-row{display:flex;align-items:center;gap:var(--agy-space-1);position:relative;min-width:0}
.agy-model-input-row .agy-input{flex:1 1 auto;min-width:0;padding-inline-end:28px}
.agy-model-clear{position:absolute;inset-inline-end:4px;top:50%;transform:translateY(-50%);display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:1px solid transparent;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-3);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-model-clear:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-model-clear:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-effort-lock{display:inline-block;max-width:100%;height:18px;line-height:16px;padding:0 var(--agy-space-2);border:1px solid var(--agy-info-border);border-radius:var(--agy-radius-pill);background:var(--agy-info-bg);color:var(--agy-info-fg);font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}
.agy-tier-effort-field,.agy-quick-effort-field{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-quick-tier[data-focused="true"]{outline:2px solid var(--agy-brand);outline-offset:2px;border-radius:var(--agy-radius-sm);background:var(--agy-brand-soft-bg)}
.agy-quick-sec-head{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-scope-badge{display:inline-flex;align-items:center;height:18px;padding:0 var(--agy-space-2);border:1px solid var(--agy-info-border);border-radius:var(--agy-radius-pill);background:var(--agy-info-bg);color:var(--agy-info-fg);font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap}
.agy-quick-foot-danger{display:flex;align-items:center;justify-content:flex-start;gap:var(--agy-space-2);flex-wrap:wrap;padding-top:var(--agy-space-1);border-top:1px solid var(--agy-border-2)}
.agy-quick-reset{height:24px}
.agy-quick-switch-global{align-self:flex-start;height:24px;padding:0 var(--agy-space-2);font-size:var(--agy-fs-2xs)}
.agy-orch-confirm{flex-basis:100%;display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-2);border:1px solid var(--agy-danger-border);border-radius:var(--agy-radius-md);background:var(--agy-danger-bg)}
.agy-orch-confirm-text{flex:1 1 200px;color:var(--agy-danger-fg);font-size:var(--agy-fs-xs);line-height:16px}
.agy-policy-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--agy-space-3)}
.agy-policy-grid>.agy-row-label{grid-column:1/-1}
.agy-policy-card{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);min-width:0}
.agy-policy-card-title{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-1)}
.agy-policy-badge{display:inline-flex;align-items:center;padding:1px var(--agy-space-2);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-pill);background:var(--agy-warning-bg);color:var(--agy-warning-fg);font-size:var(--agy-fs-2xs);font-weight:700;white-space:nowrap}
.agy-policy-warn{font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-warning-fg);overflow-wrap:anywhere}
.agy-policy-check-block{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-settings-filter-wrap{position:relative;display:flex;align-items:center;gap:var(--agy-space-1);min-width:150px;flex:1 1 180px;max-width:280px}
.agy-settings-filter-icon{position:absolute;left:var(--agy-space-2);display:inline-flex;color:var(--agy-text-3);pointer-events:none}
.agy-settings-filter{width:100%;height:26px;padding:0 26px 0 24px;border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-1);font-family:inherit;font-size:var(--agy-fs-xs)}
.agy-settings-filter::-webkit-search-cancel-button{-webkit-appearance:none;display:none}
.agy-settings-filter::-webkit-search-decoration{display:none}
.agy-settings-filter:focus-visible{outline:none;border-color:var(--agy-brand-bright);box-shadow:0 0 0 3px var(--agy-focus-halo)}
.agy-settings-filter-clear{position:absolute;right:var(--agy-space-1);display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--agy-text-3);cursor:pointer}
.agy-settings-filter-clear:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-settings-filter-clear:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-settings-filter-count{font-size:var(--agy-fs-2xs);color:var(--agy-text-3);white-space:nowrap}
.agy-filter-empty{padding:var(--agy-space-3);border:1px dashed var(--agy-border-2);border-radius:var(--agy-radius-md);text-align:center}
.agy-group[hidden]{display:none}
.agy-group.agy-filter-hit{border-color:var(--agy-brand-soft-border)}
.agy-field.agy-filter-hit,.agy-check.agy-filter-hit{padding:var(--agy-space-1);border-radius:var(--agy-radius-xs);background:color-mix(in srgb,var(--agy-brand-soft-bg) 60%,var(--agy-bg-1));box-shadow:inset 2px 0 0 var(--agy-brand)}
.agy-doctor-filter{display:inline-flex;align-items:center;height:25px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font-family:inherit;font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap;cursor:pointer}
.agy-doctor-filter:hover{border-color:var(--agy-border-strong);color:var(--agy-text-1)}
.agy-doctor-filter[aria-pressed="true"]{border-color:var(--agy-warning-border);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-doctor-filter:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-doctor-advice-row{display:flex;align-items:flex-start;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-doctor-copy-cmd{height:22px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);color:var(--agy-text-2)}
.agy-doctor-copy-cmd:hover:not(:disabled){border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-usage-bars{display:flex;flex-direction:column;gap:var(--agy-space-2);margin-top:var(--agy-space-2)}
.agy-usage-bar-row{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-usage-bar-head{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-usage-bar-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.agy-usage-bar-pct{font-family:var(--agy-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.agy-usage-bar{height:6px;border-radius:var(--agy-radius-pill);background:var(--agy-bg-3);overflow:hidden}
.agy-usage-bar-fill{display:block;height:100%;border-radius:inherit;background:var(--agy-brand-bright)}
.agy-usage-bar[data-tone="warn"] .agy-usage-bar-fill,.agy-usage-bar[data-tone="over"] .agy-usage-bar-fill{background:var(--agy-warning-fg)}
.agy-usage-bar[data-tone="info"] .agy-usage-bar-fill{background:var(--agy-brand)}
/* ===== v1.2.5: clickable overview tiles, doctor filter state and process usage bars ===== */
.agy-summary-item{appearance:none;font:inherit;color:inherit;text-align:left;cursor:pointer;transition:border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease),background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-summary-item:hover{border-color:var(--agy-brand-soft-border);box-shadow:0 6px 16px var(--agy-shadow-tint)}
.agy-summary-item:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-summary-item[data-tone="ok"]{border-color:var(--agy-success-border)}
.agy-summary-item[data-tone="ok"] .agy-summary-value{color:var(--agy-success-fg)}
.agy-summary-item[data-tone="warning"]{border-color:var(--agy-warning-border);background:color-mix(in srgb,var(--agy-warning-bg) 55%,var(--agy-bg-1))}
.agy-summary-item[data-tone="warning"] .agy-summary-value{color:var(--agy-warning-fg)}
.agy-summary-item[data-tone="danger"]{border-color:var(--agy-danger-border);background:color-mix(in srgb,var(--agy-danger-bg) 55%,var(--agy-bg-1))}
.agy-summary-item[data-tone="danger"] .agy-summary-value{color:var(--agy-danger-fg)}
.agy-summary-item[data-tone="success"]{border-color:var(--agy-success-border)}
.agy-summary-item[data-tone="success"] .agy-summary-value{color:var(--agy-success-fg)}
.agy-doctor-filter-on{border-color:var(--agy-warning-border);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-orch-usage-bars{flex:1 1 100%;margin-top:var(--agy-space-1)}
/* ===== compact density: tighten type, spacing and controls without changing palette tokens ===== */
.agy-card,.agy-overlay,.agy-pill,.agy-orch-pill,.agy-orch,.agy-orch-status,.agy-tool,.agy-orch-settings,.agy-orch-tab-chip,.agy-model-list{
--agy-space-1:3px;
--agy-space-2:6px;
--agy-space-3:9px;
--agy-space-4:12px;
--agy-space-5:15px;
--agy-space-6:18px;
--agy-card-pad:clamp(14px,2vw,18px);
--agy-section-gap:clamp(14px,1.8vw,18px);
--agy-fs-2xs:10px;
--agy-fs-xs:10px;
--agy-fs-sm:11px;
--agy-fs-base:12px;
--agy-fs-md:13px;
--agy-fs-lg:14px;
--agy-fs-xl:16px;
--agy-fs-hero:clamp(19px,2vw,22px);
--agy-lh-base:1.55;
--agy-lh-loose:1.6;
}
.agy-card{gap:var(--agy-section-gap);padding:var(--agy-card-pad)}
.agy-card>.agy-hero{padding:var(--agy-space-4)}
.agy-card>.agy-hero::after{inset-block-start:-30px;inset-inline-end:-26px;width:120px;height:120px;border-width:20px}
.agy-card>.agy-hero .agy-hero-icon{width:40px;height:40px}
.agy-hero-copy{gap:0}
.agy-settings-nav{padding:var(--agy-space-2) var(--agy-card-pad)}
.agy-settings-nav-rail{padding:2px}
.agy-settings-nav-item{height:24px;padding:0 var(--agy-space-2)}
.agy-settings-nav-toggle{height:22px;padding:0 var(--agy-space-2)}
.agy-group-head{padding:var(--agy-space-2) var(--agy-space-3)}
.agy-group-body{padding:var(--agy-space-3)}
.agy-group-title{line-height:20px}
.agy-group-hint{line-height:16px}
.agy-group-chev{width:20px;height:20px}
.agy-summary-item{padding:var(--agy-space-2) var(--agy-space-3)}
.agy-summary-label{line-height:14px}
.agy-summary-value{line-height:17px}
.agy-overview-actions .agy-btn{height:26px}
.agy-input,.agy-select{height:30px;padding:0 var(--agy-space-2)}
.agy-textarea{min-height:52px;padding:var(--agy-space-1) var(--agy-space-2)}
.agy-btn,.agy-btn-md{height:28px;padding:0 var(--agy-space-3)}
.agy-btn-sm,.agy-orch-control,.agy-tool-abort,.agy-orch-copy{height:25px;padding:0 var(--agy-space-2)}
.agy-tool-open-panel{height:25px;padding:0 var(--agy-space-2)}
.agy-pill,.agy-orch-pill{height:26px;padding:0 var(--agy-space-2)}
.agy-close{width:28px;height:28px;top:var(--agy-space-2);inset-inline-end:var(--agy-space-3)}
.agy-title,.agy-quick-title{font-size:var(--agy-fs-lg)}
.agy-card>.agy-hero .agy-title{font-size:var(--agy-fs-hero)}
.agy-quick-head-icon{width:30px;height:30px}
.agy-quick-modal{width:min(620px,100%);gap:var(--agy-space-3)}
.agy-modal{padding:var(--agy-space-5)}
.agy-quick-foot{margin:0 calc(var(--agy-space-5) * -1);padding:var(--agy-space-2) var(--agy-space-5) var(--agy-space-3)}
.agy-quick-foot-actions{gap:var(--agy-space-2)}
.agy-quick-save-preview{padding:var(--agy-space-2) var(--agy-space-3)}
.agy-quick-dirty-count{height:20px}
.agy-quick-revert{height:24px}
@container agy-quick (min-width: 561px){
.agy-quick-tier{grid-template-columns:96px minmax(0,1fr) 92px;gap:var(--agy-space-2)}
}
@container agy-settings (min-width: 561px){
.agy-matrix-head,.agy-tier-line{grid-template-columns:106px minmax(0,1fr) 96px}
}
.agy-orch{gap:var(--agy-space-3);padding:0 12px 18px}
.agy-orch-top{gap:var(--agy-space-1);margin:0 -12px;padding:10px 12px 0}
.agy-orch-panel-sec{padding:var(--agy-space-3)}
.agy-orch-tabpanel{gap:var(--agy-space-3)}
.agy-orch-tab{height:30px;line-height:16px}
.agy-orch-seat{padding:var(--agy-space-1) var(--agy-space-2)}
.agy-orch-review-tools{padding:var(--agy-space-2)}
.agy-orch-review-search,.agy-orch-reason{height:28px}
.agy-orch-process-chip,.agy-orch-sev-filter{height:22px}
.agy-orch-activity{padding:var(--agy-space-1) var(--agy-space-2)}
.agy-orch-config-hero{padding:var(--agy-space-2) var(--agy-space-3)}
@media (max-width: 560px){
.agy-settings-nav-item{height:26px}
.agy-quick-foot{padding-bottom:var(--agy-space-3)}
}
@supports not (container-type: inline-size){
@media (max-width: 640px){
.agy-scene-presets{grid-template-columns:minmax(0,1fr)}
.agy-preset-routes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-2);padding-top:var(--agy-space-1)}
.agy-preset-route{flex-direction:column;align-items:flex-start;gap:0}
.agy-preset-route-model{width:100%}
}
}

/* ===== v1.2.6: capsule popover, stacked metadata, compact top and card-framed numbered step list ===== */
.agy-pill-wrap{position:relative;display:inline-flex;align-items:center;max-width:100%}
.agy-pill-flash{display:inline-flex;align-items:center;height:18px;padding:0 var(--agy-space-2);border:1px solid var(--agy-success-border);border-radius:var(--agy-radius-pill);background:var(--agy-success-bg);color:var(--agy-success-fg);font-size:var(--agy-fs-2xs);font-weight:700;white-space:nowrap}
.agy-pill-popover{position:absolute;top:calc(100% + var(--agy-space-2));inset-inline-start:0;z-index:2147482000;display:flex;flex-direction:column;gap:var(--agy-space-3);width:280px;max-width:calc(100vw - 16px);box-sizing:border-box;padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);box-shadow:0 18px 44px var(--agy-shadow-pop);color:var(--agy-text-1);font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);line-height:var(--agy-lh-base);animation:agy-rise-in var(--agy-dur) var(--agy-ease) both}
.agy-pill-wrap[data-placement="header"]>.agy-pill-popover{inset-inline-start:auto;inset-inline-end:0}
.agy-pill-popover:focus{outline:none}
.agy-pill-pop-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--agy-space-2);min-width:0}
.agy-pill-pop-title{font-weight:700;color:var(--agy-text-1);min-width:0;overflow-wrap:anywhere}
.agy-pill-pop-hint{font-size:var(--agy-fs-2xs);color:var(--agy-text-3);white-space:nowrap}
.agy-pill-legend{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap;font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-pill-legend-item{display:inline-flex;align-items:center;gap:var(--agy-space-1);padding:1px var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);opacity:.55}
.agy-pill-legend-item[data-on="true"]{opacity:1;border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-text-1)}
.agy-pill-legend-item[data-kind="override"] .agy-pill-dot{background:var(--agy-brand-bright)}
.agy-pill-legend-item[data-kind="live"] .agy-pill-dot{background:var(--agy-success-fg)}
.agy-pill-legend-item[data-kind="gate"] .agy-pill-dot{background:var(--agy-warning-fg)}
.agy-pill-switch{justify-content:space-between;width:100%}
.agy-pill-scenes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-2)}
.agy-pill-scene{display:inline-flex;align-items:center;justify-content:center;min-width:0;height:28px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-xs);font-weight:600;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-pill-scene:hover:not(:disabled){border-color:var(--agy-border-strong);color:var(--agy-text-1);background:var(--agy-bg-2)}
.agy-pill-scene[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-pill-scene:disabled{opacity:.55;cursor:not-allowed}
.agy-pill-scene:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-pill-pop-actions{display:flex;flex-direction:column;gap:var(--agy-space-1);padding-top:var(--agy-space-1);border-top:1px solid var(--agy-border-2)}
.agy-pill-action{display:inline-flex;align-items:center;justify-content:flex-start;height:28px;padding:0 var(--agy-space-2);border:1px solid transparent;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);font-weight:600;text-align:left;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-pill-action:hover:not(:disabled){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-2);color:var(--agy-text-1)}
.agy-pill-action-primary{color:var(--agy-brand)}
.agy-pill-action:disabled{opacity:.5;cursor:not-allowed}
.agy-pill-action:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}

.agy-meta-stack{display:inline-flex;align-items:center;justify-content:flex-end;gap:var(--agy-space-1);min-width:0;max-width:100%}
.agy-meta-stack>*{transition:margin-inline-start var(--agy-dur) var(--agy-ease)}
.agy-orch-finding-meta{flex:none;align-self:flex-start;max-width:100%}
.agy-orch-seat-meta{flex:0 0 auto}
.agy-orch-evolution[data-evolution="persisted"]{background:var(--agy-bg-1)}
.agy-meta-stack:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
@container agy-orch (max-width: 360px){
.agy-meta-stack:not(.agy-orch-seat-meta):not([data-open="true"]):not(:hover):not(:focus-within):not(:focus)>*+*{margin-inline-start:calc(var(--agy-space-2) * -1)}
.agy-orch-seat-meta .agy-orch-src{padding:1px var(--agy-space-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1)}
.agy-orch-seat:not(:hover):not(:focus-visible):not(:focus-within) .agy-orch-seat-meta:not([data-open="true"])>*+*{margin-inline-start:calc(var(--agy-space-2) * -1)}
.agy-orch-seat:hover .agy-orch-seat-meta>*+*,.agy-orch-seat:focus-visible .agy-orch-seat-meta>*+*,.agy-orch-seat:focus-within .agy-orch-seat-meta>*+*,.agy-orch-seat-meta[data-open="true"]>*+*{margin-inline-start:0}
}

.agy-orch-compactstatus{display:none;align-items:center;gap:var(--agy-space-2);min-width:0;flex:0 1 auto;max-width:42%}
.agy-orch-top[data-compact="true"]{flex-direction:row;align-items:center;gap:var(--agy-space-2);padding-top:var(--agy-space-1);padding-bottom:var(--agy-space-1)}
.agy-orch-top[data-compact="true"] .agy-orch-summary{display:none}
.agy-orch-top[data-compact="true"] .agy-orch-compactstatus{display:inline-flex}
.agy-orch-top[data-compact="true"] .agy-orch-tabs{flex:1 1 auto;min-width:0}
.agy-orch-top[data-compact="true"] .agy-orch-tab{height:28px}
.agy-orch-compactstatus .agy-orch-summary-gate{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.agy-orch-filterbar{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:nowrap;min-width:0;overflow-x:auto;scrollbar-width:none;padding-bottom:1px}
.agy-orch-filterbar::-webkit-scrollbar{display:none}
.agy-orch-filterbar .agy-orch-filters,.agy-orch-filterbar .agy-orch-sev-filters{flex:0 0 auto;flex-wrap:nowrap}
.agy-orch-review-searchwrap{position:relative;display:flex;align-items:center;flex:1 1 150px;min-width:0}
.agy-orch-review-searchwrap .agy-orch-review-search-icon{position:absolute;left:var(--agy-space-2);z-index:1;margin:0;pointer-events:none}
.agy-orch-review-searchwrap .agy-orch-review-search{flex:1 1 auto;width:100%;padding-inline-start:26px;padding-inline-end:28px}
.agy-orch-review-search::-webkit-search-cancel-button,.agy-orch-review-search::-webkit-search-decoration{-webkit-appearance:none;display:none}
.agy-orch-review-search-clear{position:absolute;inset-inline-end:4px;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:1px solid transparent;border-radius:50%;background:transparent;color:var(--agy-text-3);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-review-search-clear:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-orch-review-search-clear:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}

/* ===== v1.2.6: running beam, capsule switches, accordion and segmented controls ===== */
@property --agy-beam-angle{syntax:"<angle>";inherits:false;initial-value:0deg}
@keyframes agy-border-beam{to{--agy-beam-angle:360deg}}
.agy-orch-activity[data-live="true"],.agy-orch-seat[data-live="true"]{position:relative;isolation:isolate}
.agy-orch-activity[data-live="true"]::before,.agy-orch-seat[data-live="true"]::before{content:"";position:absolute;inset:0;z-index:0;border-radius:inherit;padding:1px;background:var(--agy-beam);-webkit-mask:var(--agy-beam-mask);mask:var(--agy-beam-mask);-webkit-mask-composite:xor;mask-composite:exclude;animation:agy-border-beam 2.8s linear infinite;pointer-events:none}
.agy-orch-activity[data-live="true"]>*,.agy-orch-seat[data-live="true"]>*{position:relative;z-index:1}

.agy-switch{display:inline-flex;align-items:center;gap:var(--agy-space-2);min-width:0}
.agy-switch-inline{display:inline-flex}
.agy-switch>input[type="checkbox"]{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:30px;height:18px;margin:0;border:1px solid var(--agy-border-strong);border-radius:var(--agy-radius-pill);background:var(--agy-bg-3);accent-color:transparent;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-switch>input[type="checkbox"]::after{content:"";position:absolute;top:1px;inset-inline-start:1px;width:14px;height:14px;border-radius:50%;background:var(--agy-bg-1);box-shadow:0 1px 2px var(--agy-shadow-tint);transition:transform var(--agy-dur-fast) var(--agy-ease),background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-switch>input[type="checkbox"]:checked{background:var(--agy-brand-fill);border-color:transparent}
.agy-switch>input[type="checkbox"]:checked::after{transform:translateX(12px);background:var(--agy-on-brand)}
.agy-switch>input[type="checkbox"]:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-switch>input[type="checkbox"]:disabled{opacity:.55;cursor:not-allowed}

.agy-accordion-body{display:grid;grid-template-rows:1fr;overflow:hidden;animation:agy-accordion-open var(--agy-dur) var(--agy-ease) both}
.agy-accordion-inner{display:flex;flex-direction:column;gap:var(--agy-space-3);min-height:0;min-width:0}
.agy-orch-sec-body.agy-accordion-body{padding:2px;margin:-2px}
.agy-orch-sec-body.agy-accordion-body .agy-accordion-inner{gap:var(--agy-space-2)}
@keyframes agy-accordion-open{from{grid-template-rows:0fr;opacity:0}to{grid-template-rows:1fr;opacity:1}}

.agy-effort-control{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0;width:100%}
.agy-effort-segments{display:none;align-items:center;gap:2px;min-width:0;padding:2px;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);overflow-x:auto;scrollbar-width:none}
.agy-effort-segments::-webkit-scrollbar{display:none}
.agy-effort-segment{flex:1 1 auto;height:22px;padding:0 var(--agy-space-1);border:1px solid transparent;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-2xs);font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-effort-segment:hover:not(:disabled){background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-effort-segment[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand);box-shadow:0 1px 2px var(--agy-shadow-xs)}
.agy-effort-segment:disabled{opacity:.55;cursor:not-allowed}
.agy-effort-segment:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-effort-control>.agy-effort-select{display:block}
@container agy-quick (min-width: 561px){
.agy-quick-tier{grid-template-columns:96px minmax(0,1fr) 252px}
.agy-effort-control>.agy-effort-segments{display:flex}
.agy-effort-control>.agy-effort-select{display:none}
}
@container agy-settings (min-width: 700px){
.agy-matrix-head,.agy-tier-line{grid-template-columns:106px minmax(0,1fr) 252px}
.agy-effort-control>.agy-effort-segments{display:flex}
.agy-effort-control>.agy-effort-select{display:none}
}

.agy-quick-scope{position:relative;display:inline-grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.agy-quick-scope::before{content:"";position:absolute;top:3px;bottom:3px;inset-inline-start:3px;width:calc(50% - 4px);box-sizing:border-box;border:1px solid var(--agy-brand-soft-border);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);box-shadow:0 1px 2px var(--agy-shadow-xs);transition:transform var(--agy-dur) var(--agy-ease);pointer-events:none}
.agy-quick-scope[data-scope="global"]::before{transform:translateX(calc(100% + 2px))}
.agy-scope-option{position:relative;z-index:1;flex:1 1 0}
.agy-scope-option[aria-pressed="true"]{border-color:transparent;background:transparent;box-shadow:none;color:var(--agy-brand)}

.agy-orch-tabs{position:relative}
.agy-orch-tabs::before{content:"";position:absolute;left:0;bottom:0;width:calc((100% - 2 * var(--agy-space-1)) / 3);height:2px;border-radius:var(--agy-radius-pill);background:var(--agy-brand-bright);transition:transform var(--agy-dur) var(--agy-ease);pointer-events:none}
.agy-orch-tabs:has(.agy-orch-tab[data-tab="process"][aria-selected="true"])::before{transform:translateX(calc(100% + var(--agy-space-1)))}
.agy-orch-tabs:has(.agy-orch-tab[data-tab="config"][aria-selected="true"])::before{transform:translateX(calc(200% + 2 * var(--agy-space-1)))}

@media (prefers-reduced-motion:reduce){
.agy-switch>input[type="checkbox"],.agy-switch>input[type="checkbox"]::after,.agy-quick-scope::before,.agy-orch-tabs::before{transition:none}
.agy-orch-activity[data-live="true"]::before,.agy-orch-seat[data-live="true"]::before{display:none}
.agy-orch-activity[data-live="true"]{border-color:var(--agy-brand-bright)}
.agy-orch-seat[data-live="true"]{outline:1px solid var(--agy-brand-bright);outline-offset:-1px}
}
@media (forced-colors:active){
.agy-orch-activity[data-live="true"]::before,.agy-orch-seat[data-live="true"]::before{display:none}
.agy-orch-activity[data-live="true"]{outline:2px solid Highlight;outline-offset:-1px}
.agy-switch>input[type="checkbox"]::after{background:CanvasText;forced-color-adjust:none}
.agy-switch>input[type="checkbox"]:checked::after{background:HighlightText}
.agy-effort-segment[aria-pressed="true"],.agy-pill-scene[aria-pressed="true"]{outline:2px solid Highlight;outline-offset:-1px}
.agy-orch-step-role,.agy-orch-call-tier,.agy-orch-review-search-clear,.agy-pill-scene,.agy-pill-action,.agy-effort-segment,.agy-switch>input[type="checkbox"]{border:1px solid CanvasText}
.agy-switch>input[type="checkbox"]:checked{background:Highlight;forced-color-adjust:none}
}

/* ===== v1.5.0: review loop, structured plan and false-positive feedback ===== */
.agy-orch-profile-badge,.agy-orch-dispute,.agy-orch-downgraded{display:inline-flex;align-items:center;height:16px;padding:0 var(--agy-space-1);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);color:var(--agy-text-2);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;white-space:nowrap}
.agy-orch-profile-badge{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-orch-dispute[data-status="upheld"],.agy-orch-downgraded{color:var(--agy-warning-fg);border-color:var(--agy-warning-border);background:var(--agy-warning-bg)}
.agy-orch-dispute[data-status="withdrawn"]{color:var(--agy-success-fg);border-color:var(--agy-success-border);background:var(--agy-success-bg)}
.agy-orch-finding-actions{display:flex;flex-direction:column;gap:var(--agy-space-1);flex:none}
.agy-orch-insert-draft,.agy-orch-false-positive,.agy-orch-fp-adopt,.agy-orch-fp-confirm-action,.agy-orch-fp-cancel,.agy-orch-sync-todos{white-space:nowrap}
.agy-orch-insert-draft,.agy-orch-fp-adopt,.agy-orch-sync-todos{color:var(--agy-brand);border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg)}
.agy-orch-false-positive,.agy-orch-fp-cancel{color:var(--agy-warning-fg);border-color:var(--agy-warning-border)}
.agy-orch-fp-confirm-action{color:var(--agy-on-brand);border-color:transparent;background:var(--agy-brand-fill)}
.agy-orch-action-error,.agy-orch-control-error{font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-danger-fg);overflow-wrap:anywhere}
.agy-orch-withdrawn,.agy-orch-acceptance,.agy-orch-false-positives,.agy-orch-fp-suggestion,.agy-orch-fp-confirm{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-2);font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-withdrawn{border-color:var(--agy-success-border);background:color-mix(in srgb,var(--agy-success-bg) 45%,var(--agy-bg-1))}
.agy-orch-withdrawn-head,.agy-orch-acceptance-head,.agy-orch-fp-head{font-weight:700;color:var(--agy-text-2)}
.agy-orch-withdrawn-item,.agy-orch-acceptance-item,.agy-orch-fp-suggestion,.agy-orch-plan-step,.agy-orch-plan-acceptance-item,.agy-orch-plan-risk{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-orch-withdrawn-loc,.agy-orch-acceptance-id,.agy-orch-plan-step-id,.agy-orch-plan-acceptance-id{font-family:var(--agy-mono);color:var(--agy-text-3)}
.agy-orch-withdrawn-reason,.agy-orch-plan-step-detail,.agy-orch-plan-risk-mitigation{color:var(--agy-text-3)}
.agy-orch-acceptance-item{flex-direction:row;flex-wrap:wrap;align-items:baseline;gap:var(--agy-space-1)}
.agy-orch-acceptance-item[data-status="met"] .agy-orch-acceptance-status{color:var(--agy-success-fg)}
.agy-orch-acceptance-item[data-status="unmet"] .agy-orch-acceptance-status{color:var(--agy-danger-fg)}
.agy-orch-acceptance-item[data-status="uncovered"] .agy-orch-acceptance-status{color:var(--agy-warning-fg)}
.agy-orch-fp-problem{font-weight:600;color:var(--agy-text-1)}
.agy-orch-fp-suggestions{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-fp-suggestion{border-color:var(--agy-border-2);background:var(--agy-bg-1)}
.agy-orch-fp-confirm{border-color:var(--agy-warning-border);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-orch-fp-confirm-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-fp-result{font-size:var(--agy-fs-xs);color:var(--agy-success-fg)}
.agy-orch-plan-steps,.agy-orch-plan-acceptance,.agy-orch-plan-risks{display:flex;flex-direction:column;gap:var(--agy-space-1);margin-top:var(--agy-space-2)}
.agy-orch-plan-block-title{font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-orch-plan-step,.agy-orch-plan-risk{padding:var(--agy-space-1) var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-2)}
.agy-orch-plan-step-title{font-weight:600;color:var(--agy-text-1)}
.agy-orch-plan-acceptance-item{flex-direction:row;flex-wrap:wrap;gap:var(--agy-space-2)}
.agy-orch-sync-todos{align-self:flex-start;margin-top:var(--agy-space-2)}
.agy-quick-refresh-note{color:var(--agy-success-fg)}
.agy-tool-finding-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;margin-top:var(--agy-space-1)}
/* ===== v1.6.0: quota, conversation hygiene, quality trend and agent templates ===== */
.agy-notice{padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2);font-size:var(--agy-fs-xs);line-height:18px;overflow-wrap:anywhere}
.agy-notice-err{border-color:var(--agy-danger-border);background:var(--agy-danger-bg);color:var(--agy-danger-fg)}
.agy-confirm-row{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-md);background:var(--agy-warning-bg);font-size:var(--agy-fs-xs);color:var(--agy-warning-fg)}
.agy-confirm-text{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}
.agy-quota-body,.agy-conversations-body,.agy-agents-result,.agy-conversations-summary{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-quota-account{font-size:var(--agy-fs-xs);font-weight:700;color:var(--agy-text-2)}
.agy-quota-group{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1)}
.agy-quota-group-name{font-weight:600;color:var(--agy-text-1)}
.agy-quota-bucket{display:flex;flex-direction:column;gap:4px;min-width:0}
.agy-quota-bucket-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap;font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-quota-bucket-name{min-width:0;overflow-wrap:anywhere}
.agy-quota-bucket-pct{font-family:var(--agy-mono);font-variant-numeric:tabular-nums;color:var(--agy-text-2);white-space:nowrap}
.agy-quota-desc,.agy-quota-reset{font-size:var(--agy-fs-2xs);line-height:16px;color:var(--agy-text-3);overflow-wrap:anywhere}
.agy-quota-low{color:var(--agy-warning-fg)}
.agy-quota-card .agy-usage-bar[data-tone="ok"] .agy-usage-bar-fill{background:var(--agy-success-fg)}
.agy-quota-card .agy-usage-bar[data-tone="danger"] .agy-usage-bar-fill{background:var(--agy-danger-fg)}
.agy-conversations-summary{gap:2px;font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-conversation-list{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-conversation-row{display:flex;align-items:baseline;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-1) var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);font-size:var(--agy-fs-2xs);line-height:16px}
.agy-conversation-id{font-family:var(--agy-mono);color:var(--agy-text-2)}
.agy-conversation-meta{color:var(--agy-text-3);font-variant-numeric:tabular-nums}
.agy-conversation-title{color:var(--agy-text-2);min-width:0}
.agy-conversations-result{color:var(--agy-success-fg)}
.agy-quality-trend{display:flex;flex-direction:column;gap:var(--agy-space-2);margin-top:var(--agy-space-3);padding-top:var(--agy-space-3);border-top:1px solid var(--agy-border-2);min-width:0}
.agy-trend-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:var(--agy-space-2)}
.agy-trend-metric{display:flex;flex-direction:column;gap:2px;min-width:0;padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1)}
.agy-trend-metric-label{font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-trend-metric-value{font-family:var(--agy-mono);font-size:var(--agy-fs-xs);font-variant-numeric:tabular-nums;color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-trend-bars{display:flex;align-items:flex-end;gap:2px;height:40px;padding:var(--agy-space-1);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1)}
.agy-trend-bar{flex:1 1 4px;min-width:2px;max-width:12px;border-radius:var(--agy-radius-xs) var(--agy-radius-xs) 0 0;background:var(--agy-brand-bright)}
`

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

    /**
     * Split one GFM table row on unescaped pipes.
     *
     * The caller trims one optional outer pipe; `\|` survives as a literal
     * pipe inside a cell.
     */
    function mdSplitTableRow(line) {
      let trimmed = String(line ?? '').trim()
      if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
      if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
      const cells = []
      let cell = ''
      for (let i = 0; i < trimmed.length; i += 1) {
        const ch = trimmed[i]
        if (ch === '\\' && trimmed[i + 1] === '|') {
          cell += '|'
          i += 1
          continue
        }
        if (ch === '|') {
          cells.push(cell.trim())
          cell = ''
          continue
        }
        cell += ch
      }
      cells.push(cell.trim())
      return cells
    }

    /** Column count of leading whitespace, with tabs expanded to four columns. */
    function mdLeadingSpaces(line) {
      const match = /^[ \t]*/.exec(String(line ?? ''))
      return match === null ? 0 : match[0].replace(/\t/g, '    ').length
    }

    /** Match an unordered or ordered list marker at the start of one line. */
    function mdMatchList(line) {
      const leading = /^[ \t]*/.exec(String(line ?? ''))?.[0] ?? ''
      const rest = String(line ?? '').slice(leading.length)
      const marker = /^([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/.exec(rest)
      if (marker === null) return undefined
      const ordered = /^\d/.test(marker[1])
      const indent = leading.replace(/\t/g, '    ').length
      const gap = marker[2].replace(/\t/g, '    ').length
      return {
        indent,
        ordered,
        start: ordered ? Number.parseInt(marker[1], 10) : 1,
        content: marker[3],
        contentIndent: indent + marker[1].length + gap,
      }
    }

    /** Parse a `file:///path#L10-L20` link into an opener target. */
    function mdParseFileHref(href) {
      if (typeof href !== 'string' || !/^file:\/\//i.test(href.trim())) return undefined
      try {
        const url = new URL(href.trim())
        let file = decodeURIComponent(url.pathname)
        if (/^\/[A-Za-z]:/.test(file)) file = file.slice(1)
        if (file.length === 0) return undefined
        const lines = /^#L(\d+)(?:-L?(\d+))?$/i.exec(url.hash)
        return { file, line: lines === null ? undefined : Number(lines[1]) }
      } catch {
        return undefined
      }
    }

    /**
     * Build a safe inline link.
     *
     * Only http(s), mailto and file links become interactive; other schemes
     * (notably javascript:) keep their label as plain inline content. File
     * links call the host's opener when one is available.
     */
    function mdLinkNode(href, labelNodes, options, key) {
      const raw = String(href ?? '').trim()
      if (raw.length === 0) return undefined
      const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(raw)
      const scheme = schemeMatch === null ? '' : schemeMatch[1].toLowerCase()
      if (scheme === 'file') {
        const target = mdParseFileHref(raw)
        if (target !== undefined) {
          if (typeof options.openFile === 'function') {
            return h('button', {
              type: 'button',
              className: 'agy-md-link agy-md-file-link',
              key,
              title: options.openTitle === undefined ? target.file : `${options.openTitle} · ${target.file}`,
              onClick: () => options.openFile(target.file, target.line),
            }, labelNodes)
          }
          return h('span', { className: 'agy-md-link agy-md-link-plain', key, title: raw }, labelNodes)
        }
        return h('span', { className: 'agy-md-link agy-md-link-plain', key, title: raw }, labelNodes)
      }
      if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') {
        return h('a', {
          className: 'agy-md-link',
          key,
          href: raw,
          ...scheme === 'mailto' ? {} : { target: '_blank', rel: 'noopener noreferrer' },
        }, labelNodes)
      }
      return h('span', { className: 'agy-md-link agy-md-link-plain', key, title: raw }, labelNodes)
    }

    /** Parse inline markdown into React nodes; raw HTML is always plain text. */
    function mdInline(text, options = {}, keyPrefix = 'i') {
      const input = String(text ?? '')
      const nodes = []
      let buffer = ''
      const keyAt = () => `${keyPrefix}${nodes.length}`
      const flush = () => {
        if (buffer.length > 0) {
          nodes.push(buffer)
          buffer = ''
        }
      }
      const push = (node) => {
        flush()
        nodes.push(node)
      }
      let i = 0
      while (i < input.length) {
        const ch = input[i]
        if (ch === '\\' && i + 1 < input.length && /[\\`*_{}\[\]()#+\-.!|~>]/.test(input[i + 1])) {
          buffer += input[i + 1]
          i += 2
          continue
        }
        if (ch === '`') {
          let ticks = 1
          while (input[i + ticks] === '`') ticks += 1
          const fence = '`'.repeat(ticks)
          const end = input.indexOf(fence, i + ticks)
          if (end > i) {
            let code = input.slice(i + ticks, end)
            if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0) {
              code = code.slice(1, -1)
            }
            push(h('code', { className: 'agy-md-code-inline', key: keyAt() }, code))
            i = end + ticks
            continue
          }
        }
        if (ch === '[' && options.links !== false) {
          const close = input.indexOf(']', i + 1)
          if (close > i + 1 && input[close + 1] === '(') {
            let depth = 1
            let j = close + 2
            let endDest = -1
            while (j < input.length) {
              if (input[j] === '\\' && j + 1 < input.length) {
                j += 2
                continue
              }
              if (input[j] === '(') depth += 1
              else if (input[j] === ')') {
                depth -= 1
                if (depth === 0) {
                  endDest = j
                  break
                }
              }
              j += 1
            }
            if (endDest > 0) {
              const labelText = input.slice(i + 1, close)
              let target = input.slice(close + 2, endDest).trim()
              const titled = /^(\S+)\s+(?:"[^"]*"|'[^']*')$/.exec(target)
              if (titled !== null) target = titled[1]
              if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
              const labelNodes = mdInline(labelText, { ...options, links: false }, `${keyPrefix}l`)
              const link = mdLinkNode(target, labelNodes.length > 0 ? labelNodes : [labelText], options, keyAt())
              if (link !== undefined) {
                push(link)
                i = endDest + 1
                continue
              }
            }
          }
        }
        if (ch === '*' || ch === '_' || ch === '~') {
          const isDouble = input[i + 1] === ch
          const paired = ch !== '~' || isDouble
          const markerLen = isDouble ? 2 : 1
          const marker = ch.repeat(markerLen)
          const after = input[i + markerLen] ?? ''
          const prev = i > 0 ? input[i - 1] : ''
          const openBoundary = ch !== '_' || !/[A-Za-z0-9]/.test(prev)
          if (paired && after.length > 0 && !/\s/.test(after) && openBoundary) {
            let search = i + markerLen
            let end = -1
            while (search < input.length) {
              const found = input.indexOf(marker, search)
              if (found < 0) break
              const beforeClose = input[found - 1] ?? ''
              const afterClose = input[found + markerLen] ?? ''
              const closeBoundary = ch !== '_' || !/[A-Za-z0-9]/.test(afterClose)
              if (!/\s/.test(beforeClose) && closeBoundary && (markerLen === 2 || found > i + 1)) {
                end = found
                break
              }
              search = found + 1
            }
            if (end > i + markerLen) {
              const child = mdInline(input.slice(i + markerLen, end), options, `${keyPrefix}e`)
              const tag = ch === '~' ? 'del' : (markerLen === 2 ? 'strong' : 'em')
              push(h(tag, { className: `agy-md-${tag}`, key: keyAt() }, child))
              i = end + markerLen
              continue
            }
          }
          if (isDouble) {
            buffer += marker
            i += 2
            continue
          }
          buffer += ch
          i += 1
          continue
        }
        if (ch === '<') {
          const end = input.indexOf('>', i + 1)
          if (end > i + 1) {
            const raw = input.slice(i + 1, end)
            if (/^(https?:\/\/|mailto:)/i.test(raw)) {
              push(h('a', {
                className: 'agy-md-link',
                key: keyAt(),
                href: raw,
                ...raw.toLowerCase().startsWith('mailto:') ? {} : { target: '_blank', rel: 'noopener noreferrer' },
              }, raw))
              i = end + 1
              continue
            }
          }
        }
        if (ch === '\n') {
          push(h('br', { key: keyAt() }))
          i += 1
          continue
        }
        buffer += ch
        i += 1
      }
      flush()
      return nodes
    }

    /** Parse a GFM table delimiter row into per-column alignments. */
    function mdTableAlignments(line) {
      if (typeof line !== 'string' || !line.includes('-') || !line.includes('|')) return undefined
      const cells = mdSplitTableRow(line)
      if (cells.length === 0 || !cells.every(cell => /^:?-{3,}:?$/.test(cell))) return undefined
      return cells.map(cell => (
        cell.startsWith(':') && cell.endsWith(':')
          ? 'center'
          : cell.endsWith(':')
            ? 'right'
            : cell.startsWith(':')
              ? 'left'
              : undefined
      ))
    }

    /** Whether a line begins a non-paragraph markdown block. */
    function mdStartsBlock(line, next) {
      if (String(line ?? '').trim() === '') return true
      if (/^ {0,3}(`{3,}|~{3,})/.test(line)) return true
      if (/^ {0,3}#{1,6}[ \t]+/.test(line)) return true
      if (/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) return true
      if (/^ {0,3}>/.test(line)) return true
      if (mdMatchList(line) !== undefined) return true
      if (line.includes('|') && next !== undefined && mdTableAlignments(next) !== undefined) return true
      return false
    }

    /** Parse a contiguous markdown list, recursively handling nested indentation. */
    function mdParseList(lines, start, options, keyPrefix) {
      const first = mdMatchList(lines[start])
      const ordered = first.ordered
      const baseIndent = first.indent
      const items = []
      let i = start
      let current
      const startItem = (match) => {
        let content = match.content
        let task
        const taskMatch = /^\[([ xX])\][ \t]+(.*)$/.exec(content)
        if (taskMatch !== null) {
          task = taskMatch[1].toLowerCase() === 'x'
          content = `${task ? '☑' : '☐'} ${taskMatch[2]}`
        }
        current = { lines: [content], task, contentIndent: match.contentIndent }
        items.push(current)
      }
      while (i < lines.length) {
        const line = lines[i]
        if (line.trim() === '') {
          let j = i + 1
          while (j < lines.length && lines[j].trim() === '') j += 1
          if (j >= lines.length) {
            i = j
            break
          }
          const next = mdMatchList(lines[j])
          const nextIndent = mdLeadingSpaces(lines[j])
          const continuesSibling = next !== undefined && next.indent === baseIndent && next.ordered === ordered
          if (continuesSibling || nextIndent > baseIndent) {
            if (current !== undefined) current.lines.push('')
            i = j
            continue
          }
          break
        }
        const match = mdMatchList(line)
        if (match !== undefined && match.indent <= baseIndent) {
          if (match.indent < baseIndent || match.ordered !== ordered) break
          startItem(match)
          i += 1
          continue
        }
        if (current === undefined) break
        if (mdLeadingSpaces(line) <= baseIndent && mdStartsBlock(line, lines[i + 1])) break
        const rawLeading = /^[ \t]*/.exec(line)?.[0].length ?? 0
        current.lines.push(line.slice(Math.min(rawLeading, current.contentIndent)))
        i += 1
      }
      const tag = ordered ? 'ol' : 'ul'
      const props = { className: 'agy-md-list', key: `${keyPrefix}list` }
      if (ordered && first.start !== 1) props.start = first.start
      const children = items.map((item, index) => h('li', {
        className: item.task === undefined ? 'agy-md-li' : 'agy-md-li agy-md-li-task',
        'data-task': item.task === undefined ? undefined : item.task ? 'true' : 'false',
        key: `${keyPrefix}li${index}`,
      }, renderMarkdownBlocks(item.lines, options, `${keyPrefix}li${index}-`)))
      return { node: h(tag, props, children), next: i }
    }

    /** Parse a markdown document into an array of React elements. */
    function renderMarkdownBlocks(linesOrText, options = {}, keyPrefix = 'b') {
      const lines = Array.isArray(linesOrText)
        ? linesOrText
        : String(linesOrText ?? '').replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let i = 0
      while (i < lines.length) {
        const line = lines[i]
        if (line.trim() === '') {
          i += 1
          continue
        }
        const key = `${keyPrefix}${blocks.length}`
        const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`~]*)[ \t]*$/.exec(line)
        if (fence !== null) {
          const marker = fence[1]
          const close = marker[0] === '`'
            ? new RegExp(`^ {0,3}\`{${marker.length},}[ \\t]*$`)
            : new RegExp(`^ {0,3}~{${marker.length},}[ \\t]*$`)
          const code = []
          i += 1
          while (i < lines.length && !close.test(lines[i])) {
            code.push(lines[i])
            i += 1
          }
          if (i < lines.length) i += 1
          const lang = fence[2]
          blocks.push(h('div', {
            className: 'agy-md-code',
            key,
            ...lang.length > 0 ? { 'data-lang': lang } : {},
          }, [
            lang.length === 0 ? null : h('div', { className: 'agy-md-code-lang', key: 'lang' }, lang),
            h('pre', { className: 'agy-md-pre', key: 'pre' },
              h('code', { className: 'agy-md-codeblock', key: 'code' }, code.join('\n'))),
          ]))
          continue
        }
        const heading = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(line)
        if (heading !== null) {
          const level = heading[1].length
          blocks.push(h(`h${level}`, {
            className: `agy-md-h agy-md-h${level}`,
            key,
          }, mdInline(heading[2], options, `${key}h`)))
          i += 1
          continue
        }
        if (/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) {
          blocks.push(h('hr', { className: 'agy-md-hr', key }))
          i += 1
          continue
        }
        if (/^ {0,3}>/.test(line)) {
          const quoted = []
          while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
            quoted.push(lines[i].replace(/^ {0,3}>[ \t]?/, ''))
            i += 1
          }
          blocks.push(h('blockquote', { className: 'agy-md-quote', key },
            renderMarkdownBlocks(quoted, options, `${key}q`)))
          continue
        }
        const alignments = i + 1 < lines.length && line.includes('|')
          ? mdTableAlignments(lines[i + 1])
          : undefined
        const headerCells = alignments === undefined ? undefined : mdSplitTableRow(line)
        if (alignments !== undefined && headerCells !== undefined && headerCells.length === alignments.length) {
          i += 2
          const rows = []
          while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
            rows.push(mdSplitTableRow(lines[i]))
            i += 1
          }
          const cellStyle = column => alignments[column] === undefined ? undefined : { textAlign: alignments[column] }
          blocks.push(h('div', { className: 'agy-md-table-wrap', key },
            h('table', { className: 'agy-md-table' }, [
              h('thead', { key: 'head' },
                h('tr', { key: 'row' }, headerCells.map((cell, column) => h('th', {
                  key: `h${column}`,
                  style: cellStyle(column),
                }, mdInline(cell, options, `${key}th${column}`))))),
              h('tbody', { key: 'body' }, rows.map((cells, rowIndex) => h('tr', { key: `r${rowIndex}` },
                headerCells.map((_, column) => h('td', {
                  key: `c${column}`,
                  style: cellStyle(column),
                }, mdInline(cells[column] ?? '', options, `${key}td${rowIndex}-${column}`)))))),
            ])))
          continue
        }
        const list = mdMatchList(line)
        if (list !== undefined) {
          const parsed = mdParseList(lines, i, options, `${key}-`)
          blocks.push(parsed.node)
          i = parsed.next
          continue
        }
        const paragraph = []
        while (i < lines.length && lines[i].trim() !== ''
          && !(paragraph.length > 0 && mdStartsBlock(lines[i], lines[i + 1]))) {
          paragraph.push(lines[i])
          i += 1
        }
        if (paragraph.length === 0) {
          i += 1
          continue
        }
        blocks.push(h('p', { className: 'agy-md-p', key },
          mdInline(paragraph.join('\n'), options, `${key}p`)))
      }
      return blocks
    }

    /**
     * Markdown document with an accessible Preview / Markdown source toggle.
     *
     * Used by the orchestration plan panel and the inline agy tool card
     * answers. The renderer builds React elements directly, so raw HTML in a
     * model answer never becomes executable markup.
     */
    function MarkdownDocument({ text, t, label, contentClassName, openFile, openTitle, defaultMode }) {
      const initialMode = defaultMode === 'source' ? 'source' : 'preview'
      const [storedMode, setMode] = useState(initialMode)
      const mode = storedMode === 'source' ? 'source' : (storedMode === 'preview' ? 'preview' : initialMode)
      const lookup = key => (typeof t === 'function' ? t(key) : key)
      const source = String(text ?? '').replace(/\r\n?/g, '\n')
      const blocks = renderMarkdownBlocks(source, { openFile, openTitle })
      const preview = contentClassName === undefined
        ? h('div', { className: 'agy-md-body', key: 'body' }, blocks)
        : h('div', { className: contentClassName, key: 'body' },
            h('div', { className: 'agy-md-body' }, blocks))
      const sourceClass = ['agy-md-source', contentClassName].filter(Boolean).join(' ')
      return h('div', { className: 'agy-md-doc', 'data-md-mode': mode }, [
        h('div', { className: 'agy-md-toolbar', key: 'toolbar' }, [
          label === undefined || label === null || label === ''
            ? null
            : h('span', { className: 'agy-md-label', key: 'label' }, String(label)),
          h('div', {
            className: 'agy-md-modes',
            key: 'modes',
            role: 'group',
            'aria-label': lookup('mdViewLabel'),
          }, [
            h('button', {
              type: 'button',
              key: 'preview',
              className: 'agy-md-mode',
              'data-md-mode': 'preview',
              'aria-pressed': mode === 'preview' ? 'true' : 'false',
              title: lookup('mdPreviewTitle'),
              onClick: () => setMode('preview'),
            }, lookup('mdPreview')),
            h('button', {
              type: 'button',
              key: 'source',
              className: 'agy-md-mode',
              'data-md-mode': 'source',
              'aria-pressed': mode === 'source' ? 'true' : 'false',
              title: lookup('mdSourceTitle'),
              onClick: () => setMode('source'),
            }, lookup('mdSource')),
          ]),
        ]),
        mode === 'preview'
          ? preview
          : h('pre', { className: sourceClass, key: 'body' }, source),
      ])
    }
    /*
     * Review report export (OBS-01): build a versioned plain-JSON report from a
     * review object / parsed review text and render it as PR-ready Markdown or
     * pretty JSON. Pure helpers, zero imports, safe to concatenate into the
     * browser bundle; DOM access only happens inside `triggerJsonDownload`.
     */
    const REVIEW_REPORT_SCHEMA_VERSION = 1

    const REVIEW_REPORT_SEVERITIES = ['blocker', 'major', 'minor', 'nit']
    const REVIEW_REPORT_VERDICTS = ['pass', 'pass_with_notes', 'fail', 'stale', 'partial']

    function reviewReportIsRecord(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    function reviewReportTrim(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    function reviewReportNonNegative(value) {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
    }

    function reviewReportJsonSafe(value) {
      if (value === undefined) return undefined
      try {
        const text = JSON.stringify(value)
        return text === undefined ? undefined : JSON.parse(text)
      } catch {
        return undefined
      }
    }

    function reviewReportExportedAt(value) {
      if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString()
      if (typeof value === 'number' && Number.isFinite(value)) {
        const date = new Date(value)
        if (!Number.isNaN(date.getTime())) return date.toISOString()
      }
      if (typeof value === 'string' && value.trim().length > 0) {
        const text = value.trim()
        // A fixed ISO string is the deterministic test hook; return it verbatim.
        if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return text
        const date = new Date(text)
        return Number.isNaN(date.getTime()) ? text : date.toISOString()
      }
      return new Date().toISOString()
    }

    function reviewReportVerdictToken(value) {
      const token = reviewReportTrim(value).toLowerCase().replace(/[\s-]+/g, '_')
      if (token === 'pass_with_notes' || token === 'notes' || token === 'pass_notes') return 'pass_with_notes'
      if (token === 'pass' || token === 'passed' || token === 'ok') return 'pass'
      if (token === 'fail' || token === 'failed') return 'fail'
      if (token === 'stale') return 'stale'
      if (token === 'partial') return 'partial'
      return undefined
    }

    function reviewReportHeaderVerdict(text) {
      if (typeof text !== 'string' || text.length === 0) return undefined
      if (/PARTIAL REVIEW\b/.test(text)) return 'partial'
      const lines = text.split(/\r?\n/)
      const head = lines.find(line => /^agy review:\s*(?:PASS|FAIL|STALE)\b/i.test(line)) ?? ''
      if (/^agy review:\s*STALE\b/i.test(head)) return 'stale'
      if (/^agy review:\s*FAIL\b/i.test(head)) return 'fail'
      if (/^agy review:\s*PASS with notes/i.test(head)) return 'pass_with_notes'
      if (/^agy review:\s*PASS\b/i.test(head)) return 'pass'
      return undefined
    }

    function reviewReportNormalizeVerdict(review, findings) {
      const record = reviewReportIsRecord(review) ? review : {}
      const kind = reviewReportVerdictToken(record.verdictKind)
      const verdict = reviewReportVerdictToken(record.verdict)
      const hasNotes = record.notes === true
      const partial = record.partial === true
      const stale = record.stale === true
      if (stale || verdict === 'stale' || kind === 'stale') return 'stale'
      if (verdict === 'fail' || kind === 'fail') return 'fail'
      if (partial || kind === 'partial') return 'partial'
      if (hasNotes || verdict === 'pass_with_notes' || kind === 'pass_with_notes') return 'pass_with_notes'
      if (verdict === 'pass' || kind === 'pass') return 'pass'
      const text = reviewReportTrim(record.head).length > 0
        ? record.head
        : (typeof record.review === 'string' ? record.review : '')
      const fromText = reviewReportHeaderVerdict(text)
      if (fromText !== undefined) return fromText
      if (Array.isArray(findings) && findings.length > 0) {
        return findings.some(item => item.severity === 'blocker' || item.severity === 'major')
          ? 'fail'
          : 'pass_with_notes'
      }
      return 'unknown'
    }

    function reviewReportLooksLikePath(token) {
      return /^\S+$/.test(token)
        && (token.includes('/') || token.includes('\\') || /\.[A-Za-z0-9]{1,10}(?::\d+)?$/.test(token))
    }

    function reviewReportNormalizeFinding(finding) {
      if (!reviewReportIsRecord(finding)) return undefined
      const rawSeverity = reviewReportTrim(finding.severity).toLowerCase()
      const severity = REVIEW_REPORT_SEVERITIES.includes(rawSeverity) ? rawSeverity : 'major'
      let problem = reviewReportTrim(finding.problem)
      if (problem.length === 0) return undefined
      let file = reviewReportTrim(finding.file)
      if (file.length === 0) file = undefined
      let line = typeof finding.line === 'number' && Number.isFinite(finding.line)
        ? Math.trunc(finding.line)
        : undefined
      if (file === undefined && line === undefined) {
        // Client `parseReviewText` keeps `(file:line)` inside the problem text;
        // split it the same way the server parser does so reports carry
        // structured file/line fields.
        const located = /^(.*)\s\(([^()]+?)(?::(\d+))?\)$/.exec(problem)
        if (located !== null) {
          const candidate = located[2]
          if (located[3] !== undefined || reviewReportLooksLikePath(candidate)) {
            problem = located[1].trim()
            file = candidate
            if (located[3] !== undefined) line = Number(located[3])
          }
        }
      }
      const fix = reviewReportTrim(finding.fix)
      const evolution = reviewReportTrim(finding.evolution)
      return {
        severity,
        ...file === undefined ? {} : { file },
        ...line === undefined ? {} : { line },
        problem,
        ...fix.length === 0 ? {} : { fix },
        ...evolution.length === 0 ? {} : { evolution },
      }
    }

    function reviewReportNormalizeFindings(value) {
      const out = []
      for (const finding of Array.isArray(value) ? value : []) {
        const normalized = reviewReportNormalizeFinding(finding)
        if (normalized !== undefined) out.push(normalized)
      }
      return out
    }

    function reviewReportNormalizePreflight(raw) {
      if (raw === undefined || raw === null || typeof raw === 'boolean') return undefined
      if (typeof raw === 'string') {
        let text = raw.trim().replace(/^[✓✔]\s*/, '')
        if (text.length === 0) return undefined
        const out = {}
        const suffix = /\s+in\s+([\d.]+)\s*(ms|s)\s*$/i.exec(text)
        if (suffix !== null) {
          const amount = Number(suffix[1])
          if (Number.isFinite(amount) && amount >= 0) {
            out.ms = Math.round(amount * (suffix[2].toLowerCase() === 's' ? 1000 : 1))
            text = text.slice(0, suffix.index).trim()
          }
        }
        if (text.length > 0) out.command = text
        return Object.keys(out).length > 0 ? out : undefined
      }
      if (!reviewReportIsRecord(raw)) return undefined
      const out = {}
      const command = reviewReportTrim(raw.command)
      if (command.length > 0) out.command = command
      const ms = reviewReportNonNegative(raw.ms)
      if (ms !== undefined) out.ms = ms
      const summary = reviewReportTrim(raw.summary)
      if (summary.length > 0) out.summary = summary
      const rawEvidence = raw.evidence ?? raw.tail
      if (rawEvidence !== undefined && rawEvidence !== null) {
        if (typeof rawEvidence === 'string') {
          const evidence = reviewReportTrim(rawEvidence)
          if (evidence.length > 0) out.evidence = evidence
        } else {
          const evidence = reviewReportJsonSafe(rawEvidence)
          if (evidence !== undefined) out.evidence = evidence
        }
      }
      return Object.keys(out).length > 0 ? out : undefined
    }

    function reviewReportNormalizeTokens(raw) {
      if (raw === undefined || raw === null) return undefined
      if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? { total: raw } : undefined
      if (!reviewReportIsRecord(raw)) return undefined
      const pick = (names) => {
        for (const name of names) {
          const value = raw[name]
          if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
        }
        return undefined
      }
      const out = {}
      const input = pick(['input', 'input_tokens', 'inputTokens'])
      const output = pick(['output', 'output_tokens', 'outputTokens'])
      const cached = pick(['cached', 'cached_tokens', 'cache_read_tokens', 'cache_read_input_tokens'])
      const thinking = pick(['thinking', 'thinking_tokens', 'thinkingTokens'])
      const total = pick(['total', 'total_tokens', 'totalTokens'])
      if (input !== undefined) out.input = input
      if (output !== undefined) out.output = output
      if (cached !== undefined) out.cached = cached
      if (thinking !== undefined) out.thinking = thinking
      if (total !== undefined) out.total = total
      if (Object.keys(out).length > 0) return out
      const clone = reviewReportJsonSafe(raw)
      return reviewReportIsRecord(clone) && Object.keys(clone).length > 0 ? clone : undefined
    }

    function reviewReportParseText(rawText) {
      const lines = String(rawText ?? '').split(/\r?\n/)
      const headIndex = lines.findIndex(line => /^agy review:\s*(?:PASS|FAIL|STALE)\b/i.test(line))
      const start = headIndex === -1 ? 0 : headIndex
      const head = lines[start] ?? ''
      const findings = []
      const summaryLines = []
      let current
      let seenFinding = false
      let partial = false
      let scope
      let foot
      for (let index = start + 1; index < lines.length; index += 1) {
        const line = lines[index]
        const findingMatch = /^- \[(blocker|major|minor|nit)\]\s+(.+)$/i.exec(line)
        if (findingMatch !== null) {
          seenFinding = true
          current = { severity: findingMatch[1].toLowerCase(), problem: findingMatch[2].trim() }
          findings.push(current)
          continue
        }
        const fixMatch = /^\s+fix:\s+(.+)$/i.exec(line)
        if (fixMatch !== null) {
          if (current !== undefined) current.fix = fixMatch[1].trim()
          continue
        }
        if (/^scope:\s+/i.test(line)) {
          foot = line.trim()
          scope = line.replace(/^scope:\s+/i, '').split(' · ')[0].trim()
          continue
        }
        if (/^PARTIAL REVIEW\b/.test(line)) {
          partial = true
          continue
        }
        if (/^Fix every blocker and major/i.test(line)) continue
        if (/^The quality gate stays closed\b/i.test(line)) continue
        if (/^Call agy_review again on the current state\./i.test(line)) continue
        if (/^⚠\s*agy budget warning:/i.test(line)) continue
        if (!seenFinding && line.trim().length > 0) summaryLines.push(line.trim())
      }
      const out = {
        head,
        summary: summaryLines.join(' '),
        findings,
      }
      const verdict = reviewReportHeaderVerdict(head)
      if (verdict !== undefined) out.verdict = verdict
      if (partial) out.partial = true
      if (scope !== undefined && scope.length > 0) out.scope = scope
      if (foot !== undefined) out.foot = foot
      return out
    }

    /**
     * Build the versioned plain-JSON review report (OBS-01).
     * @param review - a runtime review record, review tool value, parseReviewText
     *   result, or raw rendered review text.
     * @param meta - optional metadata (`sessionId`, `exportedAt`, `model`,
     *   `effort`, `ms`, `tokens`, `preflight`, `redactedCount`).
     */
    function buildReviewReport(review, meta = {}) {
      const metaRecord = reviewReportIsRecord(meta) ? meta : {}
      let source = typeof review === 'string'
        ? reviewReportParseText(review)
        : (reviewReportIsRecord(review) ? review : {})
      if (reviewReportTrim(source.summary).length === 0 && typeof source.review === 'string' && source.review.length > 0) {
        // A review value that only carries its rendered text still yields a
        // summary (and findings, when missing) without changing the panel copy.
        const rendered = reviewReportParseText(source.review)
        if (rendered.summary.length > 0) source = { ...source, summary: rendered.summary }
        if (!Array.isArray(source.findings) && rendered.findings.length > 0) source = { ...source, findings: rendered.findings }
      }
      const pick = (key) => (source[key] !== undefined ? source[key] : metaRecord[key])
      const findings = reviewReportNormalizeFindings(pick('findings'))
      const verdict = reviewReportNormalizeVerdict(source, findings)
      const report = {
        schemaVersion: REVIEW_REPORT_SCHEMA_VERSION,
        exportedAt: reviewReportExportedAt(metaRecord.exportedAt),
      }
      const sessionId = reviewReportTrim(pick('sessionId'))
      if (sessionId.length > 0) report.sessionId = sessionId
      report.verdict = verdict
      report.summary = reviewReportTrim(pick('summary'))
      let round = reviewReportNonNegative(pick('round'))
      if (round === undefined || round < 1) {
        const headText = reviewReportTrim(source.head).length > 0
          ? source.head
          : (typeof source.review === 'string' ? source.review : (typeof review === 'string' ? review : ''))
        const match = /\(round (\d+)\)/.exec(headText)
        if (match !== null) round = Number(match[1])
      }
      if (round !== undefined && round >= 1) report.round = Math.trunc(round)
      const cycle = reviewReportNonNegative(pick('cycle'))
      if (cycle !== undefined && cycle >= 1) report.cycle = Math.trunc(cycle)
      let scope = reviewReportTrim(pick('scope'))
      if (scope.length === 0) {
        const foot = reviewReportTrim(source.foot)
        if (/^scope:\s*/i.test(foot)) scope = foot.replace(/^scope:\s*/i, '').split(' · ')[0].trim()
      }
      if (scope.length > 0) report.scope = scope
      const model = reviewReportTrim(pick('model'))
      if (model.length > 0) report.model = model
      const effort = reviewReportTrim(pick('effort'))
      if (effort.length > 0) report.effort = effort
      const msRaw = pick('ms') ?? source.durationMs ?? metaRecord.durationMs
      const ms = reviewReportNonNegative(msRaw)
      if (ms !== undefined) report.ms = ms
      const tokens = reviewReportNormalizeTokens(pick('tokens'))
      if (tokens !== undefined) report.tokens = tokens
      const rawCost = pick('cost')
      if (typeof rawCost === 'string' && rawCost.trim().length > 0) report.cost = rawCost.trim()
      else if (typeof rawCost === 'number' && Number.isFinite(rawCost)) report.cost = rawCost
      const preflight = reviewReportNormalizePreflight(pick('preflight'))
      if (preflight !== undefined) report.preflight = preflight
      const redacted = reviewReportNonNegative(pick('redactedCount'))
      report.redactedCount = redacted === undefined ? 0 : Math.trunc(redacted)
      report.findings = findings
      return report
    }

    function reviewReportLabel(t, key, fallback) {
      let value
      try {
        value = typeof t === 'function' ? t(key) : (reviewReportIsRecord(t) ? t[key] : undefined)
      } catch {
        value = undefined
      }
      return typeof value === 'string' && value.length > 0 && value !== key ? value : fallback
    }

    function reviewReportVerdictText(verdict) {
      switch (verdict) {
        case 'pass': return 'PASS'
        case 'pass_with_notes': return 'PASS WITH NOTES'
        case 'fail': return 'FAIL'
        case 'stale': return 'STALE'
        case 'partial': return 'PARTIAL'
        default: return 'UNKNOWN'
      }
    }

    function reviewReportSeverityTitle(severity, t) {
      if (severity === 'blocker') return reviewReportLabel(t, 'reviewReportSeverityBlocker', 'Blocker')
      if (severity === 'major') return reviewReportLabel(t, 'reviewReportSeverityMajor', 'Major')
      if (severity === 'minor') return reviewReportLabel(t, 'reviewReportSeverityMinor', 'Minor')
      if (severity === 'nit') return reviewReportLabel(t, 'reviewReportSeverityNit', 'Nit')
      return reviewReportLabel(t, `reviewReportSeverity${String(severity ?? '').slice(0, 1).toUpperCase()}${String(severity ?? '').slice(1)}`, String(severity ?? 'Other'))
    }

    function reviewReportDurationText(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return undefined
      if (ms < 1000) return `${Math.round(ms)}ms`
      if (ms < 60_000) {
        const seconds = ms / 1000
        const rounded = Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)
        return `${rounded}s (${Math.round(ms)} ms)`
      }
      const totalSeconds = Math.round(ms / 1000)
      const minutes = Math.floor(totalSeconds / 60)
      const seconds = totalSeconds % 60
      const clock = seconds === 0 ? `${minutes}m` : `${minutes}m ${String(seconds).padStart(2, '0')}s`
      return `${clock} (${Math.round(ms)} ms)`
    }

    function reviewReportTokensText(tokens, t) {
      if (typeof tokens === 'number' && Number.isFinite(tokens)) return `${tokens} total`
      if (!reviewReportIsRecord(tokens)) return undefined
      const parts = []
      const input = reviewReportNonNegative(tokens.input)
      const output = reviewReportNonNegative(tokens.output)
      const cached = reviewReportNonNegative(tokens.cached)
      const thinking = reviewReportNonNegative(tokens.thinking)
      const total = reviewReportNonNegative(tokens.total)
      if (input !== undefined) parts.push(`${Math.trunc(input)} ${reviewReportLabel(t, 'reviewReportTokensInput', 'input')}`)
      if (output !== undefined) parts.push(`${Math.trunc(output)} ${reviewReportLabel(t, 'reviewReportTokensOutput', 'output')}`)
      if (cached !== undefined) {
        let text = `${Math.trunc(cached)} ${reviewReportLabel(t, 'reviewReportTokensCached', 'cached')}`
        if (input !== undefined) {
          const denominator = input + cached
          if (denominator > 0) text += ` (${Math.round((cached / denominator) * 100)}%)`
        }
        parts.push(text)
      }
      if (thinking !== undefined) parts.push(`${Math.trunc(thinking)} ${reviewReportLabel(t, 'reviewReportTokensThinking', 'thinking')}`)
      if (total !== undefined) parts.push(`${Math.trunc(total)} total`)
      return parts.length > 0 ? parts.join(' · ') : undefined
    }

    function reviewReportEscapeText(value) {
      return String(value ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
        .replace(/\s*\n+\s*/g, ' ')
        .trim()
        .replace(/([\\`*_\[\]<>])/g, '\\$1')
    }

    function reviewReportCodeSpan(value) {
      const tick = String.fromCharCode(96)
      const text = String(value ?? '').replace(/[\r\n]+/g, ' ').trim()
      if (text.length === 0) return ''
      if (!text.includes(tick)) return `${tick}${text}${tick}`
      return `${tick}${tick} ${text.split(tick).join(' ')} ${tick}${tick}`
    }

    function reviewReportFence(text) {
      const tick = String.fromCharCode(96)
      const runs = String(text ?? '').match(new RegExp(`${tick}+`, 'g')) ?? []
      let length = 3
      for (const run of runs) length = Math.max(length, run.length + 1)
      return tick.repeat(length)
    }

    function reviewReportFindingLocation(finding) {
      if (!reviewReportIsRecord(finding)) return ''
      const file = reviewReportTrim(finding.file)
      const line = typeof finding.line === 'number' && Number.isFinite(finding.line)
        ? Math.trunc(finding.line)
        : undefined
      if (file.length > 0) return line === undefined ? file : `${file}:${line}`
      if (line !== undefined) return `line ${line}`
      return ''
    }

    /**
     * Render a review report as PR-ready Markdown (OBS-01).
     * @param report - `buildReviewReport()` output (or an equivalent plain object).
     * @param t - optional locale lookup; missing keys fall back to English.
     */
    function formatReviewReportMarkdown(report, t) {
      const source = reviewReportIsRecord(report) ? report : {}
      const label = (key, fallback) => reviewReportLabel(t, key, fallback)
      const verdict = REVIEW_REPORT_VERDICTS.includes(source.verdict)
        ? source.verdict
        : reviewReportNormalizeVerdict(source, Array.isArray(source.findings) ? source.findings : [])
      const lines = []
      lines.push(`# ${label('reviewReportTitle', 'Review Report')}: ${reviewReportVerdictText(verdict)}`)
      lines.push('')
      const summary = reviewReportTrim(source.summary)
      if (summary.length > 0) {
        lines.push(reviewReportEscapeText(summary))
        lines.push('')
      }

      const meta = []
      const round = reviewReportNonNegative(source.round)
      if (round !== undefined) meta.push(`- **${label('reviewReportRound', 'Round')}:** ${Math.trunc(round)}`)
      const cycle = reviewReportNonNegative(source.cycle)
      if (cycle !== undefined) meta.push(`- **${label('reviewReportCycle', 'Cycle')}:** ${Math.trunc(cycle)}`)
      const scope = reviewReportTrim(source.scope)
      if (scope.length > 0) meta.push(`- **${label('reviewReportScope', 'Scope')}:** ${reviewReportEscapeText(scope)}`)
      const model = reviewReportTrim(source.model)
      if (model.length > 0) meta.push(`- **${label('reviewReportModel', 'Model')}:** ${reviewReportEscapeText(model)}`)
      const effort = reviewReportTrim(source.effort)
      if (effort.length > 0) meta.push(`- **${label('reviewReportEffort', 'Effort')}:** ${reviewReportEscapeText(effort)}`)
      const duration = reviewReportDurationText(source.ms)
      if (duration !== undefined) meta.push(`- **${label('reviewReportDuration', 'Duration')}:** ${duration}`)
      const tokensText = reviewReportTokensText(source.tokens, t)
      if (tokensText !== undefined) meta.push(`- **${label('reviewReportTokens', 'Tokens')}:** ${tokensText}`)
      if (typeof source.cost === 'string' && source.cost.trim().length > 0) {
        meta.push(`- **${label('reviewReportCost', 'Cost')}:** ${reviewReportEscapeText(source.cost)}`)
      } else if (typeof source.cost === 'number' && Number.isFinite(source.cost)) {
        meta.push(`- **${label('reviewReportCost', 'Cost')}:** ${source.cost}`)
      }
      const redacted = reviewReportNonNegative(source.redactedCount)
      if (redacted !== undefined && redacted > 0) {
        meta.push(`- **${label('reviewReportRedacted', 'Redacted')}:** ${Math.trunc(redacted)}`)
      }
      const sessionId = reviewReportTrim(source.sessionId)
      if (sessionId.length > 0) meta.push(`- **${label('reviewReportSession', 'Session')}:** ${reviewReportEscapeText(sessionId)}`)
      const exportedAt = reviewReportTrim(source.exportedAt)
      if (exportedAt.length > 0) meta.push(`- **${label('reviewReportExported', 'Exported')}:** ${reviewReportEscapeText(exportedAt)}`)
      if (meta.length > 0) {
        lines.push(`## ${label('reviewReportDetails', 'Details')}`)
        lines.push('')
        lines.push(...meta)
        lines.push('')
      }

      const preflight = reviewReportNormalizePreflight(source.preflight)
      if (preflight !== undefined) {
        lines.push(`## ${label('reviewReportPreflight', 'Preflight')}`)
        lines.push('')
        if (preflight.command !== undefined) {
          lines.push(`- **${label('reviewReportPreflightCommand', 'Command')}:** ${reviewReportCodeSpan(preflight.command)}`)
        }
        const preflightMs = reviewReportDurationText(preflight.ms)
        if (preflightMs !== undefined) {
          lines.push(`- **${label('reviewReportPreflightDuration', 'Duration')}:** ${preflightMs}`)
        }
        if (preflight.summary !== undefined) {
          lines.push(`- **${label('reviewReportPreflightSummary', 'Summary')}:** ${reviewReportEscapeText(preflight.summary)}`)
        }
        if (preflight.evidence !== undefined) {
          let evidenceText
          try {
            evidenceText = typeof preflight.evidence === 'string'
              ? preflight.evidence.replace(/\r\n?/g, '\n')
              : `${JSON.stringify(preflight.evidence, null, 2)}\n`
          } catch {
            evidenceText = undefined
          }
          if (evidenceText !== undefined) {
            lines.push(`- **${label('reviewReportPreflightEvidence', 'Evidence')}:**`)
            lines.push('')
            const fence = reviewReportFence(evidenceText)
            lines.push(`${fence}text`)
            lines.push(...evidenceText.replace(/\n+$/, '').split('\n'))
            lines.push(fence)
          }
        }
        lines.push('')
      }

      const findings = reviewReportNormalizeFindings(source.findings)
      lines.push(`## ${label('reviewReportFindings', 'Findings')}`)
      lines.push('')
      if (findings.length === 0) {
        lines.push(`_${label('reviewReportNoFindings', 'No findings.')}_`)
        lines.push('')
      } else {
        const groups = new Map()
        for (const finding of findings) {
          if (!groups.has(finding.severity)) groups.set(finding.severity, [])
          groups.get(finding.severity).push(finding)
        }
        const order = REVIEW_REPORT_SEVERITIES
        const extras = [...groups.keys()].filter(key => !order.includes(key)).sort()
        for (const severity of [...order, ...extras]) {
          const items = groups.get(severity)
          if (items === undefined) continue
          lines.push(`### ${reviewReportSeverityTitle(severity, t)} (${items.length})`)
          lines.push('')
          for (const finding of items) {
            const location = reviewReportFindingLocation(finding)
            const where = location.length > 0 ? ` ${reviewReportEscapeText(location)}` : ''
            lines.push(`- [${finding.severity}]${where} — ${reviewReportEscapeText(finding.problem)}`)
            if (finding.fix !== undefined) {
              lines.push(`  - ${label('reviewReportFix', 'Fix')}: ${reviewReportEscapeText(finding.fix)}`)
            }
            if (finding.evolution !== undefined) {
              lines.push(`  - ${label('reviewReportEvolution', 'Evolution')}: ${reviewReportEscapeText(finding.evolution)}`)
            }
          }
          lines.push('')
        }
      }
      const text = lines.join('\n').replace(/[ \t]+\n/g, '\n').trimEnd()
      return `${text}\n`
    }

    /** Pretty-print a report as JSON with a trailing newline. */
    function formatReviewReportJson(report) {
      const value = report === undefined ? {} : report
      try {
        const text = JSON.stringify(value, null, 2)
        return text === undefined ? '{}\n' : `${text}\n`
      } catch {
        return '{}\n'
      }
    }

    function reviewReportSafeFilename(filename) {
      let text = typeof filename === 'string' ? filename.trim() : ''
      if (text.length === 0) return 'review-report.json'
      text = text.replace(/\\/g, '/').split('/').pop() ?? ''
      text = text
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/[<>:"/\\|?*]+/g, '-')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s-]+|[.\s]+$/g, '')
      if (text.length > 120) {
        const dot = text.lastIndexOf('.')
        const extension = dot > 0 && text.length - dot <= 12 ? text.slice(dot) : ''
        text = `${text.slice(0, 120 - extension.length)}${extension}`
      }
      return text.length > 0 ? text : 'review-report.json'
    }

    /**
     * Trigger a browser download of JSON text with a sanitized filename.
     * Safe no-op returning false when DOM/URL/Blob APIs are unavailable.
     */
    function triggerJsonDownload(filename, jsonText, env) {
      const root = typeof globalThis !== 'undefined' ? globalThis : undefined
      const scope = env !== null && typeof env === 'object' ? env : undefined
      const doc = scope?.document ?? scope?.window?.document ?? root?.document
      const urlApi = scope?.URL ?? scope?.window?.URL ?? root?.URL
      const BlobCtor = scope?.Blob ?? scope?.window?.Blob ?? root?.Blob
      if (doc === undefined || doc === null || typeof doc.createElement !== 'function') return false
      if (urlApi === undefined || urlApi === null || typeof urlApi.createObjectURL !== 'function') return false
      if (typeof BlobCtor !== 'function') return false
      let text
      try {
        if (typeof jsonText === 'string') text = jsonText
        else if (jsonText === undefined || jsonText === null) text = ''
        else text = `${JSON.stringify(jsonText, null, 2)}\n`
      } catch {
        return false
      }
      const safeName = reviewReportSafeFilename(filename)
      let href
      try {
        const blob = new BlobCtor([text], { type: 'application/json;charset=utf-8' })
        href = urlApi.createObjectURL(blob)
        if (typeof href !== 'string' || href.length === 0) return false
        const anchor = doc.createElement('a')
        if (anchor === undefined || anchor === null) return false
        anchor.href = href
        anchor.download = safeName
        if (anchor.style !== undefined && anchor.style !== null) anchor.style.display = 'none'
        if (anchor.rel !== undefined || 'rel' in anchor) anchor.rel = 'noopener'
        const body = doc.body
        let appended = false
        try {
          if (body !== undefined && body !== null && typeof body.appendChild === 'function') {
            body.appendChild(anchor)
            appended = true
          }
          if (typeof anchor.click === 'function') {
            anchor.click()
            return true
          }
          return false
        } finally {
          if (appended && body !== undefined && body !== null && typeof body.removeChild === 'function') {
            try { body.removeChild(anchor) } catch {}
          }
        }
      } catch {
        return false
      } finally {
        if (typeof href === 'string' && href.length > 0 && typeof urlApi.revokeObjectURL === 'function') {
          try { urlApi.revokeObjectURL(href) } catch {}
        }
      }
    }
    /** Route the Host row registers for the quick-configuration API. */
    const ROUTE = '/api/agy-mode'

    /** Fetch live configuration + session preset status. */
    async function fetchConfig(sessionId, options = {}) {
      const suffix = typeof sessionId === 'string' && sessionId.length > 0
        ? `?sessionId=${encodeURIComponent(sessionId)}`
        : ''
      const response = await fetch(`${ROUTE}/config${suffix}`, {
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
        ...options?.signal === undefined ? {} : { signal: options.signal },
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
     * Run one manual orchestration control.
     *
     * Only the user can reach this: it is a click in the panel, never a tool the
     * model can call. The Host route answers with a fresh snapshot, which the
     * caller can apply immediately instead of waiting for the next poll.
     */
    async function postOrchestrationAction(sessionId, action, extra = {}) {
      const response = await fetch(`${ROUTE}/orchestration`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sessionId, action, ...extra }),
      })
      if (!response.ok) {
        let detail
        try {
          const body = await response.json()
          detail = typeof body?.message === 'string' ? body.message : undefined
        } catch {}
        throw new Error(detail ?? `HTTP ${response.status}`)
      }
      return response.json()
    }

    /** Run the Host-side, manual-only environment self-check. */
    async function postDoctor(sessionId) {
      const response = await fetch(`${ROUTE}/doctor`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {}),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** PERF-03: run the Host-side manual `agy usage --json` probe. */
    async function postUsage(sessionId) {
      const response = await fetch(`${ROUTE}/usage`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {}),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** PERF-04: manual conversation inventory or cleanup (`clean` / `compact`). */
    async function postConversations(sessionId, action, extra = {}) {
      const payload = {
        ...typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {},
        ...typeof action === 'string' && action.length > 0 ? { action } : {},
        ...extra,
      }
      const response = await fetch(`${ROUTE}/conversations`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** PERF-02: probe installed agents or export the read-only templates. */
    async function postAgents(sessionId, action = 'list') {
      const response = await fetch(`${ROUTE}/agents`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          ...typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {},
          action,
        }),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Live handles shared across the browser bundle (bound in apply). */
    let snapshotHub
    let configStore
    function bindStores(nextConfigStore, nextSnapshotHub) {
      configStore = nextConfigStore
      snapshotHub = nextSnapshotHub
    }

    /** How long a copied button reports success before it resets itself. */
    const COPY_FEEDBACK_MS = 1800

    /**
     * Shared clipboard feedback (UI-24): mark copied, then reset after 1800ms.
     * Every copy control uses this hook so none of them sticks on "copied"
     * forever, and callers reset it immediately when their source changes.
     */
    function useCopyFeedback(duration = COPY_FEEDBACK_MS) {
      const [copied, setCopied] = useState(false)
      const timerRef = useRef(undefined)
      const cancel = () => {
        if (timerRef.current !== undefined) {
          cancelLater(timerRef.current)
          timerRef.current = undefined
        }
      }
      useEffect(() => () => cancel(), [])
      const markCopied = useCallback(() => {
        setCopied(true)
        cancel()
        timerRef.current = later(() => {
          timerRef.current = undefined
          setCopied(false)
        }, duration)
      }, [duration])
      const reset = useCallback(() => {
        cancel()
        setCopied(false)
      }, [])
      return { copied, markCopied, reset }
    }

    /** Read a Cordis service without letting an absent registry throw during load. */
    function serviceOf(target, name) {
      try {
        return target?.get?.(name)
      } catch {
        return undefined
      }
    }

    /**
     * The host's "open this file" capability, when one is exposed (UI-07).
     *
     * DSH does not expose a file-opening service in every version, so this is
     * feature detection over the client services a host may provide. When no
     * opener exists callers keep plain text instead of a dead control.
     */
    function findHostFileOpener(target) {
      const services = ['fileViewer', 'fileOpener', 'documentPreview', 'workspaceFiles', 'editor', 'workspaceController']
      for (const name of services) {
        const service = serviceOf(target, name)
        if (service === undefined || service === null) continue
        for (const method of ['openFile', 'openDocument', 'open']) {
          if (typeof service[method] === 'function') {
            return (file, line) => service[method](file, line)
          }
        }
      }
      return undefined
    }

    /** Ask the host to open a file location; a failing opener never throws into the UI. */
    function openHostFile(target, file, line) {
      if (typeof file !== 'string' || file.length === 0) return false
      const opener = findHostFileOpener(target)
      if (opener === undefined) return false
      try {
        const result = opener(file, typeof line === 'number' ? line : undefined)
        if (result !== undefined && typeof result.catch === 'function') result.catch(() => {})
        return true
      } catch {
        return false
      }
    }

    /** Browser timers when present, so one helper serves the bundle and the vm tests. */
    function later(callback, delay) {
      const handle = (typeof window !== 'undefined' && typeof window.setTimeout === 'function')
        ? window.setTimeout(callback, delay)
        : setTimeout(callback, delay)
      // A Node timer must not hold the process open; a browser handle is a number.
      try { handle?.unref?.() } catch {}
      return handle
    }

    function cancelLater(handle) {
      if (handle === undefined) return
      try {
        if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
          window.clearTimeout(handle)
          return
        }
      } catch {}
      clearTimeout(handle)
    }

    /**
     * Which mounted quick-config host should render the dialog for a session.
     *
     * The dialog used to be handed to a host id picked from the command's own
     * idea of where it runs (`header:<sid>`), which is not mounted on a home /
     * blank session — the dialog opened into nothing. The hosts register
     * themselves instead, and the pick prefers the surface that is actually
     * there for this session.
     * @param mounted - Set of mounted host ids.
     * @param sessionId - the session the dialog was opened for.
     */
    function pickDialogHost(mounted, sessionId) {
      const hosts = mounted instanceof Set ? mounted : new Set(Array.isArray(mounted) ? mounted : [])
      const sid = typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : undefined
      const candidates = []
      if (sid !== undefined) {
        candidates.push(`header:${sid}`, `hero:${sid}`, `orchestration:${sid}`, `sidebar:${sid}`)
        for (const hostId of hosts) {
          if (typeof hostId === 'string' && hostId.endsWith(`:${sid}`)) candidates.push(hostId)
        }
      }
      candidates.push('sidebar-global')
      for (const hostId of hosts) candidates.push(hostId)
      for (const candidate of candidates) {
        if (hosts.has(candidate)) return candidate
      }
      return undefined
    }

    /**
     * Clamp the selected review round into the list actually rendered.
     *
     * A task can hold more rounds than the next task the reused panel shows, so
     * a remembered index would point past the end and the review section would
     * disappear. `-1` means "no review to show".
     */
    function clampReviewIndex(raw, length) {
      if (typeof length !== 'number' || !Number.isFinite(length) || length <= 0) return -1
      const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : length - 1
      return Math.min(Math.max(0, Math.trunc(value)), length - 1)
    }

    /** Shared client store for agy config, session preset state, and modal hosts. */
    function createConfigStore(ctx) {
      /** Upper bound of cached session configs (V1.1.1-FIX-08). */
      const MAX_CONFIG_CACHE = 200
      const cache = new Map()
      const inflight = new Map()
      /** Abort handles for loads in flight, one per key. */
      const loadControllers = new Map()
      /** Monotonic per-key load sequence: a stale response must not overwrite a newer one. */
      const loadSeq = new Map()
      const listeners = new Set()

      /**
       * Write one cache entry and enforce the LRU bound.
       *
       * A long-lived page can load a config for every session it ever shows;
       * the cache used to grow without limit. The entry just written (the
       * session being viewed) is never the one evicted.
       */
      const remember = (key, data) => {
        if (cache.has(key)) cache.delete(key)
        cache.set(key, data)
        while (cache.size > MAX_CONFIG_CACHE) {
          const oldest = cache.keys().next().value
          if (oldest === undefined || oldest === key) break
          cache.delete(oldest)
        }
      }
      let dialogState = { open: false, sessionId: undefined, hostId: undefined, focusTier: undefined }
      /** Host ids currently mounted, so the dialog can be handed to one that is. */
      const mountedHosts = new Set()
      let sidebarReady = false
      let version = 0
      let doctorState = { loading: false, report: undefined, error: undefined }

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
        // A forced reload supersedes whatever is in flight for this key: abort
        // the old request so its late answer cannot compete with the new one
        // (V1.1.1-FIX-08). The sequence guard below is the second line of defence
        // for hosts whose fetch ignores `signal`.
        try { loadControllers.get(key)?.abort?.() } catch {}
        const controller = typeof AbortController === 'function' ? new AbortController() : undefined
        if (controller !== undefined) loadControllers.set(key, controller)
        const seq = (loadSeq.get(key) ?? 0) + 1
        loadSeq.set(key, seq)
        const pending = fetchConfig(sessionId, controller === undefined ? undefined : { signal: controller.signal }).then((data) => {
          if (loadSeq.get(key) !== seq) return cache.get(key)
          remember(key, data)
          notify()
          return data
        }).catch(() => cache.get(key)).finally(() => {
          // Only the request that still owns the slot may clear it. A newer
          // forced load has already replaced `inflight` (and its own `.finally`
          // will do the cleaning); deleting by sequence number could orphan it.
          if (inflight.get(key) === pending) inflight.delete(key)
          if (controller !== undefined && loadControllers.get(key) === controller) loadControllers.delete(key)
        })
        inflight.set(key, pending)
        return pending
      }

      const save = async (payload) => {
        const data = await postConfig(payload)
        const key = keyOf(payload?.sessionId)
        remember(key, data)
        if (payload?.scope === 'global' || payload?.alsoSaveDefault === true || payload?.refreshModels === true) {
          // A global write changes every other session's effective routes, and
          // patching just `defaults` in place would leave their `effective` tiers
          // stale. Dropping the entry makes the next read refetch the truth.
          for (const k of [...cache.keys()]) {
            if (k === key) continue
            cache.delete(k)
          }
        }
        // An activation change alters the orchestration snapshot immediately.
        // Refresh an already-open panel instead of waiting for the next poll.
        const activationChanged = typeof payload?.active === 'boolean'
          || typeof payload?.sessionActive === 'boolean'
          || payload?.clearActive === true
          || payload?.active === null
          || payload?.activation !== undefined
          || typeof payload?.enabledByDefault === 'boolean'
          || payload?.defaultPresets !== undefined
        if (activationChanged) {
          const globalActivationChanged = payload?.scope === 'global'
            || payload?.alsoSaveDefault === true
            || payload?.activation !== undefined
            || typeof payload?.enabledByDefault === 'boolean'
            || payload?.defaultPresets !== undefined
          if (globalActivationChanged) {
            snapshotHub?.refreshAll?.()
          } else if (typeof payload?.sessionId === 'string' && payload.sessionId.length > 0) {
            snapshotHub?.refresh?.(payload.sessionId)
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
        peek: (sessionId) => {
          const key = keyOf(sessionId)
          const value = cache.get(key)
          if (value !== undefined) {
            // Touch: reading a session makes it the most recent entry, so the
            // bound evicts the least recently *viewed* config.
            cache.delete(key)
            cache.set(key, value)
          }
          return value
        },
        isActive: (sessionId) => cache.get(keyOf(sessionId))?.active === true,
        /** Number of cached session configs; exposed so the bound is testable. */
        cacheSize: () => cache.size,
        load,
        save,
        /** Refetch every cached session after a global default changes. */
        refreshAll() {
          for (const key of [...cache.keys()]) {
            const sid = key === '__global__' ? undefined : key
            void load(sid, true)
          }
        },
        /** One-click session (or global, without a session) activation toggle. */
        setActive(sessionId, next) {
          const payload = typeof sessionId === 'string' && sessionId.length > 0
            ? { sessionId, scope: 'session', active: next === true }
            : { scope: 'global', active: next === true }
          return save(payload)
        },
        /** Manual environment check from `/agy`; the dialog renders its result. */
        async runDoctor(sessionId) {
          doctorState = { loading: true, report: undefined, error: undefined }
          notify()
          try {
            const report = await postDoctor(sessionId)
            doctorState = { loading: false, report, error: undefined }
          } catch (error) {
            doctorState = { loading: false, report: undefined, error: String(error?.message ?? error) }
          }
          notify()
          return doctorState.report
        },
        getDoctor: () => doctorState,
        registerHost(hostId) {
          if (typeof hostId !== 'string' || hostId.length === 0) return () => {}
          mountedHosts.add(hostId)
          // An open dialog with no owner yet claims the first host that mounts.
          if (dialogState.open && dialogState.hostId === undefined) {
            dialogState = { ...dialogState, hostId }
            notify()
          }
          return () => { mountedHosts.delete(hostId) }
        },
        openDialog(sessionId, hostId, focusTier) {
          dialogState = {
            open: true,
            sessionId,
            hostId: hostId ?? pickDialogHost(mountedHosts, sessionId),
            focusTier: typeof focusTier === 'string' && focusTier.length > 0 ? focusTier : undefined,
          }
          void load(sessionId, true)
          notify()
        },
        closeDialog() {
          if (!dialogState.open) return
          dialogState = { open: false, sessionId: undefined, hostId: undefined, focusTier: undefined }
          // A doctor result belongs to the visit that produced it; the next
          // quick-config open must not show a stale diagnosis.
          doctorState = { loading: false, report: undefined, error: undefined }
          notify()
        },
        getDialog: () => dialogState,
        /** Whether the right-sidebar tab could be registered on this host. */
        sidebarReady: () => sidebarReady,
        markSidebarReady(value) {
          const next = value === true
          if (next === sidebarReady) return
          sidebarReady = next
          notify()
        },
        /**
         * Open the orchestration panel for one session.
         *
         * `openTab` targets the session the sidebar is showing; when that is not
         * this session (the panel is per-session, so this matters), the explicitly
         * scoped opener is used instead. Returns whether anything was asked of the
         * sidebar, so a control can stay quiet rather than look broken.
         */
        openPanel(sessionId) {
          const sidebar = serviceOf(ctx, 'sidebarRight')
          if (sidebar === undefined) return false
          // Scoped first: `openTab` targets whatever session the sidebar is
          // already showing, which is wrong when the caller means another
          // session (the panel is per-session). Only fall back to the
          // unscoped opener when no scoped one is available.
          if (typeof sessionId === 'string' && sessionId.length > 0 && typeof sidebar.openTabIn === 'function') {
            try {
              sidebar.openTabIn(sessionId, ORCH_TAB_KIND)
              return true
            } catch {
              // Fall through to the unscoped opener.
            }
          }
          try {
            if (typeof sidebar.openTab === 'function') {
              sidebar.openTab(ORCH_TAB_KIND)
              return true
            }
          } catch {
            // Fall through to the scoped opener.
          }
          try {
            if (typeof sidebar.openTabIn === 'function' && typeof sessionId === 'string' && sessionId.length > 0) {
              sidebar.openTabIn(sessionId, ORCH_TAB_KIND)
              return true
            }
          } catch {}
          return false
        },
      }
    }

    function useStoreVersion(store) {
      const [ver, setVer] = useState(() => store.getVersion())
      useEffect(() => store.subscribe(() => setVer(store.getVersion())), [store])
      return ver
    }

    function useConfigState(sessionId, store = configStore) {
      useStoreVersion(store)
      const state = store.peek(sessionId)
      useEffect(() => {
        // A global save (or a form-driven default change) can invalidate
        // this session's cache while the pill stays mounted. Refetch when
        // the entry is gone instead of rendering null forever.
        if (state === undefined) void store.load(sessionId, false)
      }, [sessionId, state, store])
      return state
    }

    /** Whether the browser document says its window is not visible. */
    function desktopHidden(doc) {
      try {
        if (doc === undefined || doc === null) return false
        return doc.visibilityState === 'hidden' || doc.hidden === true
      } catch {
        return false
      }
    }

    /** Resolve the browser Notification constructor without touching it on load. */
    function notificationConstructor(view) {
      try {
        if (view !== undefined && view !== null && typeof view.Notification === 'function') return view.Notification
        if (typeof Notification === 'function') return Notification
      } catch {}
      return undefined
    }

    /** Read-only current browser notification permission, without ever prompting. */
    function currentDesktopNotificationPermission(options = {}) {
      const view = options.window ?? (typeof window !== 'undefined' ? window : undefined)
      const Ctor = options.Notification ?? notificationConstructor(view)
      if (typeof Ctor !== 'function') return 'unsupported'
      let permission
      try { permission = Ctor.permission } catch { return 'unsupported' }
      return permission === 'granted' || permission === 'denied' || permission === 'default'
        ? permission
        : 'unsupported'
    }

    /**
     * Ask for notification permission only from a user gesture (the settings
     * switch) or when it is already granted. Never called by snapshot updates.
     * A refusal or unsupported host resolves quietly to its current state.
     */
    function requestDesktopNotificationPermission(options = {}) {
      const view = options.window ?? (typeof window !== 'undefined' ? window : undefined)
      const Ctor = options.Notification ?? notificationConstructor(view)
      if (typeof Ctor !== 'function') return Promise.resolve('unsupported')
      if (Ctor.permission === 'granted') return Promise.resolve('granted')
      if (Ctor.permission !== 'default' || typeof Ctor.requestPermission !== 'function') {
        return Promise.resolve(typeof Ctor.permission === 'string' ? Ctor.permission : 'denied')
      }
      try {
        return Promise.resolve(Ctor.requestPermission()).then(result => result, () => 'denied')
      } catch {
        return Promise.resolve('denied')
      }
    }

    /**
     * Pure desktop notifier (UX-04). It receives already-current snapshots and
     * emits only generic, non-sensitive titles/bodies. Permissions are checked
     * at send time; default/denied means silence. Host notification capability
     * is preferred when supplied and browser Notification is the fallback.
     */
    function createDesktopNotifier(options = {}) {
      const now = typeof options.now === 'function' ? options.now : () => Date.now()
      const getDocument = typeof options.getDocument === 'function'
        ? options.getDocument
        : () => (typeof document !== 'undefined' ? document : undefined)
      const getWindow = typeof options.getWindow === 'function'
        ? options.getWindow
        : () => (typeof window !== 'undefined' ? window : undefined)
      const getNotification = typeof options.getNotification === 'function'
        ? options.getNotification
        : () => notificationConstructor(getWindow())
      const MAX_TRACKED_SESSIONS = 64
      const MAX_TRACKED_CALLS = 512
      const trackedCalls = new Map()
      const trackedGates = new Map()
      let disposed = false
      let config = {
        enabled: options.enabled !== false,
        thresholdSeconds: typeof options.thresholdSeconds === 'number' && Number.isFinite(options.thresholdSeconds)
          ? Math.max(1, Math.min(3600, Math.trunc(options.thresholdSeconds)))
          : 30,
        t: typeof options.t === 'function' ? options.t : undefined,
        hostNotify: typeof options.hostNotify === 'function' ? options.hostNotify : undefined,
      }
      const lookup = key => (typeof config.t === 'function' ? config.t(key) : key)
      const isHidden = () => desktopHidden(getDocument())
      const send = (kind) => {
        if (disposed || config.enabled !== true || !isHidden()) return false
        const title = lookup(kind === 'gate' ? 'notifyGateTitle' : 'notifyCallTitle')
        const body = lookup(kind === 'gate' ? 'notifyGateBody' : 'notifyCallBody')
        if (typeof config.hostNotify === 'function') {
          try {
            const result = config.hostNotify({ kind, title, body })
            if (result !== undefined && result !== null && typeof result.then === 'function') result.catch(() => {})
            return true
          } catch {}
        }
        const Ctor = getNotification()
        if (typeof Ctor !== 'function' || Ctor.permission !== 'granted') return false
        try {
          new Ctor(title, { body })
          return true
        } catch {
          return false
        }
      }
      const remember = (map, key, value, limit) => {
        map.set(key, value)
        while (map.size > limit) {
          const oldest = map.keys().next().value
          if (oldest === undefined) break
          map.delete(oldest)
        }
      }
      const observe = (snapshot) => {
        if (disposed || snapshot === null || typeof snapshot !== 'object') return
        const sid = typeof snapshot.sessionId === 'string' && snapshot.sessionId.length > 0 ? snapshot.sessionId : '__global__'
        const at = now()
        const calls = Array.isArray(snapshot.calls) ? snapshot.calls : []
        const present = new Set()
        for (const call of calls) {
          const id = typeof call?.id === 'string' ? call.id : (typeof call?.callId === 'string' ? call.callId : undefined)
          if (id === undefined) continue
          const key = `${sid}:${id}`
          present.add(key)
          const stateName = typeof call.state === 'string' ? call.state.toLowerCase() : ''
          const startedAt = typeof call.startedAt === 'number' && Number.isFinite(call.startedAt) ? call.startedAt : undefined
          let record = trackedCalls.get(key)
          if (record === undefined) {
            record = {
              firstSeenAt: at,
              startedAt: startedAt ?? (stateName === 'running' ? at : undefined),
              seenRunning: stateName === 'running',
              handled: false,
            }
            remember(trackedCalls, key, record, MAX_TRACKED_CALLS)
          }
          if (stateName === 'running') {
            record.seenRunning = true
            if (record.startedAt === undefined) record.startedAt = startedAt ?? at
            continue
          }
          if (record.handled) continue
          if (stateName === 'canceled' || stateName === 'cancelled') {
            record.handled = true
            continue
          }
          if (stateName !== 'done' && stateName !== 'error' && stateName !== 'failed') continue
          record.handled = true
          if (!record.seenRunning) continue
          const endedAt = typeof call.endedAt === 'number' && Number.isFinite(call.endedAt) ? call.endedAt : at
          const explicit = typeof call.ms === 'number' && Number.isFinite(call.ms) ? call.ms
            : (typeof call.durationMs === 'number' && Number.isFinite(call.durationMs) ? call.durationMs : undefined)
          const duration = explicit ?? Math.max(0, endedAt - (startedAt ?? record.startedAt ?? record.firstSeenAt))
          if (duration > config.thresholdSeconds * 1000) send('call')
        }
        // Drop completed entries that fell out of the snapshot tail so a long
        // lived page does not retain every historical call forever.
        if (trackedCalls.size > MAX_TRACKED_CALLS) {
          for (const key of [...trackedCalls.keys()]) {
            if (!present.has(key) && trackedCalls.size > MAX_TRACKED_CALLS) trackedCalls.delete(key)
          }
        }
        const gate = snapshot.gate !== null && typeof snapshot.gate === 'object' ? snapshot.gate : undefined
        const gateState = typeof gate?.state === 'string' ? gate.state.toLowerCase() : ''
        const stopped = gateState === 'stalled' || gateState === 'stopped'
        let gateRecord = trackedGates.get(sid)
        if (gateRecord === undefined) {
          gateRecord = { lastState: undefined, notifiedKey: undefined }
          remember(trackedGates, sid, gateRecord, MAX_TRACKED_SESSIONS)
        }
        if (!stopped) {
          gateRecord.lastState = gateState
          gateRecord.notifiedKey = undefined
          return
        }
        const key = `${gate?.epoch ?? ''}:${gate?.rounds ?? 0}:${gate?.cycle ?? ''}:${gateState}:${Array.isArray(gate?.unresolved) ? gate.unresolved.length : 0}`
        const entered = gateRecord.lastState !== 'stalled' && gateRecord.lastState !== 'stopped'
        if (entered && gateRecord.notifiedKey !== key) {
          gateRecord.notifiedKey = key
          send('gate')
        }
        gateRecord.lastState = gateState
      }
      const forgetSession = (sessionId) => {
        if (typeof sessionId !== 'string') return
        trackedGates.delete(sessionId)
        const prefix = `${sessionId}:`
        for (const key of [...trackedCalls.keys()]) {
          if (key.startsWith(prefix)) trackedCalls.delete(key)
        }
      }
      const configure = (next = {}) => {
        if (next === false) config.enabled = false
        else if (next === true) config.enabled = true
        else if (next !== null && typeof next === 'object') {
          if (typeof next.enabled === 'boolean') config.enabled = next.enabled
          else if (typeof next.desktopNotifications === 'boolean') config.enabled = next.desktopNotifications
          if (typeof next.thresholdSeconds === 'number' && Number.isFinite(next.thresholdSeconds)) {
            config.thresholdSeconds = Math.max(1, Math.min(3600, Math.trunc(next.thresholdSeconds)))
          } else if (typeof next.notificationThresholdSeconds === 'number' && Number.isFinite(next.notificationThresholdSeconds)) {
            config.thresholdSeconds = Math.max(1, Math.min(3600, Math.trunc(next.notificationThresholdSeconds)))
          }
          if (typeof next.t === 'function') config.t = next.t
          if ('hostNotify' in next) config.hostNotify = typeof next.hostNotify === 'function' ? next.hostNotify : undefined
        }
      }
      return {
        configure,
        observe,
        forgetSession,
        reset() { trackedCalls.clear(); trackedGates.clear() },
        dispose() { disposed = true; trackedCalls.clear(); trackedGates.clear() },
        tracked() { return { calls: trackedCalls.size, gates: trackedGates.size } },
      }
    }

    /**
     * One poll channel per session, shared by every surface showing it.
     *
     * The orchestration panel and a running `AgyToolView` used to keep a
     * `useOrchestrationSnapshot` each, so the same session was polled twice
     * every two seconds and each copy kept its own `revision`, defeating the
     * Host's 304 answer (V1-UX-02). A channel owns the timer, the in-flight
     * request, the revision and the last snapshot; subscribers only read it
     * and count as references, so the channel stops the moment the last one
     * goes away. When EventSource is available it is preferred and polling
     * stops; any stream error closes it and immediately resumes the existing
     * polling path, without a second timer or duplicate subscribers.
     */
    function createSnapshotHub() {
      /** Keep the map bounded: a long-lived page must not retain every session. */
      const MAX_CHANNELS = 8
      const channels = new Map()
      const notificationSettings = { enabled: false, thresholdSeconds: 30, t: undefined, hostNotify: undefined }
      const notifier = createDesktopNotifier({
        enabled: false,
        getDocument: () => (typeof document !== 'undefined' ? document : undefined),
        getWindow: () => (typeof window !== 'undefined' ? window : undefined),
      })

      const hidden = () => desktopHidden(typeof document !== 'undefined' ? document : undefined)
      const notificationsActive = () => notificationSettings.enabled === true

      const anyVisible = (channel) => {
        for (const entry of channel.subscribers) {
          if (entry.visible) return true
        }
        return false
      }

      /** Hidden windows keep receiving only when notifications need the stream. */
      const shouldRun = (channel) => {
        if (channel.subscribers.size === 0 || !anyVisible(channel)) return false
        return !hidden() || notificationsActive()
      }

      const notify = (channel) => {
        for (const entry of channel.subscribers) {
          try { entry.listener(channel.data) } catch {}
        }
      }

      const abortInFlight = (channel) => {
        try { channel.controller?.abort() } catch {}
        channel.controller = undefined
      }

      const stopTimer = (channel) => {
        if (channel.timer === undefined) return
        cancelLater(channel.timer)
        channel.timer = undefined
      }

      const eventSourceCtor = () => {
        try {
          if (typeof window !== 'undefined' && typeof window.EventSource === 'function') return window.EventSource
          if (typeof EventSource === 'function') return EventSource
        } catch {}
        return undefined
      }

      const closeStream = (channel) => {
        const source = channel.stream
        if (source === undefined) return
        channel.stream = undefined
        channel.streamConnected = false
        channel.streamReady = false
        if (channel.streamOpenTimer !== undefined) {
          cancelLater(channel.streamOpenTimer)
          channel.streamOpenTimer = undefined
        }
        const handlers = channel.streamHandlers ?? []
        channel.streamHandlers = []
        for (const [name, handler] of handlers) {
          try { source.removeEventListener?.(name, handler) } catch {}
        }
        try { source.onopen = null; source.onerror = null } catch {}
        try { source.close?.() } catch {}
      }

      const applySnapshot = (channel, snapshot) => {
        const live = snapshot?.live?.status === 'running' || snapshot?.turnOpen === true
        if (typeof snapshot?.revision === 'string' && snapshot.revision.length > 0) channel.revision = snapshot.revision
        channel.lastLive = live
        channel.data = { loaded: true, forSession: channel.sessionId, snapshot, unavailable: false }
        notifier.observe(snapshot)
        notify(channel)
      }

      const schedule = (channel, delay) => {
        if (channel.subscribers.size === 0 || channel.stream !== undefined) return
        stopTimer(channel)
        channel.timer = later(() => {
          channel.timer = undefined
          void load(channel)
        }, delay)
      }

      const failStream = (channel, source) => {
        if (channel.stream !== source) return
        closeStream(channel)
        channel.sseFailed = true
        if (shouldRun(channel)) {
          stopTimer(channel)
          void load(channel)
        }
      }

      const connectStream = (channel) => {
        if (!shouldRun(channel) || channel.stream !== undefined || channel.sseFailed) return false
        const Ctor = eventSourceCtor()
        if (typeof Ctor !== 'function') return false
        stopTimer(channel)
        abortInFlight(channel)
        const since = channel.revision !== undefined && channel.data?.snapshot !== null && channel.data?.snapshot !== undefined
          ? `&sinceRev=${encodeURIComponent(channel.revision)}`
          : ''
        const url = `/api/agy-mode/orchestration?sessionId=${encodeURIComponent(channel.sessionId)}&stream=1${since}`
        let source
        try {
          source = new Ctor(url)
        } catch {
          channel.sseFailed = true
          return false
        }
        if (source === undefined || source === null) { channel.sseFailed = true; return false }
        channel.stream = source
        channel.streamConnected = false
        channel.streamReady = false
        const live = () => channel.cancelled !== true && channel.stream === source
        const ready = () => {
          channel.streamReady = true
          if (channel.streamOpenTimer !== undefined) {
            cancelLater(channel.streamOpenTimer)
            channel.streamOpenTimer = undefined
          }
        }
        const onOpen = () => { if (live()) channel.streamConnected = true }
        const onReady = () => { if (live()) ready() }
        const onSnapshot = (event) => {
          if (!live()) return
          let snapshot
          try { snapshot = JSON.parse(event?.data) } catch { failStream(channel, source); return }
          if (snapshot === null || typeof snapshot !== 'object') { failStream(channel, source); return }
          ready()
          applySnapshot(channel, snapshot)
        }
        const onError = () => { if (live()) failStream(channel, source) }
        channel.streamHandlers = [
          ['snapshot', onSnapshot],
          ['ready', onReady],
        ]
        for (const [name, handler] of channel.streamHandlers) {
          try { source.addEventListener?.(name, handler) } catch {}
        }
        try { source.onopen = onOpen; source.onerror = onError } catch {}
        channel.streamOpenTimer = later(() => {
          channel.streamOpenTimer = undefined
          if (live() && channel.streamReady !== true) failStream(channel, source)
        }, ORCH_SSE_OPEN_TIMEOUT_MS)
        return true
      }

      const startChannel = (channel) => {
        if (!shouldRun(channel)) return
        if (channel.stream !== undefined || channel.controller !== undefined || channel.timer !== undefined) return
        if (!channel.sseFailed && typeof eventSourceCtor() === 'function') {
          if (connectStream(channel)) return
        }
        void load(channel)
      }

      const load = async (channel) => {
        const { sessionId } = channel
        if (channel.subscribers.size === 0) return
        if (!shouldRun(channel)) return
        if (channel.stream !== undefined) return
        if (typeof fetch !== 'function') {
          channel.data = { loaded: true, forSession: sessionId, snapshot: null, unavailable: true, error: false }
          notify(channel)
          return
        }
        // Supersede any request still settling: abort it first so its late
        // result cannot overwrite this one's, and keep the slot identity so
        // its `finally` cannot clear our controller.
        abortInFlight(channel)
        channel.controller = typeof AbortController === 'function' ? new AbortController() : undefined
        const mine = channel.controller
        // Every `await` below re-checks this. A response that was superseded
        // by `refresh()` (a panel control), aborted because the window hid, or
        // replaced by an SSE stream must not write state or re-arm the timer.
        const current = () => channel.cancelled !== true && (mine === undefined || channel.controller === mine) && channel.stream === undefined
        try {
          const since = typeof channel.revision === 'string' && channel.revision.length > 0
            ? `&sinceRev=${encodeURIComponent(channel.revision)}`
            : ''
          const response = await fetch(`/api/agy-mode/orchestration?sessionId=${encodeURIComponent(sessionId)}${since}`, {
            cache: 'no-store',
            credentials: 'same-origin',
            ...(channel.controller === undefined ? {} : { signal: channel.controller.signal }),
          })
          if (!current()) return
          if (response.status === 304) {
            // Nothing changed: keep the snapshot on screen and reschedule on
            // the cadence its last answer earned. Unless the surface has no
            // snapshot to show (an error state that cleared it): then a
            // silent 304 would leave the UI stuck unavailable forever, so
            // drop the conditional and ask for the full payload now
            // (V1.1.1-FIX-08).
            if (channel.data?.unavailable === true || channel.data?.snapshot === null || channel.data?.snapshot === undefined) {
              channel.revision = undefined
              schedule(channel, 0)
              return
            }
            schedule(channel, channel.lastLive ? ORCH_POLL_LIVE_MS : ORCH_POLL_IDLE_MS)
            return
          }
          if (response.status === 404) {
            // Two different 404s share this status: a JSON "session not"
            // found is a quietly-empty panel; anything else is an older
            // host that never registered the route, which must surface the
            // restart hint instead.
            let body
            try { body = await response.json() } catch { body = undefined }
            if (!current()) return
            if (isSessionMissing404(response, body)) {
              channel.data = { loaded: true, forSession: sessionId, snapshot: null, unavailable: false }
              notify(channel)
              schedule(channel, ORCH_POLL_IDLE_MS)
              return
            }
            // UI-09: an older host that never registered the route still
            // belongs to the "unavailable" state (restart DSH hint), not
            // the transient polling-error state with a retry countdown.
            channel.revision = undefined
            channel.data = { loaded: true, forSession: sessionId, snapshot: null, unavailable: true, error: false }
            notify(channel)
            schedule(channel, ORCH_POLL_ERROR_MS)
            return
          }
          if (response.status === 503) {
            // UI-09: the orchestration bridge is unavailable (route not
            // served yet / older host) — its own state, not a transient
            // polling error. Reuse the existing error cadence to check
            // again, without clearing the channel's subscribers.
            channel.revision = undefined
            channel.data = { loaded: true, forSession: sessionId, snapshot: null, unavailable: true, error: false }
            notify(channel)
            schedule(channel, ORCH_POLL_ERROR_MS)
            return
          }
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const snapshot = await response.json()
          if (!current()) return
          applySnapshot(channel, snapshot)
          schedule(channel, channel.lastLive ? ORCH_POLL_LIVE_MS : ORCH_POLL_IDLE_MS)
        } catch (error) {
          if (!current()) return
          // Aborted because the window hid (or the channel tore down): not
          // an error — becoming visible again reloads.
          if (error?.name === 'AbortError') return
          // V1.1.1-FIX-08: an error clears the snapshot, so the revision
          // that described it must go too. Keeping it made the next poll a
          // conditional request the server answered with 304 — and a 304
          // has no body, so the panel stayed unavailable for good.
          channel.revision = undefined
          // UI-09: additive error/retryAt tell the panel that this is a
          // retrying poll failure (countdown + Retry now) rather than an
          // unavailable bridge. `unavailable` stays true so existing
          // readers and tests keep their meaning; the next success (or any
          // non-error data) clears both fields by omission.
          channel.data = {
            loaded: true,
            forSession: sessionId,
            snapshot: null,
            unavailable: true,
            error: true,
            retryAt: Date.now() + ORCH_POLL_ERROR_MS,
          }
          notify(channel)
          schedule(channel, ORCH_POLL_ERROR_MS)
        } finally {
          if (channel.controller === mine) channel.controller = undefined
        }
      }

      /** Start or stop the channel's work to match its subscribers. */
      const rebalance = (channel) => {
        if (!shouldRun(channel)) {
          stopTimer(channel)
          abortInFlight(channel)
          closeStream(channel)
          return
        }
        if (channel.stream !== undefined || channel.controller !== undefined || channel.timer !== undefined) return
        startChannel(channel)
      }

      const onVisibility = (channel) => () => rebalance(channel)

      const channelFor = (sessionId) => {
        const existing = channels.get(sessionId)
        if (existing !== undefined) {
          // Refresh LRU order so the active session is never the one dropped.
          channels.delete(sessionId)
          channels.set(sessionId, existing)
          return existing
        }
        const channel = {
          sessionId,
          subscribers: new Set(),
          timer: undefined,
          controller: undefined,
          stream: undefined,
          streamConnected: false,
          streamReady: false,
          streamOpenTimer: undefined,
          streamHandlers: [],
          sseFailed: false,
          revision: undefined,
          lastLive: false,
          // Set only when this channel is evicted from the map: an idle
          // channel keeps its cache and is reused by the next attach.
          cancelled: false,
          data: { loaded: false, forSession: sessionId, snapshot: undefined, unavailable: false },
          visibilityListener: undefined,
        }
        // Make room BEFORE inserting: the new channel has no subscribers
        // yet, so a scan after insertion would match it as an idle candidate
        // and evict the very channel this call is about to hand out.
        while (channels.size >= MAX_CHANNELS) {
          // A channel with a live surface is never dropped: it is the one
          // the user is looking at. Scan for the oldest *idle* one rather
          // than only the head — a long-lived subscribed session at the
          // front must not pin every idle channel behind it.
          let evicted = false
          for (const [key, candidate] of channels) {
            if (candidate.subscribers.size > 0) continue
            channels.delete(key)
            candidate.cancelled = true
            stopTimer(candidate)
            abortInFlight(candidate)
            closeStream(candidate)
            notifier.forgetSession(key)
            evicted = true
            break
          }
          // Every channel is in use: the map may exceed the cap, which is
          // what "as many as the user actually has open" means.
          if (!evicted) break
        }
        channels.set(sessionId, channel)
        return channel
      }

      return {
        /** The last snapshot known for a session, without subscribing. */
        peek(sessionId) {
          return typeof sessionId === 'string' ? channels.get(sessionId)?.data : undefined
        },
        /**
         * Attach one surface.
         * @param sessionId - the session to watch.
         * @param visible - false leaves the channel idle unless another
         *   subscriber is showing it.
         * @param listener - called with the channel's data on every change.
         * @returns a function that detaches this surface.
         */
        attach(sessionId, visible, listener) {
          if (typeof sessionId !== 'string' || sessionId.length === 0) return () => {}
          const channel = channelFor(sessionId)
          const wasIdle = channel.subscribers.size === 0
          const entry = { visible: visible !== false, listener }
          channel.subscribers.add(entry)
          if (wasIdle) channel.sseFailed = false
          if (channel.visibilityListener === undefined && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            channel.visibilityListener = onVisibility(channel)
            document.addEventListener('visibilitychange', channel.visibilityListener)
          }
          // Hand over whatever the channel already knows: a second surface
          // must not open in its loading state while the first has data.
          listener(channel.data)
          if (channel.stream === undefined && channel.controller === undefined && channel.timer === undefined) {
            if (entry.visible && shouldRun(channel)) startChannel(channel)
          }
          return () => {
            channel.subscribers.delete(entry)
            if (channel.subscribers.size > 0) {
              rebalance(channel)
              return
            }
            // The last surface left: stop the timer, stream and the in-flight
            // request. The channel itself stays in the map (bounded by
            // `MAX_CHANNELS`) so its snapshot and `revision` survive a
            // sidebar tab switch or a quick re-mount instead of blinking
            // back to "loading" and losing the 304 reuse.
            stopTimer(channel)
            abortInFlight(channel)
            closeStream(channel)
            if (channel.visibilityListener !== undefined) {
              if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', channel.visibilityListener)
              channel.visibilityListener = undefined
            }
          }
        },
        /** Force an immediate, full reload (a manual control just ran). */
        refresh(sessionId) {
          const channel = typeof sessionId === 'string' ? channels.get(sessionId) : undefined
          if (channel === undefined) return
          if (channel.subscribers.size === 0) {
            // An idle channel keeps a stale snapshot. Drop it so the next
            // open starts from a fresh load instead of auto-closing on
            // yesterday's `active: false`.
            abortInFlight(channel)
            closeStream(channel)
            channels.delete(sessionId)
            notifier.forgetSession(sessionId)
            return
          }
          // A manual control changed the task, so the cached revision is
          // stale by definition: ask for a full payload.
          channel.revision = undefined
          stopTimer(channel)
          abortInFlight(channel)
          closeStream(channel)
          if (shouldRun(channel)) {
            if (!channel.sseFailed && typeof eventSourceCtor() === 'function' && connectStream(channel)) return
            void load(channel)
          }
        },
        /** Force every live channel to reload (a global activation change). */
        refreshAll() {
          for (const [sessionId, channel] of [...channels.entries()]) {
            if (channel.subscribers.size === 0) {
              abortInFlight(channel)
              closeStream(channel)
              channels.delete(sessionId)
              notifier.forgetSession(sessionId)
              continue
            }
            channel.revision = undefined
            stopTimer(channel)
            abortInFlight(channel)
            closeStream(channel)
            if (shouldRun(channel)) {
              if (!channel.sseFailed && typeof eventSourceCtor() === 'function' && connectStream(channel)) continue
              void load(channel)
            }
          }
        },
        /** UX-04: configure hidden-window notifications and keep SSE alive for them. */
        configureNotifications(options = {}) {
          if (options === true || options === false) options = { enabled: options }
          if (options === null || typeof options !== 'object') return
          const enabled = typeof options.enabled === 'boolean' ? options.enabled
            : (typeof options.desktopNotifications === 'boolean' ? options.desktopNotifications : notificationSettings.enabled)
          const thresholdSeconds = typeof options.thresholdSeconds === 'number' && Number.isFinite(options.thresholdSeconds)
            ? Math.max(1, Math.min(3600, Math.trunc(options.thresholdSeconds)))
            : (typeof options.notificationThresholdSeconds === 'number' && Number.isFinite(options.notificationThresholdSeconds)
              ? Math.max(1, Math.min(3600, Math.trunc(options.notificationThresholdSeconds))) : notificationSettings.thresholdSeconds)
          notificationSettings.enabled = enabled
          notificationSettings.thresholdSeconds = thresholdSeconds
          if (typeof options.t === 'function') notificationSettings.t = options.t
          if ('hostNotify' in options) notificationSettings.hostNotify = options.hostNotify
          notifier.configure({
            enabled,
            thresholdSeconds,
            ...typeof notificationSettings.t === 'function' ? { t: notificationSettings.t } : {},
            hostNotify: notificationSettings.hostNotify,
          })
          for (const channel of channels.values()) rebalance(channel)
        },
        /** The Hub's own lifecycle cleanup (detach timers, streams and dedupe state). */
        dispose() {
          for (const [sessionId, channel] of [...channels.entries()]) {
            channel.cancelled = true
            stopTimer(channel)
            abortInFlight(channel)
            closeStream(channel)
            if (channel.visibilityListener !== undefined) {
              if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', channel.visibilityListener)
              channel.visibilityListener = undefined
            }
            channels.delete(sessionId)
          }
          notifier.dispose()
        },
        /** Pure notifier exposed for focused tests and host adapters. */
        notifier,
      }
    }

    /** Poll one session's snapshot through the shared hub; pause while hidden. */
    function useOrchestrationSnapshot(sessionId, visible) {
      const [data, setData] = useState(() => snapshotHub.peek(sessionId))

      useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId.length === 0) {
          setData({ loaded: true, forSession: undefined, snapshot: null, unavailable: false })
          return () => {}
        }
        return snapshotHub.attach(sessionId, visible !== false, (next) => setData(next))
      }, [sessionId, visible])

      const state = data ?? {}
      return {
        loaded: state.loaded === true,
        forSession: state.forSession,
        snapshot: state.snapshot,
        unavailable: state.unavailable === true,
        // UI-09: a polling failure (not the same thing as an unavailable
        // bridge) exposes when the hub's next automatic retry is due.
        error: state.error === true,
        retryAt: typeof state.retryAt === 'number' && Number.isFinite(state.retryAt) ? state.retryAt : undefined,
        current: state.forSession === sessionId,
        retry: () => snapshotHub.refresh(sessionId),
      }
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

    /** Inline chat tool card for `agy_consult` and `agy_review` (elapsed time + collapsible verdict). */
    function AgyToolView({ toolName, block, useDisclosure, sessionId, t, openFile, inputActions }) {
      const disclosure = typeof useDisclosure === 'function' ? useDisclosure() : { expanded: false, toggle: () => {} }
      const done = block !== undefined && block !== null && 'kind' in block
      const running = !done
      const startedAtRef = useRef(Date.now())
      const [now, setNow] = useState(() => Date.now())
      // The manual interrupt lives on the running card (V1-UX-02): waiting
      // out a six-minute high-effort review must not require typing a new
      // message, which would also discard the call's answer.
      const [abortState, setAbortState] = useState('idle')
      const [draftState, setDraftState] = useState({})
      const drafts = draftState ?? {}
      // The live phase of the running call, read from the same snapshot the
      // panel polls. Only while the card is running: a finished card must not
      // keep a poll alive, and the request goes through the Host's revision
      // cache when the panel is polling too.
      const live = useOrchestrationSnapshot(running ? sessionId : undefined, running)
      // OBS-01: a passive read of the cached snapshot lets a finished review
      // card reuse the richer runtime review record (preflight evidence, cost,
      // chunks, actual model/effort) without starting a poll of its own.
      const reviewSnapshot = useOrchestrationSnapshot(!running && toolName === 'agy_review' ? sessionId : undefined, false)
      const { copied: outputCopied, markCopied: markOutputCopied, reset: resetOutputCopied } = useCopyFeedback()
      const { copied: reportCopied, markCopied: markReportCopied, reset: resetReportCopied } = useCopyFeedback()
      const rawOut = parseToolResultText(block)
      useEffect(() => { resetOutputCopied(); resetReportCopied(); setDraftState({}) }, [rawOut, block?.kind, block?.isError])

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

      const abortCall = async () => {
        if (abortState !== 'idle') return
        if (typeof sessionId !== 'string' || sessionId.length === 0) return
        setAbortState('busy')
        try {
          await postOrchestrationAction(sessionId, 'interrupt')
          setAbortState('sent')
        } catch {
          setAbortState('idle')
        }
      }

      if (running) {
        const elapsedMs = Math.max(0, now - startedAtRef.current)
        const secs = Math.floor(elapsedMs / 1000)
        const modelText = [parsedArgs.model, parsedArgs.effort].filter(Boolean).join(' / ')
        const metaParts = [modelText, t('toolRunning')]
        if (secs >= 15 && abortState === 'idle') metaParts.push(t('toolInterruptHint'))
        const metaText = metaParts.filter(Boolean).join(' · ')
        const activityText = formatActivity(live?.snapshot?.live?.activity, key => t(key))
        const canAbort = typeof sessionId === 'string' && sessionId.length > 0
        const canOpenPanel = configStore.sidebarReady() === true
        return h('div', { className: 'agy-tool agy-tool-running', 'data-running': 'true' },
          h('div', { className: 'agy-tool-head agy-tool-head-static agy-tool-head-stack', 'data-tone': 'brand' },
            h('span', { className: 'agy-tool-live-dot', 'aria-hidden': true }),
            h('span', { className: `agy-tool-badge agy-tool-badge-${tier}` }, tierLabel),
            h('span', { className: 'agy-tool-title' }, toolName),
            metaText.length === 0
              ? null
              : h('span', { className: 'agy-tool-meta', key: 'meta', title: metaText, role: 'status' }, metaText),
            h('span', { className: 'agy-tool-timer' }, duration(Math.max(1000, elapsedMs))),
            canOpenPanel || canAbort
              ? h('span', { className: 'agy-tool-head-actions', key: 'actions' }, [
                  canOpenPanel
                    ? h('button', {
                        type: 'button',
                        className: 'agy-tool-open-panel',
                        key: 'panel',
                        title: t('toolOpenPanel'),
                        onClick: () => { configStore.openPanel(sessionId) },
                      }, t('toolOpenPanel'))
                    : null,
                  canAbort
                    ? h('button', {
                        type: 'button',
                        className: 'agy-tool-abort',
                        key: 'abort',
                        disabled: abortState !== 'idle',
                        onClick: () => { void abortCall() },
                      }, abortState === 'idle' ? t('toolAbort') : t('toolAborting'))
                    : null,
                ])
              : null,
          ),
          activityText.length === 0
            ? null
            // UI-08: clamp the live activity to two lines below the card so
            // the running state never covers the step count.
            : h('div', {
                className: 'agy-tool-activity agy-tool-activity-cap',
                title: `${t('orchActivity')}: ${activityText}`,
              }, `${t('orchActivity')}: ${activityText}`),
        )
      }

      const isError = block?.isError === true || block?.kind === 'error'
      const isReview = toolName === 'agy_review' && !isError
      const parsedReview = isReview ? parseReviewText(rawOut) : undefined
      const metrics = toolResultMetrics(block)
      const errorInfo = isError ? classifyToolError(rawOut, key => t(key)) : undefined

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
        } else if (parsedReview.verdictKind === 'stale') {
          verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-stale' }, t('toolStale'))
        } else if (parsedReview.verdictKind === 'partial') {
          // A clipped review is never a green PASS (V1.1.1-FIX-05).
          verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-stale' }, t('orchReviewPartial'))
        }
      }

      // Common header facts: severity counts for a review, plus duration
      // and tokens only when the settled block actually carries them.
      const facts = []
      if (parsedReview !== undefined) {
        for (const row of toolSeverityCounts(parsedReview.findings)) {
          facts.push(`${row.count} ${severityLabel(row.severity, key => t(key))}`)
        }
      }
      if (metrics.durationMs !== undefined) facts.push(duration(metrics.durationMs))
      if (metrics.tokens !== undefined) {
        facts.push(fillTemplate(t('toolTokensShort'), { tokens: formatCount(metrics.tokens).replace(/\.0([kM])$/, '$1') }))
      }
      const metaSummary = (() => {
        if (isError) return errorInfo?.label ?? t('toolError')
        if (parsedReview !== undefined) {
          const factsText = facts.join(' · ')
          if (factsText.length > 0) return factsText
          return [parsedReview.summary || parsedReview.head].filter(Boolean).join(' · ')
        }
        const firstPrompt = String(parsedArgs.prompt ?? '').replace(/\s+/g, ' ').trim()
        // Put the compact metrics before the prompt so the single-line
        // ellipsis clips the prompt, never the duration / token facts.
        return [parsedArgs.model, ...facts, firstPrompt].filter(Boolean).join(' · ')
      })()

      const copyOutput = () => {
        const clipboard = typeof navigator !== 'undefined' ? navigator?.clipboard : undefined
        if (clipboard === undefined || typeof clipboard.writeText !== 'function' || rawOut.length === 0) return
        void Promise.resolve(clipboard.writeText(rawOut)).then(() => markOutputCopied(), () => {})
      }

      const insertFindingDraft = (item, idx) => {
        if (!insertDraftAvailable(inputActions)) return
        const fail = (error) => setDraftState(prev => ({
          ...prev,
          [idx]: { inserted: false, error: String(error?.message ?? error) },
        }))
        try {
          const result = applyFindingDraft(inputActions, findingDraftText(item, key => t(key)))
          if (result !== null && result !== undefined && typeof result.then === 'function') result.catch(fail)
          setDraftState(prev => ({ ...prev, [idx]: { inserted: true, error: undefined } }))
        } catch (error) {
          fail(error)
        }
      }

      // OBS-01: export the same review the card shows; enrich it from the
      // cached snapshot record only when that record clearly matches this card.
      const latestReviewRecord = reviewSnapshot?.current === true ? reviewSnapshot.snapshot?.review : undefined
      const headRoundMatch = /\(round (\d+)\)/.exec(parsedReview?.head ?? '')
      const headRound = headRoundMatch === null ? undefined : Number(headRoundMatch[1])
      const latestSummary = typeof latestReviewRecord?.summary === 'string' ? latestReviewRecord.summary.trim() : ''
      const parsedSummary = typeof parsedReview?.summary === 'string' ? parsedReview.summary.trim() : ''
      const recordMatches = latestReviewRecord !== undefined && latestReviewRecord !== null
        && ((headRound !== undefined && latestReviewRecord.round === headRound)
          || (latestSummary.length > 0 && parsedSummary.startsWith(latestSummary)))
      const reportMeta = {
        ...(recordMatches ? latestReviewRecord : {}),
        ...(typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {}),
        ...(metrics.tokens !== undefined && (!recordMatches || latestReviewRecord?.tokens === undefined)
          ? { tokens: metrics.tokens } : {}),
        ...(metrics.durationMs !== undefined && (!recordMatches || latestReviewRecord?.ms === undefined)
          ? { ms: metrics.durationMs } : {}),
      }
      const copyReviewMarkdown = () => {
        if (parsedReview === undefined) return
        const clipboard = typeof navigator !== 'undefined' ? navigator?.clipboard : undefined
        if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
        const markdown = formatReviewReportMarkdown(buildReviewReport(parsedReview, reportMeta), t)
        void Promise.resolve(clipboard.writeText(markdown)).then(() => markReportCopied(), () => {})
      }
      const exportReviewJson = () => {
        if (parsedReview === undefined) return
        const report = buildReviewReport(parsedReview, reportMeta)
        const suffix = report.round === undefined ? '' : `-round-${report.round}`
        triggerJsonDownload(`agy-review-${typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : 'report'}${suffix}.json`, formatReviewReportJson(report))
      }

      const headTone = isError
        ? 'danger'
        : parsedReview === undefined
          ? 'brand'
          : parsedReview.verdictKind === 'pass'
            ? 'success'
            : parsedReview.verdictKind === 'fail'
              ? 'danger'
              : parsedReview.verdictKind === 'notes' || parsedReview.verdictKind === 'stale' || parsedReview.verdictKind === 'partial'
                ? 'warning'
                : 'brand'

      return h('div', { className: 'agy-tool' },
        h('button', {
          type: 'button',
          className: 'agy-tool-head',
          'data-tone': headTone,
          'aria-expanded': disclosure.expanded === true,
          onClick: () => disclosure.toggle?.(),
        },
          h('span', { className: `agy-tool-badge agy-tool-badge-${tier}` }, tierLabel),
          h('span', { className: 'agy-tool-title' }, toolName),
          verdictBadge,
          h('span', { className: 'agy-tool-meta agy-tool-summary', title: metaSummary }, metaSummary),
          h('span', {
            className: 'agy-tool-chev',
            style: { transform: disclosure.expanded ? 'rotate(90deg)' : 'none' },
          }, h(AgyIcon, { name: 'chevron', size: 14 })),
        ),
        disclosure.expanded
          ? h('div', { className: 'agy-tool-body' },
            isError
              ? h('div', {
                className: 'agy-tool-error',
                'data-category': errorInfo?.category ?? 'generic',
              },
                h('div', { className: 'agy-tool-error-hint' }, errorInfo?.hint ?? ''),
                errorInfo?.advice ? h('div', { className: 'agy-tool-error-advice' }, errorInfo.advice) : null,
              )
              : null,
            parsedReview !== undefined && parsedReview.findings.length > 0
              ? h('div', null,
                h('div', { className: 'agy-tool-sec' }, `${t('toolFindingsLabel')} (${parsedReview.findings.length})`),
                h('div', { className: 'agy-tool-findings' }, ...parsedReview.findings.map((item, idx) => h('div', { key: idx, className: 'agy-tool-finding' }, [
                  h('div', { className: 'agy-tool-finding-head', key: 'head' },
                    h('span', { className: `agy-tool-sev agy-tool-sev-${item.severity}` }, severityLabel(item.severity, key => t(key))),
                    h('span', null, item.problem),
                  ),
                  item.fix ? h('div', { className: 'agy-tool-fix', key: 'fix' }, `${t('toolFixLabel')}${item.fix}`) : null,
                  insertDraftAvailable(inputActions)
                    ? h('div', { className: 'agy-tool-finding-actions', key: 'actions' }, [
                        h('button', {
                          type: 'button',
                          className: 'agy-orch-copy agy-tool-insert-draft',
                          key: 'insert',
                          title: t('orchInsertDraft'),
                          onClick: () => insertFindingDraft(item, idx),
                        }, drafts[idx]?.inserted === true ? t('orchInserted') : t('orchInsertDraft')),
                        drafts[idx]?.error === undefined
                          ? null
                          : h('span', { className: 'agy-orch-action-error', role: 'alert', key: 'error' }, drafts[idx].error),
                      ])
                    : null,
                ]))),
              )
              : null,
            parsedArgs.prompt
              ? h('div', null,
                h('div', { className: 'agy-tool-sec' }, t('toolPromptLabel')),
                h('pre', { className: 'agy-tool-pre' }, String(parsedArgs.prompt)),
              )
              : null,
            rawOut.length === 0
              ? null
              : h('div', { className: 'agy-tool-actions', key: 'actions' }, [
                  parsedReview === undefined
                    ? null
                    : h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-tool-export agy-tool-export-md',
                        key: 'export-md',
                        title: t('toolExportMarkdown'),
                        onClick: copyReviewMarkdown,
                      }, reportCopied === true ? t('orchCopied') : t('toolExportMarkdown')),
                  parsedReview === undefined
                    ? null
                    : h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-tool-export agy-tool-export-json',
                        key: 'export-json',
                        title: t('toolExportJson'),
                        onClick: exportReviewJson,
                      }, t('toolExportJson')),
                  h('button', {
                    type: 'button',
                    className: 'agy-orch-copy agy-tool-copy',
                    key: 'copy',
                    title: t('toolCopyOutput'),
                    onClick: copyOutput,
                  }, outputCopied === true ? t('orchCopied') : t('toolCopyOutput')),
                ]),
            isError || (parsedReview !== undefined && parsedReview.findings.length > 0)
              // UI-08 / UI-26: raw stderr/output and a structured review's
              // full output stay available for copy and inspection, folded
              // behind a native details toggle. A review's raw output can
              // still switch between Markdown source and rendered preview.
              ? (rawOut
                ? h('details', { className: 'agy-tool-raw', key: 'raw' }, [
                    h('summary', { className: 'agy-tool-raw-toggle', key: 'summary' }, t('toolRawOutput')),
                    isError
                      ? h('pre', { className: 'agy-tool-pre', key: 'raw-pre' }, rawOut)
                      : h(MarkdownDocument, {
                          key: 'raw-md',
                          text: rawOut,
                          t,
                          contentClassName: 'agy-tool-pre',
                          defaultMode: 'source',
                          openFile,
                          openTitle: t('orchOpenFile'),
                        }),
                  ])
                : null)
              : (rawOut
                ? h(MarkdownDocument, {
                    key: 'answer',
                    text: rawOut,
                    t,
                    label: t('toolOutputLabel'),
                    contentClassName: 'agy-tool-pre',
                    openFile,
                    openTitle: t('orchOpenFile'),
                  })
                : null),
          )
          : null,
      )
    }

    function createOrchestrationPanel({ t, ctx }) {
        // -------------------------------------------------------------------------
        // Right-sidebar orchestration panel: seats, gate, plan, reviews, calls, steps
        // -------------------------------------------------------------------------

        /** Where the panel remembers folded sections (client-only, UI-05). */
        const ORCH_FOLD_STORAGE_KEY = 'dsh-agy-mode:orch-panel-fold:v1'
        /** Top-level panel tabs, in keyboard order (v1.2.3). */
        const ORCH_TAB_IDS = ['conclusion', 'process', 'config']
        /** Calls / steps shown before "show all"; running and failed entries stay visible. */
        const ORCH_RECENT_CALLS = 8
        const ORCH_RECENT_STEPS = 12

        /** Read the panel's fold state, tolerating a missing or broken localStorage. */
        function readOrchFold() {
          try {
            if (typeof window === 'undefined' || window === null || window.localStorage === undefined || window.localStorage === null) return {}
            const raw = window.localStorage.getItem(ORCH_FOLD_STORAGE_KEY)
            if (typeof raw !== 'string' || raw.length === 0) return {}
            const parsed = JSON.parse(raw)
            return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
          } catch {
            return {}
          }
        }

        /** Persist the panel's fold state; storage failures must never break the panel. */
        function writeOrchFold(state) {
          try {
            if (typeof window === 'undefined' || window === null || window.localStorage === undefined || window.localStorage === null) return
            window.localStorage.setItem(ORCH_FOLD_STORAGE_KEY, JSON.stringify(state))
          } catch {}
        }

        /**
         * One collapsible panel section with an optional count in its title (UI-05).
         *
         * `children` arrives as a prop (not a third argument) so the stubbed test
         * renderer — which only forwards props to function components — sees it too.
         */
        function PanelSection({ id, title, count, hint, open, onToggle, children }) {
          return h('section', {
            className: 'agy-orch-sec agy-orch-panel-sec',
            'data-sec': id,
            'data-open': open === true ? 'true' : 'false',
          },
            h('div', { className: 'agy-orch-sec-head', key: 'head' },
              h('button', {
                type: 'button',
                className: 'agy-orch-sec-toggle',
                'aria-expanded': open === true ? 'true' : 'false',
                'aria-controls': `agy-orch-sec-${id}`,
                onClick: () => onToggle?.(id),
              },
                h('span', { className: 'agy-orch-sec-chev', 'aria-hidden': 'true' },
                  h(AgyIcon, { name: 'chevron', size: 14, className: open === true ? 'agy-chev-open' : undefined })),
                h('span', { className: 'agy-orch-sec-title', key: 'title' }, title),
                count === undefined || count === null || count === '' ? null : h('span', { className: 'agy-orch-sec-count', key: 'count' }, String(count)),
                hint === undefined || hint === null || hint === '' ? null : h('span', { className: 'agy-orch-sec-hint', key: 'hint' }, hint),
              ),
            ),
            open === true
              ? h('div', {
                  className: 'agy-orch-sec-body agy-accordion-body',
                  id: `agy-orch-sec-${id}`,
                }, h('div', { className: 'agy-accordion-inner' }, children))
              : null,
          )
        }

        /** Whether this host can open a finding's file:line. */
        function canOpenFindingFile(finding) {
          return typeof finding?.file === 'string' && finding.file.length > 0 && findHostFileOpener(ctx) !== undefined
        }

        /** Ask the host to open a finding's location; a failing opener never throws into the UI. */
        function openFindingFile(finding) {
          return openHostFile(ctx, finding?.file, typeof finding?.line === 'number' ? finding.line : undefined)
        }

        /**
         * The one-sentence "what to do next" for a gate state (UI-06).
         *
         * A partial review is a fail gate whose newest review carries
         * `partial: true`; it gets its own hint listing the omitted files.
         * @returns `{ state, title, advice, omitted? }` with localized strings.
         */
        function gateNextStep(gate, latestReview, dict) {
          const lookup = key => (typeof dict === 'function' ? dict(key) : key)
          if (gate === undefined || gate === null) return undefined
          const state = typeof gate.state === 'string' ? gate.state : 'dirty'
          const unresolved = Array.isArray(gate.unresolved) ? gate.unresolved : []
          if (state === 'fail' && latestReview?.partial === true) {
            const omitted = Array.isArray(latestReview.omittedFiles)
              ? latestReview.omittedFiles.filter(file => typeof file === 'string' && file.length > 0)
              : []
            return {
              state: 'partial',
              title: lookup('orchGateNextPartialTitle'),
              advice: omitted.length > 0
                ? fillTemplate(lookup('orchGateNextPartialAdviceFiles'), {
                    count: omitted.length,
                    files: omitted.slice(0, 5).join(', ') + (omitted.length > 5 ? '…' : ''),
                  })
                : lookup('orchGateNextPartialAdvice'),
              omitted,
            }
          }
          if (state === 'fail') {
            return {
              state,
              title: fillTemplate(lookup('orchGateNextFailTitle'), { count: unresolved.length }),
              advice: lookup('orchGateNextFailAdvice'),
            }
          }
          if (state === 'dirty') return { state, title: lookup('orchGateNextDirtyTitle'), advice: lookup('orchGateNextDirtyAdvice') }
          if (state === 'stalled') return { state, title: lookup('orchGateNextStalledTitle'), advice: lookup('orchGateNextStalledAdvice') }
          if (state === 'stale') return { state, title: lookup('orchGateNextStaleTitle'), advice: lookup('orchGateNextStaleAdvice') }
          if (state === 'reviewing') return { state, title: lookup('orchGateNextReviewingTitle'), advice: lookup('orchGateNextReviewingAdvice') }
          if (state === 'accepted') return { state, title: lookup('orchGateNextAcceptedTitle'), advice: lookup('orchGateNextAcceptedAdvice') }
          if (state === 'clean') return { state, title: lookup('orchGateNextCleanTitle'), advice: lookup('orchGateNextCleanAdvice') }
          return { state, title: gateStateLabel(state), advice: undefined }
        }

        /** Group findings by severity, strongest first; unknown severities follow in stable order. */
        function groupFindingsBySeverity(findings) {
          const order = ['blocker', 'major', 'minor', 'nit']
          const map = new Map()
          for (const finding of Array.isArray(findings) ? findings : []) {
            const severity = typeof finding?.severity === 'string' && finding.severity.length > 0 ? finding.severity : 'major'
            if (!map.has(severity)) map.set(severity, [])
            map.get(severity).push(finding)
          }
          const extras = [...map.keys()].filter(key => !order.includes(key)).sort()
          return [...order, ...extras].filter(key => map.has(key)).map(severity => ({ severity, items: map.get(severity) }))
        }

        /** Human label for where a seat's route came from. */
        function seatSourceLabel(source) {
          if (source === 'session') return t('orchSourceSession')
          if (source === 'default') return t('orchSourceDefault')
          return t('orchSourceCli')
        }

        /** Localized label for a review profile (REV-06). */
        function reviewProfileLabel(profile) {
          if (profile === 'security') return t('profileSecurity')
          if (profile === 'performance') return t('profilePerformance')
          if (profile === 'accessibility') return t('profileAccessibility')
          if (profile === 'api-compatibility') return t('profileApiCompatibility')
          return typeof profile === 'string' ? profile : ''
        }

        /** Human label for one gate state. */
        function gateStateLabel(state) {
          if (state === 'clean') return t('orchGateClean')
          if (state === 'dirty') return t('orchGateDirty')
          if (state === 'reviewing') return t('orchGateReviewing')
          if (state === 'stalled') return t('orchGateStalled')
          if (state === 'accepted') return t('orchGateAccepted')
          if (state === 'fail') return t('orchGateFail')
          if (state === 'stale') return t('orchGateStale')
          return t('orchGateDirty')
        }

        /** The chip one review's verdict is shown with. */
        function verdictChip(review) {
          // V1.1.1-FIX-06: an expired pass reads as stale in the trail, and a
          // clipped review (V1.1.1-FIX-05) never looks like a clean pass.
          if (review?.verdict === 'stale') {
            return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'stale' }, t('orchReviewStale'))
          }
          if (review?.verdict === 'fail') {
            return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'fail' }, t('orchReviewFail'))
          }
          if (review?.partial === true) {
            return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'partial' }, t('orchReviewPartial'))
          }
          if (review?.notes === true) {
            return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'notes' }, t('orchReviewNotes'))
          }
          return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'pass' }, t('orchReviewPass'))
        }

        /**
         * UI-29: a compact stack of metadata tags. Wide containers lay the tags
         * out flat; narrow containers overlap them and reveal the full row on
         * hover, focus, click/tap or Enter, with Escape collapsing it again.
         */
        function MetaStack({ className, label, children }) {
          const [open, setOpen] = useState(false)
          const toggle = (event) => {
            event?.stopPropagation?.()
            setOpen(value => value !== true)
          }
          const onKeyDown = (event) => {
            if (event?.key === 'Escape') {
              event.preventDefault?.()
              event.stopPropagation?.()
              setOpen(false)
              return
            }
            if (event?.key === 'Enter' || event?.key === ' ') {
              event.preventDefault?.()
              event.stopPropagation?.()
              setOpen(value => value !== true)
            }
          }
          return h('span', {
            className: `agy-meta-stack${className === undefined || className === '' ? '' : ` ${className}`}`,
            'data-open': open ? 'true' : 'false',
            role: 'group',
            tabIndex: 0,
            'aria-label': label,
            onClick: toggle,
            onKeyDown,
          }, children)
        }

        /**
         * One finding row: severity, optional location, problem text, and a copy action.
         *
         * UI-07: long problem text is clamped to two lines with an expand/collapse
         * toggle; a file:line becomes a button only when the host exposes an
         * opener, otherwise it stays plain text and the copy action is unchanged.
         */
        function FindingRow({ finding, resolved, inputActions, onAction }) {
          const { copied, markCopied, reset: resetCopied } = useCopyFeedback()
          const [expanded, setExpanded] = useState(false)
          const [insertState, setInsertState] = useState({ inserted: false, error: undefined })
          // The same row index can be reused for a different finding (another
          // review round), and a stale "copied"/"expanded" there would claim the
          // new text was copied or opened when it never was.
          useEffect(() => {
            resetCopied()
            setExpanded(false)
            setInsertState({ inserted: false, error: undefined })
          }, [finding?.problem, finding?.file, finding?.line, finding?.fix, finding?.severity, resolved])
          const severity = typeof finding?.severity === 'string' && finding.severity.length > 0
            ? finding.severity
            : 'major'
          const location = typeof finding?.file === 'string' && finding.file.length > 0
            ? `${finding.file}${typeof finding.line === 'number' ? `:${finding.line}` : ''}`
            : undefined
          const problem = typeof finding?.problem === 'string' ? finding.problem : ''
          const fix = typeof finding?.fix === 'string' ? finding.fix : ''
          const long = problem.length > 140 || problem.includes('\n') || fix.length > 140 || fix.includes('\n')
          const openable = location !== undefined && canOpenFindingFile(finding)
          const copy = () => {
            // A host without the async clipboard API (an old webview, a test
            // double) must not throw on a click that cannot work.
            const clipboard = typeof navigator !== 'undefined' ? navigator?.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
            const payload = findingClipboardText(finding)
            if (payload.length === 0) return
            void Promise.resolve(clipboard.writeText(payload)).then(
              () => markCopied(),
              () => {},
            )
          }
          const failAction = (error) => {
            setInsertState({ inserted: false, error: String(error?.message ?? error) })
          }
          const insertDraft = () => {
            if (!insertDraftAvailable(inputActions)) return
            try {
              const result = applyFindingDraft(inputActions, findingDraftText(finding, key => t(key)))
              if (result !== null && result !== undefined && typeof result.then === 'function') {
                result.catch(failAction)
              }
              setInsertState({ inserted: true, error: undefined })
            } catch (error) {
              failAction(error)
            }
          }
          const markFalsePositive = () => {
            if (typeof onAction !== 'function') return
            try {
              const result = onAction('mark-false-positive', {
                findingId: finding?.findingId,
                problem,
                file: finding?.file,
                line: finding?.line,
                severity,
              })
              if (result !== null && result !== undefined && typeof result.then === 'function') {
                result.catch(failAction)
              }
            } catch (error) {
              failAction(error)
            }
          }
          const metaTags = [
            h('span', { className: 'agy-orch-sev', key: 'sev', 'data-sev': severity }, severityLabel(severity, key => t(key))),
            resolved === true
              ? h('span', { className: 'agy-orch-resolved-mark', key: 'resolved', title: t('orchResolved'), 'aria-hidden': 'true' }, h(AgyIcon, { name: 'check', size: 11 }))
              : null,
            finding?.evolution === 'new' || finding?.evolution === 'persisted'
              ? h('span', {
                  className: 'agy-orch-evolution',
                  key: 'evolution',
                  'data-evolution': finding.evolution,
                }, finding.evolution === 'new' ? t('orchFindingNew') : t('orchFindingPersisted'))
              : null,
            typeof finding?.disputeStatus === 'string' && finding.disputeStatus.length > 0
              ? h('span', {
                  className: 'agy-orch-dispute',
                  key: 'dispute',
                  'data-status': finding.disputeStatus,
                }, finding.disputeStatus === 'withdrawn' ? t('orchDisputeWithdrawn') : t('orchDisputeUpheld'))
              : null,
            typeof finding?.originalSeverity === 'string' && finding.originalSeverity.length > 0
              ? h('span', {
                  className: 'agy-orch-downgraded',
                  key: 'downgraded',
                }, `${t('orchOriginally')} ${severityLabel(finding.originalSeverity, key => t(key))}`)
              : null,
          ].filter(Boolean)
          const insert = insertState ?? { inserted: false, error: undefined }
          return h('div', {
            className: resolved === true ? 'agy-orch-finding agy-orch-finding-resolved' : 'agy-orch-finding',
            'data-sev': severity,
            ...(resolved === true ? { 'data-resolved': 'true' } : {}),
          }, [
            h(MetaStack, {
              key: 'meta',
              className: 'agy-orch-finding-meta',
              label: t('metaStackLabel'),
              children: metaTags,
            }),
            h('div', { className: 'agy-orch-finding-main', key: 'text' }, [
              h('div', { className: `agy-orch-finding-text${long && expanded !== true ? ' agy-orch-finding-text-clamped' : ''}`, key: 'body' }, [
                location === undefined
                  ? null
                  : openable
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-finding-loc agy-orch-finding-loc-link',
                        key: 'loc',
                        title: t('orchOpenFile'),
                        onClick: () => openFindingFile(finding),
                      }, `${location} `)
                    : h('span', { className: 'agy-orch-finding-loc', key: 'loc' }, `${location} `),
                h('span', { key: 'p' }, problem),
              ]),
              fix.length === 0
                ? null
                : h('div', { className: 'agy-orch-finding-fix', key: 'fix' }, [
                    h('span', { className: 'agy-orch-finding-fix-label', key: 'label' }, t('toolFixLabel')),
                    h('span', {
                      className: `agy-orch-finding-fix-text${long && expanded !== true ? ' agy-orch-finding-fix-clamped' : ''}`,
                      key: 'text',
                    }, fix),
                  ]),
              long
                ? h('button', {
                    type: 'button',
                    className: 'agy-orch-link agy-orch-finding-toggle',
                    key: 'toggle',
                    'aria-expanded': expanded === true ? 'true' : 'false',
                    onClick: () => setExpanded(value => value !== true),
                  }, expanded === true ? t('orchCollapse') : t('orchExpand'))
                : null,
              insert.error === undefined
                ? null
                : h('div', { className: 'agy-orch-action-error', role: 'alert', key: 'action-error' }, insert.error),
            ]),
            insertDraftAvailable(inputActions) || (typeof onAction === 'function' && resolved !== true)
              ? h('div', { className: 'agy-orch-finding-actions', key: 'actions' }, [
                  insertDraftAvailable(inputActions)
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-orch-insert-draft',
                        key: 'insert',
                        title: t('orchInsertDraft'),
                        onClick: insertDraft,
                      }, insert.inserted === true ? t('orchInserted') : t('orchInsertDraft'))
                    : null,
                  typeof onAction === 'function' && resolved !== true
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-orch-false-positive',
                        key: 'false-positive',
                        onClick: markFalsePositive,
                      }, t('orchFalsePositive'))
                    : null,
                ])
              : null,
            h('button', {
              type: 'button',
              className: 'agy-orch-copy',
              key: 'copy',
              title: t('orchCopyFinding'),
              onClick: copy,
            }, copied === true ? t('orchCopied') : t('orchCopy')),
          ])
        }

        /**
         * One seat: the tier's effective route and where it came from.
         *
         * A seat is a button, not a row of text: every field it shows is editable
         * in the quick-config dialog, and clicking it is the shortest path there.
         */
        function SeatRow({ seat, onOpen }) {
          const [metaOpen, setMetaOpen] = useState(false)
          const tier = seat?.tier
          const label = tier === 'plan' ? t('tierPlanBadge') : (tier === 'consult' ? t('tierQuickBadge') : t('tierReviewBadge'))
          const model = typeof seat?.model === 'string' && seat.model.length > 0 ? seat.model : t('orchNoModel')
          const modelText = middleEllipsis(model, 28)
          const effort = typeof seat?.effort === 'string' ? seat.effort : undefined
          const enabled = seat?.enabled !== false
          const last = seat?.lastUsed
          const lastText = last === undefined
            ? undefined
            : [last.model, last.effort].filter(Boolean).join(' · ')
          return h('button', {
            type: 'button',
            className: 'agy-orch-seat',
            'data-tier': tier ?? 'consult',
            'data-live': seat?.live === true,
            'data-enabled': enabled,
            title: [enabled ? undefined : t('orchSeatDisabled'), model, effort, lastText === undefined ? undefined : `${t('orchLastUsed')} ${lastText}`]
              .filter(Boolean).join(' · '),
            onClick: (event) => {
              const target = event?.target
              const inMeta = target !== undefined && target !== null && typeof target.closest === 'function'
                && target.closest('.agy-orch-seat-meta') !== null
              if (inMeta) {
                const button = event?.currentTarget
                const root = button !== undefined && button !== null && typeof button.closest === 'function'
                  ? button.closest('.agy-orch')
                  : undefined
                const width = root !== undefined && root !== null && typeof root.clientWidth === 'number'
                  ? root.clientWidth
                  : undefined
                // Wide panels already show the tags flat; let that click open
                // quick config as before. Narrow panels toggle the stack.
                if (width === undefined || width <= 384) {
                  event.stopPropagation?.()
                  setMetaOpen(value => value !== true)
                  return
                }
              }
              onOpen?.(tier)
            },
            onKeyDown: (event) => {
              if (event?.key !== 'Escape' || metaOpen !== true) return
              event.preventDefault?.()
              event.stopPropagation?.()
              setMetaOpen(false)
            },
          }, [
            h('span', { className: 'agy-orch-seat-label', key: 'label' }, label),
            h('span', { className: 'agy-orch-seat-model', key: 'model', title: model }, modelText),
            h('span', {
              className: 'agy-meta-stack agy-orch-seat-meta',
              key: 'meta',
              'data-open': metaOpen ? 'true' : 'false',
            }, [
              enabled && effort === undefined ? null : h('span', { className: 'agy-orch-effort', key: 'effort' }, enabled ? effort : t('orchSeatDisabled')),
              h('span', {
                className: 'agy-orch-src',
                key: 'src',
                'data-src': seat?.modelSource ?? 'cli',
              }, seatSourceLabel(seat?.modelSource)),
            ]),
          ])
        }

        /**
         * Group unresolved blockers by their finding file path.
         *
         * Findings without a file share one "unspecified" bucket at the end.
         * Real files come first, ordered by issue count (descending) then path.
         */
        function groupUnresolvedByFile(unresolved) {
          const groups = new Map()
          for (const finding of unresolved) {
            const file = typeof finding?.file === 'string' ? finding.file.trim() : ''
            let group = groups.get(file)
            if (group === undefined) {
              group = { file, count: 0, line: undefined }
              groups.set(file, group)
            }
            group.count += 1
            if (group.line === undefined && typeof finding?.line === 'number' && Number.isFinite(finding.line)) {
              group.line = finding.line
            }
          }
          return [...groups.values()].sort((a, b) => {
            if ((a.file === '') !== (b.file === '')) return a.file === '' ? 1 : -1
            if (b.count !== a.count) return b.count - a.count
            return a.file < b.file ? -1 : a.file > b.file ? 1 : 0
          })
        }

        /**
         * The quality gate: current state, the next step (UI-06), per-directory
         * or per-file summary (additive `gate.dirs`, absent on old snapshots),
         * facts and the unresolved findings.
         */
        function GateSection({ gate, repoPolicy, latestReview, onReview, inputActions, onAction }) {
          // Keep view and fold state in one slot: the test hooks shim positions
          // updates by hook order, so the component must not grow a new slot.
          const [storedSummary, setSummaryState] = useState({ view: 'dirs', open: false })
          const summary = storedSummary ?? { view: 'dirs', open: false }
          // A different gate state or epoch starts with the summary folded.
          useEffect(() => {
            setSummaryState(previous => previous?.open ? { ...previous, open: false } : previous)
          }, [gate?.epoch, gate?.state])
          if (gate === undefined || gate === null) return null
          const view = summary.view === 'file' ? 'file' : 'dirs'
          const summaryOpen = summary.open === true
          const switchView = (nextView) => {
            setSummaryState(previous => previous.view === nextView && previous.open
              ? previous
              : { view: nextView, open: true })
          }
          const policyLine = repoPolicyLine(repoPolicy, t)
          const state = typeof gate.state === 'string' ? gate.state : 'dirty'
          const unresolved = Array.isArray(gate.unresolved) ? gate.unresolved : []
          const acceptedReason = state === 'accepted' && typeof gate.accepted?.reason === 'string'
            && gate.accepted.reason.length > 0
            ? gate.accepted.reason
            : undefined
          const facts = []
          if (typeof gate.rounds === 'number' && gate.rounds > 0) {
            facts.push(`${gate.rounds}/${typeof gate.maxRounds === 'number' ? gate.maxRounds : '?'} ${t('orchGateRounds')}`)
          }
          if (typeof gate.reviewing === 'number' && gate.reviewing > 0) facts.push(t('orchGateReviewing'))
          if (typeof gate.dirty === 'number' && gate.dirty > 0) facts.push(`${gate.dirty} ${t('orchGateDirtyDirs')}`)
          if (gate.requireReview === true) facts.push(t('orchGateRequire'))
          if (gate.requireReview === false) facts.push(t('orchGateNoRequire'))
          const next = gateNextStep(gate, latestReview, key => t(key))
          const dirs = Array.isArray(gate.dirs) ? gate.dirs : []
          const fileGroups = groupUnresolvedByFile(unresolved)
          // Old snapshots without gate.dirs still get file grouping from their
          // unresolved findings instead of an empty directory list.
          const activeView = view === 'dirs' && dirs.length === 0 && fileGroups.length > 0 ? 'file' : view
          const showSummary = dirs.length > 0 || fileGroups.length > 0
          const summaryCount = activeView === 'file' ? fileGroups.length : dirs.length
          const summaryLabel = activeView === 'file' ? t('orchGateFiles') : t('orchGateDirs')
          const summaryList = activeView === 'file'
            ? h('div', { className: 'agy-orch-gate-file-list', key: 'list' }, fileGroups.length === 0
                ? h('div', { className: 'agy-orch-sub', key: 'empty' }, t('orchGateFilesEmpty'))
                : fileGroups.map((group, index) => {
                    const fileless = group.file.length === 0
                    const openable = !fileless && canOpenFindingFile(group)
                    const fileLabel = fileless ? t('orchGateNoFile') : middleEllipsis(group.file, 36)
                    return h('div', {
                      className: 'agy-orch-gate-file',
                      'data-fileless': fileless ? 'true' : undefined,
                      key: `${fileless ? 'nofile' : group.file}-${index}`,
                    }, [
                      openable
                        ? h('button', {
                            type: 'button',
                            className: 'agy-orch-link agy-orch-gate-file-path agy-orch-gate-file-open',
                            key: 'path',
                            title: `${t('orchOpenFile')} · ${group.file}`,
                            onClick: () => openFindingFile(group),
                          }, fileLabel)
                        : h('span', { className: 'agy-orch-gate-file-path', key: 'path', title: fileless ? undefined : group.file }, fileLabel),
                      h('span', { className: 'agy-orch-gate-file-meta', key: 'meta' }, `${group.count} ${t('orchGateFileIssues')}`),
                    ])
                  }))
            : h('div', { className: 'agy-orch-gate-dir-list', key: 'list' }, dirs.map((entry, index) => {
                const dirState = typeof entry?.state === 'string' ? entry.state : 'clean'
                const dirRounds = typeof entry?.rounds === 'number' && entry.rounds > 0
                  ? `${entry.rounds} ${t('orchGateRounds')}`
                  : undefined
                const dirUnresolved = typeof entry?.unresolved === 'number' && entry.unresolved > 0
                  ? `${entry.unresolved} ${t('orchGateUnresolved')}`
                  : undefined
                const dirPath = String(entry?.dir ?? '')
                return h('div', {
                  className: 'agy-orch-gate-dir',
                  'data-state': dirState,
                  key: `${entry?.dir ?? 'dir'}-${index}`,
                }, [
                  h('span', { className: 'agy-orch-gate-dir-state', key: 'state' }, gateStateLabel(dirState)),
                  h('span', { className: 'agy-orch-gate-dir-path', key: 'path', title: dirPath }, middleEllipsis(dirPath, 36)),
                  dirRounds === undefined && dirUnresolved === undefined
                    ? null
                    : h('span', { className: 'agy-orch-gate-dir-meta', key: 'meta' }, [dirRounds, dirUnresolved].filter(Boolean).join(' · ')),
                ])
              }))
          return h('div', { className: 'agy-orch-gate', 'data-state': state }, [
            h('div', { className: 'agy-orch-gate-head', key: 'head' }, [
              h('span', { className: 'agy-orch-gate-state', key: 'state' }, gateStateLabel(state)),
              ...facts.map((fact, index) => h('span', { className: 'agy-orch-fact', key: `f${index}` }, fact)),
              gate.derived === true ? h('span', { className: 'agy-orch-derived', key: 'derived' }, t('orchDerived')) : null,
            ]),
            next === undefined
              ? null
              : h('div', { className: 'agy-orch-gate-next', key: 'next' }, [
                  h('span', { className: 'agy-orch-gate-next-title', key: 'title' }, `${t('orchGateNextTitle')}: ${next.title}`),
                  next.advice === undefined
                    ? null
                    : h('span', { className: 'agy-orch-gate-next-advice', key: 'advice' }, next.advice),
                ]),
            showSummary
              ? h('div', { className: 'agy-orch-gate-dirs', key: 'dirs' }, [
                  h('div', { className: 'agy-orch-gate-viewrow', key: 'viewrow' }, [
                    h('div', {
                      className: 'agy-orch-gate-viewtabs',
                      key: 'tabs',
                      role: 'group',
                      'aria-label': t('orchGateViewLabel'),
                    }, [
                      h('button', {
                        type: 'button',
                        className: 'agy-orch-gate-viewtab',
                        key: 'by-dir',
                        'data-view': 'dirs',
                        'aria-pressed': activeView === 'dirs' ? 'true' : 'false',
                        disabled: dirs.length === 0,
                        onClick: () => switchView('dirs'),
                      }, `${t('orchGateByDir')} (${dirs.length})`),
                      h('button', {
                        type: 'button',
                        className: 'agy-orch-gate-viewtab',
                        key: 'by-file',
                        'data-view': 'file',
                        'aria-pressed': activeView === 'file' ? 'true' : 'false',
                        onClick: () => switchView('file'),
                      }, `${t('orchGateByFile')} (${fileGroups.length})`),
                    ]),
                    h('button', {
                      type: 'button',
                      className: 'agy-orch-link agy-orch-gate-dirs-toggle',
                      key: 'toggle',
                      'aria-expanded': summaryOpen === true ? 'true' : 'false',
                      onClick: () => setSummaryState(previous => ({ ...previous, open: !previous.open })),
                    }, h('span', { key: 'label' }, `${summaryLabel} (${summaryCount})`),
                      h(AgyIcon, { name: 'chevron', size: 12, className: summaryOpen === true ? 'agy-chev-open' : undefined })),
                  ]),
                  summaryOpen === true ? summaryList : null,
                ])
              : null,
            // Where the gate's rules came from. A downgraded policy is a gate
            // fact: the review ran without the project's own red lines.
            policyLine === undefined
              ? null
              : h('div', { className: 'agy-orch-repo-policy', 'data-status': policyLine.status, key: 'repo-policy' }, [
                  h('span', { className: 'agy-orch-repo-policy-text', key: 'text' }, policyLine.text),
                  policyLine.warning === undefined
                    ? null
                    : h('span', { className: 'agy-orch-repo-policy-warn', key: 'warn' }, policyLine.warning),
                ]),
            acceptedReason === undefined
              ? null
              : h('div', { className: 'agy-orch-sub', key: 'accepted' }, `${t('orchGateAccepted')}: ${acceptedReason}`),
            unresolved.length === 0
              ? h('div', { className: 'agy-orch-sub', key: 'settled' }, t('orchGateSettled'))
              : typeof onReview === 'function'
                // With a review section in the same panel, the gate links to it
                // instead of rendering the same findings twice.
                ? h('div', { className: 'agy-orch-gate-unresolved', key: 'unresolved' }, [
                    h('span', { className: 'agy-orch-sub', key: 'count' }, `${t('orchGateUnresolved')} (${unresolved.length})`),
                    h('button', {
                      type: 'button',
                      className: 'agy-orch-link agy-orch-gate-review-link',
                      key: 'review-link',
                      onClick: onReview,
                    }, t('orchGateViewReview')),
                  ])
                // A durable gate can survive a restart with no review history;
                // without a review section the gate must still show its blockers.
                : h('div', { key: 'unresolved' }, [
                    h('div', { className: 'agy-orch-sub', key: 'title' }, `${t('orchGateUnresolved')} (${unresolved.length})`),
                    ...unresolved.map((finding, index) => h(FindingRow, { key: `u${index}`, finding, inputActions, onAction })),
                  ]),
          ])
        }

        /**
         * The panel's manual controls.
         *
         * Deliberately not a tool: interrupting a run, dropping the agy
         * conversation and ruling on a stalled gate are user decisions, and DSH
         * must never be able to make them on the user's behalf. Every button here
         * posts one action; the Host route calls the planner runtime directly.
         */
        function GateControls({ gate, live, conversation, pendingPreflight, onAction, busy, error, sessionId }) {
          const [reason, setReason] = useState('')
          const [confirming, setConfirming] = useState(false)
          const [confirmResetAction, setConfirmResetAction] = useState(undefined)
          // Leaving the stalled state must never leave a stale confirmation armed.
          useEffect(() => {
            if (gate?.state !== 'stalled') {
              setConfirming(false)
              setConfirmResetAction(current => (current === 'reset-rounds' ? undefined : current))
            }
          }, [gate?.state])
          // A reason and an armed confirmation belong to the task and the gate
          // epoch they were typed for; never carry them into another session or
          // a later change that reopened the gate (review round 1).
          useEffect(() => {
            setReason('')
            setConfirming(false)
            setConfirmResetAction(undefined)
          }, [sessionId, gate?.epoch])
          // A conversation reset confirmation belongs to a visible conversation.
          useEffect(() => {
            if (conversation?.turns === undefined) {
              setConfirmResetAction(current => (current === 'reset-conversation' ? undefined : current))
            }
          }, [conversation?.turns])
          if (typeof onAction !== 'function') return null
          const fire = (action, extra) => {
            const pending = onAction(action, extra)
            if (pending !== null && pending !== undefined && typeof pending.catch === 'function') pending.catch(() => {})
          }
          const running = live?.status === 'running'
          const stalled = gate?.state === 'stalled'
          const turns = typeof conversation?.turns === 'number' ? conversation.turns : undefined
          const maxTurns = typeof conversation?.maxTurns === 'number' ? conversation.maxTurns : undefined
          const hasConversation = turns !== undefined
          const hasPendingPreflight = typeof pendingPreflight?.command === 'string' && pendingPreflight.command.length > 0
          if (!running && !stalled && !hasConversation && !hasPendingPreflight) return null
          const disabled = busy === true
          const reasonText = typeof reason === 'string' ? reason.trim() : ''
          const canAccept = !disabled && reasonText.length > 0
          const control = (key, label, action, extra) => h('button', {
            type: 'button',
            className: 'agy-orch-control',
            key,
            disabled,
            onClick: () => fire(action, extra),
          }, label)
          const confirmableControl = (key, label, action) => h('button', {
            type: 'button',
            className: 'agy-orch-control',
            key,
            disabled,
            'aria-expanded': confirmResetAction === action ? 'true' : 'false',
            onClick: () => {
              if (disabled) return
              // First click only arms the inline confirmation; a second path
              // through the confirmation bar actually posts the action.
              if (confirmResetAction !== action) {
                setConfirming(false)
                setConfirmResetAction(action)
              }
            },
          }, label)
          const resetConfirmText = confirmResetAction === 'reset-conversation'
            ? t('orchResetConversationConfirm')
            : confirmResetAction === 'reset-rounds'
              ? t('orchResetRoundsConfirm')
              : undefined
          return h('div', { className: 'agy-orch-controls' }, [
            hasPendingPreflight
              ? h('div', { className: 'agy-orch-preflight-pending', key: 'pending-preflight' }, [
                  h('span', { className: 'agy-orch-sub agy-orch-preflight-title', key: 'title' }, t('orchPreflightPending')),
                  h('code', { className: 'agy-orch-preflight-command', key: 'command' }, pendingPreflight.command),
                  h('span', { className: 'agy-orch-sub', key: 'hint' }, t('orchPreflightPendingHint')),
                  control('confirm-preflight', t('orchPreflightConfirm'), 'confirm-preflight'),
                ])
              : null,
            hasConversation
              ? h('span', { className: 'agy-orch-fact', key: 'conv' },
                  `${t('orchConversation')} ${formatCount(turns)}/${formatCount(maxTurns)}`)
              : null,
            hasConversation ? confirmableControl('reset-conv', t('orchResetConversation'), 'reset-conversation') : null,
            running ? control('interrupt', t('orchInterrupt'), 'interrupt') : null,
            stalled
              ? h('input', {
                  className: 'agy-orch-reason',
                  key: 'reason',
                  value: typeof reason === 'string' ? reason : '',
                  maxLength: 300,
                  placeholder: t('orchAcceptReason'),
                  'aria-label': t('orchAcceptReason'),
                  onChange: (event) => {
                    setReason(String(event?.target?.value ?? ''))
                    setConfirming(false)
                  },
                })
              : null,
            stalled && reasonText.length === 0
              ? h('span', { className: 'agy-orch-sub', key: 'reason-hint' }, t('orchAcceptReasonRequired'))
              : null,
            stalled
              ? h('button', {
                  type: 'button',
                  // UI-06: accepting is the dangerous control — danger variant,
                  // a required reason and a second confirmation click.
                  className: 'agy-orch-control agy-orch-control-danger',
                  key: 'accept',
                  disabled: !canAccept,
                  title: reasonText.length === 0 ? t('orchAcceptReasonRequired') : undefined,
                  onClick: () => {
                    if (!canAccept) return
                    if (confirming !== true) {
                      setConfirmResetAction(undefined)
                      setConfirming(true)
                      return
                    }
                    setConfirming(false)
                    fire('accept-stalled', { reason: reasonText })
                  },
                }, confirming === true ? t('orchAcceptConfirm') : t('orchAcceptStalled'))
              : null,
            stalled && confirming === true
              ? h('button', {
                  type: 'button',
                  className: 'agy-orch-control',
                  key: 'cancel-accept',
                  disabled,
                  onClick: () => setConfirming(false),
                }, t('orchCancel'))
              : null,
            stalled && confirming === true
              ? h('span', { className: 'agy-orch-sub', key: 'confirm-hint' }, t('orchAcceptConfirmHint'))
              : null,
            stalled ? confirmableControl('reset-rounds', t('orchResetRounds'), 'reset-rounds') : null,
            resetConfirmText === undefined
              ? null
              : h('div', { className: 'agy-orch-confirm', role: 'group', 'aria-label': t('orchConfirmReset'), key: 'reset-confirm' }, [
                  h('span', { className: 'agy-orch-sub agy-orch-confirm-text', key: 'text', role: 'alert' }, resetConfirmText),
                  h('button', {
                    type: 'button',
                    className: 'agy-orch-control agy-orch-control-danger',
                    key: 'confirm',
                    disabled,
                    'data-confirm-action': confirmResetAction,
                    onClick: () => {
                      if (disabled) return
                      const action = confirmResetAction
                      setConfirmResetAction(undefined)
                      if (action === 'reset-conversation' || action === 'reset-rounds') fire(action)
                    },
                  }, t('orchConfirmReset')),
                  h('button', {
                    type: 'button',
                    className: 'agy-orch-control',
                    key: 'cancel',
                    disabled,
                    onClick: () => setConfirmResetAction(undefined),
                  }, t('orchCancel')),
                ]),
            busy === true ? h('span', { className: 'agy-orch-sub', key: 'busy', role: 'status' }, t('orchBusy')) : null,
            typeof error === 'string' && error.length > 0
              ? h('span', { className: 'agy-orch-control-error', key: 'error', role: 'alert' }, `${t('orchControlFailed')}: ${error}`)
              : null,
          ])
        }

        /**
         * The newest review, with findings grouped by severity, an evolution
         * filter and a verdict-coloured timeline of earlier rounds (UI-07).
         * Filtering and switching rounds are local state only — no requests.
         */
        function ReviewSection({ history, selected, onSelect, sessionId, plan, inputActions, onAction }) {
          const [filter, setFilter] = useState('all')
          const [severity, setSeverity] = useState('all')
          const [query, setQuery] = useState('')
          const { copied: copiedAll, markCopied: markAllCopied, reset: resetCopiedAll } = useCopyFeedback()
          const { copied: copiedFixPrompt, markCopied: markFixPromptCopied, reset: resetFixPromptCopied } = useCopyFeedback()
          const { copied: reportCopied, markCopied: markReportCopied, reset: resetReportCopied } = useCopyFeedback()
          const list = Array.isArray(history) ? history : []
          const index = typeof selected === 'number' ? selected : list.length - 1
          // A filter belongs to the round it was chosen in: switching rounds or
          // sessions resets it, so an earlier round without evolution tags can
          // never be hidden behind a filter bar that is not rendered (review round 1).
          useEffect(() => {
            setFilter('all')
            setSeverity('all')
            setQuery('')
            resetCopiedAll()
            resetFixPromptCopied()
            resetReportCopied()
          }, [index, sessionId])
          const active = list[index]
          const findings = Array.isArray(active?.findings) ? active.findings : []
          const resolvedList = Array.isArray(active?.resolvedFindings) ? active.resolvedFindings : []
          const withdrawnList = Array.isArray(active?.withdrawnFindings) ? active.withdrawnFindings : []
          const acceptanceList = Array.isArray(active?.acceptance) ? active.acceptance : []
          const planAcceptance = Array.isArray(plan?.acceptance) ? plan.acceptance : []
          const sourceKey = active === undefined || active === null
            ? ''
            : findings.map(finding => findingClipboardText(finding)).join('\n') + '|' + resolvedList.length
          // UI-24: a copied state belongs to the exact filter/source it was
          // copied from; any change clears it immediately instead of showing a
          // stale "copied" label for different results.
          useEffect(() => {
            resetCopiedAll()
            resetFixPromptCopied()
            resetReportCopied()
          }, [filter, severity, query, index, sessionId, sourceKey])
          if (active === undefined || active === null) return null
          const severityOrder = ['blocker', 'major', 'minor', 'nit']
          const severityOf = (finding) => (
            typeof finding?.severity === 'string' && severityOrder.includes(finding.severity)
              ? finding.severity
              : 'major'
          )
          const meta = [
            formatReviewCycleLabel(active, key => t(key)),
            typeof active.adaptive?.reason === 'string'
              ? `${t('reviewAdaptive')} · ${active.adaptive.reason}`
              : undefined,
            typeof active.model === 'string' ? active.model : undefined,
            typeof active.ms === 'number' ? duration(active.ms) : undefined,
            typeof active.scope === 'string' ? scopeLabel(active.scope, key => t(key)) : undefined,
          ].filter(Boolean)
          const newCount = findings.filter(finding => finding?.evolution === 'new').length
          const persistedCount = findings.filter(finding => finding?.evolution === 'persisted').length
          const hasEvolution = newCount + persistedCount > 0
          // Without evolution tags there is no filter bar to clear a stale
          // selection, so the guard falls back to "all" as well.
          const activeFilter = hasEvolution && (filter === 'new' || filter === 'persisted') ? filter : 'all'
          const evolutionVisible = activeFilter === 'all' ? findings : findings.filter(finding => finding?.evolution === activeFilter)
          // Severity and free-text search compose with the evolution filter.
          // Keeping them separate from `agy-orch-filter-chip` leaves the
          // evolution bar's existing keyboard/ARIA contract untouched.
          const severityCounts = {}
          for (const finding of evolutionVisible) {
            const sev = severityOf(finding)
            severityCounts[sev] = (severityCounts[sev] ?? 0) + 1
          }
          const presentSeverities = severityOrder.filter(sev => (severityCounts[sev] ?? 0) > 0)
          const activeSeverity = severity === 'all' || presentSeverities.includes(severity) ? severity : 'all'
          const queryText = typeof query === 'string' ? query.trim().toLowerCase() : ''
          const visible = evolutionVisible
            .filter(finding => activeSeverity === 'all' || severityOf(finding) === activeSeverity)
            .filter(finding => {
              if (queryText.length === 0) return true
              const haystack = [finding?.problem, finding?.file, finding?.line, finding?.fix, finding?.severity]
                .filter(value => value !== undefined && value !== null)
                .join(' ')
                .toLowerCase()
              return haystack.includes(queryText)
            })
          const filtering = activeFilter !== 'all' || activeSeverity !== 'all' || queryText.length > 0
          const groups = groupFindingsBySeverity(visible)
          const filters = [
            { id: 'all', label: t('orchFilterAll'), count: findings.length },
            { id: 'new', label: t('orchFindingNew'), count: newCount },
            { id: 'persisted', label: t('orchFindingPersisted'), count: persistedCount },
          ]
          const clearFindingFilters = () => {
            setFilter('all')
            setSeverity('all')
            setQuery('')
          }
          const copyVisibleFindings = () => {
            const clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function' || visible.length === 0) return
            const payload = visible.map(finding => findingClipboardText(finding)).filter(Boolean).join('\n\n')
            if (payload.length === 0) return
            void Promise.resolve(clipboard.writeText(payload)).then(
              () => markAllCopied(),
              () => {},
            )
          }
          const copyFixPrompt = () => {
            const clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function' || visible.length === 0) return
            const payload = fixPromptMarkdown(visible, key => t(key))
            if (payload.length === 0) return
            void Promise.resolve(clipboard.writeText(payload)).then(
              () => markFixPromptCopied(),
              () => {},
            )
          }
          const reviewRecordMeta = typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {}
          const copyReportMarkdown = () => {
            const clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
            const payload = formatReviewReportMarkdown(buildReviewReport(active, reviewRecordMeta), t)
            void Promise.resolve(clipboard.writeText(payload)).then(
              () => markReportCopied(),
              () => {},
            )
          }
          const exportReportJson = () => {
            const report = buildReviewReport(active, reviewRecordMeta)
            const suffix = report.round === undefined ? '' : `-round-${report.round}`
            triggerJsonDownload(`agy-review-${typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : 'report'}${suffix}.json`, formatReviewReportJson(report))
          }
          const preflightText = typeof active.preflight?.summary === 'string' && active.preflight.summary.length > 0
            ? active.preflight.summary
            : (typeof active.preflight?.command === 'string' && active.preflight.command.length > 0
                ? `✓ ${active.preflight.command}${typeof active.preflight.ms === 'number' ? ` · ${duration(active.preflight.ms)}` : ''}`
                : undefined)
          return h('div', { className: 'agy-orch-review' }, [
            h('div', { className: 'agy-orch-review-head', key: 'head' }, [
              typeof active.profile === 'string' && active.profile.length > 0
                ? h('span', {
                    className: 'agy-orch-profile-badge',
                    key: 'profile',
                    'data-profile': active.profile,
                  }, reviewProfileLabel(active.profile))
                : null,
              verdictChip(active),
              ...meta.map((part, metaIndex) => h('span', { className: 'agy-orch-meta', key: `m${metaIndex}` }, part)),
              active.derived === true ? h('span', { className: 'agy-orch-derived', key: 'derived' }, t('orchDerived')) : null,
            ]),
            h('div', { className: 'agy-orch-review-reportrow', key: 'report' }, [
              h('button', {
                type: 'button',
                className: 'agy-orch-copy agy-orch-review-export agy-orch-review-export-md',
                key: 'export-md',
                title: t('orchExportMarkdown'),
                onClick: copyReportMarkdown,
              }, reportCopied === true ? t('orchCopied') : t('orchExportMarkdown')),
              h('button', {
                type: 'button',
                className: 'agy-orch-copy agy-orch-review-export agy-orch-review-export-json',
                key: 'export-json',
                title: t('orchExportJson'),
                onClick: exportReportJson,
              }, t('orchExportJson')),
            ]),
            typeof active.summary === 'string' && active.summary.length > 0
              ? h('div', { className: 'agy-orch-review-summary', key: 'summary' }, active.summary)
              : null,
            preflightText === undefined
              ? null
              : h('div', { className: 'agy-orch-sub agy-orch-preflight', key: 'preflight' }, preflightText),
            typeof active.redactedCount === 'number' && active.redactedCount > 0
              ? h('div', { className: 'agy-orch-sub agy-orch-redaction', key: 'redaction' },
                  fillTemplate(t('orchRedactedNotice'), { count: formatCount(active.redactedCount) }))
              : null,
            acceptanceList.length === 0
              ? null
              : h('div', { className: 'agy-orch-acceptance', key: 'acceptance' }, [
                  h('div', { className: 'agy-orch-acceptance-head', key: 'head' },
                    fillTemplate(t('orchAcceptanceSummary'), {
                      met: acceptanceList.filter(item => item?.status === 'met').length,
                      total: acceptanceList.length,
                    })),
                  ...acceptanceList.map((item, itemIndex) => {
                    const status = item?.status === 'met' || item?.status === 'unmet' || item?.status === 'uncovered'
                      ? item.status
                      : 'uncovered'
                    const labelKey = status === 'met'
                      ? 'orchAcceptanceMet'
                      : status === 'unmet' ? 'orchAcceptanceUnmet' : 'orchAcceptanceUncovered'
                    const snapshotCriterion = planAcceptance.find(entry => entry?.id !== undefined && entry.id === item?.id)
                    const criterion = typeof item?.criterion === 'string' && item.criterion.length > 0
                      ? item.criterion
                      : (typeof snapshotCriterion?.criterion === 'string' ? snapshotCriterion.criterion : undefined)
                    return h('div', {
                      className: 'agy-orch-acceptance-item',
                      key: `acceptance-${typeof item?.id === 'string' ? item.id : itemIndex}`,
                      'data-status': status,
                    }, [
                      h('span', { className: 'agy-orch-acceptance-status', key: 'status' }, t(labelKey)),
                      item?.id === undefined || item?.id === null
                        ? null
                        : h('span', { className: 'agy-orch-acceptance-id', key: 'id' }, String(item.id)),
                      criterion === undefined || criterion.length === 0
                        ? null
                        : h('span', { className: 'agy-orch-acceptance-text', key: 'text' }, criterion),
                    ])
                  }),
                ]),
            withdrawnList.length === 0
              ? null
              : h('div', { className: 'agy-orch-withdrawn', key: 'withdrawn' }, [
                  h('div', { className: 'agy-orch-withdrawn-head', key: 'head' },
                    `${t('orchWithdrawn')} (${withdrawnList.length})`),
                  ...withdrawnList.map((withdrawn, withdrawnIndex) => {
                    const location = typeof withdrawn?.file === 'string' && withdrawn.file.length > 0
                      ? `${withdrawn.file}${typeof withdrawn.line === 'number' ? `:${withdrawn.line}` : ''}`
                      : undefined
                    return h('div', {
                      className: 'agy-orch-withdrawn-item',
                      key: `withdrawn-${typeof withdrawn?.findingId === 'string' ? withdrawn.findingId : withdrawnIndex}`,
                    }, [
                      location === undefined
                        ? null
                        : h('span', { className: 'agy-orch-withdrawn-loc', key: 'loc' }, location),
                      h('span', { className: 'agy-orch-withdrawn-problem', key: 'problem' },
                        typeof withdrawn?.problem === 'string' ? withdrawn.problem : ''),
                      typeof withdrawn?.reason === 'string' && withdrawn.reason.length > 0
                        ? h('span', { className: 'agy-orch-withdrawn-reason', key: 'reason' },
                            fillTemplate(t('orchWithdrawnReason'), { reason: withdrawn.reason }))
                        : null,
                    ])
                  }),
                ]),
            findings.length === 0
              ? null
              : h('div', { key: 'findings' }, [
                  h('div', { className: 'agy-orch-review-tools', key: 'tools' }, [
                    h('div', { className: 'agy-orch-review-searchrow', key: 'search' }, [
                      h('span', { className: 'agy-orch-review-searchwrap', key: 'searchwrap' }, [
                        h('span', { className: 'agy-orch-review-search-icon', key: 'icon', 'aria-hidden': 'true' },
                          h(AgyIcon, { name: 'search', size: 13 })),
                        h('input', {
                          key: 'input',
                          type: 'search',
                          className: 'agy-orch-review-search',
                          value: query,
                          placeholder: t('orchSearchFindings'),
                          'aria-label': t('orchSearchFindings'),
                          onChange: (event) => setQuery(String(event?.target?.value ?? '')),
                        }),
                        typeof query === 'string' && query.length > 0
                          ? h('button', {
                              key: 'clear',
                              type: 'button',
                              className: 'agy-orch-review-search-clear',
                              'aria-label': t('orchSearchClear'),
                              title: t('orchSearchClear'),
                              onClick: () => setQuery(''),
                            }, h(AgyIcon, { name: 'close', size: 12 }))
                          : null,
                      ]),
                      h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-orch-review-copyall',
                        disabled: visible.length === 0,
                        title: t('orchCopyAllFindings'),
                        onClick: copyVisibleFindings,
                      }, copiedAll === true ? t('orchAllCopied') : t('orchCopyAllFindings')),
                      h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-orch-review-copyfix',
                        disabled: visible.length === 0,
                        title: t('orchCopyFixPrompt'),
                        onClick: copyFixPrompt,
                      }, copiedFixPrompt === true ? t('orchFixPromptCopied') : t('orchCopyFixPrompt')),
                    ]),
                    hasEvolution || presentSeverities.length > 1
                      ? h('div', { className: 'agy-orch-filterbar', key: 'filterbar' }, [
                          hasEvolution
                            ? h('div', { className: 'agy-orch-filters', key: 'filters' }, filters.map(chip => h('button', {
                                key: chip.id,
                                type: 'button',
                                className: 'agy-orch-filter-chip',
                                'data-filter': chip.id,
                                'aria-pressed': activeFilter === chip.id ? 'true' : 'false',
                                onClick: () => setFilter(chip.id),
                              }, `${chip.label} ${chip.count}`)))
                            : null,
                          presentSeverities.length > 1
                            ? h('div', { className: 'agy-orch-sev-filters', key: 'severity', role: 'group', 'aria-label': t('orchAllSeverities') }, [
                                h('button', {
                                  key: 'all',
                                  type: 'button',
                                  className: 'agy-orch-sev-filter',
                                  'data-severity': 'all',
                                  'aria-pressed': activeSeverity === 'all' ? 'true' : 'false',
                                  onClick: () => setSeverity('all'),
                                }, `${t('orchAllSeverities')} ${evolutionVisible.length}`),
                                ...presentSeverities.map(sev => h('button', {
                                  key: sev,
                                  type: 'button',
                                  className: 'agy-orch-sev-filter',
                                  'data-severity': sev,
                                  'aria-pressed': activeSeverity === sev ? 'true' : 'false',
                                  onClick: () => setSeverity(sev),
                                }, `${severityLabel(sev, key => t(key))} ${severityCounts[sev]}`)),
                              ])
                            : null,
                        ])
                      : null,
                    filtering
                      ? h('div', { className: 'agy-orch-review-resultrow', key: 'result' }, [
                          h('span', { className: 'agy-orch-review-result' },
                            fillTemplate(t('orchReviewShowing'), { visible: visible.length, total: findings.length })),
                          h('button', {
                            type: 'button',
                            className: 'agy-orch-link agy-orch-review-clear',
                            onClick: clearFindingFilters,
                          }, t('orchSearchClear')),
                        ])
                      : null,
                  ]),
                  visible.length === 0
                    ? h('div', { className: 'agy-orch-sub', key: 'no-match' }, t('orchNoMatchingFindings'))
                    : h('div', { className: 'agy-orch-findings', key: 'groups' }, groups.map(group => h('div', {
                        key: group.severity,
                        className: 'agy-orch-finding-group',
                        'data-sev': group.severity,
                      }, [
                        h('div', { className: 'agy-orch-finding-group-title', key: 'title' },
                          `${severityLabel(group.severity, key => t(key))} ${group.items.length}`),
                        ...group.items.map((finding, findingIndex) => h(FindingRow, {
                          key: `f-${group.severity}-${findingIndex}`,
                          finding,
                          inputActions,
                          onAction,
                        })),
                      ]))),
                ]),
            resolvedList.length > 0
              ? h('details', { className: 'agy-orch-resolved', key: 'resolved' }, [
                  h('summary', { className: 'agy-orch-resolved-summary', key: 'summary' }, [
                    h('span', { className: 'agy-orch-resolved-chev', key: 'chev', 'aria-hidden': 'true' },
                      h(AgyIcon, { name: 'chevron', size: 12 })),
                    h('span', { className: 'agy-orch-resolved-check', key: 'check', 'aria-hidden': 'true' },
                      h(AgyIcon, { name: 'check', size: 12 })),
                    h('span', { className: 'agy-orch-resolved-title', key: 'title' },
                      `${t('orchResolved')} (${resolvedList.length})`),
                  ]),
                  h('div', { className: 'agy-orch-resolved-body', key: 'body' },
                    ...resolvedList.map((finding, resolvedIndex) => h(FindingRow, {
                      key: `r${resolvedIndex}`,
                      finding,
                      resolved: true,
                      inputActions,
                      onAction,
                    }))),
                ])
              : null,
            list.length > 1
              ? h('div', { className: 'agy-orch-trail agy-orch-timeline', key: 'trail', role: 'group', 'aria-label': t('orchTimelineLabel') },
                  list.map((entry, trailIndex) => {
                    const verdict = entry?.verdict === 'stale'
                      ? 'stale'
                      : entry?.verdict === 'fail'
                        ? 'fail'
                        : entry?.partial === true
                          ? 'partial'
                          : (entry?.notes === true ? 'notes' : 'pass')
                    const verdictText = verdict === 'fail'
                      ? t('orchReviewFail')
                      : verdict === 'stale'
                        ? t('orchReviewStale')
                        : verdict === 'partial'
                          ? t('orchReviewPartial')
                          : (verdict === 'notes' ? t('orchReviewNotes') : t('orchReviewPass'))
                    return h('button', {
                      key: `t${trailIndex}`,
                      type: 'button',
                      className: 'agy-orch-timeline-chip',
                      'data-active': trailIndex === index ? 'true' : 'false',
                      'data-verdict': verdict,
                      'aria-pressed': trailIndex === index ? 'true' : 'false',
                      title: [formatReviewCycleLabel(entry, key => t(key)), entry?.summary].filter(Boolean).join(' '),
                      onClick: () => onSelect(trailIndex),
                    }, [
                      h('span', { className: 'agy-orch-timeline-dot', key: 'dot', 'aria-hidden': true }),
                      h('span', { className: 'agy-orch-timeline-label', key: 'label' }, formatReviewCycleLabel(entry, key => t(key), true)),
                      h('span', { className: 'agy-orch-timeline-verdict', key: 'verdict' }, verdictText),
                    ])
                  }))
              : null,
          ])
        }

        /**
         * Local false-positive ledger (REV-03): totals, repeat suggestions and
         * an inline-confirmed adopt action that writes a repo rubric rule.
         */
        function FalsePositivesSection({ falsePositives, sessionId, onAction }) {
          const [state, setState] = useState({ armed: undefined, busy: false, result: undefined, error: undefined })
          useEffect(() => {
            setState({ armed: undefined, busy: false, result: undefined, error: undefined })
          }, [sessionId])
          const current = state ?? { armed: undefined, busy: false, result: undefined, error: undefined }
          if (falsePositives === undefined || falsePositives === null || typeof falsePositives !== 'object') return null
          const total = typeof falsePositives.total === 'number' && Number.isFinite(falsePositives.total)
            ? falsePositives.total
            : 0
          const items = Array.isArray(falsePositives.items) ? falsePositives.items : []
          const suggestions = Array.isArray(falsePositives.suggestions)
            ? falsePositives.suggestions.filter(item => item !== null && typeof item === 'object' && typeof item.count === 'number' && item.count >= 2)
            : []
          if (total <= 0 && items.length === 0 && suggestions.length === 0) return null
          const adopt = async (suggestion) => {
            if (current.busy || typeof onAction !== 'function') return
            setState(prev => ({ ...prev, busy: true, result: undefined, error: undefined }))
            try {
              await onAction('adopt-rubric', { key: suggestion?.key, confirm: true })
              setState({ armed: undefined, busy: false, result: t('orchFpWritten'), error: undefined })
            } catch (error) {
              setState(prev => ({
                ...prev,
                armed: undefined,
                busy: false,
                error: `${t('orchFpWriteFailed')}: ${String(error?.message ?? error)}`,
              }))
            }
          }
          return h('div', { className: 'agy-orch-false-positives', 'data-total': total }, [
            h('div', { className: 'agy-orch-fp-head', key: 'head' },
              fillTemplate(t('orchFalsePositiveTotal'), { count: total })),
            suggestions.length === 0
              ? null
              : h('div', { className: 'agy-orch-fp-suggestions', key: 'suggestions' }, suggestions.map((suggestion, suggestionIndex) => {
                  const key = typeof suggestion.key === 'string' && suggestion.key.length > 0
                    ? suggestion.key
                    : `suggestion-${suggestionIndex}`
                  const armed = current.armed === key
                  const rubric = typeof suggestion.rubric === 'string' && suggestion.rubric.length > 0
                    ? suggestion.rubric
                    : (typeof suggestion.problem === 'string' ? suggestion.problem : '')
                  return h('div', {
                    className: 'agy-orch-fp-suggestion',
                    key,
                    'data-key': suggestion.key,
                  }, [
                    typeof suggestion.problem === 'string' && suggestion.problem.length > 0
                      ? h('div', { className: 'agy-orch-fp-problem', key: 'problem' }, suggestion.problem)
                      : null,
                    h('div', { className: 'agy-orch-fp-rubric', key: 'rubric' }, rubric),
                    typeof onAction !== 'function'
                      ? null
                      : armed
                        ? h('div', { className: 'agy-orch-fp-confirm', key: 'confirm' }, [
                            h('span', { className: 'agy-orch-fp-confirm-text', key: 'text' }, t('orchFpConfirm')),
                            h('div', { className: 'agy-orch-fp-confirm-actions', key: 'actions' }, [
                              h('button', {
                                type: 'button',
                                className: 'agy-orch-copy agy-orch-fp-cancel',
                                key: 'cancel',
                                disabled: current.busy === true,
                                onClick: () => setState(prev => ({ ...prev, armed: undefined })),
                              }, t('orchCancel')),
                              h('button', {
                                type: 'button',
                                className: 'agy-orch-copy agy-orch-fp-confirm-action',
                                key: 'confirm',
                                disabled: current.busy === true,
                                onClick: () => { void adopt(suggestion) },
                              }, t('orchFpConfirmAction')),
                            ]),
                          ])
                        : h('button', {
                            type: 'button',
                            className: 'agy-orch-copy agy-orch-fp-adopt',
                            key: 'adopt',
                            disabled: current.busy === true,
                            onClick: () => setState(prev => ({ ...prev, armed: key, result: undefined, error: undefined })),
                          }, t('orchFpAdopt')),
                  ])
                })),
            current.result === undefined
              ? null
              : h('div', { className: 'agy-orch-fp-result', key: 'result', role: 'status' }, current.result),
            current.error === undefined
              ? null
              : h('div', { className: 'agy-orch-control-error', key: 'error', role: 'alert' }, current.error),
          ])
        }

        /** One checklist entry the executor is working through. */
        function TodoRow({ todo }) {
          const state = todo?.status === 'completed'
            ? 'completed'
            : todo?.status === 'in_progress'
              ? 'in_progress'
              : 'pending'
          const title = state === 'completed' ? t('orchTodoDone') : state === 'in_progress' ? t('orchTodoActive') : t('orchTodoPending')
          return h('div', { className: 'agy-orch-todo', 'data-state': state }, [
            h('span', { className: 'agy-orch-todo-glyph', key: 'glyph', title }, state === 'completed' ? '✓' : state === 'in_progress' ? '◐' : '○'),
            h('span', { className: 'agy-orch-todo-text', key: 'text' }, String(todo?.content ?? '')),
          ])
        }

        /** agy's plan, with the decision trail when there is more than one version. */
        function PlanBlock({ plan, history, sessionId, onAction }) {
          const [open, setOpen] = useState(false)
          const [selected, setSelected] = useState(undefined)
          const [syncState, setSyncState] = useState({ busy: false, done: false, error: undefined })
          const sync = syncState ?? { busy: false, done: false, error: undefined }
          const list = Array.isArray(history) && history.length > 0 ? history : (plan === undefined ? [] : [plan])
          // A reused panel must not keep the previous task's selected plan version.
          useEffect(() => { setSelected(undefined) }, [sessionId])
          const planHistoryKey = `${typeof plan?.version === 'number' ? plan.version : ''}:${Array.isArray(history) ? history.length : 0}`
          useEffect(() => {
            setSyncState({ busy: false, done: false, error: undefined })
          }, [sessionId, planHistoryKey])
          if (list.length === 0) return null
          const index = Math.min(
            Math.max(0, typeof selected === 'number' ? selected : list.length - 1),
            list.length - 1,
          )
          const active = list[index] ?? plan
          const text = typeof active?.text === 'string' ? active.text : ''
          const steps = Array.isArray(active?.steps) ? active.steps : []
          const acceptance = Array.isArray(active?.acceptance) ? active.acceptance : []
          const risks = Array.isArray(active?.risks) ? active.risks : []
          if (text.length === 0 && steps.length === 0 && acceptance.length === 0 && risks.length === 0) return null
          const lines = text.split(/\r?\n/)
          const expandable = lines.length > 8 || text.length > 600
          const meta = [
            typeof active?.version === 'number' ? `v${active.version}` : undefined,
            typeof active?.model === 'string' ? active.model : undefined,
            active?.derived === true ? t('orchDerived') : undefined,
          ].filter(Boolean)
          const syncPlanTodos = async () => {
            if (sync.busy || typeof onAction !== 'function') return
            setSyncState(prev => ({ ...prev, busy: true, error: undefined }))
            try {
              await onAction('sync-plan-todos')
              setSyncState({ busy: false, done: true, error: undefined })
            } catch (error) {
              setSyncState({ busy: false, done: false, error: `${t('orchControlFailed')}: ${String(error?.message ?? error)}` })
            }
          }
          return h('div', { className: 'agy-orch-plan', 'data-open': open }, [
            list.length > 1
              ? h('div', { className: 'agy-orch-plan-trail', key: 'trail' }, list.map((entry, trailIndex) => h('button', {
                  key: `v${trailIndex}`,
                  type: 'button',
                  className: 'agy-orch-trail-chip',
                  'data-active': trailIndex === index,
                  title: typeof entry?.version === 'number' ? `v${entry.version}` : undefined,
                  onClick: () => setSelected(trailIndex),
                }, `v${typeof entry?.version === 'number' ? entry.version : trailIndex + 1}`)))
              : null,
            meta.length === 0 ? null : h('div', { className: 'agy-orch-plan-meta', key: 'meta' }, meta.join(' · ')),
            text.length === 0
              ? null
              : h(MarkdownDocument, {
                  key: 'text',
                  text,
                  t,
                  contentClassName: 'agy-orch-plan-text',
                  openFile: findHostFileOpener(ctx) === undefined ? undefined : (file, line) => openFindingFile({ file, line }),
                  openTitle: t('orchOpenFile'),
                }),
            steps.length === 0
              ? null
              : h('div', { className: 'agy-orch-plan-steps', key: 'steps' }, [
                  h('div', { className: 'agy-orch-plan-block-title', key: 'title' }, t('orchPlanSteps')),
                  ...steps.map((step, stepIndex) => h('div', {
                    className: 'agy-orch-plan-step',
                    key: `step-${typeof step?.id === 'string' ? step.id : stepIndex}`,
                  }, [
                    step?.id === undefined || step?.id === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-step-id', key: 'id' }, String(step.id)),
                    step?.title === undefined || step?.title === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-step-title', key: 'step-title' }, String(step.title)),
                    typeof step?.detail === 'string' && step.detail.length > 0
                      ? h('span', { className: 'agy-orch-plan-step-detail', key: 'detail' }, step.detail)
                      : null,
                  ])),
                ]),
            acceptance.length === 0
              ? null
              : h('div', { className: 'agy-orch-plan-acceptance', key: 'acceptance' }, [
                  h('div', { className: 'agy-orch-plan-block-title', key: 'title' }, t('orchPlanAcceptance')),
                  ...acceptance.map((item, itemIndex) => h('div', {
                    className: 'agy-orch-plan-acceptance-item',
                    key: `plan-acceptance-${typeof item?.id === 'string' ? item.id : itemIndex}`,
                  }, [
                    item?.id === undefined || item?.id === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-acceptance-id', key: 'id' }, String(item.id)),
                    item?.criterion === undefined || item?.criterion === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-acceptance-text', key: 'criterion' }, String(item.criterion)),
                  ])),
                ]),
            risks.length === 0
              ? null
              : h('div', { className: 'agy-orch-plan-risks', key: 'risks' }, [
                  h('div', { className: 'agy-orch-plan-block-title', key: 'title' }, t('orchPlanRisks')),
                  ...risks.map((risk, riskIndex) => h('div', {
                    className: 'agy-orch-plan-risk',
                    key: `risk-${riskIndex}`,
                  }, [
                    risk?.text === undefined || risk?.text === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-risk-text', key: 'text' }, String(risk.text)),
                    typeof risk?.mitigation === 'string' && risk.mitigation.length > 0
                      ? h('span', { className: 'agy-orch-plan-risk-mitigation', key: 'mitigation' }, risk.mitigation)
                      : null,
                  ])),
                ]),
            steps.length > 0 && typeof onAction === 'function'
              ? h('button', {
                  type: 'button',
                  className: 'agy-orch-copy agy-orch-sync-todos',
                  key: 'sync-todos',
                  disabled: sync.busy === true,
                  onClick: () => { void syncPlanTodos() },
                }, sync.done === true ? t('orchSyncedTodos') : t('orchSyncTodos'))
              : null,
            sync.error === undefined
              ? null
              : h('div', { className: 'agy-orch-control-error', key: 'sync-error', role: 'alert' }, sync.error),
            expandable
              ? h('button', {
                  type: 'button',
                  className: 'agy-orch-link',
                  key: 'toggle',
                  onClick: () => setOpen(value => !value),
                }, open ? t('orchPlanCollapse') : t('orchPlanExpand'))
              : null,
          ])
        }

        /**
         * Checklist progress plus the agy plan, with the full plan and its
         * version trail folded into a native details block (v1.2.3). The
         * conclusion tab stays about the current outcome; the evidence remains
         * one click away and is still in the DOM for the existing tests.
         */
        const DAG_NODE_GLYPHS = {
          pending: '○',
          running: '◌',
          reviewing: '◐',
          completed: '✓',
          review_failed: '✗',
          failed: '✗',
          blocked: '⊘',
          cancelled: '–',
        }

        /** Wrapper without hooks so existing panels keep their hook order when no DAG exists. */
        function DagView({ dag, onAction }) {
          if (dag === undefined || dag === null || !Array.isArray(dag.nodes) || dag.nodes.length === 0) return null
          return h(DagViewBody, { dag, onAction })
        }

        /** Plan-driven DAG view: step → subagent → segmented review, plus integration review. */
        function DagViewBody({ dag, onAction }) {
          const [rawState, setState] = useState({ busy: false, error: undefined })
          const state = rawState ?? { busy: false, error: undefined }
          const status = typeof dag.status === 'string' ? dag.status : 'ready'
          const running = status === 'running' || status === 'reviewing'
          const summary = dag.summary !== null && typeof dag.summary === 'object' ? dag.summary : {}
          const nodesById = new Map(dag.nodes.map(node => [node.id, node]))
          const layers = Array.isArray(dag.layers) && dag.layers.length > 0
            ? dag.layers.map(layer => (Array.isArray(layer) ? layer : []).map(id => nodesById.get(id)).filter(Boolean))
            : dag.nodes.reduce((rows, node) => {
                const layer = Number.isInteger(node.layer) && node.layer >= 0 ? node.layer : 0
                while (rows.length <= layer) rows.push([])
                rows[layer].push(node)
                return rows
              }, [])
          const statusKey = status === 'running' ? 'orchDagRunning' : status === 'reviewing' ? 'orchDagReviewing' : status === 'completed' ? 'orchDagCompleted' : status === 'failed' ? 'orchDagFailed' : status === 'cancelled' ? 'orchDagCancelled' : 'orchDagReady'
          const nodeStatusKey = (value) => ({
            pending: 'orchDagNodePending', running: 'orchDagNodeRunning', reviewing: 'orchDagNodeReviewing',
            completed: 'orchDagNodeCompleted', review_failed: 'orchDagNodeReviewFailed', failed: 'orchDagNodeFailed',
            blocked: 'orchDagNodeBlocked', cancelled: 'orchDagNodeCancelled',
          }[value] ?? 'orchDagNodePending')
          const start = async () => {
            if (state.busy || running || typeof onAction !== 'function') return
            setState({ busy: true, error: undefined })
            try {
              await onAction('start-dag')
            } catch (error) {
              setState({ busy: false, error: String(error?.message ?? error) })
              return
            }
            setState({ busy: false, error: undefined })
          }
          const cost = dag.cost !== null && typeof dag.cost === 'object' ? dag.cost : undefined
          const reviewLine = (review, labelKey) => {
            if (review === undefined || review === null || typeof review !== 'object') return null
            const verdict = review.verdict === 'pass' ? t('orchDagPass') : t('orchDagFail')
            return h('div', { className: 'agy-orch-dag-review', 'data-verdict': review.verdict === 'pass' ? 'pass' : 'fail' }, [
              h('span', { className: 'agy-orch-dag-review-label', key: 'label' }, t(labelKey)),
              h('span', { className: 'agy-orch-dag-review-verdict', key: 'verdict' }, verdict),
              typeof review.summary === 'string' && review.summary.length > 0
                ? h('span', { className: 'agy-orch-dag-review-summary', key: 'summary' }, review.summary)
                : null,
            ])
          }
          return h('div', { className: 'agy-orch-dag', 'data-status': status }, [
            h('div', { className: 'agy-orch-dag-head', key: 'head' }, [
              h('div', { className: 'agy-orch-dag-title-row', key: 'title-row' }, [
                h('span', { className: 'agy-orch-dag-title', key: 'title' }, t('orchDagTitle')),
                h('span', { className: 'agy-orch-dag-status', key: 'status', 'data-status': status }, t(statusKey)),
                h('span', { className: 'agy-orch-dag-meta', key: 'meta' }, [
                  `${Number.isFinite(summary.completed) ? summary.completed : 0}/${Number.isFinite(summary.total) ? summary.total : dag.nodes.length}`,
                  Number.isFinite(dag.maxParallel) && dag.maxParallel > 1 ? ` · ${t('orchDagParallel')} ${dag.maxParallel}` : '',
                ].join('')),
              ]),
              h('div', { className: 'agy-orch-dag-actions', key: 'actions' }, [
                h('button', {
                  type: 'button',
                  className: 'agy-btn agy-btn-sm agy-orch-dag-start',
                  key: 'start',
                  disabled: running || state.busy || typeof onAction !== 'function',
                  onClick: () => { void start() },
                }, state.busy ? t('orchDagStarting') : (status === 'ready' ? t('orchDagStart') : t('orchDagRerun'))),
              ]),
            ]),
            h('div', { className: 'agy-orch-dag-hint', key: 'hint' }, t('orchDagHint')),
            cost === undefined
              ? null
              : h('div', { className: 'agy-orch-dag-cost', key: 'cost', 'data-budget': cost.withinBudget === true ? 'ok' : 'warn' }, [
                  h('span', { key: 'label' }, `${t('orchDagCost')}: ${Number.isFinite(cost.totalTokens) ? cost.totalTokens : 0} tok · ${Number.isFinite(cost.ratio) ? cost.ratio : 0}x`),
                  h('span', { key: 'limit' }, cost.withinBudget === true ? t('orchDagCostOk') : t('orchDagCostWarn')),
                ]),
            dag.error !== undefined && dag.error !== null
              ? h('div', { className: 'agy-orch-dag-error', key: 'error', role: 'alert' }, String(dag.error))
              : null,
            Array.isArray(dag.warnings) && dag.warnings.length > 0
              ? h('div', { className: 'agy-orch-dag-warnings', key: 'warnings' }, dag.warnings.map((warning, index) => h('div', { key: `w${index}` }, String(warning))))
              : null,
            h('div', { className: 'agy-orch-dag-layers', key: 'layers' }, layers.map((layer, layerIndex) => h('div', {
              className: 'agy-orch-dag-layer',
              key: `layer-${layerIndex}`,
            }, [
              h('div', { className: 'agy-orch-dag-layer-label', key: 'label' }, `${t('orchDagLayer')} ${layerIndex + 1}`),
              h('div', { className: 'agy-orch-dag-nodes', key: 'nodes' }, layer.map(node => h('div', {
                className: 'agy-orch-dag-node',
                key: node.id,
                'data-status': node.status,
              }, [
                h('div', { className: 'agy-orch-dag-node-head', key: 'head' }, [
                  h('span', { className: 'agy-orch-dag-node-glyph', key: 'glyph', 'aria-hidden': 'true' }, DAG_NODE_GLYPHS[node.status] ?? '○'),
                  h('span', { className: 'agy-orch-dag-node-id', key: 'id' }, String(node.id)),
                  h('span', { className: 'agy-orch-dag-node-title', key: 'title' }, String(node.title ?? '')),
                  h('span', { className: 'agy-orch-dag-node-status', key: 'status' }, t(nodeStatusKey(node.status))),
                ]),
                Array.isArray(node.dependsOn) && node.dependsOn.length > 0
                  ? h('div', { className: 'agy-orch-dag-node-meta', key: 'deps' }, `${t('orchDagDepends')}: ${node.dependsOn.join(', ')}`)
                  : null,
                Array.isArray(node.files) && node.files.length > 0
                  ? h('div', { className: 'agy-orch-dag-node-meta', key: 'files', title: node.files.join('\n') }, `${t('orchDagFiles')}: ${node.files.join(', ')}`)
                  : null,
                h('div', { className: 'agy-orch-dag-node-agent', key: 'agent' }, `${t('orchDagAgent')}: ${node.childName ?? node.childId ?? t('orchDagNoAgent')}`),
                reviewLine(node.review, 'orchDagSegmentReview'),
                typeof node.resultSummary === 'string' && node.resultSummary.length > 0
                  ? h('div', { className: 'agy-orch-dag-node-summary', key: 'summary' }, node.resultSummary)
                  : null,
                typeof node.error === 'string' && node.error.length > 0
                  ? h('div', { className: 'agy-orch-dag-node-error', key: 'error', role: 'alert' }, node.error)
                  : null,
              ]))),
            ]))),
            dag.integrationReview !== undefined && dag.integrationReview !== null
              ? h('div', { className: 'agy-orch-dag-integration', key: 'integration' }, [
                  h('div', { className: 'agy-orch-dag-block-title', key: 'title' }, t('orchDagIntegrationReview')),
                  reviewLine(dag.integrationReview, 'orchDagIntegrationReview'),
                ])
              : null,
            state.error === undefined
              ? null
              : h('div', { className: 'agy-orch-dag-error', key: 'action-error', role: 'alert' }, state.error),
          ])
        }

        function PlanProgress({ plan, history, todos, sessionId, planVisible, onAction, dag }) {
          const list = Array.isArray(todos) ? todos : []
          const done = list.filter(todo => todo?.status === 'completed').length
          const pct = list.length === 0 ? 0 : Math.round((done / list.length) * 100)
          const versions = Array.isArray(history) && history.length > 0 ? history : (plan === undefined || plan === null ? [] : [plan])
          const current = versions[versions.length - 1] ?? plan
          const versionText = typeof current?.version === 'number' ? ` v${current.version}` : ''
          return h('div', { className: 'agy-orch-plan-progress' }, [
            h(DagView, { key: 'dag', dag, onAction }),
            list.length === 0
              ? null
              : h('div', { className: 'agy-orch-todo-progress', key: 'progress' }, [
                  h('div', { className: 'agy-orch-todo-progress-head', key: 'head' }, [
                    h('span', { className: 'agy-orch-sub', key: 'label' }, `${t('orchTodoProgress')} ${done}/${list.length}`),
                    h('span', { className: 'agy-orch-plan-meta', key: 'pct' }, `${pct}%`),
                  ]),
                  h('div', {
                    className: 'agy-orch-progressbar',
                    key: 'bar',
                    role: 'progressbar',
                    'aria-label': t('orchTodoProgress'),
                    'aria-valuemin': 0,
                    'aria-valuemax': 100,
                    'aria-valuenow': pct,
                  }, h('span', { className: 'agy-orch-progressbar-fill', key: 'fill', style: { width: `${pct}%` } })),
                ]),
            list.length === 0
              ? null
              : h('div', { className: 'agy-orch-todos', key: 'todos' },
                  list.map((todo, todoIndex) => h(TodoRow, { key: `todo${todoIndex}`, todo }))),
            planVisible
              ? h('details', { className: 'agy-orch-plan-details', key: 'plan' }, [
                  h('summary', { className: 'agy-orch-plan-summary', key: 'summary' }, [
                    h('span', { className: 'agy-orch-plan-summary-chev', key: 'chev', 'aria-hidden': 'true' },
                      h(AgyIcon, { name: 'chevron', size: 12 })),
                    h('span', { className: 'agy-orch-plan-summary-title', key: 'title' }, `${t('orchPlan')}${versionText}`),
                  ]),
                  h('div', { className: 'agy-orch-plan-details-body', key: 'body' },
                    h(PlanBlock, { plan, history, sessionId, onAction })),
                ])
              : null,
          ])
        }

        /**
         * One agy call. Like StepRow, the summary stays on a single line with
         * an ellipsis and inline token usage. Only a failed call is interactive:
         * clicking or pressing Enter / Space reveals the CLI error underneath.
         */
        function CallRow({ call, ordinal }) {
          const [open, setOpen] = useState(false)
          const tier = call?.tier === 'plan' ? t('tierPlanBadge') : (call?.tier === 'consult' ? t('tierQuickBadge') : t('tierReviewBadge'))
          const modelFull = [call?.model, call?.effort].filter(Boolean).join(' · ')
          const model = middleEllipsis(modelFull, 32)
          const tokens = call?.tokens
          const tokenBits = formatTokenBits(tokens, key => t(key))
          const error = typeof call?.error === 'string' && call.error.length > 0 ? call.error : undefined
          const state = call?.state === 'error'
            ? 'error'
            : call?.state === 'running'
              ? 'running'
              : call?.state === 'canceled'
                ? 'canceled'
                : 'done'
          const indexLabel = Number.isFinite(ordinal) ? String(ordinal) : ''
          const stateGlyph = state === 'error' ? '✗' : state === 'running' ? '◌' : state === 'canceled' ? '–' : '✓'
          const clickable = error !== undefined
          const toggle = () => setOpen(value => !value)
          const metricsText = tokenBits.map(bit => bit.text).join(' · ')
          return h('div', { className: 'agy-orch-call', 'data-state': state, 'data-open': open === true ? 'true' : 'false', 'data-mode': call?.mode }, [
            h('div', {
              className: 'agy-orch-call-head',
              key: 'head',
              ...(clickable
                ? {
                    role: 'button',
                    tabIndex: 0,
                    'aria-expanded': open === true,
                    title: t('orchCallViewDetail'),
                    onClick: toggle,
                    onKeyDown: (event) => toggleOnKey(event, toggle),
                  }
                : {}),
            }, [
              indexLabel === '' ? null : h('span', { className: 'agy-orch-call-index', key: 'index' }, indexLabel),
              h('span', { className: 'agy-orch-call-tier', key: 'tier', 'data-tier': call?.tier ?? 'consult' }, tier),
              call?.downgraded === true
                ? h('span', { className: 'agy-orch-fact', key: 'downgraded', title: t('reviewAdaptive') }, `↓${call.route ?? 'consult'}`)
                : null,
              model.length === 0 ? null : h('span', { className: 'agy-orch-call-model', key: 'model', title: modelFull }, model),
              tokenBits.length === 0
                ? null
                : h('span', { className: 'agy-orch-call-metrics', key: 'metrics', title: metricsText },
                    tokenBits.map((bit, tokenIndex) => h('span', {
                      className: 'agy-orch-call-metric',
                      key: `k${tokenIndex}`,
                      ...(bit.cache === true ? { 'data-hit': bit.hit === true } : {}),
                    }, `${tokenIndex > 0 ? ' · ' : ''}${bit.text}`))),
              typeof call?.ms === 'number' ? h('span', { className: 'agy-orch-call-ms', key: 'ms' }, duration(call.ms)) : null,
              h('span', {
                className: 'agy-orch-call-state',
                key: 'state',
                'data-state': state,
                title: state === 'error' ? t('orchCallError') : state === 'running' ? t('orchLive') : state === 'canceled' ? t('orchStepCanceled') : t('orchStepDone'),
              }, stateGlyph),
            ]),
            clickable && open
              ? h('div', { className: 'agy-orch-call-detail', key: 'detail' },
                  h('pre', { className: 'agy-orch-call-error', key: 'error' }, error))
              : null,
          ])
        }

        /** The deliberate delegation budget, plus how many children run right now. */
        function BudgetSection({ budget }) {
          if (budget === undefined || budget === null) return null
          const facts = [
            budget.allow === false ? t('orchBudgetDeny') : t('orchBudgetAllow'),
            `${t('orchBudgetChildren')} ${formatCount(budget.maxChildren)}`,
            `${t('orchBudgetDepth')} ${formatCount(budget.maxDepth)}`,
          ]
          return h('div', { className: 'agy-orch-budget' }, [
            ...facts.map((fact, index) => h('span', { className: 'agy-orch-fact', key: `f${index}` }, fact)),
            typeof budget.liveChildren === 'number'
              ? h('span', { className: 'agy-orch-fact', key: 'live' }, `${t('orchBudgetLive')} ${budget.liveChildren}`)
              : null,
            h('span', {
              className: 'agy-orch-src',
              key: 'src',
              'data-src': budget.source ?? 'default',
            }, seatSourceLabel(budget.source)),
          ])
        }

        /**
         * One tool step of the newest turn. The row stays on a single line with
         * an ellipsis summary; clicking or pressing Enter / Space reveals the
         * full brief and error detail underneath.
         */
        function StepRow({ step, ordinal, now }) {
          const [open, setOpen] = useState(false)
          const state = step?.state === 'ACTIVE' || step?.state === 'ERROR' || step?.state === 'CANCELED'
            ? step.state
            : 'DONE'
          const endedAt = typeof step?.endedAt === 'number'
            ? step.endedAt
            : state === 'ACTIVE'
              ? now
              : undefined
          const ms = typeof step?.startedAt === 'number' && typeof endedAt === 'number'
            ? Math.max(0, endedAt - step.startedAt)
            : undefined
          const detail = typeof step?.detail === 'string' && step.detail.length > 0 ? step.detail : undefined
          const stateLabel = state === 'ACTIVE'
            ? t('orchStepActive')
            : state === 'ERROR'
              ? t('orchStepError')
              : state === 'CANCELED'
                ? t('orchStepCanceled')
                : t('orchStepDone')
          const seat = step?.seat === 'planner' ? 'planner' : 'executor'
          const toolLabel = String(step?.tool ?? '')
          const briefLabel = String(step?.brief ?? '')
          const indexLabel = Number.isFinite(ordinal) ? String(ordinal) : ''
          const summary = `${briefLabel}${detail === undefined ? '' : `${briefLabel ? ' · ' : ''}${detail}`}`
          const stateKey = state === 'ERROR' ? 'error' : state === 'ACTIVE' ? 'running' : state === 'CANCELED' ? 'canceled' : 'done'
          const stateGlyph = stateKey === 'error' ? '✗' : stateKey === 'running' ? '◌' : stateKey === 'canceled' ? '–' : '✓'
          const toggle = () => setOpen(value => !value)
          const detailChildren = []
          if (toolLabel.length > 0) detailChildren.push(h('div', { className: 'agy-orch-step-detail-tool', key: 'tool' }, toolLabel))
          if (briefLabel.length > 0) detailChildren.push(h('div', { className: 'agy-orch-step-detail-brief', key: 'brief' }, briefLabel))
          if (detail !== undefined) detailChildren.push(h('div', { className: 'agy-orch-step-detail-error', key: 'error' }, detail))
          return h('div', {
            className: 'agy-orch-step-item',
            'data-seat': seat,
            'data-state': state,
            'data-open': open === true ? 'true' : 'false',
          }, [
            h('div', {
              className: 'agy-orch-step',
              key: 'row',
              role: 'button',
              tabIndex: 0,
              'aria-expanded': open === true,
              title: t('orchStepViewDetail'),
              'data-seat': seat,
              'data-state': state,
              onClick: toggle,
              onKeyDown: (event) => toggleOnKey(event, toggle),
            }, [
              indexLabel === '' ? null : h('span', { className: 'agy-orch-step-index', key: 'index' }, indexLabel),
              h('span', { className: 'agy-sr-only', key: 'state' }, stateLabel),
              h('span', {
                className: 'agy-orch-step-role',
                key: 'role',
                'data-role': seat,
              }, seat === 'planner' ? t('orchRolePlanner') : t('orchRoleExecutor')),
              h('span', { className: 'agy-orch-step-tool', key: 'tool', title: toolLabel }, toolLabel),
              h('span', { className: 'agy-orch-step-brief', key: 'brief', title: summary }, [
                briefLabel,
                detail === undefined
                  ? null
                  : h('span', { className: 'agy-orch-step-detail-inline', key: 'detail-inline' }, `${briefLabel ? ' · ' : ''}${detail}`),
              ]),
              ms === undefined
                ? null
                : h('span', { className: 'agy-orch-step-ms', key: 'ms', 'data-live': state === 'ACTIVE' }, duration(Math.max(1000, ms))),
              h('span', {
                className: 'agy-orch-step-state',
                key: 'glyph',
                'data-state': stateKey,
                'aria-hidden': 'true',
                title: stateLabel,
              }, stateGlyph),
            ]),
            open
              ? h('div', { className: 'agy-orch-step-detail', key: 'detail' }, detailChildren)
              : null,
          ])
        }

        /**
         * The panel body.
         *
         * Pure over one snapshot: no fetching, no session lookups. That keeps the
         * whole rendering testable from a fixture and keeps the polling hook the
         * only stateful part.
         */
        function OrchestrationPanelView({ snapshot, now, onOpenSettings, limits, reviewIndex, onAction, actionBusy, actionError, inputActions }) {
          const seats = Array.isArray(snapshot?.seats) ? snapshot.seats : []
          const steps = Array.isArray(snapshot?.steps) ? snapshot.steps : []
          const calls = Array.isArray(snapshot?.calls) ? snapshot.calls : []
          const history = Array.isArray(snapshot?.reviewHistory) && snapshot.reviewHistory.length > 0
            ? snapshot.reviewHistory
            : (snapshot?.review === undefined || snapshot?.review === null ? [] : [snapshot.review])
          const [activeTab, setActiveTab] = useState('conclusion')
          const [selectedRound, setSelectedRound] = useState(undefined)
          // UI-05: folded sections and the "show all" switches are local state;
          // the fold state persists client-side across panel re-opens.
          const [foldState, setFoldState] = useState(readOrchFold)
          const [showAllCalls, setShowAllCalls] = useState(false)
          const [showAllSteps, setShowAllSteps] = useState(false)
          const [processIssuesOnly, setProcessIssuesOnly] = useState(false)
          const [compactTop, setCompactTop] = useState(false)
          const { copied: summaryCopied, markCopied: markSummaryCopied, reset: resetSummaryCopied } = useCopyFeedback()
          const rootRef = useRef(undefined)
          const tabScrollRef = useRef(undefined)
          if (tabScrollRef.current === undefined) tabScrollRef.current = {}
          // A reused panel must not keep the previous task's tab, round selection
          // or expanded lists: they all belong to the task that was open.
          useEffect(() => {
            setActiveTab('conclusion')
            setSelectedRound(undefined)
            setShowAllCalls(false)
            setShowAllSteps(false)
            setProcessIssuesOnly(false)
            setCompactTop(false)
            resetSummaryCopied()
            tabScrollRef.current = {}
            if (rootRef.current !== undefined && rootRef.current !== null) rootRef.current.scrollTop = 0
          }, [snapshot?.sessionId])
          // A new turn replaces the step list: drop an expanded view from the
          // previous turn so no no-op "show less" control remains (review round 1).
          useEffect(() => {
            setShowAllCalls(false)
            setShowAllSteps(false)
          }, [snapshot?.turn])
          // Each top-level tab keeps its own scroll offset; polling re-renders
          // never touch it, and switching tabs restores where the reader was.
          useEffect(() => {
            const scroller = rootRef.current
            if (scroller === undefined || scroller === null) return
            scroller.scrollTop = tabScrollRef.current[activeTab] ?? 0
            setCompactTop((previous) => {
              const top = scroller.scrollTop ?? 0
              const next = previous ? top > 16 : top > 36
              return previous === next ? previous : next
            })
          }, [activeTab])
          const selectTab = (next) => {
            if (next === activeTab) return
            const scroller = rootRef.current
            if (scroller !== undefined && scroller !== null) tabScrollRef.current[activeTab] = scroller.scrollTop ?? 0
            setActiveTab(next)
          }
          const onTabKeyDown = (event, id) => {
            const key = event?.key
            if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return
            event.preventDefault?.()
            const at = ORCH_TAB_IDS.indexOf(id)
            const next = key === 'Home'
              ? ORCH_TAB_IDS[0]
              : key === 'End'
                ? ORCH_TAB_IDS[ORCH_TAB_IDS.length - 1]
                : ORCH_TAB_IDS[(at + (key === 'ArrowRight' ? 1 : -1) + ORCH_TAB_IDS.length) % ORCH_TAB_IDS.length]
            selectTab(next)
            if (typeof document !== 'undefined' && document !== null && typeof document.getElementById === 'function') {
              document.getElementById(`agy-orch-tab-${next}`)?.focus?.()
            }
          }
          const index = clampReviewIndex(
            typeof reviewIndex === 'number' ? reviewIndex : selectedRound,
            history.length,
          )
          const fold = foldState ?? {}
          const isOpen = id => fold[id] ?? true
          const toggleSection = (id) => {
            const next = { ...fold, [id]: !isOpen(id) }
            setFoldState(next)
            writeOrchFold(next)
          }
          const usage = snapshot?.usage
          const live = snapshot?.live?.status === 'running'
          const activityText = live ? formatActivity(snapshot?.live?.activity, key => t(key)) : ''
          const derived = snapshot?.derived
          const derivedAny = derived !== undefined && derived !== null
            && (derived.calls === true || derived.reviews === true || derived.plan === true || derived.gate === true)
          const empty = calls.length === 0 && history.length === 0
            && (snapshot?.plan === undefined || snapshot?.plan === null)
            && steps.length === 0
          const usageBits = usage === undefined || usage === null
            ? []
            : [
                `${formatCount(usage.calls)} ${t('orchCallsUnit')}`,
                ...formatTokenBits(usage, key => t(key)).map(bit => bit.text),
              ]
          const usageShort = usage === undefined || usage === null
            ? undefined
            : `${t('orchUsage')}: ${formatCount(usage.calls ?? 0)} ${t('orchCallsUnit')} · ${formatCount((usage.input ?? 0) + (usage.output ?? 0) + (usage.thinking ?? 0))} tokens`
          const inactiveHistory = snapshot?.active === false && snapshotHasHistory(snapshot)
          const latestReview = history.length > 0 ? history[history.length - 1] : undefined
          const gate = snapshot?.gate
          const gateState = typeof gate?.state === 'string' ? gate.state : undefined
          const gateUnresolved = Array.isArray(gate?.unresolved) ? gate.unresolved.length : 0
          const gateLine = gateSummaryLine(gate, key => t(key))
          // A single live-region string derived from the same snapshot: React only
          // mutates the text node when the state actually changes, so polling the
          // same answer does not make a screen reader repeat itself.
          const statusAnnouncement = [live ? t('orchLive') : t('orchIdle'), gateLine].filter(Boolean).join(' · ')
          // UI-05: long call / step lists show only the newest N by default;
          // running and failed entries always stay visible.
          const callItems = calls.map((call, callIndex) => ({
            call,
            index: callIndex,
            recent: callIndex >= calls.length - ORCH_RECENT_CALLS,
            always: call?.state === 'running' || call?.state === 'error',
          }))
          const stepItems = steps.map((step, stepIndex) => ({
            step,
            index: stepIndex,
            recent: stepIndex >= steps.length - ORCH_RECENT_STEPS,
            always: step?.state === 'ACTIVE' || step?.state === 'ERROR',
          }))
          const issueCallCount = callItems.filter(item => item.always).length
          const issueStepCount = stepItems.filter(item => item.always).length
          // The issues-only filter runs before the recent-N window, so "show
          // all" only counts entries the current filter can actually reveal.
          const callPool = processIssuesOnly === true ? callItems.filter(item => item.always) : callItems
          const visibleCalls = showAllCalls === true ? callPool : callPool.filter(item => item.recent || item.always)
          const hiddenCalls = callPool.length - visibleCalls.length
          const collapsibleCalls = callPool.some(item => !item.recent && !item.always)
          const stepPool = processIssuesOnly === true ? stepItems.filter(item => item.always) : stepItems
          const visibleSteps = showAllSteps === true ? stepPool : stepPool.filter(item => item.recent || item.always)
          const hiddenSteps = stepPool.length - visibleSteps.length
          const collapsibleSteps = stepPool.some(item => !item.recent && !item.always)
          const costGuardLine = snapshot?.costGuard?.exceeded === true
            ? `${t('costGuardWarn')}: ${[
                snapshot.costGuard.calls === undefined ? undefined : `${snapshot.costGuard.calls.used}/${snapshot.costGuard.calls.limit} calls`,
                snapshot.costGuard.tokens === undefined ? undefined : `${snapshot.costGuard.tokens.used}/${snapshot.costGuard.tokens.limit} tokens`,
              ].filter(Boolean).join(' · ')}`
            : undefined
          const planVisible = snapshot?.plan !== undefined && snapshot?.plan !== null
            && typeof snapshot?.plan?.text === 'string' && snapshot.plan.text.length > 0
          const dag = snapshot?.dag
          const dagVisible = dag !== undefined && dag !== null
          const todos = Array.isArray(snapshot?.todos) ? snapshot.todos : []
          const completedTodos = todos.filter(todo => todo?.status === 'completed').length
          const copySummary = () => {
            const clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
            const summaryLines = [
              `${t('orchTab')} · ${hostModeLabel(snapshot?.preset)}${typeof snapshot?.turn === 'number' ? ` #${snapshot.turn}` : ''}`,
              [live ? t('orchLive') : t('orchIdle'), gateLine].filter(Boolean).join(' · '),
              ...(usageBits.length > 0 ? [`${t('orchUsage')}: ${usageBits.join(' · ')}`] : []),
              ...(todos.length > 0 ? [`${t('orchTodoProgress')} ${completedTodos}/${todos.length}`] : []),
              ...(latestReview === undefined ? [] : [
                `${t('orchReview')}: ${typeof latestReview.verdict === 'string' ? latestReview.verdict : '—'}`
                  + (typeof latestReview.summary === 'string' && latestReview.summary.length > 0 ? ` — ${latestReview.summary}` : ''),
              ]),
            ]
            void Promise.resolve(clipboard.writeText(summaryLines.join('\n'))).then(
              () => markSummaryCopied(),
              () => {},
            )
          }
          const summaryKey = JSON.stringify([
            snapshot?.sessionId,
            snapshot?.turn,
            live,
            gateLine,
            usageBits,
            completedTodos,
            todos.length,
            latestReview?.verdict,
            latestReview?.summary,
          ])
          // UI-24: a summary copy belongs to the snapshot it was copied from.
          useEffect(() => { resetSummaryCopied() }, [summaryKey])
          const focusReview = () => {
            if (!isOpen('review')) {
              const nextFold = { ...fold, review: true }
              setFoldState(nextFold)
              writeOrchFold(nextFold)
            }
            setSelectedRound(undefined)
            setActiveTab('conclusion')
            const jump = () => {
              const scroller = rootRef.current
              if (scroller === undefined || scroller === null || typeof scroller.querySelector !== 'function') return
              const target = scroller.querySelector('[data-sec="review"]')
              if (target === null || target === undefined) return
              const top = scroller.querySelector('.agy-orch-top')
              const stickyHeight = top !== null && top !== undefined && typeof top.getBoundingClientRect === 'function'
                ? top.getBoundingClientRect().height
                : 0
              const targetTop = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - stickyHeight
              scroller.scrollTop = Math.max(0, targetTop)
              setCompactTop((previous) => {
                const next = previous ? scroller.scrollTop > 16 : scroller.scrollTop > 36
                return previous === next ? previous : next
              })
            }
            jump()
            // If the review section was folded, wait one commit for its body
            // to exist before scrolling to the section header.
            if (typeof window !== 'undefined' && window !== null && typeof window.setTimeout === 'function') window.setTimeout(jump, 0)
          }

          const gateSection = gate === undefined || gate === null
            ? null
            : h(PanelSection, {
                key: 'gate',
                id: 'gate',
                title: t('orchGate'),
                count: gateUnresolved > 0 ? `${t('orchGateUnresolved')} ${gateUnresolved}` : undefined,
                open: isOpen('gate'),
                onToggle: toggleSection,
                children: [
                  h(GateSection, {
                    key: 'body',
                    gate,
                    repoPolicy: snapshot.repoPolicy,
                    latestReview,
                    onReview: history.length > 0 ? focusReview : undefined,
                    inputActions,
                    onAction,
                  }),
                  h(GateControls, {
                    key: 'controls',
                    gate,
                    live: snapshot.live,
                    conversation: snapshot.conversation,
                    pendingPreflight: snapshot.pendingPreflight,
                    onAction,
                    busy: actionBusy,
                    error: actionError,
                    sessionId: snapshot.sessionId,
                  }),
                ],
              })

          const reviewSection = history.length === 0
            ? null
            : h(PanelSection, {
                key: 'review',
                id: 'review',
                title: t('orchReview'),
                count: history.length,
                open: isOpen('review'),
                onToggle: toggleSection,
                children: [
                  h(ReviewSection, {
                    key: 'body',
                    history,
                    selected: index,
                    onSelect: setSelectedRound,
                    sessionId: snapshot.sessionId,
                    plan: snapshot.plan,
                    inputActions,
                    onAction,
                  }),
                ],
              })

          const planSection = !planVisible && todos.length === 0 && !dagVisible
            ? null
            : h(PanelSection, {
                key: 'plan',
                id: 'plan',
                title: t('orchPlanProgress'),
                count: todos.length > 0 ? `${completedTodos}/${todos.length}` : undefined,
                open: isOpen('plan'),
                onToggle: toggleSection,
                children: [
                  h(PlanProgress, {
                    key: 'body',
                    plan: snapshot.plan,
                    history: snapshot.planHistory,
                    todos,
                    sessionId: snapshot.sessionId,
                    planVisible,
                    dag,
                    onAction,
                  }),
                ],
              })

          const callsSection = empty
            ? null
            : h(PanelSection, {
                key: 'calls',
                id: 'calls',
                title: t('orchCalls'),
                count: calls.length,
                open: isOpen('calls'),
                onToggle: toggleSection,
                children: [
                  calls.length === 0
                    ? h('div', { className: 'agy-orch-sub', key: 'empty' }, t('orchNoCalls'))
                    : callPool.length === 0
                      ? h('div', { className: 'agy-orch-sub', key: 'no-issues' }, t('orchNoIssues'))
                      : h('div', { className: 'agy-orch-calls', key: 'rows' }, visibleCalls.map(item => h(CallRow, {
                          key: item.call?.id ?? `call${item.index}`,
                          call: item.call,
                          ordinal: item.index + 1,
                        }))),
                  collapsibleCalls
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-showall',
                        key: 'showall',
                        'aria-expanded': showAllCalls === true ? 'true' : 'false',
                        onClick: () => setShowAllCalls(value => value !== true),
                      }, showAllCalls === true ? t('orchShowLess') : `${t('orchShowAll')} (${hiddenCalls})`)
                    : null,
                ],
              })

          const stepsSection = empty
            ? null
            : h(PanelSection, {
                key: 'steps',
                id: 'steps',
                title: t('orchSteps'),
                count: steps.length,
                open: isOpen('steps'),
                onToggle: toggleSection,
                children: [
                  steps.length === 0
                    ? h('div', { className: 'agy-orch-sub', key: 'empty' }, t('orchNoSteps'))
                    : stepPool.length === 0
                      ? h('div', { className: 'agy-orch-sub', key: 'no-issues' }, t('orchNoIssues'))
                      : h('div', { className: 'agy-orch-steps', key: 'rows' }, visibleSteps.map(item => h(StepRow, {
                          key: item.step?.id ?? `step${item.index}`,
                          step: item.step,
                          ordinal: item.index + 1,
                          now,
                        }))),
                  collapsibleSteps
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-showall',
                        key: 'showall',
                        'aria-expanded': showAllSteps === true ? 'true' : 'false',
                        onClick: () => setShowAllSteps(value => value !== true),
                      }, showAllSteps === true ? t('orchShowLess') : `${t('orchShowAll')} (${hiddenSteps})`)
                    : null,
                ],
              })

          const seatsSection = h(PanelSection, {
            key: 'seats',
            id: 'seats',
            title: t('orchSeats'),
            count: seats.length,
            hint: t('orchSeatsHint'),
            open: isOpen('seats'),
            onToggle: toggleSection,
            children: [
              h('div', { className: 'agy-orch-seats', key: 'rows' }, seats.map(seat => h(SeatRow, {
                key: seat?.tier ?? 'seat',
                seat,
                onOpen: (focusTier) => { if (typeof onOpenSettings === 'function') onOpenSettings(focusTier) },
              }))),
            ],
          })

          const budgetSection = h(PanelSection, {
            key: 'budget',
            id: 'budget',
            title: t('orchBudget'),
            open: isOpen('budget'),
            onToggle: toggleSection,
            children: [
              h(BudgetSection, { key: 'body', budget: snapshot?.budget }),
            ],
          })

          const tabDefs = [
            {
              id: 'conclusion',
              label: t('orchTabConclusion'),
              badge: gateUnresolved > 0 ? String(gateUnresolved) : undefined,
              badgeTone: gateState === 'fail' ? 'danger' : 'warning',
            },
            { id: 'process', label: t('orchTabProcess'), live },
            { id: 'config', label: t('orchTabConfig') },
          ]
          const tabPanelProps = id => ({
            key: `panel-${id}`,
            className: 'agy-orch-tabpanel',
            role: 'tabpanel',
            id: `agy-orch-panel-${id}`,
            'aria-labelledby': `agy-orch-tab-${id}`,
            hidden: activeTab !== id,
          })
          const emptyBlock = empty
            ? h('div', { className: 'agy-orch-empty', key: 'empty' }, [
                h('span', { className: 'agy-orch-empty-icon', key: 'icon', 'aria-hidden': 'true' },
                  h(AgyIcon, { name: 'spark', size: 20 })),
                h('div', { className: 'agy-orch-empty-copy', key: 'copy' }, [
                  h('div', { className: 'agy-orch-empty-title', key: 'title' }, t('orchEmpty')),
                  h('div', { className: 'agy-orch-sub', key: 'hint' }, t('orchEmptyHint')),
                ]),
              ])
            : null
          const falsePositivesSection = h(FalsePositivesSection, {
            key: 'false-positives',
            falsePositives: snapshot?.falsePositives,
            sessionId: snapshot?.sessionId,
            onAction,
          })
          const hasFalsePositives = snapshot?.falsePositives !== undefined && snapshot?.falsePositives !== null
          const conclusionHasMain = gateSection !== null || reviewSection !== null || hasFalsePositives
          const conclusionHasSide = planSection !== null
          const conclusionHasSections = conclusionHasMain || conclusionHasSide
          const processToolbar = calls.length === 0 && steps.length === 0
            ? null
            : h('div', { className: 'agy-orch-process-bar', role: 'group', 'aria-label': t('orchProcessFilter'), key: 'process-toolbar' }, [
                h('span', { className: 'agy-orch-process-label', key: 'label' }, t('orchProcessFilter')),
                h('div', { className: 'agy-orch-process-chips', key: 'chips' }, [
                  h('button', {
                    key: 'all',
                    type: 'button',
                    className: 'agy-orch-process-chip',
                    'data-filter': 'all',
                    'aria-pressed': processIssuesOnly !== true ? 'true' : 'false',
                    onClick: () => setProcessIssuesOnly(false),
                  }, t('orchProcessAll')),
                  h('button', {
                    key: 'issues',
                    type: 'button',
                    className: 'agy-orch-process-chip',
                    'data-filter': 'issues',
                    'aria-pressed': processIssuesOnly === true ? 'true' : 'false',
                    onClick: () => setProcessIssuesOnly(true),
                  }, `${t('orchProcessIssues')} ${issueCallCount + issueStepCount}`),
                ]),
              ])
          const configHero = typeof onOpenSettings === 'function'
            ? h('div', { className: 'agy-orch-config-hero', key: 'config-hero' }, [
                h('div', { className: 'agy-orch-config-hero-copy', key: 'copy' }, [
                  h('span', { className: 'agy-orch-config-hero-title', key: 'title' }, t('orchConfigHeroTitle')),
                  h('span', { className: 'agy-orch-config-hero-hint', key: 'hint' }, t('orchConfigHeroHint')),
                ]),
                h('button', {
                  type: 'button',
                  className: 'agy-btn agy-btn-sm agy-btn-primary agy-orch-config-edit',
                  key: 'edit',
                  onClick: () => onOpenSettings(),
                }, t('orchConfigEdit')),
              ])
            : null

          return h('div', {
            className: 'agy-orch',
            ref: rootRef,
            onScroll: (event) => {
              const top = event?.currentTarget?.scrollTop ?? event?.target?.scrollTop ?? rootRef.current?.scrollTop ?? 0
              setCompactTop((previous) => {
                const next = previous ? top > 16 : top > 36
                return previous === next ? previous : next
              })
            },
          }, [
            // Compact sticky top block (v1.2.3): title/run/gate in two lines,
            // then the three top-level tabs. Usage detail lives in 过程; the
            // short usage summary hides on narrow containers via CSS.
            h('div', {
              className: 'agy-orch-top',
              key: 'top',
              'data-compact': compactTop ? 'true' : 'false',
            }, [
              h('div', { className: 'agy-orch-summary', key: 'summary' }, [
                h(Eyebrow, { key: 'eyebrow', text: t('orchEyebrow') }),
                h('div', { className: 'agy-orch-head', key: 'head' }, [
                  h('span', { className: 'agy-orch-live', key: 'live', 'data-live': live, 'aria-hidden': true }),
                  h('span', { className: 'agy-orch-title', key: 'title' }, t('orchTab')),
                  h('span', { className: 'agy-orch-mode', key: 'mode' }, hostModeLabel(snapshot?.preset)),
                  typeof snapshot?.turn === 'number'
                    ? h('span', { className: 'agy-orch-meta', key: 'turn' }, `#${snapshot.turn}`)
                    : null,
                  derivedAny ? h('span', { className: 'agy-orch-derived', key: 'derived' }, t('orchDerived')) : null,
                ]),
                h('div', { className: 'agy-orch-summary-row', key: 'row' }, [
                  h('span', { className: 'agy-orch-summary-run', key: 'run', 'data-live': live }, live ? t('orchLive') : t('orchIdle')),
                  gateLine === undefined
                    ? null
                    : h('span', {
                        className: 'agy-orch-summary-gate',
                        key: 'gate',
                        'data-state': gateState ?? 'dirty',
                      }, gateLine),
                  usageShort === undefined
                    ? null
                    : h('span', { className: 'agy-orch-summary-usage', key: 'usage', title: usageBits.join(' · ') }, usageShort),
                ]),
                costGuardLine === undefined
                  ? null
                  : h('div', { className: 'agy-orch-control-error agy-orch-summary-cost', key: 'cost' }, costGuardLine),
              ]),
              h('div', {
                className: 'agy-orch-compactstatus',
                key: 'compact',
                'aria-hidden': compactTop ? undefined : 'true',
              }, [
                h('span', { className: 'agy-orch-live', key: 'live', 'data-live': live, 'aria-hidden': true }),
                h('span', {
                  className: 'agy-orch-summary-gate',
                  key: 'gate',
                  'data-state': gate === undefined || gate === null ? undefined : (gateState ?? 'dirty'),
                  title: gateLine,
                }, gate === undefined || gate === null ? t('pillGateNone') : gateStateLabel(gateState ?? 'dirty')),
              ]),
              h('div', { className: 'agy-orch-tabs', role: 'tablist', 'aria-label': t('orchTab'), key: 'tabs' },
                tabDefs.map(tab => h('button', {
                  key: tab.id,
                  type: 'button',
                  role: 'tab',
                  id: `agy-orch-tab-${tab.id}`,
                  className: 'agy-orch-tab',
                  'data-tab': tab.id,
                  'aria-selected': activeTab === tab.id ? 'true' : 'false',
                  'aria-controls': `agy-orch-panel-${tab.id}`,
                  tabIndex: activeTab === tab.id ? 0 : -1,
                  onClick: () => selectTab(tab.id),
                  onKeyDown: event => onTabKeyDown(event, tab.id),
                }, [
                  tab.live === true
                    ? h('span', { className: 'agy-orch-tab-live', key: 'live', 'aria-hidden': true })
                    : null,
                  h('span', { className: 'agy-orch-tab-label', key: 'label' }, tab.label),
                  tab.badge === undefined
                    ? null
                    : h('span', { className: 'agy-orch-tab-badge', key: 'badge', 'data-tone': tab.badgeTone ?? 'warning' }, tab.badge),
                ])),
              ),
            ]),
            h('span', { className: 'agy-sr-only', role: 'status', 'aria-live': 'polite', key: 'announce' }, statusAnnouncement),
            inactiveHistory
              ? h('div', { className: 'agy-orch-inactive-note', key: 'inactive' }, [
                  h('span', { key: 'text' }, t('orchInactiveHistory')),
                  typeof onOpenSettings === 'function'
                    ? h('button', {
                        type: 'button',
                        className: 'agy-btn agy-btn-sm agy-orch-inactive-open',
                        key: 'open',
                        onClick: () => onOpenSettings(),
                      }, t('orchInactiveEnable'))
                    : null,
                ])
              : null,
            h('div', tabPanelProps('conclusion'), [
              conclusionHasSections
                ? h('div', {
                    className: 'agy-orch-conclusion-grid',
                    'data-cols': conclusionHasMain && conclusionHasSide ? '2' : '1',
                    key: 'grid',
                  }, [
                    conclusionHasMain
                      ? h('div', { className: 'agy-orch-col-main', key: 'main' }, [gateSection, reviewSection, falsePositivesSection])
                      : null,
                    conclusionHasSide
                      ? h('div', { className: 'agy-orch-col-side', key: 'side' }, [planSection])
                      : null,
                  ])
                : null,
              emptyBlock,
            ]),
            h('div', tabPanelProps('process'), [
              usage === undefined || usage === null
                ? null
                : h('div', { className: 'agy-orch-usage-card', key: 'usage' }, [
                    h('span', { className: 'agy-orch-usage-title', key: 'title' }, t('orchUsage')),
                    ...usageBits.map((bit, bitIndex) => h('span', { className: 'agy-orch-usage-bit', key: `b${bitIndex}` }, bit)),
                    h(UsageBars, {
                      key: 'bars',
                      className: 'agy-orch-usage-bars',
                      context: 'process',
                      calls: typeof usage.calls === 'number' ? usage.calls : 0,
                      tokens: (typeof usage.input === 'number' ? usage.input : 0)
                        + (typeof usage.output === 'number' ? usage.output : 0)
                        + (typeof usage.thinking === 'number' ? usage.thinking : 0),
                      cachePct: (() => {
                        if (typeof usage.cacheHitPct === 'number' && Number.isFinite(usage.cacheHitPct)) return usage.cacheHitPct
                        const cached = typeof usage.cached === 'number' ? usage.cached : 0
                        const input = typeof usage.input === 'number' ? usage.input : 0
                        return input + cached > 0 ? Math.round((cached / (input + cached)) * 100) : 0
                      })(),
                      limits,
                      t,
                      tokenLabel: t('orchTokens'),
                    }),
                  ]),
              activityText.length === 0
                ? null
                : h('div', { className: 'agy-orch-activity', key: 'activity', 'data-live': 'true' }, [
                    h('span', { className: 'agy-orch-activity-dot', key: 'dot', 'aria-hidden': true }),
                    h('span', { className: 'agy-orch-activity-label', key: 'label' }, `${t('orchActivity')}:`),
                    h('span', { className: 'agy-orch-activity-text', key: 'text' }, activityText),
                  ]),
              processToolbar,
              callsSection,
              stepsSection,
              empty
                ? h('div', { className: 'agy-orch-empty agy-orch-empty-compact', key: 'empty' }, [
                    h('div', { className: 'agy-orch-empty-title', key: 'title' }, t('orchEmpty')),
                    h('div', { className: 'agy-orch-sub', key: 'hint' }, t('orchNoProcess')),
                  ])
                : null,
            ]),
            h('div', tabPanelProps('config'), [
              configHero,
              h('div', { className: 'agy-orch-config-grid', key: 'grid' }, [seatsSection, budgetSection]),
            ]),
            h('div', { className: 'agy-orch-foot', key: 'foot' }, [
              h('div', { className: 'agy-orch-foot-meta', key: 'session' },
                `${t('orchSession')} ${String(snapshot?.sessionId ?? '').replace(/^session-/, '').slice(0, 8)}`),
              h('button', {
                type: 'button',
                className: 'agy-btn agy-btn-sm agy-btn-ghost agy-orch-copy-summary',
                key: 'copy-summary',
                title: t('orchCopySummary'),
                onClick: copySummary,
              }, h(AgyIcon, { name: 'copy', size: 12 }), summaryCopied === true ? t('orchSummaryCopied') : t('orchCopySummary')),
            ]),
          ])
        }

        /**
         * One shared status view for the panel's empty / loading / error /
         * inactive / no-session / unavailable states (UI-09): icon, title, one
         * sentence of description, an optional action, and a stable
         * `data-state` hook. The loading variant renders skeleton bars instead
         * of a bare text line.
         */
        function StatusView({ state, icon, title, description, action, tone, loading }) {
          const skeleton = loading === true || state === 'loading'
          return h('div', {
            className: 'agy-orch-status agy-status',
            'data-state': state,
            'data-tone': tone ?? 'muted',
            role: state === 'error' ? 'alert' : 'status',
            'aria-busy': skeleton ? 'true' : undefined,
          },
            h('div', { className: 'agy-status-view' },
              h('span', { className: 'agy-status-icon', 'aria-hidden': true }, icon ?? '◇'),
              h('div', { className: 'agy-status-copy' },
                title ? h('div', { className: 'agy-status-title' }, title) : null,
                skeleton
                  ? h('div', { className: 'agy-skeleton', 'aria-hidden': true },
                    h('span', { className: 'agy-skeleton-bar' }),
                    h('span', { className: 'agy-skeleton-bar', 'data-span': '2' }),
                    h('span', { className: 'agy-skeleton-bar', 'data-span': '3' }),
                  )
                  : (description ? h('div', { className: 'agy-status-desc' }, description) : null),
                action ? h('div', { className: 'agy-status-actions' }, action) : null,
              ),
            ),
          )
        }

        /**
         * The tab body.
         *
         * The panel is an Antigravity collaboration surface: a session with
         * collaboration off and no history never polls, and a tab left behind
         * by such a switch closes itself instead of showing an empty task.
         * Activation is orthogonal to the host preset.
         */
        function OrchestrationPage({ store, sessionId, visible, tab, inputActions }) {
          // The config route is the cheapest way to know whether collaboration
          // is active; the snapshot carries the same answer after a round trip.
          const configState = useConfigState(sessionId, store)
          const [stopPolling, setStopPolling] = useState(false)
          // Activation is orthogonal to the host preset; the snapshot now
          // carries both `active` and whether any history exists. Only a
          // session with collaboration off AND no history is "not enabled".
          const data = useOrchestrationSnapshot(sessionId, visible && !stopPolling)
          const snapshot = data.current ? data.snapshot : undefined
          const snapshotInactive = data.loaded === true && data.current === true
            && snapshot !== null && snapshot !== undefined && snapshot.active === false
          // A stale cached snapshot may still say active:false while the
          // config store already knows collaboration was turned on. Never
          // auto-close against a known-active config state.
          const inactive = snapshotInactive && !snapshotHasHistory(snapshot) && configState?.active !== true
          const live = snapshot?.live?.status === 'running'
          const activeSteps = Array.isArray(snapshot?.steps) && snapshot.steps.some(step => step?.state === 'ACTIVE')
          const pollingFailed = data.loaded === true && data.current === true
            && data.unavailable === true && data.error === true
          const [now, setNow] = useState(() => Date.now())
          const [actionState, setActionState] = useState({ busy: false, error: undefined })
          const closedRef = useRef(false)

          const runAction = async (action, extra) => {
            if (typeof sessionId !== 'string' || sessionId.length === 0) return
            setActionState({ busy: true, error: undefined })
            try {
              await postOrchestrationAction(sessionId, action, extra ?? {})
              // Pull the fresh snapshot now instead of waiting out the poll: the
              // whole point of these buttons is immediate feedback.
              data.retry()
            } catch (error) {
              setActionState(prev => ({ ...prev, error: String(error?.message ?? error) }))
              // Callers that show their own inline result (adopt-rubric, sync-plan-todos)
              // must observe the rejection rather than reporting a false success.
              throw error
            } finally {
              setActionState(prev => ({ ...prev, busy: false }))
            }
          }

          useEffect(() => {
            // This component instance is reused when the sidebar switches to
            // another session. Without the reset, closing the panel once for a
            // non-agy session would suppress the automatic close for every
            // later one.
            closedRef.current = false
            // A control error belongs to the task it happened in; carrying it
            // into the next session reads as a fresh failure.
            setActionState({ busy: false, error: undefined })
            setStopPolling(false)
          }, [sessionId])

          // A tab that cannot close itself (or a delayed close) should stop
          // polling while the session has collaboration off and no history.
          useEffect(() => { setStopPolling(inactive) }, [inactive])
          // Turning collaboration back on updates the config store first;
          // resume the snapshot channel immediately instead of waiting.
          useEffect(() => {
            if (configState?.active === true) setStopPolling(false)
          }, [configState?.active])

          useEffect(() => {
            if (!live && !activeSteps) return () => {}
            if (typeof setInterval !== 'function') return () => {}
            const timer = setInterval(() => setNow(Date.now()), 1000)
            return () => clearInterval(timer)
          }, [live, activeSteps])

          // UI-09: tick the retry countdown only while the poll is in its error
          // state. The hub keeps its own backoff cadence; this interval only
          // re-renders the number and never issues a request.
          useEffect(() => {
            if (!pollingFailed) return () => {}
            if (typeof setInterval !== 'function') return () => {}
            setNow(Date.now())
            const timer = setInterval(() => setNow(Date.now()), 1000)
            return () => clearInterval(timer)
          }, [pollingFailed])

          useEffect(() => {
            if (!inactive) {
              closedRef.current = false
              return () => {}
            }
            if (closedRef.current) return () => {}
            closedRef.current = true
            const close = tab?.actions?.close
            if (typeof close === 'function') close()
            return () => {}
          }, [inactive, tab, sessionId])

          const retryAt = typeof data.retryAt === 'number' ? data.retryAt : undefined
          // `now` is only refreshed by effects; compare against the real clock
          // too so entering the error state (or a consecutive failed retry)
          // never paints a stale, inflated countdown for one frame.
          const retrySeconds = retryAt === undefined
            ? undefined
            : Math.max(0, Math.ceil((retryAt - Math.max(now, Date.now())) / 1000))
          const retryNow = (label) => h('button', {
            type: 'button',
            className: 'agy-btn',
            onClick: () => data.retry(),
          }, label)

          if (inactive) {
            return h(StatusView, {
              state: 'inactive',
              tone: 'muted',
              icon: '○',
              title: t('stateInactive'),
              description: t('orchInactiveMode'),
            })
          }
          if (typeof sessionId !== 'string' || sessionId.length === 0) {
            return h(StatusView, {
              state: 'no-session',
              tone: 'muted',
              icon: '◇',
              title: t('stateSessionMissing'),
              description: t('orchNoSession'),
            })
          }
          if (!data.loaded || !data.current) {
            return h(StatusView, {
              state: 'loading',
              tone: 'muted',
              icon: '◌',
              title: t('stateLoading'),
              loading: true,
            })
          }
          if (data.unavailable) {
            if (pollingFailed) {
              return h(StatusView, {
                state: 'error',
                tone: 'danger',
                icon: '⚠',
                title: t('stateError'),
                description: t('stateErrorHint'),
                action: [
                  retrySeconds === undefined
                    ? null
                    : h('span', { key: 'count', className: 'agy-status-count', 'aria-live': 'off' },
                      fillTemplate(t('stateRetryingIn'), { seconds: retrySeconds })),
                  h('span', { key: 'retry' }, retryNow(t('stateRetryNow'))),
                ],
              })
            }
            return h(StatusView, {
              state: 'unavailable',
              tone: 'warn',
              icon: '⚠',
              title: t('stateUnavailable'),
              description: t('orchUnavailable'),
              action: retryNow(t('orchRetry')),
            })
          }
          if (snapshot === null || snapshot === undefined) {
            return h(StatusView, {
              state: 'empty',
              tone: 'muted',
              icon: '◇',
              title: t('stateEmpty'),
              description: t('orchEmptyHint'),
            })
          }
          const hostId = `orchestration:${sessionId}`
          return h(React.Fragment, null,
            h(OrchestrationPanelView, {
              snapshot,
              now,
              onOpenSettings: (focusTier) => store.openDialog(sessionId, hostId, focusTier),
              limits: configState?.defaults?.guardrails,
              onAction: runAction,
              actionBusy: actionState?.busy === true,
              actionError: typeof actionState?.error === 'string' ? actionState.error : undefined,
              inputActions,
            }),
            h(QuickConfigDialogHost, { hostId, t }),
          )
        }

        /** The tab chip: a glyph plus the panel's name, matching the other agy surfaces. */
        function OrchestrationTabTitle() {
          return h('span', { className: 'agy-orch-tab-chip' },
            h('span', { className: 'agy-orch-glyph', key: 'glyph', 'aria-hidden': true }, '◈'),
            h('span', { key: 'label' }, t('orchTab')),
          )
        }

        /** The header entry that opens the panel; only in an agy task with a sidebar. */
        function OrchestrationEntryButton({ store, sessionId }) {
          const state = useConfigState(sessionId, store)
          const active = state?.active === true
          // UI-10: passive reuse of the shared snapshot channel — no extra poll.
          const snapshotState = useOrchestrationSnapshot(active ? sessionId : undefined, false)
          if (state?.active !== true || !store.sidebarReady()) return null
          const snapshot = snapshotState.current ? snapshotState.snapshot : undefined
          const gate = snapshot?.gate
          const unresolved = Array.isArray(gate?.unresolved) ? gate.unresolved.length : 0
          const gatePending = unresolved > 0 || (typeof gate?.state === 'string'
            && gate.state !== 'clean' && gate.state !== 'accepted')
          const title = unresolved > 0
            ? `${t('orchOpenTitle')} · ${fillTemplate(t('orchEntryUnresolved'), { count: unresolved })}`
            : t('orchOpenTitle')
          return h('button', {
            type: 'button',
            className: 'agy-orch-pill',
            title,
            'aria-label': title,
            'data-gate': gatePending ? 'pending' : 'none',
            onClick: () => store.openPanel(sessionId),
          }, [
            h('span', { className: 'agy-orch-glyph', key: 'glyph', 'aria-hidden': true }, '◈'),
            h('span', { key: 'label' }, t('orchOpen')),
            unresolved > 0
              ? h('span', { className: 'agy-orch-entry-count', key: 'count', 'data-count': unresolved }, String(unresolved))
              : null,
          ])
        }

        /**
         * Register the orchestration page in the right Sidebar.
         *
         * The sidebar's services may not exist yet when this bundle loads (and may
         * not exist at all in a host without the right sidebar), so registration
         * retries briefly and degrades to a no-op: the pill, the settings footer
         * and `/agy` all keep working without the panel.
         */
        function installOrchestrationTab(store) {
          let disposed = false
          let timer
          let retries = 0
          let teardown = []

          function install() {
            if (disposed) return
            const tabs = serviceOf(ctx, 'sidebarRightTabs')
            if (tabs === undefined || typeof tabs.register !== 'function') {
              if (retries >= ORCH_TAB_MAX_RETRIES) return
              retries += 1
              timer = later(install, ORCH_TAB_RETRY_MS)
              return
            }
            try {
              teardown = []
              teardown.push(tabs.register({
                id: ORCH_TAB_ID,
                kind: ORCH_TAB_KIND,
                title: () => t('orchTab'),
                // No guide entry: the right-sidebar guide is global, so listing
                // the panel there would advertise it in every mode. The header
                // pill, the settings footer and `/agy` open it instead.
              }))
              const Body = (props) => h(OrchestrationPage, {
                store,
                sessionId: props?.sessionId,
                visible: props?.tab?.visible !== false,
                tab: props?.tab,
                inputActions: props?.inputActions,
              })
              // A deterministic render for tests and debugging without a live host.
              Body.preview = (snapshot, options) => h(OrchestrationPanelView, {
                snapshot,
                now: Date.now(),
                onOpenSettings: options?.onOpenSettings,
                limits: options?.limits,
                reviewIndex: options?.reviewIndex,
                onAction: options?.onAction,
                actionBusy: options?.actionBusy,
                actionError: options?.actionError,
                inputActions: options?.inputActions,
              })
              const offBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
                name: 'sidebar.right.pane.tab',
                key: ORCH_TAB_ID,
                inject: sessionId => ({ sessionId }),
              }, Body))
              if (typeof offBody === 'function') teardown.push(offBody)
              const offTitle = ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
                name: 'sidebar.right.pane.tab.title',
                key: ORCH_TAB_ID,
              }, OrchestrationTabTitle))
              if (typeof offTitle === 'function') teardown.push(offTitle)
              store.markSidebarReady(true)
            } catch {
              for (const dispose of teardown) {
                try { dispose() } catch {}
              }
              teardown = []
            }
          }

          install()
          return () => {
            disposed = true
            cancelLater(timer)
            timer = undefined
            for (const dispose of teardown) {
              try { dispose() } catch {}
            }
            teardown = []
            store.markSidebarReady(false)
          }
        }

        /** Plugins-page footer that opens the panel when this host has a sidebar. */
        function OrchestrationSettingsFooter() {
          const [hint, setHint] = useState(false)
          useStoreVersion(configStore)
          if (!configStore.sidebarReady()) return null
          return h('div', { className: 'agy-orch-settings' }, [
            h('div', { className: 'agy-orch-settings-text', key: 'text' }, [
              h('div', { className: 'agy-title', key: 'title' }, t('orchSettingsTitle')),
              h('div', { className: 'agy-desc', key: 'desc' }, hint ? t('orchOpenFailedHint') : t('orchSettingsHint')),
            ]),
            h('button', {
              type: 'button',
              key: 'button',
              className: 'agy-btn agy-btn-primary',
              onClick: () => {
                // No session here (plugin page): `openPanel()` with no
                // sessionId opens the panel for whatever session the
                // sidebar shows. A false return means no sidebar answered.
                setHint(configStore.openPanel() !== true)
              },
            }, t('cmdOpenPanel')),
          ])
        }
      return {
        OrchestrationPanelView,
        OrchestrationPage,
        OrchestrationTabTitle,
        OrchestrationEntryButton,
        installOrchestrationTab,
        OrchestrationSettingsFooter,
      }
    }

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
    return clientModule
  },
})
