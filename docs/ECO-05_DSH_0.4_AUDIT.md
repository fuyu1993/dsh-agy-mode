# ECO-05：DSH 0.4.* 插件接口适配审计

| 项 | 内容 |
|---|---|
| 审计对象 | 本仓库 `dsh-agy-mode`（Host 插件 `dsh-agy-mode` + `dsh-agy-mode/planner`，Web 客户端插件 `./client`） |
| 运行时 | DSH `0.4.0-alpha.1`（desktop profile，本机安装包） |
| 对照文档 | `@deepseek-ai/dsh/docs/upgrade-guide/`：`v0.4.0-alpha.1`（11 项）、`v0.3.0-rc.4`（13 项） |
| 方法 | 逐条读指南正文（`guide.zh.md`）→ 在插件源码中定位该接口的实际使用点 → 与安装包内 0.4.0-alpha.1 的实现比对 → 判定受影响与否 → 只做必要改动 |
| 结论 | **24 条全部不受影响**。唯一的实质适配是放宽 `engines.dsh`；代码层除此之外新增了一处**行为变更**：路由 **owner 闸门**（`config-http.js` / `orchestration-http.js` 的 handler 接收第 3 参 `peer`，非 owner 一律 `403`，owner 不再被回环地址拦下，详见 6.1 与第七节） |

> 本文件只记录审计与适配依据。真机加载/重载冒烟由并行的 QA-06 负责，记进 `docs/VERIFICATION.md`。

安装目录下文中记作 `$AGY_DSH`：

```sh
$AGY_DSH=/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai
```

`app.asar` 是打包归档，普通 `ls`/`cat`/`grep` 读不了；读归档内文件用 `read` 工具直接读绝对路径，或 `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" -e '<script>'`。

## 一、结论摘要

1. **24 条指南条目无一命中插件的实际使用面**（矩阵见第四节、第五节）。插件不消费被移除的 `agentCarrier`、`parentAgentOptionsForDelegation`、`outputSchema`、`/client/directories`、`newFilePreview`、`compactionRetries`、`forgePanel`、`worktreePrefix`、`agent/request-error`、`dsh-agent-tool-presentation`；不声明 `workspace/follow`、`IWorkspaces`、目录选择器 slot、`Workspace.path`；不配置 compaction、CUA、SSH 执行主机、定时任务与 webhook。
2. **真正挡住 0.4 的只有版本门禁**。`engines.dsh` 原为 `>=0.2.3-alpha.3 <0.4.0-0`，0.4.0-alpha.1 不满足，整条 bundle 被跳过。已放宽为 `>=0.2.3-alpha.3 <0.5.0-0`（`package.json:90`），门禁机制与实测见第二节。
3. **路由鉴权不是 0.4 的新问题，但「已认证 ≠ 已授权 owner」是**。`auth` 缺省 `required` + `webserver/authorize` 返回准入 `Peer` 的契约，在 `0.2.2-rc.2` 就已成立，早于本包下界 `0.2.3-alpha.3`；插件两个路由对象不声明 `auth`，在 0.4 上由 Host 准入，桌面 profile 的页面同源于 Host、带 `dsh-desktop-session` cookie，因此功能可用。但 `required` 只保证「请求来自任意存活 Peer」，**不校验 `peer.principal.kind === 'owner'`**，而 0.4 确实会签发非 owner 的 Peer。本轮据此给两个 handler 补了第 3 参 `peer` 的 owner 闸门。详见 6.1 与第八节。
4. **`@deepseek-ai/dsh-connection` 包不存在 ≠ `connection` 服务不存在**（6.1 专门澄清）。`connection` 服务仍在，只是 `requestRejection` 等成员被移除，所以 0.4 上 `rejectionFor()` 永远不会走进那个旧分支：handler 拿到 `peer` 时由 owner 闸门判定，`peer` 缺失时才落到回环兜底。
5. **非 owner Peer 的越权面已在本轮关掉**：`handler(req, res, peer)` 的第 3 参若不是 owner 一律 403，于是「本机反代 + `share-viewer` 之类的非 owner Peer」不再能读写配置、跑 `doctor` 或驱动编排控制动作。只有 `peer` 缺失（`<0.2.2-rc.2` 旧宿主、单测的双参调用）时才退回回环兜底。随之而来的行为变化是 owner Peer 不再被回环地址拦下 —— `V1.1.1-FIX-10` 剩下的部分收敛为「非 owner 的远程策略」与文档/冒烟补齐，见 6.1 与第八节。

## 二、`engines.dsh` 门禁机制

### 2.1 实现

在 `$AGY_DSH/dsh-app-boot/lib/index.js`：

