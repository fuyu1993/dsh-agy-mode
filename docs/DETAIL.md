# 反重力协同（跨模式）

[English version](DETAIL.en.md)

给 DeepSeek Harness 加的一层**独立于 Agent 预设**的外部规划、评审与质量闸门能力：本机反重力 CLI（`agy`）负责判断，DSH 负责执行。它可以叠加在 Standard / PTC / Creator / Minimal 或任意自定义预设之上，按会话独立开关；未开启的会话零侵入。质量签收由 agy 说了算，并且由插件强制，而不是交给 DSH 自己评价自己的活。

## 与宿主模式的关系

| | 宿主模式本身 | 开启反重力协同后 |
|---|---|---|
| 技术判断 | 宿主 persona / 工具 / 工作流 | `agy` 通过 `agy_consult` / `agy_review` 提供外部判断，不覆盖宿主 persona |
| 编辑、命令、测试、提交 | 宿主工具 | 宿主工具（不变；agy 只读） |
| 质量签收 | 宿主自己 | `agy_review` 的结构化判定 |
| 未审核就收尾 | 允许 | 被引导回审核（可按档位关闭） |
| 模型与思考强度 | 宿主设置 | 三档 agy，持久化，随时可改 |
| 子任务预算 | 宿主设置 | 持久默认 + 本任务覆盖，有子代理工具时强制执行；没有时不误报 |
| agy 实时进度 | 无 | 内嵌工具卡片显示耗时，结束后给判定 |
| 编排视图 | 无 | 右侧边栏编排页，顶部标明 `Standard + agy` 等宿主模式组合 |
| 未开启时 | 正常使用 | 零注入、零拦截、零额外子进程，`agy_*` 工具从该会话目录隐藏 |

## 挂载结构（ARCH-01/02）

v1.1.0 起 `cordis.patch.yml` 只在 Host/profile 层插入两行，不再声明任何 `@deepseek-ai/dsh-agent-preset`：

```yaml
- id: agy-planner-config   # name: dsh-agy-mode，配置行，volatile 字段可热改
- id: agy-planner          # name: dsh-agy-mode/planner，规划器运行时
```

支持的 DSH 版本写在 `package.json` 的 `engines.dsh`：`>=0.2.3-alpha.3 <0.5.0-0`。DSH 的门禁只读该字段（自带 `engines.dsh` 时忽略 peer 声明），并按 `semver.satisfies(range, { includePrerelease: true })` 比较，所以 `<0.5.0-0` 的 `-0` 哨兵放行 `0.4.0-alpha.1` 与整条 0.4 线、仍拒绝 `0.5.0-0` 及其后的预发布。

下面的注册模型于 DSH 0.3.0-rc.4 核对安装包源码并在真实 `dsh --profile web` 进程中验证加载；`0.4.0-alpha.1` 已按官方升级指南逐条复核，结论是本插件实际使用面不受影响（`docs/development.md` v1.1.0 归档）：

- **工具**：`ctx.tools` 的分层注册表把根（scoped 之外）的全局层沿作用域链继承给每个 preset 作用域的 Agent，所以 Host 级规划器注册的五个 `agy_*` 工具对 Standard / PTC / Creator / Minimal 均可见；同时 `ctx.tools.restrict({ deny })` 可以在 `agent.ctx`（Agent 自己的作用域）上按会话隐藏继承工具，因此未开启会话的工具目录与宿主预设完全一致。
- **系统提示词**：`ctx.systemPrompt.section/context/variable` 的全局注册对所有作用域可见，同名时最近作用域覆盖；本插件使用不与宿主冲突的名字（`agy-mode-collaboration`、`agy-mode-startup-policy`、`agy_startup_policy`），不覆盖 `@deepseek-ai/dsh-persona` 的 persona。`AssembleContext` 带 `agent`/`session`，文本回调可以按会话激活态决定是否注入，未开启时返回空串（不进入提示词，也不产生 runtime-context 快照）。DSH 0.3.0-rc.4 的 Minimal（以及 Chat）预设给 `@deepseek-ai/dsh-persona` 设了 `complete: true` / `includeRuntimeContext: false`，persona 会调用 `ctx.systemPrompt.suppressRuntimeContext()`，而 `dsh-system-prompt` 组装 contexts 时会过滤 `!runtimeContextSuppressed || entry.required === true`；因此两个 `systemPrompt.context` 注册都带 `required: true`。`dsh-system-prompt` 在过滤 context 之前无条件计算变量表，所以 `agy-mode-startup-policy` 里的 `{{agy_startup_policy}}` 在 Minimal 开启态仍能正常插值；未开启时两者的文本提供者仍返回 `''`，`renderContextSections` 会过滤空串，不增加 token。
- **事件**：`tools.guard`、`tools/execute`、`agent/turn-stopping`、`agent/inbox/inserted`、`agent/created`、`agent/disposed`、`session/event` 在根上注册的未标记监听器都会收到各作用域的事件；每条钩子第一步按会话激活态短路，未开启会话不执行任何 git/fs 采样、不写基线、不拦收尾、不抢打断。
- **旧会话（v1.8.0 清理）**：`preset-agy` 与 `agentPreset: 'agy'` 的 `legacy-preset` 自动激活/运行时桥接已移除；旧会话不再被静默映射到默认预设，需按当前宿主预设显式开启协同（胶囊 / `/agy`）或通过 `enabledByDefault` / `defaultPresets` 配置默认启用。

纯粹的底层工具单独成文件：`agy-git.js` 放提示词预算、`git status`/diff 解析、未跟踪文件过滤与非 Git 快照；`shared.js` 放各处共用的 `boundedSet`、工具集合、`liveDescendants` 与向上找 `.git` 的 `findRepoRootSync`（零依赖叶子，任何服务端模块都可以引用它）；`review-parser.js` 放 `agy_review` 渲染文本的唯一解析实现，服务端直接 import，客户端由 `scripts/sync-client-shared.mjs` 生成同一段源码。`index.js` 只导出 Cordis 插件契约 `name` / `inject` / `apply`，不再转发历史辅助函数（v1.8.0 ENG-04）。`config-model.js` 提供单一真相源 `resolveSessionActivation` / `resolveSessionActive` 与激活默认值读取。

## 跨模式激活状态（ARCH-03）

激活是独立于 Agent 预设的正交状态，沿用「全局/预设默认 + 单会话覆盖」两层模型：

- **全局/预设默认**：`agy-planner-config` 行的 volatile 字段 `enabledByDefault`（默认 `false`）与 `defaultPresets`（每行一个宿主预设 id，如 `standard`、`ptc`）。插件页「默认启用策略」、快捷配置弹窗和 `POST /api/agy-mode/config` 都可写。
- **单会话覆盖**：`state-store.js` 以加法字段 `activation`（`rootId → boolean`，200 root LRU）持久化，`config-runtime.js` 的 `agyRuntimeState` 暴露 `getActivation/setActivation/clearActivation/onActivationChange`。子会话通过 `parentSession` 链归到任务根继承同一份激活态。
- **解析优先级**：`resolveSessionActive(rootId, preset, defaults)`：会话显式开关（`source: 'session'`）> 预设默认（`preset-default`）> 全局默认（`global-default`）。`GET/POST /api/agy-mode/config` 返回 `active`、`activeSource` 并保留 `preset` 字段；编排快照同样携带 `active` / `activeSource` / `preset`。
- **预设切换不丢激活**：`config-runtime.js` 监听 `session/event` 的 `agent-preset/selected`；如果会话原本因 `defaultPresets` 而激活，而新预设不在名单里且没有显式覆盖，就写入 `true` 的会话覆盖，保证 Standard → PTC 等中途切换不丢失激活、路由、预算与闸门。显式关闭（`false`）永远不会被覆盖。
- **旧状态文件**：没有 `activation` 字段的旧文档按空 Map 读取；`preset === 'agy'` 不再提供隐式激活，需显式开启或配置宿主预设默认启用。

## 非侵入式动态系统提示词（ARCH-04）

原先写死在 `preset-agy` 的 `persona.prefix` 与 `plan-mode.section` 已移除，改为 Host 级规划器注册的动态 `systemPrompt.context`：

- `agy-mode-collaboration`（order 120，`required: true`）：泛化的协作规范——判断与执行分离、`agy_consult` 三档成本策略、`agy_review` 质量签收与闸门规则；明确声明「叠加在当前 Agent 模式之上」，尊重宿主 persona、工具清单与工作流。文本由纯函数 `buildCollaborationGuidance({ planModeActive, delegationAvailable })` 按当前宿主能力组装：只有宿主 plan mode 激活时才加入「用 `agy_consult` 产方案」段（优先从 `agentPresets.serviceFor(agent, 'planMode')` 读取预设隔离域中的服务，`get()` 的 `pending` 优先于已提交状态，Minimal / Chat 无服务时安全为 false）；没有子代理工具时改用直接执行的措辞，PTC 顶层只有 `run_code` 但程序内可调用 `subagent` 绑定，因此 `run_code` 也视为具备委派能力；
- `agy-mode-startup-policy`（order 125，`required: true`）与变量 `agy_startup_policy`：沿用已保存路由/预算的启动策略；变量注册保留给依赖它的调用方与测试。

