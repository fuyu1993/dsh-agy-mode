# 验证情况（历史归档）

> **历史归档**：本文件保留 v1.8.0 之前的逐版本验证记录与真机基线，仅作追溯；当前验证基线见 [../VERIFICATION.md](../VERIFICATION.md)，文档索引见 [../README.md](../README.md)。

本机实测过什么（`agy` 1.5.18，`~/.local/antigravity/bin/agy`），以及哪些还没验。

## 自动化测试

运行 `npm test`（或 `node --test`）会执行 `test/` 下的六十三个文件，覆盖：

- 纯函数：`reconcileEffort`、`resolveVerdict`（含 `fail` 但无问题也锁闸门）、`parsePorcelainStatus`、`prioritizeAndClipDiff`（源码优先于锁文件）、`renderReview`、`authHint`、`transientHint`、`summarise`、`boundedSet`、`promptUnits`、`clipToUnits`（按字节预算且不切断字符）、`isUntrackedNoise`。
- 子任务守卫的全部分支与 `agy_routes` 在主代理多轮及档位间的持久化；子代理在任意激活开关下始终隐藏并被拒绝调用全部 `agy_*` 工具、不注入协作提示词与启动策略，同时其改动仍标脏主闸门、并发改动仍判 `stale`、委派预算仍生效。
- 审核闸门：根节点与子代理的改动、空 `fail` 锁闸门、`stalled` 在新改动后重新武装、只读 shell 命令对真实临时 git 仓库的指纹验证。
- `collectDiff`：未跟踪文本文件的纳入、二进制与符号链接的跳过、任务内提交的 `baseHead..HEAD` diff。
- `runAgy`：按根节点串行、过期会话恢复、瞬时失败重试，以及 `agy_models` 的登录提示。
- 审核进行中到来一条只读 shell 调用，不会让这次 `pass` 失效。
- `agy_review` 的 diff 预算：`diffMaxBytes` 生效，提示词其余部分（需求、证据、评分规则）部完整保留。
- 无 `HEAD` 的仓库：合并 `git diff` 与 `git diff --cached`，`git add` 过的文件也会送审。
- 审核通过后基线前移：多阶段任务再审第二段时，不会重复发送已通过的旧 diff。
- 干净仓库的指纹：`git status --porcelain` 为空时不执行任何 `git diff`；未跟踪条目用 `lstat` 读取，符号链接无法把仓外文件带进哈希。
- 排队中的 agy 调用：控制器在 root 锁之前注册，新用户消息可以打断它，且它不会再 spawn 进程。
- 编排记录：调用开始/结束（含失败、排队兄弟不误清 live）、计划裁剪、评审轮次与问题规范化、各项上限与 LRU、深拷贝隔离、空 id 不抛错。
- 闸门快照：`clean` / `dirty` / `reviewing` / `fail` / `stalled` / `accepted` 六态，以及空 fail 合成一条 major、放行在出现新改动后失效。
- 快照组装：从事件日志还原调用、评审（含 `(file:line)` 解析）、计划（只认 plan 档、去掉 `agy so far` 账单行）、清单（最新一版 `todo/write`）与闸门；内存记录存在时优先于日志，并在 `derived` 里逐项标记。
- 编排路由：支持 `GET` 与 `POST`、缺参数 400、未知会话 404、无 bridge 503、`connection` 拒绝透传、子会话归到根任务、预算取共享覆盖而非记录副本、`liveDescendants` 逐层计数并在服务缺失时返回"未知"。
- 运行时发布：一次 `agy_consult` 之后记录里有 done 调用、token 与计划；`agy_review` 之后有评审条目与 `clean` 闸门；失败的调用记录为 `error` 且不再是 running。
- 客户端编排页：Tab 以 `dsh-agy-mode/orchestration` 注册且**不带 guide 条目**、body 与 title 两个 slot 注册、`preview` 能从一个快照渲染出席位/闸门/裁定/计划/清单/调用/预算/步骤八个区块，插件页入口只在右侧栏可用时出现。
- 共享工具（`shared.js`）：`boundedSet` 的 LRU 顺序与上限、工具集合严格等于文件类与 shell 类之并、`liveDescendants` 逐层计数并在服务缺失/抛错时返回未知、`findRepoRootSync` 向上找 `.git`，以及 `index.js` / `orchestration-http.js` 的历史导出路径仍指向同一函数。
- 状态合并（`state-store.js`）：两个实例交错写入后双方 root 与会话都在，加法统计等于「初始 + A + B」（不重复计费）；删除不被旧副本复活；损坏文档自愈；Windows 锁住的 `rename` 会退避重试、仍失败则原位覆盖而不先删目标；写失败时增量保留到下次成功且只记一次。
- 闸门持久化：`gates` 在文档里往返、1.0.2 的旧文档照常加载、重新挂载后 `turn-stopping` 仍拦截、`nudgedTurn` 与进行中审核计数被刻意丢弃、失败评审的轮次/未解决项/增量提示词跨重启保留、stalled 闸门重启后可直接放行、面板快照与路由在记录缺失时回落到持久化闸门。
- 仓库策略可见：摘要的字段/告警上限与归一、快照转发、`agy_review` 的可信与降级两条发布路径、自检从子目录找到仓库根并合并实时结论、关闭开关时显示停用、配置接口的 `session.repoPolicy`（有摘要 / `null` / 清空）与客户端单测/面板渲染。
- 共享解析器：`parseReviewTextCore` 在预检前缀、PASS / PASS with notes / FAIL、位置提取开关与预算告警下的行为，服务端适配器与核心实现逐字段一致，客户端生成块与 `review-parser.js` 逐字节相等且两端对同一文本给出同一判定。
- v1.4.0 安全与评审引擎：`test/security-v140.test.js` 20 项、`test/review-engine-v140.test.js` 24 项、`test/state-sync-v140.test.js` 与 `test/report-export-v140.test.js` 等状态/导出回归、`test/v140-integration.test.js` 10 项根集成（脱敏、预检确认与环境过滤、argv 安全参数、160KB 分片 map-reduce、尾部预算、特殊 Git 路径），以及 `test/client-bundle.test.js` 新增 2 项面板/工具卡导出与待确认预检 UI 回归；本地 `test/` 被 `.gitignore` 忽略，不随包发布或 Git 跟踪。

### 1.0.0

能力补全迭代：任务状态持久化、仓库级评审策略与一键场景、CLI 联动与手动自检、增量复审提示、可选自适应快审、成本软上限与累计用量、计划版本与问题演进。`npm test` 237 项，`npm run check:drift` 一致。

- **持久化（FEAT-06）。** 新增 `state-store.js`：$DSH_HOME 下的 JSON 文档，原子写入、去抖、按 200 个任务根裁剪；会话、评审基线、花费、路由/预算、每日用量与最近 CLI 观测跨重启保留。测试覆盖往返恢复、损坏文件、缺省路径、容量裁剪、每日统计与 7 天窗口；并验证预设侧把值镜像进存储、重启后从持久化会话续接、单次调用不会被重复计数（存储对外发的是深拷贝）。闸门轮次与非 Git 快照按设计不落盘（1.0.3 起闸门也持久化了，见下节）。
- **仓库级策略（FEAT-04）。** `.dsh-agy.json` 提供 rubric / focus / ignoreGlobs / downweightGlobs / preflightCommand；解析有上限、拒绝符号链接与超限文件；`allowedRoots` 被明确忽略（agent 可写文件不能扩大 agy 可读目录）。被本次改动修改过时，其 preflight 与忽略/降权全部失效并在提示词里说明。测试覆盖可信与篡改两种路径、glob 匹配、越界/超限文件。一键场景（快速省钱/日常均衡/严格把关）由 `config-model` 提供并在插件页、快捷配置与 `/agy` 使用。
- **CLI 联动与自检（FEAT-05）。** `--disable-slash-commands` 与 `--add-dir` 透传，旧版 CLI 拒绝时各自动回退一次并记住；`init` 事件上报的工具数被记录进持久化状态。`/api/agy-mode/doctor` 手动运行 `--version` / `--help` / `models` 三个零额度探针，返回路径、版本、登录、能力与工具数；测试确认它从不发送提示词、跨站与 GET 被拒、缺实现时 503。
- **增量复审（FEAT-07）。** 每轮把送审 diff 按文件摘要记下；下一轮同验收周期内列出「自上次以来变化 / 未变化 / 已不存在」的文件，并在提示词中要求只复核变化部分。测试用真实 Git 仓库验证第二轮提示词。
- **自适应快审（FEAT-08）。** 仅首轮、diff 模式、无显式模型、无截图/产物、未改敏感文件、diff 未裁剪时，文档或 ≤N 行小改动才可切到快问档；同一 Schema、同一闸门，降级原因进入工具结果、评审记录与面板。测试覆盖 docs-only、tiny、超行数、敏感文件、裁剪与显式模型阻断。
- **成本护栏与累计用量（FEAT-09）。** `softCallLimit` / `softTokenLimit` 只提醒不拦截，工具结果追加 `⚠ agy budget warning`；快照带 `costGuard` 供面板标黄；config 路由返回今日/7 天统计，插件页展示。测试覆盖阈值、0=关闭、工具结果与面板。
- **计划版本与问题演进（FEAT-10）。** `recordPlan` 保留最近 5 版（兼容旧的单条 `plan`），事件日志也能还原多版；同一验收轮次内按文件+行距+文本相似度做贪婪 1:1 匹配，标 `新增/仍存在` 并列出 `已消除`，跨轮次不比较。测试覆盖版本裁剪、事件还原、匹配与跨回合清空。

### 1.0.1

边界修复与高频体验优化（`docs/V1.0_CHECKLIST.md` 的 `V1-FIX-01`~`06`、`V1-UX-01`~`02`）。`npm test` 251 项，`npm run check:drift` 一致。

- **子目录送审的基线（V1-FIX-01）。** `baseHeads` 的键从「调用传入的 `cwd`」改为「该目录所属仓库的根」：`ensureBaseHead` / `advanceBase` / `agy_review` 三处共用 `baselineDir()`，用向上找 `.git` 的方式归一（不额外 spawn `git`，因为它跑在每次写调用与预检之前），并保留旧键回退，升级不丢已记录的基线。测试在真实仓库里于根目录改文件+提交，再从 `packages/a` 送审，断言提示词里出现 `working tree + commits since <起始 HEAD>` 与该提交。
- **`.dsh-agy.json` 可信判定（V1-FIX-01）。** 拿不到本任务基线时不再默认 `trusted = true`，而是 fail-closed：`trusted` 必须同时满足「该文件在工作区干净」且「`git diff baseHead -- .dsh-agy.json` 为空」。降级原因写进警告文本（`changed-since-baseline` / `dirty` / `no-task-baseline` / `git-failed`），让面板与提示词能说清为什么规则没生效。测试覆盖两条路径：根目录提交过该文件后从子目录送审（`changed-since-baseline`），以及干净仓库里本任务尚未写过基线时直接送审（`no-task-baseline`）；两者都断言规则段消失、仓库预检不执行、警告点名原因。
- **自适应快审的档位（V1-FIX-02）。** 拆成两档：`adaptiveReview` 只放行纯文档改动（默认 ≤ 400 行、≤ 20 个文件，`adaptiveDocsMaxLines` 可调），极小源码改动需要单独的 `adaptiveTinyCode`（默认关闭，`adaptiveMaxLines` 默认 30 行）。测试覆盖「默认不因行数少降级」、开关单独生效、文档超行数/超文件数被拒，以及提交进来的代码仍能阻止文档误降级。
- **软预算计入思考（V1-FIX-03）。** `evaluateCostGuard` 的 token 口径改为 输入+输出+思考，配置描述同步；测试用「I/O 未超、加上 thinking 才超」的样本断言 `exceeded` 触发，并保留旧持久化统计（无 `thinking` 字段）仍可累加。
- **续接轮换（V1-FIX-04）。** 会话条目同时记 `invocations`，`turns = max(invocations, num_turns)`，轮换判断取 `max(turns, invocations)`：CLI 把 `num_turns` 报成累计值还是单次轮数，都会在 `maxConversationTurns` 处换新会话（评审时发现只读 `invocations` 会让「累计 `num_turns` 已超限、`invocations` 还很小」的场景永不轮换，已改为两者取大）。测试两条：每次 `num_turns: 1`、上限 3、连续 4 次调用后第 4 次不带 `--conversation`；以及 `num_turns: 5` 已超上限 3 时第 2 次就冷启动。
- **缓存命中率（V1-FIX-05）。** 全链路统一为 `cached/(input+cached)` 并去掉 `Math.min(100, …)`：`costLine`、`state-store.getStats().cacheHitPct`、客户端 `formatTokenBits`、事件日志反解析（`input * pct / (100 - pct)`）四处一致。测试用实测样本 `input: 28502 / cached: 57416` 断言 67% 而非 100%，并把历史断言从 50% 更新为 33%、60% → 38%、67% → 40%。
- **续接用量记账（V1-FIX-06）。** `stream-parser.netUsage()` 用会话条目上的累计水位线只截取本次增量；`recordSpend`、工具返回的 `usage`/`tokens`、调用行与日桶全部改用增量，水位线随会话条目一起持久化，重启后也不会重复计费。水位线缺失或数值回落（CLI 重置）时按全量计，宁可多报也不漏计。测试覆盖连续两次调用累计/增量换算、任务总计等于两次增量之和、以及重启后沿用同一水位线。
- **插件页一键场景（V1-UX-01）。** 场景按钮改为一次 `POST /api/agy-mode/config`（`scope: "global"` + 整个 `tiers`），与快捷弹窗、`/agy` 同一原子路径；不再逐字段写九次，也不再强制把三档 `enabled` 重置为 true。场景列表在 `remote.presets` 缺失时用内置常量兜底，`client-bundle.test.js` 断言这份副本与 `config-model.js` 的 `SCENE_PRESETS` 完全一致。测试用 hook shim 真正点一次按钮，断言只发 1 个 POST、`form.set` 调用为 0、payload 里没有 `enabled`。
- **累计用量刷新（V1-UX-01）。** 用量区块补「刷新用量」按钮并展示思考 token；测试点击后断言 config 路由被重新读取、文本里出现 thinking 数值。
- **单轮询与工具卡中止（V1-UX-02）。** 新增 `createSnapshotHub()`：每个会话一条通道（计时器、在途请求、`revision`、最后快照），面板与运行中工具卡按引用订阅，最后一个订阅者离开才停表并 abort；空闲通道保留快照与 `revision`（重挂载先拿缓存、不闪 loading），只有被 `MAX_CHANNELS` 淘汰才真正关闭。`load()` 在每次 `await` 后校验「本次请求仍是当前请求」，被 `refresh()` 或隐藏中止取代的响应不会写状态、也不会重新起表。面板的人工控制改走 `refresh()`（清掉 `revision` 强制拿全量）。原 `useOrchestrationSnapshot` 的窗口可见性、304、404 分类与 AbortError 处理全部保留（既有 FIX-20 用例不改仍绿）。运行中的工具卡头部新增「中止」按钮，直接 `POST orchestration { action: 'interrupt' }`（没有会话 id 时不渲染）。测试直接对共享通道断言：第二个订阅者加入不新增请求、一次 `refresh()` 只发一个请求、最后一个订阅者离开后通道仍保留快照、重新挂载先读到缓存；另有「点中止发出正确 POST」用例，以及通道上限用例：空闲通道位于活跃通道之后时仍会被淘汰，而第 9 个仍在用的会话不会被自己的插入动作误淘汰（这条用两个故意回退过的实现验证过会变红）。

本机没有在真实 GUI 里跑过 1.0.0 的界面项（场景按钮、策略字段、统计/自检、计划版本切换、演化徽章）：以挂载渲染与逻辑测试覆盖，视觉仍需装进 profile 并重启 DSH 后确认。

### 1.0.3

可靠性与可观测性加固（`docs/V1.0_CHECKLIST.md` 的 `V1-REL-01`、`V1-REL-02`、`V1-UX-03`、`CHORE-02`，以及 `CHORE-01` 的去重一半）。`npm test` 288 项，`npm run check:client` 与 `npm run check:drift` 一致。

- **闸门跨重启（V1-REL-01）。** 状态文档新增 `gates`，仍是 `version: 1` 的加法扩展；1.0.2 写的文档没有该字段，照常加载。持久化的是脏目录（≤32）、`epoch`、未解决项与上一轮问题（各 ≤12 条）、轮次、验收周期、`stalled` 与人工放行原因；刻意不存正在进行的审核计数与「本轮已提醒」游标——旧进程已死，重启后回合号还可能复用。写穿只在五处状态转换发生（标记脏、评审判定含 stale-pass、stalled 翻转、人工放行、重置轮次），挂载时立即水合并把仍有阻塞信息的闸门发布到共享记录，路由在记录缺失时回落到持久化闸门。测试真实地「重启」：新建 `createRuntimeState` 指向同一文档、重新 `apply`，断言 `turn-stopping` 仍拦截、`nudgedTurn` 没有吞掉引导、失败评审保留轮次与未解决项、下一次 `agy_review` 的提示词仍带「上一轮已报告」段、stalled 闸门在面板里可直接放行且 cycle 前进。
- **多进程写入（V1-REL-02）。** 写入改为读-合并-写：`revision` + `writerId` 识别外部更新；键值表按 key 做 last-writer-wins（脏键/删除键）；加法的 `spends` / `dailyStats` 用「磁盘基准 + 本实例待写增量」重建，绝不做「本地总数 + 磁盘总数」。Windows 侧不再 `unlink` 目标，先退避重试（5ms、15ms），仍被占用则 `copyFileSync` 原位覆盖，另有最多 3 次异步重试。测试用两个 store 实例交错写同一文件，断言双方根与会话都在、求和精确（A 写 100 再写 30、B 写 20 → 150，不是 180）；并覆盖删除不被复活、损坏自愈、锁住重试不抹目标、原位拷贝兜底、写失败保留增量。
- **仓库策略可见（V1-UX-03）。** `loadReviewRepoPolicy` 现在总是回报 `provenance`；运行时据此在**预检与评审之前**发布 `repoPolicy` 摘要（status / present / trusted / provenance / path / fields / ignoreGlobsCount / ignoredPaths / preflightActive / warnings），收集完 diff 再补被忽略的路径数。`syncRoot` 白名单与 `normalizeRepoPolicy` 都设了上限（字段 8、告警 6、路径 240、单条告警 240），因为快照每 2 秒轮询一次。状态区分得很干净：没有文件是 `absent`（面板与弹窗都不渲染，不会把「没有策略」误报成「配置坏了」），存在但解析失败才是 `invalid`；评审目录自己的坏文件也不会被仓库根的合法策略顶替，面板说无效就是评审实际没用。面板闸门区新增一行（可信绿色、降级/无效警告色、停用灰），快捷配置弹窗只在有摘要时显示同一行（自带 layout 与状态色，两个 span 不会挤成一行），`derived.gate` 逻辑不受影响；自检的 `repoConfig` 改为从仓库根向上查找，有任务记录时合并运行时结论，开关关闭时明确报「停用」。测试覆盖可信（子目录送审仍找到策略、字段与忽略数正确）、降级（任务提交了该文件 → `changed-since-baseline` + 告警）、缺席（没有任何策略文件 → `absent`，不误报 invalid）与「子目录坏文件不被根策略顶替」四条发布路径、记录写入时的上限归一与 `null` 清空、快照转发与上限、路由回落、自检三态（含仓库根查找与告警合并）、客户端单测与面板渲染、配置接口的三态。
- **共享工具（CHORE-02）。** 新增 `shared.js` 叶子模块，收拢四处 `boundedSet`、两处 `MUTATING_TOOLS`、两处 `liveDescendants` 与只存在于 `index.js` 的 `findRepoRootSync`；`index.js` / `orchestration-http.js` 保留原导出路径。`liveDescendants` 统一为「服务缺失/抛错返回 `undefined`」，委派守卫侧 `?? 0`，面板仍能区分未知与 0。
- **解析器去重（CHORE-01 的一半）。** 新增 `review-parser.js`（零依赖），服务端 `parseReviewText` 与客户端 `parseReviewText` 都改为调用 `parseReviewTextCore`，差别只剩 `{ extractLocation }` 与 `verdict` → `verdictKind` 适配；`scripts/sync-client-shared.mjs` 把同一段源码生成进 `client.js`（`npm run sync:client` / `check:client`），并有逐字节漂移守卫与两端行为一致的两条回归。全量 `src/client/` 组件拆分留在 v1.1.0，理由与冻结的模块边界写在清单里。

### 0.9.0

能力跃升迭代：评审前本地预检、运行中活动与按修订号刷新、编排面板手动控制。`npm test` 193 项，`npm run check:drift` 一致。

- **预检门禁。** `preflightCommand` 在 `agy_review` 收集 diff 之前由插件自己执行：失败或超时直接报错并附**日志尾部**（超长输出裁掉开头、保留结尾的失败断言），测试确认此时唯一被 spawn 的是预检 shell、没有 agy 进程；通过时 `✓ 命令 in Nms` 进入工具结果、送审提示词与评审记录，agy 看到的是插件跑出来的事实。带预检前缀的评审文本也能被两处 `parseReviewText` 正确定位判定行。
- **实时活动。** `runAgy` 在进程运行期间按 `readFrom(offset)` 增量拉取 stdout，只把完整行喂给解析器（避免 UTF-8 被切坏），`step_update` 经节流写入共享记录的 `live.activity`；有状态替身验证运行中可读到步骤号、类型与文本，调用结束后 `live` 回到 `idle`。读取器没有 offset 协议时退回旧的退出后一次读取。
- **按变更刷新。** 快照 `revision` 是「记录修订号 + 整套快照的摘要」，因此席位路由、预算、全局默认、运行中子代理数与模式切换都会让 `sinceRev` 失效，而不只是共享记录写入。路由测试覆盖首读 200、同修订 304、记录写入后 200、路由/默认/子会话/模式变化后 200；客户端测试覆盖 `sinceRev` 透传与 304 时保留上一份快照。
- **手动控制。** 规划端把 `interrupt` / `resetConversation` / `acceptStalled` / `resetRounds` 作为普通函数发布到 `agyRuntimeState.controls`，不给模型任何工具入口。路由新增受同源校验保护的 `POST`，测试覆盖动作透传、放行原因进入响应快照、跨站 403、未知动作 400、运行时缺失 409。客户端测试覆盖实时活动行、四个控制按钮、finding 复制文案，以及没有 `onAction` 时不渲染死按钮。

本机没有在真实 GUI 里跑过 0.9.0 的界面项（活动行、控制按钮、复制按钮）与真实 agy 的流式活动：以 `node --test` 的有状态替身与挂载渲染覆盖逻辑与文案，视觉与真实 CLI 的 `step_update` 节奏仍需装进 profile 并重启 DSH 后确认。

### 0.8.3

小优化迭代：三档启停、面板滚动与缓存展示、评审轮次与中文化。`npm test` 168 项，`npm run check:drift` 一致。

- **三档开关。** Host 行新增 `planEnabled` / `consultEnabled` / `reviewEnabled`（默认全开）；快捷配置弹窗与插件页每档带勾选框，关闭时该档输入禁用。空白新会话写全局默认、运行中会话即时覆盖、恢复默认一并清除；`enabled` 不经 review→plan 继承。工具在启动子进程前硬拦截被关档位（`agy_consult(mode:"review")` 归审核档）；审核关闭时收尾不再拦截、闸门记录显示拦截关，脏标记仍累计以便重开后立刻感知。启动策略变量逐档标注禁用并给出规避规则，三档全关时不再指示调用。
- **面板滚动。** 编排根与状态页补 `overflow-y:auto` 与 `min-height:0`，子项禁收缩：宿主窗格本身 `overflow:hidden`，长内容不再被裁掉且无双滚动条。
- **缓存展示。** 调用行改头行+指标副行，命中率独立徽章（命中高亮、零命中灰字），窄栏不裁切；中英文案走 locale（命中缓存/输入/输出/思考）；DSH 重启后任务总计亦可从事件日志的成本行回退。
- **评审轮次。** 闸门新增验收轮次 `cycle`（pass 或重武装后 +1），与轮次内第几次评审 `round` 组合展示「第 X 轮 · 第 Y 次评审」与轨迹短标；事件日志派生与旧记录缺字段时由 `annotateReviewCycles` 顺序回填，始终在裁剪历史前标注。
- **中文化。** 编排评审裁定（通过/通过·有备注/未通过）、严重级别（阻塞/严重/次要/细微）、范围与 token 词条中文显示，英文 locale 不变；对话流工具卡同步。

本机没有在真实 GUI 里跑过 0.8.3 的界面项（面板滚动、开关勾选、徽章与轮次文案）：以 `node --test` 有状态替身、真实点击与挂载渲染覆盖，视觉仍需装进 profile 并重启 DSH 后确认。

### 0.8.2