| 位置 | 作用 |
|---|---|
| `:1418-1422` `getDshRuntimeVersion()` | 读 `dsh-app-boot/package.json` 的 `version` 作为运行时版本（本机 `0.4.0-alpha.1`），非法则抛错 |
| `:1423-1425` `satisfies(runtimeVersion, range)` | 判定就是 `semver.satisfies(runtimeVersion, range, { includePrerelease: true })`——预发布参与区间匹配 |
| `:1426-1432` `unmetRequirements()` | **自带 `engines.dsh` 时只看它**：满足返回 `{}`，不满足返回 `{ 'engines.dsh': range }` |
| `:1433-1444` | 只有**缺少** `engines.dsh` 时，才回落去比 `peerDependencies` 里的 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*`；`workspace:^/~/*` 视为当前运行时版本 |
| `:1458-1473` `evaluatePluginCompatibility()` | 汇总不满足项，附带 `name@version` → 允许的运行时版本列表（豁免表） |
| `:3039-3040` | bundle 选择阶段调用；不满足且未被豁免 → `throw pluginCompatibilityWarning(issue)`，整条 bundle 不挂载 |
| `:3591-3592` | 进程内直接挂载条目时的同一判定 |
| `:3069`（注释） | bundle 级不兼容会被跳过并列入 `skippedBundles` |

结论：**上界必须靠区间表达式表达**，豁免表（`PROFILE_COMPATIBILITY_FILENAME`，按精确 `name@version` → 精确运行时版本）只是应急通道，不能当作兼容声明。`semver` 版本为安装包自带的 `7.8.6`。

### 2.2 实测

用安装包自带的 `semver` + 本仓库 `package.json` 的 `engines.dsh` 直接跑 `satisfies(..., { includePrerelease: true })`：

| 运行时版本 | `>=0.2.3-alpha.3 <0.4.0-0`（旧） | `>=0.2.3-alpha.3 <0.5.0-0`（新） |
|---|---|---|
| `0.2.3-alpha.2` | ✗ | ✗ |
| `0.2.3-alpha.3` | ✓ | ✓ |
| `0.3.0-rc.4` | ✓ | ✓ |
| `0.4.0-alpha.1` | **✗（被拒）** | **✓** |
| `0.4.0` / `0.4.99` | ✗ | ✓ |
| `0.5.0-0` / `0.5.0-alpha.0` / `0.5.0` | ✗ | **✗** |
| `1.0.0` | ✗ | ✗ |

`<0.5.0-0` 里的 `-0` 是哨兵：它让「0.5.0 的任何预发布」都落在区间外，因此放宽到整条 0.4 线时不会顺带放行 0.5 的 alpha/beta/rc。下界 `>=0.2.3-alpha.3` 保持不变，0.2.3-alpha.2 仍被拒。

不只算 `semver`，还**直接用 0.4 安装包里那个真函数**跑了本仓库这版 `package.json`（只读，不写 profile）：

```js
const boot = await import('file://' + AGY_DSH + '/dsh-app-boot/lib/index.js')
boot.getDshRuntimeVersion()                // => "0.4.0-alpha.1"
boot.evaluatePluginCompatibility(manifest) // => undefined（= 兼容，无 issue）
// 反证 1：engines.dsh 换回旧上界，同一函数返回
//   { requirements: { 'engines.dsh': '>=0.2.3-alpha.3 <0.4.0-0' } }（= 不兼容）
// 反证 2：runtimeVersion 传 "0.5.0-alpha.0"，新范围 => 不兼容
```

即门禁不是「我们算着应该能过」，而是 0.4 自己的判定函数已经判过：这版清单兼容 `0.4.0-alpha.1`。

## 三、一个容易读错的地方：`v<T>` 一节指的是哪个版本

`docs/upgrade-guide/README.md:3-5` 的原文是「A `v<T>` section lists what to change when upgrading from release vT to the release after it; vT is the release being left, not the target」。**按这句话字面推，每条变更的落地版本会被算晚一版**；实证支持「`v<T>` 一节描述的是 T 这个版本自身已经包含的变更」（这些指南是打包该版本时生成的）。

实证（都在本机已安装的 `0.4.0-alpha.1` 上查过）：

| `v0.4.0-alpha.1` 条目 | 在已安装 0.4.0-alpha.1 中的状态 |
|---|---|
| `agentCarrier` 不再导出 | `dsh-agent/lib/index.js` 中已无该导出 |
| `parentAgentOptionsForDelegation` 不再导出 | `dsh-subagent/lib/index.js` 中已无该导出 |
| 关联服务键名改用 `:` | `dsh-client-connection/lib/index.js:367` 已是 `super(ctx, "connection")` 且 `:370` 注入 `connection:authentication` |
| `JobRegistry.detach()` | 已由 `dsh-jobs-local/lib/index.js:526` 实现 |
| `workspace` 存储域升到 v3 | `dsh-workspace/lib/index.js` 已含 `version: 3` 与 `defaultEnvironmentId`，且 `Workspace.path` 已无 |

即：`v0.4.0-alpha.1` 一节列的东西，在已安装的 `0.4.0-alpha.1` 里都能直接查到——**该节描述的就是这个版本自身已经包含的变更**。因此 `v0.2.2-rc.2` 一节的移除项落在 `0.2.2-rc.2`。所以：

- `connection.requestRejection` 的移除版本是 **`0.2.2-rc.2`**（`docs/upgrade-guide/v0.2.2-rc.2/connection-page-peer/guide.zh.md:12`）。
- 该版本仍然早于本包下界 `0.2.3-alpha.3`，因此插件里那段 `requestRejection` 分支**对所有受支持版本都是死代码**，与这次 0.4 适配无关。

> 这条读法很容易读反：按索引那句字面推，会得出「移除于 0.2.2-rc.3」，晚一个补丁版。两种读法都不影响本结论（`0.2.2-rc.2` 与 `0.2.2-rc.3` 都早于下界），但引用具体版本时以实证为准。

## 四、影响矩阵 A：`v0.4.0-alpha.1`（11 项）

| # | 指南条目 | 结论 | 证据 | 处置 |
|---|---|---|---|---|
| A1 | 用 `scopeTarget(agent, agent)` 替换 `agentCarrier(agent)` | **不受影响** | 全仓 grep `agentCarrier` / `scopeTarget` 均 0 命中；插件的事件监听全部在根作用域用 `ctx.on` 注册（`index.js:987-989`、`:2257`、`:2272`、`:2451`，`config-runtime.js:257`、`:595`），没有自定义 Cordis 派发目标 | 无 |
| A2 | 辅助请求迁到 `auxiliary-model` | **不受影响** | `cordis.patch.yml:13-38` 只插入 `agy-planner-config` / `agy-planner` 两行，不挂 title / timeline / translator 行；模型目录来自 `agy models`（`config-runtime.js:326-343` 的 `probeModels`，挂载时 `:525` 跑一次、`refreshModels` `:536` 手动重跑），不是 DSH 的标题模型；插件只读写自己的设置命名空间 `agy-planner-config`（`config-runtime.js:41`、`:258-303`） | 无 |
| A3 | 关联服务键名改用 `:`（`remote:<ns>`、`connection:authentication`、`uiSession:sessionStatus`） | **不受影响** | 插件唯一的 `connection` 引用是 `ctx.get('connection')`（`config-http.js:118`），那是**普通服务名**而不是关联子服务键；全仓无 `uiSession.`/`remote.`/`connection.authentication` 之类的字符串键；`client.js:2292` 的 `remote.$on(...)` 是属性访问，按指南「属性访问写法保持 `.` 不变」 | 无 |
| A4 | `ctx.on()` / `ctx.once()` 第三参改为 `EventOptions` 对象 | **不受影响** | 8 处注册全部两参、无布尔第三参：`index.js:987`、`:988`、`:989`、`:2257`、`:2272`、`:2451`，`config-runtime.js:257`、`:595`；全仓无 `ctx.once`。测试替身也按两参记录（`test/config-runtime.test.js` 的 `listeners.get(...)`） | 无 |
| A5 | 外部 `dsh-jobs` 使用方须实现 `JobRegistry.detach()` 并处理 `'detached'` | **不受影响** | 插件不注入 `jobs` 服务（服务面清单见 6.2），无 `JobRegistry` 子类，不消费 `JobEvent` | 无 |
| A6 | `newFilePreview` 不再选择代码预览 | **不受影响** | 全仓 grep `newFilePreview` 0 命中；插件不动 `ui-sidebar-documentpreview` 行 | 无 |
| A7 | pi-ai 1.11.0 模型目录变更 | **不受影响** | 插件不依赖 `pi-ai` / `dsh-llm`（`package.json:84-87` 只有 `@deepseek-ai/schemastery`）；模型目录由 `agy models` 产出（`config-runtime.js:326`），推理档位是本插件自己的 `AGY_EFFORTS`（`index.js:110`、`config-model.js:15`） | 无 |
| A8 | 替换 `parentAgentOptionsForDelegation` | **不受影响** | 全仓 grep 0 命中；子代理侧只读 `ctx.get('subagents')?.rootOf(agent)`（`index.js:818-826`），0.4 仍导出 `rootOf` | 无 |
| A9 | `workspace/follow`、`IWorkspaces`、目录选择器第四 slot、重命名对话框改为编辑工作区 | **不受影响** | 插件注册的 slot 只有 **6 个**（共 7 次注册），均不在本条改动面：`plugins.bundle.config`（`client.js:2302`）、`sidebar.right.pane.tab` / `sidebar.right.pane.tab.title`（`:4100`、`:4106`）、`conversation.hero.options`（`:4166`）、`conversation.session.header.actions`（`:4178`）、`tool.call.toolview`（`:4194`、`:4208`，`agy_consult` 与 `agy_review` 各一次）；未实现 `IWorkspaces` / `UiWorkspace`，未注册 `workspace.dialogs.directoryFlow`、`workspace.rename`、`conversation.session.panel.environment.row`。上述 6 个 hole 在 0.4 仍存在（`dsh-client-ui-plugin-manager` / `dsh-client-ui-sidebar-right` / `dsh-client-ui-conversation` / `dsh-cordis-client-runner` 源码） | 无 |
| A10 | 工作区拥有环境而非目录（存储域 v3，`Workspace.path` / `status()` 移除） | **不受影响** | 插件不读 `workspaceRegistry`、不读 `Workspace.path` / `status()`；会话目录一律来自 `workingDirectory` 服务与 `session.header.cwd`（`index.js:1352`、`:1366`、`:1405`、`:1483`；`config-http.js:385`） | 无 |
| A11 | 定时任务与 webhook 规则用 `workspaceId` 指定工作区 | **不受影响** | 插件不创建定时任务、不返回 webhook 会话请求（无 `schedule_*`、`workspacePath` 引用）；`client.js` 里的 `schedule` 是面板轮询的内部函数名（`:3650`） | 无 |

## 五、影响矩阵 B：`v0.3.0-rc.4`（13 项）

这一节在 0.3.0-rc.4 自身就已生效（读法见第三节）。插件在 0.3.0-rc.4 上是验证过的，本节复核的是「0.4 上是否仍成立」。

| # | 指南条目 | 结论 | 证据 | 处置 |
|---|---|---|---|---|
| B1 | Agent 工厂统一为 `start(ownerCtx, request)` | **不受影响** | 插件不注册工厂；只用注册表的读接口 `ctx.get('agents')?.get/list`（`index.js:885`、`:1000`），不调用 `agents.create` / `createFromData` / `resume` | 无 |
| B2 | `agent/request-finish` 取代 `agent/request-error` | **不受影响** | 插件不监听 `agent/request-error`（grep 0）；0.4 安装包里 `request-error` 全库 0 命中、`request-finish` 出现在 10 个包中，与指南一致 | 无 |
| B3 | `compaction-basic` 拒绝 `compactionRetries`、新增 `retainTail` | **不受影响** | 插件不配置 `compaction-basic` 行（`cordis.patch.yml` 只两行），也不读 compaction 设置 | 无 |
| B4 | `compaction-basic` 检查摘要请求的输出空间（`minSummaryTokens`） | **不受影响** | 同上 | 无 |
| B5 | `credentials` 条目在启动时成为必需 | **不受影响** | 属 profile 级要求；插件补丁只插入自己的两行，不禁用也不替换 `credentials` | 无 |
| B6 | CUA 坐标选项 `relative` 改名 `normalized` | **不受影响** | 插件不使用 CUA（无 `cua` 服务、无 `relative` 参数） | 无 |
| B7 | CUA 系统输入请求默认开启 | **不受影响** | 同上 | 无 |
| B8 | 工作树选项移出 forge 面板（`forgePanel` / `worktreePrefix`） | **不受影响** | 全仓 grep `forgePanel` / `worktreePrefix` 0 命中 | 无 |
| B9 | Session Controller 移除 `/client/directories` 入口 | **不受影响** | 全仓 grep `/client/directories` 0 命中；`client.js` 只 `require('react')`，不 import 任何 Harness Client 包 | 无 |
| B10 | `SessionPersistence` 新增 `capabilities()` / `reserveDeletion()` | **不受影响** | 插件不继承 `SessionPersistence`，也不实现持久化后端 | 无 |
| B11 | SSH 执行主机连接默认 10 秒超时 | **不受影响** | 插件不配置 `exec-host-ssh` | 无 |
| B12 | 子代理返回最终助手输出，移除 `outputSchema` | **不受影响** | 全仓 grep `outputSchema` / `structured_output` 0 命中。注意：`index.js` 里大量 `structured` 是**本插件自己的** `agy` stream-json 结构化输出（如 `index.js:362-365`、`:3219-3238`、`:3688-3695`），与 DSH 的 `SubagentResult.structured` 无关 | 无 |
| B13 | 用原生 / PTC 根工具注册表替代 `@deepseek-ai/dsh-agent-tool-presentation` | **不受影响** | `package.json` 无该依赖，`cordis.patch.yml` 无该行；插件在 Host 层注册 `agy_*` 工具（`index.js:951`、`:2122` 读 `tools` 服务），不涉及选择器 | 无 |

## 六、附加核对：24 项之外，决定 0.4 是否真的可用

矩阵只覆盖指南条目。下面这些不在 24 项里，但一旦不成立，插件在 0.4 上就「能加载但不工作」，因此一并核对。

### 6.1 路由鉴权：为什么 0.4 上仍然可用

**先澄清一个容易误判的点：`@deepseek-ai/dsh-connection` 这个包名在 0.4 里不存在了，但 `connection` 服务还在。**

- 服务由 `@deepseek-ai/dsh-client-connection` 提供：`lib/index.js:367` 是 `super(ctx, "connection")`，`:370` 注入 `connection:authentication`。
- 同一份升级指南（`v0.2.2-rc.2/connection-page-peer`）说明被移除的是 **Connection 上的若干成员** —— `BrowserAuth`、`authorizeIndex`、`authenticatedUrl`、`requestRejection`、`ConnectionRequestRejection`、`peer(id)`、`createPeer.socketOwned`、`ConnectionAdmission` 与 `admitConnection` —— 而不是整个服务；`connection.authentication.register(...)` 及 `ctx.connection.createPeer(...)` 都还在用。
- 因此 `ctx.get('connection')`（`config-http.js:118`）在 0.4 上**能拿到服务**，只是 `typeof connection.requestRejection !== 'function'`，`rejectionFor()` 于是落到回环兜底分支。这与「包没了」是两件不同的事，别混为一谈。

**0.4 的路由契约**（`$AGY_DSH/dsh-host-webserver/lib/index.js`）：

| 位置 | 事实 |
|---|---|
| `:372-379` | `register(route)` 只按 `(kind, path)` 存表，重复即抛 |
| `:647-649` | `authPolicy(auth, request)` = `typeof auth === 'function' ? auth(request) : auth ?? "required"`，**不写 `auth` 就是 `required`** |
| `:650-670` | `authorize()`：`policy === 'deny'` → 403；`ctx.bail('webserver/authorize', request, policy)` 无人应答时 `anonymous` 放行、其余 503；`required` 且 `admission.peer === undefined` → 503 |
| `:495-503` | HTTP handler 的调用形态是 `responder.handler(req, res, admission.peer)`（先 `authorize` 再调 handler，`peer` 就是那次准入的结果） |
| `:673-682` | `match()`：exact 优先，其次最长前缀 `pathname === prefix \|\| pathname.startsWith(prefix + '/')` |

准入决策来自 `$AGY_DSH/dsh-client-connection/lib/index.js:377-395`：它监听 `webserver/authorize`，先用 `isTrustedRequest()` 做 Host/Origin 栅栏，再 `this.authentication.authenticate(facts)`；有 peer 返回 `{ kind: 'allow', peer }`，否则 `{ kind: 'deny', status }`（`:626-642` 里无 provider 接受时 401、provider 抛错时 503）。

**桌面 profile 的页面凭什么拿到 peer**：`$AGY_DSH/dsh-host-authentication-desktop/lib/index.js:17-31` 注册了一个 cookie 提供方，认 `dsh-desktop-session`，命中即返回 owner peer；而 SPA index 本身也是受保护资源（`dsh-host-frontend-static/lib/index.js:102-105` 对 `distRoot` / `distIndex` 给 `required`，其余 `anonymous`），所以**能打开页面的浏览器必然已经通过认证**，页面内同源请求也必然带着同一份凭据。

桌面端的实际情况比「浏览器带 cookie」更强：渲染进程并不直接访问 Host 端口，UI 走自定义协议 `dsh-app://app`，由主进程 `protocol.handle` 转发（`app.asar/lib/main.js:27414-27423`），转发函数 `forwardWebRequest` 会**删掉** `host` / `origin` / `cookie` / `sec-fetch-site` 并重建为 `cookie: <desktop 私有凭据>`（`app.asar/lib/main.js:22280-22311`）。也就是说桌面端每个页面请求都带着 `dsh-desktop-session`，Host 侧必然把它认证为 owner peer。插件客户端本身也是同源 `credentials: 'same-origin'`（`client.js:1176`、`:1187`、`:1205`、`:1224`、`:3685`），在 web profile 下由 token 提供方签发的 cookie 兑现同一条路径。

**结论**：两个路由对象不声明 `auth`（`config-http.js` 与 `orchestration-http.js` 的 `route` 仍只有 `kind` / `path` / `handler`），在 0.4 上由 Host 以 `required` 准入，页面内请求带 owner peer；插件再按第 3 参 `peer` 校验 owner。**0.4 上功能可用，且鉴权面比上一版更紧。** 不声明 `auth` 是刻意的：`auth: 'anonymous'` 会把配置与编排接口暴露给任何能连上端口的人（DSH 自家 `dsh-host-open-in-app`、`dsh-experimental-inspector` 也是显式写 `required`，`dsh-client-modules` 之类的公开资源才写 `anonymous`）。

**`auth: 'required'` 只认证、不授权**。`authorize()`（`dsh-host-webserver/lib/index.js:650-670`）在 `required` 下只检查 `admission.peer !== undefined`，**不检查 principal**；而 0.4 会签发非 owner 的 Peer：

| 位置 | 事实 |
|---|---|
| `dsh-experimental-liveshare/lib/index.js:7438-7439` | `shareViewerOf(principal)` 只对 `principal.kind === 'share-viewer'` 返回，`:7526` 用 `connection.createPeer({ principal: shareViewerPrincipal(...) })` 造出分享阅者的 Peer |
| `dsh-api-remote-access/lib/index.js:224-225` | 授权表按 principal **kind** 分派：`principal.kind === 'owner'` 走 `ALLOW`，其余查 `policies`（`:177` 明确「never `owner`」） |
| `dsh-host-open-in-app/lib/index.js:1231-1249`（`:1250-1260` 同形） | 第一方管理路由的写法是 `auth: 'required'` **加** handler 内 `if (peer?.principal.kind !== 'owner')` → `403 forbidden`；`dsh-experimental-inspector` 相同 |

因此本轮把 owner 闸门补进两个路由（`config-http.js:104-115`、`orchestration-http.js:100-106`）：handler 接收第 3 参 `peer`，`peer !== undefined` 时只认 `peer?.principal?.kind === 'owner'`（非 owner → 403，owner → 放行，**回环与否不再参与判定**，因为反代会让每个远程调用者都长得像 `127.0.0.1`）；只有 `peer === undefined`（`<0.2.2-rc.2` 的旧宿主，或单测里裸调 `handler(req, res)`）才走旧的回环兜底。

**`V1.1.1-FIX-10` 的正确修法（更正上一版指引）**：**消费 handler 第 3 参 `peer` 并校验 `peer?.principal?.kind === 'owner'`** —— owner 无论是否回环都放行，非 owner 一律 403；**不要再自己判 `req.socket.remoteAddress`**，**也不要调 `ctx.get('connection').admit(request)`**。后者有两处错：① Host 在调用 handler 之前已经完整执行过 `webserver/authorize`（`isTrustedRequest` + `authentication.authenticate`，`dsh-client-connection/lib/index.js:377-395`），在 handler 里再 `admit()`（同文件 `:411-415`）是**重复认证**，正是 `connection-page-peer/guide.zh.md:20`（迁移第 3 条）要求移除的动作；② `admit()` 返回的同样可能是非 owner Peer，仍然漏掉这一步授权校验。上面的 owner 闸门已经落在代码里，FIX-10 剩余部分是「非 owner 的远程策略」以及把「本机反代 + 非 owner Peer」补成负面用例：该场景下请求源地址是 `127.0.0.1`，**回环兜底会全部放行**，唯一拦住它的就是主键校验。

### 6.2 服务面

插件读取的服务名（`ctx.get(...)` / `ctx.inject([...])`）与 0.4 的提供方：

| 服务名 | 0.4 提供方 | 结论 |
|---|---|---|
| `sessions` | `dsh-session-store/lib/index.js`（`super(..., "sessions")`） | 在 |
| `workingDirectory` | `dsh-working-directory` | 在 |
| `agentPresets` | `dsh-agent-preset-registry`（`presetForSession:541` / `composedPreset:792` / `serviceFor:822` 均同步且在；`list:648` / `resolve:675` / `retain:707` / `mount:761` **均为 `async`**（`0.3.0-rc.4` 起即如此），见 6.7） | 在 |
| `agents` | `dsh-agent` | 在 |
| `tools` | `dsh-tools` | 在 |
| `settings` | `dsh-settings` | 在 |
| `subprocess` | `dsh-subprocess` | 在 |
| `systemPrompt` | `dsh-system-prompt` | 在 |
| `subagents` | `dsh-subagent`（`rootOf` 仍在） | 在 |
| `planMode` | `dsh-plan-mode` | 在 |
| `webServer` | `dsh-host-webserver` | 在 |
| `connection` | `dsh-client-connection`（**服务在、成员被裁**，见 6.1） | 在，但 `requestRejection` 不在 |
| `agyModeDefaults` / `agyRuntimeState` | 本插件自定义（`config.js` / `index.js` 注册） | 自给 |

### 6.3 事件面

插件监听的 8 个事件名在 0.4 全部仍存在：`agent/created`、`agent/disposed`、`session/event`、`agent/inbox/inserted`、`agent/turn-stopping`、`tools/execute`、`settings/document-updated`，以及会话事件 `agent-preset/selected`（`index.js:990`、`config-http.js:216`、`client.js:2292`）。`agent/request-error` 已不存在，但插件从未监听它（B2）。

### 6.4 客户端清单与槽位

- `package.json:96-110` 的 `dsh.client`：`platform: 'web'` 与 `immediately: true` 仍是 `dsh-client-modules` 支持的字段（`lib/index.js:125-133` 校验、`:1232` 对 stage-one 行的限制），5 个 `inject` 包（`dsh-client-ui-settings`、`dsh-client-ui-plugin-manager`、`dsh-client-locale`、`dsh-client-ui-slots`、`dsh-client-ui-conversation`）在 0.4 安装包里都在。
- 6 个 slot hole（A9 列出）在 0.4 仍在被使用；客户端消费的 7 个 Cordis 服务见 6.6。
- 插件客户端 bundle 是自包含的 `window.__ModuleLoader__.load` 产物，只 `require('react')`；`check:client` 保证它与服务端共享源码一致。

`immediately: true` 的代价见 6.8：声明 stage-one 的行不能在 `__unstable_enable_client_isolation` 里开脚本隔离。

### 6.5 路由匹配

0.4 的前缀匹配要求 `pathname === prefix || pathname.startsWith(prefix + '/')`（`dsh-host-webserver/lib/index.js:673-682`）。插件的前缀是 `/api/agy-mode`（`config-http.js:39`），实际请求 `/api/agy-mode/config`、`/api/agy-mode/orchestration`、`/api/agy-mode/doctor` 都满足；编排路由是 exact `/api/agy-mode/orchestration`（`orchestration-http.js:42`）。

### 6.6 客户端 Cordis 服务面（上一版审计漏项）

上一版只列了 12 个 Host 服务，`client.js` 消费的 7 个客户端服务一个都没核对。逐个查过 0.4 安装包，结论是**全部仍在、签名兼容**：

| 客户端服务 | 0.4 提供方（均在本机 0.4.0-alpha.1） | 本插件用法 | 结论 |
|---|---|---|---|
| `slots` | `dsh-client-ui-renderer/lib/client.js`（`super(ctx, "slots")`），`inject` / `register` 均在 | `ctx.slots.inject(...)` + `ctx.slots.register(...)`（`client.js:2302`、`:4100`、`:4106`、`:4166`、`:4178`、`:4194`、`:4208`） | 兼容 |
| `locale` | `dsh-client-locale/lib/client.js` 的 `ctx.provide('locale', locale)`，`register` / `bind` 均在 | `ctx.locale.register(NS, {zh, en})`（`:2269`）、`ctx.locale.bind(NS)`（`:2270`） | 兼容 |
| `configForms` | `dsh-client-ui-settings/lib/client.js`（`super(ctx, "configForms")`） | `ctx.configForms.get(ENTRY_ID)` + `form.subscribe`（`:2272`、`:2280`） | 兼容 |
| `remote` | Cordis 客户端运行时自带的 `ctx.remote`（`dsh-client-remote-connection` 与 `dsh-api-session-controller` 都 `inject: [... 'remote' ...]` 并直接 `ctx.remote.$on/$mount`） | `ctx.get?.('remote')?.$on('agent-preset/selected', …)`（`:2290-2295`，缺失时静默跳过） | 兼容 |
| `commandUi` | `dsh-client-ui-commands/lib/client.js`（`super(ctx, "commandUi")`），`register` / `popupSelect` 均在 | `/agy` 命令注册（`:4221-4233`） | 兼容，但见下条 |
| `sidebarRight` | `dsh-client-ui-sidebar-right/lib/client.js` 的 `ctx.reflect.provide('sidebarRight', controller)`，`openTabIn` / `openTab` 均在 | `serviceOf(ctx, 'sidebarRight')` 后优先 `openTabIn`、回退 `openTab`（`:2208-2235`） | 兼容 |
| `sidebarRightTabs` | 同包 `ctx.reflect.provide('sidebarRightTabs', tabs)` | `serviceOf(ctx, 'sidebarRightTabs')?.register?.(...)`（`:4067` 起） | 兼容 |

**唯一差异**：`commandUi.register` 的 `searchMode: 'fuzzy-label'`（`client.js:4233`）在 0.4 的 `dsh-client-ui-commands` 里已不再被引用（该包里 0 处 `searchMode`）。它是一个被忽略的未知字段 —— 不影响运行、不报错，只是那项「按模糊标签搜索」的提示不再由宿主设置生效。**不阻塞**；若要收敛，删掉这个字段即可，不需要改调用形态。

### 6.7 预设注册表：包拆分 + 四个方法异步（**不是 0.4 变更**，但补记核对过程）

复核意见把这组变化记成「0.4 把 `@deepseek-ai/dsh-agent-preset` 改名成 `-registry` 并异步化」。逐版本比对后**这个归因是错的**，事实如下：

| 事实 | 证据 |
|---|---|
| **不是重命名，是两个不同角色的包并存**：`dsh-agent-preset` 是**声明式预设行**（默认导出 `AgentPreset`，`static inject = ['agentPresets']`，`[Service.init]` 里 `ctx.agentPresets.register(config)`），`dsh-agent-preset-registry` 才是**服务实现**（`super(ctx, "agentPresets")`）。两者在 0.3.0-rc.4 与 0.4.0-alpha.1 **都存在**，`dsh-web-app/package.json` 两个版本都把两个包列为依赖 | 0.4：`dsh-agent-preset/lib/index.js:7-26`、`dsh-agent-preset-registry/lib/index.js:497`；0.3.0-rc.4 临时前缀内两份同名文件内容一致（`dsh-agent-preset/lib/index.js` diff = 0 行） |
| **拆分早于本包下界**：`v0.2.3-alpha.2/headless-session-preset/guide.zh.md:19,23` 已经在让 profile 自己插入 `agent-preset-registry` 行 | 该指南正文 |
| **四个方法在 0.3.0-rc.4 就已经是 `async`**：`list:649`、`resolve:676`、`retain:708`、`mount:762`（0.4 对应 `:648`/`:675`/`:707`/`:761`，仅整体前移 1 行） | 两个安装的各 `dsh-agent-preset-registry/lib/index.js` 直接 `grep -n "async (list\|resolve\|retain\|mount)("` |
| **同步接口两版一致**：`presetForSession`（0.3 `:542` / 0.4 `:541`）、`composedPreset`（`:793` / `:792`）、`serviceFor`（`:808` / `:822`）均同步、签名不变 | 同上 |

**对本插件意味着什么**：

- 服务名 `agentPresets` 两版相同，本插件只按服务名取用，包名变化与它无关。
- 桥接包装（`index.js:244-246`）本来就与同步/异步无关：
  ```js
  const wrap = (original) => function bridgedLegacyPreset(id, ...rest) {
    return original.call(this, id === 'agy' ? fallbackPreset() : id, ...rest)
  }
  ```
  它**原样返回** `original` 的返回值 —— `async` 方法时就是一个 `Promise`，调用方 `await presets.resolve('agy')` 拿到的仍是解析后的对象；`mount` / `retain` 同理。桥接自身不 `await`、也不把 Promise 当对象（它只改 `id`），所以 Promise 透传是天然的、不需要改动。
- 因为异步化发生在 0.3.0-rc.4（而我们早在 0.3.0-rc.4 上跑过 20/20 真机回归），它根本不是 0.4 的适配面。**结论：不受影响，且不构成风险。**
- 附带订正：`docs/VERIFICATION.md` 里「`agentPresets.list()` 在 0.4 变为 `async`（0.3 返回数组）」这句对 0.3 的描述不准确 —— 0.3.0-rc.4 的 `list()` 同样是 `async`，真机 `await` 之后才拿到数组。已在该文件改正。

### 6.8 `immediately: true` 与客户端脚本隔离（上一版审计漏项）

- **规则确实存在**：`dsh-client-modules/lib/index.js:1230-1232`
  ```js
  const isolationMode = entry.options.__unstable_enable_client_isolation ?? void 0;
  const isolation = parseClientIsolation(..., isolationMode);
  if (isolation.script && resolved.meta.immediately) throw new Error(`client-modules: ${resolved.packageName} is a stage-one (immediately) row and cannot isolate its scripts`);
  ```
  即：**声明 `immediately: true` 的 stage-one 行，不能在它的 Loader 行上开脚本隔离**。
- **触发条件比字面更窄**：`parseClientIsolation`（`:93-97`）只认 `'script' | 'style' | 'scriptandstyle'`，而报错条件只看 `isolation.script`。所以 `style` 隔离可以开，`script` / `scriptandstyle` 不行；字段缺省时 `NO_ISOLATION`（`:59-62`、`:94`），不会有默认值把它打开。
- **这是部署侧的约束，不是插件的**：`__unstable_enable_client_isolation` 是**消费方 Loader 行**的选项（profile 的 `cordis.patch.yml` / settings 写入的行配置），本包自己的 `package.json:109` 只是声明 `immediately: true`，并不声明隔离模式。当前 profile 没有任何行给 `dsh-agy-mode` 开脚本隔离，所以现在不受影响。
- **对本包意味着什么**：① 现在——不受影响；② 未来若某个 profile（或 DSH 默认模板）给客户端行开 `'script'` 隔离，本包这一行会**在加载期抛错**（整条 bundle 不挂载），而不是静默降级；③ 若确实需要脚本隔离，代价是必须去掉 `immediately: true`（stage-one 的同步可见性会变），属于产品取舍，不能两全。本轮不改 `package.json`（不在本次范围），只把约束写进审计，避免未来「升级后插件突然不加载」时无从回溯。

## 七、处置与改动清单

| 文件 | 改动 | 性质 |
|---|---|---|
| `package.json:90` | `engines.dsh`：`>=0.2.3-alpha.3 <0.4.0-0` → `>=0.2.3-alpha.3 <0.5.0-0` | **唯一的实质适配**（不改 `version`） |
| `config-http.js:1-47`、`:77-115` | 头部与 `rejectionFor()` 两段注释重写：Host 按 `auth`（缺省 `required`）在 handler 之前准入、`requestRejection` 自 `0.2.2-rc.2` 起已移除、禁止声明 `auth: 'anonymous'`；并新增「Host 已认证 ≠ 已授权 owner」一段，写明 owner 闸门判据、`peer === undefined` 才走回环兜底、以及为什么不能再调 `connection.admit(request)` | 注释级 |
| `config-http.js:104-115`、`:378`（handler 签名） | **owner 闸门**：`rejectionFor(ctx, req, peer)` 增加第 3 参；handler 改为 `(req, res, peer)` 并透传。`peer !== undefined` 时只认 `peer?.principal?.kind === 'owner'`（非 owner → 403；owner → 放行，不看 `remoteAddress`）；`peer === undefined` 维持原有 `requestRejection` / 回环兜底 | **行为变更**：新增 owner 授权闸门（收紧），同时 owner Peer 不再被回环地址拦下（放宽了「远程配对 owner」这一条，正是 FIX-10 的目标语义，见 6.1） |
| `orchestration-http.js:16-31`、`:100-106` | 同上：头部补 owner 闸门与「不要 `admit()`」的中英文说明，handler 改 `(req, res, peer)` | **行为加固** |
| `test/config-http.test.js:64-69` | 该用例的注释「host web server performs no auth of its own」同步订正为「旧宿主分支」 | 注释级 |
| `test/config-http.test.js`（新增 3 项） | 非 owner Peer → 403 且**不触达 bridge**（`updateGlobal` 计数 0、配置未变、`doctor` 也 403）；owner Peer → 200；`rejectionFor` 的三态矩阵（owner 放行 / 非 owner 403 / 无 peer 走回环） | 回归守卫 |
| `test/orchestration-http.test.js`（新增 2 项） | 非 owner Peer → 403 且**不执行控制动作**（`runtimeState.controls.interrupt` 未调用）；owner Peer → 200 且动作执行 | 回归守卫 |
| `test/dsh-compat.test.js`（改写） | 14 个用例 / 13 组守卫：① 随包源码（**从 `package.json#files` 动态推导**）不得出现 10 个已移除接口；② 推导本身正确 + `cordis.patch.yml` / `package.json` 确被扫描（补丁级移除项只有扫这里才拦得住）；③ **先剥注释再匹配**，并用合成样本证明注释不触发、代码命中仍触发、字符串与含 `//` 的正则不被误删；④ **第二轮复核的 7 个边界反例逐条回归**（模板插值内注释 / `return /foo[/*]bar/` / `/[//]/` / YAML 块标量里的 `#` / `don't` 撇号 / 正则内 `)` 提前闭括号 / 字符串里的假 `.on(`），命中与不命中两个方向都断言；⑤ 关键字表本身被钉住（`return|throw|case|in|of|typeof|void|delete|yield|await` 后可起正则、`}` 后可起正则、标识符与 `)` `]` 后按除法）；⑥ 剥离后 15 个随包 `.js` 一律等长、可被 `vm.SourceTextModule` 解析，且导出 / `ctx.on` / `ctx.tools.register` 计数 0 丢失；⑦ 真正 semver 边界（0.2.3-alpha.3 / 0.3.0-rc.4 / 0.4.0-alpha.1 / 0.4.0 / 0.4.99 通过，0.2.3-alpha.2 / 0.5.0-0 / 0.5.0-alpha.0 / 0.5.0 / 1.0.0 拒绝，并钉住比较器本身）；⑧ README 与 DETAIL 引用同一区间；⑨ 路由 `auth` 只允许缺省或 `'required'`，禁止 `'anonymous'`/`'deny'`；⑩ 关联服务键不得写成字符串点号形式（`ctx.get('connection')` 不匹配、属性访问不匹配）；⑪ `ctx.on`/`ctx.once` 第三参不得是布尔；⑫ 不得触 workspace 移除面（`workspaceRegistry`/`Workspace.path`/`IWorkspaces`/`useWorkspaces`/`workspace/follow`）；⑬ 无 peer 时仍只服务回环 + owner 闸门的正/负断言 | 回归守卫 |
| `README.md:93` | 兼容范围表述：新区间 + 门禁比较方式 + `-0` 哨兵语义 + 指向本审计 | 文档 |
| `docs/DETAIL.md:28`、`:63` | 兼容范围表述 + 新增「DSH 0.4 复核（v1.2.0）」一条，记录注释订正、owner 闸门与 FIX-10 收敛 | 文档 |
| `docs/VERIFICATION.md:246`、`:259`、`:267` | C6 第 3 行 `false/preset-default` → `false/global-default`；预设注册表「0.4 才异步 / 包改名」订正为两版一致、两包并存；远程配对的未覆盖说明改为「owner 闸门已落地，但仍未在真实远程配对下验证」 | 文档 |

本轮**实际改动范围**见上表；`docs/ROADMAP.md`、`ds_ROADMAP.md`、`package.json` 的 `version`、`node_modules` 未改动（`scripts/` 下只新增了 `smoke-dsh04/`，`release.sh` 未改）。

## 八、风险与交接

1. **`V1.1.1-FIX-10`（非 owner Peer 与远程配对）**：真实存在但**不是 0.4 回归**，自 `0.2.2-rc.2` 起就有；桌面/回环场景不受影响。修法已更正为：**消费 handler 第 3 参 `peer`，校验 `peer?.principal?.kind === 'owner'`**（owner 无论是否回环都放行，非 owner 403），**不要**再自己判 `remoteAddress`，**也不要**调 `ctx.get('connection').admit(request)` —— Host 已在调用 handler 前跑完 `webserver/authorize`，重跑是重复认证，且 `admit()` 同样可能返回非 owner Peer。owner 闸门本轮已落进代码，FIX-10 剩余部分是「非 owner 的远程策略」与真实远程配对下的真机验证。守卫测试现在锁的是「`auth` 只允许缺省或 `'required'`」（`'anonymous'`/`'deny'` 被拒），不再锁「必须完全不声明 `auth`」，与 DSH 第一方显式写 `required` 的惯例一致。
2. **0.3.0-rc.4 已由 QA-06 经临时前缀实测**：`npm --cache /tmp/agycache install @deepseek-ai/dsh@0.3.0-rc.4 --prefix /tmp/…` 装进临时前缀后，用同一套冒烟脚本跑出 **20/20 通过**（详见 `docs/VERIFICATION.md` 的「v1.2.0 DSH 0.4 冒烟」一节；本机 `app.asar` 里装的仍是 0.4.0-alpha.1）。因此本文件里凡标注 0.3.0-rc.4 的结论，除源码与升级指南外，还有一次真机回归作为背书。
3. **注释里的版本号有坑**：指南索引那句「vT is the release being left」与实证不符（第三节）。以后引用具体版本时，以「在已安装版本里能否查到该实现」为准，不要按索引那句字面推。
4. **鉴权依赖宿主页面已认证**：若某部署只挂 token provider 而页面尚未完成 cookie 交换，Host 会直接 401/503 —— 这是 Host 层行为，不是插件回归；排查时先看 `webserver/authorize` 的返回值，而不是插件日志。
5. **`agy models` 目录与 pi-ai 目录无关**（A7）：0.4 的模型目录变更不会影响三档模型的可选值，但如果 `agy` CLI 自身升级改了 id，那是另一条链路，需单独回归。