两个 context 的文本提供者与变量提供者都先检查会话激活态：未开启会话返回空内容/跳过注入，宿主预设自身的 persona 与提示词保持不变。子代理装配同样返回空字符串（包括 `agy_startup_policy` 变量）；只有主代理会收到协作指引与启动策略，且全部 `agy_*` 工具仅主代理可调用。注册顺序为全局层，不覆盖任何同名宿主 section。`COLLABORATION_GUIDANCE` 常量仍导出为完整历史文本（含 plan-mode 段），不破坏既有引用。

## DSH 0.3 运行时兼容修复（v1.1.0 边界审计）

- **Minimal 提示词存活**：两个 context 都标记 `required: true`，因此在 `runtimeContextSuppressed === true` 的 Minimal / Chat 中不会被静默过滤；开启态两条提示词都完整渲染（启动策略变量正常插值，无原始 `{{agy_startup_policy}}` 占位符），关闭态渲染长度为 0。
- **旧版 `agentPreset: 'agy'` 运行时桥接（v1.8.0 已移除）**：`installLegacyPresetBridge`、`mountLegacyBridge` 与 `legacy-preset` 激活分支已删除；旧 `agy` 预设会话不再自动映射或自动激活。
- **DSH 0.3 工具执行字段与 `workdir`**：`dsh-tools` 的 `ToolExecutionPipeline` 在 `tools/execute` 事件上传出的参数字段是 `execution.arguments`（旧单测替身用 `execution.args`），规划器改为读取 `execution.args ?? execution.arguments`。`resolveCwd(args, exec)` 统一解析：显式 `cwd`（绝对路径或相对会话工作区）优先；否则 `bash` / `pwsh` 的 `workdir` 基于会话工作区（`workingDirectory.get(session) ?? session?.header.cwd ?? process.cwd()`）按 `isAbsolute(wd) ? wd : resolve(workspace, wd)` 解析；否则回退会话工作目录。`agy_consult` / `agy_review` 的显式 `cwd` 也走同一解析后再做工作区包含校验。其余引用 `execution.args` 的位置已核查无遗漏。
- **DSH 0.4 复核（v1.1.0）**：按 `0.4.0-alpha.1` 与 `0.3.0-rc.4` 两份升级指南逐条核对，本插件未使用任何被移除的接口，只放宽了 `engines.dsh`、订正了过时注释，并**收紧了路由鉴权**。注释与鉴权前提：DSH 的 Web Server 自身在 `0.2.2-rc.2` 之后就会鉴权 —— 路由按 `auth` 判定（缺省 `required`），由 `dsh-client-connection` 的 `webserver/authorize` 返回准入 `Peer`，插件曾依赖的 `connection.requestRejection` 正是在那一版被移除。因此两个路由对象都**不声明** `auth`（`auth: 'anonymous'` 会把配置与编排接口暴露给任何能连上端口的人）。
  - **owner 闸门**：`auth: 'required'` 只保证「请求来自任意存活 Peer」，不校验 principal，而 0.4 会签发非 owner 的 Peer（liveshare 的 `share-viewer`、remote-access 的非 owner 策略表）。因此 `rejectionFor(ctx, req, peer)` 与两个 handler 都接收 Host 传入的第 3 参 `peer`：`peer !== undefined` 时只认 `peer?.principal?.kind === 'owner'`（非 owner → 403；owner → 放行，回环与否不参与判定，因为反代会让远程调用者长得像 `127.0.0.1`）；只有 `peer === undefined`（`<0.2.2-rc.2` 旧宿主或双参调用）才退回原来的 `requestRejection` / 回环兜底。Host 在调用 handler 前已完成认证，因此**不**再调 `connection.admit(request)`（那是重复认证，且同样放过非 owner Peer）。
  - **FIX-10 收敛**：owner 闸门落地后，被 Host 准入的 owner Peer（含远程配对）不再被回环地址拦下；`V1.1.1-FIX-10` 剩余的部分是「非 owner 的远程策略」与真实远程配对下的真机验证。本轮该负面用例（本机反代 + 非 owner Peer）只由单测覆盖，未做真机远程验证。逐条证据见 [开发文档](./development.md)。

## 跨模式交互（ARCH-06）

- **胶囊**：首页 `conversation.hero.options` 与会话标题栏 `conversation.session.header.actions` 在所有宿主模式下都渲染 `agy` 胶囊。未开启时是低调的灰态 `agy · 关`（`agy-pill-off`），点击即写入本会话 `active: true`；开启后高亮（`agy-pill-on`），点击打开快捷配置，并在右侧显示 `◈ 编排` 入口。
- **`/agy`**：`available` 恒为真，所有模式可用；首项「开启 / 关闭本会话反重力协同」，开启态继续提供编排面板、一键场景、三档模型与子代理开关；未开启时只保留开关、环境自检与完整配置入口。
- **快捷配置弹窗**：新增「本会话开启反重力协同」开关（只在切换时写 `sessionActive` 覆盖）与全局默认/按预设默认策略（全局保存或勾选「同时存为全局默认」时写入）；并显示当前激活来源。
- **插件页**：新增「默认启用策略」区块，通过配置表单写 `enabledByDefault` 与 `defaultPresets`；`settings/document-updated` 事件触发 Host 运行时重新解析并同步在线 Agent 的工具可见性。
- **POST 写入路径**：`active`（会话或全局，取决于 `scope`）、`sessionActive`（`true`/`false`/`null` 清除）、`clearActive`、`activation: { enabledByDefault, defaultPresets }`、`clearSession` 语义彼此分离，互不误伤。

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
index.js（Host 级规划器）─写┐
                          ├─ orchestration-store.js（共享记录，Symbol/服务单例）
config-runtime.js（Host 配置行）┘                 │
                                            ▼
                            orchestration-snapshot.js（纯函数：事件 + 记录 → 快照）
                                            │
                                            ▼
                 orchestration-http.js（GET /api/agy-mode/orchestration）
                                            │
                                            ▼
                        client.js（右侧栏 Tab：轮询 → 三个页签）
