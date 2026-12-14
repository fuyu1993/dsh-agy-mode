# 反重力规划模式

给 DeepSeek Harness 加的一个 Agent 模式：继承标准模式，把活分成两半——本机反重力 CLI（`agy`）负责判断，DSH 负责执行。质量签收由 agy 说了算，并且由模式强制，而不是交给 DSH 自己评价自己的活。

## 与标准模式的区别

| | 标准模式 | 本模式 |
|---|---|---|
| 技术判断 | DSH | `agy` |
| 编辑、命令、测试、提交 | DSH | DSH |
| 质量签收 | DSH | `agy_review` 的结构化判定 |
| 未审核就收尾 | 允许 | 被引导回审核 |
| 模型与思考强度 | 无 | 三档 agy，持久化，随时可改 |
| 子任务预算 | Host 设置 | 持久默认 + 本任务覆盖，且强制执行 |
| agy 实时进度 | 无 | 内嵌工具卡片显示耗时，结束后给判定 |
| 编排视图 | 无 | 右侧边栏编排页：席位、闸门、计划、评审、调用与步骤 |

本包插入两行。`preset-agy` 声明与标准模式相同的 23 个插件，另加 `agy-planner`，把五个工具全部注册在 preset 内部，因此其它模式拿不到它们。

纯粹的底层工具单独成文件：`agy-git.js` 放提示词预算、`git status`/diff 解析、未跟踪文件过滤与非 Git 快照；`shared.js` 放各处共用的 `boundedSet`、工具集合、`liveDescendants` 与向上找 `.git` 的 `findRepoRootSync`（零依赖叶子，任何服务端模块都可以引用它）；`review-parser.js` 放 `agy_review` 渲染文本的唯一解析实现，服务端直接 import，客户端由 `scripts/sync-client-shared.mjs` 生成同一段源码。`index.js` 引入并继续对外导出这些辅助函数。这样拆不是为了好看，而是这些辅助函数恰好都能在不装 DSH 的机器上测。

第二行 `agy-planner-config` 位于 Host 层，只保存那些选择项——这正是插件页能编辑它们的原因：设置服务只投影 profile 的 patch 条目，而 preset 的 `plugins` 列表不是。

## 模式名与语言

preset 的 `name` 与 `description` 是写死的中文字面量：

```yaml
name: 反重力规划模式
description: 本机反重力 CLI（agy）负责规划、评审与质量签收，……
```

它们不能写成 `!!js`。`@deepseek-ai/dsh-agent-preset` 设置了 `static [EntryGroup.key] = true`，子表达式会留给各自的插件处理，于是 loader 对整行 config 跳过 `interpolate`（`loader/lib/index.js` 的 `internal/config` 钩子）。而插件自己的 Config 仍要求 `name: z.string()`，表达式到达 schemastery 时是 `{ __jsExpr }`，激活会以 `$.name expected string but got [object Object]` 失败——早期版本曾这样读取界面语言，在 0.2.2-rc.5 上正是这么坏的。

`locale/zh.json` 与 `locale/en.json` 仍携带插件页的标题与说明，遵循 DSH 自己的语言机制。

## 开工：先沿用默认配置，只在需要时提问

三档 agy 路由与子任务预算都持久化在 `agy-planner-config` 行上，新任务直接从这些值开始，而不是从一串提问开始。模式把这份状态作为系统提示变量（`agy_startup_policy`）发布，告诉 DSH 直接开工，只有真正的歧义才用 `ask_user_question`。

关掉**「沿用默认配置（跳过开场确认）」**就回到旧流程：先拉 `agy_models`，用 `ask_user_question` 一次问清 agy 路由、子任务预算以及方案里查不到的信息，再把答案通过 `agy_routes` / `agy_delegation_budget` 记下。

子任务守卫始终生效：本任务的答案优先，否则用持久默认值，并且仍会实时检查存活子任务数与调用者深度。

## 不打开插件页也能配置

三个入口写的是同一个 Host 路由（`GET/POST /api/agy-mode/config`），因此不会互相打架：

- 首页模式选择器旁的 `agy` 胶囊（`conversation.hero.options`）；
- 会话标题栏里的同款胶囊（`conversation.session.header.actions`）；
- `/agy` 斜杠命令，可搜索模型、切换子代理预算。

对话开始前的写入落在全局默认；对话中则成为本次会话的覆盖，并可选「同时存为全局默认」。会话覆盖会在胶囊上显示一个圆点，也可以恢复成全局默认。

## 实时进度与打断

