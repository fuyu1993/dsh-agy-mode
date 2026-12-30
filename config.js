/*
 * Antigravity planner mode — live configuration row.
 *
 * The planner and this configuration row are both Host/profile rows: the
 * plugin is no longer tied to an Agent preset, so it can be switched on for
 * Standard, PTC, Creator, Minimal or any custom preset. This row carries the
 * model, effort, delegation, review-policy and cross-mode activation choices
 * as `volatile` fields, which is what makes them editable in the Plugins page
 * without restarting the plugin. It registers no tools and no hooks; it only
 * publishes a reader that `index.js` consults on every call, so an edit takes
 * effect on the next `agy_consult` or `agy_review` rather than the next session.
 *
 * It also runs `agy models` itself and publishes the ids into `modelCatalog`.
 * The browser cannot spawn the CLI, while the planner row may live in another
 * fiber, so the page reads the catalog from this row instead.
 *
 * Everything testable lives in `config-model.js` (pure helpers) and
 * `config-runtime.js` (mount behaviour); this file is the schema plus the call
 * that connects them. The split is not cosmetic: a row whose mount code cannot
 * be reached by `npm test` is a row that ships bugs.
 *
 * @module dsh-agy-mode
 */

import z from '@deepseek-ai/schemastery'
import { AGY_EFFORTS, createReader } from './config-model.js'
import { mountConfig } from './config-runtime.js'

// Re-exported so the Host row and its tests share one definition.
export {
  AGY_EFFORTS,
  TIERS,
  createReader,
  detectLegacyConfig,
  detectLegacyPreset,
  formatLegacyMigrationNotice,
  migrationSummary,
  normalizeDefaultPresets,
  parseModelCatalog,
  readActivationDefaults,
  readAgents,
  readAllConfig,
  readBehaviorDefaults,
  readDelegationDefaults,
  readNotificationSettings,
  readProject,
  readRemoteAgent,
  readServerMode,
  readTier,
  resolveSessionActivation,
  resolveSessionActive,
} from './config-model.js'

export const name = 'agy-planner-config'

/** Required only to list the models; the row still loads without it. */
export const inject = ['subprocess']

/**
 * One reasoning effort, plus the empty choice.
 *
 * A `union` of `const` renders as a choice control rather than free text, which
 * keeps a typo out of `agy --effort`. The empty string is a real option — it
 * means "let the CLI decide" — and `readTier` drops it before the call.
 * @param fallback - value used when the row does not set one.
 */
const effort = fallback => z.union([z.const(''), ...AGY_EFFORTS.map(value => z.const(value))])
  .default(fallback)
  .volatile()

/**
 * One model id.
 *
 * Deliberately a plain string rather than a union of known ids: `agy models`
 * answers per account and per CLI version, so a fixed list would go stale and
 * reject a valid id. An empty value means "CLI default". The page offers the
 * live ids from `modelCatalog` while still accepting one that is not listed.
 */
const model = (fallback, tier) => z.string()
  .default(fallback)
  .volatile()
  .description(`${tier} 档的模型 id。留空使用 CLI 默认模型；以强度结尾的 id（如 …-high）自带强度，优先于强度字段。`)

/**
 * Whether one tier may run at all.
 *
 * Default true, so an older profile that has never written the field keeps
 * today's behaviour: every tier stays runnable. Turning a tier off blocks
 * its tool before any subprocess starts (see `isTierEnabled` in `index.js`).
 * @param tier - the tier's Chinese label, for the field description.
 */
const tierEnabled = tier => z.boolean().default(true).volatile()
  .description(`是否允许${tier}档调用。关闭后对应工具直接报错并由 DSH 直接处理；不影响其他档。`)