在 0.8.1 基础上收尾 P2 与工程清理（未改编排面板结构）：`npm test` 150 项，`npm run check:drift` 一致。

- **界面布局。** 工具卡头部（及编排席位行）补 `box-sizing:border-box`：此前 `width:100%` + 内边距 + 边框在无全局重置的宿主下溢出容器，运行中的计时器被聊天区滚动条盖住；运行中卡片头新增可换行修饰，窄宽时 meta 整行下移而不是挤压。聚焦档位改为状态，点选模型标签高亮随之更新。
- **轮询与错误分类。** 编排面板在窗口隐藏时取消定时器并中止在途请求，回到可见时立即拉取；`404` 只在 JSON `{error:'session not found'}` 时当空态，其余按旧 Host 无路由走不可用提示。
- **数据展示与日志回退。** 调用行与任务总计补缓存命中率与思考 token；日志解析兼容无行号 `(file.js)` 位置、只认 `agy_review` 工具本身的裁定，并忽略结果为失败的变更调用（无结果的调用仍按未知计脏）。
- **打开面板与可达性。** `openPanel` 优先按会话作用域打开；可展开行支持回车/空格，页脚按钮打不开时给出轻提示。
- **服务同步。** `agy_routes`、`agy_delegation_budget` 写入后立即发布共享记录；启动策略变量按宿主传入的 assembly 上下文解析本会话覆盖（旧宿主无上下文时回退全局默认）。
- **清理。** 删除已无调用方的 `modelProbeNonce` volatile 字段；更新客户端包头注释与 README 口径（八个区块）。

本机没有在真实 GUI 里跑过 0.8.2 的界面项（卡片换行、聚焦高亮、轮询启停、页脚提示）：以 `node --test` 中有状态的 hooks 替身与真实点击覆盖逻辑分支，视觉仍需装进 profile 并重启 DSH 后确认。

### 0.8.1

修复与加固收口：完成 `docs/OPTIMIZATION.md` 的 P0/P1（`FIX-01` ~ `FIX-17`），`npm test` 从 117 项增至 **140 项**，`npm run check:drift` 仍逐条一致。

- **答复与续接。** `normaliseResult` 只在传了 `--json-schema` 时把 JSON `response` 解包为 `structured`；无 schema 的 JSON 答复按文本返回。`init` 事件的 `conversation_id` 被保留，作为 `result` 省略该字段时的兜底。
- **路径。** `git status` / `diff` / `log` 统一带 `-c core.quotepath=false`；`unquoteGitPath` 按字节解码 `\NNN` 八进制序列，中文与空格的未跟踪文件能进入指纹与评审 diff。`collectUntrackedDiffs` 以 `realpath(cwd)` 为根比对，`runAgy` 的隐式 `cwd` 也做同样规范化，symlink 打开的会话不会每次冷启动。
- **失败分类。** 未登录、`entitlement`、限流各自快速失败并保留会话；只有 502/503/504、`overloaded`、`temporarily unavailable` 才在同一会话上重试；只有 `conversation ... not found/invalid` 这类不可续接才丢弃会话并冷重试一次。`resolveExecutable` 失败也会关闭面板里那条调用。
- **提示词。** `runAgy` 支持 `rebuildPrompt(limit)`；`agy_review` 在 `stdin→argv` 回退时按 argv 预算重建，只重裁 diff 段，需求、证据与评分规则保持在尾部。
- **状态。** `agy_review` 开始即发布 `reviewing`，抛错或返回错误时递减并重新发布；空会话不再被标成「来自会话日志」；取消排队中的调用会把 `live` 指回仍在运行的那次；评审记录写入 `ms` 与 `tokens`。
- **配置与界面。** `disposed` 改由单一生命周期 effect 维护，Web 路由重载不再永久锁住配置写盘；`probeModels` 与 planner 共用 `command`（可配置 PATH 外的 `agy`）；`/agy` 的完整配置弹窗按已挂载宿主选择渲染位置（首页只有 hero 宿主）；编排面板切换会话时重置轮次选择与关闭守卫，并对轮次下标做钳制。

本机没有在真实 GUI 里跑过 0.8.1 的界面项（弹窗宿主选择、轮次钳制、`reviewing` 实时状态）：这些用 `client.js` 的 `preview` / `internals` 与运行时记录在 vm / `node --test` 中验证，视觉与轮询仍需装进 profile 并重启 DSH 后确认。

### 0.8.0

新增右侧边栏的**编排面板**（只读视图），以及支撑它的共享记录、快照组装与 Host 路由。`npm test` 从 73 项增至 **117 项**，`npm run check:drift` 仍逐条一致。

- **共享记录。** `orchestration-store.js` 挂在 `agyRuntimeState` 上（与 `agy_routes` / `agy_delegation_budget` 同一对象）：运行中的调用、计划、评审、闸门、花费与预算。记录有上限（40 次调用 / 24 轮评审 / 200 个任务根），读出去的是深拷贝，测试覆盖上限淘汰、兄弟调用不清 `live`、失败调用收尾。
- **快照。** `orchestration-snapshot.js` 是纯函数：内存记录优先，否则从会话事件日志还原调用、评审、计划与闸门，并在 `derived` 里逐项标注来源。日志路径的三个细节有测试：评分行里的 `(file:line)` 解析、只把 plan 档答复当计划、去掉 `agy so far` 账单行。
- **路由。** `GET /api/agy-mode/orchestration?sessionId=…`：沿用 config 路由的鉴权与 loopback 规则，只接受 `GET`，子会话归到任务根，参数/会话/bridge 的错误各有确定状态码。
- **运行时发布。** `runAgy` 在调用开始/结束写记录，plan 档答复另存为计划，`agy_review` 写评审条目，闸门与花费在 `tools/execute`、`turn-stopping` 的转换点同步。失败（非零退出、空答复、被打断）也会收尾，面板不会留下一个永远转圈的调用。
- **客户端。** Tab `kind` 为 `agy-mode/orchestration`，注册 body 与 title 两个 slot，**不注册 guide 条目**（guide 是全局的，会把它广告到每个模式）；入口是标题栏 `◈ 编排`、`/agy` 首项与插件页底部，均以 `active` 门控；已知预设不是 `agy` 时页面停止轮询，快照返回 `active: false` 时自动关闭标签页。
- **顺带修复。** `/agy` 的「打开完整快捷配置」此前把弹窗交给 `undefined` 宿主，没有宿主认领，弹窗不会出现；现在显式指向标题栏宿主。

本次**没有**在真实 GUI 里跑过面板的视觉效果：本机开发时插件以副本装在 profile 里，改这份 checkout 不会热更新到正在运行的 DSH。面板的结构、注册与七个小节的渲染用 `client.js` 的 `Body.preview` 在 vm 里验证；轮询、自动关闭与真实样式需要在把本版本装进 profile 并重启 DSH 之后确认。

### 0.7.1

模式名改为「反重力规划模式」，插件页、快捷配置与工具卡片的中文文案统一为「反重力」，`docs/DETAIL.md` 与 `docs/VERIFICATION.md` 整篇译为中文。功能与测试未变：`npm test` 仍 73 项，`check:drift` 仍逐条一致。

### 0.7.0

`npm test` 现在共 73 项，分布在五个文件；`npm run check:drift` 会与已安装的 DSH 比对预设清单。

0.8.2 的体验打磨与清理（`docs/OPTIMIZATION.md` 的 P2 与工程清理项）新增覆盖：

- **折叠通知。** `agent/turn-stopping` 用 `source: { kind: 'plugin:agy-mode', form: 'notice', summary }` 引导，审核提醒不再伪装成用户气泡。
- **持久默认值。** reader 带上 `defaultAllowSubagents` / `defaultMaxChildren` / `defaultMaxDepth` 时，守卫无需 `agy_delegation_budget` 就允许一层委派，仍执行深度上限，并允许本任务答案覆盖默认。
- **启动策略。** 注入的 `agy_startup_policy` 变量在默认值齐备时告诉 DSH 不要问，关掉 `skipStartupQuestions` 后回到问卷口径。
- **档位路由。** `agy_consult` 传 `mode: "review"` 时到达 `review` 档。
- **stdin 提示词。** 首次尝试不带 `--print`、把提示词放进 `stdio.stdin.data`；CLI 拒绝 `--input-format` 时一次性回退到 `--print` argv，之后保持回退。
- **打断。** `source.kind === 'user'` 的消息中止在跑的子进程并以打断信息拒绝；`plugin:agy-mode` 通知不会打断。
- **非 Git 工作区。** `workspaceSnapshot` 过滤噪声、跳过符号链接；只读 shell 命令不会弄脏闸门，新建文件会；审核提示词由快照构建（并列出 screenshots 与 artifacts），不必冷启动。
- **审核基线。** agy 接受了一段已提交的工作后，任务基线前移，之后的审核不再重发这一段。
- **干净树指纹。** `git status --porcelain` 为空时，只读 shell 调用完全不执行 `git diff`；未跟踪条目用 `lstat` 读取，符号链接无法把仓外文件拉进哈希。
- **模型目录刷新。** 插件页发 `POST /api/agy-mode/config {refreshModels:true}`，Host 只探测一次，不再每秒轮询 volatile nonce。
- **截图范围。** 超出允许根目录的截图路径在构建任何提示词之前就被拒绝。
- **快捷配置路由。** `GET/POST /api/agy-mode/config` 报告预设与空白会话状态、写会话级覆盖而不动全局默认、持久化全局默认、清除覆盖、拒绝跨站 POST 与 `Origin: null`，并且仍然会把会话级弹窗里改的行为开关落库。
- **客户端 slot。** bundle 注册首页胶囊、标题栏胶囊、两个 `tool.call.toolview` 与 `/agy` 命令，且不再注册侧边栏条目；已完成的审核卡片与运行中的 consult 卡片都能渲染。
- **预设漂移。** 解析器处理嵌套分组与 YAML 块标量；与已安装 `preset-standard` 的实机比对通过。

本机手工验证过（agy 1.5.18）：CLI 接受从 stdin 传入提示词且不带 `--print`（`--input-format text`、`--output-format stream-json`、`--conversation`、`--json-schema` 可同时使用），并正常返回 result 事件。`--print -` 与 `--print ""` 都不行，这正是 stdin 路径干脆不带 `--print` 的原因。

### 0.4.5

一次审计发现两个缺陷，且都在常规使用中可达。

- **未跟踪的符号链接把目标文件泄漏进了提示词。** `collectUntrackedDiffs` 先确认 `resolve(root, relPath)` 落在仓库内，随后调用 `stat` 与 `readFile`——两者都会跟随链接。一个未跟踪的 `leak -> ~/.npmrc` 因此通过路径检查，把目标文件的字节引进了送给 agy 的 diff。现在先 `lstat`，遇到符号链接直接跳过，读完后还用 `realpath` 复核，以防期间被换掉。跳过会像其它省略一样报成 `<path> (symlink)`。
- **审核期间的一条只读命令让 `pass` 失效。** 闸门只在任务干净时才采样仓库指纹。旧代码在已脏的任务上仍会在 shell 调用后计算一次、丢掉结果，然后落到 `markDirty` 并把 epoch 推高——于是审核飞行期间到来的 `git status` 让判定显得过期，任务被赶回去重审已经通过的工作；同时还为这个被丢掉的结果付了三次 git 调用加最多 200 次 `stat`。
  第一次修法治了症状却破坏了不变式：对脏目录上的所有 shell 调用都跳过 `markDirty`，也跳过了审核期间真正改文件的 `bash`，那次编辑于是被记到一次从未看见它的 `pass` 头上。现在闸门带一个进行中审核计数器（`gate.reviews`），任务干净**或**审核正在跑时都会采样指纹，只有指纹不变才短路；不再有任何「按脏标记走捷径」的路径。

三个测试守着这一点，且都确认过在它们要拒绝的行为下变红，而不只是在新代码下变绿：移除符号链接防护时 `not ok 28`，脏任务上的 shell 调用不采样时 `not ok 29`（0.4.4 的行为），脏目录短路 `markDirty` 时 `not ok 30`（被否决的第一次尝试）。

### 0.4.1

- **配置行根本挂不上。** 0.4.0 用 `ctx.set('agyModeDefaults', …)` 发布 reader，Cordis 以 `cannot set property "agyModeDefaults" without provide` 拒绝——fiber 只能赋值自己声明过的名字。所有插件页都加载不了这一行。改用 `ctx.provide` 后修复：它声明服务并注册自己的销毁器。
- 挂载代码搬到 `config-runtime.js`，`npm test` 才够得着：它原先住在 `config.js`，而那里 import 了 `@deepseek-ai/schemastery`，从本仓库检出的目录加载不了。0.4.0 就是这样带着绿灯发布了 bug。
- 现在有四个测试覆盖它。测试替身执行真实契约——名字没声明过 `set` 就抛错——把修复回退成 `ctx.set` 会让四个测试复现完全相同的生产错误，因此这条规则不会悄悄回归。

### 0.4.2

- `mountConfig` 无条件注册 `options.reader`，不传 reader 的调用方拿到 `undefined` 服务，preset 行会在每次 agy 工具调用时执行 `undefined(tier)`。现在回落到 `createReader(config)`，并有测试在不传 reader 的情况下挂载并读回一档。
- 卸载测试只断言服务存在，从没断言卸载后消失：测试替身的 `provide` 返回了销毁器却没登记，清理循环什么也删不掉。现在替身按 Cordis 的方式登记 provider 的销毁器，测试断言卸载后服务确实没了。
- 27 项测试。回退 `provide` 调用仍会让其中五项变红。

### 0.4.0

- **只读 shell 不再要求审核。** 一次任务只有 `git status` 时收尾不会被引导；同一测试随后通过 `bash` 写 `app.js` 就会被引导——检查区分了两者，而不是一起跳过。均对真实临时 git 仓库测量。
- **只读 shell 不会重新武装已停下的循环。** 达到 `maxReviewRounds` 后，`git status` 不会改动 `stalled` 与 `rounds`。
- **审核飞行期间的改动让闸门保持关闭。** 子代理的 `write` 在 `agy_review` 运行时落地；审核返回 `pass`，随后的收尾仍以「审核运行期间工作区发生了变化」引导，而不接受该判定。
- **`cwd` 包含性。** 指向外部的目录会被拒绝，报错点名工作区与两个配置项；会话自己的目录、`allowedRoots` 中的条目、`allowExternalCwd: true` 各自放行。
- **提示词预算。** 给一份两倍提示词上限的中文改动，实际发送的 argv 仍不超过 `PROMPT_LIMIT_BYTES`，并且仍带 `Must satisfy:`、`How they verified it:` 与 pass/fail 评分规则——也就是旧的尾部截断最先丢掉的尾巴。diff 本身被裁剪并注明。
- **编辑器状态不进提示词。** `.idea/workspace.xml` 不出现在 diff、改动文件列表或省略列表里；旁边未跟踪的源码文件会出现，提示词只报一个被跳过路径的数量。
- **补丁形状。** `cordis.patch.yml` 用 loader 的 `js` 标签可解析：两条 insert（`agy-planner-config`、`preset-agy`）、24 个子行、`name` 仍是字面量字符串、4 个 `!!js` 子表达式保留。

### v1.2.2

入口、快捷配置、窄屏适配与视觉基线刷新（`UI-10` ~ `UI-14` 全部完成；仅呈现层改动 + 测试/文档，不改闸门判定、运行时语义与配置字段）。`npm test` **484 项通过**（v1.2.1 为 458 项，本轮新增 26 项：`test/capsule-v122.test.js` 6 项、`test/quick-dialog-v122.test.js` 10 项、`test/agy-menu-narrow-v122.test.js` 8 项，以及 `test/ui-baseline-v122.test.js` 2 项基线文档守卫；`client-bundle.test.js` 的 `/agy` 旧断言按 UI-12 更新）。`npm run test:coverage` 通过（10 个核心模块：行 97.41% / 分支 85.01% / 函数 92.42%，门槛 90 / 80 / 85）；`npm run check:client` 与 `npm run check:patch` 通过。验证环境：macOS arm64、Node `v22.23.1`、DSH `0.4.0-alpha.1`。本轮由两个子代理（继承父模型、max 推理）分别实现 `UI-11` 与 `UI-12` / `UI-13`，主代理实现 `UI-10` / `UI-14` 并整合。

- **UI-10 胶囊与入口状态。** `QuickConfigPill` 以 `useOrchestrationSnapshot(sessionId, false)` 被动复用共享快照通道：胶囊本身不启动任何轮询（测试断言仅挂载胶囊时 `/orchestration` 请求数为 0，与改版前一致），当面板或运行中工具卡让同一通道存活时读取缓存状态。激活态可叠加三种指示点：会话覆盖（`data-kind="override"`）、运行中（`agy-pill-dot-live`，脉冲，reduced-motion 下静止）、闸门待处理（`agy-pill-dot-gate`）；`title` / `aria-label` 汇总三档模型（含强度与关闭态）、激活来源、闸门一句话（无快照时「暂无闸门记录」）与状态摘要。`◈ 编排` 入口读取同一缓存快照，未解决数 > 0 时显示 `.agy-orch-entry-count` 数字徽标并把本地化计数写入标题，带 `data-gate="pending|none"`。首页与标题栏胶囊共用 `shortModel` 与 `[data-placement]` 统一截断 CSS；未开启会话仍是灰态胶囊且不显示状态点。回归：`capsule-v122.test.js` 6 项。
- **UI-11 快捷配置弹窗重排（子代理 quick-dialog）。** 顶部为作用域分段选择（`.agy-scope-option`，`data-scope="session|global"`、`aria-pressed`；空白会话禁用本会话、仅全局）、「本会话开启反重力协同」开关、激活来源与恢复跟随默认按钮；全局默认策略仅全局作用域可编辑。payload 保持：本会话 `scope:'session', alsoSaveDefault:false`（不含 activation）；全局 `scope:'global', alsoSaveDefault:true` + `activation`；`sessionActive` 仅在开关变化时发送。一键场景改为 `.agy-scene-card` 卡片（`data-preset`、`aria-pressed`），点选只把 `model` / `effort` 写入 draft（`sceneTierPayload`，不动 enabled 标志）；卡片预览与底部 `.agy-quick-save-preview` 都由 draft 对 `state.effective.tiers` 的差异计算，无差异显示「无改动」。底部 `.agy-quick-foot` 吸附（`position:sticky`），dirty 时显示 `.agy-quick-dirty`「未保存的修改」；× / 遮罩 / Esc 在 dirty 时改为显示 `.agy-quick-confirm`（`role="alert"`）与「继续编辑 / 放弃修改」，再次 Esc 取消确认；`role="dialog" aria-modal="true" aria-labelledby="agy-quick-title"` 等 UX-05 结构钩子就位。回归：`quick-dialog-v122.test.js` 10 项。
- **UI-12 `/agy` 命令菜单分组与当前值（子代理 agy-menu-narrow）。** `options()` 改为五组：开关（`__toggle_active__` 永远第一行，附 `__reset_session__` 与 `__open_panel__`）→ 场景 → 三档模型（每档一个分组，分组标题与每行 detail 都带当前生效值 `model · effort · 来源`；来源按 effectiveTier 语义判断会话覆盖 / 默认 / CLI 默认，含 review→plan 回退与显式空串截断；仅当前模型行 `active: true`）→ 子代理（当前 allow/并发/深度/来源）→ 诊断与配置（自检、完整配置）。未开启时会话开关之外的行仍保留并在 detail 前加「需先开启本会话反重力协同」原因；对这些行的 `onSelect` 为安全 no-op，`__toggle_active__` / `__doctor__` / `__open_dialog__` 仍可用（`__reset_session__` 保持可用以清除覆盖）。新增 13 个 zh/en key 对齐。回归：`agy-menu-narrow-v122.test.js` 8 项（激活结构/当前值、来源计算、未开启原因与 no-op、zh/en 对齐、onSelect payload 不变等）；旧 `client-bundle` 的 `/agy` 断言更新为未开启行仍存在且带原因、选中不写入。
- **UI-13 窄侧栏与中英文排版（子代理 agy-menu-narrow）。** `.agy-orch` 声明 `container-type:inline-size; container-name:agy-orch`；新增 `@container agy-orch (max-width: 480px / 360px / 280px)` 三档规则，调整摘要行、席位行、调用行、闸门控制 / 原因输入、目录行、小节标题等的换行与间距；基础规则加 `flex-wrap:wrap` / `min-width:0` / `overflow-wrap:anywhere` 作为不支持容器查询时的回退。新增 `middleEllipsis(text, max)`（保留头尾、中间省略，不超 max）并用于席位模型（28）、调用模型 + 强度（32）、闸门目录路径（36），元素 `title` 保留全文。回归：`agy-menu-narrow-v122.test.js` 含 `middleEllipsis` 边界、席位/调用/目录渲染文本缩短且 title 全文、静态 CSS 断言；真实 DSH 插件页窄视口 1100px 截图无溢出。
- **UI-14 视觉基线与渲染守卫（主代理）。** `docs/VERIFICATION.md` 新增「1.2.x UI 基线」小节（见下）；`review/v1.2.2-qa/` 归档 10 张真实 DSH `0.4.0-alpha.1` + 真实 Chromium 截图（gitignore，不进包）。渲染回归断言分布在 `capsule-v122.test.js`、`quick-dialog-v122.test.js`、`agy-menu-narrow-v122.test.js`、`panel-v121.test.js` 与既有 `client-bundle.test.js`；`test/ui-baseline-v122.test.js` 2 项守卫基线小节、截图清单与 release:check 顺序。zh/en key 对齐与 token 守卫由 `npm test` 内测试守护，并随 `scripts/release.sh` 的 `npm test` + `check:client` 在 `release:check` 中执行（删掉一个英文 key 或写入裸色值都会让 `npm test` 变红）。**未覆盖**：Standard / PTC / Creator / Minimal 会话内界面（编排面板折叠 / 筛选 / 闸门各状态、工具卡 verdict / 报错、会话内快捷弹窗）的真实宿主截图——隔离 DSH_HOME 未登录模型、无法建立会话与 agy 运行；这些状态以渲染断言覆盖，并在基线小节中如实标注。

**质量闸门：** `agy_review` 第一轮（scope=repo）**PASS with notes**，无 blocker / major：2 minor（场景卡片只有标题按钮可点、缺 `aria-describedby`；保存预览标题只覆盖档位路线而 dirty 覆盖全部字段）与 3 nit（胶囊指示点未纳入 `forced-colors` 规则、未知激活来源回退空串、`onSave` 开始时未复位关闭确认 / 确认块缺 `aria-labelledby`；基线 `01-home-capsule-off.png` 被宿主欢迎弹窗遮挡）。全部已修复：场景卡片整卡可点（`::before` 覆盖）并以 `aria-describedby` 关联预览 id；保存预览标题改为「保存将改动的档位路线」/「Tier route changes on save」；`forced-colors` 规则加入 `.agy-pill-dot` 系列；`sourceText || '—'`；`onSave` 开始清 `confirmClose`、确认块 `aria-labelledby="agy-quick-confirm-text"`；重拍 `01-home-capsule-off.png`（先关闭宿主欢迎弹窗）。第二轮 `scope=repo` 复审 **PASS**，无遗留项。

### v1.2.3 — UI 美化轮（✅ 已发布）

**改动范围。** 仅呈现层：字号 token 从 9–14px 调到 10–19px，输入 / 按钮 / 弹窗同步放宽；新增 info 语义 token、过渡 / 入场动效与设置页容器查询；插件页增加品牌头、三列概览磁贴与三档模型单卡矩阵（模型与强度提示只渲染一次）；快捷配置弹窗加宽到 680px、改为平铺分区，场景卡只留名称 / 定位 / 选中态（路线预览仅对选中或聚焦的卡显示），「默认启用策略」「子代理与行为」收进原生 `<details>`；编排摘要 / 闸门 / 工具卡改用状态色带 + 胶囊 / 底色，review 档从 warning 橙改为 info 蓝；`/agy` 的档位分组标题显示一次当前路线，行只留「当前使用 / 切换到此模型」，未开启原因只出现在组标题。无运行时、闸门判定、配置字段变更。

**自动化。** `npm test` **495 项通过**（v1.2.2 为 484 项，+11：UI-15 的 `test/ui-polish-v15.test.js` 4 项、`test/client-bundle.test.js` 2 项、`test/quick-dialog-v122.test.js` 1 项、`test/panel-v121.test.js` 1 项；UI-16~20 再加 `test/panel-v121.test.js` 2 项、`test/ui-polish-v15.test.js` 1 项；`test/agy-menu-narrow-v122.test.js` 按新 detail 契约更新）；`npm run test:coverage` 通过（97.41% 行 / 85.01% 分支 / 92.42% 函数，门槛 90 / 80 / 85）；`npm run check:client` 与 `npm run check:patch` 通过。Node v22.23.1。**发布。** 2026-12-26 版本号为 `1.2.3`，通过发布脚本推送到 npm 与 GitHub（tag、Release、`origin/main` 与 npm `gitHead` 指向同一提交）。