`agy_consult` 与 `agy_review` 注册了 `tool.call.toolview`，所以对话行本身就显示档位徽标、模型与用时；结束后显示判定（`PASS`、`PASS with notes`、`FAIL`）与可折叠的问题列表。token 统计也以 `agy so far: …` 的形式随每次回答带回。运行中的卡片还会显示最新一条活动（步骤号、类型、状态与一小段输出）：`runAgy` 在进程运行时按 offset 增量读取 stdout，只把完整行交给解析器，`step_update` 节流写入共享记录。跨回合的总览不放在对话流里，而是右侧边栏的编排页（下一节）——旧版的运行看板已经删除，取代它的是这一页。

调用进行中若来了真实的用户消息，`agent/inbox/inserted` 会中止那个 agy 子进程并返回一条打断说明，让 DSH 先回答新消息，而不是把旧活干完。折叠通知（`source.kind === 'plugin:agy-mode'`）不会触发它，这个行为在插件页有开关。

## 编排面板

右侧边栏的编排页回答一个问题：这一轮任务到底是怎么分工的？它由四个小模块拼成，边界按"谁能看见什么"划：

```
index.js（preset 内）──写──┐
                          ├─ orchestration-store.js（共享记录，Symbol/服务单例）
config-runtime.js（Host）─┘                 │
                                            ▼
                            orchestration-snapshot.js（纯函数：事件 + 记录 → 快照）
                                            │
                                            ▼
                 orchestration-http.js（GET /api/agy-mode/orchestration）
                                            │
                                            ▼
                        client.js（右侧栏 Tab：轮询 → 八个小节）
```

- **共享记录**（`orchestration-store.js`）挂在 `agyRuntimeState` 上，和 `agy_routes` / `agy_delegation_budget` 用同一份对象：preset 侧写调用、计划、评审、闸门、实时活动、仓库策略摘要与会话轮数，Host 侧的路由读它。记录是有上限的快照（40 次调用 / 24 轮评审 / 200 个任务根），读出去的是深拷贝，所以两侧不会通过引用互相改坏。**记录本体不落盘**——重启后调用/评审/计划由日志还原；但闸门另有一份持久化的「durable half」，挂载时先水合再发布，所以重启后第一屏就能看到上一轮留下的阻塞态（见「任务状态持久化」）。
- **快照组装**（`orchestration-snapshot.js`）是纯函数：`buildOrchestrationSnapshot({ events, record, defaults, routes, budget, … })`。内存记录在就用记录，否则从会话事件日志还原调用轨迹、评审轮次、计划与闸门，并在 `derived` 里逐项标记来源。闸门的派生版会变弱（读文件也会像改动），所以路由把 `derived.gate` 交给客户端，面板上标「来自会话日志」。
- **路由**（`orchestration-http.js`）做两件事：`GET` 返回快照，`POST` 执行面板的手动控制。两者沿用 config 路由的鉴权（`connection.requestRejection`，没有该服务时只认 loopback），`POST` 额外做同源校验。快照带 `revision = 记录修订号-快照摘要`，`sinceRev` 相同直接回 `304`；摘要覆盖整份快照，所以记录一写（调用、闸门、活动）、席位路由/预算/默认改动、子代理增减或模式切换都会让它失效。子会话的请求会先归到任务根——一页编排只属于一个任务。参数缺 `sessionId` 是 400，会话不存在是 404，没有 bridge 是 503，没有运行时控制是 409。
- **客户端**（`client.js`）用 `createSnapshotHub()` 做**每会话一条轮询通道**（计时器、在途请求、`revision` 与最后快照都在通道里，面板与运行中工具卡按引用订阅，最后一个订阅者离开才停表并 abort），再注册 `sidebar.right.pane.tab` 与 `.title`，`kind` 是 `agy-mode/orchestration`，`id` 是 `dsh-agy-mode/orchestration`。**不带 `guide` 条目**：右侧栏的 guide 是全局的，挂上去等于在每个模式里都广告一个本模式才能用的页面。入口只有三处模式内入口（标题栏 `◈ 编排`、`/agy` 命令首项、插件页底部按钮）。

模式门控有三层：

1. 入口按 `config` 路由返回的 `active` 显隐，其它模式的标题栏不会出现 `◈ 编排`；
2. 页面打开后仍会读一次 `config`；已知预设不是 `agy` 时不再轮询；
3. 若快照返回 `active: false`（例如切模式发生在页面已打开之后），页面渲染一句提示并调用标签页自己的 `close()`，不把上一个模式的编排数据留在侧边栏。