```

- **共享记录**（`orchestration-store.js`）挂在 `agyRuntimeState` 上，和 `agy_routes` / `agy_delegation_budget` 用同一份对象：规划器写调用、计划、评审、闸门、实时活动、仓库策略摘要与会话轮数，Host 配置行的面板路由读它。记录是有上限的快照（40 次调用 / 24 轮评审 / 200 个任务根），读出去的是深拷贝，所以两侧不会通过引用互相改坏。**记录本体不落盘**——重启后调用/评审/计划由日志还原；但闸门另有一份持久化的「durable half」，挂载时先水合再发布，所以重启后第一屏就能看到上一轮留下的阻塞态（见「任务状态持久化」）。
- **快照组装**（`orchestration-snapshot.js`）是纯函数：`buildOrchestrationSnapshot({ events, record, defaults, routes, budget, … })`。内存记录在就用记录，否则从会话事件日志还原调用轨迹、评审轮次、计划与闸门，并在 `derived` 里逐项标记来源。闸门的派生版会变弱（读文件也会像改动），所以路由把 `derived.gate` 交给客户端，面板上标「来自会话日志」。
- **路由**（`orchestration-http.js`）做两件事：`GET` 返回快照，`POST` 执行面板的手动控制。两者沿用 config 路由的鉴权（`connection.requestRejection`，没有该服务时只认 loopback），`POST` 额外做同源校验。快照带 `revision = 记录修订号-快照摘要`，`sinceRev` 相同直接回 `304`；摘要覆盖整份快照，所以记录一写（调用、闸门、活动）、席位路由/预算/默认改动、子代理增减或模式切换都会让它失效。子会话的请求会先归到任务根——一页编排只属于一个任务。参数缺 `sessionId` 是 400，会话不存在是 404，没有 bridge 是 503，没有运行时控制是 409。
- **客户端**（`client.js`）用 `createSnapshotHub()` 做**每会话一条轮询通道**（计时器、在途请求、`revision` 与最后快照都在通道里，面板与运行中工具卡按引用订阅，最后一个订阅者离开才停表并 abort），再注册 `sidebar.right.pane.tab` 与 `.title`，`kind` 是 `agy-mode/orchestration`，`id` 是 `dsh-agy-mode/orchestration`。**不带 `guide` 条目**：右侧栏的 guide 是全局的，挂上去等于在每个模式里都广告一个本模式才能用的页面。入口只有三处模式内入口（标题栏 `◈ 编排`、`/agy` 命令首项、插件页底部按钮）。

激活门控不再绑定预设（ARCH-06）：

1. 入口 `◈ 编排` 按统一激活模型返回的 `active` 显隐，标准 / PTC / Creator / Minimal 的会话开启后都会出现；
2. 编排路由与快照对任意宿主预设按 `resolveSessionActivation` 计算 `active` 与 `activeSource`，并携带当前 `preset` 与 `hasHistory`；
3. 只有「快照 `active: false` 且 `hasHistory: false`」才渲染未启用提示并调用标签页自己的 `close()`；有历史数据时面板保留并可回看（顶部提示协同已关闭），切换底层预设不误判失效。

三个页签（`ORCH_TAB_IDS`）的内容：**结论**（默认）依次是 **质量闸门**（状态、轮数、未审目录、收尾拦截、下一步提示、按目录 / 按文件摘要、`.dsh-agy.json` 实际生效状态与四个手动控制；未解决项只显示数量并链接到评审，不再重复列 finding）、**评审**（最近一轮 + 可回看的轮次串）、**计划与进度**（待办进度条 + `todo/write` 清单 + 可展开的 agy 计划版本，计划正文支持「预览 / Markdown」切换）。**过程**包含用量卡、当前活动、**agy 调用**（档位、模型、耗时、token，失败可展开原始报错）与 **步骤**（本回合工具步骤，agy 标 planner、其余标 executor）。**配置**包含 **席位**（三档实际路由 + 来源，点击进快捷配置）与 **子代理预算**（生效值、来源、在跑数量）。

面板上有四个手动控制，全部只由用户点击触发：**中止运行中的 agy**、**重置 agy 会话**（旁边显示 `续接 7/12 轮`）、停下后的**接受现状放行**（记录原因，下一次真实改动会重新变脏）与**重置轮次继续修复**。实现上它们不是工具：规划器把 `interrupt` / `resetConversation` / `acceptStalled` / `resetRounds` 作为普通函数发布到 `agyRuntimeState.controls`，Host 路由的 `POST` 直接调用，因此模型没有可达入口，DSH 也不能自行放行。

## 任务状态持久化

`state-store.js` 把任务级状态写到 `$DSH_HOME/agy-mode-state.json`（原子写、250ms 去抖、200 个任务根 / 400 条基线 / 30 天统计的裁剪）。保存的是：会话 id、轮数与调用次数（`invocations`）、该会话已计入的累计用量水位线（`usage`）、任务开始前的 HEAD、累计花费、每日用量、路由与预算覆盖、**按任务根的激活覆盖 `activation`**（1.1.0 起的加法字段）、最近一次 CLI `init` 观测到的工具数，以及**质量闸门的持久化半份**（脏目录 ≤32 个、未解决项与上一轮问题 ≤12 条、轮次、验收周期、停滞与人工放行原因；1.0.3 起）。闸门不保存正在进行的审核计数与「本轮已提醒」游标：前者随旧进程一起消失，后者在重启后回合号可能复用，保存反而会吞掉本该发出的引导。运行中的调用与非 Git 文件快照仍不落盘——它们是瞬时状态或整棵树。

写入是**读-合并-写**而不是整份覆盖（1.0.3）：同一 profile 的两个 DSH 窗口可以共用一个 `$DSH_HOME`，所以文档带单调 `revision` 与本实例 `writerId` 来识别「别人改过」，键值表按 key 做 last-writer-wins（依据脏键/删除键），加法统计按「磁盘基准 + 本实例待写增量」重建，绝不把本地总数再加到磁盘总数上。Windows 上 `rename` 被占用时先退避重试，仍失败则用 `copyFileSync` 原位覆盖，路径不会出现「先删除再重命名」的空窗。

挂载点选在 Host 行的 `createRuntimeState()`：它会话/路由/预算/激活覆盖与面板路由共享同一份对象；规划器启动时把持久化值灌进自己的同步 Map，之后每次写都镜像回存储；存储对外只发深拷贝，否则对花费的 `+= 1` 会直接改到存储，下一次写入时重复计数（这也是测试里专门钉住的一条）。`activation` 键与 `routes`/`budgets`/`gates` 一样参与跨进程按 key 读取-合并-写与 LRU 裁剪。

## 仓库级评审策略

`.dsh-agy.json`（在评审目录，通常是仓库根）与代码一起走：追加 rubric、默认 focus、忽略/降权 glob、预检命令。解析全部有上限，并且拒绝符号链接、超限文件与越界解析。两个安全决定：

- `allowedRoots` 在该文件里被明确忽略。agy 以 `--dangerously-skip-permissions` 只读运行，能读任何被指向的目录；如果 agent 能通过改仓库文件扩大这个范围，会话沙箱就形同虚设。放宽目录只能来自插件页。
- `preflightCommand` 只有用户显式打开开关、且 `.dsh-agy.json` 没有被本次改动修改时才执行。更一般地，只要该文件出现在本次改动里，它的预检、忽略与降权规则全部不生效，提示词会说明“该文件在本次任务中被修改过”。rubric/focus 一并丢弃，避免被改过的规则影响评审。
- 可信判定是 fail-closed 的（1.0.1）：`trusted` 必须同时满足「该文件在工作区干净」与「`git diff baseHead -- .dsh-agy.json` 为空」，`baseHead` 是**按仓库根归一**的任务基线（`baselineDir()`）。拿不到基线时不会退回「信任」，而是把规则全部关掉并把原因（`changed-since-baseline` / `dirty` / `no-task-baseline` / `git-failed`）写进警告。归一的动机是：任务在仓库根提交、而 `agy_review` 收到 `cwd: .../packages/a` 时，旧的按调用目录建键会查不到基线（diff 丢提交、策略文件被误信）。`baselineDir()` 用向上找 `.git` 的方式实现，不额外 spawn `git`，因为它跑在每次写调用与预检之前。

`ignoreGlobs` 命中的文件不进 diff、不读未跟踪内容，并在提示词里报跳过数量；`downweightGlobs` 只影响大 diff 被裁剪的先后，不改变内容是否送审。

评审结束前（1.0.3 起）这份策略的实际结局会发布给编排面板与快捷配置弹窗：`trusted` 列出生效字段与被忽略的路径数，`degraded` 给出降级原因（`changed-since-baseline` / `dirty` / `no-task-baseline` / `git-failed`）与第一条告警，解析失败显示 `invalid`，开关关闭显示 `disabled`，没有文件则整行不渲染。自检的 `repoConfig` 也改为从仓库根向上查找，并在有任务记录时合并运行时的实时结论。

## 自适应快审与成本护栏

`adaptiveReview`（默认关闭）只对首轮、diff 模式、无显式 model/effort、无截图/产物、diff 未被裁剪、未改敏感文件（配置、锁文件、CI、`.dsh-agy.json`）的**纯文档**改动把审核路由到 consult 档，且文档本身有上限（默认 ≤ 400 行、≤ 20 个文件，`adaptiveDocsMaxLines` 可调）。极小**源码**改动是另一个开关 `adaptiveTinyCode`（默认关闭，`adaptiveMaxLines` 默认 30 行）：几行改动不等于低风险，鉴权、条件判断与 SQL 都可能只有几行，所以默认不因行数少降档。流程本身不变：同一个 `REVIEW_SCHEMA`、同一个 `resolveVerdict`、同一个收尾闸门，只是模型换了；`renderReview` 的 footer、评审记录与面板都会注明 `adaptive: consult (…)`，不会静默降级。

`softCallLimit` / `softTokenLimit` 是软上限：超过后工具结果追加 `⚠ agy budget warning`，快照带 `costGuard` 供面板标黄，但调用不会被拒绝。token 口径是**输入+输出+思考**（1.0.1 起），因为高强度档位下 `thinking` 占比很大。每日用量同时写入持久化文档，插件页把今日与近 7 天展示为两列五指标网格（调用、输入、输出、思考、缓存命中率），超过软上限的指标标黄并带手动刷新。

## 手动自检

`POST /api/agy-mode/doctor` 与写操作同一套鉴权（connection 裁决、loopback、同源）。它跑三个不消耗额度的子进程：`--version`、`--help`（保留旧 `flags` 的 stdin / stream-json / json-schema / `--disable-slash-commands` / `--add-dir`，并输出 1.6.x `capabilities` 矩阵：`sandbox` / `settings` / `server` / `agent` / `streamJsonInput` / `usage` / `conversations`）、`models`（登录与模型数）；CLI 支持 `server` 子命令时再附查一次 `agy server status`（`server: { supported, active, status }`）。报告还带 `safety` 安全与合规水位（`readOnlyMode` / `sandbox` / `turbo` / `permissionDeny` / `sharedServer` / `customReadOnlyAgent`），这些布尔值与 `index.js` 实际拼装的 argv 共用 `config-model.js` 的 `CLI_SAFETY` 定义，自检不会声称调用没有使用的保护。工具数来自最近一次真实调用 `init` 事件上报并持久化的值，所以冷启动时显示“未观测”。插件页与 `/agy` 弹窗把报告渲染为分组清单（版本 / 登录 / 模型目录 / 能力矩阵 / 安全与合规水位 / 运行环境），每项 ✓/⚠/✗ 附处置建议，并可复制原始 JSON 报告；结构化字段缺失的旧报告回落为 `doctorLines` 文本行。没有后台轮询，没有提示词调用。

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

### 大改动：默认自动转仓库评审

`diffMaxBytes` 默认 160000 字节。`largeDiffMode` 只保留两个有效值：

- `repo`（默认）：diff 未超过预算时直传；超预算时同一轮只发一次 `scope: "repo"` 评审，附变更清单、`git diff --stat`、提交列表、脱敏告警与全部上下文，由 `agy` 在仓库内按需阅读。仍走同一个 `review` 档、同一个 `REVIEW_SCHEMA` 与同一道质量闸门；记录里以 `autoSwitch: { from, to, reason, diffBytes, diffBudget }` 留痕。
- `strict`：保留 `V1.1.1-FIX-05` 的严格裁剪；被省略的文件会令评审标记 `partial`，以 `PARTIAL REVIEW` 锁定闸门。

旧配置 `largeDiffMode: "chunked"` 在 v1.5.1 曾静默按 `repo` 处理，v1.8.0 ENG-04 已彻底移除该兼容读取；分片评审（`planner/chunked-review.js`）、分片成本预估、面板分片列表与导出分片章节均已移除。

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

- 本机必须装好并登录 `agy`；未登录时 CLI 只在 stderr 报错，插件会把它翻译成登录提示。账号受限 / ToS 告警与 Google Workspace / Gemini Enterprise 的 AI Credits、spending limit、管理员禁用模型同样归为不可重试的快失败（零重试、保留会话）：前者提示查看官方 Antigravity 申诉说明，后者只引导联系管理员到 `gemini.admin.google.com`，绝不出现消费级 `/credits` 购买链接。
- `agy` 始终以 `--mode plan` 运行，即使给了 `--dangerously-skip-permissions` 也改不了仓库（实测确认）。
- agy 看不到这段对话，提示词必须自包含。
- CLI 接受时提示词走 stdin（`--input-format text`），从而绕开 argv 上限；不接受的旧版本一次性回退到 `--print` 并保持。
- 非 Git 工作区用有界文件快照审核（200 个文件、6 层），编辑器与构建产物过滤与 Git 路径一致。
- 持久预算是默认值；本任务的答案（路由、预算、激活覆盖、闸门）写入持久状态，Host 重启后沿用。
- 每次咨询都要花时间与额度；大改动建议一次审完。
- 任务状态持久化在 `$DSH_HOME/agy-mode-state.json`：会话、基线、花费与路由/预算恢复，质量闸门（脏目录、未解决项、轮次、停滞与人工放行）也跨重启保留；运行中调用与非 Git 快照不恢复。
- `.dsh-agy.json` 里能影响评审公平性的字段（预检、忽略、降权）只在本次改动没碰该文件时生效；`allowedRoots` 永远不从该文件读取。
- 自适应快审默认关闭，且只作用于首轮、无显式模型选择、无附件、未裁剪的文档/极小改动。
- 成本上限是软提醒，不拦截调用；累计统计基于本机状态文件，清掉文件即清零。
- 编排面板平时只是视图，不参与闸门判定；中止、重置会话、放行与重置轮次四个控制仅由用户点击触发，模型没有工具入口。它的记录随 Host 重启清空，之后由会话日志还原的那部分会标明来源。
- 面板（v1.2.3）：`.agy-orch-top` 把摘要与「结论 / 过程 / 配置」三个页签一起粘在顶部（`role=tablist/tab/tabpanel`、roving tabIndex、方向键 / Home / End、隐藏 panel 用 `hidden`、轮询保持页签、每页签恢复 `scrollTop`、`aria-live=polite` 状态行）；`.agy-orch` 顶部 padding 0、top 顶部 margin 0 防止 sticky 漏缝；容器 ≤560px 隐藏顶部用量摘要，≥720px 结论与配置页两列。闸门未解决项改为跳转评审的链接；计划与清单合并为带 `progressbar` 的「计划与进度」并折叠完整计划（`details`）；空态带「打开快捷配置」CTA。详见 `docs/VERIFICATION.md` 的 UI-16~20 小节。
- 面板（v1.2.2）：`.agy-orch` 为容器查询上下文（`container-type:inline-size`），480 / 360 / 280px 三档 `@container` 规则与基础 flex 换行回退；长模型 ID / 路径用 `middleEllipsis` 中间省略并在 `title` 给全文。面板（v1.2.1）：吸顶摘要头展示运行态、闸门一句话、成本告警与本任务用量；八节可折叠（`localStorage['dsh-agy-mode:orch-panel-fold:v1']`）并带计数，调用默认最近 8 条 / 步骤最近 12 条（运行中与失败始终可见）；闸门卡片给出下一步提示、`gate.dirs` 按目录展开（快照加法字段：`{ dir, state, rounds, unresolved }`，`snapshotGate` 仅对带非空目录 Map 的运行时闸门输出，旧 / 派生闸门省略，最多 32 行，按 fail → stale → dirty → clean 排序）；同一闸门内可切换「按目录 / 按文件」，按文件视图从 `gate.unresolved` 按 `finding.file` 聚合计数（无文件归入「未指定文件」），路径用 `middleEllipsis` 并在宿主提供打开服务时可点击定位，旧快照无 `gate.dirs` 时自动回退到文件视图；放行为危险按钮且必须填写原因并二次确认；评审 finding 按严重度分组、可按 new / persisted 筛选、轮次为判定配色时间线、长文本两行截断可展开、宿主提供打开文件服务时 `file:line` 可点；工具卡结束态头部给出判定 + 严重度计数 + 耗时 / tokens（仅使用 block 实际携带的字段），失败卡先给 `classifyToolError` 的分类提示与建议并把原始 stderr 收进折叠区，运行中活动行限高；`MarkdownDocument` 为计划正文与 `agy_consult` / `agy_review` 工具卡回答提供「预览 / Markdown」切换（默认预览；结构化评审的折叠原始输出默认 Markdown 源文、可切预览），渲染器直接生成 React 节点并过滤 `javascript:` 等危险链接，支持标题、强调、行内代码、列表、引用、代码块、表格与 `file://` 宿主打开；面板加载 / 空 / 未启用 / 不可用 / 轮询失败统一走 `StatusView`（骨架占位、`data-state`），轮询失败显示倒计时与「立即重试」（`refresh` 只发一次完整请求并清除错误态），hub 数据加法 `error` / `retryAt`。
- 编排页按会话激活态显隐，不绑定宿主预设：关闭协同且无历史数据时提示未启用并关闭；有历史时保留可读；切换宿主预设不会误判失效。
- 未开启反重力协同的会话零侵入：不注入提示词、不执行 git/fs 采样、不写基线、不拦收尾与子代理、不抢打断，`agy_*` 工具隐藏（旧宿主无按会话隐藏 API 时由守卫拒绝）。子代理无论主任务是否激活都隐藏全部 `agy_*` 工具并由守卫与工具入口拒绝调用，不注入协作提示词；其文件/命令改动仍由主任务闸门标脏，委派预算也继续作用于嵌套子代理。