export const Config = z.object({
  planModel: model('gemini-4-hydrogen', '规划'),
  planEffort: effort('high'),
  planEnabled: tierEnabled('规划'),
  consultModel: model('gemini-3.8-flash', '快问'),
  consultEffort: effort('low'),
  consultEnabled: tierEnabled('快问'),
  reviewModel: model('gemini-4-hydrogen', '审核'),
  reviewEffort: effort('high'),
  reviewEnabled: tierEnabled('审核'),
  /** Default subagent delegation switches, persisted so new tasks need not re-ask. */
  defaultAllowSubagents: z.boolean().default(true).volatile()
    .description('新任务默认允许派发子代理。'),
  defaultMaxChildren: z.number().default(2).volatile()
    .description('每个任务默认允许同时运行的子代理数。'),
  defaultMaxDepth: z.number().default(1).volatile()
    .description('默认允许的子代理递归层数。'),
  /** Skip the startup confirmation questionnaire when defaults are configured. */
  skipStartupQuestions: z.boolean().default(true).volatile()
    .description('直接沿用已保存的默认配置，不再开场询问。'),
  /** Abort an in-flight agy subprocess when the user sends a new message. */
  interruptOnUserMessage: z.boolean().default(true).volatile()
    .description('用户发新消息时立即中止运行中的 agy，优先响应最新需求。'),
  /** Newline-joined ids from the last successful `agy models`; empty until it runs. */
  modelCatalog: z.string().default('').volatile(),
  /** When the catalog was read, so the page can say how fresh it is. */
  modelCatalogAt: z.string().default('').volatile(),
  // No `modelProbeNonce`: the refresh is a POST to the config route, not a
  // volatile field a timer polls (that nonce made the Host poll every second
  // to serve one button press, so it was removed in 0.8.2).
  /**
   * Optional executable override for an `agy` outside PATH.
   *
   * Both this row's model probe and the planner row's calls read it through
   * `agyModeDefaults.command()`, so the page lists the models of the binary the
   * tools actually run. Empty means `agy` from PATH.
   */
  command: z.string().default('').volatile()
    .description('agy 可执行文件路径。留空使用 PATH 中的 agy；「重新读取本机模型」与工具调用共用此路径。'),
  /**
   * Local gate in front of `agy_review`.
   *
   * Running the project's own lint/typecheck/test first means a failing build
   * costs no agy call and no review wait — and a passing one is evidence agy can
   * trust, because the plugin ran it rather than the model claiming it did.
   */
  preflightCommand: z.string().default('').volatile()
    .description('agy_review 送审前在 cwd 执行的本地预检命令（如 pnpm test）。退出码非 0 时不调用 agy，直接把日志尾部退回修复；留空则跳过。'),
  preflightTimeoutSeconds: z.number().default(180).volatile()
    .description('预检命令的超时秒数，超时按失败处理且不消耗 agy 额度。'),
  /** Trust a preflight command declared by the repository's `.dsh-agy.json`. */
  allowRepoPreflight: z.boolean().default(false).volatile()
    .description('是否允许仓库内 .dsh-agy.json 声明预检命令。默认关闭：该文件可能被本任务改过，执行其中的 shell 命令需要你先信任这个仓库。'),
  /** Whether the repository config file is read at all. */
  allowRepoConfig: z.boolean().default(true).volatile()
    .description('是否读取仓库根目录的 .dsh-agy.json（追加评审红线、默认 focus、忽略/降权 glob）。'),
  /** SEC-01: redact secrets from review inputs before they reach agy. */
  redactSecrets: z.boolean().default(true).volatile()
    .description('送审前自动检测并脱敏 diff、非 Git 快照与产物中的密钥；敏感文件默认只报路径不发送内容。仓库配置只能追加规则，不能关闭内置规则。'),
  /** Extra directories the CLI may read, newline separated. */
  allowedRoots: z.string().default('').volatile()
    .description('额外允许 agy 读取的目录，每行一个（绝对路径或相对会话工作区）。会以 --add-dir 透传给 CLI。'),
  passAllowedRootsToCli: z.boolean().default(true).volatile()
    .description('是否把 allowedRoots 以 --add-dir 透传给 agy；旧版 CLI 会自动回退。'),
  disableSlashCommands: z.boolean().default(true).volatile()
    .description('提示词里透传 --disable-slash-commands，避免 diff 或 prompt 内容误触发 agy 的斜杠命令与 skill 展开。'),
  /** SEC-03: official permission engine defense-in-depth. */
  cliSandbox: z.boolean().default(false).volatile()
    .description('调用 agy 时传入官方 --sandbox 并通过一次性 --settings 开启终端沙箱（不修改用户配置文件）；旧版 CLI 拒绝时自动回退。'),
  cliPermissionDeny: z.boolean().default(false).volatile()
    .description('通过一次性 --settings 注入会话级 permissions.deny 只读规则，即使开启 Turbo 也拦截写文件与危险命令。'),
  cliTurbo: z.boolean().default(true).volatile()
    .description('是否传入 --dangerously-skip-permissions（Turbo 预设）。受管 Workspace / Gemini Enterprise 锁定权限时请关闭；关闭后不再传递该参数。'),
  /** PERF-01: attach to the official shared local CLI server, or opt out. */
  serverMode: z.union([z.const('standalone'), z.const('attach'), z.const('no-server')]).default('standalone').volatile()
    .description('agy 共享服务模式：standalone（默认）不传 server 参数；attach 传 --server 附着共享本地 CLI server（未运行或旧版不支持时自动回退 standalone）；no-server 显式传 --no-server。'),
  /** PERF-02: optional read-only custom agents (--agent) for plan/review calls. */
  planAgent: z.string().default('').volatile()
    .description('规划档可选的自定义只读 agent 名称，透传 --agent 以裁剪工具集；留空不使用。仅允许字母、数字、点、下划线和连字符（最长 80 字符）；旧版 CLI 或未安装时自动回退。'),
  reviewAgent: z.string().default('').volatile()
    .description('审核档可选的自定义只读 agent 名称，透传 --agent 以裁剪工具集；留空不使用。仅允许字母、数字、点、下划线和连字符（最长 80 字符）；旧版 CLI 或未安装时自动回退。'),
  /** ECO-03: optional agy project context and Hosted Remote Agents. */
  project: z.string().default('').volatile()
    .description('可选的 agy 项目名，透传 --project；留空不传。仅允许字母、数字、点、下划线和连字符（以字母或数字开头，最长 64 字符）。旧版 CLI 不支持时一次性安全回退。'),
  remoteAgent: z.boolean().default(false).volatile()
    .description('可选：透传 --remote-agent 使用 Hosted Remote Agents。默认关闭；Workspace 账号需管理员在 gemini.admin.google.com 开启，旧版 CLI 不支持时一次性回退。'),
  /** UX-04: hidden-window desktop notifications. */
  desktopNotifications: z.boolean().default(true).volatile()
    .description('窗口不可见时，对超过阈值的 agy 调用完成或闸门停下发送桌面通知。仅在已有通知权限时发送；首次开启开关时请求权限，被拒则静默跳过。'),
  notificationThresholdSeconds: z.number().default(30).volatile()
    .description('触发“长调用完成”桌面通知的最短 agy 调用时长（秒，1–3600），默认 30。'),
  /**
   * How an over-budget diff is reviewed. `repo` is the default: the review
   * stays a single agy call and switches to a repository-wide read when the
   * diff exceeds the direct budget. `strict` keeps the V1.1.1-FIX-05 clipping
   * behavior. The retired `chunked` value was removed in v1.8.0 and is no
   * longer accepted by the schema.
   */
  largeDiffMode: z.union([z.const('repo'), z.const('strict')]).default('repo').volatile()
    .description('大改动超过 diff 预算时的评审方式：repo 自动转单次仓库按需评审（默认）；strict 保留裁剪止血行为，缺文件时判为 PARTIAL REVIEW。旧值 chunked 已移除，请改用 repo 或 strict。'),
  /** Adaptive review routing for tiny/doc-only changes. */
  adaptiveReview: z.boolean().default(false).volatile()
    .description('允许仅文档改动在阈值内自动走快问档（Flash）评审，仍使用同一套 JSON Schema 与质量闸门。'),
  adaptiveTinyCode: z.boolean().default(false).volatile()
    .description('单独放行“极小源码改动”的自适应降档。默认关闭：几行改动不等于低风险（鉴权、条件判断、SQL 都可能只有几行）。'),
  adaptiveMaxLines: z.number().default(30).volatile()
    .description('自适应评审中“极小源码改动”的行数上限（5–200），仅在开启 adaptiveTinyCode 时生效。'),
  adaptiveDocsMaxLines: z.number().default(400).volatile()
    .description('自适应评审中文档分支的改动行数上限（10–20000）：超过上限的文档重构仍走强档评审。'),
  /** Soft per-task spend guardrails; warnings only, never blocks. */
  softCallLimit: z.number().default(0).volatile()
    .description('单任务 agy 调用次数的软上限，0 表示不提醒；超限只在工具结果与面板标黄，不拦截调用。'),
  softTokenLimit: z.number().default(0).volatile()
    .description('单任务 agy token 的软上限（输入+输出+思考），0 表示不提醒。'),
  /**
   * Cross-mode activation default (ARCH-03).
   *
   * Off by default so every preset is untouched until the user opts in. An
   * explicit per-session switch (title-bar capsule or `/agy`) always wins over
   * these defaults and survives restarts in the durable state file.
   */
  enabledByDefault: z.boolean().default(false).volatile()
    .description('全局默认：新会话是否自动开启反重力协同。默认关闭，保证普通会话零侵入；单会话开关始终优先于本项。'),
  defaultPresets: z.string().default('').volatile()
    .description('按预设默认开启：每行一个宿主预设 id（如 standard、ptc、minimal、cordis），留空表示不按预设默认开启。'),
})

/**
 * Mount the configuration row.
 *
 * @param ctx - the plugin context.
 * @param config - this row's config.
 */
export function apply(ctx, config = {}) {
  // `persist` opts the mounted row into the durable task state; a bare
  // `mountConfig` in a test stays in memory and never touches ~/.dsh.
  mountConfig(ctx, config, { reader: createReader(config), persist: true })
}