八个小节的意义：**席位**（三档实际路由 + 来源，点击进快捷配置）、**质量闸门**（状态、轮数、未审目录、收尾拦截、未解决项，以及 `.dsh-agy.json` 的实际生效状态、运行中活动与四个手动控制）、**agy 计划**（最近一次 plan 档答复）、**评审**（最近一轮 + 可回看的轮次串）、**清单**（`todo/write` 的最新一版）、**agy 调用**（档位、模型、耗时、token，失败可展开原始报错）、**子代理预算**（生效值、来源、在跑数量）、**步骤**（本回合工具步骤，agy 标 planner、其余标 executor）。

面板上有四个手动控制，全部只由用户点击触发：**中止运行中的 agy**、**重置 agy 会话**（旁边显示 `续接 7/12 轮`）、停下后的**接受现状放行**（记录原因，下一次真实改动会重新变脏）与**重置轮次继续修复**。实现上它们不是工具：preset 侧把 `interrupt` / `resetConversation` / `acceptStalled` / `resetRounds` 作为普通函数发布到 `agyRuntimeState.controls`，Host 路由的 `POST` 直接调用，因此模型没有可达入口，DSH 也不能自行放行。

## 任务状态持久化

`state-store.js` 把任务级状态写到 `$DSH_HOME/agy-mode-state.json`（原子写、250ms 去抖、200 个任务根 / 400 条基线 / 30 天统计的裁剪）。保存的是：会话 id、轮数与调用次数（`invocations`）、该会话已计入的累计用量水位线（`usage`）、任务开始前的 HEAD、累计花费、每日用量、路由与预算覆盖、最近一次 CLI `init` 观测到的工具数，以及**质量闸门的持久化半份**（脏目录 ≤32 个、未解决项与上一轮问题 ≤12 条、轮次、验收周期、停滞与人工放行原因；1.0.3 起）。闸门不保存正在进行的审核计数与「本轮已提醒」游标：前者随旧进程一起消失，后者在重启后回合号可能复用，保存反而会吞掉本该发出的引导。运行中的调用与非 Git 文件快照仍不落盘——它们是瞬时状态或整棵树。

写入是**读-合并-写**而不是整份覆盖（1.0.3）：同一 profile 的两个 DSH 窗口可以共用一个 `$DSH_HOME`，所以文档带单调 `revision` 与本实例 `writerId` 来识别「别人改过」，键值表按 key 做 last-writer-wins（依据脏键/删除键），加法统计按「磁盘基准 + 本实例待写增量」重建，绝不把本地总数再加到磁盘总数上。Windows 上 `rename` 被占用时先退避重试，仍失败则用 `copyFileSync` 原位覆盖，路径不会出现「先删除再重命名」的空窗。

挂载点选在 Host 行的 `createRuntimeState()`：它比 preset 子行活得久，config 路由与预设侧读到同一份对象。预设侧启动时把持久化值灌进自己的同步 Map，之后每次写都镜像回存储；存储对外只发深拷贝，否则预设侧对花费的 `+= 1` 会直接改到存储，下一次写入时重复计数（这也是测试里专门钉住的一条）。

## 仓库级评审策略

`.dsh-agy.json`（在评审目录，通常是仓库根）与代码一起走：追加 rubric、默认 focus、忽略/降权 glob、预检命令。解析全部有上限，并且拒绝符号链接、超限文件与越界解析。两个安全决定：

- `allowedRoots` 在该文件里被明确忽略。agy 以 `--dangerously-skip-permissions` 只读运行，能读任何被指向的目录；如果 agent 能通过改仓库文件扩大这个范围，会话沙箱就形同虚设。放宽目录只能来自插件页。
- `preflightCommand` 只有用户显式打开开关、且 `.dsh-agy.json` 没有被本次改动修改时才执行。更一般地，只要该文件出现在本次改动里，它的预检、忽略与降权规则全部不生效，提示词会说明“该文件在本次任务中被修改过”。rubric/focus 一并丢弃，避免被改过的规则影响评审。
- 可信判定是 fail-closed 的（1.0.1）：`trusted` 必须同时满足「该文件在工作区干净」与「`git diff baseHead -- .dsh-agy.json` 为空」，`baseHead` 是**按仓库根归一**的任务基线（`baselineDir()`）。拿不到基线时不会退回「信任」，而是把规则全部关掉并把原因（`changed-since-baseline` / `dirty` / `no-task-baseline` / `git-failed`）写进警告。归一的动机是：任务在仓库根提交、而 `agy_review` 收到 `cwd: .../packages/a` 时，旧的按调用目录建键会查不到基线（diff 丢提交、策略文件被误信）。`baselineDir()` 用向上找 `.git` 的方式实现，不额外 spawn `git`，因为它跑在每次写调用与预检之前。

