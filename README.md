# 反重力规划模式 / Antigravity planner mode

给 DSH（DeepSeek Harness）加一个模式：判断交给本机 **反重力 CLI（Antigravity CLI，`agy`）**，干活交给 **DSH**。三档 agy 模型与子任务预算**持久化保存**，新任务直接沿用；对话前、对话中都能用快捷配置随时改。

**最要紧的一条**：dsh 干完的活质量不由 dsh 自己说了算 —— 交付前必须过 `agy_review`，agy 给结构化判定（pass / fail）和按严重度排的具体问题。有 blocker 或 major，这活就不算完。

右侧边栏还有一页**编排面板**：三档席位、质量闸门（含运行中活动与人工裁决）、agy 计划（多版本可回看）、逐轮评审（含问题新增/仍存在/已消除）、调用轨迹与步骤流都在那一页，见[编排面板](#编排面板)。

1.0 起，任务状态（会话、评审基线、花费、路由与预算）会持久化到 `$DSH_HOME/agy-mode-state.json`，DSH 重启后继续上次的上下文；仓库可以在 `.dsh-agy.json` 里声明自己的评审红线和噪声目录；`agy_review` 可以按改动规模选用快问档，并受成本软上限提醒。

继承「标准模式」的全部工具，额外加五个工具和两道强制：

| 工具 | 作用 |
|---|---|
| `agy_consult` | 让 `agy` 只读地跑一轮：`mode: plan` 出实现方案（规划档），`mode: quick` 便宜快答，`mode: review` 出文字批评。 |
| `agy_review` | 质量闸门：默认自己收集工作区 diff（含新增未跟踪文件、任务内提交，非 Git 目录自动改用文件快照）直送 agy，返回结构化 `verdict` 和 findings（blocker / major / minor / nit）。送审前会先跑配置的本地预检；仅文档/极小改动可按策略降级到快问档，并把降级原因写进结果与面板。可选 `screenshots` / `artifacts` 让 agy 当面看渲染图与产物。 |
| `agy_models` | 列出本机 `agy` 认的模型 id、思考强度档位与当前默认路由。 |
| `agy_routes` | 记录你在开工时选定的本任务 `agy` 模型与强度覆盖，供后续轮次与子任务自动继承。 |
| `agy_delegation_budget` | 记录你关于子任务的决定：开不开、同时几个、递归几层。不记录时沿用插件里的默认预算。 |

两道强制：

1. **质量闸门**（`agy_review`）—— 改过东西的回合不能直接结束，没有审核就收尾会被塞一条指令要求先审；agy 判 fail 之后闸门不打开，除非后续审核通过。
2. **子任务预算**（默认预算或 `agy_delegation_budget`）—— 派活前实时按存活子任务数与调用者深度校验。

```
┌─ 你（随时可改：标题栏 agy 胶囊 / `/agy` / 插件页）──┐
│ agy 三档模型与强度、子任务预算，默认已保存好          │
└───────────────┬─────────────────────────────────────┘
                ▼
   agy 规划（只读）──► dsh 实现 ──► agy_review ──► 汇报
                                      │
                          blocker/major？改完再审
```

---

## 目录

- [模式名与语言](#模式名与语言)
- [它和其它模式的区别](#它和其它模式的区别)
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

## 模式名与语言

模式选择器里固定显示 **反重力规划模式**，描述也是一句中文，不随界面语言变化。

之所以是字面量而不是 `!!js`：preset 这一行声明了 `EntryGroup`，loader 对这类行整块跳过 `!!js` 求值（它要等子插件各自激活才求值），而插件自己的 schema 又要求 `name` 是字符串，早期版本据此动态换名时在 DSH 0.2.2-rc.5 上报 `expected string but got [object Object]`。

插件页里的标题与说明不受影响，仍来自 `locale/zh.json` 与 `locale/en.json`，由 DSH 自己的本地化机制切换（中文界面显示「反重力规划模式」）。

## 它和其它模式的区别

| | 标准模式 | 本模式 |
|---|---|---|
| 谁做技术判断 | DSH 自己 | `agy`（本机反重力 CLI） |
| 谁动文件、跑命令、跑测试 | DSH | DSH（不变） |
| 成品质量谁说了算 | DSH 自己 | `agy_review` 的结构化判定 |
| 没审核就收尾 | 可以 | 会被拦住，要求先审 |
| 开工前是否先问模型/强度 | 否 | 默认不问，沿用已保存的配置（可开关） |
| 子任务预算 | 宿主设置 | 你在会话里当场定，且有硬拦截 |

`agy` 始终以自己的 **只读 plan 模式** 运行（`--mode plan`，即使给了 `--dangerously-skip-permissions` 也写不了文件 —— 本机实测确认）。所以规划与审核是它唯一能做的事。

## 安装

需要本机已装好并登录 `agy`（`agy --version` 有输出、`agy models` 能列模型）。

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

装好后重启一次 DSH，新建任务时在模式选择器里选 **反重力规划模式**。

## 配置

### 在插件页改模型、子代理预算与行为开关

**插件 → dsh-agy-mode** 页面顶部有一张「agy 模型与思考强度」卡片：规划、快问、审核三档各有一个模型输入框和强度下拉框。改完立即保存，**下一次 agy 调用就生效**，不用新建任务、不用重启。

模型是输入框而非下拉，因为 `agy models` 是按账号和 CLI 版本返回的（本机 27 个，且会变）；卡片上有「列出本机可用模型」按钮，读到的 id 以标签形式列出，点一下即填入你最后聚焦的那一档（点「重新读取」后按需刷新，不再靠每秒轮询）。

同一页还有「默认子代理预算」（是否允许子代理、最大并发、最大深度）与「启动与打断行为」（沿用默认配置跳过开场确认、发新消息时中止运行中的 agy）。

页面写的是 `agy-planner-config` 这个 Host 行，它只存这些选项，不注册任何工具，所以其它模式拿不到 agy 工具。

### 对话前 / 对话中的快捷配置

三处入口，改的都是同一份运行态，改完下一次 agy 调用即生效：

- **首页模式选择器旁**（`conversation.hero.options`）的 `agy` 胶囊 —— 对话开始前设置；
- **会话标题栏**（`conversation.session.header.actions`）的同款胶囊 —— 对话中随时改；
- **`/agy` 斜杠命令** —— 对话前后都能用，可搜索并直接切换某一档模型、一键开关子代理。

未开始对话时改动写入**全局默认**；已开始对话时改动默认只作用于**本次会话**（弹窗里可勾选「同时存为全局默认」），也可以「恢复全局默认」清掉本会话覆盖。

### `cordis.patch.yml` 里的其它设置

`agy-planner` 行（preset 内）：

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

`agy-planner-config` 行（Host 层）存插件页编辑的那批字段：`planModel` / `planEffort` / `consultModel` / `consultEffort` / `reviewModel` / `reviewEffort`，`defaultAllowSubagents` / `defaultMaxChildren` / `defaultMaxDepth`、`skipStartupQuestions`、`interruptOnUserMessage`，评审前预检 `preflightCommand` / `preflightTimeoutSeconds`，仓库配置开关 `allowRepoConfig` / `allowRepoPreflight`，CLI 联动 `disableSlashCommands` / `allowedRoots` / `passAllowedRootsToCli`，自适应评审 `adaptiveReview` / `adaptiveMaxLines`，以及软预算 `softCallLimit` / `softTokenLimit`。优先级：单次调用参数 > 本任务 `agy_routes` / `agy_delegation_budget` > 插件页默认 > 内置默认。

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

反重力规划模式多了一页**编排面板**，放在右侧边栏：它把这一任务里 agy 与 DSH 的分工摆出来，省得你从对话流里一段段翻；另外提供四个**只有你能点**的手动控制，模型自己调不到。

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

只有反重力规划模式的任务才有这页，其它模式既不显示入口、也不会为它保留一个标签页：

- 会话标题栏的 `◈ 编排`（在 `agy` 胶囊右边）；
- `/agy` 命令的第一项「打开编排面板」；
- **插件 → dsh-agy-mode** 页底部的「打开编排面板」按钮。

如果把一个任务切到别的模式，已经开着的编排页会自己关掉，不会把上一个模式的编排数据留在侧边栏里。

### 运行中进度与人工控制

agy 跑高思考强度时，面板顶部会多一行**当前活动**：最新一条 `step_update` 的步骤号、类型、状态与一小段输出，工具卡片里也会同步显示。这些事实来自运行中对 stdout 的增量读取，不是等进程结束再补。

闸门下方（agy 运行中、有可续接会话、或闸门已停下时）出现控制按钮，全部只由你点击触发：

| 控制 | 作用 |
|---|---|
| 中止运行中的 agy | 与「发新消息打断」走同一条中止路径，直接杀掉本任务所有在跑的 agy 子进程。 |
| 续接轮数 + 重置 agy 会话 | 显示 `续接 7/12 轮`；点击丢弃本任务会话，下一次 agy 调用冷启动。 |
| 接受现状放行 | 仅在闸门 `已停下`（连续失败到上限）时出现，可填原因；放行会清掉未解决项并记录原因，之后再有真实改动会重新变脏。 |
| 重置轮次继续修复 | 保留未解决项、轮数归零并进入新验收轮次，收尾提示会再次要求修复与复审。 |

这些动作走 `POST /api/agy-mode/orchestration`，与 GET 同一套鉴权（`connection.requestRejection`、无该服务时仅 loopback），并额外做同源校验；没有加载规划端运行时的 Host 会返回 `409 controls-unavailable`，而不是假装成功。

### 计划版本与问题演进

- 每次 plan 档答复都会记为一版（最多 5 版），面板可切换回看：方案中途被调整时，能看清是哪一版、改了什么。
- 同一验收轮次内，评审问题会与上一轮比对：`新增` / `仍存在`，并列出上一轮有、本轮已消失的 `已消除`。跨轮次（pass 之后的新一轮）不比较，避免把没评审过的修改算作已修复。

### 数据从哪来

面板读的是 `GET /api/agy-mode/orchestration?sessionId=…&sinceRev=…`，一页只发一个请求，agy 在跑时每 2 秒刷新、空闲时 6 秒。任务状态同时写入 `$DSH_HOME/agy-mode-state.json`，重启后的会话、基线、花费与路由/预算从那里恢复。快照带一个由「共享记录 revision + 整份快照摘要」组成的修订号：记录、事件、席位路由、预算、默认、运行中子代理数与模式任一变化都会让它失效，全都没变时才回 `304 Not Modified`，长任务不再每两秒重传整页。它把两份事实合在一起：

- **运行中的共享记录**（Host 与 preset 两侧共读同一份对象）：精确的档位、耗时、token、实时闸门与预算；
- **会话事件日志**：DSH 重启后内存记录没了，面板仍能从日志还原调用轨迹、评审轮次与计划，这类字段旁边会标「来自会话日志」。

面板上的模型、强度与预算仍走点击席位弹出的快捷配置、`/agy` 或插件页修改；闸门状态只有 `agy_review` 的判定算数，唯一的例外是你在闸门停下后明确点的「接受现状放行」，且会记录原因。

## 任务状态持久化

任务级状态写在 `$DSH_HOME/agy-mode-state.json`：agy 会话 id 与轮数、任务开始前的 HEAD、累计花费、每日用量、本任务的模型/预算覆盖，以及最近一次调用观测到的 CLI 工具数。写入是原子替换并做了去抖，最多保留 200 个任务根、400 条基线与 30 天统计。

重启 DSH 后：

- 续接同一个 agy 会话，不再冷启动重读仓库；
- 任务前已 commit 的改动仍在评审 diff 里（基线还在）；
- 花费与今日/近 7 天统计继续累计，不会归零。

闸门轮次、运行中的调用与非 Git 文件快照**不**持久化——它们要么是瞬时的，要么太大，重启后按需重新采样。删掉这个文件即可彻底重置。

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

插件页与快捷配置弹窗提供三个预设，只改三档模型与强度、不关任何档：

| 场景 | 规划 | 快问 | 审核 |
|---|---|---|---|
| 快速省钱 | `gemini-3.8-flash` / medium | `gemini-3.8-flash` / low | `gemini-3.8-flash` / medium |
| 日常均衡 | `gemini-4-hydrogen` / high | `gemini-3.8-flash` / low | `gemini-4-hydrogen` / high |
| 严格把关 | `gemini-4-hydrogen` / xhigh | `gemini-4-hydrogen` / medium | `gemini-4-hydrogen` / xhigh |

在 `/agy` 里同样可以直接选场景；保存时按当前作用域生效（空白会话写全局默认，进行中的会话写本任务覆盖）。

### 自适应快审（默认关闭）

打开 `adaptiveReview` 后，`agy_review` 会对**仅文档**或**极小改动**（默认 ≤ 30 行、≤ 3 个文件）使用快问档模型，但：

- 仍走同一套 JSON Schema、同一套 blocker/major 判定与同一个收尾闸门，只是模型不同；
- 显式传了 `model` / `effort`、带截图或产物、失败后的复审、diff 被裁剪、改了配置/锁文件/CI 等敏感文件时，一律保持审核档；
- 降级原因写进工具结果、评审记录与面板（`降级快审 · docs-only` / `降级快审 · 14 lines`）。

### 环境自检（`/agy` 之外的手动入口）

插件页「环境自检」按钮运行一次零额度诊断：实际解析到的 agy 路径、版本、登录状态、CLI 能力（stdin / stream-json / json-schema / `--disable-slash-commands` / `--add-dir`）、最近一次真实调用观测到的工具数，以及持久化状态文件的位置与条目数。它只跑 `--version` / `--help` / `models` 三个不消耗额度的子进程，不发送提示词、不轮询。

### 成本软上限与累计用量

- `softCallLimit` / `softTokenLimit`（0 = 关闭）是**软**限制：超过后在工具结果与编排面板标黄提醒，不拦截调用。
- 插件页显示今日与近 7 天的累计调用数、token 与缓存命中率；这些数字来自持久化状态，跨 DSH 重启累计。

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
- 子任务预算有两层：插件页的是**持久默认**，`agy_delegation_budget` 或快捷配置改的是**本任务覆盖**（内存态，不落盘，随 DSH 重启清空）。
- 非 Git 目录（新建原型、临时文件夹）走文件快照：容量 200 个文件、深度 6 层；超出部分会在提示词里说明被截断。
- 单次咨询的提示词默认经 **stdin 管道**传入，因此不受命令行参数长度限制（Linux 120KB / Windows 26KB 那道上限只影响回退路径），代码片段也不会出现在系统进程表里。
- 等待 agy 期间如果你发了新消息，运行中的 agy 子进程会被中止并回一条打断说明（可在插件页关掉）。
- 对话流里的 `agy_consult` / `agy_review` 有专属工具卡片：运行中显示档位、模型与秒表，结束后显示 PASS / PASS with notes / FAIL 与可折叠的问题列表。
- 本模式不改变 profile 的权限策略；沙箱与审批设置仍然决定 DSH 自己能做什么。
- 每次咨询受 `timeoutSeconds` 与一小时工具超时双重限制。
- 每次调用的 token 花费会累计并在结果里回报（`agy so far: N call(s), X in (Y% cached), Z out`）。
- 编排面板平时只是视图，不参与收尾判定；四个手动控制（中止、重置会话、放行、重置轮次）只有用户点击才会改变状态，模型没有任何工具能触发它们。内存记录随 DSH 重启清空，此后只剩事件日志能还原的调用、评审与计划，这些字段会标「来自会话日志」；重启前的精确耗时、token 与实时活动不再可见。
- 面板按任务（根会话）聚合：在子代理会话里请求同一页，看到的是它所属任务的席位、闸门与预算。

## 验证情况

见 [docs/VERIFICATION.md](docs/VERIFICATION.md)：记录了本机实测过什么、哪些还没验。

简要：质量闸门用故意写错的代码测出 `fail` + blocker，用正确代码测出 `pass`；收尾拦截在「改过东西」时触发一次、同回合不重复、审核后不再触发、失败的工具调用不会误触发；五个工具与子任务预算的判定路径全部通过。1.0.0 起 `npm test` 共 **237 项**，覆盖 shell 指纹、审核期间并发改动、`cwd` 白名单、超大中文 diff 的字节截断与 `diffMaxBytes` 上限、无提交仓库的暂存改动、编辑器目录过滤、未跟踪符号链接的跳过、非 Git 工作区快照与截图路径校验、stdin 提示词与 `--print` 回退、用户新消息打断（含排队中的调用）、折叠 `notice` 形态、快捷配置接口（含跨站与 `Origin: null` 拒绝、非默认端口 Origin 拒绝、会话级行为开关落库）、`/agy` 命令（含快问档切换）与两个 toolview 的注册、审核通过后基线前移、干净仓库不再多跑 `git diff`，配置行的服务注册（`provide` 契约）、模型目录读取、按需刷新与卸载清理，以及编排层：共享记录的增删与上限、闸门快照的六种状态、快照从事件日志还原调用/评审/计划/闸门、路由的鉴权与方法门、子会话归到根任务、内存记录优先于日志、运行时的调用/计划/评审/闸门发布（含失败调用收尾），和客户端编排页的注册（无 guide 入口）、八个区块的渲染与插件页入口的显隐。0.8.1 的加固项也各有回归用例：无 `schema` 时 JSON 答复保留为文本、`init` 会话 id 回退、中文与空格路径进出 diff、登录/限流/503 的失败分类与会话保留、只有不可续接才冷启动、symlink `cwd` 的复用、`stdin→argv` 回退仍保留评审尾段、审核中状态的实时发布、队列取消后的 `live` 回弹、评审耗时与 tokens、配置写盘生命周期、自定义 CLI 路径、快捷配置宿主选择与评审轮次钳制。

预设漂移检测：`npm run check:drift` 会把本包 `cordis.patch.yml` 的插件清单与已安装 DSH 的 `preset-standard` 逐条比对（含分组子项），出现缺失、多余或改名的插件即报错退出非零。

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

0.9.0 的三项能力跃升也各有回归用例：预检命令失败时只跑预检、不启动 agy，超时同样不启动，超长日志保留尾部失败断言，通过时证据进入提示词与评审记录；运行中 `step_update` 增量发布为 `live.activity`，调用结束后 live 回 idle，排队兄弟结束会把活动交还；修订号是整套快照的摘要（记录、席位路由、预算、默认、子代理数与模式切换都会失效，未变才 304）；面板的实时活动行、四个控制按钮、finding 一键复制、放行原因与无 `onAction` 时不渲染死按钮；带预检前缀的评审文本仍能解析出判定与问题。