## v1.4.0 送审安全、权限纵深、自动转仓库评审与跨进程同步

- **SEC-01 送审前密钥脱敏**：新增叶子模块 `planner/redaction.js`，内置私钥块（包括未闭合 PEM）、AWS / GCP / GitHub / OpenAI token、JWT 与高熵赋值检测，输出 `[REDACTED:<TYPE>]` 占位符且对已有占位符幂等；`.env*`（排除 `example/sample/template`）、`*.pem`、`*.key`、`id_rsa*`、`id_ed25519*` 等敏感文件默认按文件名直接省略内容、只报路径。`collectDiff`、`collectNonGitDiff`、`untracked`、`work/requirements/evidence`、预检输出与 `artifacts` 检查都过同一套规则；仓库 `.dsh-agy.json` 的 `redactionPatterns` 只能追加（最多 16 条 × 160 字符，拒绝非法 / 嵌套量词正则），`redactSecrets` 在仓库配置中被警告并忽略，内置规则不能关闭。`redaction` 摘要随工具结果 `redactedCount` / `omittedSecretFiles`、编排记录与快照进入面板。
- **SEC-02 预检执行加固**：`planner/preflight-security.js` 提供最小环境变量白名单（大小写不敏感 + 凭据名 deny 兜底）、`sha256(resolve(repoRoot) + NUL + command)` 命令哈希与头尾截断（默认 800 + 1600 字符）。仓库来源预检命令（`source: 'repo'`）首次或命令变化时必须由 `confirm-preflight` 面板动作确认一次，按哈希持久化审批；未确认时在快照发布 `pendingPreflight` 并抛错，不启动子进程；通过时子进程只带过滤后的环境。
- **SEC-03 官方权限引擎纵深防御**：`planner/cli-policy.js` 生成三层只读参数（`--mode plan`、可选 `--sandbox` + 一次性 `--settings '{"enableTerminalSandbox":true}'`、可选会话级 `permissions.deny` 默认拒绝写文件 / 打开或下载 URL / `rm`/`mv`/`chmod`/`chown`/`sudo`/`git commit|push|reset|clean|checkout`）。`cliTurbo` 控制 `--dangerously-skip-permissions`，受管策略拒绝时 `failureHint` 给出关闭 Turbo 的诊断；旧 CLI 拒绝 `--sandbox` 或 `--settings` 时按能力一次性回退并记住，不循环重试。`runAgy` 入口在 spawn 前校验 `extraArgs`：拒绝 `--mode auto/accept-edits` 等写模式覆盖、内部未公开 flag 与安全策略冲突参数。`config-runtime.js` 自检报告的 `safety` 反映实时配置。
- **REV-01 大改动自动转仓库评审**：默认 `largeDiffMode: 'repo'`；diff 未超过 `diffMaxBytes`（默认 160000 字节）时直传，超预算时自动改为一次 `scope: "repo"` 评审，附变更清单、`git diff --stat`、提交列表、脱敏告警与全部上下文，由 `agy` 在仓库内按需阅读；仍是单次 `review` 档调用，沿用同一套结构化裁定与质量闸门，评审记录通过 `autoSwitch` 元数据（`from` / `to` / `reason` / `diffBytes` / `diffBudget`）留痕。`'strict'` 保留 `V1.1.1-FIX-05` 严格裁剪与缺文件时的 `PARTIAL REVIEW` 锁门；旧配置 `chunked` 的兼容读取已在 v1.8.0 移除，分片评审与成本预估已移除。
- **REV-02 预检证据结构化**：`planner/evidence-parser.js` 解析 `node --test` TAP、Jest / Vitest、pytest 与 `go test` 的通过 / 失败 / 跳过 / 覆盖率和耗时摘要（如 `✓ pnpm test · 349 passed · 0 failed · 3.2s`）；在截断前解析完整输出，摘要进入结构化预检证据、提示词、工具结果、编排记录与面板，解析失败回落到原退出码摘要。
- **REV-07 Prompt 尾部预算、增量对比与 Git 路径保真**：`planner/prompt-budget.js` 为 work / requirements / evidence / previousFindings / preflight / rubric / visual / repoNotices / incremental 设独立上限与优先级，保护评分规则段永不被裁剪并在截断处注明省略单位数。`agy-git.js` 的 `compareDiffSince` 在 `clipped === true` 或 `complete === false` 时抑制增量对比（使用完整 `allChunks` 时才计算 reverted，展示集与全集分开），避免裁剪轮次误报 reverted / unchanged；`diffChunkPath` / `unquoteGitPath` 支持 Git C 风格引号、混合引号、含空格 / 字面 ` b/` 路径与 rename / `+++` / `---` 回退，无法解析的 chunk 保留并标未知路径，`ignoreGlobs` 匹配前先解码。
- **REL-01 状态存储跨进程互斥与多窗口同步**：`state-store.js` 用 `stateFile.lock`（`wx` 排他创建 `{ pid, createdAt, writerId }`）包裹读-合并-写，写后校验 revision，热路径有界退避后交给异步重试，`dispose()` 允许较长等待；回收死进程 / 超时 / 损坏锁，Windows 兼容 read/replace 重试与半截文件防护。数据增加字段级合并（routes / budgets 与 baseline 合并）与附加花费 / 每日统计保留。`config-runtime.js` 的 getter / snapshot / info 按文件 stat 签名懒刷新磁盘状态，`routes` / `budgets` Map 视图原地同步，`agy-planner` 的路由 / 预算读取优先走共享运行态实时 getter；新增 `getPreflightApproval` / `setPreflightApproval` 持久化预检审批。
- **OBS-01 评审报告导出**：新增零依赖客户端模块 `src/client/report-export.js`（15 个客户端模块之一，需重建 `client.js`），`buildReviewReport` 规范化判定 / findings / `file:line` / 预检证据 / 轮次 / 模型 / 成本 / 脱敏计数并标注 `schemaVersion: 1`；`formatReviewReportMarkdown` 生成可直接贴 PR 的 Markdown，`formatReviewReportJson` 生成格式化 JSON，`triggerJsonDownload` 做文件名清洗与无 DOM 安全降级。面板评审区与 `agy_review` 工具卡提供「复制为 Markdown」「导出 JSON」，面板还显示预检摘要、脱敏计数与待确认仓库预检按钮；历史 `chunks` / `secondOpinion` 字段被宽容忽略，不再写入导出。
- **配置与界面**：新增 volatile 配置 `redactSecrets`、`cliSandbox`、`cliPermissionDeny`、`cliTurbo`、`largeDiffMode`，同步到配置模型 / schema / 插件页「评审与安全」策略卡；新增 i18n 中英文键与面板样式。状态文档仍为 `version: 1`（加法字段：`approvedPreflights` 等）。