`ignoreGlobs` 命中的文件不进 diff、不读未跟踪内容，并在提示词里报跳过数量；`downweightGlobs` 只影响大 diff 被裁剪的先后，不改变内容是否送审。

评审结束前（1.0.3 起）这份策略的实际结局会发布给编排面板与快捷配置弹窗：`trusted` 列出生效字段与被忽略的路径数，`degraded` 给出降级原因（`changed-since-baseline` / `dirty` / `no-task-baseline` / `git-failed`）与第一条告警，解析失败显示 `invalid`，开关关闭显示 `disabled`，没有文件则整行不渲染。自检的 `repoConfig` 也改为从仓库根向上查找，并在有任务记录时合并运行时的实时结论。

## 自适应快审与成本护栏

`adaptiveReview`（默认关闭）只对首轮、diff 模式、无显式 model/effort、无截图/产物、diff 未被裁剪、未改敏感文件（配置、锁文件、CI、`.dsh-agy.json`）的**纯文档**改动把审核路由到 consult 档，且文档本身有上限（默认 ≤ 400 行、≤ 20 个文件，`adaptiveDocsMaxLines` 可调）。极小**源码**改动是另一个开关 `adaptiveTinyCode`（默认关闭，`adaptiveMaxLines` 默认 30 行）：几行改动不等于低风险，鉴权、条件判断与 SQL 都可能只有几行，所以默认不因行数少降档。流程本身不变：同一个 `REVIEW_SCHEMA`、同一个 `resolveVerdict`、同一个收尾闸门，只是模型换了；`renderReview` 的 footer、评审记录与面板都会注明 `adaptive: consult (…)`，不会静默降级。

`softCallLimit` / `softTokenLimit` 是软上限：超过后工具结果追加 `⚠ agy budget warning`，快照带 `costGuard` 供面板标黄，但调用不会被拒绝。token 口径是**输入+输出+思考**（1.0.1 起），因为高强度档位下 `thinking` 占比很大。每日用量同时写入持久化文档，插件页展示今日与近 7 天累计（含思考）并带手动刷新。

## 手动自检

`POST /api/agy-mode/doctor` 与写操作同一套鉴权（connection 裁决、loopback、同源）。它跑三个不消耗额度的子进程：`--version`、`--help`（推断 stdin / stream-json / json-schema / `--disable-slash-commands` / `--add-dir`）、`models`（登录与模型数）；工具数来自最近一次真实调用 `init` 事件上报并持久化的值，所以冷启动时显示“未观测”。没有后台轮询，没有提示词调用。

## 计划版本与问题演进

`recordPlan` 保留最近 5 版，`plan` 字段仍是最后一版以兼容旧读者；事件日志也能按顺序还原多版。面板在多于 1 版时出现版本 chip。

问题演进只在同一验收轮次内比较：先按文件（大小写与斜杠归一）过滤，再用行距 ≤ 5 且问题文本 Jaccard ≥ 0.35，或无行号时 Jaccard ≥ 0.6 做贪婪 1:1 匹配；匹配到标 `仍存在`，未匹配标 `新增`，上一轮未被匹配的进入 `resolvedFindings`（面板「已消除」）。pass 之后新轮次不比较，避免把未评审的改动当作已修复。

## 工作流

1. DSH 先读仓库，拼出一份自包含的简报。
2. `agy_consult` 以 plan 档返回实现方案。agy 看得到仓库，但看不到这段对话。
3. DSH 用自己的工具实现，并按项目既有的方式验证。
4. `agy_review` 对改动给出结构化判定。
5. blocker 与 major 修完再审；minor 如实汇报。

模式强制第 4 步：改过工作区的回合，在 `agy_review` 跑过之前不能收尾。这个强制是一条引导指令，不是硬失败，所以明确表示不要审核的用户仍可以结束任务。

## 审核契约

`agy_review` 把一个 JSON Schema 交给 agy 的 `--json-schema`，再读回 `structured_output`：

```json
{
  "verdict": "pass" | "fail",
  "summary": "...",
  "findings": [{ "severity": "blocker|major|minor|nit", "file": "...", "line": 1, "problem": "...", "fix": "..." }]
}
```