**真机截图（隔离 DSH_HOME）。** macOS arm64、DSH `0.4.0-alpha.1`、`npm pack` 的 `dsh-agy-mode-1.2.2.tgz`（验证时 package.json 还是 1.2.2；收尾时已按分支目标版本升到 1.2.3 并发布）装入 `DSH_HOME=/tmp/agy-ui/home` 的 `web` profile，`dsh --profile web --no-open --port 0 --host 127.0.0.1`；由 Tabbit 的真 Chromium `1716×900 @2x` 操作。浅色是移除宿主 `body[data-ds-dark-theme]` 并设 `color-scheme: light` 后所得（宿主 chrome 随之一并切浅）；窄视口为 `1100×850`。截图与静态预览归档于 `.gitignore` 忽略的 `review/v1.2.3-ui/`。

| # | 状态 / 界面 | 证据 / 实测 |
|---|---|---|
| 1 | 插件页暗色：品牌头、概览三磁贴、三档模型单卡矩阵、胶囊场景按钮；宽屏展开模型 combobox | `01-plugin-dark-top.png`、`02-plugin-matrix.png`、`16-plugin-combobox-open.png`；`.agy-card` 636px 宽、`.agy-tier-row` ×3、无横向溢出；展开规划档 combobox 后 enable / 输入框 / 强度下拉的 top 均保持 821px、高 32px（位移 0px） |
| 2 | 插件页浅色 | `03-plugin-light-theme.png`；标题实测 `rgb(15,17,21)`、白底可读 |
| 3 | 插件页窄视口 1100 | `04-plugin-narrow-1100.png`、`05-plugin-narrow-matrix.png`；`@container agy-settings`：概览单列、矩阵表头 `display:none`、行 `346px 98px`，`scrollWidth=1100` 无溢出 |
| 4 | 快捷配置弹窗（空白会话 / 全局作用域） | `06-quick-dialog.png`；modal 外框 730px（内容 680）、两条 `<details>` 闭合、场景路线预览 `display:none` |
| 5 | 选中「严格把关」：勾选、路线只在激活卡显示、同排两卡不被拉高 | `07-quick-dialog-scene-selected.png`；选中卡 228px，其它卡 61px，`data-active=true`；底部 diff 预览 3 行；未保存提示出现 |
| 6 | 展开「子代理与行为」「默认启用策略」 | `08-quick-dialog-advanced-open.png`；两 `<details>` open，5 个输入可见，modal scrollHeight 1399 |
| 7 | Esc 未保存关闭确认 → 再 Esc 取消 | `09-quick-dialog-unsaved-confirm.png`；确认块与「继续编辑 / 放弃修改」可见，第二次 Esc 后确认块消失；刷新后草稿丢弃 |
| 8 | `/agy` 菜单（已开启） | `10-agy-menu-suggestion.png`、`11-agy-menu-rows.png`；三档组标题各显示一次「档位：模型 · effort · 来源」，模型行 detail 为「切换到此模型 / 当前使用」 |
| 9 | 真实编排面板空态（`/agy` → 打开编排面板） | `12-orch-panel-empty-real-host.png`；`.agy-orch` 772×862；标题、mode 胶囊、席位 3、预算与空态提示 |
| 10 | 带数据的编排面板 + 工具卡（含 FAIL / PASS / 运行中 / 报错展开） | `13-static-panel-tools-dark.png`、`14-static-panel-tools-light.png`、`15-static-panel-280.png`；由真实组件树（`OrchestrationPanelView` / `AgyToolView`）与真实 `GLOBAL_STYLE` 静态渲染，**非真实宿主运行态**；闸门色带、状态胶囊、工具卡 `data-tone = success / danger / brand`；280 宽面板 `scrollWidth=265=clientWidth` 无横向溢出。生成页面：`panel-tools-preview-dark.html`、`panel-tools-preview-light.html` |
| 11 | 编排页滚动：粘性摘要头遮住滚上来的闸门「下一步」 | `17-orch-sticky-bug-before.png`（复现）、`18-orch-sticky-fixed-dark.png`、`19-orch-sticky-fixed-light.png`（修复后）；修复后 summary.top − scrollport.top = 0px（修复前 12px） |

**复审修复。** 第一轮 `agy_review` 3 major / 3 minor / 1 nit，逐项修复：`ReviewSection` 摘要段落从 `.agy-orch-summary`（与粘性面板头同名）改为专用的 `.agy-orch-review-summary`，裁切与粘性灰带消除；`.agy-orch-call-tier[data-tier="review"]` 从 warning 改 info，与工具卡 review badge 一致；宽屏 `.agy-tier-line` 改 `align-items:start` 并给 `.agy-tier-enable` 加 `min-height:32px`（真机实测展开 combobox 同级控件位移 0px）；补 `reviewing` 状态在摘要胶囊 / 闸门卡 / 状态字 / 下一步标题的 info 样式、`forced-colors` 下的胶囊边界与激活场景卡 outline；tier 的角色说明保留为行 tooltip；新测试前缀统一为 `UI-15` 并删除被覆盖的旧 CSS 规则。新增回归：review 摘要类名隔离（`panel-v121.test.js`）、tier tooltip title（`client-bundle.test.js`）、review 调用行 info / reviewing 状态 / 强制配色 / 宽屏对齐（`ui-polish-v15.test.js`）。静态预览 13–15 与真机截图 06 / 16 已按修复后代码重拍。 第二轮 `agy_review`（scope=repo）**PASS**，无遗留项。

**滚动遮挡修复（2026-12-25 后续）。** 用户反馈：编排面板上下滚动时，闸门的「下一步：审核进行中」会从粘性摘要头上方露出。根因：`.agy-orch` 顶部 12px padding 配合 `.agy-orch-summary` 的 `margin-top:-12px` 贴边，而 `top:0` 的 sticky 吸附 margin box，滚动时摘要头在滚动容器顶边下移 12px、留出一条缝。修复：`.agy-orch` 顶部 padding 改为 0、摘要头 `margin-top` 改为 0（`.agy-orch-summary{margin:0 -14px 0}`），并加 CSS 回归断言。验证：在隔离 DSH 0.4.0-alpha.1 的真实右栏用 Playwright route mock 返回 reviewing 状态的 orchestration 快照；复现时 `.agy-orch` top=38 / 摘要 top=50（gap 12），修复后 top 同为 38（gap 0），顶部 `elementFromPoint` 命中 `.agy-orch-summary`；截图 `17-orch-sticky-bug-before.png`（修复前）与 `18/19-orch-sticky-fixed-*.png`（修复后）。`npm test` 仍 492 项通过。

**未覆盖。** 带数据的编排面板、工具卡（FAIL、PASS、运行中、报错展开）未在真实宿主里驱动：隔离 DSH_HOME 未登录账号 / 模型，无法发起 `agy_consult` / `agy_review`。这部分用（a）真实组件树 + 真实样式表的静态渲染截图，（b）真实宿主可达的编排面板空态截图与（c）渲染断言三层替代。Standard / PTC / Creator / Minimal 会话内其余状态、英文界面真机、窗口 <1100px 的插件页截图也未做。

#### 编排面板整体优化（UI-16 ~ UI-20，v1.2.3 ✅ 已发布）

**改动。** 编排面板从「吸顶摘要 + 八个可折叠小节」改为「紧凑吸顶栏 + 三页签」：

- **结论**（默认）：质量闸门 → 评审 → 计划与进度。闸门卡不再重复渲染 finding 行（评审区是唯一来源），只保留未解决数量与「查看评审中的问题」链接；若评审小节被折叠，点击会先展开，再按吸顶栏高度修正 `scrollTop` 滚到评审 section，并回到最新轮次；没有评审历史时闸门回退渲染 FindingRow，不产生死链接。计划与清单合并为「计划与进度」：`role="progressbar"` 的待办进度条、待办列表，以及默认折叠的 `agy 计划 vN` 原生 `<details>`（内部保留 `PlanBlock` 的版本切换）。
- **过程**：用量卡（调用 / 输入 / 缓存 / 输出 / 思考）、当前活动行、agy 调用、步骤；调用与步骤继续只显示最近 8 / 12 条，运行中 / 失败始终可见，可展开全部。
- **配置**：席位与子代理预算。
- **页签行为**：`role="tablist" / "tab" / "tabpanel"`、roving `tabIndex`、左右方向键与 Home/End；三个 panel 都保留在 DOM，用 `hidden` 切换（`aria-selected` 同步）；轮询刷新不重置页签，会话切换回到「结论」。`selectTab` 记录 / 恢复各页签的 `scrollTop`；`aria-live="polite"` 的 sr-only 状态行只在 live / gate 文案变化时改变。
- **吸顶与宽度**：`.agy-orch-summary` 与页签包在 `.agy-orch-top`（`position:sticky; top:0`）；`.agy-orch` 顶部 padding 与 top 的顶部 margin 保持 0。用量摘要容器 ≤560px 隐藏（完整用量在过程页）。`@container agy-orch (min-width: 720px)` 时结论页（1.1fr / 0.9fr）与配置页（1fr / 1fr）两列。
- **空态**：图标 + 说明 + 「打开快捷配置」CTA（宿主提供 `onOpenSettings` 时）；加载 / 错误 / 不可用仍复用既有 `StatusView`。

**自动化。** `test/panel-v121.test.js` 新增 2 项（UI-16 页签结构 / 点击 / 方向键 / Home/End / 轮询保持 / 会话重置 / aria-live / 隐藏 panel；UI-18 闸门去重 / 评审链接 / 计划进度条与折叠 / 空态 CTA），`test/ui-polish-v15.test.js` 新增 1 项（页签 / 720px 两列 / 进度条 / 强制配色 CSS 守卫）；并更新 UI-05 的小节顺序与计划进度断言、FIX-26 的键盘 handler 选择（页签也有 onKeyDown）、UI-15 的 sticky 规则断言与 `makeHooksShim.reset()`（避免 panel 与 settings 共用 shim 的状态串位）。`npm test` **495 项通过**；`npm run test:coverage` 通过（97.36% 行 / 84.96% 分支 / 92.42% 函数）；`check:client` / `check:patch` 通过。

**真机验证（隔离 DSH_HOME，真实宿主右栏）。** macOS arm64、DSH `0.4.0-alpha.1`、`DSH_HOME=/tmp/agy-ui/home`、真实 Chromium `1500×1000`（以及 `1500×500` / `1500×400` 小视口测滚动；修复后另在 772px 宽右栏复测宽栏）；用 Playwright route mock 给 `/api/agy-mode/orchestration` 返回 reviewing 状态 fixture（`gate.state=reviewing`、`live.status=running`、3 次调用、2 条评审、4 条待办、计划 v2、超预算 3/2 calls），由真实 `OrchestrationPanelView` 在 675px 宽右栏里渲染：

- 初始 `结论` 被选中，`agy-orch-panel-conclusion` 可见，过程 / 配置 `hidden=true`；点击 过程 / 配置 后对应 `aria-selected` 与可见 panel 同步；焦点在 `agy-orch-tab-conclusion` 按 `ArrowRight` 后选中过程且 `activeElement.id = agy-orch-tab-process`；在过程页等待 2.6s（live 轮询）后仍停在过程页。
- 视口 1500×500 时：结论页 `scrollTop=150` → 过程页（0）→ 回结论页恢复 150；过程页 `scrollTop=100` → 结论页 → 回过程页恢复 100。
- 滚动到 `scrollTop=280`：`.agy-orch-top` 的 top = `.agy-orch` 的 top = 38px，顶部 `elementFromPoint` 命中 `.agy-orch-top`，粘性遮挡不回退。
- 同一 reviewing 快照：改版前 `.agy-orch` 内容高 1772px（clientHeight 962，需要滚动）；改版后结论页 `scrollHeight=962`（clientHeight 962，一屏放下）。
- 静态预览（真实组件树 + 真实 `GLOBAL_STYLE`，非真实运行态）：430px 结论 / 过程 / 配置三页；360px 顶栏正常态 93px（含超预算警示行 117px），280px 92px（含警示 116px），772px 99px（含警示 123px）；772px 时结论页 grid 列 `400.4px 327.6px`、配置页 `364px 364px`。实际宿主 675px 宽（含 usage + 超预算行）顶栏 123px。

**截图。** `20-orch-conclusion-real-host.png`、`21-orch-process-real-host.png`、`22-orch-config-real-host.png`、`23-orch-scroll-sticky-real-host.png`、`29-orch-review-jump-sticky.png`（真实宿主 + mock fixture）；静态预览 `24-orch-conclusion-wide-772.png`、`25-orch-conclusion-narrow-360.png`、`26-orch-process-430.png`、`27-orch-config-wide-772.png`、`28-orch-conclusion-430.png`。

**未覆盖。** 数据来自 Playwright route mock（隔离宿主无模型登录，不能发起真实 agy 调用），不是真实 agy 运行结果；加载 / 错误态仍为既有 `StatusView`，未重拍新截图；280 / 360 宽是静态预览量测，真实宿主测了 675px 与 772px 宽；英文界面未重拍。

**复审修复（第一轮 4 major / 2 minor）。** ① 无评审历史但 durable gate 有未解决项：`GateSection` 只在 `onReview` 存在时显示链接，否则回退渲染 `FindingRow`（有单测，无死链接）。② `.agy-orch-tabpanel` 补 `display:flex;flex-direction:column;gap:16px`；真机实测 usage→activity→调用→步骤 的间距均为 16px。③ `@container ≥720px` 的 `.agy-orch-config-grid>.agy-orch-panel-sec{padding-top:0;border-top:none}`；772px 宽真机两列 top 同为 177px、borderTop/paddingTop 为 0。④ `focusReview` 改为按 `.agy-orch-top` 实际高度手动修正根滚动容器的 `scrollTop`，并 `setSelectedRound(undefined)`；1500×400 真机：折叠评审 → 点链接 → 评审自动展开、显示最新轮次摘要、`scrollTop=303.5`（上限 397）、`review.top = topbar.bottom = 161px`（gap 0）。⑤ forced-colors 增加 `.agy-orch-progressbar-fill` / `.agy-orch-tab-live`；⑥ 结论页宽栏只在两侧都有内容时输出 `data-cols="2"`，单列时 span 全宽。UI-16/18 测试同时补了折叠后再跳转、切回最新轮次、无评审历史回退、`scrollTop` 保存 / 恢复 / 会话重置与 grid CSS 断言。

### v1.2.3 — 深蓝鲸（DeepSeek Blue）UI 重构（工作区，未发布）

**设计依据。** 阅读 `11-深蓝鲸-提示词.md` 与 `11-深蓝鲸.html` 的 `data-theme="deepseek"` 变量块，并结合 <https://leibox.pantoria.cn/> 的粗体大标题、胶囊按钮、克制留白与干净卡片，提炼为「深蓝鲸」设计规范：雾白浅蓝底（`#f5f7ff` / `#eef1fc`）、纯白卡片、DeepSeek 品牌蓝（`#4d6bfe`，文字用 AA 达标的 `#3f5cf0`）、星紫（`#7c5cff`）渐变、8 / 12 / 18 / 999 圆角、胶囊按钮、淡蓝投影、等宽大写眉标与 160–240ms 动效。完整规范与 token 表见 [UI-DEEP-BLUE-WHALE.md](../UI-DEEP-BLUE-WHALE.md)。

**落地范围（保持功能与交互不变，只改视觉与布局）。** `client.js` 的 `GLOBAL_STYLE` 重写为自包含 `--agy-*` token 层（浅色 = 深蓝鲸，深色 = 深蓝鲸 · 夜），覆盖：插件设置页画框 / Hero / 分组 / 概览磁贴 / 三档矩阵 / 场景胶囊 / 用量与自检、`agy` 胶囊与编排入口、快捷配置弹窗（作用域分段、场景卡、吸附保存栏）、右侧栏编排面板（吸顶摘要、无下划线柔底页签、闸门 / 评审 / 计划 / 调用 / 步骤 / 席位 / 预算）、工具卡与共享状态视图。设置页 Hero、快捷弹窗头部、编排摘要新增三组中英文眉标（`heroEyebrow` / `quickEyebrow` / `orchEyebrow`）。弹窗与设置页新增容器查询，430px 弹窗 / 470px 设置卡下自动堆叠。

**样式治理。** token 块之外不再出现裸十六进制色、`rgb()/rgba()`、宿主别名；`border-radius`、`box-shadow`、`font-family`、`font-size` 全部消费 token（由 `test/ui-polish-v15.test.js` 在 token 块之外断言）。`test/client-bundle.test.js` 的 QA-01 主按钮守卫改为断言自包含 `--agy-on-brand` / `--agy-brand-fill` 与 `--agy-gradient-brand`；UI-01 的明暗 AA 对比度、token 完整性、强制配色与减少动效守卫保留并通过。

**自动化。** `npm test` **499 项通过**（0 失败）；`npm run check:client`、`npm run check:patch` 通过。新增 / 重写守卫集中在 `test/ui-polish-v15.test.js`（6 项：token 色板与尺度、设计系统与无硬编码、布局契约、语义色、本地化、UI-16 布局）与 `test/ui-deep-blue-whale.test.js`（3 项：扩展 AA 对比度、单一 token 块与渐变克制、设计文档与预览生成器联动）。

**静态可视化验证。** 新增 `npm run preview:ui`（`scripts/ui-preview.mjs`），从 `client.js` 抽取真实 `GLOBAL_STYLE`，生成 `review/ui-preview/index.html`（`review/` 已被 `.gitignore` 忽略）。用 Tabbit 真实 Chromium（1440×1000）逐屏检查：浅色设置页、快捷弹窗 + 工具卡 + 状态视图、结论 / 过程 / 配置三页编排面板、深色主题（`color-scheme: dark`）、编排面板 380 / 320 / 280 宽度、470px 设置卡与 430px 弹窗。实测页面 `scrollWidth == clientWidth`（无横向溢出）；280px 面板三个页面均无子元素越出容器（`worstOverflow = 0`）；430px 弹窗与 470px 设置卡同样无溢出；390px 视口下预览页无横向滚动。截图存于 `review/ui-preview/shots/`（本地，不进包）。

**未覆盖。** 本轮未在真实 DSH 宿主里逐屏截图（当前环境未登录模型账号，无法驱动真实 `agy_consult` / `agy_review` 与带数据的编排面板）；静态预览使用与组件同构的示例 DOM，真实组件结构由 `node --test` 的渲染树断言覆盖。宿主是否按 `color-scheme` 同步浅 / 深主题、以及真实宿主容器是否与 `.agy-card` 自带画框叠加，需要在装进 profile 后确认（步骤见 UI-DEEP-BLUE-WHALE.md 第 5.3 节）。

### 1.2.x UI 基线

**环境。** macOS arm64、DSH `0.4.0-alpha.1`、隔离 `DSH_HOME=/tmp/v122-home2`、`npm pack` 打出的 `dsh-agy-mode-1.2.1.tgz`（验证时版本号仍为 1.2.1，发布前升至 1.2.2；内容为本轮改动）经 `dsh plugin --profile web add` 安装，`dsh --profile web --no-open --port 0 --host 127.0.0.1` 启动；由 Tabbit 浏览器的真实 Chromium 打开并操作，中文界面、暗色主题（浅色为 DOM 级 `color-scheme` 切换）。截图归档于 `.gitignore` 忽略的 `review/v1.2.2-qa/`（不进仓库与 npm 包），作为 `ENG-01` 结构拆分后的回归对照基准。发布前版本号已升到 `1.2.2`，并通过发布脚本推送到 npm 与 GitHub（tag、Release、`origin/main` 与 npm `gitHead` 指向同一提交）。

| # | 状态 / 界面 | 状态 | 截图 / 证据 |
|---|---|---|---|
| 1 | 首页胶囊未开启（灰态、无状态点） | ✅ | `01-home-capsule-off.png`；`capsule-v122.test.js` |
| 2 | `/agy` 命令建议与未开启菜单（五组、原因行、当前值） | ✅ | `02-agy-command-suggest.png`、`03-agy-menu-inactive.png`（真实 DSH 77 行：场景 / 三档模型 / 「需先开启本会话反重力协同 · 当前：…」） |
| 3 | 首页胶囊已开启（`shortModel` 截断、悬停提示汇总） | ✅ | `04-home-capsule-on.png`；title 实测含三档模型 / 激活来源 / 质量闸门 |
| 4 | `/agy` 已开启菜单（开关置顶、场景、当前值、子代理、诊断） | ✅ | `05-agy-menu-active.png` |
| 5 | 快捷配置弹窗：作用域分段、场景卡片预览、吸附保存栏 | ✅ | `06-quick-dialog.png`（空白会话仅全局；选「严格把关」后 `.agy-quick-save-preview` 显示三档改动，实际写入一致） |
| 6 | 快捷配置弹窗：未保存修改 + Esc 关闭确认 | ✅ | `07-quick-dialog-unsaved-confirm.png`（「未保存的修改」→ Esc → 「有未保存的修改，确定关闭？」+ 继续编辑 / 放弃修改，弹窗保持打开） |
| 7 | 插件页（五组折叠、模型选择器、用量 / 自检入口）暗色中文 | ✅ | `08-plugin-page.png` |
| 8 | 插件页浅色方案（组件 token `light-dark()` 解析） | ✅ | `09-plugin-page-light-scheme.png`（DOM 级切换 `color-scheme`；宿主 chrome 未切主题） |
| 9 | 插件页窄视口 1100px（换行 / 不溢出） | ✅ | `10-plugin-page-narrow.png` |
| 10 | 运行中 / 闸门待处理 / 会话覆盖指示点叠加、`◈ 编排` 未解决计数 | ✅（渲染断言） | `capsule-v122.test.js`（隔离 DSH_HOME 无模型登录，无法在真实宿主触发 agy 运行与闸门状态） |
| 11 | 编排面板折叠 / 筛选 / 闸门各状态 / 窄侧栏（280 / 360 / 480） | ✅（渲染 + CSS 断言） | `panel-v121.test.js`、`agy-menu-narrow-v122.test.js` 静态容器查询与回退断言；真实宿主截图受限于无会话登录 |
| 12 | 工具卡 verdict（pass / notes / fail / partial / stale）与报错分类 | ✅（渲染断言） | `client-bundle.test.js` UI-08 测试 |
| 13 | 英文界面真实截图 | ⚠ 未做真机截图 | 由 zh/en key 对齐测试与各新测试的 en 字典渲染断言覆盖 |
| 14 | Standard / PTC / Creator / Minimal 四模式会话内界面重截 | ⚠ 未做真机截图 | 隔离 DSH_HOME 未登录模型、无法建立会话；会话内组件由第 10–12 项渲染断言覆盖 |

**结论。** 可在无模型登录的隔离宿主中到达的界面（插件页、首页胶囊、`/agy` 菜单、空白会话的快捷配置弹窗）已用真实 DSH + 真实 Chromium 重新截图并完成关键交互（启用胶囊、打开菜单、选场景预览、触发未保存确认、放弃修改、暗/浅与窄视口）；需要真实会话 / agy 额度的会话内界面以渲染结构与 CSS 断言作为回归守卫。`ENG-01` 拆分后应先复核本表第 1–9 项截图，再用测试套件回归第 10–12 项。

### v1.2.1

编排面板与工具卡（`UI-05` ~ `UI-09` 全部完成；仅呈现层改动 + 快照加法只读字段 `gate.dirs`，不改闸门判定、运行时语义与配置字段）。`npm test` **458 项通过**（v1.2.0 为 436 项，本轮新增 22 项：`test/panel-v121.test.js` 9 项、`test/client-bundle.test.js` 末尾追加 8 项、`test/orchestration-store.test.js` / `test/orchestration-snapshot.test.js` 5 项）。`npm run test:coverage` 通过（10 个核心模块：行 97.41% / 分支 85.01% / 函数 92.42%，门槛 90 / 80 / 85）；`npm run check:client` 与 `npm run check:patch` 通过。验证环境：macOS arm64、Node `v22.23.1`。本轮由两个子代理（继承父模型、max 推理）分别实现 `gate.dirs` 快照层与 `UI-08` / `UI-09`，主代理实现 `UI-05` ~ `UI-07` 并整合。

