# 优化与功能拓展清单 / Optimization & Extension Checklist

> 基线版本：`v0.8.0`（`83308f8`）  
> 整理日期：2026-12-11  
> 定位：记录当前代码审查发现的具体缺陷、安全与交互细节、潜在功能拓展方向及工程清理项，作为后续 `v0.8.1` / `v0.9.0` 迭代的追踪清单。
>
> **v0.8.1 状态**：P0 与 P1（`FIX-01` ~ `FIX-17`）已全部实施，`node --test` 回归用例同步补齐（共 140 项）。P2 与工程清理项仍待 `v0.8.x`。

## 总览与建议排期

- **v0.8.1（修复与加固收口）**：优先完成 P0、P1 全部缺陷修复（`FIX-01` ~ `FIX-17`），顺带补齐对应 `node --test` 回归用例。
- **v0.8.x（体验打磨与清理）**：处理 P2 细节项（`FIX-18` ~ `FIX-26`）与工程清理（`CHORE-01` ~ `CHORE-04`）。
- **v0.9.0（核心能力跃升）**：优先落地编排面板轻控制（`FEAT-01`）、轻量实时进度与按变更刷新（`FEAT-02`）、评审前本地预检（`FEAT-03`）。
- **Backlog（按需推进）**：仓库级配置与档位预设（`FEAT-04`）、CLI 能力联动与诊断（`FEAT-05`）、任务态落盘恢复（`FEAT-06`）、增量续审 / 分级审查 / 成本护栏 / 版本对比（`FEAT-07` ~ `FEAT-10`）。

---

## 一、 缺陷修复与加固清单

### P0 — 正确性与安全边界