判定由插件而不是模型决定：任何 blocker 或 major 都强制 `fail`。只有 minor 的 `pass` 渲染成 `PASS with notes`。agy 没返回结构化输出时，工具直接报错，而不是猜一个判定。

### 送审前的本地预检

`preflightCommand`（Host 行，插件页可编辑）会在收集 diff 之前由插件自己在评审目录里执行：失败或超时（默认 180 秒）时把退出码与日志尾部作为错误退回，不启动 agy、不消耗额度、不记录一轮评审；通过时把命令、耗时与输出尾部并入送审提示词，并写进评审记录与工具结果。命令是任意的 shell 行，只在你配置后运行。

提示词把 agy 的判断范围限定在需求原文上，所以需求没覆盖到的限制只算 minor 而非 blocker。实测效果：同一段故意宽松的代码，加上这条约束后从 `fail`（major）变成了 `pass`（minor）。

### 判定失败，闸门不打开

审核失败属于「活没干完」，不是「闸门已清」。闸门只在 `pass` 时打开；在那之前，收尾会被引导回去，并点名还挂着哪几条问题。`fail` 却一条问题都没给，同样锁住闸门，按一条 major 处理。

连续失败到 `maxReviewRounds` 后，模式停止引导，改为要求把分歧如实汇报给用户，这样卡住的循环最多花三次调用，而不是无上限地烧。

### 默认送 diff

插件默认自己收集改动——`git diff HEAD` 加上 porcelain 文件列表——塞进提示词。作者描述有就一并带上，但审核的对象不是描述，而是 diff。

这么做的依据：同一份改动把 diff 放进提示词审核耗 10913 token；让 agy 自己去仓库里重新发现耗 10807 token，而且只转 1 轮、一个文件都没读就答完了。钱一样多，答案却无从验证。需要跨文件追踪调用方时，用 `scope: "repo"` 退回探索模式。

## 成本

三档，因为所有调用都用同一档强度，要么浪费要么太浅：

| 档位 | 谁在用 | 默认 |
|---|---|---|
| `plan` | `agy_consult`（默认档） | `gemini-4-hydrogen` / `high` |
| `consult` | `agy_consult` 且 `mode: quick` | `gemini-3.8-flash` / `low` |
| `review` | `agy_review` | `gemini-4-hydrogen` / `high` |

有两个事实决定了这套设计。其一，每次 `agy` 调用无论问什么都固定约 10.8k 输入 token，能调的杠杆是**调用几次**和**用哪一档**，不是措辞。其二，`agy` 能续接会话（`--conversation`），所以追问不必重新探索仓库。

会话按任务根节点归属，三档共用：规划、快查与审核面对的是同一个代码库，分开只会让 agy 把自己读过的再读一遍。换目录、超过 `maxConversationTurns`、或 CLI 无法续接时，会话会被丢弃（无法续接的那次改为冷启动重试，而不是让任务失败）。

花费按任务累计，并以 `agy so far: N call(s), X in (Y% cached), Z out[, T thinking]` 回报。`X` 只是**未命中缓存**的新输入，`cache_read_tokens` 是并列的另一半（实测 `input: 28502 / cache_read: 57416`），所以命中率是 `cached/(input+cached)`、不做 100% 封顶；`thinking` 计入总量与软预算。续接调用（`--conversation`）的 `result.usage` 是整条会话的累计值，插件按会话条目上的水位线（`stream-parser.netUsage()`）只记本次增量，水位线随之持久化。

### 模型 id 自带强度

`agy` 的模型 id 以强度结尾（`gemini-4-hydrogen-high`），此时再传 `--effort` 会被判为冲突。所以带后缀的 id 优先、强度参数被丢弃；不带后缀的 id（家族名、编排模型）才吃 `--effort`。要让某一档真正切换强度，就得用不带后缀的 id。

## 要求与限制