## v1.5.0 评审闭环、计划驱动与交互体验

- **REV-03 申诉与误报**：`agy_review` 新增 `disputes: [{ findingId, reason }]`，finding id 为内容派生的 `f_<10 hex>`，同一 finding 只能申诉一次（运行时内存 + 评审记录 `disputedFindingIds` 双重复核）；提示词包含申诉项与理由，结构化输出 `disputes: [{ findingId, ruling: 'withdraw' | 'uphold', reason }]`；`withdraw` 移入 `withdrawnFindings` 并从阻塞集合移除，`uphold` 标记 `disputeStatus: 'upheld'`，缺失裁决按维持 fail-closed。误报统计存于状态文档 `falsePositives`（按 rootId 字段级合并，跨窗口/重启保留；`falsePositiveKey` = 归一化 problem+file 的 sha256 前 16 位，`falsePositiveRubric` 生成含 false positive 的 ≤240 字规则）；`orchestration-http.js` 新增动作 `mark-false-positive` / `adopt-rubric` / `sync-plan-todos`。`adoptRubric` 需 `confirm: true`，校验 `.dsh-agy.json` 为普通文件且 ≤32KB（拒绝符号链接与目录），保留既有字段并追加/去重 rubric（上限 10 条）。
- **REV-04 结构化计划与验收对照**：`planner/consult.js` 导出 `PLAN_SCHEMA`、`validateStructuredPlan`、`renderStructuredPlan`；`agy_consult` 的 `structured: true` 仅 plan 档生效，传入 `--json-schema`，校验并记录 `{ structured, steps, acceptance, risks }` 到 `recordPlan`；`planner/review.js` 从运行态取最新计划 acceptance 注入提示词，`REVIEW_SCHEMA` 增补 `acceptance`，缺失/未返回项记为 `uncovered`，`unmet` 在 `resolveVerdict` 直接 fail 并合成 `major` finding `Acceptance criterion not met [id]: criterion`；`controls.syncPlanTodos` 将步骤以 `todo/write` 事件追加到根会话（`{ content, status: 'pending' }`），不经过模型。面板在 Markdown 计划旁展示结构化步骤/验收/风险、验收完成度与「同步到待办」按钮。
- **REV-06 专项 profile 与模板**：新增顶层 `review-profiles.js`（5 个导出、4 个 profile、clone 与去重合并），`.dsh-agy.json` 增补 `profile` 规格并再生成 schema；`agy_review` 显式 `profile` 非法直接报错，否则采用可信仓库默认；提示词注入 `Review rubric (profile: <id>)` + profile/repo focus 与 rubric，结果与快照带 `profile`，面板显示本地化徽标。`docs/rubrics/{node,python,go,frontend}.json` 通过 schema 与 `parseRepoConfig` 校验（模板不随 npm 包发布）。
- **REV-08 文本往返**：`renderReview` 将换行折叠为空格、输出 `Finding id <id>` / `Review profile` / `Acceptance criteria` / `Withdrawn findings` 段；`review-parser.js` 支持含空格路径与右端 `:line`、历史多行 problem/fix 续行（空行/页脚/段标题截止），跳过新增元信息段及其缩进行；`scripts/sync-client-shared.mjs` 将同一解析器同步进客户端 `formatters.js`。
- **UX-02 插入草稿**：`entry.js` 将宿主 slot 的 `inputActions` 透传给编排面板和 `agy_review` 工具卡；仅当存在 `insertText` 或 `setDraft` 时显示按钮，同时有 `insertText` + `captureInsertion` 时优先按捕获位置插入，否则 `setDraft`，永不调用 `submit()`；插入失败以 `role="alert"` 呈现。草稿格式包含 `file:line`、问题与修复建议。
- **UX-05 可访问性**：快捷弹窗为 dialog 增加 `aria-describedby` 指向实际描述节点，默认预设 textarea 与子代理数值输入补齐 `<label htmlFor>` 与 id，所有开关/按钮具可访问名称；刷新模型失败显示 `role="alert"`，成功清除旧错误并显示 `role="status"`。设置页为 `NumberInputField`/`TextInputField` 生成 `${id}-hint` / `${id}-error`，数字越界时 `aria-invalid="true"` 且 `aria-describedby` 含错误 id（`role="alert"`）；策略卡只保留当前仍生效的配置项。
- **UX-06 配置接口与来源优先级**：`probeModels()` 返回 `{ refreshed: true, count }` / `{ refreshed: false, reason }`（7 种稳定 reason），对 `resolveExecutable` 与 `handle.done` 统一做 timeout race，失败不写入 catalog/timestamp，使用配置的 `command`；`POST /config { refreshModels: true }` 把结果并入 200 响应；`POST /config` 在 Host 暴露 `sessions.get` 且查无此 `sessionId` 时先返回 404 `session-not-found`（GET 与无 sessions 或旧 stub 兼容）。`planner/settings.js` 的 `hostedMethod` 按方法读取 Host reader 原值（不混旧配置），缺失方法逐项回落 `config-model` reader；预检优先 Host 命令与超时（超时缺省 180），Host 存在但未配命令时才可使用可信仓库预检并沿用 Host 超时，Host 无方法时才看旧配置；`allowedRoots` 保持并集。
- **验证与发布**：见 [VERIFICATION.md](VERIFICATION.md)。版本号更新为 `1.5.0`（2026-12-30 已发布）；测试 `npm test` 683 项通过，覆盖率 96.56% 行 / 83.02% 分支 / 93.73% 函数。