- [x] **FIX-01：`agy_consult` 在 `agy` 直接回复 JSON 时返回空文本**
  - 位置：[stream-parser.js](../stream-parser.js#L163-L173)、[index.js](../index.js#L1580-L1600)、[index.js](../index.js#L1658-L1664)
  - 现象：`normaliseResult` 遇到 `{` 开头且合法的 JSON `response` 时，会无条件移入 `structured` 并清空 `response = ''`。未传 `schema` 的 `stream-json` 调用中 `raw` 也为 `''`，导致 `finishFromResult` 不报错但最终返回 `{ text: '' }`，且 `plan` 不会被记录。
  - 方案：仅在调用方期望结构化输出（`schema !== undefined`）时解包 `response`，或解包时保留原始 `response` 文本。
  - 验收：无 `schema` 的 `agy_consult` 在 `stream-json` 模式下收到 `{"ok":true}` 时，完整返回该文本。

- [x] **FIX-02：`stream-parser.js` 未捕获 `init` 事件的 `conversation_id`**
  - 位置：[stream-parser.js](../stream-parser.js#L55-L63)、[stream-parser.js](../stream-parser.js#L152)
  - 现象：注释声明 `fallbackConversation` 来自 `init` 事件，但 `handleEvent` 未处理 `object.event === 'init'`，仅读取 `result` 行自身的 `conversation_id`。
  - 方案：在 `createStreamParser` 内保存首个 `init` 事件携带的 `conversation_id`，并在收到 `result` 时作为兜底传入 `normaliseResult`。
  - 验收：`init` 有 `conversation_id` 而 `result` 省略时，解析结果仍能保留 `conversationId`。

- [x] **FIX-03：默认 Git 配置下中文 / 非 ASCII 文件名漏进 diff 与指纹**
  - 位置：[index.js](../index.js#L613)、[index.js](../index.js#L1215)、[agy-git.js](../agy-git.js#L101-L107)
  - 现象：`git status --porcelain -uall` 未传 `-c core.quotepath=false`，且 `unquoteGitPath` 仅反转义 `[\\"tnr]`，未解码 Git 的八进制 UTF-8 转义（如 `\344\270\255`）。在默认 `core.quotepath=true` 下，中文路径在 `lstat` 时找不到文件并被跳过。
  - 方案：为相关 `git status` / `git diff` 调用加上 `-c core.quotepath=false`，同时在 `unquoteGitPath` 中按字节解码连续 `\\[0-7]{3}` 八进制 UTF-8 序列。
  - 验收：新建或修改含中文与空格的路径时，指纹采样和 `agy_review` diff 均能完整读取。

- [x] **FIX-04：`resolveExecutable` 抛错导致编排面板调用永久 `running`**
  - 位置：[index.js](../index.js#L1349-L1365)、[index.js](../index.js#L1397-L1610)
  - 现象：`beginCall` 在 `await ctx.subprocess.resolveExecutable(...)` 之前调用，但调用 `finishCall({ ok: false, ... })` 的 `.catch(...)` 仅挂在 `withRootLock(...)` 上。若 `agy` 不在 `PATH` 或在此处被中断，面板会残留永久转圈的记录。
  - 方案：将 `resolveExecutable` 及控制器初始化包入同一个 `try/catch`（或推迟到错误兜底作用域内），确保任一失败路径都会调用一次 `finishCall`。
  - 验收：`resolveExecutable` reject 后，该调用状态转为 `error` 且 `live.status` 恢复 `idle`。

- [x] **FIX-05：`config-http.js` 缺失 `connection` 且无 `remoteAddress` 时 fail-open**
  - 位置：[config-http.js](../config-http.js#L68-L73)
  - 现象：当 `connection` 服务不存在且 `req?.socket?.remoteAddress` 为 `undefined` 时，`rejectionFor` 直接返回 `undefined` 放行，与注释中「仅允许 loopback」的安全契约相反。
  - 方案：将 `typeof remote !== 'string'` 改为返回 `403`（测试双对象补齐 loopback `remoteAddress`）。
  - 验收：无 `connection` 且无 `remoteAddress` 的请求收到 `403`。

- [x] **FIX-06：`sameOrigin` 在 `Origin` 省略默认端口时未校验 `Host` 端口**
  - 位置：[config-http.js](../config-http.js#L108-L109)
  - 现象：当 `Origin` 为 `http://127.0.0.1`（`parsed.port === ''`）时，代码直接剥离 `Host` 尾部端口，导致 `127.0.0.1:80` 可以跨端口向 `127.0.0.1:8080` 发起 `POST`（同主机跨端口的 `Sec-Fetch-Site` 为 `same-site`，不会被 L91 拦截）。
  - 方案：按协议为 `Origin` 和 `Host` 补全默认端口（`http` → `80`，`https` → `443`）后再精确比对 `hostname:port`（兼容 IPv6 `[::1]:port`）。
  - 验收：`http://127.0.0.1` 访问 `Host: 127.0.0.1:8080` 时返回 `403`；同主机同端口（含显式 `:80` / `:443`）正常通过。

### P1 — 状态一致性与核心体验

- [x] **FIX-07：瞬时错误、限流或未登录时误删健康会话且重试策略过激**
  - 位置：[index.js](../index.js#L204-L206)、[index.js](../index.js#L1488-L1512)
  - 现象：
    1. `resume !== undefined` 的清理与冷重试分支排在 `authHint` 和 `transientHint` 之前，遇到一次未登录报错或 429/503 就会丢弃健康会话，导致后续被迫冷启动。
    2. `transientHint` 将 `entitlement`（权限/资格异常）和 `rate.?limit`（限流）一并视作瞬时错误并在 `400ms` 后立即重试，不仅无效，还容易在触发限流时产生额外撞频请求。
  - 方案：先判断 `authHint` 与 `entitlement`（保留会话并快速失败，不重试）；对 `rate.?limit` 默认快速失败提示冷却（或显著拉长退避而非 `400ms` 重试）；仅对真正的网关瞬时错误（如 502/503/504、overloaded、temporarily unavailable）保留 `resume` 重试；确认属于不可恢复的续接失败后再清掉 `resume` 冷重试一次。
  - 验收：续接会话遭遇 503 并重试成功时沿用原 `conversation_id`；遭遇 `not logged into Antigravity` / `entitlement` / `rate limit` 时不会丢弃会话也不会在 `400ms` 内盲目重打。

- [x] **FIX-08：`cwd` 规范化不一致影响 symlink 目录**
  - 位置：[agy-git.js](../agy-git.js#L276)、[agy-git.js](../agy-git.js#L318-L322)、[index.js](../index.js#L1339-L1341)、[index.js](../index.js#L1463)
  - 现象：
    1. `collectUntrackedDiffs` 以 `resolve(cwd)` 作为基准，与 `realpath(absPath)` 比对时，若 `cwd` 本身含软链（如 macOS `/tmp/...`），正常文件会被误判为 `(symlink)` 跳过。
    2. `runAgy` 在 `args.cwd === undefined` 时未做 `canonicalCwd`，与显式传入软链路径（经 `assertAllowedCwd` 规范化）混用会导致 `known.cwd === cwd` 失配。
  - 方案：`collectUntrackedDiffs` 改用 `const realRoot = await realpath(cwd)` 并校验 `real === resolve(realRoot, relPath)`；`runAgy` 比较与存储会话 `cwd` 时统一使用 `canonicalCwd`。
  - 验收：经 `/tmp/...` 软链路径直接调用 `collectUntrackedDiffs` 不会误判普通文件；混用显式/隐式 `cwd` 仍正常复用会话。

- [x] **FIX-09：`stdin` 首次回退 `argv` 时可能截断 `agy_review` 尾部判定规则**
  - 位置：[index.js](../index.js#L1848-L1849)、[index.js](../index.js#L1363)
  - 现象：首次评审按 `stdinPromptLimit` 预算 diff，若旧版 CLI 触发回退改用 `--print` argv，`argvBoundedPrompt` 会从末尾裁剪，优先丢掉 `requirements`、`evidence` 与 rubric。
  - 方案：给 `runAgy` 支持可选的 `buildPrompt(limit)` 回调（或单独传入 `argvPrompt`），在从 `stdin` 回退到 `argv` 时按 `argvPromptLimit` 重新裁剪 diff 段并保留尾部 rubric。
  - 验收：模拟超大 diff + 旧版 CLI 拒绝 `stdin` 回退 `argv` 时，最终传参尾部仍完整保留评审规则与证据段。

- [x] **FIX-10：质量闸门的「审核中（`reviewing`）」状态未实时同步**
  - 位置：[index.js](../index.js#L1005-L1014)、[index.js](../index.js#L1057)
  - 现象：`entryGate.reviews += 1` 后未立即调用 `syncOrchestration(rootId)`，`finally` 异常退出时也未重新同步，导致评审进行期间面板几乎不会显示 `审核中`。
  - 方案：在 `entryGate.reviews += 1` 后立即 `syncOrchestration(rootId)`；在 `finally` 中若 `next()` 抛错或 `isError === true`，递减后再同步一次。
  - 验收：`agy_review` 执行期间轮询快照得到 `gate.state === 'reviewing'`，异常退出后恢复原状态。

- [x] **FIX-11：新任务被误标「来自会话日志」**
  - 位置：[orchestration-snapshot.js](../orchestration-snapshot.js#L648-L652)、[client.js](../client.js#L1802-L1803)
  - 现象：`gate` 回退到 `gateFromEvents` 后，即使返回 `undefined`，仍无条件赋了 `derived.gate = true`（缺少 `gate !== undefined` 判断），致使新会话顶部显示 `来自会话日志`。
  - 方案：改为 `derived.gate = gate !== undefined`。
  - 验收：空白或无变更/评审事件的新会话中 `derived.gate === false`。

- [x] **FIX-12：排队中的调用被取消时会把 `live.status` 误置为 `idle`**
  - 位置：[orchestration-store.js](../orchestration-store.js#L270-L290)
  - 现象：`call-1` 正在运行时 `call-2` 入队，`beginCall` 将 `live.callId` 覆盖为 `call-2`；若 `call-2` 先结束/被中止，`endCall` 只判断 `live.callId === callId`，从而把正在运行的任务标成 `idle`。
  - 方案：`endCall` 后从 `calls` 末尾查找是否仍有 `state === 'running'` 的调用；若有则将 `live` 指回该调用，否则再切为 `idle`。
  - 验收：`call-1` 未结束时取消 `call-2`，`record.live.status` 仍为 `'running'` 且 `callId === call-1`。

- [x] **FIX-13：评审历史未写入耗时（`ms`）与 `tokens`**
  - 位置：[index.js](../index.js#L1924-L1935)、[orchestration-store.js](../orchestration-store.js#L314)、[orchestration-store.js](../orchestration-store.js#L331-L332)、[client.js](../client.js#L1598)
  - 现象：存储层与面板渲染层均已预留 `ms` / `tokens`，但 `agy_review` 调用 `recordReview` 时未传入。
  - 方案：让 `runAgy` 返回本次调用耗时 `durationMs` 及 `tokenSummary(result.usage)`，并在 `recordReview` 中一并写入。
  - 验收：编排面板评审卡片头部正常显示单轮耗时。

- [x] **FIX-14：`config-runtime.js` 共享 `disposed` 标志在子 effect 重载时误锁配置写入**
  - 位置：[config-runtime.js](../config-runtime.js#L113-L130)、[config-runtime.js](../config-runtime.js#L262-L272)
  - 现象：`track()` 让 `model-probe` 和可选 `webServer` 路由共用同一个外层 `disposed = true`。一旦 `webServer` 重载卸载路由 effect，整个配置行的 `publishPatch` 将永久返回 `false`。
  - 方案：仅在 `mountConfig` 根上下文注册一个独立的生命周期 effect 维护 `disposed` 与 `inflight` 中止，其余 `track()` 只负责各自的清理函数。
  - 验收：模拟 `webServer` effect 卸载重挂后，`publishPatch` 仍可正常保存配置。

- [x] **FIX-15：`probeModels` 硬编码 `'agy'`，忽略自定义 `command`**
  - 位置：[config-runtime.js](../config-runtime.js#L205)
  - 现象：Host 层 `probeModels` 直接解析 `'agy'`，若用户在 `agy-planner` 中配置了自定义可执行文件路径（如绝对路径），插件页与快捷配置无法列出模型。
  - 方案：将 `command` 同步暴露或允许在 `agy-planner-config` 配置（作为可选覆盖），`probeModels` 与 `index.js` 共用同一解析来源。
  - 验收：非 `PATH` 下的 `agy` 在配置自定义路径后，插件页「重新读取本机模型」成功返回列表。

- [x] **FIX-16：首页/空白会话通过 `/agy` 打开完整快捷配置弹窗无响应**
  - 位置：[client.js](../client.js#L2346-L2352)、[client.js](../client.js#L1096)、[client.js](../client.js#L2224)、[client.js](../client.js#L2240)
  - 现象：`/agy` 选中 `__open_dialog__` 时固定传 `hostId = header:${sid}`（无 `sid` 时传 `undefined` 回退匹配从未挂载的 `'sidebar-global'`）；首页/空白态仅挂载了 `hero:${sid}`，导致没有任何 `QuickConfigDialogHost` 认领渲染。
  - 方案：改为由当前已挂载的 host 集合维护注册表（优先匹配当前 `sessionId` 对应的 `header` / `hero` / `orchestration` 宿主，任选其一渲染），或改为单实例全局 portal。
  - 验收：在首页空白会话、普通会话和无 `sessionId` 场景下执行 `/agy` → 打开完整快捷配置，弹窗均能正常弹出。

- [x] **FIX-17：编排面板切会话后 `selectedRound` 与 `closedRef` 未重置**
  - 位置：[client.js](../client.js#L1795-L1798)、[client.js](../client.js#L2035)、[client.js](../client.js#L2044-L2050)
  - 现象：
    1. 从多轮评审任务切换到少轮评审任务时，`selectedRound` 越界导致 `history[index]` 为 `undefined`，评审区块消失。
    2. 复用的 `OrchestrationPage` 切到非 `agy` 会话关闭一次后，因 `closedRef.current` 未随 `sessionId` 重置，再次切换不会自动关闭。
  - 方案：在 `sessionId` 变化时重置 `selectedRound = undefined` 与 `closedRef.current = false`，并对 `index` 做 `Math.min(Math.max(0, rawIndex), history.length - 1)` 钳制。
  - 验收：在 3 轮任务选中 `#2` 后切到 1 轮任务，正常展示 `#1`；多次在 `agy` 与非 `agy` 会话间切换仍能自动关闭面板。

### P2 — 准确性、轮询效率与交互细节

- [ ] **FIX-18：插件页切换聚焦档位时模型标签高亮未更新**
  - 位置：[client.js](../client.js#L459)、[client.js](../client.js#L504)、[client.js](../client.js#L593)
  - 现象：`focusedTier` 存放在 `useRef('plan')`，输入框 `onFocus` 不会触发重渲染，下方 `.agy-chip-on` 高亮停留在旧档位。
  - 方案：将 `focusedTier` 改为 `useState('plan')`。

- [ ] **FIX-19：编排面板区分「会话不存在 404」与「旧 Host 缺少路由 404」**
  - 位置：[client.js](../client.js#L1965-L1971)
  - 现象：任何 HTTP 404 都会进入空态并静默重试，导致旧版 Host 未注册 `/api/agy-mode/orchestration` 时无法展示 `orchUnavailable` 重启提示。
  - 方案：仅当响应为 JSON 且 `body?.error === 'session not found'` 时视作未建档空态；其余 404 按 `unavailable` 处理。

- [ ] **FIX-20：窗口隐藏（后台/最小化）时暂停编排面板轮询**
  - 位置：[client.js](../client.js#L1985-L1994)
  - 现象：目前仅在侧边栏 `visible === false` 时停轮询，Electron/浏览器窗口最小化（`document.visibilityState === 'hidden'`）时仍按 2s/6s 持续发请求，且缺少 `AbortController` 取消在途 `fetch`。
  - 方案：`visibilitychange` 变为 `hidden` 时取消定时器与在途请求，回到 `visible` 时立即拉取一次。

- [ ] **FIX-21：编排面板补充展示 `cached` 命中率与 `thinking` token**
  - 位置：[client.js](../client.js#L1676-L1679)、[client.js](../client.js#L1807-L1813)
  - 现象：`tokenSummary` 与 `spends` 已统计 `cached` 与 `thinking`，但 `CallRow` 与底部 `usageBits` 仅渲染了 `in` / `out`。
  - 方案：在单次调用行和底部汇总中复用与 `costLine` 一致的格式，按需附加 `XX% cached` 与 `Xk thinking`。

- [ ] **FIX-22：事件日志回退解析边界修正**
  - 位置：[orchestration-snapshot.js](../orchestration-snapshot.js#L291-L296)、[orchestration-snapshot.js](../orchestration-snapshot.js#L359-L362)、[orchestration-snapshot.js](../orchestration-snapshot.js#L467-L472)
  - 方案：
    1. `parseReviewText` 同时兼容无行号的 `(src/foo.js)` 位置后缀。
    2. `callsFromEvents` 仅对 `agy_review`（`mode === 'review'` 且工具名为 `agy_review`）尝试解析 `verdict`，避免误匹配 `agy_consult(mode: "review")` 文本。
    3. `gateFromEvents` 关联 `tool/result`，忽略 `isError === true` 的失败变更调用。

- [ ] **FIX-23：`openPanel(sessionId)` 优先按作用域打开，与注释保持一致**
  - 位置：[client.js](../client.js#L990-L1008)
  - 现象：现实现先调无参 `sidebar.openTab(ORCH_TAB_KIND)`，仅在抛异常时才调用 `sidebar.openTabIn(sessionId, ORCH_TAB_KIND)`。
  - 方案：当传入有效 `sessionId` 且 `typeof sidebar.openTabIn === 'function'` 时优先调用 `openTabIn`，失败再回退 `openTab`。

- [ ] **FIX-24：`agy_routes` / `agy_delegation_budget` 工具写入后立即同步编排记录**
  - 位置：[index.js](../index.js#L2041)、[index.js](../index.js#L2087)
  - 方案：更新 `routes` / `budgets` 后顺手调用 `syncOrchestration(rootId)`，保持 `record` 快照实时一致。

- [ ] **FIX-25：`agy_startup_policy` 系统提示变量感知会话级覆盖**
  - 位置：[index.js](../index.js#L918-L934)
  - 现象：当前回调固定传 `resolveTierRoute(undefined, ...)`，若宿主变量回调支持接收会话/上下文参数，会话中途覆写路由后提示词里仍显示旧全局默认。
  - 方案：确认 DSH `systemPrompt.variable` 回调签名后，优先按当前 `rootId` 解析路由与预算。

- [ ] **FIX-26：客户端可访问性与设置页按钮反馈**
  - 位置：[client.js](../client.js#L1695-L1699)、[client.js](../client.js#L1759-L1763)、[client.js](../client.js#L2202)
  - 方案：为可展开的 `CallRow` 与 `StepRow` 补充 `Enter` / `Space` 的 `onKeyDown`；`OrchestrationSettingsFooter` 点击「打开编排面板」若 `openPanel()` 返回 `false` 或当前并非 `agy` 模式，给出轻提示而非静默闪关。

---

## 二、 功能拓展清单

- [ ] **FEAT-01：编排面板轻控制动作（仅限用户手动触发）**
  - 价值：保持「DSH 不得自行放行」的前提下，把高频人工裁决直接收拢到侧边栏与工具卡片：
    1. **一键中止运行中的 `agy`**：新增受 `rejectionFor` + `sameOrigin` 保护的 `POST` 动作调用 `interruptActiveCalls(rootId)`，免去为打断而硬发一条聊天消息。
    2. **重置 `agy` 会话上下文 + 显示续接轮数**：展示如 `7/12 轮`，支持一键丢弃 `conversations.get(rootId)` 强制下次冷启动。
    3. **`stalled` 状态人工裁决**：连败达上限后提供「接受现状放行（记录原因）」或「重置轮次继续修复」。
    4. **Finding 快捷操作**：支持一键复制 `file:line + problem + fix`（若客户端提供输入框 API，可扩展为直接插入追问草稿）。

- [ ] **FEAT-02：轻量运行中阶段进度 + 按变更刷新（ETag / SSE）**
  - 价值：消除等待 `high` / `xhigh` 档 `agy` 时的盲等焦虑，同时降低长任务轮询开销。
  - 思路：
    1. 在子进程执行期间增量消费 `stream-json` 的 `step_update`，仅把**最新一条**活动摘要（如步数与当前阶段/工具名）写入 `record.live.activity`，在工具卡与编排面板展示。
    2. 为 `orchestration-store` 维护递增 `revision`，支持 `?sinceRev=` 返回 `304 Not Modified`，或升级为轻量 SSE 推送。

- [ ] **FEAT-03：评审前本地预检门禁（`preflightCommand`）**
  - 价值：避免在 lint / typecheck / 单测尚未通过时消耗 `agy_review` 额度与等待时间，同时提升 `evidence` 可信度。
  - 思路：`agy_review` 执行前若配置了预检命令，先在 `cwd` 本地运行；失败直接把退出码与日志尾部退回给 DSH 修复（零 `agy` 消耗）；通过则由插件自动附带真实验证摘要送审。

- [ ] **FEAT-04：仓库级配置（`.dsh-agy.json`）与一键场景预设**
  - 价值：补齐「全局默认」与「单会话临时覆盖」之间的**项目级**配置层，并简化多档切换成本。
  - 思路：
    1. 仓库根目录支持声明：追加评审红线（rubric）、默认 `focus`、额外忽略/降权 glob、`preflightCommand`、以及需放行的关联目录。
    2. 在 `/agy` 与快捷配置弹窗增加预设切换（例如「快速省钱 / 日常均衡 / 严格把关」）。

- [ ] **FEAT-05：CLI 参数联动与 `/agy doctor` 环境自检**
  - 价值：减少隐性干扰并降低初次配置/升级排查成本。
  - 思路：
    1. 提供可选开关（考虑默认开启）透传 `--disable-slash-commands`，避免 prompt/diff 内容误触发 `agy` 斜杠命令或 skill 展开。
    2. 当配置了 `allowedRoots` 时，可选联动 `--add-dir` 让 `agy` 只读查阅关联仓库。
    3. 增加诊断入口（**仅手动按需触发，严禁后台定时轮询**），一次性返回 `command` 实际路径、`agy` 版本、登录状态、`stdin` / `stream-json` 探测结果及 CLI 暴露工具数。

- [ ] **FEAT-06：任务级运行态轻量落盘**
  - 价值：解决 DSH 重启后 `routes`、`budgets`、`conversations`、`baseHeads` 与 `spends` 清零的问题（避免丢失 `conversation_id` 造成冷启动，或丢失 `baseHeads` 导致重启前已 commit 的改动脱离 diff 范围）。
  - 思路：以原子写入方式持久化到 `$DSH_HOME/agy-mode-state.json`，按 `MAX_TRACKED_ROOTS`（200）做 LRU 裁剪。

- [ ] **FEAT-07：续审增量 Diff 提示**
  - 价值：同一任务第 2、3 轮 `agy_review` 在大改动返工时，避免重复发送大段未变化 diff 并减少 `agy` 翻旧账。
  - 思路：记录上一轮送审的 tree/diff 标识；续接同一 `agy` 会话且未换目录时，突出标注「本轮相对上一轮新变更的文件与片段」。

- [ ] **FEAT-08：按改动规模可选分级审查**
  - 价值：对纯文档（`.md`）、注释或极小改动（如低于可配置行数阈值），允许自动将 `agy_review` 降级到 `consult` 档（Flash），节省耗时与 token。

- [ ] **FEAT-09：成本预算护栏与跨会话统计**
  - 价值：将 token 统计从「事后可见」推进到「可控可回看」。
  - 思路：支持配置单任务调用次数 / token 软上限，超限时在工具结果与编排面板标黄提醒；结合持久化记录在插件页展示今日 / 本周累计调用量、总 token 与缓存命中率。

- [ ] **FEAT-10：计划历史版本与评审 Finding 演进对比**
  - 价值：长任务中途调整方案或经历多轮返工时，便于看清决策与收敛过程。
  - 思路：`recordPlan` 从单条覆盖改为保留最近 3–5 版可切换查看；`ReviewSection` 展示当前轮相对上一轮的 finding 状态标记（`已消除` / `新增` / `仍存在`）。

---

## 三、 工程可维护性与文档清理

- [ ] **CHORE-01：拆分 `client.js` 源码并消除 `parseReviewText` 重复实现**
  - 位置：[client.js](../client.js)（2,403 行）、[client.js](../client.js#L830-L871)、[orchestration-snapshot.js](../orchestration-snapshot.js#L252-L305)
  - 方案：拆分为 `src/client/` 模块并复用共享纯函数，增加零运行时依赖的打包脚本生成符合 `window.__ModuleLoader__.load` 规范的单文件 `client.js`。

- [ ] **CHORE-02：抽取服务端重复工具函数与常量**
  - 范围：`boundedSet`（`index.js`、`config-runtime.js`、`orchestration-store.js`）、`liveDescendants`（`index.js`、`orchestration-http.js`）、`MUTATING_TOOLS`（`index.js`、`orchestration-snapshot.js`）。
  - 方案：统一收拢到共享小模块，避免后续修改遗漏。

- [ ] **CHORE-03：清理废弃 schema 字段 `modelProbeNonce`**
  - 位置：[config.js](../config.js#L99)
  - 现象：模型目录刷新已迁移至 `POST /api/agy-mode/config { refreshModels: true }`，该字段已无调用方。

- [ ] **CHORE-04：同步过时注释与文档描述**
  - [client.js](../client.js#L5-L7)：文件头注释仍写「One surface」，需更新为涵盖设置页卡片、快捷配置胶囊/弹窗、`/agy`、工具卡片与编排面板。
  - [README.md](../README.md#L188-L196) 与 [README.md](../README.md#L244)：表格列了 8 个区块，验证概要中写的是「七个区块」，统一口径。