- **UI-05 编排面板分层布局。** 面板顶部新增吸顶摘要头 `.agy-orch-summary`（运行态 `orchLive` / `orchIdle`、闸门一句话 `orchGate: <状态> · N 未解决 / N 目录`、从页脚上移的成本告警 `costGuardWarn: 3/2 calls` 与 `orchUsage` 累计用量）；页脚仅保留会话元信息。八节按「闸门 → 评审 → 计划 → 清单 → 调用 → 步骤 → 席位 → 预算」重排，`PanelSection` 提供可折叠标题（`aria-expanded`、`data-sec`、`data-open`）与计数（闸门未解决数、评审轮数、清单 / 调用 / 步骤 / 席位数量），折叠状态写入 `localStorage['dsh-agy-mode:orch-panel-fold:v1']` 并在重开面板后恢复。调用默认显示最近 8 条、步骤最近 12 条，`running` / `error` 的调用与 `ACTIVE` / `ERROR` 的步骤始终可见，其余收进「展开全部 (N)」按钮，展开后提供「收起」。回归（`panel-v121.test.js` 3 项）：摘要头与节顺序 / 计数（含成本告警在摘要头且不在页脚）、40 调用 + 200 步骤的收纳（10 / 14 条）与分别展开（40 / 200 条）、折叠写入 localStorage 并在新挂载恢复且互不影响。
- **UI-06 质量闸门状态卡。** `gateNextStep` 为 `dirty` / `fail` / `stalled` / `stale` / `partial` / `reviewing` / `accepted` / `clean` 各给出中英文「下一步」标题与建议；`partial` 通过最新评审的 `partial: true` 识别并列出 `omittedFiles`（前 5 个 + 数量）。快照加法：`snapshotGate`（`orchestration-store.js`）在运行时 `gate.dirs` 为非空 Map 时输出 `gate.dirs: Array<{ dir, state: 'dirty'|'fail'|'stale'|'clean', rounds, unresolved }>`——每目录状态优先级 stale > fail（有 unresolved）> dirty（在 dirtyCwds 中）> clean；仅 dirtyCwds 中的目录补为 dirty；按 fail → stale → dirty → clean 再按目录名排序，上限 `MAX_GATE_DIRS = 32`；旧 / 手写 / 事件派生闸门完全省略该字段，`normalizeGate` 与 `assembleSnapshot` 原样透传；`reviveGate` 为旧持久化文档合成的 `(task)` 迁移桶不输出为目录行。面板在 `gate.dirs` 存在时显示「按目录查看 (N)」折叠列表（状态词、路径、轮次与未解决数），旧快照维持聚合展示。放行按钮改用 `agy-orch-control-danger` 危险变体：原因为空时禁用并就地提示「放行需要填写原因」，首次点击进入二次确认（显示取消按钮与说明，修改原因会解除确认），再次点击才调用 `onAction('accept-stalled', { reason })`；忙碌与失败原因仍就地显示在按钮旁。回归：`panel-v121.test.js` 4 项（8 种状态 × zh/en 文案与 omitted 文件、4 目录展开与旧快照回落、原因必填 / 二次确认 / 取消 / 忙碌与失败提示），`orchestration-store` 5 项 + `orchestration-snapshot` 1 项（多目录排序、上限 32、sparse/rounds 清洗、normalizeGate / assembleSnapshot 透传、迁移桶过滤）。
- **UI-07 评审与 finding 阅读体验。** `ReviewSection` 以 `groupFindingsBySeverity` 把 finding 按 blocker → major → minor → nit 分组并显示组内计数（未知严重度排在后面）；行内保留 `agy-orch-evolution` 徽标并新增「全部 / 新增 / 仍存在」筛选 chip（带计数、`aria-pressed`、纯本地状态）；轮次串改为带判定配色圆点与 PASS / PASS · notes / FAIL / STALE / PARTIAL 文字的紧凑时间线（`data-verdict`、`data-active`）；长 problem（>140 字符或含换行）默认两行截断（`-webkit-line-clamp`）并提供展开 / 收起按钮（`aria-expanded`）；宿主提供 `openFile` / `openDocument` / `open` 服务（探测 `fileViewer` / `fileOpener` / `documentPreview` / `workspaceFiles` / `editor` / `workspaceController`）时 `file:line` 渲染为可点击按钮并调用宿主，否则保持纯文本，复制动作不变。回归（`panel-v121.test.js` 3 项）：24 条 finding 的严重度分组计数与筛选（全部 24 / 新增 11 / 仍存在 13，全程 0 次 fetch）、长文本截断 / 展开与宿主打开器 / 无打开器回落、时间线判定配色与切轮次仅本地渲染。
- **UI-08 工具卡紧凑化与报错分类提示。** 新增纯函数 `classifyToolError(text, lookup)`（按 Workspace 组织策略 → 账号 / ToS 受限 → 未登录 → 权限 / entitlement → 限流 / 配额 → 通用 的 UX-01 顺序，输出分类、标签、提示与建议，中英文）、`toolResultMetrics(block)`（只读取已结算 block 真实携带的耗时 / tokens：`durationMs` / `ms` / `meta` / `result` 或 `time - callTime`；tokens 支持 number 或 input+output+thinking / 原始字段，不估算）、`toolSeverityCounts(findings)`。`AgyToolView` 结束卡头部保留 tier / 标题 / 判定 chip（`agy-tool-verdict-*` 类名不变），meta 改为结论摘要（如 `FAIL` + `2 blocker · 1 major · 1 minor · 38s · 12k tok`；无 finding / 指标时回落评审 summary；`agy_consult` 显示 model · 耗时 · tokens · prompt，指标在 prompt 前避免被省略）。失败卡头部显示分类短标签，展开后先显示 `.agy-tool-error`（分类提示 + 处置建议），原始 stderr 收进默认折叠的 `<details class="agy-tool-raw">`（仍可复制）。运行中卡片的 `.agy-tool-activity-cap` 限制活动行高度并保留 title，头部结构、live dot、计时器与中止按钮不变。回归（`client-bundle` 5 项）：分类顺序与本地化、指标只取真实字段、结束卡摘要、失败卡分类提示 + 原始输出折叠、运行卡活动行限高且头部不变。
- **UI-09 空态、加载态与错误态统一。** 新增 `StatusView({ state, icon, title, description, action, tone, loading })`：图标 + 标题 + 一句说明 + 可选操作；根节点保留 `agy-orch-status` 并加 `agy-status` 与 `data-state="loading|unavailable|empty|inactive|no-session|error"`，loading 渲染 3 条 `.agy-skeleton-bar` 骨架占位（现有 reduced-motion 规则会停掉脉冲）。`OrchestrationPage` 的未启用 / 无会话 / 首次加载 / 空态 / 不可用（503、旧 Host 非 JSON 404）/ 轮询失败全部改走 `StatusView`，并复用通用状态文案（`stateLoading` / `stateInactive` / `stateSessionMissing` / `stateUnavailable` / `stateEmpty` / `stateError` / `stateErrorHint` / `stateRetryingIn` / `stateRetryNow`）；旧 key（`orchInactiveMode` / `orchNoSession` / `orchUnavailable` / `orchRetry` / `orchEmptyHint`）仍渲染。`createSnapshotHub` 加法：网络 / 非 OK 失败时 `channel.data` 带 `error: true` 与 `retryAt = Date.now() + ORCH_POLL_ERROR_MS`；503、旧 Host 非 JSON 404 与缺少 fetch 仍为 `unavailable: true, error: false`（保留 15s 重查）；成功与会话不存在 404 省略 error / retryAt；`useOrchestrationSnapshot` 透传 `error` / `retryAt`。轮询失败视图显示「N 秒后重试」倒计时（仅在错误态运行 1s interval，只更新时间不轮询）与「立即重试」；立即重试经 `refresh(sessionId)` 清 revision、取消已排定计时器并只发一次完整请求，成功后错误态清除，退避常量与订阅计数逻辑不变。插件页 / 快捷弹窗的等价状态本轮未改动。回归（`client-bundle` 3 项）：hub 失败标记 / retryAt / 成功清除 / 刷新只发一次请求、五种状态统一渲染（含 503 与旧 404 归 unavailable）、倒计时只在错误态运行且立即重试只发一次完整请求。
- **真实 DSH 加载冒烟（2026-12-25）。** 用 `npm pack` 打出 `dsh-agy-mode-1.2.0.tgz`（验证时版本号仍为 1.2.0，发布前升至 1.2.1）装入隔离 `DSH_HOME=/tmp/v121-home` 的真实 DSH `0.4.0-alpha.1`，`dsh --profile web --no-open --port 0 --host 127.0.0.1` 启动无报错；由 Tabbit 浏览器真实 Chromium 打开插件页：设置卡正常渲染 5 个分组、`pageerror` 为空。
- **质量闸门：** `agy_review` 第一轮（scope=repo）FAIL——1 major（`ReviewSection` 切换轮次时未重置 / 未守卫演进筛选：第 2 轮按 `new` 筛选后切到没有 `evolution` 标签的第 1 轮，筛选条消失但筛选仍生效，全部 finding 被隐藏且无法清除）、2 minor（`GateControls` 的 reason 与已武装确认未随会话 / epoch 重置；新回合步骤数少于阈值时仍显示无意义的「收起」）、2 nit（时间线按钮补 `aria-pressed`；删除测试中未使用的 `mountPanel`）。全部已修复并补回归（`ReviewSection` 以 `hasEvolution` 守卫 `activeFilter` 并在 `[index, sessionId]` 变化时重置筛选；`GateControls` 接收 `sessionId` 并在 `[sessionId, gate?.epoch]` 变化时清空 reason 与确认；show-all 按钮改由 `collapsibleCalls` / `collapsibleSteps` 控制并在 `snapshot.turn` 变化时重置；`test/panel-v121.test.js` 增加筛选后切轮次、跨会话放行状态、新回合收起等断言）。第二轮 `scope=repo` 复审 **PASS**，无 blocker / major / minor / nit。

**未做 / 限制。** 本轮未在真实浏览器里驱动编排面板 / 工具卡的完整运行态截图（需要真实模型会话与 agy 额度，且隔离 DSH_HOME 未登录模型）；面板与工具卡的验证以 458 项自动化（含渲染树、状态机、请求计数与快照字段测试）与 `agy_review` 为准。插件页 / 快捷弹窗的等价状态未切换到新的通用状态文案（`UI-09` 要求三处共用文案，目前新 key 已备好、面板已用，插件页/弹窗沿用原文案）。发布前版本号已升到 `1.2.1`，并通过发布脚本推送到 npm 与 GitHub（tag、Release、`origin/main` 与 npm `gitHead` 指向同一提交）。

### v1.2.0

样式基座与插件页信息架构（`UI-01` ~ `UI-04` 全部完成，仅改呈现，不改闸门 / 运行时 / 配置语义）。`npm test` **436 项通过**（v1.1.2 为 423 项，本轮新增 14 项：UI-01 3 项、UI-02 4 项、UI-03 5 项、UI-04 2 项，均为 `test/client-bundle.test.js` 新增；替换 1 项旧的 `focusedTier` chip 断言，净 +13）。`npm run test:coverage` 通过（10 个核心模块：行 97.38% / 分支 84.70% / 函数 92.38%，门槛 90 / 80 / 85）；`npm run check:client` 与 `npm run check:patch` 通过。验证环境：macOS arm64、Node `v22.23.1`、DSH `0.4.0-alpha.1`、`agy 1.6.4`。

- **UI-01 样式基座。** `GLOBAL_STYLE` 开头是唯一含原始颜色兜底的 `--agy-*` token 块（`:root`，40+ 个 token：文字三级 + strong、背景 1/2/3/muted/brand、边框、品牌与主按钮前景/填充、success / warning / danger 前景与底色、圆角、间距、字号、等宽字体与焦点环），宿主 `--dsw-alias-*` 只在此映射。其余全部规则只引用 `--agy-*`；静态守卫断言 token 块之外没有任何十六进制色值、`rgb()/rgba()` 或 `--dsw-alias-*`，且每个被引用的 token 都有定义。按钮统一到 `.agy-btn` 基座 + `primary` / `ghost` / `danger` × `sm` / `md` 变体（`.agy-orch-control`、`.agy-tool-abort`、`.agy-orch-copy` 折叠进共享基座与变体）；`.agy-pill` 与 `.agy-orch-pill`、两套 repo-policy、tool card 与编排面板的 severity / verdict 配色各合并为一条分组规则。兜底色的明暗对比度按 WCAG AA 校准并由测试逐对计算：text-1/2/3 对 bg-1/bg-2/muted、success/warning/danger 前景对各自底色与 bg-2、brand 对 bg-1/bg-2 共 15 组 × 明暗，全部 ≥ 4.5:1；主按钮前景对填充在明暗两套兜底上也 ≥ 4.5:1。`prefers-reduced-motion: reduce` 对 `agy-*` 元素关闭 `animation` / `transition`（脉冲改为静态标记）；`forced-colors: active` 用系统 Highlight 描边 / 背景与 CanvasText 边框，状态仍由现有 ✓/⚠/✗、PASS/FAIL 等文字与图标区分。回归：token 边界与变体守卫（含 `.agy-pill:hover` 不得继承 disabled 的透明度/光标）、AA 对比度、动效与强制配色块 3 项。
- **UI-02 插件页信息架构。** `SettingsCard` 改为五个可折叠 `SettingsGroup`：状态概览（激活来源 / 自检摘要 / 今日用量）→ 模型与场景（三档模型与强度、一键场景、标题行的「重新读取本机模型」）→ 协同行为（默认启用、子代理预算、开场与打断）→ 评审与安全（预检、仓库策略、评审策略）→ 诊断（完整自检、用量明细）；后两组默认折叠，折叠状态存于 `localStorage['dsh-agy-mode:settings-fold:v1']`，刷新后恢复，读写在无存储或损坏时静默兜底。每档模型输入改为内嵌可搜索 combobox（`role="combobox"` + `aria-expanded/controls/activedescendant` + `listbox/option`）：聚焦展开 `modelCatalog`、输入过滤、↑↓ 激活、Enter 选中、Esc 关闭、点击选择（`mousedown` 阻止失焦），仍接受任意手输 id；底部全局 chip 区与 `focusedTier` 已删除。只读（`writable !== true`）原因改为页面顶部 `.agy-readonly-banner`，全部输入禁用。测试逐项驱动 29 个字段（三档 × 模型/强度/启用、激活默认、子代理预算、行为、预检、仓库/评审策略），断言 `form.set` 的字段名集合与旧接口完全一致（`preflightCommand` 仍按 trim 存储）；另有模型选择器键盘/鼠标/过滤/自由文本、五组折叠与重载恢复、只读横幅与禁用态 4 项回归。
- **UI-03 字段级保存反馈与防抖。** 页面级 `saving`/`note` 移除，改为每字段 `FieldStatus`（保存中 → ✓ 已保存 → 4 秒后淡出；失败就地显示 `保存失败: 原因`）与分组标题的聚合状态；`runAction` 为每个字段维护递增序号，只有最新一次写入能更新状态（旧写入随后失败被忽略，不把新成功改成错误，也不回滚新值）。`NumberInput` / `TextInputField` 在失焦、回车或 450ms 静默后提交；连续键入 `1` → `12` 只触发一次 `form.set`；越界整数即时显示范围提示与 `aria-invalid`、不发请求、失焦回滚为已生效值；写入失败清空草稿回到快照中的已生效值。模型框只在失焦/回车/点选时提交，避免把未输完的 id 写入 profile。回归：防抖与越界本地拦截、失败字段回滚且另一字段保持成功、同字段重叠写入 last-write-wins、保存进行中继续输入不被回写清除、防抖写入在途时失焦不重复提交 5 项。
- **UI-04 用量与自检可视化。** 用量改为今日 / 近 7 天两列 × 五指标（调用、输入、输出、思考、缓存命中率）的小指标网格；调用数超过 `softCallLimit`、输入+输出+思考超过 `softTokenLimit`（0=关闭，与成本护栏同口径）的指标 `data-over="true"` 标黄并显示软预算告警；概览组显示今日用量摘要。自检改为 `doctorSections` + `DoctorReport` 分组清单：版本（可执行文件/版本）、登录、模型目录、能力矩阵（7 项 + 共享 server 状态）、安全与合规水位（6 项）与可选运行环境（暴露工具、状态文件、仓库配置），每项 ✓/⚠/✗ + 详情 + 处置建议，直接消费 `report.capabilities` / `report.safety` / `report.server`（`server.error` 也作为 detail 渲染），插件页与 `/agy` 弹窗共用；只读动作使用各自的动词（自检 / 刷新用量 / 读取模型不再显示「已保存」），`sharedServer: true` 给出与状态一致的处置建议，「复制原始报告」复制未修改的 JSON 且在新报告到达时重置。结构化字段全缺的旧报告回落为 `doctorLines` 的 `<pre>` 文本，不抛错。渲染页面不触发 doctor 请求，只有点击「运行自检」才请求（测试断言点击前 0 次、三次点击共 3 次）。回归：`doctorSections` 对 `agy 1.5`（7 项能力全不支持并附建议）、`agy 1.6.4`（全支持、server active）、未登录、缺失字段、`sharedServer` 开与关的纯函数断言，以及页面渲染（两列十项指标与标黄、分组清单与建议、只读动作不显示 saved、复制原始 JSON 与新报告重置、旧报告回落文本、请求次数）2 项。

**真机渲染与交互（2026-12-25，隔离 `DSH_HOME=/tmp/v120-home`）。** 用 `npm pack` 打出 `dsh-agy-mode-1.1.2.tgz`（验证时版本号仍为已发布的 `1.1.2`，内容为本轮改动；发布前升至 `1.2.0`）并以 `dsh plugin --profile web add` 装入隔离 `DSH_HOME` 的真实 DSH `0.4.0-alpha.1`，启动 `dsh --profile web --no-open --port 0 --host 127.0.0.1`，由 Tabbit 浏览器的真实 Chromium（Playwright）打开并操作插件页，5 张截图归档于 `.gitignore` 忽略的 `review/v1.2.0-qa/`（`01-plugin-page-top.png`、`02-doctor-checklist.png`、`03-usage-grid.png`、`04-review-safety.png`、`05-model-picker.png`，不进仓库与 npm 包）：
- 首屏：五个分组按序渲染，`overview` / `models` / `behavior` 展开，`review` / `diagnostics` 折叠；概览三项摘要（激活来源「未启用 · 全局默认」、自检摘要「尚未运行自检」、今日用量「0 次调用 · 0 tokens · 缓存命中 0%」）正确；「重新读取本机模型」位于模型组标题行；三档模型值来自真实配置（`gemini-4-hydrogen` / `gemini-3.8-flash` / `gemini-4-hydrogen`）。
- 模型选择器：点击规划档模型框展开真实 `agy 1.6.4` 目录的 **23** 个模型（`gemini-4-neon-high` …）；键入 `carbon` 过滤为 3 个（`gemini-4-carbon-medium/high/low`）；键盘 `ArrowDown` + `Enter` 选中 `gemini-4-carbon-medium`，输入框值更新、`aria-expanded` 回到 `false`、字段与分组标题同时出现「✓ 已保存」；随后用自由文本改回 `gemini-4-hydrogen` 并回车保存成功。
- 折叠持久化：点开「评审与安全」「诊断」后 `localStorage['dsh-agy-mode:settings-fold:v1']` 为 `{"review":true,"diagnostics":true}`；`page.reload()` 后重新进入插件设置页，两组仍为展开，模型值仍为已保存的 `gemini-4-hydrogen`。
- 字段级保存与防抖：预检命令框连续键入 `echo hi` 期间无状态文本；停顿约 450ms 后字段与分组标题出现「✓ 已保存」；把超时改为 `9999` 时立即出现「请输入 5–3600 之间的整数」、`aria-invalid="true"`、不发保存，失焦后回滚为 `180`；把预检命令清空并失焦后保存回空串。
- 自检与用量：点击「运行自检」后渲染 19 个检查项、6 个分组（版本 / 登录 / 模型目录 / 能力矩阵 / 安全与合规水位 / 运行环境），汇总「✓ 15 · ⚠ 4 · ✗ 0」；真实报告为 `agy 1.6.4` 已登录、23 个模型、7 项能力全支持、server 未运行（`Status: inactive` 显示在 server 项 detail），4 个 ⚠ 为安全水位的 sandbox / turbo / permissionDeny / customReadOnlyAgent 并各带处置建议；用量区为今日 / 近 7 天两列共 10 个指标卡片。未在真机上模拟保存失败与 1.5 报告（由单测覆盖）。

**质量闸门：** `agy_review` 第一轮（scope=diff）FAIL——2 major（`.agy-pill:hover` 误并入 disabled；`NumberInput`/`TextInputField` 保存完成时无条件清空草稿导致丢失在途输入与重复失焦提交）、2 minor（只读动作显示「已保存」文案；`sharedServer: true` 的建议与状态矛盾、复制标签不复位）、1 nit（测试拆分计数）——全部修复并补回归（提交 `3b780d7`）；第二轮 `scope=repo` 结果为 **PASS with notes**，仅剩 README 计数 nit，已同步为 436 项。

**未做 / 留待后续：** 未做与 `QA-01` 28 张基线的逐屏像素对照，也未在真机上切换浅色主题（`UI-14` 会在 `v1.2.2` 刷新并冻结视觉基线；`UI-01` 的对比度由 15 组明暗兜底色的计算测试守护）。`v1.2.1`（`UI-05` ~ `UI-09`）与 `v1.2.2`（`UI-10` ~ `UI-14`）尚未开始。发布前版本号已升到 `1.2.0`，并通过发布脚本推送到 npm 与 GitHub（tag、Release、`origin/main` 与 npm `gitHead` 指向同一提交）。

### v1.1.2

工程基线、CI、`agy` 1.6.x 对齐与真机基线（`QA-01` / `QA-02` / `QA-03` / `QA-04` / `UX-01` / `UX-07` **全部完成**）。`npm test` **423 项通过**（v1.1.1 为 399 项，本轮 +24：含 QA-01 真机发现的 3 个缺陷修复与回归），`npm run check:client` 与 `npm run check:patch` 通过，`npm run test:coverage` 通过（10 个核心模块：行 97.32% / 分支 84.65% / 函数 92.38%，门槛 90 / 80 / 85），`node scripts/smoke-dsh04/smoke.mjs` 在 DSH `0.4.0-alpha.1` 上 **20/20 全绿**。验证环境：macOS arm64、Node `v22.23.1`、npm `10.9.8`、DSH `0.4.0-alpha.1`（隔离 `DSH_HOME` 运行真实 `dsh --profile web` + 真实 Chromium 浏览器驱动全部 GUI 交互与截图）、`agy 1.6.4`（已登录，实测返回 23 个模型与真实调用）、DSH 执行模型 `auto/deepseek-v4.1-flash-1214`。