## v1.5.1 瘦身：移除分片评审与第二意见

- 配置与设置页：`largeDiffMode` 下拉仅保留 `repo`（默认）与 `strict`；`secondOpinion` / `secondOpinionModel` 从 schema、reader、设置页与中英文字典移除，旧配置键被忽略。
- 客户端：编排面板不再渲染 `review.chunks`、评审级 / finding 级 `secondOpinion` 或 `second-opinion` 特殊调用行；历史持久化数据含这些字段时直接忽略、不报错。
- 报告导出：JSON / Markdown 不再写入或渲染 `chunks`（以及旧 `secondOpinion`），但旧记录中的这些字段不会导致抛错。
- 存储：`recordReview` 不再写入 finding/review 的 `secondOpinion`、`review.chunks` 与 `costEstimate`；历史记录原样兼容读取。新增可选 `autoSwitch` 规范化写入（仅保留 `from` / `to` / `reason` / `diffBytes` / `diffBudget` 中的有效字段）。

## v1.6.0 共享服务、只读 Agent、账户额度与可观测性（✅ 2026-12-30 已发布）

- **PERF-01 共享本地 server（第一阶段）**：新增 volatile 配置 `serverMode: standalone | attach | no-server`（默认 `standalone`），经 `config-model.readServerMode` / `createReader().serverMode()` / `planner/settings.resolveServerMode()` 解析；`attach` 透传 `--server`，`no-server` 透传 `--no-server`，`standalone` 不追加。共享 server 未运行/崩溃或旧版 CLI 拒绝该 flag 时，本次 `runAgy` 一次性去掉 flag 回退并记住状态，配置切换后重新响应；不重复计费/记账，不丢结果。第二阶段的常驻 `--input-format stream-json` NDJSON 进程因输入协议尚未由现有夹具定义而暂缓。
- **PERF-02 只读 Custom Agent**：新增 volatile `planAgent` / `reviewAgent`（安全名、≤80 字符、拒绝 `-` 前缀），经 `readAgents` / `resolveAgents` 解析，按 purpose 分别透传 `--agent <name>` 给规划与审核档；agent 缺失或旧 CLI 不支持时一次性安全回退并按名称记忆，其他名称仍可尝试。`extraArgs` 新增 `managed-flag` 拒绝 `--agent` / `--server` / `--no-server`。提供 `.agents/agents/dsh-readonly-planner` 与 `dsh-diff-reviewer` 两份白名单模板（仅只读文件/检索工具，不含写/执行/浏览器），设置页提供 `agy agents` 手动探测与显式导出到当前仓库 `.agents/agents/`（绝不写用户 home）。
- **PERF-03 `agy usage --json` 账户额度**：新增 `planner/account.js` 纯解析（`parseUsageReport` / `sanitizeAccountText`）。`POST /api/agy-mode/usage` 仅在点击时调用官方命令：个人账号解析 groups/buckets 的每周与 5 小时剩余比例与重置时间；Workspace / Team / PAYG 仅归一为信息性 Team Quota / Workspace AI Credits 摘要，过滤消费级 5 小时窗口，并移除 `one.google.com/ai/credits` / `/credits` 购买链接，保留 `gemini.admin.google.com` 管理员指引。额度偏低仅提示可手动切换「快速省钱」场景，不自动切换；CLI 不支持时按钮隐藏并在自检能力矩阵标注。
- **PERF-04 会话卫生**：`POST /api/agy-mode/conversations` 手动调用 `agy conversations list --limit 0 --sort size` 展示总数、磁盘占用与插件记录会话；清理/压缩只向 `agy conversations clean|compact --yes <ids...>` 传入状态文件 `conversations` 中记录过的 ID（请求里的非记录 ID 会被过滤），成功后遗忘这些会话使后续调用冷启动，不触碰用户自己的会话。
- **PERF-05 编排快照轮询缓存**：`orchestration-http.js` 以 record revision/updatedAt、事件序号或长度+末事件、activation/preset、routes/budget/defaults、liveChildren、持久闸门、假阳性、历史版本等输入签名缓存投影结果与已序列化字节；未变化轮询跳过投影/序列化/SHA-256，304 直接短路，200 复用同一字节串，POST 动作始终重新投影并携带 action。`cacheStats()` 暴露 projections/serializations/digests/cacheHits/cacheMisses/notModified；1200 事件 × 40 次基准首次 ~17–24ms、缓存轮询均值 ~2.3–2.5ms，期间投影/序列化/摘要各 1 次。
- **OBS-02 30 天质量趋势**：`state-store.js` 新增按天 `qualityStats` 及 `recordReviewMetric` / `recordGateMetric`；`getStats()` 保留 today/week 并新增 `quality` 与固定 30 项升序 `trend`（首轮通过率、平均评审轮数、stalled/人工放行、严重度分布、平均成本等；stale 单列，不计入 pass/fail/轮次/首轮/tasks/findings；平均成本 = input+output+thinking / 非 stale 首轮任务数）。计数按 REL-01 字段级增量合并，多实例/重启不重复计数；插件页诊断区用纯 CSS 柱状小图展示。
- **OBS-03 重启历史保真**：新增 `orchestration-history.js`，在 `${stateFile}.history/<sha256(rootId)>.json` 独立持久化紧凑调用/评审元信息（calls ≤40、reviews ≤24、最多 200 任务根、保留 30 天），异步 coalesce + 原子替换不阻塞主状态写盘；`createOrchestrationStore({ history })` 在 endCall/recordReview 写入并在 getRecord 自动合并（live 优先、按 id/评审身份去重），`orchestration-http`/快照优先使用历史元信息、事件日志仅补缺失类别；重启后仍保留精确 model/effort/ms/tokens/adaptive/preflight/scope 等字段。
- **验证**：`npm test` 717 项通过；`check:client`（15 modules）/ `check:patch` / `check:schema` 通过；详见 [VERIFICATION.md](VERIFICATION.md)。

## v1.7.0 团队化与合规 CI 闸门（✅ 2026-12-30 已发布）

- **ECO-01 Headless CLI**：新增可执行 `bin/dsh-agy`（npm `bin` 名 `dsh-agy`）、`headless-review.js` 与共享 `review-core.js`，`package.json#files` 纳入 `bin`、`headless-review.js`、`review-core.js`、`README.en.md`，并将 `./headless-review` / `./review-core` 加入 `exports`。`planner/review.js` 改为委托 `review-core.js` 的 `loadReviewRepoPolicyCore` / `collectDiffCore` / `collectNonGitDiffCore` / `fetchDiffStatCore`，并导出 `REVIEW_SCHEMA` 与 `gradingRulesFor` 供 CLI 复用同一 Schema、评分规则与判定语义。CLI 不导入任何 DSH/Cordis 模块，参数为 `review [--base <ref>] [--format text|json|sarif|github] [--auth-mode local|api] [--cwd <dir>] [--agy <path>] [--no-preflight] [--large-diff-mode repo|strict]`，支持 `DSH_AGY_COMMAND` 与 `DSH_AGY_LARGE_DIFF_MODE`。
  - **认证双轨**：本机默认 `local`；`CI=1|true|yes` 或 `--auth-mode api` 默认 `api`；API 模式每次调用传 `--settings '{"modelProvider":"gemini"}'`，仅检查官方环境变量是否存在（`GEMINI_API_KEY` / `GOOGLE_API_KEY` / `VERTEX_API_KEY`、`GOOGLE_CLOUD_PROJECT` / `GCLOUD_PROJECT` / `CLOUDSDK_CORE_PROJECT`、`GOOGLE_APPLICATION_CREDENTIALS`），不读取/打印值、不读取 OAuth 文件。CI 缺合规凭据或 CI 中显式 local 时告警并 exit 3；CLI 拒绝 `--settings` 时硬失败，不回退 local；从不回退个人 OAuth。
  - **评审流程**：静态只读参数（`--mode plan --dangerously-skip-permissions`）；默认 `largeDiffMode=repo`，按 8MB 收集上限收集，diff > 160000 单位、收集 clipped 或有 omitted untracked 时自动改为一次 `scope="repo"` 提示词（变更清单、stat、commits、上下文，不标 partial，可 pass/exit 0）；`strict` 保留裁剪与 `PARTIAL REVIEW` 锁门。默认运行可信合并层的仓库 `preflightCommand`（最小环境变量、有界头尾输出，失败在启动 agy 前退出），`--no-preflight` 关闭；SEC-01 脱敏与敏感文件省略始终启用。
  - **输出与退出码**：`text`；`json`（`schemaVersion: 1` 稳定字段）；`sarif`（2.1.0，driver/rules/results/level/locations/partialFingerprints）；`github`（data/property 分别转义）；stdout 仅输出所选格式，警告走 stderr。退出码 0 通过/无变更、1 评审或执行/解析失败、2 参数错误、3 认证合规拒绝。结果与 `agy_review` 共用 `validateStructuredReview` / `resolveVerdict` / `renderReview` / finding ID。
