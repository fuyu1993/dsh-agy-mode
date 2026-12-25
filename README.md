# 反重力协同（跨模式）/ Antigravity collaboration (cross-mode)

给 DSH（DeepSeek Harness）叠加一层独立于 Agent 预设的规划、评审与质量闸门能力：判断交给本机 **反重力 CLI（Antigravity CLI，`agy`）**，干活交给 **DSH**，并且可以在 **Standard / PTC / Creator / Minimal 或任意自定义预设** 上按会话独立开关。

**最要紧的三条**：

1. **未开启的会话零侵入**：不注入协作提示词、不拦截收尾与子代理、不额外触发 git/fs 采样，`agy_*` 工具也从该会话的目录中隐藏（Host 不支持按会话隐藏时由守卫明确拒绝）。普通会话与未安装插件时一致。
2. **按会话独立开关**：标题栏/首页的 `agy` 胶囊、`/agy` 首项、快捷配置弹窗都可开关本会话的反重力协同；开关跨重启保留，子会话自动继承任务根。默认策略可在插件页配置：`enabledByDefault`（全局默认，默认关闭）与 `defaultPresets`（按宿主预设默认开启，例如只对 `standard`、`ptc` 开启）。
3. **质量闸门由插件判定**：交付前必须过 `agy_review`，agy 给结构化判定（pass / fail）和按严重度排的具体问题。有 blocker 或 major，这活就不算完；模型没有任何工具能自己放行。

开启后，当前宿主模式获得五个工具和两道强制：

| 工具 | 作用 |
|---|---|
| `agy_consult` | 让 `agy` 只读地跑一轮：`mode: plan` 出实现方案（规划档），`mode: quick` 便宜快答，`mode: review` 出文字批评。 |
| `agy_review` | 质量闸门：默认自己收集工作区 diff（含新增未跟踪文件、任务内提交，非 Git 目录自动改用文件快照）直送 agy，返回结构化 `verdict` 和 findings（blocker / major / minor / nit）。送审前会先跑配置的本地预检；仅文档/极小改动可按策略降级到快问档，并把降级原因写进结果与面板。可选 `screenshots` / `artifacts` 让 agy 当面看渲染图与产物。 |
| `agy_models` | 列出本机 `agy` 认的模型 id、思考强度档位与当前默认路由。 |
| `agy_routes` | 记录你在开工时选定的本任务 `agy` 模型与强度覆盖，供后续轮次与子任务自动继承。 |
| `agy_delegation_budget` | 记录你关于子任务的决定：开不开、同时几个、递归几层。不记录时沿用插件里的默认预算。 |

两道强制只在会话开启反重力协同时生效：

1. **质量闸门**（`agy_review`）—— 改过东西的回合不能直接结束，没有审核就收尾会被塞一条指令要求先审；agy 判 fail 之后闸门不打开，除非后续审核通过。
2. **子任务预算**（默认预算或 `agy_delegation_budget`）—— 派活前实时按存活子任务数与调用者深度校验；没有子代理工具的宿主模式不会误报。

```
┌─ 你（随时可改：标题栏/首页 agy 胶囊 / `/agy` / 插件页）──┐
│ 本会话开关 · agy 三档模型与强度 · 子任务预算，默认已保存好   │
└───────────────┬──────────────────────────────────────────┘
                ▼
   宿主模式（Standard / PTC / Creator / Minimal / 自定义）
        │  agy 规划（只读）──► DSH 实现 ──► agy_review ──► 汇报
        │                                  │
        │                    blocker/major？改完再审
        └─ 未开启：不注入提示词、不拦截、不采样、隐藏 agy_* 工具
```

其余能力保持不变并继续生效：任务状态（会话、评审基线、花费、路由、预算、按目录闸门与**会话激活覆盖**）持久化到 `$DSH_HOME/agy-mode-state.json`；仓库可以在 `.dsh-agy.json` 里声明评审红线与噪声目录；`agy_review` 可按改动规模选用快问档并受成本软上限提醒；右侧边栏有**编排面板**（席位、质量闸门、计划版本、逐轮评审、调用轨迹与步骤流），面板顶部标明当前叠加的宿主模式（如 `Standard + agy`、`PTC + agy`）。

---

## 目录