- 本机必须装好并登录 `agy`；未登录时 CLI 只在 stderr 报错，插件会把它翻译成登录提示。
- `agy` 始终以 `--mode plan` 运行，即使给了 `--dangerously-skip-permissions` 也改不了仓库（实测确认）。
- agy 看不到这段对话，提示词必须自包含。
- CLI 接受时提示词走 stdin（`--input-format text`），从而绕开 argv 上限；不接受的旧版本一次性回退到 `--print` 并保持。
- 非 Git 工作区用有界文件快照审核（200 个文件、6 层），编辑器与构建产物过滤与 Git 路径一致。
- 持久预算是默认值；本任务的答案只存在内存里，Host 重启后回到默认，而不是一个过期的数字。
- 每次咨询都要花时间与额度；大改动建议一次审完。
- 任务状态持久化在 `$DSH_HOME/agy-mode-state.json`：会话、基线、花费与路由/预算恢复，闸门轮次、运行中调用与非 Git 快照不恢复。
- `.dsh-agy.json` 里能影响评审公平性的字段（预检、忽略、降权）只在本次改动没碰该文件时生效；`allowedRoots` 永远不从该文件读取。
- 自适应快审默认关闭，且只作用于首轮、无显式模型选择、无附件、未裁剪的文档/极小改动。
- 成本上限是软提醒，不拦截调用；累计统计基于本机状态文件，清掉文件即清零。
- 编排面板平时只是视图，不参与闸门判定；中止、重置会话、放行与重置轮次四个控制仅由用户点击触发，模型没有工具入口。它的记录随 Host 重启清空，之后由会话日志还原的那部分会标明来源。
- 编排页只在反重力规划模式的任务里出现：入口按预设显隐，切走模式时已打开的页会自行关闭。

## 验证

见 [VERIFICATION.md](VERIFICATION.md)。

## 默认路由

三档各有自己的模型与强度，放在 `agy-planner-config` 行上，插件页改完不用重启：

| 档位 | 谁在用 | 默认 |
|---|---|---|
| `plan` | `agy_consult`（默认档） | `gemini-4-hydrogen` / `high` |
| `consult` | `agy_consult` 且 `mode: quick` | `gemini-3.8-flash` / `low` |
| `review` | `agy_review` | `gemini-4-hydrogen` / `high` |

`agy_consult` 传 `mode: "review"` 时走 `review` 档（早期版本会掉进 `plan`，等于忽略了单独配置的审核路由），但仍以 `agy_consult` 这个工具名记录。

这些字段是 `volatile` 的，所以保存后修改下一次调用就生效，不必等到下个会话。优先级从高到低：调用自带的 `model`/`effort` 参数、本任务的 `agy_routes` 选择、插件页、内置默认。启动策略文本与快捷配置胶囊读的是同一份解析结果，因此三处永远一致。

## 插件页可编辑的配置

`agy-planner-config` 是本包的第二次挂载（它的根条目是 `dsh-agy-mode`），其 `Config` 只有外壳、没有机械：不注册工具、不注册钩子，只在 Host context 上发布一个 reader，preset 子行每次调用时用 `ctx.get('agyModeDefaults')` 取。

同一个包挂两次是故意的：一次挂载无法既避免把工具泄漏给其它模式，又被设置服务寻址。

因为 volatile 字段是 Loader 就地更新的稳定引用，reader 在调用时才解包。若在 `apply` 里把值抓下来，冻结的正是插件页想要改的那个值。

reader 上还挂了 `.delegation()`、`.behavior()`、`.preflight()`、`.reviewPolicy()`、`.guardrails()`、`.cli()`、`.repo()`、`.all()`，这样预算、预检、自适应策略、软上限、CLI 联动与仓库策略通过同一个对象到达，而老调用方用的 `agyModeDefaults(tier)` 形状不变。

## 预设清单漂移

`cordis.patch.yml` 镜像了标准模式的插件清单，所以 DSH 发布版新增或改名某个内置插件时，本包不会悄悄落后。`npm run check:drift`（以及一个测试）解析两个文件，把嵌套的 `cordis:group` 子项归到父 id 下，遇到缺失条目、多余条目或包名变化即失败。只允许 `agy-planner` 是多出来的那一个。检查按模块解析、`DSH_STANDARD_PRESET_PATH`、或打包后的桌面版依次定位 `@deepseek-ai/dsh-web-app/presets/standard.patch.yml`。

### 为什么根条目是配置行

浏览器半边是按 Loader 行发现的：`client-modules` 用 `exactPackageSpecifier` 收紧行的 `name`，凡是含 `/` 的（子路径、路径、scheme）一律返回空，所以只有名字正好是 `dsh-agy-mode` 的行才会带上本包的 `./client` bundle。0.4.2 没有这样的行（当时是 `dsh-agy-mode/config` 与 preset），插件页因此只显示 bundle、没有配置卡片。

于是根导出（`dsh-agy-mode`、`config.js`）就是配置行，五个工具挪到了 preset 子行挂载的 `dsh-agy-mode/planner` 子路径。client bundle 只由 Host 行提供一次，配置卡片也正该在那里。