- **ECO-02 Monorepo 分包策略继承**：`repo-config.js` 新增 `MAX_REPO_CONFIG_LAYERS=32`、`validateScopedRepoGlob`、`scopeRepoGlob`、`mergeRepoConfigLayers`。`review-core.js` 的 `policyDirectories` 从 Git 根沿路径逐层查找 `.dsh-agy.json`；每层独立以 `git ls-tree <baseHead> -- :(literal).dsh-agy.json` 与工作区原始字节的 git blob 哈希（兼容 sha1/sha256）比对，修改/新增/gitignore 隐藏/非法/超限/符号链接层只降级自身并告警，不连坐可信祖先或兄弟层。合并语义：`rubric` / `focus` / `redactionPatterns` 根→叶追加去重并受原 schema 上限；子包 `ignoreGlobs` / `downweightGlobs` 校验后自动加子包目录前缀（已是自身前缀则幂等接受），拒绝绝对路径、`..`、`!` 否定、控制字符与 Windows 盘符/UNC/反斜杠逃逸；`profile` / `preflightCommand` 最深可信显式值覆盖，否则继承上层。DSH 运行时与 headless CLI 共享这一实现。
- **ECO-03 `--project` / `--remote-agent`**：`config-model.js` 新增 `readProject`（trim、≤64、`^(?!-)[A-Za-z0-9][A-Za-z0-9._-]*$`，非法/超长静默为空）、`readRemoteAgent`（仅真实 `true` 生效）、`readNotificationSettings`（默认开/30 秒，clamp 1–3600）；`config.js` 的 `Config` 新增四个 volatile 字段 `project` / `remoteAgent` / `desktopNotifications` / `notificationThresholdSeconds`，reader 增 `.project()` / `.remoteAgent()` / `.notifications()`。`planner/settings.js` Host 方法优先，非法 Host 值不回退 legacy。`planner/cli-policy.js` 新增 `buildContextArgv`（稳定顺序 `--project <name>`、`--remote-agent`），`extraArgs` 将两参数列为 managed flag。`planner/consult.js` 透传并在旧 CLI 不支持时按能力一次性回退并记住，不重复记账、结果附 `projectFallback` / `remoteAgentFallback` / `notice`；`hostedRemoteAgentsHint` 在 `failureHint` 中先于 Workspace 提示匹配并给出管理员到 `gemini.admin.google.com` 开启的静态指引。设置页高级区增加 `project` / `remoteAgent`，中英字典新增字段与 `remote-agents` 工具错误分类。
- **ECO-04 英文文档**：新增独立 [README.en.md](../README.en.md) 与 [DETAIL.en.md](DETAIL.en.md)，中文仍为 `README.md` / `DETAIL.md` 主文档；`README.md` 顶部提供 npm 页面可点的绝对 GitHub 英文入口，英文版链接回中文，`docs/DETAIL.md` 与 `DETAIL.en.md` 双向互链；`package.json#files` 发布 `README.en.md`。新增 `test/eco04-english-docs.test.js` 2 项守卫链接、语言互链、`engines.dsh` 与随包清单。
- **UX-03 SSE 推送**：`orchestration-http.js` 抽出共享 `computeSnapshot`（GET/POST/SSE 复用 PERF-05 签名、LRU 缓存、序列化字节、revision 与 304）。`GET /api/agy-mode/orchestration` 支持 `stream=1` / `sse=1` / `Accept: text/event-stream`：先发 `ready`，revision 变化才发 `snapshot`（`sinceRev` 命中不重发），心跳注释每 15 秒，服务端每 1 秒检查变化；记录慢消费者 `write=false` 与背压时间，超 15 秒断开，阻塞期间不缓冲新事件，drain 后重新计算最新 revision；`streams` 集合跟踪连接，`req`/`res` close/error/aborted 与 `ctx.effect` 清理，提供 `closeStreams()` 与 `cacheStats()` 的 SSE 计数。客户端 `snapshot-hub.js` 优先 `EventSource`，打开后停轮询并 abort 在途请求，8 秒未收到 ready/snapshot 回落；错误/404/405/403/503/不支持时关闭流、清理监听与握手计时器，恢复既有 2s/6s/15s 轮询+`sinceRev` 304；`refresh` / `refreshAll` / `rebalance` 均感知 SSE。
- **UX-04 桌面通知**：配置新增 `desktopNotifications`（默认 true）与 `notificationThresholdSeconds`（默认 30，1–3600），设置页「协同行为」加入开关、阈值与仅在启用且浏览器权限为 `default`、且无 Host 通知能力时显示的「允许桌面通知」按钮；权限只在用户点击或显式开启开关时申请，页面加载/快照更新绝不调用 `requestPermission`，被拒或不支持静默跳过。`snapshot-hub.js` 新增纯 `createDesktopNotifier` 与 `requestDesktopNotificationPermission`：仅 `document.visibilityState==='hidden' || document.hidden` 时发送；优先 Host `notifications` 服务（`notify/show/send`），否则浏览器 `Notification`；长调用首次观察到 running 后转 done/error/failed 且时长严格大于阈值才发一次，canceled 不发、历史已完成调用首次观察不补发、可见时完成不在隐藏后补发，按 call id 去重（最多 512 条）；闸门进入 `stalled` / `stopped` 时以 epoch/rounds/cycle/count 去重，重复轮询不轰炸，离开后重新武装；通知仅含通用标题/正文，不含提示词、模型、文件或凭据。`entry.js` 发现 Host 通知能力、订阅配置并调用 `snapshotHub.configureNotifications`，同时向设置页传入 `hasHostNotify`；`snapshotHub.configureNotifications` 在隐藏窗口且启用通知时维持可见订阅者的 SSE/轮询，关闭后恢复原隐藏暂停行为。**边界**：通知依赖至少一个已挂载的可见快照订阅者（如编排面板或运行中工具卡）；没有订阅者的空闲会话不会单独建立常驻监听。
- **验证**：`npm test` 771 项通过 / 0 失败；覆盖率 95.97% 行 / 83.20% 分支 / 92.86% 函数；`check:client`（15 modules）/ `check:patch` / `check:schema` 通过；详见 [VERIFICATION.md](VERIFICATION.md)。

## v1.8.0 计划驱动 DAG 编排与兼容层清理（✅ 2026-12-30 已发布）