- **UX-01 `none` 强度、动态场景预设与账号报错分类。** `AGY_EFFORTS` 在 `config-model.js` / `index.js` / `client.js` 三处同步加入 `none`，省钱场景快问档默认 `none`；`config.js` 真实 schema 的 `planEffort` / `consultEffort` / `reviewEffort` union 值为 `['', 'none', 'low', 'medium', 'high', 'xhigh', 'max']`。新增 `resolveScenePresets(catalog)`：全量付费目录下严格把关规划/审核选 `gemini-4-neon`、快问选 `gemini-4-carbon`，日常均衡规划/审核选 `gemini-4-carbon`、快问 `gemini-3.8-flash`；目录只有 Flash 时所有建议均为 Flash，只有 `gemini-4-hydrogen` 时回落 hydrogen，带强度后缀的 id 按家族与最接近 effort 匹配（同距优先更轻档，QA-01 实机修正），未知/空目录保持静态默认；`config-http` 的 `presets` 字段随 `modelCatalog` 动态解析（插件页、快捷弹窗、`/agy` 共用）。错误分类新增 `workspaceHint` / `accountRestrictionHint` / `failureHint`：Workspace AI Credits / spending limit / 管理员禁用模型命中 Workspace 提示且只出现 `gemini.admin.google.com`（断言不含 `one.google.com` 与 `/credits`），ToS / 账号受限命中不可重试提示；`runAgy` 的快失败条件与最终错误文案、`agy_models` 失败文案统一走 `failureHint`，模拟 Workspace 与 ToS 失败各只 spawn 1 次（`retries: 2` 下零重试）。回归：`config-model` 3 项（含真实 `agy 1.6.4` 目录断言）、`config-http` 1 项、`index` 3 项（含 `--effort none` argv 与 `-none` 后缀）。
- **UX-07 `doctor` 1.6.x 能力矩阵与安全/合规水位。** `config-model.js` 新增 `parseCliCapabilities(helpText)` 与 `CLI_SAFETY`（`index.js` argv 构建读取同一份 `turbo` / `readOnlyMode`，自检与真实调用不漂移）。`runDoctor` 返回 `capabilities`（`sandbox` / `settings` / `server` / `agent` / `streamJsonInput` / `usage` / `conversations`）、`safety`（`readOnlyMode` / `sandbox` / `turbo` / `permissionDeny` / `sharedServer` / `customReadOnlyAgent`）与 `server`；仅在 CLI 支持 `server` 子命令时附查一次 `agy server status`（1.6.4 实测输出 `Status: inactive` → `server: { supported: true, active: false, status: 'inactive', message: 'Status: inactive' }`）。模拟 `agy 1.5` 的 `--help` 七项能力全 false（旧 `flags` 五项 true），模拟 `1.6.4` 七项全 true；对真实 `agy 1.6.4 --help`（帮助文本输出在 stderr，两路合并）解析七项同样全 true。`doctorLines` 渲染能力矩阵 ✓/✗、server 状态、安全水位 ✓/⚠/•，中英文字典 key 对齐；旧报告缺少新字段时仍按原 `flags` 行渲染。插件页实机点击「运行自检」实测输出 `version: 1.6.4`、`auth: ok`、`models: 23`、7 项能力全 ✓、`共享本地 server: 未运行 (Status: inactive)` 及 6 项安全水位。回归：`config-model` 1 项、`config-runtime` 2 项（含可选 `server status` 探测失败不中断）、`client-bundle` 1 项。
- **QA-03 发布守卫。** `scripts/release.sh` 在 `npm test` 之后、notes 校验与 `--dry-run`/打包之前依次执行 `npm run check:client`、`npm run check:patch`，失败即 `fail` 退出；`publish.yml` 同样在发布前跑两项守卫。`test/release-guards.test.js` 2 项断言脚本顺序与失败文案，并从脚本提取守卫行用假 `npm` 验证命令失败时非零退出、成功时通过。端到端在临时 git 副本（版本设为未发布的 `1.1.2-rc.0`）运行 `scripts/release.sh --notes … --dry-run`：基线 exit 0；把 `cordis.patch.yml` 的 `agy-planner-config` 行改坏、或往 `client.js` 的 `@shared-generated` 块插入 drift 注释后，都在打包前 exit 1（被 `npm test` 先拦截，未走到 pack/push）。
- **QA-04 依赖锁定、真实加载、打包冒烟与三平台 CI。** `package-lock.json` 锁定 `@deepseek-ai/schemastery 3.20.1`、`@deepseek-ai/cosmokit 1.10.1`、`@standard-schema/spec 1.1.0`，全部 `resolved` 指向 `https://registry.npmjs.org/`；`npm ci` 本地实测成功。`test/config-load.test.js` 3 项真实导入 `config.js`，钉住 32 个字段的 `meta.volatile === true`、默认值与 effort union（删一个 volatile 或改错默认值即红）；`test/pack-smoke.test.js` 1 项执行 `npm pack --json` → `tar` 解包 → 从产物目录导入 `config.js` 与 `index.js`，并检查所有 `exports` 目标与 `docs/development.md`、`locale` 在包内；`test/ci-config.test.js` 3 项钉住 `ci.yml` 的 `push` / `pull_request`、三平台 × Node 22/24 矩阵、`npm ci` 与四项命令、`publish.yml` 的 `npm ci` + 守卫在 `npm publish` 之前、lockfile 的公网 registry 与完整性哈希。`.github/workflows/ci.yml` 新增；`.github/workflows/publish.yml` 改 `npm ci`。Windows 适配：目录符号链接改 junction，文件符号链接（2 项）与 `chmod 000`（1 项）带原因显式 `skip`，预检 shell 识别兼容 `ComSpec /d /s /c`，`DSH_HOME` 断言改用 `path.join`，`shared.test.js` 的路径判断改用 `isAbsolute`。**首次推送触发的三平台 CI 暴露了 Windows 测试假设**（8.3 短路径 `RUNNER~1` 与异步 `realpath` 不一致、CRLF 检出、`promptUnits` 按平台计 UTF-8 字节 / UTF-16 单元）**以及 publish 工作流 npm 12 的 `npm pack --json` 对象输出**；已修复这些测试（`realpathSync.native` + 规范化 `tmpdir()`、CRLF 归一化、按平台计算超长 diff、兼容 npm 12 pack 形状）并重新触发。

#### 1.1.2 真机基线（QA-01 / QA-02）

通过 `npm pack` 打出 `dsh-agy-mode-1.1.1.tgz` 并以 `dsh plugin --profile web add <tgz>` 装入隔离 `DSH_HOME` 的真实 DSH `0.4.0-alpha.1`（不碰 `~/.dsh`），启动真实宿主进程并由 Chromium（`ego-browser`）逐项操作与截屏留档（本地归档于 `.gitignore` 忽略的 `review/v1.1.2-qa/`，共 28 张，不进仓库与 npm 包）。

**QA-01 跨模式 GUI 冒烟与截图清单（全部勾选）：**

| 检查项 | 状态 | 实测结果与基线截图（`review/v1.1.2-qa/`） |
| --- | --- | --- |
| 首页胶囊与四预设零侵入 | ✅ | 预设菜单仅 Standard / Chat / PTC / Minimal / Creator（无 `preset-agy`）；四预设首页 `agy · 关` 与切换开启态均正常：`01-home-standard-off.png`、`02a-home-ptc-off.png`、`02b-home-ptc-on.png`、`02c-home-minimal-on.png`、`02d-home-creator-on.png` |
| 快捷配置弹窗（首页 + 会话内 `repoPolicy`） | ✅ | 展示会话开关、默认启用策略、一键场景、三档开关与模型/强度（含 `none`）、刷新模型与子代理预算；会话内展示 `仓库策略：已生效`：`03-home-quick-popover.png`、`03b-popover-refreshed-models.png`、`08d-session-popover-repopolicy.png` |
| 插件页全部卡片 / 场景 / 用量 / 自检 | ✅ | 三档配置、默认启用策略、预检与成本策略、累计用量+「刷新用量」、23 个 `agy 1.6.4` 模型 chip、「运行自检」完整输出 7 项能力全 ✓ + `server: inactive` + 6 项安全水位；点击「允许仓库配置的预检命令」即时写入 `cordis.patch.yml`：`04a-plugin-page-top.png`、`04b-plugin-page-mid.png`、`04c-plugin-page-doctor-usage.png`、`04d-plugin-page-bottom.png` |
| `/agy` 命令面板 | ✅ | 输入 `/agy` 命中 `反重力配置`，面板展示开关协同、环境自检与完整快捷配置入口：`05a-slash-agy-menu.png`、`05b-slash-agy-palette.png` |
| 四模式会话标题栏胶囊与 `◈ 编排` | ✅ | Standard / PTC / Minimal / Creator 会话标题栏均正常显示 `agy` 胶囊与 `◈ 编排`，面板头分别渲染 `Standard + agy` / `PTC + agy` / `Minimal + agy` / `Creator + agy`：`06a-toolcard-live-progress.png`、`11a-session-header-ptc.png`、`11b-session-header-minimal.png`、`11c-session-header-creator.png` |
| 工具卡 `step_update` 实时进度与「中止」 | ✅ | 运行中 `agy_consult` 卡片展示计时、`当前活动: 步骤 5 · tool · DONE` 与「中止」按钮；实点「中止」显示 `中止中...`，3.2s 内终止子进程（`state: error`、`live: idle`）且不计入成功调用与用量：`06a-toolcard-live-progress.png`、`09b-toolcard-aborted.png` |
| 编排面板 8 区块滚动与人工控制 | ✅ | 席位 / 质量闸门（含绿色 `仓库策略：已生效 · focus, preflightCommand · 含预检`） / AGY 计划（`[v1] [v2]` 切换有效） / 评审（轮次轨迹 `[第1轮·第1次]…[第2轮·第1次]` + `已消除 (2)` + 复制按钮） / 清单 / AGY 调用（含绿色缓存命中徽章与思考 token） / 子代理预算 / 步骤流全部渲染且容器滚动（`scrollHeight: 2088 / clientHeight: 791`）无裁切；「中止」「重置 agy 会话」实测生效：`06b-turn1-plan-v1-done.png`、`08a-orch-plan-v1.png`、`08b-orch-mid-reviews-todos-calls.png`、`08c-orch-bottom-calls-budget-steps.png` |
| 重启后激活态 / 闸门 / 会话恢复 | ✅ | 制造 `dirty` 闸门（`epoch: 8`、`dirty: 1`）并确认落盘 `agy-mode-state.json` 后强杀重启 DSH：刷新后激活态（`Standard + agy`）、持久化闸门（`待审核 · 1 个目录有未审改动`，`derived.gate: false`）、续接轮数（`6/12`）、`v1`/`v2` 计划与 4 次评审记录全部恢复：`10a-before-restart-dirty-gate.png`、`10b-after-restart-recovery.png` |
| DSH 0.4 路由鉴权与跨站守卫 | ✅ | 实测 `GET /api/agy-mode/config` 与 `/orchestration` 无 cookie 均为 `401`、带页面 owner cookie 均为 `200`；携带跨站 `Origin: https://evil.example` 的 `POST` 对 `/config`、`/orchestration`、`/doctor` 全部返回 `403`；`smoke-dsh04` 20/20 全绿（多主机真实远程配对与真实反代非 owner Peer 仍无双机环境，由 `test/compliance.test.js` 守卫） |

**QA-01 实机发现并当场修复的 3 个缺陷（已补回归并重新打包在 DSH 0.4 实机复核通过）：**

1. **暗色主题主按钮白底白字（`client.js`）**：DSH 0.4 暗色模式下 `--dsw-alias-brand-primary` 为 `#f9fafb`，`.agy-btn-primary` 硬编码 `color: #fff` 导致插件页「打开编排面板」与快捷弹窗「保存」按钮文字完全不可见（见 `04d-plugin-page-bottom.png`）。已改为使用 DSH 主题变量 `--dsw-alias-button-primary-fill` / `--dsw-alias-label-primary-foreground`（复核实测计算值 `bg: rgb(249, 250, 251)`、`color: rgb(15, 17, 21)`）。
2. **`resolveScenePresets` 在 `agy 1.6.4` 目录下的「快速省钱」误选 `-high`（`config-model.js`）**：真实 `agy 1.6.4` 目录按 `high / xhigh / medium / low` 排列且无 `gemini-3.8-flash` / `-none` 后缀，旧实现 `catalog.find` 回落到同家族首项导致「快速省钱」快问档选中 `gemini-4-hydrogen-high`。已改为按 `AGY_EFFORTS` 距离选最近档位（同距优先更轻档），复核实测 `frugal` 落到 `gemini-4-hydrogen-low`、`balanced` 落到 `gemini-4-carbon-low`。
3. **编排面板页脚任务 ID 恒显示 `任务 session-`（`client.js`）**：DSH 会话 ID 以 8 字符前缀 `session-` 开头，`slice(0, 8)` 把有效 ID 全部截掉。已改为剥离 `^session-` 后再取前 8 位，复核实测显示 `任务 62cb3c37`。

**QA-02 真实模型端到端任务回归（全部完成）：**

在隔离临时 Git 仓库（含已提交的 `.dsh-agy.json`，声明 `focus` 与 `preflightCommand: "node --test"`）中，Standard 模式开启反重力协同，使用真实 DSH 执行模型（`auto/deepseek-v4.1-flash-1214`）与真实 `agy 1.6.4`（`gemini-4-hydrogen` / `high`，复用单条 `agy` 会话 `69b474ad-...`）跑完「跳过开场 → 规划两版 → 实现 → 预检失败被拦 → 预检通过送审 fail → 增量复审 pass → 汇报」完整链路：

