# dsh-agy-mode — 反重力协同（跨模式） / Antigravity Collaboration (Cross-Mode)

> **判断交给本机 Antigravity CLI（`agy`），执行交给 DeepSeek Harness（DSH）。**
> 独立于 Agent 预设的规划、评审与质量闸门插件，按会话按需开启，未开启时零侵入。
>
> **Judgement belongs to the local Antigravity CLI (`agy`); execution belongs to DeepSeek Harness (DSH).**
> A preset-agnostic planning, review, and quality-gate plugin that toggles per session with zero intrusion when off.

[简体中文](#中文) · [English](#english) · [English README (standalone)](https://github.com/fuyu1993/dsh-agy-mode/blob/main/README.en.md)

---

<a id="中文"></a>
## 中文

### 目录

- [核心设计目标](#核心设计目标)
- [安装与兼容要求](#安装与兼容要求)
- [跨模式架构与零侵入](#跨模式架构与零侵入)
- [核心能力](#核心能力)
  - [五个内置工具与两道强制护栏](#五个内置工具与两道强制护栏)
  - [客观、强制的质量闸门](#客观强制的质量闸门)
  - [三档路由、一键场景与成本护栏](#三档路由一键场景与成本护栏)
  - [仓库级评审策略（`.dsh-agy.json`）](#仓库级评审策略dsh-agyjson)
  - [任务状态持久化](#任务状态持久化)
  - [Headless CLI 与合规 CI 双轨（ECO-01）](#headless-cli-与合规-ci-双轨eco-01)
  - [Monorepo 分包策略继承（ECO-02）](#monorepo-分包策略继承eco-02)
  - [计划驱动的 DAG 编排与兼容层清理（ORC-01 / ENG-04）](#计划驱动的-dag-编排与兼容层清理orc-01--eng-04)
- [交互入口与编排面板](#交互入口与编排面板)
  - [三处统一配置入口](#三处统一配置入口)
  - [右侧栏编排面板](#右侧栏编排面板)
  - [SSE 推送与桌面通知（UX-03 / UX-04）](#sse-推送与桌面通知ux-03--ux-04)
  - [界面风格：深蓝鲸（跟随宿主明暗）](#界面风格深蓝鲸跟随宿主明暗)
- [配置参考](#配置参考)
- [边界与限制](#边界与限制)
- [文档、测试与贡献](#文档测试与贡献)

---

### 核心设计目标

`dsh-agy-mode` 为 DSH（DeepSeek Harness）叠加一层外部规划、评审与质量签收能力，围绕五个核心目标设计：

1. **判断与执行分离**：本机 `agy` 始终以只读模式（`--mode plan`）运行，专注读取上下文、产出方案、快速咨询与严格审校；所有文件修改、命令执行、测试验证与提交完全交由 DSH 宿主模式完成。
2. **跨模式叠加，未开启零侵入**：插件挂载于 Host/profile 层，可叠加在 **Standard / PTC / Creator / Minimal 或任意自定义预设** 之上，不覆盖宿主 persona 与工具集。未开启协同的会话不注入提示词、不拦截收尾与子代理、不触发 git/fs 采样，且隐藏全部 `agy_*` 工具。
3. **插件裁定的强制质量闸门**：代码或产物交付前须通过 `agy_review` 的结构化评审（JSON Schema）；只要存在 `blocker` 或 `major` 问题，闸门便保持关闭并拦截收尾，模型没有任何工具能自行放行。
4. **成本可控与上下文复用**：规划、快问、审核三档独立配置模型与思考强度；同一任务内通过 `--conversation` 续接会话减少冷启动开销；默认由插件收集真实 diff 送审，辅以本地预检、可选自适应快审与软预算提醒。
5. **全流程可观测、人工可接管**：提供胶囊状态提示、快捷配置弹窗、`/agy` 斜杠命令、零额度 CLI 自检以及右侧栏**编排面板**，并内置四个**仅用户可触发**的人工控制（中止运行、重置会话、接受现状放行、重置轮次）。

```text
┌─ 你（随时可调：agy 胶囊 / `/agy` / 快捷配置弹窗 / 插件设置页）──┐
│  会话开关 · 三档模型与思考强度 · 子任务预算 · 预检与策略        │
└───────────────────────────────┬───────────────────────────────┘
                                ▼
     任意宿主模式（Standard / PTC / Creator / Minimal / 自定义）
        │
        ├─ 开启协同：agy_consult（只读规划）──► DSH 执行与验证 ──► agy_review（质量闸门）──► 交付汇报
        │                                                            │
        │                                              有 blocker/major？修复后复审
        │
        └─ 未开启：零提示词注入 · 零拦截 · 零额外采样 · 隐藏 agy_* 工具
```

---

### 安装与兼容要求

#### 前置条件

- Node.js `>=22.19.0`
- 本机已安装并登录 Antigravity CLI（`agy --version` 有输出、`agy models` 可列出账号可用模型）
- 兼容的 DSH 版本范围（`engines.dsh`）：`>=0.2.3-alpha.3 <0.5.0-0`

#### 安装方式

```bash
# 从 npm 安装（推荐：DSH 插件页会显示「版本」栏，支持在线查看与升级）
dsh plugin --profile <你的 profile> add dsh-agy-mode

# 或从 GitHub 安装（不显示版本栏，升级需重装）
dsh plugin --profile <你的 profile> add github:fuyu1993/dsh-agy-mode

# 或克隆后本地安装
git clone https://github.com/fuyu1993/dsh-agy-mode.git
dsh plugin --profile <你的 profile> add /绝对路径/dsh-agy-mode
```

安装完成后重启一次 DSH。本插件不再在模式选择器里新增独立的 Agent 预设；进入任意宿主模式的会话后，通过首页/标题栏的 `agy` 胶囊或 `/agy` 即可开启反重力协同。

---

### 跨模式架构与零侵入

插件通过 `cordis.patch.yml` 在 Host 层注册两行独立服务，不镜像或修改任何内置预设：

- `agy-planner-config`（`dsh-agy-mode`）：Host 层配置行，以 `volatile` 字段承载模型、思考强度、子代理预算、评审策略与激活默认值，在插件页修改后即时生效，无需重启。
- `agy-planner`（`dsh-agy-mode/planner`）：Host 层运行时，负责五个 `agy_*` 工具、质量闸门、子代理守卫、动态系统提示词与按会话工具可见性控制。

#### 激活判定优先级

激活状态与 Agent 预设完全正交，由单一真相源 `resolveSessionActive` 按以下优先级解析（从高到低）：

1. **会话显式开关**：通过胶囊、快捷弹窗或 `/agy` 为本会话手动设置的开/关状态（跨重启持久化，子会话自动继承任务根）。
2. **按预设默认（`defaultPresets`）**：在插件页指定默认开启的宿主预设 ID 列表（如仅对 `standard`、`ptc` 开启）。
3. **全局默认（`enabledByDefault`）**：默认为 `false`，确保普通会话默认不受打扰。

同一会话中途切换宿主预设（如 Standard → PTC）时，已开启的协同状态、模型覆盖、子任务预算与质量闸门均会完整保留。

| 维度 | 宿主模式本身 | 开启反重力协同后 |
|---|---|---|
| 技术判断与方案 | 宿主自带 persona 与工作流 | `agy` 通过 `agy_consult` / `agy_review` 提供外部判断，不覆盖宿主 persona |
| 编辑、命令、测试与提交 | 宿主工具集 | 保持不变（`agy` 始终只读 `--mode plan`） |
| 质量签收 | 宿主自评 | `agy_review` 结构化裁定，插件强制把关 |
| 未审核直接收尾 | 允许 | 被拦截并引导先审（可按配置关闭） |
| 子任务预算 | 宿主默认 | 有子代理能力的宿主按任务预算实时硬拦截，无子代理工具时不误报 |
| 无 Git 改盘的内容/文档 | 正常产出 | 闸门保持干净，`agy_consult` 与视觉审校（`screenshots` / `artifacts`）完整可用 |
| 未开启时 | 正常使用 | 零注入、零拦截、零额外子进程，隐藏 `agy_*` 工具 |

---

### 核心能力

#### 五个内置工具与两道强制护栏

开启协同后，主代理获得五个工具（未开启时通过作用域限制隐藏；旧宿主不支持按会话隐藏时由守卫拒绝并提示开启）。子代理始终看不到这些工具且调用会被拒绝，只负责直接完成分配的执行任务并交回主代理统一规划与评审：

| 工具 | 作用 |
|---|---|
| `agy_consult` | 以只读方式向 `agy` 咨询：`mode: plan`（默认，规划档）产出方案，`mode: quick`（快问档）低成本快答，`mode: review`（审核档）产出文字批评；`structured: true` 时规划档以 JSON Schema 输出结构化 `steps[]` / `acceptance[]` / `risks[]`。 |
| `agy_review` | 质量闸门：默认收集工作区真实 diff（含新增未跟踪文件与任务内提交；非 Git 目录自动切为有界文件快照）直送 `agy`，返回结构化 `verdict` 与按严重度分级的 findings；支持可选 `disputes: [{ findingId, reason }]` 逐条申诉当前 findings（同一 finding 仅一次，撤回不再阻塞、维持仍关闭闸门）、可选 `profile` 指定专项评审，并自动按最新结构化计划的验收标准返回 `acceptance` 状态（`unmet` 按 major 计）；支持可选 `screenshots` / `artifacts` 进行视觉与产物审校。 |
| `agy_models` | 列出本机 `agy` 可用的模型 ID、思考强度档位与当前生效路由。 |
| `agy_routes` | 记录本任务的 `agy` 模型与强度覆盖，供主代理后续轮次使用（子代理不可调用 `agy_*` 工具，仅继续受委派预算约束）。 |
| `agy_delegation_budget` | 记录本任务的子代理预算（是否允许、最大并发数、最大递归深度）；未覆盖时沿用插件页默认值。 |

两道强制护栏仅在会话开启协同后生效：

1. **质量闸门（`agy_review`）**：本回合改过工作区文件（只读 shell 命令通过仓库指纹比对自动排除）却未通过评审时，收尾会被拦截并注入引导指令；`agy` 判 `fail` 后闸门保持关闭，直到复审通过。
2. **子任务预算**：派发子代理前实时校验存活子任务数与调用者深度，超限直接拦截；不具备子代理工具的宿主模式不会误报。

#### 客观、强制的质量闸门

- **结构化裁定**：`agy_review` 通过 `--json-schema` 强制要求 `{ verdict, summary, findings: [{ severity, file?, line?, problem, fix? }] }`，并由插件按规则重判：
  - 任意 `blocker` 或 `major` → `fail`（闸门锁定；即使 `fail` 未给出 finding 也按 1 条 major 处理）；
  - 仅含 `minor` / `nit` → `pass with notes`（允许交付，并在汇报中如实说明）；
  - 若 `agy` 未返回有效结构化输出，工具直接报错，绝不猜测放行。
- **默认送 diff 而非盲探**：`scope: "diff"`（默认）由插件直接收集真实改动与文件列表送审，既节省重复探索，也避免 `agy` 未读文件就给结论；需要跨文件追踪调用方时可使用 `scope: "repo"`。
- **送审前本地预检（`preflightCommand`）**：配置后每次 `agy_review` 都会先在目标目录执行预检（如 `pnpm test`）。失败或超时（默认 180 秒）直接退回日志尾部，**不启动 `agy`、不消耗额度**；通过后将真实执行摘要注入送审提示词，作为可信验证证据。
- **送审前密钥脱敏（`redactSecrets`，默认开启）**：收集 diff、非 Git 快照、`artifacts` 与送审附加文本时，自动识别私钥块、AWS / GCP / GitHub / OpenAI token、JWT 与高熵 `KEY=` / `SECRET=` 赋值并替换为 `[REDACTED:<类型>]`；`.env*`、`*.pem`、`id_rsa*` 等敏感文件默认不进 diff，只报路径。提示词会说明已脱敏 N 处并要求把暴露密钥当作 blocker，面板与评审记录显示脱敏计数。仓库 `.dsh-agy.json` 的 `redactionPatterns` 只能追加规则，不能关闭内置规则。
- **预检加固（`preflightCommand`）**：预检子进程只继承最小环境变量白名单（`PATH`、`HOME`、语言工具链等，令牌类变量一律过滤），输出捕获保留头尾并标注截断；仓库来源的预检命令首次执行或命令变化时需在面板确认一次（按仓库路径 + 命令哈希记住）。预检输出会解析 `node --test` TAP、Jest / Vitest、pytest 与 `go test` 的通过 / 失败 / 跳过 / 覆盖率摘要，写入提示词、工具结果与面板。
- **官方权限引擎纵深防御**：`cliSandbox` 启用官方 `--sandbox` 与一次性 `--settings '{"enableTerminalSandbox":true}'`；`cliPermissionDeny` 在同一个一次性 `--settings` 中注入会话级 `permissions.deny` 只读规则；`cliTurbo` 控制是否传 `--dangerously-skip-permissions`（受管 Workspace 策略拒绝时给出关闭 Turbo 的诊断）。旧版 CLI 不支持 `--sandbox` / `--settings` 时各自动回退一次；`extraArgs` 会拒绝覆盖 `--mode` 为可写模式、内部未公开 flag 及与安全策略冲突的参数。
- **大改动自动转仓库评审（默认）**：`largeDiffMode: 'repo'` 下，diff 未超过 `diffMaxBytes`（默认 160000 字节）时直传；超预算自动改用单次 `scope: "repo"` 评审，附变更清单、`git diff --stat`、提交列表、脱敏告警与全部上下文，由 `agy` 在仓库内按需阅读，仍是一次调用、同一套结构化裁定与质量闸门。可切为 `'strict'` 保留 `V1.1.1-FIX-05` 严格裁剪与缺文件时的 `PARTIAL REVIEW` 锁门。
- **评审报告导出**：面板评审区与 `agy_review` 工具卡均提供「复制为 Markdown」与「导出 JSON」；Markdown 可直接贴入 PR 描述，JSON 带 `schemaVersion: 1`，包含判定、摘要、findings（`file:line`）、预检证据、轮次、模型、成本与脱敏计数。
- **Finding 申诉与误报闭环（REV-03）**：`agy_review` 接受 `disputes: [{ findingId, reason }]`，同一条 finding 最多申诉一次；agy 逐条裁决「维持 / 撤回」，撤回项进入已撤回列表且不再阻塞闸门，未裁决默认维持。面板每条 finding 提供仅用户可点的「误报」按钮，误报统计跨重启保留；同类误报累计 ≥ 2 次后建议沉淀为 rubric，需内联二次确认（`confirm: true`）后才写入 `.dsh-agy.json`。
- **结构化计划与验收（REV-04）**：`agy_consult` 支持 `structured: true`，以 JSON Schema 输出 `steps[]` / `acceptance[]` / `risks[]`；面板可一键同步计划步骤为 DSH 待办。`agy_review` 自动带上最新计划的验收标准并逐条返回 `met / unmet / uncovered`，`unmet` 按 major 计并保持闸门关闭，面板显示验收完成度。
- **专项评审 profile 与 rubric 模板（REV-06）**：内置 `security` / `performance` / `accessibility` / `api-compatibility` 四套专项评审 profile，`agy_review` 可传 `profile`，`.dsh-agy.json` 也可设默认 `profile`；提示词自动注入对应 focus 与 rubric。按语言 / 框架整理的模板见 `docs/rubrics/`（Node、Python、Go、前端），可直接复制并微调。
- **评审文本往返、草稿插入与可访问性（REV-08 / UX-02 / UX-05）**：`renderReview → parseReviewText` 支持多行 problem/fix、含空格路径与 `:line`，重启后评审历史不丢失；finding 旁可通过宿主输入 API「插入草稿」而不自动发送；快捷弹窗与策略表单补齐 label、`aria-describedby`、`role="alert"` / `role="status"` 与完整键盘流程。
- **配置接口反馈与来源收口（UX-06）**：`refreshModels` 返回结构化 `{ refreshed, count | reason }`，失败不更新时间戳且前端展示原因；`POST /config` 对未知 `sessionId`（宿主提供 `sessions.get` 时）返回 404 `session-not-found` 且不落盘；Host 配置行方法返回值原样生效，缺失时才逐项回落到旧 planner 配置，预检分层为 Host 命令 / 超时 > 可信仓库预检 > 旧配置兜底。
- **官方共享服务与只读工具裁剪（v1.6.0 PERF-01/02）**：`serverMode` 支持 `standalone`（默认）/ `attach`（透传 `--server` 附着运行中的共享本地 CLI server，未运行或旧版 CLI 不支持时本次调用安全回落 standalone）/ `no-server`（显式 `--no-server`，旧 CLI 不支持时一次性回落）；共享服务仅限本机单用户。`planAgent` / `reviewAgent` 可分别给规划档与审核档透传 `--agent <name>`，agent 不存在或旧 CLI 不支持时一次性安全回落并按名称记忆；`extraArgs` 拒绝注入 `--agent` / `--server` / `--no-server`。附两份只读模板 `.agents/agents/dsh-readonly-planner` 与 `.agents/agents/dsh-diff-reviewer`，可在插件页手动探测 `agy agents` 并显式导出到当前仓库 `.agents/agents/`，绝不静默写用户 home。常驻 `--input-format stream-json` 第二阶段暂缓。
- **账户额度、会话卫生与可观测性（v1.6.0 PERF-03/04/05、OBS-02/03）**：插件页诊断区新增「账户额度」（仅点击时调用 `agy usage --json`；个人账号展示 5 小时 / 每周重置窗口，Workspace / Team 仅展示信息性 Team Quota / Workspace AI Credits 摘要，不套用消费级 5 小时倒计时，绝不展示 `one.google.com/ai/credits` 或 `/credits` 购买链接，额度偏低时仅提示可手动切换「快速省钱」场景），「会话卫生」（仅点击 `agy conversations list` 展示插件创建会话数与磁盘占用，清理/压缩只作用于状态文件记录过的 conversation ID，不触碰用户自己的会话，清理后下次调用自动冷启动），「近 30 天质量趋势」（首轮通过率、平均评审轮数、停滞次数、人工放行次数、finding 严重度分布、每任务平均成本，纯 CSS 小图，状态文件增量合并跨重启累计）。评审/调用精确元信息独立持久化到 `${stateFile}.history/`（每任务 calls ≤ 40、reviews ≤ 24、保留 30 天、最多 200 任务根），重启后仍可展示 `model` / `effort` / `ms` / `tokens` / `adaptive` / `preflight`；编排快照 GET 增加输入签名缓存，无变化轮询复用已序列化字节、ETag 与 304（1200+ 事件基准首次 ~20ms、缓存轮询均值 ~2.5ms）。新增手动接口 `POST /api/agy-mode/usage`、`POST /api/agy-mode/conversations`、`POST /api/agy-mode/agents`。
- **增量复审与上限保护**：复审时自动携带上一轮 findings 聚焦核验；评审期间若有并发改动，此次 `pass` 作废并要求重审；连续失败达到 `maxReviewRounds`（默认 3）后停止自动循环，交由用户人工决策。

#### 三档路由、一键场景与成本护栏

默认路由将高消耗判断与高频轻查询分离，且可通过插件页、快捷弹窗或 `/agy` 随时热改：

| 档位 | 调用来源 | 内置默认模型 / 强度 |
|---|---|---|
| `plan`（规划） | `agy_consult`（默认） | `gemini-4-hydrogen` / `high` |
| `consult`（快问） | `agy_consult`（`mode: quick`） | `gemini-3.8-flash` / `low` |
| `review`（审核） | `agy_review`、`agy_consult`（`mode: review`） | `gemini-4-hydrogen` / `high` |

- **思考强度**：支持 `none` / `low` / `medium` / `high` / `xhigh` / `max`；若填写的模型 ID 已自带强度后缀（如 `gemini-4-hydrogen-high`），插件自动以 ID 为准，避免 CLI 参数冲突。
- **账号感知一键场景**：结合 `agy models` 实际目录自动选型，不会为免费/受限账号选出无权使用的旗舰模型（只修改模型与强度，不会重新打开手动关闭的档位）：

| 场景 | 规划 (`plan`) | 快问 (`consult`) | 审核 (`review`) |
|---|---|---|---|
| **快速省钱** | `gemini-3.8-flash` / `medium` | `gemini-3.8-flash` / `none` | `gemini-3.8-flash` / `medium` |
| **日常均衡** | `gemini-4-carbon`（回落 `gemini-4-hydrogen`） / `high` | `gemini-3.8-flash` / `low` | `gemini-4-carbon`（回落 `gemini-4-hydrogen`） / `high` |
| **严格把关** | `gemini-4-neon`（回落 `carbon` → `hydrogen`） / `xhigh` | `gemini-4-carbon`（回落 `hydrogen`） / `medium` | `gemini-4-neon`（回落 `carbon` → `hydrogen`） / `xhigh` |

- **会话续接与净增量统计**：同一任务的 `plan` / `consult` / `review` 共用一条 `agy` 会话（默认上限 `maxConversationTurns: 12` 轮），并按水位线只累计本次净增量 token；缓存命中率按 `cache_read / (input + cache_read)` 计算。
- **自适应快审（默认关闭）**：开启 `adaptiveReview` 后，首轮、未裁剪、无附件、未改敏感文件的**纯文档**小改动（默认 ≤ 400 行、≤ 20 文件）可降级使用 `consult` 档评审（仍走同一 Schema 与闸门）；极小源码降档需另行显式开启 `adaptiveTinyCode`（默认 ≤ 30 行、≤ 3 文件）。
- **成本软上限**：`softCallLimit` 与 `softTokenLimit`（按 `输入 + 输出 + 思考` 统计）超限时在工具结果与编排面板标黄提醒，不强行阻断任务；插件页展示今日与近 7 天累计用量。

#### 仓库级评审策略（`.dsh-agy.json`）

在仓库根目录放置 `.dsh-agy.json`，可将团队评审标准随代码库共享：

```json
{
  "profile": "security",
  "rubric": ["不要将临时调试开关带入提交", "公开 API 变更必须附带迁移说明"],
  "focus": ["安全", "错误处理"],
  "ignoreGlobs": ["vendor/**", "fixtures/**"],
  "downweightGlobs": ["**/*.generated.ts"],
  "preflightCommand": "pnpm test",
  "redactionPatterns": ["CORP-[0-9]{6}"]
}
```

`profile` 为可选内置专项评审（`security` / `performance` / `accessibility` / `api-compatibility`）；`docs/rubrics/` 提供 Node / Python / Go / 前端模板供复制。

Monorepo 子包可在自身目录再放置 `.dsh-agy.json`，与根配置按「根 → 叶」逐层叠加，且每层独立做基线信任判定；详见 [Monorepo 分包策略继承](#monorepo-分包策略继承eco-02)。

安全护栏采用 **fail-closed** 策略：
- 若本次任务修改了某层 `.dsh-agy.json`（或无法取得任务基线），仅该层的预检、忽略、降权、rubric 与 focus 规则**全部失效**并在送审提示词与面板中告警，其余可信层继续生效，防止 agent 篡改评审标准。
- `preflightCommand` 仅在插件页显式开启 `allowRepoPreflight`、文件可信且用户在面板确认过该命令哈希后才执行；命令变化需重新确认。
- `redactionPatterns` 只能**追加**内置脱敏规则（最多 16 条、每条 160 字符，校验非法 / 高风险正则），仓库配置中的 `redactSecrets` 被忽略，不能关闭内置检测。
- `allowedRoots` 在仓库配置中被**永久忽略**，放宽只读目录权限只能由用户在插件页配置。

#### 任务状态持久化

任务状态以读-合并-写（原子替换 + 多窗口冲突合并）持久化至 `$DSH_HOME/agy-mode-state.json`（保留上限 200 任务根 / 400 基线 / 30 天统计）：

- **跨重启保留**：`agy` 会话 ID 与轮数、任务起始 `HEAD` 基线、累计花费与每日用量、30 天质量趋势计数（首轮通过率 / 平均轮数 / 停滞 / 人工放行 / 严重度分布 / 每任务平均成本）、单会话模型/预算覆盖、跨模式激活覆盖、质量闸门状态（脏目录、未解决项、轮次、停滞与人工放行原因）；评审/调用精确元信息另存于 `${stateFile}.history/` 独立目录。
- **不落盘**：运行中的瞬时调用与非 Git 大目录快照。删掉该文件即可彻底重置状态。

#### Headless CLI 与合规 CI 双轨（ECO-01）

包内提供可执行 `bin/dsh-agy`（npm `bin`: `dsh-agy`），不依赖 DSH 运行时，复用同一套 diff 收集、仓库策略 / 脱敏、预检、评审 Schema、判定与渲染模块：

```bash
# 本机个人模式（使用本机已登录 agy；单人单机）
dsh-agy review --base origin/main --format text

# 四种输出：text / json / sarif / github
dsh-agy review --base origin/main --format sarif > review.sarif

# CI 团队自动化模式（官方 API / GCP 计费）
GEMINI_API_KEY=... dsh-agy review --base origin/main --auth-mode api --format github
```

- **认证双轨与合规护栏**：`CI=1|true|yes` 或 `--auth-mode api` 默认走 API 计费路径；每次调用附带一次性 `--settings '{"modelProvider":"gemini"}'`，仅检查官方凭据环境变量是否存在（`GEMINI_API_KEY` / `GOOGLE_API_KEY` / `VERTEX_API_KEY`、`GOOGLE_CLOUD_PROJECT` / `GCLOUD_PROJECT` / `CLOUDSDK_CORE_PROJECT`、`GOOGLE_APPLICATION_CREDENTIALS`），绝不读取 / 打印凭据值或本机 OAuth 文件。`CI=true` 缺少合规凭据、或 CI 中显式 `--auth-mode local` 时，明确告警并以退出码 `3` 拒绝，绝不回落到个人 OAuth。官方 Google Antigravity Python SDK / Gemini API 可作为另一条无 OAuth runner 路线，插件本身不内置裸模型代理。
- **与 DSH 一致的判定与大 diff**：默认采用 `largeDiffMode: repo`，按 8MB 收集上限读取完整 diff；超过 160000 单位、收集被裁剪或未跟踪文件被省略时，自动改为一次 `scope: "repo"` 评审（保留变更清单、`git diff --stat`、commits 与上下文，不标 partial，可正常 pass 并 exit 0）。`--large-diff-mode strict` 或环境变量 `DSH_AGY_LARGE_DIFF_MODE=strict` 保留严格裁剪与 `PARTIAL REVIEW` 锁门。
- **预检与脱敏**：始终启用 SEC-01 内置脱敏与敏感文件省略（仓库 `redactionPatterns` 只能追加）；默认执行可信仓库层合并后的 `preflightCommand`（最小环境变量与头尾有界输出，失败在启动 `agy` 前退出），`--no-preflight` 可关闭。DSH 运行时仍保留 `allowRepoPreflight` 与一次性命令确认。
- **输出与退出码**：`text`；`json`（`schemaVersion: 1` 稳定字段）；`sarif`（SARIF 2.1.0，含 driver / rules / results / level / 文件 URI / 行号 / 指纹，可被 GitHub Code Scanning 识别）；`github`（正确转义的 Actions workflow commands）。stdout 只写所选格式，警告写 stderr。退出码：`0` 通过或无变更，`1` 评审失败 / 预检失败 / 执行与解析错误，`2` 参数错误，`3` 认证合规拒绝。
- **pre-push 示例**：在 `.git/hooks/pre-push` 或团队 hook 中运行 `npx --no-install dsh-agy review --base origin/main --format text`，与 DSH 内 `agy_review` 共用同一判定语义。

#### Monorepo 分包策略继承（ECO-02）

仓库根与子包目录（如 `packages/web/.dsh-agy.json`）都可放置 `.dsh-agy.json`；评审时从仓库根沿路径逐层读取并叠加：

- `rubric` / `focus` / `redactionPatterns` 按根 → 叶追加并去重，遵守原有数量与长度上限；
- 子包的 `ignoreGlobs` / `downweightGlobs` 自动限定在自身目录内，拒绝绝对路径、`..` 穿越、`!` 否定、控制字符与 Windows 盘符 / UNC / 反斜杠逃逸；根层 glob 保持历史仓库相对写法；
- `profile` 与 `preflightCommand` 取最深可信层显式设置的值，未设置则继承上层；
- 信任仍按基线 blob 逐层比对：改动子包配置只让该层降级并告警，不连坐根层或其他层；解析失败 / 超限 / 符号链接 / 被 `.gitignore` 隐藏的新配置同样只影响自身。最多读取 32 层，超出时保留根与最深若干层并告警。DSH 运行时与 `dsh-agy review` 共用 `review-core.js` 的同一套合并与信任实现。

#### 计划驱动的 DAG 编排与兼容层清理（ORC-01 / ENG-04）

- **结构化计划 DAG（ORC-01）**：`agy_consult` 的 `structured: true` 计划步骤新增可选 `dependsOn`（省略时默认依赖上一步；显式 `[]` 表示可并行根节点）与 `files`（该步骤的文件/目录范围）。插件按依赖构建并校验 DAG（最多 40 步，拒绝重复 ID、未知依赖、自依赖与环），在编排面板「计划与进度」中显示层级、步骤、子代理与分段评审状态；用户点击「启动 DAG 编排」后，运行时按任务委派预算（`maxChildren` / `maxDepth`）通过 DSH `subagents.startActivation` 并行派发子代理，并以 `delivery: 'caller'` 避免额外根会话通知。
- **分段评审与集成评审**：每个子代理完成后，插件按该步骤的 `files` 范围裁剪 diff 并执行一次不直接结算闸门的分段评审，结果记录到 DAG 节点；全部步骤通过后再执行一次聚焦跨步骤接口、冲突与整体验收标准的集成评审，并由正常质量闸门结算。任一步骤失败或分段评审未通过会阻塞其下游节点并跳过集成评审；运行结束后通知根代理汇总结果。
- **成本守卫**：记录节点、分段评审与集成评审的 token 用量，以「节点 + 集成评审」为串行基线计算 `ratio`；`≤ 1.2x` 标为达标，超过时在 DAG 视图给出警告（不静默失败）。面板可回看每步子代理与评审状态、集成评审与成本比。
- **兼容层清理（ENG-04）**：v1.8.0 移除 `diffMaxChars` / `maxPromptChars` 旧字段别名、`index.js` 与 `orchestration-http.js` 的历史转发导出、`secondOpinion` / `secondOpinionModel` 与 `largeDiffMode: 'chunked'` 兼容读取，以及 `agentPreset: 'agy'` 的 `legacy-preset` 自动激活与运行时桥接；`index.js` 只导出 Cordis 插件契约 `name` / `inject` / `apply`。旧配置首次挂载会给出一次性迁移说明（`onMigration` / 日志、`GET /api/agy-mode/config` 的 `migration` 摘要与 doctor 报告的 `migration` 字段），提示把 `diffMaxChars` 改为 `diffMaxBytes`、`maxPromptChars` 改为 `maxPromptBytes`、`largeDiffMode` 使用 `repo` 或 `strict` 并移除已废弃字段；旧的 `agy` 预设会话不再自动激活，需通过胶囊 / `/agy` 显式开启或配置宿主预设默认启用。

---

### 交互入口与编排面板

#### 三处统一配置入口

所有入口共用同一套后端状态与 `GET/POST /api/agy-mode/config` 路由，修改后下一次 `agy` 调用立即生效：

1. **首页与会话标题栏的 `agy` 胶囊**：
   - 未开启时为低调灰态 `agy · 关`，点击一键开启本会话；
   - 开启态点击展开轻浮层（三色状态图例、本会话开关、一键场景与快捷配置/编排直达）；
   - 开启态胶囊左侧最多显示三颗独立状态点（固定顺序 **蓝 → 绿 → 橙**）：

   | 状态点 | 含义 | 出现时机 |
   |---|---|---|
   | **蓝点** | 会话覆盖 | 本会话单独保存了模型路由或子代理预算（仅开启开关不亮） |
   | **绿点（脉冲）** | 运行中 | `agy_consult` 或 `agy_review` 正在执行 |
   | **橙点** | 闸门待处理 | 质量闸门处于 `dirty` / `fail` / `stalled` / `stale` / `reviewing` 或存在未解决项 |

2. **`/agy` 斜杠命令**：全模式可用，按「开关 / 场景 / 档位模型 / 子代理 / 诊断与配置」分组，支持快速切换当前会话激活态、一键场景与具体模型。
3. **快捷配置弹窗与插件设置页（`插件 → dsh-agy-mode`）**：
   - 快捷配置弹窗支持显式选择保存作用域（**本次会话**或**全局默认**）、变更差异预览与未保存离开确认；
   - 插件设置页提供三列状态概览、单卡三档矩阵（可搜索本机模型列表与 6 档强度分段控制）、协同行为、评审与安全策略、累计用量网格以及**零额度环境自检（Doctor）**（检测 `agy` 路径、版本、登录态、CLI 能力矩阵、安全合规水位与本地 server 状态）。

#### 右侧栏编排面板

会话开启协同后，可通过标题栏 `◈ 编排`、`/agy` 或插件页打开右侧栏编排面板（支持窄栏自适应与宽栏两列布局），顶部标明当前组合（如 `Standard + agy`、`PTC + agy`）：

| 页签 | 展示内容 |
|---|---|
| **结论**（默认） | **质量闸门**（状态、失败轮次、按目录 / 按文件摘要、`.dsh-agy.json` 生效状态、误报统计与 rubric 建议及手动控制）、**评审**（最新裁定、profile 徽标、严重度筛选与全文搜索、修复建议复制与「插入草稿」、`新增/仍存在/已消除` 问题演进与轮次时间线、申诉维持 / 撤回、验收标准完成度）、**计划与进度**（DSH 待办进度条 + 最近 5 版 `agy` 计划回看，结构化步骤 / 验收 / 风险与「同步到待办」，支持「预览 / Markdown」切换）。 |
| **过程** | 本任务用量统计、运行中实时活动（stdout 增量解析 `step_update`）、**agy 调用记录**（支持仅看异常与失败原始报错展开）、**本回合步骤流**（区分 planner / executor）。 |
| **配置** | 三档**实际生效**席位与来源（本任务覆盖 / 全局默认 / CLI 默认，点击直达快捷配置）、子代理预算与运行中子会话数。 |

`agy` 计划以及对话内 `agy_consult` / `agy_review` 工具卡片的回答均支持 **Markdown 文档「预览 / Markdown」切换**：预览安全渲染标题、段落、强调、行内代码、列表、引用、代码块、表格与链接（不执行模型输出中的原始 HTML），`file://` 链接在宿主提供文件打开服务时可点击定位；结构化评审的原始输出折叠区保留同一组切换。

面板提供四个**仅用户可点击**的人工控制（未暴露给任何工具，模型无法触发）：

此外 finding 的「误报」、rubric 采用（内联二次确认）与计划「同步到待办」也只由用户点击触发。
- **中止运行中的 agy**：立即终止当前任务所有在跑的 `agy` 子进程（运行中工具卡片头部也提供快捷中止按钮）。
- **重置 agy 会话**：丢弃当前续接会话，下次调用冷启动。
- **接受现状放行**：仅在闸门因连续失败停滞（`stalled`）时出现，填写原因并二次确认后放行（后续真实代码改动会重新置脏）。
- **重置轮次继续修复**：保留未解决项并将失败轮次归零，进入新验收周期。

#### SSE 推送与桌面通知（UX-03 / UX-04）

- **编排快照 SSE 推送**：新增可直接连接的 SSE 通道（`GET /api/agy-mode/orchestration?sessionId=...&stream=1`，也接受 `Accept: text/event-stream`）。服务端复用现有快照缓存、输入签名与序列化字节，只有 revision 变化才推送 `snapshot` 事件，并发送 `ready` 与心跳注释；带慢消费者背压超时断开、请求 / 响应关闭清理与 Host 生命周期清理。浏览器优先使用 EventSource，流打开后停止常规轮询；404 / 405 / 403 / 503、网络错误、不支持或 8 秒内未收到首个 ready / snapshot 时自动回落到原有的 2s / 6s 轮询与 `sinceRev` 304。
- **桌面通知**：插件设置页「协同行为」新增开关（默认开）与长调用阈值（默认 30 秒，范围 1–3600 秒）。仅在窗口不可见时，对超过阈值的 `agy` 调用完成或质量闸门进入已停下（`stalled`）发送一次系统通知；优先使用宿主通知服务，否则使用浏览器 Notification API。同一调用 / 同一停下状态去重，窗口可见时不通知，权限被拒或不可用时静默跳过；已启用但权限为 `default` 时设置页提供「允许桌面通知」按钮，仅在用户点击或显式拨动开关时申请权限。通知仅含通用标题与正文，不包含提示词、模型、文件路径或凭据。

#### 界面风格：深蓝鲸（跟随宿主明暗）

插件的全部浏览器界面采用统一的「**深蓝鲸 Deep Blue Whale**」视觉体系，配色与 DSH 宿主原生色板对齐，通过 `:root` 中的 CSS `light-dark()` token 完全**跟随宿主** `color-scheme` 自动切换明暗，不额外引入独立主题开关。完整设计规范、token 约定与组件细节见 [docs/UI-DEEP-BLUE-WHALE.md](docs/UI-DEEP-BLUE-WHALE.md) 与 [docs/UI-UX-LEIBOX.md](docs/UI-UX-LEIBOX.md)。

无需启动宿主即可本地预览全部界面（支持浅/深宿主模式与 280 / 320 / 380 / 1024 宽度切换）：

```bash
npm run preview:ui
open review/ui-preview/index.html
```

---

### 配置参考

参数生效优先级（从高到低）：**单次工具调用参数 > 本任务 `agy_routes` / `agy_delegation_budget` > 插件页 `agy-planner-config` > 内置默认**。

`agy-planner-config` 的 reader 方法（`preflight` / `repo` / `reviewPolicy` / `cli` / `safety` / `guardrails` / `largeDiffMode` / `redaction` / `serverMode` / `agents` / `project` / `remoteAgent` / `notifications`）是这些策略块的唯一来源：只要 Host 行暴露该方法，其返回值就原样生效，不与旧 `agy-planner` 行配置混合；仅在方法缺失时逐项回落到旧配置。`allowedRoots` 仍是 Host 与旧配置的加法并集。

#### 1. `agy-planner-config`（Host 层，插件页实时可改）

| 分组 | 字段与默认值 | 说明 |
|---|---|---|
| **激活策略** | `enabledByDefault` (`false`), `defaultPresets` (`""`) | 全局默认是否开启；按宿主预设默认开启（每行一个 ID） |
| **三档路由** | `{plan,consult,review}{Model,Effort,Enabled}` | 三档模型 ID、思考强度与启停开关 |
| **子代理预算** | `defaultAllowSubagents` (`true`), `defaultMaxChildren` (`2`), `defaultMaxDepth` (`1`) | 默认是否允许子代理、并发数与递归深度 |
| **启动与打断** | `skipStartupQuestions` (`true`), `interruptOnUserMessage` (`true`) | 默认直接沿用配置开工；用户发新消息时中止运行中的 `agy` |
| **预检与仓库** | `preflightCommand` (`""`), `preflightTimeoutSeconds` (`180`), `allowRepoConfig` (`true`), `allowRepoPreflight` (`false`) | 本地预检命令与超时；是否读取 `.dsh-agy.json` 及是否信任仓库预检 |
| **送审安全与权限** | `redactSecrets` (`true`), `cliSandbox` (`false`), `cliPermissionDeny` (`false`), `cliTurbo` (`true`), `largeDiffMode` (`repo`) | 送审前密钥脱敏；官方沙箱 / 会话级权限拒绝规则 / Turbo 开关；大改动自动转仓库评审（默认）或严格裁剪 |
| **自适应快审** | `adaptiveReview` (`false`), `adaptiveDocsMaxLines` (`400`), `adaptiveTinyCode` (`false`), `adaptiveMaxLines` (`30`) | 纯文档与极小源码改动的降档评审策略 |
| **成本护栏** | `softCallLimit` (`0`), `softTokenLimit` (`0`) | 单任务调用次数与总 token（输入+输出+思考）软上限，`0` 为关闭 |
| **CLI 联动** | `command` (`""`), `allowedRoots` (`""`), `passAllowedRootsToCli` (`true`), `disableSlashCommands` (`true`) | 自定义 `agy` 路径、额外可读目录（`--add-dir`）与禁用斜杠展开 |
| **共享服务与只读 Agent** | `serverMode` (`standalone`), `planAgent` (`""`), `reviewAgent` (`""`) | 共享本地 CLI server 附着策略（standalone / attach / no-server）；规划档与审核档可选只读 `--agent` 名称，空则不传 |
| **团队项目与通知** | `project` (`""`), `remoteAgent` (`false`), `desktopNotifications` (`true`), `notificationThresholdSeconds` (`30`) | 可选 `--project` 与 `--remote-agent`（默认关；Workspace 账号需管理员在 gemini.admin.google.com 开启，旧 CLI 一次性安全回退）；隐藏窗口通知开关与长调用阈值（1–3600 秒） |

#### 2. `agy-planner`（Host 层，可在 `cordis.patch.yml` 调整）

| 字段 | 默认值 | 说明 |
|---|---|---|
| `command` | `agy` | 可执行文件名或绝对路径 |
| `timeoutSeconds` | `900` | 单次调用 `--print-timeout` 秒数（`0` 为不设限） |
| `reuseConversations` | `true` | 同任务内续接 `agy` 会话 |
| `maxConversationTurns` | `12` | 单条会话最大续接轮数，超出后自动换新 |
| `maxReviewRounds` | `3` | 连续评审失败上限，达到后停止自动重试并交由人工决定 |
| `diffMaxBytes` | `160000` | diff 直传预算（字节）；超预算时 `repo` 模式自动转单次仓库评审 |
| `maxPromptBytes` | Linux `120000` / macOS `500000` / Windows `26000` | argv 回退路径的提示词字节上限；走 stdin 时提升至 `1,000,000` |
| `useStdin` | `true` | 优先通过 stdin 传递提示词（避免命令行超长与进程表泄露），旧 CLI 自动回退 |
| `allowExternalCwd` | `false` | 是否允许 `cwd` 指向会话工作区之外 |
| `allowedRoots` | `[]` | 额外允许 `cwd` 访问的目录白名单 |
| `extraArgs` | `[]` | 透传给 `agy` 的额外参数 |
| `retries` | `1` | 瞬时网络/限流失败的重试次数 |
| `requireReview` | `true` | 设为 `false` 可关闭收尾审核拦截（`agy_review` 工具仍可手动调用） |

---

### 边界与限制

- **`agy` 看不到当前对话流**：提示词必须自包含（目标、路径、约束与验收标准），模糊简报只会换来模糊方案。
- **只读与目录边界**：`agy` 始终以 `--mode plan` 运行无法写文件；`cwd` 默认限制在会话工作区内（通过 `realpath` + `relative` 校验），越界需显式配置白名单。
- **收尾拦截是软引导**：未审拦截通过注入引导指令实现，用户在对话中明确要求跳过审核时，模型可说明后正常结束。
- **噪声与非 Git 限制**：`.idea/`、`.vscode/`、`node_modules/`、`dist/` 等构建与编辑器目录默认排除在 diff 之外；非 Git 目录的文件快照上限为 200 个文件、深度 6 层。
- **宿主权限保持独立**：本插件不修改 DSH profile 自身的沙箱与审批策略。
- **Headless CLI 边界**：`dsh-agy` 不读取 DSH Host 配置，使用静态只读参数（`--mode plan --dangerously-skip-permissions`）；API 模式仅检测官方凭据信号是否存在，实际 ADC / 账务与权限由 `agy` / Google 强制。可信仓库预检默认执行、`--no-preflight` 可关；Windows 上 `.cmd` / `.bat` 启动器暂未做 shell 解析。

---

### 文档、测试与贡献

- **文档索引**：[docs/README.md](docs/README.md)（当前文档与历史归档入口）
- **架构与实现细则**：[docs/DETAIL.md](docs/DETAIL.md)
- **英文文档**：[README.en.md](https://github.com/fuyu1993/dsh-agy-mode/blob/main/README.en.md) · [docs/DETAIL.en.md](https://github.com/fuyu1993/dsh-agy-mode/blob/main/docs/DETAIL.en.md)
- **验证基线**：[docs/VERIFICATION.md](docs/VERIFICATION.md)（历史记录见 [docs/archive/verification-history.md](docs/archive/verification-history.md)）
- **视觉与交互规范**：[docs/UI-DEEP-BLUE-WHALE.md](docs/UI-DEEP-BLUE-WHALE.md) · [docs/UI-UX-LEIBOX.md](docs/UI-UX-LEIBOX.md)
- **开发指南**：[docs/development.md](docs/development.md)（已完成版本归档于 [docs/archive/](docs/archive/)）
- **贡献与发布规范**：[CONTRIBUTING.md](CONTRIBUTING.md)（提交信息与 Release Notes 均须中英双语；许可证见 [LICENSE](LICENSE)）

常用开发与发布检查命令：

```bash
npm test                                    # 运行全部单元测试与契约守卫
npm run check:client                        # 校验客户端与服务端共享代码同步
npm run check:patch                         # 校验 cordis.patch.yml 结构与导出一致性
npm run preview:ui                          # 生成静态界面预览页
npm run release:check -- --notes notes.md   # 发布前预检（不实际发布）
npm run release       -- --notes notes.md   # 一体化发布（npm → git push → tag → GitHub Release → 校验）
```

---

<a id="english"></a>
## English

Standalone English version: [README.en.md](https://github.com/fuyu1993/dsh-agy-mode/blob/main/README.en.md) · [Architecture in English](https://github.com/fuyu1993/dsh-agy-mode/blob/main/docs/DETAIL.en.md)

### Contents

- [Core Design Goals](#core-design-goals)
- [Installation & Compatibility](#installation--compatibility)
- [Cross-Mode Architecture & Zero Intrusion](#cross-mode-architecture--zero-intrusion)
- [Core Features](#core-features)
  - [Five Built-In Tools & Two Enforced Guardrails](#five-built-in-tools--two-enforced-guardrails)
  - [Objective, Enforced Quality Gate](#objective-enforced-quality-gate)
  - [Three-Tier Routing, Scenes & Cost Guardrails](#three-tier-routing-scenes--cost-guardrails)
  - [Repository-Level Review Policy (`.dsh-agy.json`)](#repository-level-review-policy-dsh-agyjson)
  - [Durable Task State](#durable-task-state)
  - [Headless CLI & Compliant CI Dual Track (ECO-01)](#headless-cli--compliant-ci-dual-track-eco-01)
  - [Monorepo Layered Policy Inheritance (ECO-02)](#monorepo-layered-policy-inheritance-eco-02)
  - [Plan-Driven DAG Orchestration & Compatibility Cleanup (ORC-01 / ENG-04)](#plan-driven-dag-orchestration--compatibility-cleanup-orc-01--eng-04)
- [Entry Points & Orchestration Panel](#entry-points--orchestration-panel)
  - [Three Unified Configuration Entry Points](#three-unified-configuration-entry-points)
  - [Right-Sidebar Orchestration Panel](#right-sidebar-orchestration-panel)
  - [SSE Push & Desktop Notifications (UX-03 / UX-04)](#sse-push--desktop-notifications-ux-03--ux-04)
  - [Visual System: Deep Blue Whale (Follows Host Light/Dark)](#visual-system-deep-blue-whale-follows-host-lightdark)
- [Configuration Reference](#configuration-reference)
- [Boundaries & Limitations](#boundaries--limitations)
- [Documentation, Testing & Contributing](#documentation-testing--contributing)

---

### Core Design Goals

`dsh-agy-mode` adds a preset-independent planning, review, and quality sign-off layer to DeepSeek Harness (DSH), built around five design goals:

1. **Separation of Judgement and Execution**: The local `agy` CLI always runs read-only (`--mode plan`) to inspect the workspace, write plans, answer quick questions, and deliver structured reviews. All edits, commands, tests, and commits remain strictly inside the DSH host mode.
2. **Cross-Mode Overlay with Zero Intrusion When Off**: Mounted at the Host/profile layer, the plugin works on top of **Standard, PTC, Creator, Minimal, or any custom preset** without overriding the host's persona or tools. Inactive sessions receive zero prompt injection, zero turn/subagent interception, zero extra git/fs sampling, and have all `agy_*` tools hidden.
3. **Plugin-Enforced Quality Gate**: Before work is delivered, `agy_review` evaluates changes against a JSON Schema contract. Any `blocker` or `major` finding keeps the gate shut and blocks turn completion until a follow-up review passes; the model has no tool to bypass the gate on its own.
4. **Cost Control & Context Reuse**: Separate `plan`, `consult`, and `review` tiers let you balance quality and spend. Follow-ups in the same task reuse the `agy` conversation (`--conversation`) to avoid cold re-reads, while diff-first delivery, local preflight checks, optional adaptive review, and soft spend limits prevent runaway costs.
5. **Observable, Human-in-the-Loop Workflow**: A status capsule, quick-config modal, `/agy` slash command, zero-quota CLI doctor, and a right-sidebar **Orchestration Panel** expose the full collaboration state, paired with four **user-only** manual controls (interrupt, reset conversation, accept & bypass stalled gate, reset review rounds).

```text
┌─ You (editable anytime: agy capsule / `/agy` / Quick Dialog / Plugin Page) ─┐
│  Per-session toggle · 3-tier models & effort · Subagent budget · Policies   │
└────────────────────────────────────┬────────────────────────────────────────┘
                                     ▼
        Any Host Preset (Standard / PTC / Creator / Minimal / Custom)
           │
           ├─ Active: agy_consult (read-only plan) ─► DSH executes & tests ─► agy_review (gate) ─► Report
           │                                                                      │
           │                                                       blocker/major? Fix & re-review
           │
           └─ Off: Zero prompt injection · Zero hooks · Zero sampling · `agy_*` tools hidden
```

---

### Installation & Compatibility

#### Prerequisites

- Node.js `>=22.19.0`
- Local Antigravity CLI installed and authenticated (`agy --version` succeeds and `agy models` lists available models)
- Supported DSH version range (`engines.dsh`): `>=0.2.3-alpha.3 <0.5.0-0`

#### Install

```bash
# Install from npm (recommended: enables the Version column & in-app upgrades in DSH)
dsh plugin --profile <your-profile> add dsh-agy-mode

# Or install from GitHub (no Version column; upgrade by reinstalling)
dsh plugin --profile <your-profile> add github:fuyu1993/dsh-agy-mode

# Or clone and install locally
git clone https://github.com/fuyu1993/dsh-agy-mode.git
dsh plugin --profile <your-profile> add /absolute/path/to/dsh-agy-mode
```

Restart DSH once after installation. The plugin no longer adds a separate Agent preset to the mode picker—open any host preset session and toggle collaboration via the `agy` capsule or `/agy`.

---

### Cross-Mode Architecture & Zero Intrusion

`cordis.patch.yml` mounts two Host-level rows without mirroring or modifying any built-in preset:

- `agy-planner-config` (`dsh-agy-mode`): Host configuration row holding `volatile` settings (models, efforts, delegation budgets, review policies, activation defaults) that take effect on the very next `agy` call without restarting.
- `agy-planner` (`dsh-agy-mode/planner`): Host planner runtime providing the five `agy_*` tools, review gate, delegation guard, dynamic system-prompt context, and per-session tool hiding.

#### Activation Precedence

Activation is orthogonal to the Agent preset and resolved by one source of truth (`resolveSessionActive`) in descending priority:

1. **Explicit per-session toggle**: Switched on/off via the capsule, quick dialog, or `/agy` (persisted across restarts; subagents inherit the task root).
2. **Per-preset defaults (`defaultPresets`)**: Optional allow-list of host preset IDs (e.g. `standard`, `ptc`) that start active automatically.
3. **Global default (`enabledByDefault`)**: Defaults to `false`, leaving regular sessions untouched.

Switching host presets mid-session (e.g. Standard → PTC) preserves activation state, route overrides, delegation budgets, and quality-gate history.

| Dimension | Host Preset Alone | With Antigravity Collaboration Active |
|---|---|---|
| Technical judgement | Host persona & workflow | External judgement via `agy_consult` / `agy_review` without overriding host persona |
| Edits, shell, tests, commits | Host tools | Unchanged (`agy` is always read-only `--mode plan`) |
| Quality sign-off | Host self-assessment | Structured `agy_review` verdict enforced by the plugin |
| Closing without review | Allowed | Intercepted with review guidance (configurable) |
| Subagent budget | Host defaults | Hard-enforced on host presets with delegation tools; silent when none exist |
| Non-code / no-diff work | Normal output | Gate stays clean; `agy_consult` and visual `screenshots`/`artifacts` review remain available |
| When turned off | Normal usage | Zero injection, zero interception, zero extra processes, `agy_*` tools hidden |

---

### Core Features

#### Five Built-In Tools & Two Enforced Guardrails

When active, the root agent gains five tools (hidden via scoped tool restriction when off, or rejected by guard on older hosts). Subagents never see these tools and any call is refused; they only execute assigned work and hand results back to the root agent for unified planning and review:

| Tool | Purpose |
|---|---|
| `agy_consult` | Runs one read-only `agy` turn: `mode: plan` (default, plan tier) for implementation plans, `mode: quick` (consult tier) for cheap lookups, `mode: review` (review tier) for prose critique; with `structured: true` a plan turn returns schema-enforced `steps[]` / `acceptance[]` / `risks[]`. |
| `agy_review` | Quality gate: collects the real working-tree diff (including untracked files and in-task commits; bounded file snapshot for non-Git directories) and returns a structured `verdict` with severity-ranked findings. Supports optional `disputes: [{ findingId, reason }]` (one dispute per finding; withdrawn findings no longer block, upheld ones keep the gate closed), optional `profile` for specialised review, and returns `acceptance` statuses for the latest structured plan (`unmet` counts as major). Supports optional `screenshots` / `artifacts` for visual inspection. |
| `agy_models` | Lists model IDs supported by the local `agy` CLI, available reasoning efforts, and current effective routes. |
| `agy_routes` | Records per-task `agy` model and effort overrides for subsequent root-agent calls; subagents may not call `agy_*` tools and remain governed by the delegation budget. |
| `agy_delegation_budget` | Records per-task subagent rules (allow/deny, max concurrency, max recursion depth); falls back to plugin defaults when unset. |

Two guardrails are enforced only when collaboration is active:

1. **Quality Gate (`agy_review`)**: Turns that mutate workspace files (read-only shell commands are excluded via workspace fingerprinting) cannot finish cleanly until `agy_review` passes; a `fail` verdict keeps the gate closed.
2. **Subagent Budget**: Every delegation call is checked in real time against active child count and caller depth, without false positives on presets lacking subagent tools.

#### Objective, Enforced Quality Gate

- **Structured Verdicts**: `agy_review` uses `--json-schema` to enforce `{ verdict, summary, findings: [{ severity, file?, line?, problem, fix? }] }`, evaluated strictly by the plugin:
  - Any `blocker` or `major` → `fail` (gate stays locked; an empty `fail` is treated as one major finding);
  - Only `minor` / `nit` → `pass with notes` (deliverable, with caveats reported to the user);
  - Missing structured output results in an explicit tool error rather than guessing a pass.
- **Diff-First by Default**: `scope: "diff"` (default) sends the real working-tree diff directly in the prompt—ground truth at roughly the same token cost as letting `agy` explore blindly. Use `scope: "repo"` when cross-file caller tracing is needed.
- **Local Preflight (`preflightCommand`)**: Optionally runs a local verification command (e.g. `pnpm test`) before invoking `agy`. Non-zero exit or timeout (default 180s) returns the log tail immediately **without invoking `agy` or spending quota**; passing runs attach trusted verification evidence to the review prompt.
- **Pre-Review Secret Redaction (`redactSecrets`, on by default)**: Diff, non-Git snapshot, `artifacts`, and review context text are scanned for private-key blocks, AWS / GCP / GitHub / OpenAI tokens, JWTs, and high-entropy `KEY=` / `SECRET=` assignments, replaced with `[REDACTED:<TYPE>]`. Sensitive filenames (`.env*`, `*.pem`, `id_rsa*`, etc.) stay out of the diff with only their paths reported; the prompt says how many occurrences were redacted and instructs `agy` to treat exposed secrets as blockers, while the panel and review record show the redaction count. `.dsh-agy.json` `redactionPatterns` can only append rules and cannot disable built-ins.
- **Hardened Preflight (`preflightCommand`)**: Preflight subprocesses get only a minimal environment allowlist (`PATH`, `HOME`, toolchain variables; token-like variables are dropped) and head+tail bounded output with a truncation marker. Repository-sourced preflight commands must be confirmed once in the panel by command hash (repo path + command) and require re-confirmation when the command changes. Output is parsed for `node --test` TAP, Jest / Vitest, pytest, and `go test` pass / fail / skip / coverage summaries, shown in the prompt, tool result, and panel.
- **Official Permission-Engine Hardening**: `cliSandbox` adds official `--sandbox` plus a one-shot `--settings '{"enableTerminalSandbox":true}'`; `cliPermissionDeny` injects session-scoped `permissions.deny` read-only rules in the same one-shot `--settings`; `cliTurbo` controls `--dangerously-skip-permissions` with a diagnostic when managed Workspace policy refuses Turbo. Older CLIs that reject `--sandbox` / `--settings` fall back once per capability; `extraArgs` rejects writable `--mode` overrides, undocumented internal flags, and safety-policy conflicts.
- **Auto Repo Review for Large Diffs (default)**: Under `largeDiffMode: 'repo'`, diffs within `diffMaxBytes` (default 160000 bytes) are sent directly; over-budget diffs automatically switch to a single `scope: "repo"` review with the change manifest, `git diff --stat`, commit list, redaction warnings, and all available context, letting `agy` read the checkout on demand. It is still one call with the same structured verdict and quality gate. `'strict'` preserves `V1.1.1-FIX-05` clipping and the `PARTIAL REVIEW` gate lock when files are omitted.
- **Review Report Export**: The panel review section and `agy_review` tool card offer **Copy as Markdown** and **Export JSON**. Markdown is PR-ready; JSON carries `schemaVersion: 1` with verdict, summary, findings (`file:line`), preflight evidence, round, model, effort, cost, and redaction count.
- **Finding Disputes & False-Positive Loop (REV-03)**: `agy_review` accepts `disputes: [{ findingId, reason }]`; each finding may be disputed once. `agy` rules withdraw or uphold per item — withdrawn findings move to a separate list and stop blocking, unruled disputes stay upheld (fail-closed). Each finding row has a user-only false-positive button whose statistics survive restarts; repeated reports (≥ 2) suggest a rubric rule that is written to `.dsh-agy.json` only after an inline confirmation (`confirm: true`).
- **Structured Plans & Acceptance (REV-04)**: `agy_consult` with `structured: true` returns schema-validated `steps[]` / `acceptance[]` / `risks[]`; the panel can sync plan steps to DSH todos. `agy_review` includes the latest plan's acceptance criteria and returns `met / unmet / uncovered` per criterion; `unmet` counts as a major finding and keeps the gate closed, and the panel shows acceptance progress.
- **Specialised Review Profiles & Rubric Templates (REV-06)**: Four built-in profiles — `security`, `performance`, `accessibility`, `api-compatibility` — can be selected with `agy_review`'s `profile` argument or the repository `.dsh-agy.json` default; their focus and rubric are injected into the review prompt. Copy-ready language/framework templates live in `docs/rubrics/` (Node, Python, Go, frontend).
- **Review Text Roundtrip, Draft Insertion & Accessibility (REV-08 / UX-02 / UX-05)**: `renderReview → parseReviewText` preserves multi-line problem/fix text, spaced paths and `:line`; finding rows can insert a draft through the host input API without submitting; the quick dialog and policy forms now wire labels, `aria-describedby`, `role="alert"` / `role="status"` and the full keyboard path.
- **Configuration Feedback & Source Precedence (UX-06)**: `refreshModels` returns `{ refreshed, count | reason }` without touching the catalog/timestamp on failure and shows the reason in the UI; `POST /config` returns 404 `session-not-found` for an unknown `sessionId` when the host exposes `sessions.get`; Host-row method values win verbatim and only missing methods fall back per method, with preflight layered Host command/timeout > trusted repo preflight > legacy config.
- **Shared Local Server & Read-Only Custom Agents (v1.6.0 PERF-01/02)**: `serverMode` supports `standalone` (default), `attach` (passes `--server` to attach to a running shared local CLI server, falling back safely to standalone for that call when the server is absent or an older CLI rejects the flag), and `no-server` (explicit `--no-server`, with a one-time fallback for older CLIs); sharing remains local single-user only. `planAgent` / `reviewAgent` pass `--agent <name>` for plan and review tiers respectively, falling back once and remembering unavailable names; `extraArgs` rejects `--agent` / `--server` / `--no-server`. Two read-only templates ship under `.agents/agents/dsh-readonly-planner` and `.agents/agents/dsh-diff-reviewer`; the settings page can probe `agy agents` and explicitly export them into the current repository's `.agents/agents/`, never writing to the user's home directory. The stage-2 persistent `--input-format stream-json` session is deferred.
- **Account Quota, Conversation Hygiene & Observability (v1.6.0 PERF-03/04/05, OBS-02/03)**: The diagnostics section adds **Account quota** (calls `agy usage --json` only on click; personal accounts show 5-hour / weekly windows, while Workspace / Team accounts show only informational Team Quota / Workspace AI Credits summaries without a consumer 5-hour countdown and never surface `one.google.com/ai/credits` or `/credits` purchase links; low quota merely suggests switching to the Frugal scene manually), **Conversation hygiene** (calls `agy conversations list` only on click, shows plugin-created conversation count and disk usage, and cleans/compacts only conversation IDs recorded in the plugin state file — user conversations are untouched and later calls cold-start), and a **30-day quality trend** (first-round pass rate, average review rounds, stalls, manual accepts, finding severity mix, average cost per task; pure CSS bars; additive state-store counters survive restarts). Exact call/review metadata persists in a separate `${stateFile}.history/` directory (≤ 40 calls, ≤ 24 reviews per task, 30-day retention, ≤ 200 task roots), so restarts keep precise `model` / `effort` / `ms` / `tokens` / `adaptive` / `preflight` metadata. Orchestration snapshot GET now caches by input signature and reuses serialized bytes, ETag and 304 responses (1200+ event benchmark: ~20ms first, ~2.5ms cached polls). New manual routes: `POST /api/agy-mode/usage`, `POST /api/agy-mode/conversations`, `POST /api/agy-mode/agents`.
- **Incremental Re-Review & Round Cap**: Follow-up reviews include previous findings so `agy` focuses on verification; concurrent workspace edits during a review invalidate a `pass`; hitting `maxReviewRounds` (default 3) stops automatic loops and hands the decision to you.

#### Three-Tier Routing, Scenes & Cost Guardrails

Three independent tiers separate deep reasoning from quick lookups and update live without restarts:

| Tier | Used By | Built-In Default (Model / Effort) |
|---|---|---|
| `plan` | `agy_consult` (default) | `gemini-4-hydrogen` / `high` |
| `consult` | `agy_consult` (`mode: quick`) | `gemini-3.8-flash` / `low` |
| `review` | `agy_review`, `agy_consult` (`mode: review`) | `gemini-4-hydrogen` / `high` |

- **Reasoning Efforts**: Supports `none`, `low`, `medium`, `high`, `xhigh`, and `max`. When a model ID already carries an effort suffix (e.g. `gemini-4-hydrogen-high`), the plugin omits `--effort` automatically to prevent CLI conflicts.
- **Account-Aware One-Click Scenes**: Dynamically resolved against your `agy models` catalog so Starter/Free accounts never select unentitled flagship models (updates models and efforts only; never re-enables manually disabled tiers):

| Scene | Plan | Consult | Review |
|---|---|---|---|
| **Frugal** | `gemini-3.8-flash` / `medium` | `gemini-3.8-flash` / `none` | `gemini-3.8-flash` / `medium` |
| **Balanced** | `gemini-4-carbon` (fallback `gemini-4-hydrogen`) / `high` | `gemini-3.8-flash` / `low` | `gemini-4-carbon` (fallback `gemini-4-hydrogen`) / `high` |
| **Strict** | `gemini-4-neon` (fallback `carbon` → `hydrogen`) / `xhigh` | `gemini-4-carbon` (fallback `hydrogen`) / `medium` | `gemini-4-neon` (fallback `carbon` → `hydrogen`) / `xhigh` |

- **Conversation Reuse & Net Usage**: `plan`, `consult`, and `review` share one `agy` conversation per task (up to `maxConversationTurns: 12`), tracking per-call net token increments via high-water marks and reporting cache hit rate as `cache_read / (input + cache_read)`.
- **Adaptive Fast Review (Opt-In)**: Enabling `adaptiveReview` routes first-round, unclipped, attachment-free **docs-only** changes (default ≤ 400 lines, ≤ 20 files) to the `consult` tier using the exact same JSON Schema and gate. Tiny source-code downgrades require explicitly enabling `adaptiveTinyCode` (default ≤ 30 lines, ≤ 3 files).
- **Soft Cost Guardrails**: `softCallLimit` and `softTokenLimit` (counting `input + output + thinking`) highlight warnings in tool results and the orchestration panel without blocking work; the plugin page tracks today's and 7-day cumulative usage.

#### Repository-Level Review Policy (`.dsh-agy.json`)

Place `.dsh-agy.json` in the repository root to version team review rules alongside your code:

```json
{
  "profile": "security",
  "rubric": ["Do not commit temporary debug flags", "Public API changes require migration notes"],
  "focus": ["security", "error handling"],
  "ignoreGlobs": ["vendor/**", "fixtures/**"],
  "downweightGlobs": ["**/*.generated.ts"],
  "preflightCommand": "pnpm test",
  "redactionPatterns": ["CORP-[0-9]{6}"]
}
```

`profile` is an optional built-in review profile (`security`, `performance`, `accessibility`, `api-compatibility`); `docs/rubrics/` contains copy-ready Node, Python, Go and frontend templates.

Monorepo packages can add their own `.dsh-agy.json`; layers overlay from repository root to leaf and are trusted independently against the baseline—see [Monorepo Layered Policy Inheritance](#monorepo-layered-policy-inheritance-eco-02).

Security is **fail-closed**:
- If any `.dsh-agy.json` layer was modified in the current task (or no trusted task baseline exists), only that layer's preflight, ignore, downweight, rubric and focus rules are **disabled**, with a warning in the review prompt and UI; trusted other layers remain active.
- `preflightCommand` executes only when `allowRepoPreflight` is explicitly enabled on the plugin page, the file is untampered, and the user has confirmed that command hash in the panel; changing the command requires confirmation again.
- `redactionPatterns` only **appends** to built-in redaction (up to 16 patterns of 160 chars, unsafe/invalid regexes rejected); `redactSecrets` in the repo file is ignored so built-ins cannot be disabled.
- `allowedRoots` inside `.dsh-agy.json` is **always ignored** so a repository file cannot widen read access outside the workspace sandbox.

#### Durable Task State

Task state persists to `$DSH_HOME/agy-mode-state.json` using atomic read-merge-write (safe across multiple DSH windows, bounded to 200 task roots, 400 baselines, and 30 days of usage stats):

- **Survives restarts**: `agy` conversation ID & turn counts, task baseline `HEAD`, cumulative spend & daily stats, 30-day quality-trend counters (first-round pass rate / average rounds / stalls / manual accepts / severity mix / average cost per task), per-session route/budget/activation overrides, and durable quality-gate state (dirty dirs, unresolved findings, rounds, stalled state, and manual bypass reason); precise call/review metadata is kept separately under `${stateFile}.history/`.
- **Transient**: In-flight calls and non-Git file snapshots. Deleting the file performs a clean reset.

#### Headless CLI & Compliant CI Dual Track (ECO-01)

The package ships an executable `bin/dsh-agy` (npm `bin`: `dsh-agy`) that runs without the DSH runtime and reuses the same diff collection, repository policy/redaction, preflight, review schema, verdict and rendering modules:

```bash
# Local personal mode (uses the signed-in agy on this machine; one person, one machine)
dsh-agy review --base origin/main --format text

# Four output formats: text / json / sarif / github
dsh-agy review --base origin/main --format sarif > review.sarif

# CI/team automation mode (official API/GCP billing)
GEMINI_API_KEY=... dsh-agy review --base origin/main --auth-mode api --format github
```

- **Dual auth tracks and compliance guard**: `CI=1|true|yes` or `--auth-mode api` selects API billing; every call passes a one-shot `--settings '{"modelProvider":"gemini"}'`. Only the presence of official credential environment variables is checked (`GEMINI_API_KEY` / `GOOGLE_API_KEY` / `VERTEX_API_KEY`, `GOOGLE_CLOUD_PROJECT` / `GCLOUD_PROJECT` / `CLOUDSDK_CORE_PROJECT`, `GOOGLE_APPLICATION_CREDENTIALS`); values and local OAuth files are never read or printed. Under `CI=true`, missing compliant credentials or an explicit `--auth-mode local` produces a clear warning and exits `3`—it never falls back to personal OAuth. The official Google Antigravity Python SDK / Gemini API can serve as a separate OAuth-free runner path; the plugin itself never ships a raw model proxy.
- **Consistent verdicts and large diffs**: defaults to `largeDiffMode: repo` with an 8 MB collection ceiling; when the diff exceeds 160000 units, collection was clipped, or untracked files were omitted, it automatically switches to one `scope: "repo"` review (manifest, `git diff --stat`, commits and context; not partial; can pass and exit 0). `--large-diff-mode strict` or `DSH_AGY_LARGE_DIFF_MODE=strict` keeps strict clipping and the `PARTIAL REVIEW` lock.
- **Preflight and redaction**: built-in SEC-01 redaction and sensitive-file omission are always enabled (repository `redactionPatterns` only append). By default the trusted, merged repository `preflightCommand` runs with a minimal environment and bounded head/tail output, failing before `agy` starts; `--no-preflight` disables it. The DSH runtime keeps its `allowRepoPreflight` switch and one-time command confirmation.
- **Outputs and exit codes**: `text`; `json` (`schemaVersion: 1`, stable fields); `sarif` (SARIF 2.1.0 with driver / rules / results / level / file URI / line / fingerprint, consumable by GitHub Code Scanning); `github` (properly escaped Actions workflow commands). stdout carries only the selected format; warnings go to stderr. Exit codes: `0` pass or no changes, `1` failed review / preflight / execution or parse error, `2` usage error, `3` auth/compliance refusal.
- **Pre-push example**: in `.git/hooks/pre-push` or a team hook run `npx --no-install dsh-agy review --base origin/main --format text` to reach the same decision as DSH `agy_review`.

#### Monorepo Layered Policy Inheritance (ECO-02)

Both the repository root and package directories (e.g. `packages/web/.dsh-agy.json`) may contain `.dsh-agy.json`. A review reads and overlays layers from repository root down the path:

- `rubric` / `focus` / `redactionPatterns` append root → leaf, deduplicate, and obey the original count/length caps;
- nested `ignoreGlobs` / `downweightGlobs` are scoped to the package directory and reject absolute paths, `..` traversal, `!` negation, control characters and Windows drive / UNC / backslash escapes; root globs keep their historical repository-relative syntax;
- `profile` and `preflightCommand` take the deepest trusted explicit value, otherwise inherit upward;
- trust remains a per-layer baseline blob comparison: changing a package config degrades and warns for that layer only without discarding trusted ancestors or siblings; invalid, oversized, symlinked or gitignored-new configs also affect only themselves. At most 32 layers are read; beyond that the root and deepest layers are kept with a warning. The DSH runtime and `dsh-agy review` share the same merge/trust implementation in `review-core.js`.

#### Plan-Driven DAG Orchestration & Compatibility Cleanup (ORC-01 / ENG-04)

- **Structured plan DAG (ORC-01)**: `agy_consult` with `structured: true` may return optional `dependsOn` on plan steps (omitted = depend on the previous step; explicit `[]` = an independent parallel root) and `files` (the step's file/directory scope). The plugin builds and validates a DAG (at most 40 steps; duplicate ids, unknown dependencies, self-dependencies and cycles are rejected) and renders layers, steps, subagents and segmented-review status in the panel's Plan & Progress section. After the user clicks **Start DAG orchestration**, the runtime dispatches subagents in parallel through DSH `subagents.startActivation`, bounded by the task's delegation budget (`maxChildren` / `maxDepth`), using `delivery: 'caller'` so no extra root notices are injected.
- **Segmented and integration reviews**: after each subagent completes, the plugin filters the collected diff to that step's `files` scope and runs a segmented review that does not settle the gate directly; the result is stored on the DAG node. Once every step passes, one integration review focuses on cross-step interfaces, conflicts and overall acceptance criteria, then settles through the normal quality gate. A failed step or failed segmented review blocks its downstream nodes and skips the integration review. The root agent receives a completion notice with the summary.
- **Cost guard**: node, segmented-review and integration-review token usage are recorded and compared with the serial baseline of nodes + integration review. A ratio `≤ 1.2x` is marked within target; higher ratios show a warning in the DAG view rather than failing silently. The panel keeps each step's subagent/review state, integration review and cost ratio available for review.
- **Compatibility cleanup (ENG-04)**: v1.8.0 removes the `diffMaxChars` / `maxPromptChars` legacy aliases, historical forwarding exports from `index.js` and `orchestration-http.js`, compatibility reads for `secondOpinion` / `secondOpinionModel` and `largeDiffMode: 'chunked'`, and the `agentPreset: 'agy'` `legacy-preset` auto-activation/runtime bridge. `index.js` exports only the Cordis plugin contract (`name` / `inject` / `apply`). Legacy configuration emits a one-time migration notice on first mount (`onMigration` / log, the `migration` summary in `GET /api/agy-mode/config`, and `migration` in the doctor report): rename `diffMaxChars` to `diffMaxBytes` and `maxPromptChars` to `maxPromptBytes`, use `largeDiffMode` `repo` or `strict`, and remove deprecated fields. Historical `agy` preset sessions no longer auto-activate; enable them explicitly with the capsule / `/agy` or configure host-preset defaults.

---

### Entry Points & Orchestration Panel

#### Three Unified Configuration Entry Points

All entry points read and write the same Host route (`GET/POST /api/agy-mode/config`) and apply immediately on the next `agy` call:

1. **`agy` Capsule (Home & Session Header)**:
   - Subtle muted `agy · off` pill when inactive—one click enables collaboration for the session;
   - When active, opens a lightweight popover (status legend, session switch, 3 scenes, quick shortcuts to full config & orchestration panel);
   - Up to three independent status dots appear on the left in fixed order (**Blue → Green → Orange**):

   | Dot | Meaning | When Shown |
   |---|---|---|
   | **Blue** | Session override | Custom routes or delegation budget saved for this session (simply toggling on does not show it) |
   | **Green (pulsing)** | Running | An `agy_consult` or `agy_review` call is in progress |
   | **Orange** | Gate needs attention | Gate is `dirty`, `fail`, `stalled`, `stale`, `reviewing`, or has unresolved findings |

2. **`/agy` Slash Command**: Available in every mode, grouped into Toggle, Scenes, Tier Models, Subagents, and Diagnostics/Config.
3. **Quick Config Dialog & Plugin Settings Page (`Plugins → dsh-agy-mode`)**:
   - The quick dialog lets you explicitly pick save scope (**This session** vs **Global default**), preview exact field diffs, and confirms before discarding unsaved edits.
   - The settings page organizes controls into a 3-tile status overview, a unified 3-tier model/effort matrix (searchable local catalog + 6-step segmented effort bar), collaboration behavior, review/security policies, cumulative usage grid, and a **zero-quota CLI Doctor** (checks executable path, version, login, CLI capability matrix, safety posture, and local server status).

#### Right-Sidebar Orchestration Panel

Open via `◈ Orchestration` in the session header, `/agy`, or the plugin page. Responsive across narrow sidebars and wide two-column layouts, with the header labeling the active host combination (e.g. `Standard + agy`, `PTC + agy`):

| Tab | Contents |
|---|---|
| **Summary** (default) | **Quality Gate** (status, round count, per-directory / per-file summary, `.dsh-agy.json` trust status, false-positive stats / rubric suggestions and manual controls), **Review** (latest verdict, profile badge, severity filters & full-text search, copyable fixes and insert-draft, `new / persisted / resolved` finding evolution, dispute upheld / withdrawn, acceptance progress), **Plan & Progress** (DSH todo progress bar + up to 5 saved `agy` plan versions, structured steps / acceptance / risks and Sync to todos, with a Preview / Markdown switch). |
| **Process** | Task token usage, live streaming activity (`step_update` parsed incrementally from stdout), **agy Calls** (filterable by errors, expandable raw CLI diagnostics), and **Turn Steps** (tagged planner vs executor). |
| **Config** | Effective **Seats** across all three tiers with override source (click to open quick config) and active **Subagent Budget** with live child count. |

`agy` plans and inline `agy_consult` / `agy_review` tool card answers support a **Markdown Preview / Markdown switch**: preview safely renders headings, paragraphs, emphasis, inline code, lists, quotes, fenced code, tables and links (raw HTML from model output is never executed), and `file://` links open through the host file opener when available; structured review raw output keeps the same switch inside its folded details area.

Four **user-only** manual controls (never exposed as tools, unreachable by the model):

Finding false-positive reports, rubric adoption (inline second confirmation) and Sync to todos are also user-click-only.
- **Abort running agy**: Immediately kills all active `agy` subprocesses for the task (also available directly on running tool cards).
- **Reset agy conversation**: Drops the resumed conversation so the next call starts fresh.
- **Accept & bypass**: Appears only when the gate is `stalled` after hitting the round cap; requires a reason and confirmation (future real edits re-dirty the gate).
- **Reset rounds & continue fixing**: Keeps unresolved findings, resets the round counter, and starts a fresh review cycle.

#### SSE Push & Desktop Notifications (UX-03 / UX-04)

- **Orchestration snapshot SSE**: a live SSE channel is available at `GET /api/agy-mode/orchestration?sessionId=...&stream=1` (also `Accept: text/event-stream`). It reuses the existing snapshot cache, input signature and serialized bytes; only a changed revision pushes a `snapshot` event, alongside `ready` and heartbeat comments. Slow consumers are cut off after a backpressure deadline, and request/response close plus Host lifecycle clean up timers and sockets. The browser prefers EventSource and stops regular polling once open; 404 / 405 / 403 / 503, network errors, unsupported transports, or no first ready/snapshot within 8 seconds fall back to the existing 2s / 6s polling with `sinceRev` 304.
- **Desktop notifications**: the settings page adds an enable switch (default on) and long-call threshold (default 30 seconds, range 1–3600). Only while the window is hidden, one system notification fires when a long `agy` call completes or the quality gate enters `stalled`; a Host notification service is preferred, otherwise the browser Notification API is used. The same call or stopped state is deduplicated; visible windows never notify, and denied or unsupported permissions are skipped silently. When enabled with `default` permission, the settings page shows an **Allow desktop notifications** button; permission is requested only from that click or an explicit switch-on gesture. Notifications carry generic title/body text only—never prompts, models, file paths or credentials.

#### Visual System: Deep Blue Whale (Follows Host Light/Dark)

All browser UI surfaces share the unified **Deep Blue Whale** visual language, aligned with DSH's native light and dark palettes via CSS `light-dark()` tokens in `:root`. Light and dark appearance automatically follows the host `color-scheme` with no separate theme switcher. See [docs/UI-DEEP-BLUE-WHALE.md](docs/UI-DEEP-BLUE-WHALE.md) and [docs/UI-UX-LEIBOX.md](docs/UI-UX-LEIBOX.md) for the full design spec.

Preview every UI surface locally without running DSH (supports light/dark host simulation and 280 / 320 / 380 / 1024 px widths):

```bash
npm run preview:ui
open review/ui-preview/index.html
```

---

### Configuration Reference

Effective precedence (highest first): **Per-call arguments > Per-task `agy_routes` / `agy_delegation_budget` > Plugin Page `agy-planner-config` > Built-in defaults**.

The reader methods on `agy-planner-config` (`preflight` / `repo` / `reviewPolicy` / `cli` / `safety` / `guardrails` / `largeDiffMode` / `redaction` / `serverMode` / `agents` / `project` / `remoteAgent` / `notifications`) are the sole source for those policy blocks: when the Host row exposes a method its value is used verbatim, never mixed with legacy `agy-planner` row config; legacy values are consulted only per missing method. `allowedRoots` remains the additive union of Host and legacy roots.

#### 1. `agy-planner-config` (Host Row, Live-Editable in Plugins Page)

| Group | Keys & Defaults | Description |
|---|---|---|
| **Activation** | `enabledByDefault` (`false`), `defaultPresets` (`""`) | Global auto-enable switch; newline-separated host preset IDs enabled by default |
| **Three Tiers** | `{plan,consult,review}{Model,Effort,Enabled}` | Model ID, reasoning effort, and enable toggle per tier |
| **Subagents** | `defaultAllowSubagents` (`true`), `defaultMaxChildren` (`2`), `defaultMaxDepth` (`1`) | Default delegation toggle, concurrency cap, and max recursion depth |
| **Behavior** | `skipStartupQuestions` (`true`), `interruptOnUserMessage` (`true`) | Start immediately with saved defaults; abort in-flight `agy` on new user messages |
| **Preflight & Repo** | `preflightCommand` (`""`), `preflightTimeoutSeconds` (`180`), `allowRepoConfig` (`true`), `allowRepoPreflight` (`false`) | Local preflight command & timeout; `.dsh-agy.json` loading and repo preflight trust switch |
| **Safety & Permissions** | `redactSecrets` (`true`), `cliSandbox` (`false`), `cliPermissionDeny` (`false`), `cliTurbo` (`true`), `largeDiffMode` (`repo`) | Pre-review secret redaction; official sandbox / session deny rules / Turbo switch; auto repo review (default) or strict clipping |
| **Adaptive Review** | `adaptiveReview` (`false`), `adaptiveDocsMaxLines` (`400`), `adaptiveTinyCode` (`false`), `adaptiveMaxLines` (`30`) | Opt-in fast-tier routing for bounded docs-only or tiny source diffs |
| **Cost Guardrails** | `softCallLimit` (`0`), `softTokenLimit` (`0`) | Per-task call and total token (`input + output + thinking`) soft warning limits (`0` = off) |
| **CLI Integration** | `command` (`""`), `allowedRoots` (`""`), `passAllowedRootsToCli` (`true`), `disableSlashCommands` (`true`) | Custom `agy` binary path, extra read roots (`--add-dir`), and slash-command suppression |
| **Shared Server & Read-Only Agents** | `serverMode` (`standalone`), `planAgent` (`""`), `reviewAgent` (`""`) | Shared local CLI server attachment (`standalone` / `attach` / `no-server`); optional read-only `--agent` names for plan and review tiers (empty = no flag) |
| **Team Project & Notifications** | `project` (`""`), `remoteAgent` (`false`), `desktopNotifications` (`true`), `notificationThresholdSeconds` (`30`) | Optional `--project` and `--remote-agent` (off by default; Google Workspace needs an administrator at gemini.admin.google.com, older CLIs fall back safely once); hidden-window notification switch and long-call threshold (1–3600 seconds) |

#### 2. `agy-planner` (Host Row, Configurable in `cordis.patch.yml`)

| Key | Default | Description |
|---|---|---|
| `command` | `agy` | Executable name (via PATH) or validated absolute path |
| `timeoutSeconds` | `900` | Per-call `--print-timeout` in seconds (`0` = unlimited) |
| `reuseConversations` | `true` | Resume the same `agy` conversation within one task |
| `maxConversationTurns` | `12` | Max turns before rotating to a fresh `agy` conversation |
| `maxReviewRounds` | `3` | Consecutive review failures before stopping auto-retries |
| `diffMaxBytes` | `160000` | Direct diff budget in bytes; over budget, `repo` mode switches to one repo review |
| `maxPromptBytes` | Linux `120000` / macOS `500000` / Windows `26000` | Prompt byte limit for argv fallback; raised to `1,000,000` over stdin |
| `useStdin` | `true` | Send prompts via stdin (avoids argv limits and process-list leaks) with automatic fallback |
| `allowExternalCwd` | `false` | Whether `cwd` may point outside the session workspace |
| `allowedRoots` | `[]` | Additional allowed directories for `cwd` |
| `extraArgs` | `[]` | Extra CLI arguments forwarded to `agy` |
| `retries` | `1` | Retry count for transient gateway/rate-limit errors |
| `requireReview` | `true` | Set to `false` to disable turn-closing review interception (`agy_review` remains usable) |

---

### Boundaries & Limitations

- **`agy` cannot see your chat history**: Briefs sent via `agy_consult` must be self-contained (goal, paths, constraints, acceptance criteria).
- **Read-only & workspace boundary**: `agy` always runs with `--mode plan` and cannot mutate files; `cwd` is restricted to the session workspace (`realpath` + `relative`) unless explicitly whitelisted.
- **Soft turn-closing guidance**: The review gate injects a steering instruction rather than crashing the session, so a user who explicitly opts out of review can still close the task.
- **Noise filtering & non-Git limits**: `.idea/`, `.vscode/`, `node_modules/`, and `dist/` are excluded from diffs; non-Git workspace snapshots are capped at 200 files and depth 6.
- **Host permissions stay intact**: This plugin never relaxes the DSH profile's own sandbox or approval policy.
- **Headless CLI boundary**: `dsh-agy` does not read DSH Host config and uses static read-only flags (`--mode plan --dangerously-skip-permissions`). API mode checks only the presence of official credential signals; ADC, billing and authorization remain enforced by `agy`/Google. Trusted repository preflight runs by default and can be disabled with `--no-preflight`; Windows `.cmd` / `.bat` shims are not shell-resolved yet.

---

### Documentation, Testing & Contributing

- **Documentation Index**: [docs/README.md](docs/README.md) (current docs and historical archive)
- **Architecture & Implementation Details**: [docs/DETAIL.md](docs/DETAIL.md)
- **English Documentation**: [README.en.md](https://github.com/fuyu1993/dsh-agy-mode/blob/main/README.en.md) · [docs/DETAIL.en.md](https://github.com/fuyu1993/dsh-agy-mode/blob/main/docs/DETAIL.en.md)
- **Verification Baseline**: [docs/VERIFICATION.md](docs/VERIFICATION.md) (history in [docs/archive/verification-history.md](docs/archive/verification-history.md))
- **UI & UX Specifications**: [docs/UI-DEEP-BLUE-WHALE.md](docs/UI-DEEP-BLUE-WHALE.md) · [docs/UI-UX-LEIBOX.md](docs/UI-UX-LEIBOX.md)
- **Development Guide**: [docs/development.md](docs/development.md) (completed versions archived under [docs/archive/](docs/archive/))
- **Contributing & Release Workflow**: [CONTRIBUTING.md](CONTRIBUTING.md) (bilingual commits and release notes required; MIT licensed, see [LICENSE](LICENSE))

Common verification and release commands:

```bash
npm test                                    # Run the full test & contract guard suite
npm run check:client                        # Verify shared client/server sync
npm run check:patch                         # Verify cordis.patch.yml structure & exports
npm run preview:ui                          # Build the standalone UI preview page
npm run release:check -- --notes notes.md   # Dry-run release checks
npm run release       -- --notes notes.md   # Transactional release (npm → push → tag → GitHub Release → verify)
```