- **ORC-01 结构化计划 DAG**：`planner/consult.js` 的 `PLAN_SCHEMA` 为步骤新增可选 `dependsOn`（省略默认依赖上一步，`[]` 为并行根节点）与 `files`（分段评审范围）；`normalizePlanStep` / `renderStructuredPlan` 与 `orchestration-store.normalizePlanSteps` 保留/规范化这些字段。新增 `planner/dag.js`：`buildPlanDag` 校验空计划、重复 id、未知依赖、自依赖、环（Kahn），最多 40 步，输出 `nodes/edges/layers/parallel/maxParallel/status`；`normalizeDagRecord` 限制快照大小；`dagCostSummary` 以节点 + 集成评审为串行基线计算 ratio（上限 1.2）。
- **ORC-01 运行时**：新增 `planner/dag-runtime.js`。`startDag(rootId)` 从结构化计划构建 DAG，检查会话激活、review 档与委派预算（allow/maxChildren/maxDepth），解析 DSH `subagents` 的 `spawn`（回退 `fork`）provider 与 live root agent；按 maxChildren 并行调用 `subagents.startActivation({provider, name, prompt, parent, signal, delivery:'caller'})`，子代理完成后按 `files` 范围调用 `review.executeReview(..., {segment:true, skipPreflight:true, skipPlanAcceptance:true, files})` 做不结算闸门的分段评审（过滤 diff chunks 至声明范围，不改变闸门/基线）；全部通过后执行集成评审，使用 `gate.reviewContext` 捕获的目录 epoch 与 `gate.settleReview` 结算正常质量闸门；失败步骤阻塞下游并跳过集成评审。运行状态通过 `sharedRuntimeState.recordDag` 写入记录，`GET /api/agy-mode/orchestration` 快照返回 `dag`（无记录时从计划派生 `derived:true` 的 ready DAG）；新增 `POST ... action:'start-dag'`，`gate` 控制面暴露 `startDag`/`cancelDag`，`interrupt` 同时中止运行中的 DAG。完成后通知根代理。DAG 状态保存在内存记录中，重启后仅能由计划重新派生 ready 视图。
- **ORC-01 面板**：`src/client/orchestration-panel.js` 的「计划与进度」新增 `DagView`/`DagViewBody`（无 DAG 时不挂载 hook，保持既有 hook 顺序）：按层展示步骤卡片（id/标题/状态/依赖/文件范围/子代理/分段评审摘要/错误）、集成评审、成本比（≤1.2x / 超限警告）与「启动 DAG 编排 / 重新运行」按钮；中英字典与样式补齐，`client.js` 重建。
- **ENG-04 兼容层清理**：`index.js` 仅导出 `name` / `inject` / `apply`，移除历史转发导出与 legacy bridge 调用；`orchestration-http.js` 移除 `liveDescendants` 转发导出；`planner/settings.js` 只读 `diffMaxBytes` / `maxPromptBytes`；`Config` 只接受 `largeDiffMode: repo|strict`，拒绝 `chunked`；`config-model.resolveSessionActivation` 去掉 `legacy-preset`，`planner/activation.js` 移除桥接与 `agy` 特判，`config-runtime`/`orchestration-snapshot`/客户端展示同步移除；`scripts/smoke-dsh04` C8/F1 更新为新契约。旧配置迁移：`config-model.js` 导出 `detectLegacyConfig` / `detectLegacyPreset` / `migrationSummary` / `formatLegacyMigrationNotice`；`mountConfig` 首次挂载通过 `onMigration` 或日志提示一次，`GET /api/agy-mode/config` 返回 `migration` 摘要，doctor 报告带 `migration`；旧 preset 会话不再自动激活。
- **验证**：`npm test` 788 项通过 / 0 失败；`check:client`（15 modules）/ `check:patch` / `check:schema` 通过；覆盖率与打包结果见 [VERIFICATION.md](VERIFICATION.md)。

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

## 入口与快捷配置（v1.2.2）

- **胶囊**（`QuickConfigPill`，首页 hero 与会话标题栏共用）：激活态可叠加会话覆盖 / 运行中 / 闸门待处理三种指示点；`title` / `aria-label` 汇总三档模型（含强度与关闭态）、激活来源、闸门一句话与状态摘要；两处都用 `shortModel` 与同一组 `[data-placement]` 截断 CSS。状态通过 `useOrchestrationSnapshot(sessionId, false)` 被动读取共享快照通道，胶囊本身不发起轮询（请求数与改版前一致）；运行中 / 闸门状态来自面板或运行中工具卡已维持的通道缓存。`◈ 编排` 入口（`OrchestrationEntryButton`）读取同一缓存，未解决数 > 0 时显示数字徽标。
- **快捷配置弹窗**（`QuickConfigDialogHost`）：680px 宽、分区之间用一条分隔线而不是嵌套卡片；保存作用域为显式分段选择（本会话 / 全局默认；空白会话仅全局）；本会话 payload 保持 `scope:'session', alsoSaveDefault:false`，全局为 `scope:'global', alsoSaveDefault:true` 且包含 `activation`；`sessionActive` 仅在开关变化时发送。场景卡片只显示名称、一句定位与选中态，把 `model` / `effort` 写入 draft（不重开已关闭档位）；完整路线预览仍在 DOM（`aria-describedby`）但只在选中或聚焦的卡片上显示，底部「保存将改动」预览按 draft 与当前生效值的差异计算。默认启用策略、子代理与行为分别收在原生 `<details class="agy-quick-fold">` 中（字段仍在 DOM，`details.open` 由用户控制）。底部吸附栏在 dirty 时显示「未保存的修改」，关闭按钮 / 遮罩 / Esc 改为显示「继续编辑 / 放弃修改」确认（`role="alert"`）；`aria-labelledby="agy-quick-title"` 等钩子为 `UX-05` 预留。
- **`/agy` 菜单**：开关（`__toggle_active__` 置顶，附重置会话 / 打开编排面板）→ 场景 → 三档模型（分组标题带一次当前 `model · effort · 来源`；行 detail 只有「当前使用 / 切换到此模型」两种）→ 子代理 → 诊断与配置；未开启时场景 / 档位的组标题带原因、单行的原因留在 detail，项仍保留且选中为 no-op。

## 插件页可编辑的配置

`agy-planner-config` 是 Host 层的配置行（根导出 `dsh-agy-mode`，`config.js`）：`Config` 只声明 volatile 字段，不注册工具与钩子，只在 Host context 上发布 reader（`agyModeDefaults`）与共享运行态（`agyRuntimeState`）。`agy-planner`（`dsh-agy-mode/planner`）是同一包的第二行，位于 Host 层而不是任何预设内部，每次调用通过 `ctx.get('agyModeDefaults')` 取最新配置，通过 `ctx.get('agyRuntimeState')` 读写覆盖、闸门、会话与激活状态。

因为 volatile 字段是 Loader 就地更新的稳定引用，reader 在调用时才解包。若在 `apply` 里把值抓下来，冻结的正是插件页想要改的那个值。

插件页（`client.js` 的 `SettingsCard`）只负责呈现：品牌头（内联 SVG 图标）、五组可折叠分组（状态概览 / 模型与场景 / 协同行为 / 评审与安全 / 诊断），后两组默认折叠，折叠状态存 `localStorage['dsh-agy-mode:settings-fold:v1']`；状态概览是三列磁贴（激活来源 / 自检摘要 / 今日用量）；三档模型收在一张 `.agy-matrix` 的单卡矩阵中，每行「启用 + 档位 / 模型 combobox / 强度」并在 `.agy-card` 容器宽度 ≤560px 时改为两行回退；模型与强度提示在矩阵下只渲染一次。模型仍是内嵌可搜索 combobox（数据来自 `modelCatalog`，也接受手输 id）；保存反馈按字段显示（保存中 → ✓ 已保存 → 淡出，失败就地报错并回滚为快照中的已生效值），数字与文本输入经 450ms 防抖或失焦/回车提交，越界值只做本地提示；用量为两列五指标网格，自检为 `doctorSections` 分组清单。这些改动不新增路由、不新增后台请求、不改变配置字段名与闸门语义。

reader 上还挂了 `.delegation()`、`.behavior()`、`.preflight()`、`.reviewPolicy()`、`.guardrails()`、`.cli()`、`.repo()`、`.activation()`、`.all()`，这样预算、预检、自适应策略、软上限、CLI 联动、仓库策略与激活默认通过同一个对象到达，而老调用方用的 `agyModeDefaults(tier)` 形状不变。

配置行还会监听 `settings/document-updated` 事件：插件页通过配置表单写入 `enabledByDefault` / `defaultPresets` 后，Host 运行时通知规划器重新同步在线 Agent 的工具可见性与下一轮提示词。

### 为什么根条目是配置行

浏览器半边是按 Loader 行发现的：`client-modules` 用 `exactPackageSpecifier` 收紧行的 `name`，凡是含 `/` 的（子路径、路径、scheme）一律返回空，所以只有名字正好是 `dsh-agy-mode` 的行才会带上本包的 `./client` bundle。根导出（`dsh-agy-mode`、`config.js`）就是配置行，规划器则挂在同包的 `dsh-agy-mode/planner` 子路径；两行都在 Host 层，不再有 preset 子行。

## 补丁结构与导出一致性守卫（ARCH-02）

`npm run check:patch`（`scripts/check-patch.mjs`）取代旧的 Standard 预设漂移检查：解析本包 `cordis.patch.yml`，要求它在 Host 层恰好插入 `agy-planner-config` 与 `agy-planner` 两行、禁止出现 `preset-agy` / `@deepseek-ai/dsh-agent-preset` 镜像，并核对两行插件名能通过 `package.json#exports` 解析到存在且导出 `name`/`apply` 的模块、补丁里的配置键确实被对应行读取、所有导出目标都被 `package.json#files` 覆盖。`test/patch-structure.test.js` 用最小样例覆盖成功与坏补丁（重新引入镜像、缺行、错名、缺导出、未知配置键、缺失目标文件）各条失败路径。真实 `dsh --profile web --dump-config` 也确认两行出现在合成 profile 的 Host 层。