- [定位与跨模式激活](#定位与跨模式激活)
- [与宿主模式的关系](#与宿主模式的关系)
- [安装](#安装)
- [配置](#配置)
- [质量闸门怎么判定](#质量闸门怎么判定)
- [任务状态持久化](#任务状态持久化)
- [仓库级评审策略](#仓库级评审策略dsh-agyjson)
- [开工配置：默认沿用，随时可改](#开工配置默认沿用随时可改)
- [编排面板](#编排面板)
- [边界与限制](#边界与限制)
- [验证情况](#验证情况)
- [许可证](#许可证)

---

## 定位与跨模式激活

v1.1.0 起，本插件不再声明独立的 Agent 预设（旧版的「反重力规划模式」预设已移除），而是作为 **Host/profile 层的独立跨模式插件**挂载：

```
agy-planner-config   Host 层配置行（dsh-agy-mode）：模型/强度/预算/策略/激活默认值，volatile 可热改
agy-planner          Host 层规划器（dsh-agy-mode/planner）：五个 agy_* 工具、闸门与守卫、动态系统提示词
```

- `agy-planner` 注册到 Host 根作用域，DSH 的预设作用域会继承根作用域的工具与系统提示词注册，因此 Standard、PTC、Creator、Minimal 与自定义预设都能拿到它；
- 是否生效由**独立于预设的正交激活状态**决定，单一真相源为 `resolveSessionActive(rootId, preset, defaults)`，优先级：**会话显式开关 > 历史 `preset === 'agy'` 会话兼容（自动视为激活）> 按预设默认 > 全局默认**；
- 全局默认 `enabledByDefault` 默认为 `false`；`defaultPresets` 可列出默认开启的宿主预设 id（每行一个，如 `standard`、`ptc`）；
- 旧版 `v1.0.x` 创建的 `agentPreset: 'agy'` 历史会话仍被识别为激活，可在新 UI 中继续使用或显式关闭；同一会话中途切换宿主预设（如 Standard → PTC）不会丢失激活态、路由、预算与闸门；
- 持久化向后兼容：`state-store.js` 以加法字段 `activation` 保存按任务根的会话覆盖，旧状态文件无缝加载，仍受 200 root LRU 上限约束。

## 与宿主模式的关系

| | 宿主模式本身 | 开启反重力协同后 |
|---|---|---|
| 谁做技术判断 | 宿主模式自带的 persona / 工具 / 工作流 | `agy` 通过 `agy_consult` / `agy_review` 提供外部判断，不覆盖宿主 persona |
| 谁动文件、跑命令、跑测试 | 宿主模式的工具集 | 不变（`agy` 始终只读，`--mode plan`） |
| 成品质量谁说了算 | 宿主模式自己 | `agy_review` 的结构化判定 |
| 没审核就收尾 | 允许 | 会被拦住，要求先审（可按档位关闭审核档） |
| 开工前是否先问模型/强度 | — | 默认不问，沿用已保存的配置（可开关） |
| 子任务预算 | 宿主设置 | 有子代理工具的宿主模式按任务预算硬拦截，没有时不误报 |
| 无 git 改盘的内容/文档产物 | 正常产出 | Creator 等模式闸门保持 clean，`agy_consult` 与带 `screenshots`/`artifacts` 的视觉审校完整可用 |
| 未开启时 | 正常使用 | 零注入、零拦截、零额外子进程，`agy_*` 工具隐藏 |

五个 `agy_*` 工具在会话未开启时通过作用域工具限制（`agent.ctx.tools.restrict`）从该会话的工具目录隐藏；若宿主较旧没有该能力，则由 `tools.guard` 与工具入口拒绝并提示通过胶囊或 `/agy` 开启。`agy` 始终以自己的 **只读 plan 模式** 运行（`--mode plan`，即使给了 `--dangerously-skip-permissions` 也写不了文件 —— 本机实测确认）。

## 安装

需要本机已装好并登录 `agy`（`agy --version` 有输出、`agy models` 能列模型）。

支持的 DSH 版本写在 `engines.dsh`：`>=0.2.3-alpha.3 <0.5.0-0`。移除预设镜像后不再被 `tool-document` 等子包绑定；下界保留 `0.2.3-alpha.3`，上界放宽到 `0.5.0` 之前——DSH 的门禁只读 `engines.dsh`，并按 `semver.satisfies(range, { includePrerelease: true })` 比较，`-0` 哨兵因此让 `0.4.0-alpha.1` 与整条 0.4 线放行，同时仍拒绝 `0.5.0-0` 及其后的预发布。`0.4.0-alpha.1` 已按升级指南逐条审计，插件实际使用面不受影响（见 [ECO-05 审计](docs/development.md)）。运行中的版本不满足这个范围时，DSH 会直接跳过整个 bundle，插件页表现为未生效。

```bash
# 从 npm 安装（推荐：插件页会显示「版本」栏，可查看并升级到新版本）
dsh plugin --profile <你的 profile> add dsh-agy-mode

# 或从 GitHub 安装（版本栏不显示，升级需重装）
dsh plugin --profile <你的 profile> add github:fuyu1993/dsh-agy-mode

# 或克隆后本地安装
git clone https://github.com/fuyu1993/dsh-agy-mode.git
dsh plugin --profile <profile> add /绝对路径/dsh-agy-mode
```

只有从 npm 安装的插件，插件详情页才会出现「版本」栏（可更新到哪个版本、还有几个新版本、逐版本升级）。从 GitHub 或本地路径安装的，Host 不认为它有可查询的版本序列，那一栏就不会渲染。

装好后重启一次 DSH，模式选择器里不会再多出单独的「反重力规划模式」；新建或打开任意宿主模式的任务后，用首页/标题栏的 `agy` 胶囊或 `/agy` 开启本会话的反重力协同即可。

## 配置

### 激活策略（全局 / 按预设默认 / 本会话）

- **插件页**的「默认启用策略」：`enabledByDefault`（全局默认：新会话是否自动开启，默认关闭）与 `defaultPresets`（按宿主预设默认开启，每行一个 id）；
- **首页 / 标题栏的 `agy` 胶囊**在所有模式下可见：未开启时是低调的灰态 `agy · 关`，点一下开启本会话；开启后高亮，点击打开快捷配置；
- **快捷配置弹窗**里有「本会话开启反重力协同」开关（写本会话覆盖，仅在该开关与当前生效状态不同时落盘），以及全局默认 / 按预设默认策略（全局保存或勾选「同时存为全局默认」时写入）；
- **`/agy` 斜杠命令**在所有模式可用，第一项就是「开启 / 关闭本会话反重力协同」，开启态继续提供编排面板、一键场景、三档模型与子代理开关；
- 会话显式开关优先级最高，跨重启保留；清掉本会话覆盖后重新遵循预设/全局默认；旧版 `preset === 'agy'` 会话兼容视为开启。

### 在插件页改模型、子代理预算与行为开关

**插件 → dsh-agy-mode** 页面顶部有一张「反重力协同（跨模式）」卡片：规划、快问、审核三档各有一个模型输入框和强度下拉框。改完立即保存，**下一次 agy 调用就生效**，不用新建任务、不用重启。

模型是输入框而非下拉，因为 `agy models` 是按账号和 CLI 版本返回的（本机 27 个，且会变）；卡片上有「列出本机可用模型」按钮，读到的 id 以标签形式列出，点一下即填入你最后聚焦的那一档（点「重新读取」后按需刷新，不再靠每秒轮询）。

同一页还有「默认子代理预算」（是否允许子代理、最大并发、最大深度）、「启动与打断行为」（沿用默认配置跳过开场确认、发新消息时中止运行中的 agy）、「默认启用策略」（全局开关 / 按预设默认）以及仓库与成本策略。

页面写的是 `agy-planner-config` 这个 Host 行，它只存这些选项，不注册任何工具或钩子；`agy-planner` 在 Host 层读取它，并按会话激活态决定是否把工具、提示词与守卫作用于该会话。

### 对话前 / 对话中的快捷配置

三处入口，改的都是同一份运行态，改完下一次 agy 调用即生效：

- **首页**（`conversation.hero.options`）的 `agy` 胶囊 —— 所有模式可见，未开启一键开启，开启后打开快捷配置；
- **会话标题栏**（`conversation.session.header.actions`）的同款胶囊与 `◈ 编排` 入口 —— 对话中随时改；
- **`/agy` 斜杠命令** —— 所有模式都可用，首项开关本会话，开启态可搜索并直接切换某一档模型、一键场景与子代理开关。

未开始对话时改动写入**全局默认**；已开始对话时改动默认只作用于**本次会话**（弹窗里可勾选「同时存为全局默认」），也可以「恢复全局默认」清掉本会话的路由/预算覆盖。会话覆盖会在胶囊上显示一个圆点。

### `cordis.patch.yml` 里的其它设置

`agy-planner` 行（Host 层）：

| 字段 | 默认 | 含义 |
|---|---|---|
| `command` | `agy` | 可执行文件。裸名走 PATH，绝对路径会被校验。 |
| `timeoutSeconds` | `900` | 单次咨询的 `--print-timeout`。0 表示不设限。 |
| `reuseConversations` | `true` | 同一任务内续接 agy 会话，不重复冷启动。 |
| `maxConversationTurns` | `12` | 会话累积到这么多轮就换新的（太长反而更贵）。 |
| `maxReviewRounds` | `3` | 连续审核失败几次后停下，不再自动重试。 |
| `diffMaxBytes` | `48000` | 送审 diff 的长度上限（旧名 `diffMaxChars` 仍可读）。 |
| `maxPromptBytes` | Linux `120000` / macOS `500000` / Windows `26000` | 提示词上限，按平台计（旧名 `maxPromptChars` 仍可读）。走 stdin 传输时实际上限提升到 1,000,000。 |
| `useStdin` | `true` | 提示词优先经 stdin 管道传给 `agy`（不受 argv 长度限制、代码不进进程表）；旧版 CLI 拒绝时自动一次性回退到 `--print` 参数。 |
| `allowExternalCwd` | `false` | 是否允许 `cwd` 指向会话工作区之外。 |
| `allowedRoots` | `[]` | 额外允许 `cwd` 指向的目录。 |
| `extraArgs` | `[]` | 额外透传给 `agy` 的命令行参数列表。 |
| `retries` | `1` | 网关/限流这类瞬时失败的重试次数。 |
| `requireReview` | `true` | 改成 `false` 关掉「改了东西就必须审核」的收尾拦截（`agy_review` 工具仍在）。 |

`agy-planner-config` 行（Host 层）存插件页编辑的那批字段：`planModel` / `planEffort` / `consultModel` / `consultEffort` / `reviewModel` / `reviewEffort`，`defaultAllowSubagents` / `defaultMaxChildren` / `defaultMaxDepth`、`skipStartupQuestions`、`interruptOnUserMessage`，评审前预检 `preflightCommand` / `preflightTimeoutSeconds`，仓库配置开关 `allowRepoConfig` / `allowRepoPreflight`，CLI 联动 `disableSlashCommands` / `allowedRoots` / `passAllowedRootsToCli`，自适应评审 `adaptiveReview` / `adaptiveMaxLines` / `adaptiveTinyCode` / `adaptiveDocsMaxLines`，软预算 `softCallLimit` / `softTokenLimit`，以及跨模式激活 `enabledByDefault` / `defaultPresets`。优先级：单次调用参数 > 本任务 `agy_routes` / `agy_delegation_budget` > 插件页默认 > 内置默认。

**`cwd` 校验**：agy 带 `--dangerously-skip-permissions` 只读运行，能读任何被指向的目录，而会话的沙箱策略不随之生效。所以 `cwd` 默认必须落在会话工作区内（`realpath` + `relative` 判定，兼容 `/tmp` → `/private/tmp` 软链与 Windows 盘符），越界会明确报错，要放行就配上面两项。

**模型 id 自带强度**：agy 的模型名带后缀（`gemini-4-hydrogen-high`），此时再传 `--effort` 会被 agy 判为冲突并报错。插件会自动处理 —— 带后缀的 id 优先，不再额外传 effort；要让某一档真正换强度，就用不带后缀的 id（如 `gemini-4-hydrogen`）。

## 质量闸门怎么判定

`agy_review` 走 agy 的 `--json-schema` 结构化输出，返回：

```
{ verdict, summary, findings: [{ severity, file?, line?, problem, fix? }] }
```

判定规则由插件决定，不交给模型自觉：

- 有任何 **blocker** 或 **major** → `fail`，闸门保持关闭。
- 只有 minor / nit → `pass with notes`，可以交付，但要在汇报里说清。
- 审核提示词限定「按需求原文判，不按你想要的设计判」；需求没规定的场景只算 uncovered，不能当 blocker —— 实测中这条把「`total('2',3)` 返回 `'23'`」从 major 降到了 minor。

agy 若没返回结构化结果，插件**报错而不是猜**：拿不到判定就不假装通过了。

### 送审前的本地预检

插件页可以配一条 `preflightCommand`（例如 `pnpm test` 或 `npm run check`）。配了之后，每次 `agy_review` 都会先在评审目录里跑它：

- 退出码非 0 或超时（默认 180 秒）→ 直接报错并附上日志尾部，**不启动 agy**，不消耗审核额度，也不产生一轮评审记录；
- 退出码 0 → 真实验证摘要自动并入送审提示词与工具结果（`✓ pnpm test in 3.2s`），评审记录里也会留下这条预检。

预检由插件执行，不是 DSH 的自述，所以 agy 可以把它当作可信证据；命令只在你配置后才运行，留空即与旧版行为完全一致。

### 审了但没修，不算过关

闸门只认「**pass**」，不认「审过一次」。上一版有个漏洞：agy 判 fail 之后 DSH 直接收尾，插件并不知道问题没解决。

现在的行为：

- fail 之后闸门**不打开**，收尾会再拦一次，并点名还挂着哪几条 finding。
- 续审时把上一轮的 findings 一起发给 agy，让它只复核这些点，而不是把整个任务重审一遍。
- 连续失败到 `maxReviewRounds`（默认 3）就**停止自动重试**，改为要求 DSH 如实汇报分歧，交给你判断 —— 防止「改不对→再审→还不对」的烧钱循环。
- fail 但 agy 一条 finding 都没给，也照样锁住闸门（按一条 major 处理）。

### 默认送 diff，不让 agy 自己重读

`agy_review` 默认 `scope: "diff"`：插件自己跑 `git diff HEAD` 收集改动（含未提交），连同改动文件列表一起塞进提示词。

这么做的原因：实测同一份改动，把 diff 塞进提示词耗 10.9k token，让 agy 自己探索耗 10.8k —— **钱一样多**，但后者只转 1 轮就回答了，很可能根本没读文件。花同样的钱买到不可靠的结论。

`scope: "repo"` 才让 agy 自己探索仓库，适合需要跨文件追踪调用方的改动，代价是一次冷启动。

## 开工配置：默认沿用，随时可改

默认（`skipStartupQuestions: true`）**不再**开场四连问：三档模型与子任务预算已在插件页存好，模式直接把这份默认值作为系统提示的一部分注入，要求 DSH 立即开工，只在任务本身有真正的歧义时才问你。

需要回到旧的确认流程，就把「沿用默认配置（跳过开场确认）」关掉 —— 此时模式会先拉 `agy_models`，再用 `ask_user_question` 一次问清 agy 模型与强度、子任务预算、以及读代码拿不到的信息，并把答案通过 `agy_routes` / `agy_delegation_budget` 落账。

子任务派活始终按**当前存活子任务数**和**调用者深度**实时校验；有本任务覆盖就用覆盖，否则用插件页的默认预算。

## 编排面板

开启反重力协同的任务（任意宿主模式）多了一页**编排面板**，放在右侧边栏：它把这一任务里 agy 与 DSH 的分工摆出来，省得你从对话流里一段段翻；另外提供四个**只有你能点**的手动控制，模型自己调不到。面板顶部标明当前叠加的宿主模式（如 `Standard + agy`、`PTC + agy`）。

| 区块 | 内容 |
|---|---|
| 席位 | 规划 / 快问 / 审核三档**实际生效**的模型与强度，以及它来自本任务覆盖、插件页默认还是 CLI 默认；点击可打开快捷配置改它。 |
| 质量闸门 | 当前状态（已通过 / 待审核 / 未通过 / 审核中 / 已停下 / 已人工放行）、连续失败轮数与轮数上限、还有几个目录带着未审改动、收尾拦截是否开启，以及未解决的 blocker / major 清单；每条 finding 可一键复制 `file:line + 问题 + 修复建议`。 |
| agy 计划 | `agy_consult`（plan 档）的答复，保留最近 5 个版本；多版本时顶部出现 `v1 v2 …` 可回看决策怎么变的。 |
| 评审 | 最近一次 `agy_review` 的判定、摘要、按严重度排的问题；同一验收轮次内每条问题标「新增 / 仍存在」，上一轮有而本轮没有的列在「已消除」；更早的轮次在下方以 `#1 #2 …` 排成串，点一下回看那一轮。 |
| 清单 | DSH 自己维护的 `todo/write` 清单（完成 / 进行中 / 待办），也就是这个任务接下来还要做哪些事。 |
| agy 调用 | 这一任务里每一次 agy 调用的档位、模型、耗时与 token（输入 / 输出）；失败的那次点开就是 CLI 的原始报错。 |
| 子代理预算 | 生效的并发与深度上限、来源（本任务 / 默认），以及此刻还在跑的子会话数。 |
| 步骤 | 本回合的工具步骤流：agy 的两步标成 planner，写文件、跑命令标成 executor，进行中的带秒表。 |

### 怎么打开

任意宿主模式下，只要本会话开启了反重力协同就有这页：

- 会话标题栏的 `◈ 编排`（在已高亮的 `agy` 胶囊右边）；
- `/agy` 命令里的「打开编排面板」（开启态）；
- **插件 → dsh-agy-mode** 页底部的「打开编排面板」按钮。

只有「本会话关闭了反重力协同**且**没有任何历史编排数据」时才显示未启用提示并关闭标签页；如果任务做到一半关掉协同，已打开的编排页仍保留并可回看历史记录（顶部有说明条），不会把数据丢掉。切换底层宿主预设不会误判失效。

### 运行中进度与人工控制

agy 跑高思考强度时，面板顶部会多一行**当前活动**：最新一条 `step_update` 的步骤号、类型、状态与一小段输出，工具卡片里也会同步显示。这些事实来自运行中对 stdout 的增量读取，不是等进程结束再补。面板与运行中的工具卡共用**每会话一个轮询**（同一个计时器、同一份 `revision`），两者同时可见时网络层仍然每 2 秒只发一个请求，最后一个订阅者离开才停表。

闸门下方（agy 运行中、有可续接会话、或闸门已停下时）出现控制按钮，全部只由你点击触发：

| 控制 | 作用 |
|---|---|
| 中止运行中的 agy | 与「发新消息打断」走同一条中止路径，直接杀掉本任务所有在跑的 agy 子进程；运行中的工具卡片头部也有同样的「中止」按钮，不必发一条新消息。 |
| 续接轮数 + 重置 agy 会话 | 显示 `续接 7/12 轮`；点击丢弃本任务会话，下一次 agy 调用冷启动。 |
| 接受现状放行 | 仅在闸门 `已停下`（连续失败到上限）时出现，可填原因；放行会清掉未解决项并记录原因，之后再有真实改动会重新变脏。 |
| 重置轮次继续修复 | 保留未解决项、轮数归零并进入新验收轮次，收尾提示会再次要求修复与复审。 |

这些动作走 `POST /api/agy-mode/orchestration`，与 GET 同一套鉴权（`connection.requestRejection`、无该服务时仅 loopback），并额外做同源校验；没有加载规划端运行时的 Host 会返回 `409 controls-unavailable`，而不是假装成功。

### 计划版本与问题演进

- 每次 plan 档答复都会记为一版（最多 5 版），面板可切换回看：方案中途被调整时，能看清是哪一版、改了什么。
- 同一验收轮次内，评审问题会与上一轮比对：`新增` / `仍存在`，并列出上一轮有、本轮已消失的 `已消除`。跨轮次（pass 之后的新一轮）不比较，避免把没评审过的修改算作已修复。

### 数据从哪来

面板读的是 `GET /api/agy-mode/orchestration?sessionId=…&sinceRev=…`，一页只发一个请求，agy 在跑时每 2 秒刷新、空闲时 6 秒。任务状态同时写入 `$DSH_HOME/agy-mode-state.json`，重启后的会话、基线、花费与路由/预算从那里恢复。快照带一个由「共享记录 revision + 整份快照摘要」组成的修订号：记录、事件、席位路由、预算、默认、运行中子代理数与模式任一变化都会让它失效，全都没变时才回 `304 Not Modified`，长任务不再每两秒重传整页。它把两份事实合在一起：

- **运行中的共享记录**（Host 配置行与 Host 级规划器共读同一份对象）：精确的档位、耗时、token、实时闸门与预算；
- **会话事件日志**：DSH 重启后内存记录没了，面板仍能从日志还原调用轨迹、评审轮次与计划，这类字段旁边会标「来自会话日志」。

面板上的模型、强度与预算仍走点击席位弹出的快捷配置、`/agy` 或插件页修改；闸门状态只有 `agy_review` 的判定算数，唯一的例外是你在闸门停下后明确点的「接受现状放行」，且会记录原因。

## 任务状态持久化

任务级状态写在 `$DSH_HOME/agy-mode-state.json`：agy 会话 id 与轮数、任务开始前的 HEAD、累计花费、每日用量、本任务的模型/预算覆盖、**按任务根的跨模式激活覆盖**（`activation` 加法字段），以及最近一次调用观测到的 CLI 工具数。写入是原子替换并做了去抖，最多保留 200 个任务根、400 条基线与 30 天统计。

重启 DSH 后：

- 续接同一个 agy 会话，不再冷启动重读仓库；
- 任务前已 commit 的改动仍在评审 diff 里（基线还在）；
- 花费与今日/近 7 天统计继续累计，不会归零。

运行中的调用与非 Git 文件快照**不**持久化——它们要么是瞬时的，要么太大，重启后按需重新采样；质量闸门（含脏目录、未解决项、轮次、停滞与人工放行）会跨重启保留。删掉这个文件即可彻底重置。

## 仓库级评审策略（`.dsh-agy.json`）

放在评审目录（通常是仓库根），随代码一起走，不占某个人的 profile：

```json
{
  "rubric": ["不要把临时调试开关带进提交", "公开 API 变更必须写迁移说明"],
  "focus": ["安全", "错误处理"],
  "ignoreGlobs": ["vendor/**", "fixtures/**"],
  "downweightGlobs": ["**/*.generated.ts"],
  "preflightCommand": "pnpm test"
}
```

- `rubric` 追加到送审提示词（最多 10 条），`focus` 与默认关注点合并（最多 8 条）。
- `ignoreGlobs` 让命中的文件不进 diff，并在提示词里报告跳过数量；`downweightGlobs` 只影响大 diff 被裁剪时的顺序，内容仍可送审。
- `preflightCommand` **只有**在插件页打开「允许仓库配置的预检命令」且该文件没有被本次改动修改时才会执行——这个文件是 agent 可写的，能改它就能给自己换一套评审规则，所以默认不信任。
- `allowedRoots` 在该文件里**会被忽略**：放宽 agy 可读目录只能来自插件页，否则一个仓库文件就能绕过会话沙箱。
- 如果本次改动修改了 `.dsh-agy.json`，它的预检、忽略与降权规则全部不生效，评审提示词里会说明这一点。

### 一键场景

插件页与快捷配置弹窗提供三个预设，只改三档模型与强度、不关任何档。预设会结合 `agy models` 读到的账号模型目录动态选型：严格把关在账号可用时优先 `gemini-4-neon`（快问 `gemini-4-carbon`），日常均衡优先 `gemini-4-carbon`，`gemini-pro-orchestrator` 作为混合路由候选；不可用时平滑回落 `gemini-4-hydrogen`，免费账号只列出 Flash 时不会选出无权使用的旗舰模型。下表给出模型目录已知时各场景的优先顺序（括号内为不可用时的回落）；模型目录尚未读取或读取失败时使用静态兜底：快速省钱全部 `gemini-3.8-flash`，日常均衡的规划/审核与严格把关的规划/审核/快问回落到 `gemini-4-hydrogen`，日常均衡快问保持 `gemini-3.8-flash`。

| 场景 | 规划 | 快问 | 审核 |
|---|---|---|---|
| 快速省钱 | `gemini-3.8-flash` / medium | `gemini-3.8-flash` / none | `gemini-3.8-flash` / medium |
| 日常均衡 | `gemini-4-carbon`（回落 `gemini-4-hydrogen`） / high | `gemini-3.8-flash` / low | `gemini-4-carbon`（回落 `gemini-4-hydrogen`） / high |
| 严格把关 | `gemini-4-neon`（回落 `gemini-4-carbon` → `gemini-4-hydrogen`） / xhigh | `gemini-4-carbon`（回落 `gemini-4-hydrogen`） / medium | `gemini-4-neon`（回落 `gemini-4-carbon` → `gemini-4-hydrogen`） / xhigh |

思考强度可选 `none` / `low` / `medium` / `high` / `xhigh` / `max`；`none` 关闭思考，省钱场景的快问档默认使用它。在 `/agy` 里同样可以直接选场景；保存时按当前作用域生效（空白会话写全局默认，进行中的会话写本任务覆盖）。插件页的一键场景是**一次原子写入**（与快捷弹窗、`/agy` 共用同一个 `POST /api/agy-mode/config`），不再逐字段写九次；场景只选模型与强度，不会把你手动关掉的档位重新打开。

### 自适应快审（默认关闭）

打开 `adaptiveReview` 后，`agy_review` 会对**仅文档**改动使用快问档模型，但：

- 文档分支有上限：默认 ≤ 400 行、≤ 20 个文件（`adaptiveDocsMaxLines` 可调）；超过上限的文档重构仍走审核档；
- **源码不会因行数少而自动降级**：几行改动不等于低风险（鉴权、条件判断、SQL 都可能只有几行）。要放行极小源码改动，另外打开 `adaptiveTinyCode`（默认关闭，上限 `adaptiveMaxLines`，默认 ≤ 30 行、≤ 3 个文件）；
- 两种情况都仍走同一套 JSON Schema、同一套 blocker/major 判定与同一个收尾闸门，只是模型不同；
- 显式传了 `model` / `effort`、带截图或产物、失败后的复审、diff 被裁剪、改了配置/锁文件/CI 等敏感文件时，一律保持审核档；
- 降级原因写进工具结果、评审记录与面板（`降级快审 · docs-only` / `降级快审 · 14 lines`）。

### 环境自检（`/agy` 之外的手动入口）

插件页「环境自检」按钮运行一次零额度诊断：实际解析到的 agy 路径、版本、登录状态、CLI 能力矩阵（旧五项 stdin / stream-json / json-schema / `--disable-slash-commands` / `--add-dir` 之外，还报告 `sandbox` / `settings` / `server` / `agent` / `streamJsonInput` / `usage` / `conversations`）、安全与合规水位（只读 `--mode plan`、是否启用 `--sandbox`、Turbo / 权限 deny、是否显式 `--server`、自定义只读 Agent）、共享本地 server 状态（CLI 支持时附查 `agy server status`）、最近一次真实调用观测到的工具数，以及持久化状态文件的位置与条目数。它只跑 `--version` / `--help` / `models` 三个不消耗额度的子进程（1.6.x 支持 `server` 子命令时多一次 `server status`），不发送提示词、不轮询。

### 成本软上限与累计用量

- `softCallLimit` / `softTokenLimit`（0 = 关闭）是**软**限制：超过后在工具结果与编排面板标黄提醒，不拦截调用。token 上限统计**输入 + 输出 + 思考**——高强度档位下 `thinking` 占比很大，漏算会让预算悄悄失效。
- 插件页显示今日与近 7 天的累计调用数、token（含思考）、与缓存命中率，并带一个手动刷新按钮；这些数字来自持久化状态，跨 DSH 重启累计。
- 缓存命中率的口径是 `cache_read / (input + cache_read)`：agy 的 `input_tokens` 只是**未命中缓存**的新输入，`cache_read_tokens` 是并列的另一半，不是它的子集。续接会话时 `result.usage` 是整条会话的累计值，插件按会话水位线只记本次增量，不会重复计费。

## 边界与限制

- `agy` **看不到这个对话**，所以提示词必须自包含；模糊的简报只会换来模糊的方案。
- 没登录时 `agy` 的报错只出现在 stderr，插件会把它翻译成「请先登录」而不是回一个空答案。
- 收尾拦截是「塞一条指令」而非硬失败：你明确说不要审核时，模型可以说明后结束。
- 续接会话省的是冷启动的钱，但上下文会累积；到 `maxConversationTurns` 会自动换新会话。
- 同一任务的 plan / quick / review 共用一个 agy 会话（同一个代码库，没必要分开重读）。换目录会自动新开。
- 只读的 shell 命令（`git status`、`npm test`）不再被当成改动：插件在调用前后各算一次仓库指纹，变了才算脏。这也保证一条只读命令不会把已停下的审核循环重新启动。
- 审核期间若有子任务改了文件，这次 `pass` **不算数**：闸门按 epoch 判定，会给出一条 major 并要求重审。
- `.idea/`、`.vscode/`、`node_modules/`、`dist/` 这类编辑器与构建产物不进送审 diff（只报一个跳过数量），既省 token 也不会被误当成改动。
- 网页渲染、浏览器操作这类 agy 自带工具对编程任务没用，但会在每次调用的固定开销里；目前没法裁剪。
- 审核要花一次 agy 调用的时间与额度；大改动建议一次审完，不要一句一改一审核。
- 子任务预算有两层：插件页的是**持久默认**，`agy_delegation_budget` 或快捷配置改的是**本任务覆盖**（1.0.0 起一并写入持久状态，重启 DSH 后同一会话仍按它执行；换任务即用回默认）。
- 非 Git 目录（新建原型、临时文件夹）走文件快照：容量 200 个文件、深度 6 层；超出部分会在提示词里说明被截断。
- 单次咨询的提示词默认经 **stdin 管道**传入，因此不受命令行参数长度限制（Linux 120KB / Windows 26KB 那道上限只影响回退路径），代码片段也不会出现在系统进程表里。
- 等待 agy 期间如果你发了新消息，运行中的 agy 子进程会被中止并回一条打断说明（可在插件页关掉）。
- 对话流里的 `agy_consult` / `agy_review` 有专属工具卡片：运行中显示档位、模型与秒表，结束后显示 PASS / PASS with notes / FAIL 与可折叠的问题列表。
- 本模式不改变 profile 的权限策略；沙箱与审批设置仍然决定 DSH 自己能做什么。
- 每次咨询受 `timeoutSeconds` 与一小时工具超时双重限制。
- 每次调用的 token 花费会累计并在结果里回报（`agy so far: N call(s), X in (Y% cached), Z out`）。
- 编排面板平时只是视图，不参与收尾判定；四个手动控制（中止、重置会话、放行、重置轮次）只有用户点击才会改变状态，模型没有任何工具能触发它们。共享记录本体仍随 DSH 重启清空，调用、评审与计划由事件日志还原并标「来自会话日志」；但**质量闸门会跨重启保留**（脏目录、未解决项、轮次、验收周期、停滞与人工放行），所以重启后仍会按原来的轮次与问题拦截收尾，面板也能在下一个回合之前就显示阻塞态。重启前的精确耗时、token 明细与实时活动仍然不可见。
- 面板按任务（根会话）聚合：在子代理会话里请求同一页，看到的是它所属任务的席位、闸门与预算。闸门区还会显示本任务 `.dsh-agy.json` 的实际生效状态：可信时列出生效字段与被忽略的路径数，被本次改动改过而降级时直接给出原因与第一条告警；同一条状态也会出现在快捷配置弹窗里。
- 编排页按**会话激活态**显隐，不绑定宿主预设：关闭协同且无历史数据时提示未启用并关闭；有历史时保留可读；切换宿主预设不会误判失效。
- 未开启反重力协同的会话零侵入：不注入协作提示词、不执行 git/fs 指纹采样、不写基线、不拦收尾与子代理、不抢打断，`agy_*` 工具从该会话的工具目录隐藏（旧宿主无按会话隐藏 API 时由守卫拒绝）。

## 验证情况

见 [docs/VERIFICATION.md](docs/VERIFICATION.md)：记录了本机实测过什么、哪些还没验。

简要：质量闸门用故意写错的代码测出 `fail` + blocker，用正确代码测出 `pass`；收尾拦截在「改过东西」时触发一次、同回合不重复、审核后不再触发、失败的工具调用不会误触发；五个工具与子任务预算的判定路径全部通过。1.1.0 起 `npm test` 共 **330 项**（v1.1.0 加 19 项：14 项 DSH 0.4 接口使用面守卫 + 5 项路由 owner 闸门回归，共 349 项；v1.1.1 加 50 项：`V1.1.1-FIX-01` ~ `FIX-11` 的回归与合规守卫，共 399 项；v1.1.2 加 24 项：`UX-01` / `UX-07` / `QA-03` / `QA-04` 的回归、`config.js` 真实加载契约、`npm pack` 加载冒烟、CI/lockfile 契约与平台相关用例拆分与 QA-01 实机修复回归，共 423 项），覆盖跨模式激活模型与持久化、`activeSource` 与 HTTP 写入路径、任意宿主预设的编排快照与 `Standard + agy` 面板标题、未开启会话零侵入与按会话工具隐藏、动态协作提示词注入（含 Minimal `required:true` 与旧 `agy` 预设运行时桥接）、`execution.arguments` + `workdir` 兼容、真实 DSH 0.3 profile 挂载/配置接口冒烟，以及原有质量闸门、仓库策略与编排面板回归。1.0.3 曾为 288 项，覆盖 shell 指纹、审核期间并发改动、`cwd` 白名单、超大中文 diff 的字节截断与 `diffMaxBytes` 上限、无提交仓库的暂存改动、编辑器目录过滤、未跟踪符号链接的跳过、非 Git 工作区快照与截图路径校验、stdin 提示词与 `--print` 回退、用户新消息打断（含排队中的调用）、折叠 `notice` 形态、快捷配置接口（含跨站与 `Origin: null` 拒绝、非默认端口 Origin 拒绝、会话级行为开关落库）、`/agy` 命令（含快问档切换）与两个 toolview 的注册、审核通过后基线前移、干净仓库不再多跑 `git diff`，配置行的服务注册（`provide` 契约）、模型目录读取、按需刷新与卸载清理，以及编排层：共享记录的增删与上限、闸门快照的六种状态、快照从事件日志还原调用/评审/计划/闸门、路由的鉴权与方法门、子会话归到根任务、内存记录优先于日志、运行时的调用/计划/评审/闸门发布（含失败调用收尾），和客户端编排页的注册（无 guide 入口）、八个区块的渲染与插件页入口的显隐。0.8.1 的加固项也各有回归用例：无 `schema` 时 JSON 答复保留为文本、`init` 会话 id 回退、中文与空格路径进出 diff、登录/限流/503 的失败分类与会话保留、只有不可续接才冷启动、symlink `cwd` 的复用、`stdin→argv` 回退仍保留评审尾段、审核中状态的实时发布、队列取消后的 `live` 回弹、评审耗时与 tokens、配置写盘生命周期、自定义 CLI 路径、快捷配置宿主选择与评审轮次钳制。

补丁结构与导出一致性守卫：`npm run check:patch`（`scripts/check-patch.mjs`）解析本包 `cordis.patch.yml`，要求它在 Host 层恰好插入 `agy-planner-config` 与 `agy-planner` 两行、禁止重新引入 `preset-agy` / `@deepseek-ai/dsh-agent-preset` 镜像，并核对两行插件名能通过 `package.json#exports` 解析到存在且导出 `name`/`apply` 的模块、补丁里的配置键确实被对应行读取、所有导出目标都被发布清单覆盖。

## 许可证

MIT，见 [LICENSE](LICENSE)。

## 贡献

提交注释与发布注释一律**中英双语**，规则见 [CONTRIBUTING.md](CONTRIBUTING.md)；`git config commit.template .gitmessage` 可启用模板。

Commit messages and release notes are **bilingual** (Chinese and English); see
[CONTRIBUTING.md](CONTRIBUTING.md), and `git config commit.template .gitmessage`
to enable the template.

发布一律走脚本，它把「发布 npm → 推送 → 打 tag → 建 Release → 校验四处同一提交」固定成一个事务。npm 排第一，因为 2FA 验证码只有约 30 秒有效期，且 npm 拒绝重复版本，是最安全的首道闸门：
Releases go through one script that fixes npm publish, push, tag, Release and the
same-commit check into a single transaction. npm runs first: a 2FA code lives
about 30 seconds, and npm refuses duplicate versions, which makes it the safest
first gate:

```bash
npm run release:check -- --notes notes.md   # 只检查，不发布
npm run release       -- --notes notes.md   # 发布
```

0.8.2 的 P2 与清理项也各有回归用例：工具卡头部盒模型与运行中换行不被滚动条遮挡、聚焦档位驱动模型标签高亮、编排轮询按窗口可见性启停并取消在途请求、404 区分会话不存在与旧 Host、缓存命中率与思考 token 展示、仅评审工具本身计入裁定且失败的变更调用不脏闸门、按会话范围打开面板、路由/预算写入即同步、启动策略变量感知会话级覆盖、行键盘切换、废弃的 `modelProbeNonce` 字段删除。

0.8.3 的小优化项也各有回归用例：三档启停开关（规划关拦截、审核关静默收尾、启动策略联动、全关不诱导调用）、编排面板自有纵向滚动且不被宿主窗格裁切、缓存命中徽章双行展示、评审「第几轮第几次」双计数与日志回退标注、评审裁定与严重级别中文化、快捷配置弹窗开关点击与落盘、任务总计的事件日志回退。

1.0.0 的七项能力也各有回归用例：状态文件往返/损坏/裁剪与重启续接、深拷贝避免重复计费；仓库配置的可信与篡改路径、glob 与越界文件、可信/不可信预检；场景预设覆盖三档且不关档；`--disable-slash-commands`/`--add-dir` 透传与各自回退一次；自检零提示词且拒绝跨站；增量复审的变化/未变化列表；自适应快审的 docs-only/tiny/敏感文件/裁剪/显式模型分支；软预算提醒与面板 `costGuard`；计划版本裁剪与事件还原、问题演进的同轮匹配与跨轮清空。

1.0.1 的八项边界修复与体验优化也各有回归用例：子目录送审仍以仓库根为基线且被本任务改过的 `.dsh-agy.json` 一律不可信；`baseHeads` 按仓库根归一；自适应快审拆成「文档分支 + 极小源码需显式开关」并给文档加上限；软预算计入思考 token；续接会话按调用次数与 `num_turns` 双计数轮换；缓存命中率改为 `cached/(input+cached)` 且不再被 `Math.min(100,…)` 掩盖；续接调用的 `result.usage` 只记净增量；插件页一键场景写一次、用量可手动刷新并显示思考 token；编排面板与运行中工具卡共用每会话一个轮询、工具卡可直接中止。

0.9.0 的三项能力跃升也各有回归用例：预检命令失败时只跑预检、不启动 agy，超时同样不启动，超长日志保留尾部失败断言，通过时证据进入提示词与评审记录；运行中 `step_update` 增量发布为 `live.activity`，调用结束后 live 回 idle，排队兄弟结束会把活动交还；修订号是整套快照的摘要（记录、席位路由、预算、默认、子代理数与模式切换都会失效，未变才 304）；面板的实时活动行、四个控制按钮、finding 一键复制、放行原因与无 `onAction` 时不渲染死按钮；带预检前缀的评审文本仍能解析出判定与问题。