| 阶段 | 工具 / 动作 | 结论 | 耗时 | 输入 | 缓存命中 | 输出 | 思考 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0. 跳过开场 | 首轮直接开工 | 通过 | — | — | — | — | — | `skipStartupQuestions: true` 生效，未弹开场四连问 |
| 1. 规划 v1 | `agy_consult` (`plan`) | 完成 | `20.1s` | `16,229` | `11,344` (`41%`) | `3,150` | `1,353` | 产出 `divide(a, b)` 第 1 版方案，记录 `lastCliInit.toolsCount: 60` |
| 2. 规划 v2 | `agy_consult` (`plan`) | 完成 | `28.4s` | `19,921` | `15,619` (`44%`) | `6,502` | `3,637` | 补充 `clamp` 与 `-0` 规范化，面板出现 `[v1] [v2]` 切换 |
| 3. 实现与首审 | `apply_patch` → `agy_review` (#1) | `FAIL` | `15.1s` | `29,785` | `27,143` (`48%`) | `1,637` | `1,132` | 默认 `allowRepoPreflight: false` 时安全拒跑仓库预检；agy 检出错误测试断言与缺失 `-0` 规范化 |
| 4. 修正测试再审 | `edit` → `agy_review` (#2 增量) | `FAIL` | `11.5s` | `6,548` | `63,877` (`91%`) | `906` | `512` | 13 条单测全过，agy 仍检出 2 条 `major`（`math.js:19` 与 `math.test.js:22` 缺失 `-0` 归一化/测试），闸门保持关闭 |
| 5. 修复与增量复审 | `apply_patch` → `agy_review` (#3 增量) | `PASS` | `11.2s` | `6,050` | `76,379` (`93%`) | `634` | `446` | 14 条单测全过，面板展示 `已消除 (2)`，闸门放行收尾 |
| 6. 仓库预检拦截 | 开启 `allowRepoPreflight` → 故意写错 `subtract` 断言 → `agy_review` | 本地拦截 (`ERROR`) | `<0.2s` | `0` | `0` | `0` | `0` | `.dsh-agy.json` 的 `node --test` 失败即拦住送审、返回日志尾部，**零 `agy` 进程启动、调用数维持 5** |
| 7. 预检通过复审 | 修正断言 → `agy_review` (第 2 轮 #1) | `PASS` | `11.7s` | `6,421` | `88,914` (`93%`) | `626` | `485` | 输出 `✓ node --test in 140ms` 与 `agy review: PASS`（16 条单测全过），验收轮次推进至第 2 轮 |
| **合计** | **6 次成功 `agy` 调用（+1 次预检本地拦截）** | **全链路通过** | **`98.0s`** | **`84,954`** | **`283,276` (`77%`)** | **`13,455`** | **`7,565`** | 全程复用单条会话（`turns: 6`），增量复审缓存命中达 `91%~93%` |

### v1.1.1

质量闸门加固与高危缺陷修复（`V1.1.1-FIX-01` ~ `V1.1.1-FIX-11`）。`npm test` **399 项通过**（v1.1.0 为 349 项，本版新增 50 项回归），`npm run check:client` 与 `npm run check:patch` 通过。验证环境：macOS arm64、Node `v22.23.1`。本版全部为自动化回归与单元测试证据，未做真机桌面 GUI 冒烟（仍按路线图顺延到 `v1.1.2 QA-01` / `QA-02`）。

- **FIX-01 结构化评审 fail-closed。** 新增 `validateStructuredReview`；`{}`、`{ verdict: 'error', findings: [] }`、未知 severity、缺失 findings、空 problem 等畸形形状全部抛错且闸门保持关闭（工具层用 `{}` 回归确认抛错并继续收尾提醒）；`resolveVerdict` 对未知 verdict / 缺 findings / 未知 severity 均返回 `fail`，同时保留「fail 且仅 minor/nit → pass with notes」。2 项回归。
- **FIX-02 `.dsh-agy.json` 基线 blob 信任。** `.gitignore` 隐藏的新建配置、修改/暂存/重命名后的配置均不可信（provenance `not-in-baseline` / `changed-since-baseline`），根目录与子目录 tracked 配置在各自评审路径下可信（`clean`）。以 `git ls-tree` + git blob 哈希对工作区字节比对。4 项回归。
- **FIX-03 失败调用改盘检测。** `echo x > app.js && exit 1` 标脏并触发收尾提醒，重启后持久化闸门一致；`grep` 失败不标脏；失败的文件工具保守标脏。2 项回归。
- **FIX-04 workdir / 文件目标路径脏检测。** 跨仓库 `workdir` 与跨目录 `write` 标脏目标仓库并由该仓库评审清除；子目录 `workdir`/`write`/`apply_patch` 与根目录评审双向清除；只读 `workdir` 不标脏。`dirtyCwds` 与 `baseHeads` 统一归并到 `baselineDir` 键。2 项回归。
- **FIX-05 裁剪 diff 止血。** 超预算源码 diff 返回 `partial: true` + `omittedFiles`，闸门保持 `fail`、`baseHead` 不推进，提示改用 `scope: "repo"` 或缩减 `evidence`；`diffRoom <= 128` 在调用 agy 前拒绝；仅锁文件/产物被裁仍正常 pass；非噪音 untracked 被省略也判 partial。4 项回归。
- **FIX-06 按目录/epoch 收口。** A 仓库 pass 不清除 B 的 blocker/rounds；跨仓库并发编辑不使 A 的 pass 过期；同目录并发编辑时结果、历史与面板一致为 `stale` 且持久化跨重启；旧任务级 gates 可迁移。3 项 index + 3 项 store 回归。
- **FIX-07 调用计数口径统一。** 无 usage 的纯文本成功调用计入 `calls` 并触发软上限、日统计一致；续接零增量计一次调用且 token 不虚增；失败调用不计数；零 token 时 costLine 不显示 `0 in, 0 out`。3 项回归。
- **FIX-08 客户端缓存与轮询生命周期。** 200 → 500 → 304 自动恢复展示；强制 config 加载 abort 旧请求并保留 inflight 槽位；260 个会话后缓存 ≤ 200 且保留最新；插件页场景写入经 `configStore` 通知订阅者并失效其他缓存。4 项 client 回归。
- **FIX-09 场景预设不重开已关闭档位。** `sceneTierPayload` 只含 model/effort；快捷弹窗关闭 review 后应用场景保存仍 `enabled: false`；`/agy` 场景选项不发送 `enabled`；config-http 在全局与会话两种 scope 合并场景时保留关闭状态。4 项回归。
- **FIX-10 远程配对鉴权收尾与非代理合规守卫。** 新增 `test/compliance.test.js`：只注册 config 前缀与 orchestration 两条路由；`/consult`、`/generate`、`/v1/chat/completions` 等代理路径 404 且无模型答案；所有非 owner principal（share-viewer / remote-access / share-editor / 空 / null）对 config 读写、doctor、编排 GET 与 POST 全量 403；owner peer 远程 socket 可读 config；旧版 `connection.requestRejection` 拒绝仍生效。4 项守卫测试。
- **FIX-11 state-store 读错误分类与事件窗一致。** `chmod 000` 注入 EACCES 时不覆盖原文件并给出 `info().readError.code`（EISDIR 同样拒绝）；损坏文档先备份 `.corrupt.*.bak` 且最多保留 2 份；851 事件未结束 turn 下 `steps` 为 ACTIVE、`calls` 为 running（不再 canceled）；无 turn/start 时两者一致 canceled；`snapshotEvents` fallback 按 limit 尾部截断。2 项 store + 4 项 snapshot 回归。

**质量闸门复审后的修复。** 第一轮 `agy_review` 提出 4 项 major 与若干 minor，已全部修复并补回归：`runAgy` 的 raw plain-text（无 JSON 信封）成功回答也计入 `calls` 与软预算（FIX-07）；`assembleReview` 内部的二次裁剪（含 `stdin → argv` 回退重建提示词）也判 `partial` 并列出省略文件（FIX-05，补紧预算与 argv 回退 2 项回归）；非 Git 工作区子目录目标归并到规范化 workspace 根、`canonicalCwd` 对尚未创建的目录回溯最近存在祖先，默认评审可清除子目录编辑（FIX-04，补 1 项回归）；`agy_review` 输出 schema 声明 `stale`/`partial`/`omittedFiles`（补 1 项回归）。另修：`refreshModels` 失效其它缓存会话、stale 文案只给 stale 提示、partial 清掉 stale 标记、损坏备份前缀用 `basename`、`PARTIAL REVIEW` 文本往返标记与卡片徽章不再显示绿色 PASS。

### v1.1.0

脱离 Agent 预设的独立跨模式协同架构（ARCH-01 ~ ARCH-07），并完成 DSH 0.3.0-rc.4 `app.asar` 真机边界审计后的三项兼容修复、一项提示词精细化增强、审查后修复与复审后修复。`npm test` **330 项通过**，`npm run check:client` 与 `npm run check:patch` 通过。验证环境：macOS arm64、Node `v22.23.1`、DSH **0.3.0-rc.4**（`/Applications/DeepSeek Harness.app`，实现源码核对自 `app.asar/dsh` 下的 `@deepseek-ai/*` 包）、`agy 1.6.0`。

- **ARCH-01（挂载与隔离边界，Spike 结论已回写 DETAIL）。** 核对 DSH 0.3.0-rc.4 源码：`dsh-tools` 的 `ScopedLayers` 把根（unscoped）全局层沿作用域链继承给每个 preset 作用域内的 Agent；`dsh-system-prompt` 的全局 section/context/variable 对所有作用域可见，同名时最近作用域胜出，且 `AssembleContext` 携带 `agent`/`session` 供按会话门控；`dsh-agent`/`dsh-tools` 的 `tools.guard`、`tools/execute`、`agent/turn-stopping`、`agent/inbox/inserted` 等事件按 `scopeTarget(agent)` 派发，根上未标记监听器都会收到；`dsh-tools` 的 `agent.ctx.tools.restrict({ deny })` 可按 Agent 作用域隐藏继承工具（支持按会话隐藏，不必退回只靠守卫拒调）。DSH 的预设名册由 `dsh-web-app/presets/*.patch.yml` 声明，移除本包的 `preset-agy` 不影响 Standard / PTC / Creator / Minimal 定义。
- **ARCH-02（Host 级挂载与真实 profile）。** `cordis.patch.yml` 只在 Host/profile 层插入 `agy-planner-config`（`dsh-agy-mode`）与 `agy-planner`（`dsh-agy-mode/planner`）两行，已无 `preset-agy` / `@deepseek-ai/dsh-agent-preset`。`scripts/check-patch.mjs` + `test/patch-structure.test.js` 守护补丁结构、配置键读取与 `package.json#exports` 一致性（含坏补丁回归）。用隔离的 `DSH_HOME=/tmp/dsh-home-test` 运行真实 `dsh --profile web --dump-config --patch …/cordis.patch.yml`：两行作为 Host 行出现在合成 profile 中（不再是任何 preset 的 `plugins` 子项）。把本包复制到临时目录并装入 `@deepseek-ai/schemastery 3.20.1` 后，`import('./config.js')` 真实加载成功，`Config({})` 的 `enabledByDefault.get() === false`、`defaultPresets.get() === ''`，`createReader(...).activation()` 返回 `{ enabledByDefault: false, defaultPresets: [] }`。
- **ARCH-02/03/06 真实 Host 进程冒烟。** 将包链接进临时 profile 的 `node_modules` 并在 profile 层挂载补丁后，启动真实 `dsh --profile web --no-open --port 0 --host 127.0.0.1`（隔离 `DSH_HOME`），无插件加载报错，Web 页面返回 200。`GET /api/agy-mode/config?sessionId=sess-smoke` 返回 200 且包含 `active:false`、`activeSource:"global-default"`、`defaults.activation:{enabledByDefault:false,defaultPresets:[]}`、`preset` 字段；`POST` 会话开启 `{"sessionId":"sess-smoke","scope":"session","active":true}` 返回 `active:true, activeSource:"session", session.activeOverride:true`，并在临时 `$DSH_HOME/agy-mode-state.json` 写出加法字段 `"activation":[["sess-smoke",true]]`；以 profile 层挂载（非命令行 `--patch` 覆盖）时 `POST {"scope":"global","activation":{"enabledByDefault":true,"defaultPresets":"standard\nptc"}}` 返回 200，响应深层字段 `defaults.activation` 更新为 `{enabledByDefault:true,defaultPresets:["standard","ptc"]}`，并把 `enabledByDefault: true` 与 `defaultPresets` 块写入 profile patch（真实 settings 服务）。
- **ARCH-03（激活模型与持久化）。** 单测覆盖：默认值归一化与 volatile 读取；`resolveSessionActivation` 四级优先级与 `activeSource`；旧 `preset === 'agy'` 会话兼容；`state-store` 的 `activation` 加法字段往返、跨实例合并、清除不复活、旧文档加载与非法值丢弃；`config-runtime` 跨重启保留覆盖、激活变更通知、`settings/document-updated` 触发通知、预设切换（Standard → PTC）保持激活且不覆盖显式开关；`config-http` GET/POST 的会话开关、清除、全局开关与按预设默认写入路径。
- **ARCH-04（动态提示词）。** 单测断言：开启态注册并输出泛化协作规范（不含旧「反重力规划模式 / inherits Standard」文案），`agy_startup_policy` 与两个动态 context 均随会话激活态切换；未开启态对同一 Agent 的变量与两个 context 文本均为空；无 `agent` 的仅注册表视图仍可渲染全局策略；宿主 persona 未被注册同名 section 覆盖。
- **ARCH-05（全链路门控）。** 单测在 Standard 会话上验证：未开启时文件变更调用不触发任何 `git` 采样（spawn 计数 0）、不创建/发布闸门、收尾不 steer、子代理预算不拦截、五个 `agy_*` 工具经 `tools.guard` 与工具入口均明确拒绝（提示胶囊或 `/agy`），且 `agent.ctx.tools.restrict({deny:[...AGY_TOOLS]})` 会被调用；`setActivation` 开关会解除/重新施加工具限制并切换守卫与提示词；开启后的 Standard 会话能完成「改文件 → 收尾提醒 → `agy_review` pass → 放行收尾」的端到端门控。
- **ARCH-06（HTTP / 编排 / 客户端）。** 单测覆盖：任意宿主预设（standard / ptc / minimal）下 `orchestration` 快照的 `active`、`activeSource`、`preset`、`hasHistory`，子会话继承根任务激活，关闭但仍有历史数据时 `hasHistory:true`；客户端 `Standard + agy` / `PTC + agy` 面板标题、关闭且有历史时的说明条、未开启胶囊 `agy · 关` 一键开启、`/agy` 全模式可用且首项切换会话、插件页默认启用策略写入与 `/agy` 开启态入口。`client-bundle.test.js` 中西文 key 对齐与既有 38 项回归全部通过。
- **ARCH-07（文档）。** README / DETAIL / 本文件改为「跨模式独立插件」定位，新增 `docs/V1.1.0_CHECKLIST.md`；`npm run check:patch` 取代旧的 `check:drift` 预设漂移检查。
- **DSH 0.3.0-rc.4 运行时边界修复与回归（+6 项，308 → 314）。** 核对 `app.asar/dsh` 源码后修复并单测钉住三处真机兼容缺陷：① `dsh-persona` 在 Minimal 的 `includeRuntimeContext:false` 会调用 `suppressRuntimeContext()`，`dsh-system-prompt` 只保留 `required === true` 的 context；给 `agy-mode-collaboration` / `agy-mode-startup-policy` 加上 `required: true`，同时确认 `dsh-system-prompt` 在过滤 context 前仍无条件求值变量表，`{{agy_startup_policy}}` 在开启态正常插值、关闭态两者文本提供者为空串（渲染长度 0）。② 导出 `installLegacyPresetBridge(ctx, options)`：通过 `ctx.inject(['agentPresets'], …)` 挂载并绑定 `ctx.effect`，只把 `resolve('agy')` / `retain('agy')` 映射到 `presets.defaultId`（缺失/抛错/仍为 `'agy'` 时回退 `'standard'`），其他 id 透传；不注册 `agy` 预设、不改会话文件；disposer 按自有属性描述符或原型方法无损还原；`presetOfAgent()` 保留会话记录的 `'agy'` 优先于回退组合 id，使旧会话继续命中 `legacy-preset` 激活且显式 `override: false` 仍优先。③ `tools/execute` 读取 `execution.args ?? execution.arguments`；`resolveCwd()` 处理显式 `cwd` 与 `bash` / `pwsh` 的 `workdir`（相对会话工作区解析），`agy_consult` / `agy_review` 显式 `cwd` 复用同一解析。另新增 `buildCollaborationGuidance({ planModeActive, delegationAvailable })` 与运行时探测：plan-mode 提示仅在宿主 plan mode 激活时注入，无子代理工具时使用直接执行措辞（PTC 的 `run_code` 视为具备程序内 `subagent` 能力），`COLLABORATION_GUIDANCE` 常量保持导出不变。新增回归用例覆盖 Minimal `required: true` 与变量插值、桥接映射/回退/卸载还原、旧会话激活与显式关闭、仅 `execution.arguments` + `workdir` 的脏检测/收尾拦截及未开启零采样，以及动态提示词 pure/detection 分支。
- **隔离 `DSH_HOME` 真实 DSH 0.3.0-rc.4 四模式 + 旧会话 + 工具隐藏冒烟。** 在临时 `$DSH_HOME/profiles/web` 中装入本包与探针 Host 行（不改本机 `~/.dsh`），启动真实 `dsh --profile web --no-open --port 0 --host 127.0.0.1`，探针通过真实 `ctx.agents.create` + `agentPresets.mount` 按 Standard / PTC / Creator(`cordis`) / Minimal 四预设创建真实 Agent，并用 `systemPrompt.assemble` + `renderPrompt` / `renderContextSections`（直接调用 DSH `lib/index.js` 导出）与 `ToolStep.capture` 读取真实结果：
  - **名册**：`agentPresets.list()` 仅 `standard / chat / ptc / minimal / cordis`，前后均无 `agy`，四个内置预设均 `broken === undefined`（健康）。
  - **四模式关闭态**：`renderedAgyContextNames` 均为空，`agy-mode-collaboration` 与 `agy-mode-startup-policy` 渲染长度均为 `0`（`startupVariableLength: 0`）；宿主 persona 前缀均完整保留：Standard / PTC 为 `You are a coding agent powered by the deepseek-flash model.`，Creator 额外保留 `You help the user customize DeepSeek Harness itself.`，Minimal 为 `You are a helpful software engineer assistant.`（`personaPrefixPreserved: true` 四模式全部为真）。
  - **四模式开启态（重点 Minimal 实机）**：两个 context 均非空，collaboration 长度 Standard `3507` / PTC `3507` / Creator `3507` / Minimal `3530`（Minimal 采用无子代理工具的直接执行措辞，比带委派段落多 `23` 字符），startup 长度四模式均 `649`；`startupHasRawPlaceholder` 四模式均为 `false`，变量 `agy_startup_policy` 长度 `649`；宿主 persona 前缀在开启态仍全部保留。Minimal 实测 `collaborationMentionsDelegationBudget:false`、`collaborationSoloWording:true`，Standard / PTC / Creator 为 `true/false`。
  - **动态 Plan Mode 探测**：宿主根 `ctx.get('planMode')` 不可见（预设内隔离），`agentPresets.serviceFor(agent, 'planMode')` 可读到服务；Standard Agent `planMode.set(agent, true)` 后 `collaboration` 出现 plan-mode 段（`planParagraphOnPlanMode:true`），`set(agent, false)` 后该段消失（`planParagraphAfterLeaving:false`）。
  - **旧 `agentPreset: 'agy'` 会话恢复**：桥接后 `agentPresets.resolve('agy')` 返回 `id: 'standard'`，`mount(agentCtx, 'agy')` 返回 `standard`；`composedPreset(agent.ctx) === 'standard'` 而 `presetForSession(session)` 与 `session.header.agentPreset` 仍为 `'agy'`；开启态（legacy-preset 自动激活）两条 context 渲染长度 `3507 / 649`、persona 前缀保留、五个 `agy_*` 工具均在目录中；显式 `setActivation(sessionId, false)` 后两条 context 长度归 `0` 且工具目录隐藏全部五个 `agy_*` 工具。
  - **工具隐藏**：Standard / Creator / Minimal 原生目录在未开启时均不含五个 `agy_*` 工具（`hiddenOff:true`），开启后五个全部出现（`visibleOn:true`），再次关闭后重新隐藏（`hiddenAfterOff:true`）；PTC 顶层目录按架构始终只有 `run_code`，通过 `tools:sdk` 绑定声明验证未开启时无五个 `agy_*` 工具（`ptcSdkHiddenOff:true`）、开启后五个全部出现（`ptcSdkVisibleOn:true`）。
- **审查后修复（Antigravity Gemini Neon High，+10 项，314 → 324）。** 修复审查报告的 4 个 Major 与关键 Minor/Nit：预设切换监听器忽略子会话事件，且空白会话不再被误钉成 `session` 覆盖（已有工作或 legacy `agy` 会话才保留激活）；`agy-planner` 将 `agyRuntimeState` 声明为 inject 依赖，避免兄弟行重载/重排后持有旧状态；客户端在缓存失效后自动重拉、插件页表单变化刷新缓存、激活切换立即刷新编排快照、inactive 无历史时停止轮询；`activeForAssembly` 支持 `scope`/`session` 兜底并 fail-closed；子会话 config 按根预设解析；Minimal 启动策略不再要求子代理预算；工具隐藏失败可重试；关闭协同后仍可打断在途调用；新增清除单会话覆盖按钮；修正文档死链与持久化口径。新增回归覆盖空白会话切换预设、子会话事件隔离、`settings/document-updated` 字符串/对象载荷、runtime activation 跨窗口 merge、`scope`/`session` 提示词门控、工具隐藏失败重试、关闭后打断在途调用、子会话 config 根预设、`createConfigStore` 全局保存后重拉缓存。`npm test` **324 项通过**，`npm run check:client` / `npm run check:patch` 通过。本轮为代码审查后的单元与静态校验，未重新进行真机 GUI 冒烟（仍按 `QA-01`/`QA-02` 顺延）。
- **复审后修复（Antigravity Gemini Neon High 第二次复审，+6 项，324 → 330）。** 修复复审 Major：`snapshotHub.refresh` / `refreshAll` 清理空闲通道，避免陈旧 `active:false` 快照导致开启协同后重开编排面板秒关；`OrchestrationPage` 的 `inactive` 判定在 config store 已知 active 时不再自动关闭，并在重新激活时重置 `closedRef`。同时收紧 `activeForAssembly`（仅真正空对象放行、`session` 分支校验 `rootId`）、`form.subscribe` 联动 `snapshotHub.refreshAll`、`configStore.load` 增加请求序号防乱序覆盖，补客户端组件/缓存/表单/清除覆盖/快照通道回归，修正子会话 preset 事件测试、旧 JSDoc、null agent 与 `parsePatchRows` 文档。`npm test` **330 项通过**，`npm run check:client` / `npm run check:patch` 通过。另用 DSH 自带 Cordis 4.2.2-alpha.3 做了静态 `inject`/`provide` 与 provider 重载的最小冒烟（消费方首次拿到服务，provider 重载后重新拿到新服务）；尚未在真实 DSH 0.3 进程上重跑挂载冒烟。

**未在 v1.1.0 真机完成的项（按路线图顺延到 v1.1.2 的 `QA-01` / `QA-02`）：** Standard / PTC / Creator / Minimal 四种模式在真实桌面 GUI 中逐项的截图冒烟（胶囊启停、插件页与弹窗新控件、`/agy`、编排面板与重启恢复）；真实 `agy` + 真实模型长对话的端到端任务回归；DSH 0.2.x 真机（本机仅有 0.3.0-rc.4）；Windows / Linux 实机。上述四模式冒烟是真实 Host 服务层面的验证（隔离 `DSH_HOME` 的真实 `dsh --profile web` 进程），不替代桌面 GUI 截图冒烟。

### v1.1.0 DSH 0.4 冒烟

DSH `0.4.0-alpha.1` 真机加载/重载与跨模式冒烟（`QA-06`），随后在 `0.3.0-rc.4` 上跑同一套检查作为兼容性回归。验证环境：macOS arm64（`darwin-arm64`）、Node `v22.23.1`（DSH 桌面版自带 `v24.22.3` 用于跑 0.3 CLI，见下）、DSH **`0.4.0-alpha.1`**（桌面版，`dsh` 在 `PATH`）与 **`0.3.0-rc.4`**（`npm --cache /tmp/agycache install @deepseek-ai/dsh@0.3.0-rc.4 --prefix …` 装进临时前缀），包版本 `dsh-agy-mode@1.1.0`，`engines.dsh` 为 `>=0.2.3-alpha.3 <0.5.0-0`。

冒烟全部在**隔离 `DSH_HOME`**（默认 `/tmp` 下新建，`--home` 可指定）内完成，未读写本机 `~/.dsh` 与 `~/.dsh/profiles/desktop`；不改仓库源码；跑完自动清理临时目录（`--keep` 保留现场）。脚本零第三方依赖，仅用 `node:` 内置模块：

```sh
# 0.4.0-alpha.1（PATH 里的 dsh）
node scripts/smoke-dsh04/smoke.mjs --home /tmp/qa06-04-home --keep

# 0.3.0-rc.4（先装进临时前缀，脚本打印要用的 --dsh-cmd）
scripts/smoke-dsh04/prepare-dsh-version.sh 0.3.0-rc.4 /tmp/qa06-030/prefix
node scripts/smoke-dsh04/smoke.mjs --home /tmp/qa06-030-home --keep \
  --dsh-cmd 'ELECTRON_RUN_AS_NODE=1 "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
             "/tmp/qa06-030/prefix/node_modules/@deepseek-ai/dsh/lib/bin.js"'
```

两个版本**各 20 项检查全部通过**（`passed 20, failed 0, skipped 0`，退出码 `0`）。逐项结果：

| # | 检查 | 0.4.0-alpha.1 | 0.3.0-rc.4 | 实测证据 |
| --- | --- | --- | --- | --- |
| A1 | `npm pack` + `dsh plugin --profile web add <tgz>` | 通过 | 通过 | 两版本均退出码 `0`，profile `package.json` 写入 `dsh-agy-mode: file:…/dsh-agy-mode-1.1.0.tgz`；**未使用任何版本豁免** |
| A2 | `--dump-config` 组合出两行 | 通过 | 通过 | `agy-planner-config`（`dsh-agy-mode`）与 `agy-planner`（`dsh-agy-mode/planner`）均在；合成 1430 行（0.4）/ 1453 行（0.3）；无 `Cannot find module` / `YAMLParseError` |
| A3 | 真实启动无加载报错 | 通过 | 通过 | `dsh --profile web --no-open --port 0 --host 127.0.0.1`；首页 `200`；启动日志无 `did not activate` / `startup failed` / `failed to import` / `skippedBundles` 告警、无插件加载错误。该断言已实测能抓到问题：在 `/tmp` 副本里让 `agy-planner` 的 `apply()` 抛错后，A3 立刻报 `load error: did not activate` |
| B4 | `GET /api/agy-mode/config` | 通过 | 通过 | `200`，`ok:true`、`active:false`、`activeSource:"global-default"`、`defaults.activation` 结构完整 |
| B4a | 路由鉴权策略 | 通过 | 通过 | **无 cookie → `401`；带 `/?token=` 铸造的 cookie → `200`**（两版本同值） |
| B5 | 配置行读回 + bundle 注册 | 通过 | 通过 | `agy-planner-config` 行可读回 `planModel`/`planEffort`/`consultModel`/`reviewModel`/`enabledByDefault` 等 volatile 字段；`dsh-agy-mode` 在 `dsh.profile.bundles` 中 |
| C6 | 四模式默认关闭态 | 通过 | 通过 | Standard / PTC / Creator(`cordis`) / Minimal **各自真实会话**均为 `active:false`、`activeSource:"global-default"` |
| C6 | 按预设默认开启 | 通过 | 通过 | `POST` 写 `defaultPresets: "ptc,cordis,minimal"` 后：Standard `false/global-default`，PTC / Creator / Minimal 均 `true/preset-default` —— **四个预设独立判定，未开启的 Standard 不被带入** |
| C6 | 会话级显式开关优先于默认 | 通过 | 通过 | Standard 由 `false/global-default`（未在 `defaultPresets` 里，见上一行）变为 `true/session`，`session.activeOverride:true` |
| C7 | 子会话继承任务根 | 通过 | 通过 | 子会话 `rootId = qa06-standard`，`active:true`、`activeSource:"session"`（继承根的覆盖而非重算） |
| C8 | 旧 `agentPreset:'agy'` 会话 | 通过 | 通过 | `header.agentPreset` 仍为 `agy`（实际挂载 `standard`，`resolve('agy') → {id:'standard'}`），报 `active:true`、`activeSource:"legacy-preset"` |
| C8 | 显式关闭压过 legacy 规则 | 通过 | 通过 | 同一 legacy 会话 `POST active:false` 后 `false/session` |
| E11 | 编排快照路由 | 通过 | 通过 | 对**真实存在的**会话 `200`；`seats`/`steps`/`budget`/`derived`/`active` 恒在，`seats` 与 `steps` 为数组。数据型区块 `todos`/`plan`/`review`/`gate`/`calls`/`usage` 在新会话上按设计缺省（无历史即无该字段） |
| D9 | 重启后默认值与激活保持 | 通过 | 通过 | 停进程再起：`defaultPresets` 仍为 `["ptc","cordis","minimal"]`，会话覆盖仍 `true`、`activeSource:"session"` |
| D9 | 重启后路由重新注册 | 通过 | 通过 | config `200`；orchestration 对新进程尚未 resume 的会话返回 `404 {"ok":false,"error":"session not found"}` —— **fail-closed 正确行为**，且无重复注册报错 |
| B4 | 写入落盘 | 通过 | 通过 | `$DSH_HOME/agy-mode-state.json` 含 `"activation"` 映射 |
| D10 | 禁用再启用（重载路径） | 通过 | 通过 | `plugin remove` → `add`，重启后 config `200`，日志无 `duplicate route` / `already registered` |
| Z1 | 不残留监听端口 | 通过 | 通过 | 每次 boot 记录端口，收尾逐个 `lsof` 复核：3 次 boot、全部释放。`lsof` 缺失时判 `skip` 并写明原因（实测：移除 `/usr/sbin` 后得 `skipped 1`），不静默 pass |
| F1 | 探针完整成功 | 通过 | 通过 | 硬断言 `probe.ok === true`、`errors` 为空、`resolve('agy') → standard`。此前只把结果存进报告不判定，属假绿面 |
| F2 | `agy-planner` 真的激活 | 通过 | 通过 | 正面证据四组：① 五个 `agy_*` 工具已由 Host 层注册（0.4 用 `names()`+`getRegistration`，0.3 用 `names()`）；② **同一 Agent** 目录对比：关闭态 32 项无 `agy_*` → `setActivation(true)` 后 37 项五项齐全（`tools.restrict` 隐藏/放开），开关已还原；③ `agyRuntimeState.controls` 四个控制函数存在并实调得 `{interrupted:0}` / `{hadConversation:false}`；④ 两个提示词上下文与 `agy_startup_policy` 变量已注册，渲染长度关闭态全 `0` / 开启态 `3507`、`22`、`649`。实测能抓到问题：`agy-planner` 抛错时 F2 报 `unregistered [...] missingControls [...] missingContexts [...]` |

**0.4 的关键结论：路由鉴权没有破坏，但需要补一层授权。** `config-http.js` 与编排路由都没有声明 `auth` 字段，而 0.4 的 `dsh-host-webserver`（`lib/index.js:647-649`）对这类路由取 `policy = auth ?? 'required'`；`dsh-client-connection`（`lib/index.js:377-395`）注册的 `webserver/authorize` 再经认证提供方给出 peer。实测**回环未认证请求 `401`、页面 cookie 请求 `200`**，即 0.4 认证的是「页面」而不是「套接字」，插件两个路由在桌面 profile 下正常工作，无需改 `auth` 声明。同时确认 `@deepseek-ai/dsh-connection` 包在 0.4 已不存在，`connection` **服务**由 `@deepseek-ai/dsh-client-connection` 继续提供（`HostConnectionService`），因此 `rejectionFor()` 在无 peer 时仍会走回环兜底（`requestRejection` 自 v0.2.2-rc.2 起移除，早于本包下界 `0.2.3-alpha.3`）。

**但 `auth: 'required'` 只认证、不授权。** 它只保证请求来自「任意存活 Peer」，不校验 principal（`dsh-host-webserver/lib/index.js:650-670`）；0.4 会签发非 owner 的 Peer（`dsh-experimental-liveshare` 的 `share-viewer`、`dsh-api-remote-access` 的非 owner 策略表），而 DSH 第一方管理路由的做法是 `auth: 'required'` **加** handler 内 `peer?.principal.kind !== 'owner'` → 403（`dsh-host-open-in-app/lib/index.js:1231-1249`、`dsh-experimental-inspector` 同）。上述 20 项冒烟**没有覆盖**这一点（它只测回环，且回环请求在本地反代下与远程请求无法区分）。本轮据此给两个 handler 补了第 3 参 `peer` 的 owner 闸门，三态语义为：`peer` 存在且 `principal.kind === 'owner'` → 放行（不再看 `remoteAddress`）；`peer` 存在但非 owner（含 `{}`、`null`、`share-viewer`）→ `403` fail-closed；`peer === undefined`（旧宿主与全部双参单测）→ 维持原有 `requestRejection` / 回环兜底。单测覆盖三态并断言「403 时业务逻辑不执行」（`updateGlobal` 计数 0、`runtimeState.controls.interrupt` 未被调用），见 `docs/development.md` 6.1。

> **取舍说明（非纯收紧）。** 非 owner 一律 `403` 是纯收紧；但「owner 不再被回环地址拦下」会让**远程配对的 owner 从被拒变为放行**——这正是 `V1.1.1-FIX-10` 的目标语义，本轮提前落地。该行为**只有单测覆盖，未做真机远程配对与本机反代验证**，见下文未覆盖项。

**0.4 的环境事实（非插件缺陷，记录备查）：** `agentPresets.list()` 是 `async`，`await` 之后才拿到数组；这一点**两个版本都一样** —— 0.3.0-rc.4 的 `dsh-agent-preset-registry/lib/index.js:649` 与 0.4.0-alpha.1 的 `:648` 都是 `async list()`（`resolve` / `retain` / `mount` 同样在 0.3 就已 `async`），所以它不是 0.4 的变更。另外两个包是**并存的两种角色**而非改名：`@deepseek-ai/dsh-agent-preset` 是声明式预设行（`AgentPreset`，`inject: ['agentPresets']`），`@deepseek-ai/dsh-agent-preset-registry` 才是 `agentPresets` 服务实现（`super(ctx, "agentPresets")`），两个版本都在，`dsh-web-app/package.json` 也都同时依赖；服务名 `agentPresets` 未变。插件源码不调用 `list()`，本包用到的方法（`presetForSession`/`composedPreset`/`serviceFor`/`retain`/`resolve`/`mount`）在 0.4 均存在，且桥接原样透传 Promise，见 `docs/development.md` 6.7。

**冒烟脚本本身修掉的两个问题（不是插件缺陷，但会误导结论）：** ① 早先把探针行追加到 profile 自己的 `cordis.patch.yml`，而该文件由 settings 服务同时写入、且模板是「注释 + 裸 `[]`」，追加会得到第二个 YAML 文档并触发 `YAMLParseError`；现已改为用 `--patch <overlay>` 叠加探针行，profile 补丁层保持原样。② 脱壳 `sh -c` 后只结束 shell 不会结束真正的服务进程，端口会被残留；现在 boot 用独立进程组并按启动 URL 里的端口 `lsof` 复核，收尾未释放则直接失败（Z1），不静默通过。

**未覆盖项与原因（如实记录，不代以通过）：**

- **桌面 GUI 逐项截图冒烟**（未覆盖）。胶囊启停的点击、插件页表单/弹窗渲染、`/agy` 面板、编排面板 8 区块的滚动与四个控制按钮，均需真实桌面会话中的人工点击；本环境为无头自动化，无法可靠模拟。**替代手段**：Host 服务层同一条代码路径已用真实 DSH 进程验证（四个预设的真实会话 + `config` 路由的 `active`/`activeSource` + 编排快照路由 200）。**注意：首页 `200` 不能作为「客户端 bundle 已加载」的证据** —— 它只证明 DSH 静态前端存活，与 `dsh-agy-mode` 的 `./client` 是否被 `dsh-client-modules` 解析、下发、无运行时报错无关；路由可用也只覆盖后端 HTTP，不经过 `client.js`。客户端侧目前只有 `npm test` 里的 `client.test.js` / `client-bundle.test.js` 单测（含 slot/服务契约的静态断言）作保障，尚无真实浏览器内的证据。**影响评估**：GUI/加载层若与 API 层不一致本冒烟不覆盖，建议由 `lead` 安排一次人工 GUI 冒烟（含插件 bundle 路径返回 200 + 非空 JS 的探测）；**不阻塞** 0.4 适配结论。
- **DOM 级客户端断言**（未覆盖）。脚本不断言浏览器里胶囊/面板的实际 DOM，只断言接口与发布面。原因同上（无头环境无真实渲染上下文）。
- **远程配对 / 非 owner Peer 真机鉴权**（仍未覆盖）。本轮已给两个路由补上 **owner 闸门**（handler 第 3 参 `peer`，非 owner → 403，owner 无论是否回环都放行，详见 `docs/development.md` 6.1）。**v1.1.1 `FIX-10`** 已确定策略：非 owner 对 config 读写、doctor、编排只读 GET 与人工控制一律 403（`share-viewer` 不提供只读视图），并新增 `test/compliance.test.js` 覆盖所有非 owner principal、owner 远程 socket 放行、旧宿主 `requestRejection` 拒绝与路由面合规守卫（无推理/模型代理端点）。**真实远程配对与真实反代下的非 owner Peer 仍未做真机验证**（无头环境无远程 Host），只有单元与路由级回归。
- **真实 `agy` CLI + 真实模型端到端任务**（未覆盖）。冒烟不发送任何 prompt，因此不需要 `DEEPSEEK_API_KEY`，也不触发模型计费；质量闸门的端到端行为仍由 `npm test` 与历史真机记录覆盖。
- **DSH 0.2.x / Windows / Linux**（未覆盖）。本机 `app.asar` 内仅有 0.4.0-alpha.1，另经临时前缀装过 0.3.0-rc.4；平台为 macOS arm64。

**处置结论。** 0.4.0-alpha.1 上插件**无需为接口适配改动业务代码**即可安装、加载、配置读写、跨模式激活与重载（`engines.dsh` 放宽为 `<0.5.0-0` 后不再需要版本豁免）；本轮唯一的代码级改动是**补 owner 闸门**：非 owner Peer 一律 403（收紧），而 owner Peer 不再被回环地址拦下（远程配对 owner 因此放行，这是 FIX-10 的目标语义，但未做真机远程验证）。0.3.0-rc.4 上同一套 20 项检查全绿，确认未引入回归。上述未覆盖项均为无头环境与真机远程场景的能力边界，不是已修的缺陷。

## 已实测

### 组成

- `dsh --profile <desktop 的副本> --dump-config` 组合出 `preset-agy` 的 24 个子行：23 个标准行加 `agy-planner`。
- 模式名是字面量字符串。早期版本用 `!!js` 从界面语言解析它；这在 0.2.2-rc.5 上以 `$.name expected string but got [object Object]` 失败，因为 preset 行声明了 `EntryGroup`，loader 跳过其 config 的 `interpolate`，而插件自己的 schema 仍要求字符串。修复后已用 loader 的 `!!js` 标签解析 `cordis.patch.yml` 并用真实 `Config` 校验：`name`/`description` 是字符串、`plugins` 保留 4 个 `!!js` 子表达式、该行以 24 个子行通过校验。
- 本包可用 loader 的 `!!js` 标签解析为 YAML，profile 自己的 patch 也仍可解析。

### 工具

- `agy_models` 返回 27 个模型 id 与五档思考强度。
- `agy_consult` 返回 CLI 的答案并回报所用模型与强度；调用两者都省略时，配置的默认路由（`gemini-4-hydrogen-high` / `high`）生效。
- `agy_delegation_budget` 记录预算后，守卫在四条路径上都正确：无预算 → 拒绝；允许 → 放行；深度 1 且 `maxDepth` 为 1 → 拒绝；`allow: false` → 拒绝。
- `agy_review` 通过 agy 的 `--json-schema` 返回结构化输出。

### 质量闸门

用故意写错的实现（`total = (a, b) => a - b`，需求是「total 必须是 a 与 b 的和」）测得：

- 判定 `fail`，2 条问题，严重度为 `blocker` 与 `major`，带 `app.js:1` 与具体修法。阻塞项并不笼统：agy 指出了错误的运算符。

用修正后的实现（`a + b`）连同验证输出测得：

- 判定 `pass`，只有 minor 备注（没有测试套件；需求没提非数字输入）。
- 在提示词被限定到需求原文之前，同一份代码是 `fail`，带一条关于字符串拼接的 major。这个限定改变了结果，所以它留在提示词里。

`fail` 但没有任何高于 minor 的严重度，现在渲染为 `PASS with notes`；闸门看的是严重度，而不只是模型给的 verdict 字符串。

### 收尾强制

- 干净的会话收尾不被引导。
- 一次成功的改动调用后，收尾被引导恰好一次，且注入的指令点名 `agy_review`。
- 同一回合收尾两次不会引导两次。
- 成功的 `agy_review` 之后，会话收尾不再被引导。
- **失败**的改动调用不会把会话标记为脏，因此错误不会要求审核。

### 审核失败时闸门保持关闭（0.3.0）

- `agy_review` 返回 `fail` 后闸门不开：下一次收尾以「agy still rejects this work」引导，并点名未解决的问题。
- **一条问题都没有**的 `fail` 同样锁闸门，按一条 major 处理。
- 连续失败到 `maxReviewRounds` 后，引导文字变为「停止循环，汇报分歧」，随后的收尾保持安静——循环停下，而不是继续烧调用。
- 之后的 `pass`（即使带 minor 备注）清空一切：不再引导。

### 成本相关（0.3.0）

在本机用 `agy` 1.5.17 测得：

- **会话续接有效。** 一次调用里埋下一个事实，下一次询问它，第二次带 `--conversation <id>` 并正确答出。不续接时同样的追问就是冷启动。
- **一个任务一个会话。** 一次 `plan` 调用后接一次 `quick` 调用，现在续接同一会话；更早的版本分开记 key，两次都冷启动。
- **各档独立路由。** `planModel: gemini-4-hydrogen` / `planEffort: high` 与 `consultModel: gemini-3.8-flash` / `consultEffort: low` 时，两次调用以完全对应的 argv 启动。
- **Diff 范围。** 有真实工作区改动时，`agy_review` 报 `scope: diff`，判定真实 diff，且不给 `work` 参数也能通过。指向非 git 目录时回落到 `repo` 并要求描述，而不是审一个空集。
- **成本记账（1.0.1 更正）。** 0.3.0 时按「`total = input + output`，`cache_read_tokens` 是 `input_tokens` 的子集」推断，并因此把比例封顶 100。`agy` 1.5.28（`gemini-4-hydrogen --effort high`）的实测否定了这个推断：一次多步 `--json-schema` 调用返回 `input_tokens: 28502`、`cache_read_tokens: 57416`、`output_tokens: 5607`、`total_tokens: 34109`，**缓存读取与未命中输入是并列的两半**，真实命中率 `57416 / (28502 + 57416) ≈ 67%`。旧公式会算出 201% 再被 `Math.min(100, …)` 掩盖成虚假的 100%，因此 1.0.1 改为 `cached/(input+cached)` 并去掉封顶。同一次实测还确认续接调用的 `result.usage` 是整条会话的累计值（第二次续接 `input: 29624`，其中本次只有 15604），插件按水位线只记增量。

### 模型 id 自带强度

`agy` 会以冲突为由拒绝 `--model gemini-3.8-flash-low --effort high`：

```
error: invalid model selection (--model "gemini-3.8-flash-low" --effort "high")
```

插件现在把两者调和：以强度结尾的模型 id 优先、省略 `--effort`；不带后缀的 id 才吃强度。两条路径都通过检查启动的 argv 验证过。

### 依赖的 CLI 行为

- `agy` 在 `--mode plan` 下即使带 `--dangerously-skip-permissions` 也建不了文件：一次在 plan 模式外写文件的运行，在模式内一个都没写。
- 未登录的 CLI 在 stderr 打印 `not logged into Antigravity`，插件把它映射成登录提示，而不是返回 CLI 产生的空答案。
- `--json-schema` 会连同 `response` 一起给出 `structured_output`。

### v1.2.4 — 单视觉清理、宿主明暗适配与 LeiBox 首轮 UX（✅ 已发布）

- **范围**：移除插件内全部主题选择、主题存储、主题根属性、主题语言包、两套额外主题（Quiet Desk / Deep Current）的 token 与组件覆盖，以及预览页的主题切换样例；只保留「深蓝鲸」一套视觉。明暗由宿主 `color-scheme` 驱动，自适应 token 在唯一的 `:root` 块中以 `light-dark()` 同时提供浅色与深色值。
- **自动化**：`npm test` **509 项通过**（0 失败）；`npm run check:client` 与 `npm run check:patch` 通过。新增 `test/ui-appearance.test.js` 覆盖：唯一 token 块且无主题基础设施、全部自适应 token 均有 `light-dark()` 双值、预览只模拟宿主明暗且无插件主题入口、旧主题文档已移除。
- **宿主原生配色对齐**：读取宿主 ASAR 内 `dsh-client-ui-theme/src/styles/design-platform.css` 的 `body` / `body[data-ds-dark-theme]` 变量，确认原生浅色为纯白 / `#f5f6f7` 中性底、近黑主按钮，深色为 `#151517 / #232324 / #2c2c2e` 中性层级与近白主按钮，蓝色只用于链接 / 选中 / 焦点。插件 token 据此重映射：主按钮填充 `#0f1115` / `#f9fafb`，主操作渐变改为 `brand-fill → brand-fill-hover` 中性色，强调蓝为 `#4868b2` / `#7aaaff`，去掉蓝紫渐变与蓝色大面积表面；正文、强调与状态组合的明暗对比度均保持 AA。
- **浏览器复核**：用 Tabbit 真实 Chromium 打开 `review/ui-preview/index.html`，切换「浅色 · 深蓝鲸 / 深色 · 深蓝鲸夜」并检查胶囊、设置页、快捷配置弹窗、工具卡、状态视图与三页编排面板。`color-scheme` 在 light / dark 之间切换后页面背景为 `rgb(245,246,247)` / `rgb(21,21,23)`，插件 token 同步切换；主按钮计算样式为浅色 `rgb(15,17,21)` 填充 + 白字、深色近白填充 + 深字，蓝紫渐变已消失。页面不存在 `agy-theme-*` 控件、`data-agy-theme` 根属性或主题 radiogroup；`scrollWidth == clientWidth`，无横向溢出与 JS 运行时错误。
- **细节优化**：快捷配置弹窗去掉顶部 4px 蓝边，`.agy-modal` 统一为 1px 中性边框（浏览器计算 `borderTopWidth:1px`、`borderTopColor:rgba(0,0,0,.08)`）。设置页吸顶目录点击后等待两帧完成分组展开，再按真实滚动容器、吸顶栏高度与 `position:sticky` 的 `top` 计算偏移；新增 `UX-17 settings: a rail tab scrolls to its group below the measured sticky rail` 覆盖展开、滚动目标、`smooth/auto` 与吸顶高度计算。预览页依次点击目录项，滚动稳定后目标分组标题停在吸顶栏下方 12px。
- **边界**：本轮是在静态预览中模拟宿主明暗，未安装到真实 DSH 用户 profile 复核宿主切换瞬间；真实宿主内的最终明暗联动仍需在桌面端确认。
- **发布**：2026-12-28 版本号升为 `1.2.4`，通过发布脚本推送到 npm 与 GitHub（tag、Release、`origin/main` 与 npm `gitHead` 指向同一提交）。`npm test` **509 项通过**，覆盖率 **97.41% 行 / 85.01% 分支 / 92.42% 函数**，`npm run check:client` 与 `npm run check:patch` 通过。

### v1.2.5 — 操作逻辑收口、评审修复闭环与高频提效（✅ 已发布）

- **范围**：`UI-24` ~ `UI-27`。评审 finding 补齐修复建议与已解决折叠、统一复制反馈 1800ms 自动复位与筛选/源数据变化复位、「复制为修复指令」结构化 Markdown；快捷配置弹窗无改动防误写、完整字段级变更预览、共享可搜索 `ModelCombobox`（含清空）、模型后缀强度锁定、作用域徽标与全局编辑入口、重置本会话覆盖与编排重置会话/轮次内联二次确认、`focusTier` 定位高亮；编排空态 CTA 去重、运行态工具卡「看编排」直达、非错误结构化 `agy_review` 原始输出默认折叠与工具卡复制输出；设置页 `PolicyFields` 四张子卡与联动禁用、`allowRepoPreflight` 警示、概览三磁贴下钻与状态着色、`SettingsNav` 设置过滤（`/` 聚焦、即时展开高亮、无匹配提示）、`DoctorReport` 异常筛选与命令复制、`UsageGrid` 与过程页用量卡软上限/缓存命中率进度条、`/agy` 场景激活态与紧凑路线摘要、档位模型当前与常用置顶。
- **自动化**：`npm test` **527 项通过**（0 失败；新增 `test/v125-quick-dialog.test.js` 10 项、`test/v125-settings-menu.test.js` 6 项、`test/panel-v121.test.js` +2 项，并同步 `quick-dialog-v122` / `agy-menu-narrow-v122` 受影响断言）；`npm run test:coverage` **97.36% 行 / 84.96% 分支 / 92.42% 函数**（门槛 90 / 80 / 85 通过）；`npm run check:client` 与 `npm run check:patch` 通过；`npm run preview:ui` 生成静态预览（175.6 KB）。全部 29 个配置项 `form.set` 字段名由既有 UI-02 回归继续守卫；新增交互均为本地状态，不新增 HTTP 请求或后台轮询。
- **静态渲染复核**：用真实 `GLOBAL_STYLE` 构建 `review/v1.2.5-qa/`（gitignore，不进包）并以本机 Google Chrome headless 渲染，截图 `light-1200.png`、`dark-1200.png`（1200×1700）覆盖修复建议/已解决卡、快捷弹窗共享 Combobox 与后缀锁定/完整变更预览/重置确认、设置过滤与策略子卡、概览着色磁贴、用量条、过程页确认条、运行态工具卡「看编排」与折叠原始输出/复制输出；1200px 明暗双态检查 `overflow=false scrollWidth=1200 clientWidth=1200`。
- **评审结论**：`agy_review` 首轮 FAIL（3 major / 4 minor）→ 全部修复并补回归 → 第二轮 `scope: repo` **PASS**，无遗留缺陷。
- **评审修复（agy_review round 1）**：修复 `ModelCombobox` 内 Escape 冒泡关闭弹窗/触发放弃确认、Ctrl/⌘+Enter 同时选中选项并保存的键盘冲突（并给 document keydown 加 `defaultPrevented` 守卫）；修复 `PolicyFields` 标题占网格列导致四卡错位（`.agy-policy-grid>.agy-row-label{grid-column:1/-1}`）；修复设置过滤框在紧凑密度下左右图标重叠与原生 search 清除按钮重复；同时处理 effort 徽章窄列省略、只读态联动提示误报、长修复建议随条目折叠、其余设置字段过滤高亮。新增键盘与布局守卫回归（测试总数 527）。
- **未覆盖**：未安装进真实 DSH 宿主会话逐项点击（真实剪贴板、真实 `agy` 调用、宿主窄侧栏内的 `focusTier` 滚动定位、明暗宿主切换瞬间），这些由 hooks shim 渲染/交互回归与静态预览覆盖；390px 静态样本受预览页外层容器影响不作为真实宿主窄屏结论，真实宿主窄屏仍待 UI-29 / UI-31 真机基线补齐。
- **发布**：2026-12-28 版本号升为 `1.2.5`，通过发布脚本推送到 npm 与 GitHub（tag、Release、`origin/main` 与 npm `gitHead` 指向同一提交）。`npm test` **527 项通过**，覆盖率 **97.36% 行 / 84.96% 分支 / 92.42% 函数**，`npm run check:client` 与 `npm run check:patch` 通过。

### v1.2.6 — 胶囊轻浮层、窄栏叠放、微流光与控件精修（开发完成，待发布）

- **范围**：`UI-28` ~ `UI-31`。胶囊开启态轻浮层（三色图例、本会话开关、三场景、完整配置 / 编排直达、视口 clamp、方向键 / Esc / 外部点击关闭与关闭态内联反馈）；窄栏 `MetaStack` 叠放展开、可横向滚动的评审筛选条、搜索内嵌清除、`scrollTop > 36` 紧凑吸顶头与 `StepRow` 卡片内编号单行步骤列表（角色徽章、单行省略、点击 / 键盘展开详情）；纯 CSS `conic-gradient` + mask 运行态微流光（reduced-motion / forced-colors 回退静态描边）、`role="switch"` 深蓝鲸胶囊开关、设置分组 / 编排小节 `grid-template-rows` 展开动画、作用域与页签滑动指示器、宽容器 7 段（默认 + 6 档）强度分段条与窄容器原生 select 回退。
- **自动化**：`npm test` **538 项通过**（0 失败；新增 `test/ui-v126.test.js` 4 项，扩充 `test/capsule-v122.test.js` 3 项、`test/panel-v121.test.js` 1 项、`test/v125-quick-dialog.test.js` 2 项、`test/v125-settings-menu.test.js` 1 项）；`npm run test:coverage` **97.36% 行 / 84.96% 分支 / 92.42% 函数**（门槛 90 / 80 / 85 通过）；`npm run check:client`、`npm run check:patch` 通过；全部 29 个配置项 `form.set` 字段名保持不变。
- **静态预览复核**：`npm run preview:ui` 生成预览（216.5 KB）覆盖轻浮层、共享 Combobox（悬浮列表）、后缀锁定、拆组策略卡、胶囊开关、6 档强度条、用量条、修复建议、折叠已解决卡、元数据叠放、步骤与调用轨迹单行列表、运行中工具卡、紧凑吸顶头与手风琴容器；本机 Google Chrome headless 在明暗双态 × **280 / 320 / 380 / 1024px** 检查三张编排面板：**零横向溢出**、页面 `scrollWidth == clientWidth`、**零控制台报错**与未处理异常；快捷弹窗与设置页 7 段强度条均完整落在 252px 列宽内（实测 `scrollWidth == clientWidth == 250`，默认段改用中英短标签，避免 `CLI 默认 / CLI default` 撑爆列宽）。
- **第一轮 agy 复核**：`FAIL`（5 major / 6 minor / 1 nit）。已全部修复：轻浮层 viewport clamp（左/右边缘 + 下方不足自动上翻，纯函数回归）、内嵌搜索清除按钮改名避免与结果行「清除筛选」链接冲突、窄栏调用指标改为可换行 pill 叠放、紧凑吸顶头只显示短闸门状态避免挤压三页签、强度条默认短标签并统一预览、矩阵表头对齐 252px 列、微流光只描圆角工具卡头、页签指示器归零偏移、reduced-motion / forced-colors 补齐、紧凑头滞回与隐藏 effort 下拉跳转/浮层外关/关闭态反馈、宽栏席位点击回归、以及补充 UI-28 交互 / 纯函数回归与预览 footer 静态化。修复后测试 537 项通过。
- **第二轮 agy 复核**：`PASS`，无 blocker / major；余下 3 个 minor / nit（forced-colors 开关轨道保留强制配色、persisted finding 徽标叠放不透明、无闸门紧凑占位使用中性色）也已一并修复并重跑全套验证。
- **运行态卡片补充优化（2026-12-29）**：按用户反馈收紧聊天流中 `agy_review` / `agy_consult` 执行中卡片：与审核结果卡共用同一套普通卡片样式（普通边框 + 左侧语义色带 + 常规头部 / meta / 计时 / 按钮），仅保留小绿点闪动；活动 / 步骤行保留在卡片下方独立两行 clamp，不再被运行效果包裹或覆盖步骤数；无会话时不渲染中止按钮，空操作区不渲染；`思考中` 保留在 meta 行，`role="status"` 落在非计时 meta 上。`test/client-bundle.test.js` UI-08 与 `test/ui-v126.test.js` 同步改为守卫「无自定义运行卡片表面 / 无状态胶囊 / 无活动栏，仅保留 live dot」；预览示例同步为 `agy_review` 思考中形态，测试 537 项通过、预览 212.5 KB，Chrome 明暗双态 × 280 / 320 / 380 / 1024px 仍零横向溢出、零控制台报错。首轮 agy 复核后已按用户最新要求回退额外装饰并重新复核。
- **下拉选择框悬浮（2026-12-29）**：共享 `ModelCombobox` 的候选项列表改为 `ReactDOM.createPortal` 挂到最近的 `[aria-modal="true"]` 容器（无模态时为 `document.body`），以 `position: fixed` 按输入行几何定位；纯函数 `modelListPosition` 统一计算宽度下限 180px、左右视口 clamp、下方空间不足时以 `bottom` 锚定紧贴输入框上方 4px，并把 `max-height` 限制在实际可用空间内（筛选后的短列表 / 空结果不会悬空或重叠输入框）。列表 `tabIndex=-1` 可接住滚动条焦点，input / list 的 blur 仅在焦点离开输入行与列表时提交；列表自身滚动不触发重定位，输入行滚出视口或裁剪容器时自动关闭；resize / capture scroll 监听在关闭时清理。列表补齐 `box-sizing` / 字体 / 紧凑密度 token，portal 时以 inline `min-width:0` 避免 `min-width:100%` 相对视口放大；空 catalog 时 `isOpen` 为 false，`aria-expanded` / `aria-controls` / 快捷键均按实际打开态输出。预览示例使用 `.agy-model-list-floating` 绝对定位（z-index 30、`min-width:100%`）覆盖下方内容并去重模型选项（三个不重复模型）；原生 `<select>`（强度回退）保持系统浮层。新增纯函数定位与行为回归（modal portal、上翻 bottom 锚定、短视口高度上限、焦点在列表、Escape 归还焦点、内部滚动忽略、监听器清理、滚出视口关闭），`npm test` **538 项通过**；Chrome 实测隐藏 / 显示预览列表时下一档位 `top` 位移为 **0**，预览 212.8 KB、明暗双态 × 280 / 320 / 380 / 1024px 零溢出零控制台错误。
- **步骤区卡片化与单行详情（2026-12-29 第二轮反馈）**：按用户最新要求回收第一轮的扁平化方案：步骤区恢复与其他区块一致的标准卡片画框；每行依次显示序号 `.agy-orch-step-index`、中性等宽胶囊角色徽章 `.agy-orch-step-role`（`DSH` / `agy`）、工具名、单行省略摘要、耗时与状态图标 `.agy-orch-step-state`（参考 `CallRow`：完成绿色 `✓`、失败红色 `✗`、运行中蓝色 `◌`、已取消 `–`），失败错误详情以语义色内联在摘要同一行（`·` 分隔）不换行；整行 `role="button"` 可点击或按 Enter / Space 展开 `.agy-orch-step-detail` 完整详情面板（完整工具名 `.agy-orch-step-detail-tool` + 完整 brief + 错误详情），普通步骤与失败步骤行为一致。`test/ui-v126.test.js` 与 `test/panel-v121.test.js` 同步改为守卫卡片 / 徽章 / 序号 / 勾叉状态图标 / 单行省略 / 点击展开契约，`npm test` **538 项通过**，`npm run check:client`、`npm run check:patch` 通过；预览更新为 216.5 KB，Chrome headless 明暗双态 × 1200 / 380 / 320 / 280px 实测步骤区卡片 `1px solid` 边框、`18px` 圆角、白 / 深色表面与 tint 阴影，步骤行单行不换行（高 22px、各子项中心线差值 0）、窄栏省略生效（380px 下失败摘要 `scrollWidth 309 > clientWidth 189`，280px 下截断进一步收紧），面板 `scrollWidth == clientWidth`、零控制台错误；截图见 `review/v1.2.6-qa/steps-{light,dark}-{1200,380,320,280}.png`、`review/v1.2.6-qa/steps-context-light-1200.png` 与 `review/v1.2.6-qa/steps-context-dark-380.png`。
- **调用轨迹单行化（2026-12-29 第三轮反馈）**：按用户要求让「agy 调用」参考「步骤」：每行显示序号 `.agy-orch-call-index`、层级胶囊徽章 `.agy-orch-call-tier`（保留 plan / review 的 info 语义色）、单行省略模型、`formatTokenBits` 生成的输入 / 命中缓存 / 输出 / 思考用量（`.agy-orch-call-metrics` 内联同一行并带完整 title，缓存命中绿色高亮，空间不足时省略而不是换行）、耗时与状态图标；行间以 `.agy-orch-call + .agy-orch-call` 的 `1px` `--agy-border-2` 细线分隔；仅失败（带 `error` 文本）的调用为 `role="button"`，点击或 Enter / Space 展开 `.agy-orch-call-detail`，详情只展示 `.agy-orch-call-error` 失败信息，成功 / 运行中调用不可点击。`test/ui-v126.test.js` / `test/panel-v121.test.js` / `test/agy-menu-narrow-v122.test.js` / `test/client-bundle.test.js` 同步守卫；`npm test` **538 项通过**，`check:client` / `check:patch` 通过；预览 216.5 KB；Chrome headless 明暗双态 × 1200/380/320/280px 实测：1200px 行内完整显示「输入 640 · 命中缓存 38% (400) · 输出 96 · 思考 32」与「输入 820 · 命中缓存 0% (0) · 输出 64」，调用行高 22px、中心线差 0、仅第 2/3 行有 1px 顶部分隔线；380px 模型 145>73、用量 275>139 省略生效且面板 `scrollWidth == clientWidth` 8/8；展开失败详情只含错误文本，零控制台异常；截图见 `review/v1.2.6-qa/steps-context-light-1200.png` 与 `review/v1.2.6-qa/steps-context-dark-380.png`。
- **边界**：未在真实 DSH 桌面宿主里逐项点击轻浮层 / 开关 / 分段条、未做真实宿主窄侧栏最终截图与明暗切换瞬间复核；这些由 hooks shim 渲染交互回归 + 真实样式表静态预览覆盖，已如实保留为未验证项。`release:check` 需干净提交，留待版本发布时随发布脚本执行。

### v1.3.0 — 结构拆分与契约测试（✅ 2026-12-29 已发布；v1.3.1 / v1.3.2 同日发布）

- **ENG-01 客户端拆分**：原 `client.js` 10,429 行为单工厂体；现拆为 13 个 `src/client/*` 模块（`ui`→`constants`→`dict`→`styles`→`formatters`→`api`→`store`→`snapshot-hub`→`settings`→`quick-dialog`→`tool-view`→`orchestration-panel`→`entry`）并由零依赖 `scripts/build-client.mjs` 生成 10,416 行 `client.js`。`scripts/sync-client-shared.mjs` 同步落点迁至 `src/client/formatters.js`；`check:client` 同时校验共享块与构建产物一致性。验证：`build-client.mjs --check`、`sync-client-shared.mjs --check`、`node --check client.js` 通过；`ui-preview.mjs` 输出 216.5 KB 且 SHA-256 与拆分前相同（`de493150…3662ee`）；关键客户端套件 **138/138** 通过，全量 **550/550** 通过。
- **ENG-02 规划端拆分**：`index.js` 4,484→213 行组合根，新增 `planner/{workspace,settings,consult,review,gate,delegation,tools,activation}.js` 8 模块（共 4,372 行）；保持 **47 个导出名**与 `name`/`inject`/`apply` 入口不变、`check-patch` 扫描的 `config.*` 字面量仍保留在 `index.js`，`package.json#files` 纳入 `planner`。验证：`test/planner-modules.test.js` 3/3、`test/index.test.js` 148/148、`pack-smoke` 解包导入通过；`npm run check:patch` 通过。
- **ENG-03 JSON Schema**：`repo-config.js` 导出 `REPO_CONFIG_SPEC` 作为运行时与 schema 的共同真相源；零依赖 `scripts/build-repo-schema.mjs` 生成 `schema/dsh-agy.schema.json`（draft-07，`additionalProperties:false`，`allowedRoots` 被 schema 拒绝、运行时仍警告丢弃）；`package.json` 增加 `./schema` 导出、`schema` 打包项与 `build:schema`/`check:schema`，CI、publish 工作流与 release 脚本执行 `check:schema`。验证：`test/repo-schema.test.js` 3/3、`repo-config.test.js`、`pack-smoke.test.js` 通过。
- **QA-05 agy 多版本契约**：新增随包发布的 `agy-contracts.js`（`1.5.17` / `1.5.28` / `1.6.4` help 能力快照 + `compareHelpCapabilities`），`runDoctor` 在原有探针内附加 `report.contract`，不增加进程与 prompt。新增 `test/fixtures/agy/{1.5.17,1.5.28,1.6.4}/`（manifest/help/stream/stderr，全部脱敏）与 `scripts/capture-agy-fixtures.mjs`（`--check` 离线校验、`--record-calls` 手动录制）；`test/agy-contract.test.js` 6/6 通过（stream chunks 1/7/37/整段回放、structured_output、续接 usage 净增量、stderr 分类、help 删 flag 漂移、doctor 契约）。**边界**：本机仅安装 `agy 1.6.4`，其 help/version 为真实采集；1.5.17 / 1.5.28 夹具由既有 1.5.x 观察样本归一化并在 manifest 标明 `derived-from-observed-1.5.x-samples`，待有对应二进制可重录；`test/` 按用户要求被 `.gitignore` 忽略且未跟踪，因此新测试与夹具仅本地存在，不随 Git 提交/远端 CI。
- **验证命令**：`npm test` **550 通过 / 0 失败**；`npm run check:client`、`npm run check:patch`、`npm run check:schema` 通过；`npm run test:coverage` 550 项通过（97.49% 行 / 85.44% 分支 / 92.42% 函数）。未在真实 DSH 桌面宿主中重跑激活/工具交互，由既有 `index.test.js` + `dsh-compat` + `pack-smoke` 离线守卫覆盖。
- **v1.3.1 补丁（2026-12-29 已发布）**：修复 `agy_review` 显式 `scope: "repo"` 且未传 `work` 被误拒；`wanted !== 'repo'` 才拦截空 diff，`work` 统一 trim 判空并同步 tail，显式 repo prompt 使用准确全仓审查首句，`git diff` 非零退出显式报错不静默回落；新增 4 项 `test/index.test.js` 回归，`npm test` **554 通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过。
- **v1.3.2 功能版（2026-12-29 已发布）**：质量闸门新增「按目录 / 按文件」切换（`gate.unresolved` 按 `finding.file` 聚合计数，可点击经宿主打开首个行号，无文件归入「未指定文件」，旧快照无 `gate.dirs` 自动回退文件视图）；新增 `MarkdownDocument` / 零依赖安全 Markdown 渲染器，计划正文与 `agy_consult` / `agy_review` 工具卡回答支持「预览 / Markdown」切换（默认预览，结构化评审折叠原始输出默认源文可切预览；原始 HTML 仅文本、过滤 `javascript:` 等危险链接，`file://` 复用宿主 opener 并吞异常）；子代理无条件隐藏并经 guard / 入口拒绝全部 `agy_*` 工具、不注入协作提示词、`turn-stopping` 用共享 `isSubagent` 判定，主任务闸门与委派预算不变；`screenshots` / `artifacts` 允许 `os.tmpdir()` 与 POSIX `/tmp`（realpath 去重）并补齐 finding 卡片间距。验证：`npm test` **567 通过 / 0 失败**（新增 Markdown 预览、质量闸门视图、子代理收口等回归），`check:client`（14 modules）/ `check:patch` / `check:schema` 通过；`agy_review` 对质量闸门视图与 Markdown 预览均 PASS；Chrome 预览宽屏与 360px 窄栏截图无溢出。

### v1.4.0 — 送审安全、官方权限引擎加固、大改动评审与多进程同步（✅ 2026-12-29 已发布）

- **范围**：`SEC-01`（送审前密钥检测与脱敏）、`SEC-02`（预检最小环境 / 头尾截断 / 仓库预检一次性确认）、`SEC-03`（`--sandbox` + 一次性 `--settings` + `permissions.deny` + 可配 Turbo + `extraArgs` 护栏）、`REV-01`（分片 map-reduce 与成本预估）、`REV-02`（测试 / 预检证据结构化）、`REV-07`（Prompt 尾部预算、裁剪后增量保真、Git 特殊路径 diff）、`REL-01`（跨进程状态锁与多窗口磁盘同步）、`OBS-01`（评审报告 Markdown / JSON 导出）。实现细节见 [DETAIL.md](../DETAIL.md)。
- **自动化**：`npm test` **645 项通过 / 0 失败**；新增 / 更新本地测试覆盖上述全部八项，包括根级集成：假 AWS / OpenAI / PEM / 仓库自定义规则脱敏与敏感文件省略、仓库预检未确认拦截 + 确认 + 最小环境 + TAP 结构化摘要、沙箱与 deny `--settings` argv、`extraArgs --mode auto` 启动前拒绝、160KB 八文件分片全量进入分片提示词与 reducer 去重、单 hunk 超预算分片 `partial` 标记进入 reducer 提示词、200KB evidence 尾部预算保留评分规则、含 ` b/` 与中文路径的 diff 保真 + `ignoreGlobs` 精确跳过。`npm run test:coverage` 645 项通过（**96.71% 行 / 84.54% 分支 / 92.59% 函数**，门槛 90 / 80 / 85 通过）。
- **静态与构建检查**：`npm run check:client`（15 modules，包含 `report-export`；共享块同步且 `client.js` 由 `scripts/build-client.mjs` 生成）、`npm run check:patch`、`npm run check:schema` 均通过；`schema/dsh-agy.schema.json` 已加入 `redactionPatterns`；插件页新增配置项与字典已在 `client.js` 中重建。
- **静态视觉复核**：`npm run preview:ui` 重新生成预览，包含待确认仓库预检卡片、评审区预检证据 / 脱敏计数 / 分片判定 / Markdown / JSON 导出按钮及工具卡导出按钮；本机 Chrome headless 截图 `review/ui-preview/v140-preview.png`、`review-v140.png`、`gate-v140.png`（`review/` 为本地预览目录，不随包发布），目视检查 1360px 全页与 800px 聚焦卡片无横向溢出、新按钮与分片行正常换行、待确认预检块与主控制行层次清晰。
- **质量门检查**：`agy_review`（`scope: repo`，`xhigh`）首轮发现 1 项 major（`resolveLargeDiffMode` 未读取 `agyModeDefaults` 且 `createReader` 未发布 `.largeDiffMode()`）及 4 项 minor / 1 项 nit，已全部修复并补回归；复审 `PASS with notes`，仅余 1 项 minor（分片 worker 未把单 hunk 裁剪的 `chunk.partial` 传给 reducer），随后在成功 / 异常两个返回对象补 `partial: true`、新增根集成回归（单 hunk 超预算 -> reducer 提示词包含 `PARTIAL:`），最终 `agy_review` 结论 **`PASS`**（无剩余问题）。
- **边界**：本轮未在真实 DSH 桌面宿主中逐项点击新按钮 / 新策略开关，交互由 hooks shim 客户端回归与静态预览覆盖；未执行真实 `agy` 二进制调用（全部通过 mock spawn 与真实临时 Git 仓库验证）；版本号更新为 `1.4.0`，提交由 `scripts/release.sh` 推送 `main`、打 `v1.4.0` tag、经 GitHub Actions OIDC 发布 npm 并创建 GitHub Release；`test/` 按 `.gitignore` 保持本地未跟踪。

### v1.5.0 — 评审闭环、计划驱动与交互体验（✅ 2026-12-30 已发布）

- **范围**：`REV-03` ~ `REV-06`、`REV-08`、`UX-02`、`UX-05`、`UX-06`。实现细节见 [DETAIL.md](../DETAIL.md)。
- **自动化**：`npm test` **683 项通过 / 0 失败**（6 个新增本地 v150 测试文件 + 评审修复回归文件 `test/v150-review-regressions.test.js` 3 项 + 更新的契约测试；测试目录按 `.gitignore` 保持本地未跟踪）；`npm run test:coverage` 683 项通过（**96.56% 行 / 83.02% 分支 / 93.73% 函数**，门槛 90 / 80 / 85 通过）；`npm run check:client`（15 modules，共享块同步且 `client.js` 由 `scripts/build-client.mjs` 生成）、`npm run check:patch`、`npm run check:schema` 均通过；`npm pack --dry-run` 产物 39 files / `1.5.0`，包含 `review-profiles.js`，`docs/rubrics/` 不随包发布。
- **静态视觉复核**：`npm run preview:ui` 生成 241.9 KB 预览（新增 v1.5.0 误报确认、profile 徽标、第二意见摘要 / 调用行、验收标准、已撤回、结构化计划与「同步到待办」样例）；本机 Google Chrome headless 以真实 `GLOBAL_STYLE` 渲染 `review/v150-qa/preview-{light,dark}.png`、`panel-conclusion-{light,dark}.png` 与 `panel-process-dark.png`。探测结果：1440px 明暗两态页面 `scrollWidth == clientWidth == 1440`、三张面板 419/419 零溢出、零控制台错误；`.agy-orch-profile-badge` / `.agy-orch-withdrawn` / `.agy-orch-acceptance` / `.agy-orch-false-positives` / `.agy-orch-plan-steps` / `.agy-orch-call-tier[data-tier="second-opinion"]` 均渲染；窄窗探测 `scrollWidth == clientWidth == 500` 零溢出（`review/` 为本地忽略目录，截图不随包发布）。
- **边界**：未在真实 DSH 桌面宿主里逐项点击新控件（交互由 hooks shim 客户端回归与静态预览覆盖）；未执行真实 `agy` 二进制调用（全部通过 mock spawn 与真实临时 Git 仓库验证）；版本号更新为 `1.5.0`，提交由 `scripts/release.sh` 推送 `main`、打 `v1.5.0` tag、经 GitHub Actions OIDC 发布 npm 并创建 GitHub Release；`test/` 按 `.gitignore` 保持本地未跟踪。
- **质量门检查**：首轮 `agy_review`（`scope: repo`）**FAIL**（3 major / 3 minor）：修复结构化计划 `value.text` 返回渲染文本、分片评审 reducer 的 `acceptance`/`disputes` 转发（避免 unmet 验收与撤回裁决被丢弃）、客户端 `runAction` 错误传播（防止 `adopt-rubric` / `sync-plan-todos` 失败时假成功）；同时处理跨会话误报/同步状态泄漏、申诉理由脱敏与 `disputedFindings` 有界化、rubric 采用定位仓库根并记录 `adoptedAt`。新增 3 项回归并复跑全套后，复审 `agy_review`（`scope: repo`）**PASS**，无遗留 major / minor。

### v1.5.1 — agy_review 瘦身：移除分片评审与第二意见（✅ 2026-12-30 已发布）

- **范围**：彻底移除 `planner/chunked-review.js` 与分片 map-reduce / 成本预估逻辑；移除 `secondOpinion` / `secondOpinionModel`、`SECOND_OPINION_SCHEMA`、高风险第二意见调用及客户端设置项；`largeDiffMode` 默认 `'repo'`（仅 `'repo'` / `'strict'`，旧 `'chunked'` 静默回落），`diffMaxBytes` 默认 `160000`。`repo` 模式下 diff 超预算或发生裁剪时自动改为单次 `scope: "repo"` 评审，保留完整变更文件清单（含已提交与未跟踪文件）、`git diff --stat`（含无 HEAD 的 staged+unstaged 回补）、commits、SEC-01 脱敏与敏感文件告警及全部上下文，结果 / footer / reviewMeta / 历史记录带 `autoSwitch`，pass 不标 `partial` 并正常开闸推进基线；`strict` 保留 `V1.1.1-FIX-05` 裁剪与 `PARTIAL REVIEW` 锁门。
- **自动化**：`npm test` **686 项通过 / 0 失败**（新增 `test/review-slimming.test.js` 9 项回归，覆盖默认 repo + 160KB、旧 chunked 回落、超预算单次 repo pass 并推进基线、完整性上下文与 acceptance/disputes、strict partial 锁门、无 HEAD stat、commits SEC-01 脱敏、历史 chunks/secondOpinion 宽容读取）；`npm run check:client`（15 modules）、`npm run check:patch`、`npm run check:schema` 均通过；`git diff --stat` 显示受控文件净减 1425 行（核心生产代码净减 1248 行，`planner/chunked-review.js` 删除 733 行）。
- **边界**：`test/` 按 `.gitignore` 保持本地未跟踪；历史发版文档 [development.md](./development-history.md) / 本节旧版本条目保留原样，仅追加 v1.5.1 记录。版本号更新为 `1.5.1`，提交由 `scripts/release.sh` 推送 `main`、打 `v1.5.1` tag、经 GitHub Actions OIDC 发布 npm 并创建 GitHub Release。

### v1.6.0 — 官方共享服务、只读 Agent、账户额度与可观测性（✅ 2026-12-30 已发布）

- **范围**：`PERF-01`（第一阶段 `serverMode` 共享本地 server 附着与安全回退；第二阶段常驻 `--input-format stream-json` 暂缓）、`PERF-02`（`planAgent` / `reviewAgent` 自定义只读 Agent 透传、回退与白名单模板）、`PERF-03`（`agy usage --json` 账户额度，个人 / Workspace 语义与购买链接过滤）、`PERF-04`（`agy conversations list` 与仅插件记录 ID 的 clean/compact）、`PERF-05`（编排快照轮询缓存）、`OBS-02`（30 天质量趋势）、`OBS-03`（独立持久化编排历史）。实现细节见 [DETAIL.md](../DETAIL.md)。
- **自动化**：`npm test` **717 项通过 / 0 失败**（新增 `test/v160-perf.test.js`、`test/v160-observability.test.js`、`test/v160-account.test.js`，更新 config/runtime/http/UI/store/compat 契约）；`npm run check:client`（15 modules）、`npm run check:patch`、`npm run check:schema` 均通过。PERF-05 基准（1200 事件、40 次无变化轮询）：首次投影 ~20ms，缓存轮询均值 ~2.3–2.5ms，期间 `projections` / `serializations` / `digests` 均保持 1，事件读取保持 1。
- **本机 CLI 实测**：`agy 1.6.5` 的 `agy usage --json` 返回 `command.data.groups[].buckets[]`（weekly / 5h、remaining_fraction、reset_time），`agy conversations list --limit 5` 输出 `Saved conversations: 447 (total 579.2 MB)` 表头与 ID/SIZE/MODIFIED/STATUS/TITLE 行，`agy agents` 列出 `dsh-diff-reviewer` 与 `dsh-readonly-planner`；`agy conversations clean --help` / `compact --help` 确认支持 `[id...]` 与 `--yes`。
- **安全与合规**：`serverMode` / agent 回退只影响当前 `runAgy` 调用且不重复记账；`extraArgs` 拒绝 `--agent` / `--server` / `--no-server`；只读模板不含写文件/执行/浏览器工具，导出仅在用户点击后写入目标仓库 `.agents/agents/`，绝不静默写用户 home；Workspace 额度不套用消费级 5 小时倒计时，不展示 `one.google.com/ai/credits` 或 `/credits`；会话清理只传状态文件记录过的 conversation ID，请求中的其他 ID 会被过滤。
- **边界**：PERF-01 第二阶段常驻 `--input-format stream-json` NDJSON 进程未启用（输入协议尚无现有夹具定义）；`test/` 按 `.gitignore` 保持本地未跟踪；版本号更新为 `1.6.0`，提交由 `scripts/release.sh` 推送 `main`、打 `v1.6.0` tag、经 GitHub Actions OIDC 发布 npm 并创建 GitHub Release。

### v1.7.0 — 团队化与合规 CI 闸门（✅ 2026-12-30 已发布）

- **范围**：`ECO-01` Headless CLI（个人 hook / 合规 API 计费 CI 双轨）、`ECO-02` Monorepo 分包策略继承、`ECO-03` 可选 `--project` / `--remote-agent`、`ECO-04` 英文文档、`UX-03` 编排快照 SSE 推送、`UX-04` 桌面通知。实现细节见 [DETAIL.md](../DETAIL.md) 与 [DETAIL.en.md](../DETAIL.en.md)。
- **自动化**：`npm test` **771 项通过 / 0 失败**；新增/更新本地回归：`test/eco01-headless.test.js` 15 项、`test/eco02-monorepo.test.js` 8 项、`test/eco03-runtime.test.js` 8 项、`test/eco03-client.test.js` 2 项、`test/ux03-sse.test.js` 5 项、`test/ux03-client.test.js` 5 项、`test/ux04-notifications.test.js` 9 项、`test/eco04-english-docs.test.js` 2 项；`test/dsh-compat.test.js` 随包 JS 源文件清单从 32 更新为 34（新增 `headless-review.js` / `review-core.js`），`test/config-load.test.js` 增补四个新配置字段断言；`npm run test:coverage` 771 项通过，**95.97% 行 / 83.20% 分支 / 92.86% 函数**（门槛 90 / 80 / 85）。
- **静态与打包检查**：`npm run check:client`（15 modules）、`npm run check:patch`、`npm run check:schema` 通过；`npm pack --dry-run` 为 49 files、压缩包 473,049 bytes / 解包 1,815,958 bytes，包含 `bin/dsh-agy`、`headless-review.js`、`review-core.js`、`README.en.md`，不包含 `docs/` 与 `test/`。
- **文档同步**：新增独立 [README.en.md](../../README.en.md) 与 [DETAIL.en.md](../DETAIL.en.md) 并双向链接；`README.md` 顶部提供 npm 页面可点击的绝对 GitHub 英文入口；`docs/development.md` 对应 v1.7.0 条目全部勾选并记录实现证据。
- **边界（未实测项）**：自动化全部使用临时 Git 仓库、假 `agy` 可执行文件与 fake EventSource / Notification / document，未触发真实出网或计费调用；未在真实 GitHub Actions 中上传 SARIF（仅验证 SARIF 2.1.0 结构、driver/rules/results/level/位置/指纹与 GitHub workflow command 转义）；未真实消耗 API 额度（仅验证凭据存在性检测、`--settings '{"modelProvider":"gemini"}'` 与缺少凭据/显式 local 的拒绝护栏）；SSE 由本地 handler / HTTP 与 fake EventSource 单测验证，未在真实 DSH 桌面宿主中长时间断网/代理观测；桌面通知未在真实系统权限弹窗中点击，且依赖至少一个可见快照订阅者（如编排面板或运行中工具卡）；headless CLI 尚未专门处理 Windows `.cmd` / `.bat` shim。
- **发布**：版本号更新为 `1.7.0`，提交由 `scripts/release.sh` 推送 `main`、打 `v1.7.0` tag、经 GitHub Actions OIDC 发布 npm 并创建 GitHub Release。

### v1.8.0 — 计划驱动 DAG 编排与兼容层清理（✅ 2026-12-30 已发布）

- **范围**：`ORC-01` 计划驱动子任务 DAG 编排（结构化计划依赖/范围、并行子代理派发、分段评审、集成评审与面板 DAG 视图）、`ENG-04` 兼容层清理（旧字段/旧导出/legacy preset 移除与一次性迁移提示）。实现细节见 [DETAIL.md](../DETAIL.md) 与 [DETAIL.en.md](../DETAIL.en.md)。
- **自动化**：`npm test` **788 项通过 / 0 失败**；新增 `test/v180-orc01.test.js` 11 项（DAG 拓扑/错误、计划字段、快照派生、成本比、分段过滤、并行调度/阻塞/预算、HTTP `start-dag`）与 `test/v180-eng04.test.js` 7 项（旧导出/旧字段/legacy preset 移除、迁移检测与一次性提示、正常激活不回归），`test/client-bundle.test.js` 新增 DAG 面板渲染回归 1 项，并更新既有契约/兼容测试；`npm run test:coverage` 788 项通过，**95.89% 行 / 83.41% 分支 / 91.92% 函数**（门槛 90 / 80 / 85）。
- **静态与打包检查**：`npm run check:client`（15 modules）、`npm run check:patch`、`npm run check:schema` 通过；`npm pack --dry-run` 为 51 files、压缩包 490,453 bytes / 解包 1,888,583 bytes，包含 `planner/dag.js` 与 `planner/dag-runtime.js`；版本号更新为 `1.8.0`。
- **文档同步**：`README.md` / `README.en.md`、`docs/DETAIL.md` / `docs/DETAIL.en.md` 移除 legacy preset 兼容说明并补充 ORC-01 / ENG-04；`docs/development.md` 的 v1.8.0 条目全部勾选并记录实现证据。
- **边界（未实测项）**：DAG 运行时通过模拟 `subagents` / `review` / 会话上下文单测验证，未在真实 DSH 桌面会话中派发真实模型子代理；DAG 状态保存在内存编排记录，重启后只能由结构化计划重新派生 ready 视图；成本比按「节点 + 集成评审」串行基线计算，超过 1.2x 仅告警不阻断；未真实运行 `scripts/smoke-dsh04`（仅语法与契约更新）；旧 `largeDiffMode='chunked'` 会被 Config schema 拒绝，原始旧配置在 `mountConfig` / doctor / config payload 中仍可看到 `migration` 摘要。
- **发布**：版本号更新为 `1.8.0`，提交由 `scripts/release.sh` 推送 `main`、打 `v1.8.0` tag、经 GitHub Actions OIDC 发布 npm 并创建 GitHub Release。

## 未验证

- ~~一次完整的真实对话：用户作答 → `agy_consult` 出方案 → DSH 实现 → `agy_review` → 修复 → 汇报，由真实模型驱动而非测试替身。~~（已于 v1.1.2 QA-02 在 DSH `0.4.0-alpha.1` + `agy 1.6.4` 实机完成，见上节「1.1.2 真机基线」）
- `agents.list()` 不可用的 Host 下的审核闸门：此时后代计数报 0，`maxChildren` 无法经该路径被超出。深度上限与 `allow` 开关仍然生效。
- 除 `1.5.17` / `1.5.18` / `1.5.28` / `1.6.4` 之外的 `agy` 版本上的行为。
- 裁剪 `agy` 自带的工具集。它每次调用带 60 个工具（其中 16 个是浏览器自动化），编程任务一个都用不上；`agy 1.6.x` 已提供 `--agent` 与 `--settings` 能力（已由 `UX-07` 探测），具体裁剪方案留至 `v1.6.0 PERF-02`。
- 并发的 `agy` 调用是否共享提示词缓存。三次并行调用各自报了约 8.7k 缓存 token，但那只是一次观察，不是规律。
- 真实双机远程配对与反向代理下的非 owner Peer 鉴权（本机仅实测了无 cookie 401、owner cookie 200、跨站 POST 403，非 owner Peer 403 由 `test/compliance.test.js` 路由级单测守卫）。
- Windows / Linux 实机运行与 GitHub Actions 三平台 CI 首次触发（本机仅验证 macOS arm64）。

## 发布之后

包在首次推送前从 `@local/dsh-agy-mode` 改名为 `dsh-agy-mode`，这样 README 里的安装行（`github:fuyu1993/dsh-agy-mode`）与插件管理器创建的行名一致。第二个提交把 `./package.json` 加进了 `exports`，因为按子路径读 manifest 的工具否则会以 `ERR_PACKAGE_PATH_NOT_EXPORTED` 失败。
