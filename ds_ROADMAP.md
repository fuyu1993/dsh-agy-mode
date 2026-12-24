# dsh-agy-mode 优化路线图（ds_ROADMAP.md）

> 审查基线：**v1.0.3**（HEAD `30196f7`），2026-12-15。  
> 审查范围：仅根目录的源码、测试、`scripts/`、`package.json`、`cordis.patch.yml` 与 `README.md`；**未读取 `docs/` 下任何文件**。  
> 基线验证：`node --test` **288/288 通过**；`node --test --experimental-test-coverage` 报告 all files 行覆盖 97.21%、分支覆盖 86.84%（含测试文件本身；其中 `index.js` 分支 80.12%、`state-store.js` 83.81%、`config-runtime.js` 71.74%、`config-http.js` 77.73%）。当前 checkout 没有 `node_modules`，测试也没有导入依赖 schemastery 的 `config.js`，因此这组绿灯不覆盖下面若干配置加载与真实多进程路径。
>
> 行号均以该基线为准；优先级按“对质量闸门可信度与用户数据的影响”排序，而不是按代码量排序。
> 工作量缩写：**S** ≤ 半天，**M** 约半天到一天半，**L** 两天以上（单人估算，含测试）。

## 总览

| 编号 | 优先级 | 优化主题 | 工作量 | 主要收益 |
|---|---|---|---|---|
| P0-1 | P0 | 结构化评审结果 fail-closed | S | 畸形输出不再被当成 pass |
| P0-2 | P0 | 仓库配置信任校验防 gitignore 绕过 | S–M | 代理不能自写被忽略的 `.dsh-agy.json` 改规则 |
| P0-3 | P0 | 失败的工具调用也检查是否改盘 | S | 非零退出但已写文件的命令仍触发闸门 |
| P0-4 | P0 | 把 bash/pwsh 的 `workdir` 纳入脏检测 | S–M | 多 checkout 任务不再漏审另一目录 |
| P0-5 | P0 | 被裁剪/省略的 diff 不得静默签收 | M | 大改动不会“没看全却 pass” |
| P1-1 | P1 | 闸门状态按 cwd/epoch 收口，过期 pass 不入正常历史 | M | 多目录任务不丢 blocker，轮次上限不被绕过 |
| P1-2 | P1 | 状态存储跨进程互斥与读错误分类 | M–L | 两个窗口不再互相覆盖路由/闸门/花费 |
| P1-3 | P1 | 调用次数与软预算口径统一 | S | 无 usage 的调用也计入 `softCallLimit` |
| P1-4 | P1 | 客户端缓存/轮询生命周期修复（一组） | S–M | 一次 500 后不再被 304 锁死；改配置即时同步 |
| P1-5 | P1 | 场景预设不得重新启用已关闭档位 | S | 省钱关掉审核后不会被“一键场景”偷偷打开 |
| P1-6 | P1 | 对齐 DSH 0.3 Web 路由鉴权契约 | S | 已配对的远程会话不再被插件二次 403 |
| P2-1 | P2 | 配置 schema、依赖锁定与 CI 真实加载 | S–M | `config.js` 与 preset 漂移能被 CI 拦住 |
| P2-2 | P2 | 多窗口运行态副本与磁盘合并同步 | M | 另一个窗口写入的路由/预算/会话可被本进程看到 |
| P2-3 | P2 | Prompt 尾部预算与裁剪后的增量对比 | S–M | 超长 evidence 不挤掉评分规则；不误报 reverted |
| P2-4 | P2 | Git 特殊路径的 diff 保真 | S | 带引号路径不再在 `ignoreGlobs` 开启时丢失 |
| P2-5 | P2 | 评审文本 render→parse 往返完整度 | S | 多行 finding 与含空格路径在重启后仍可读 |
| P2-6 | P2 | 编排快照轮询热路径降本 | S–M | 2 秒轮询不再反复处理 800 事件并双重序列化 |
| P2-7 | P2 | 重启后的编排历史保真与事件窗一致性 | M | 重启后仍有精确 token/耗时/模型信息 |
| P2-8 | P2 | 快捷配置弹窗可访问性 | S | 键盘与读屏用户可完整开、改、存、关 |
| P2-9 | P2 | 配置接口的反馈、校验与来源优先级 | S–M | 失败不再显示成功；无效 session 不写脏状态 |

---

## P0：先修，直接关系质量闸门可信度

### P0-1 结构化评审结果必须 fail-closed

- **证据**：[`resolveVerdict`](./index.js#L180-L186) 只在存在 blocker/major、或 `verdict === 'fail'` 且 `findings.length === 0` 时返回 `fail`，其余一律 `pass`；[工具执行处](./index.js#L3103) 直接以它为准。
- **问题**：实测 `resolveVerdict({})`、`resolveVerdict({ verdict: 'error', findings: [] })`、`resolveVerdict({ verdict: 'fail', findings: [{ severity: 'critical', problem: 'x' }] })` 都返回 `pass`。缺失/未知的 verdict 会直接放行；findings 非数组会被当成空数组；未知 severity 会被忽略。`verdict:'fail'` 配非数组 findings 恰好仍会 fail，但 `pass` 或缺失 verdict 时这些畸形形状都会通过，与“判定规则由插件决定”的承诺相反。
- **建议**：把结构化结果当不可信输入做运行时校验：只接受明确的 `pass`/`fail` verdict、数组形式的 findings 和合法 severity 枚举，再按既有规则处理（`fail` 且仅 minor/nit 仍可记为 pass with notes）；缺失或非法 verdict、非数组 findings、未知/空 severity、缺 problem 一律报错或保持闸门关闭，不能默认 pass。不要只依赖 CLI 的 `--json-schema`。
- **验收**：上述畸形形状都有回归测试并保持未通过；合法的 `pass with notes` 行为不变。

### P0-2 仓库配置信任校验可被 gitignore 绕过

- **证据**：[`loadReviewRepoPolicy`](./index.js#L1293-L1322) 用 `git status --porcelain -- .dsh-agy.json` 为空 + `git diff --name-only <base> -- .dsh-agy.json` 为空来判 `trusted = true`。
- **问题**：已在临时仓库复现——`.gitignore` 忽略 `.dsh-agy.json` 后新建该文件，两条 git 命令都返回空，`trusted` 会成为 true。这个文件是 agent 可写的；一旦被信任，它的 `ignoreGlobs`/`downweightGlobs`/`rubric`/`focus` 会生效，打开 `allowRepoPreflight` 时其中的 `preflightCommand` 还会被执行。
- **建议**：改为以基线提交中的对象为准：先确认 `baseHead:.dsh-agy.json` 存在，再把当前工作区文件内容与该 blob 比对（或 `git hash-object` 对比），两者一致才 trusted；忽略文件、未跟踪文件、仅索引变更都不算“本任务前已存在且未改”。同时保留现有“文件被本次改动修改即降级”的行为。
- **验收**：被 `.gitignore` 忽略的新建配置仍降级；基线中存在且未改的 tracked 配置仍可信；修改/暂存/重命名均不可信；上述场景有测试。

### P0-3 失败的工具调用也要判断是否改了磁盘

- **证据**：[`tools/execute` 中间件](./index.js#L1808-L1838) 只在 `result.isError === false` 时执行标脏；[`gateFromEvents`](./orchestration-snapshot.js#L544-L557) 也把 `isError === true` 的 mutating call 直接跳过。
- **问题**：shell 命令可能已经写了文件但最终退出码非 0（格式化、生成器、测试写快照、提交钩子失败等很常见）；失败的工具结果会让闸门保持干净，收尾时不需要 `agy_review`。重启后从事件日志推导的闸门会犯同样的错误。
- **建议**：对 shell 工具无论 `isError` 与否都比较调用前后的 fingerprint；仅当两次读数都有效且相同才视为只读。直接文件工具若“可能已部分生效”的错误也按保守策略标脏；事件日志推导逻辑同步修改，区分“工具报错”和“没有副作用”。
- **验收**：`echo x > a && exit 1` 会标脏并触发收尾提醒；纯只读失败命令不标脏；重启后推导出的闸门与运行时一致。

### P0-4 把 bash/pwsh 的 `workdir` 纳入脏检测

- **证据**：[`resolveCwd`](./index.js#L940-L951) 只读取 `args.cwd`，否则用 session 的工作目录；中间件据此对 [`callCwd` 采样指纹](./index.js#L1694-L1725)。当前 DSH 的 bash 工具参数是 `workdir`（已从本机安装的 `dsh-tool-bash` schema 核对），不是 `cwd`。
- **问题**：会话目录在 checkout A，调用 `bash({ workdir: '../checkout-b' })` 修改 B 时，插件只对 A 采样，前后一致就提前返回，不标 B 为脏，也不要求对 B 评审。README 明确把“子代理在多个 checkout 工作”当作支持场景。
- **建议**：定位 shell 调用的真实工作目录（解析 `workdir`，相对路径基于 session workspace 绝对化）；文件工具的路径参数/多文件补丁的真实目标也尽量纳入映射；无法解析时保守地标记相关仓库。`dirtyCwds`、baseline 与 review 的 cwd 继续用同一规范化键。
- **验收**：A 会话通过 `workdir` 改 B 会标脏 B；在 B 调用 `agy_review` 能覆盖并清除该脏项；只读 `workdir` 命令不标脏。

### P0-5 被裁剪/省略的 diff 不得静默签收

- **证据**：[`collectDiff`](./index.js#L2078-L2095) 计算 `clipped`；`clipped` 目前只让[自适应快审拒绝降档](./agy-git.js#L359)，[`agy_review` 的判定路径](./index.js#L3103-L3160)并未因此降级；预算耗尽时 [`assembleReview`](./index.js#L3068-L3086) 会发一句“The change was omitted”后照常请求 verdict，裁剪后的部分 diff 也同样可以拿到 pass。
- **问题**：大 diff 或 requirements/evidence 很长时，agy 可以在没看全（甚至没看到）改动的情况下返回 pass，随后闸门打开。这是核心承诺的缺口，不只是体验问题。
- **建议**：把“部分评审”建模成显式状态：按文件分片复核并维护覆盖清单，或要求 `scope: "repo"`/用户明确放行；普通的 `pass` 只能覆盖已经展示的完整变更集。至少在结果中带 `partial` 与未覆盖文件，闸门不得把它当成完整签收。
- **验收**：构造超出预算的 diff 与超长 evidence，未分片补审或用户放行前都不会把闸门变成已通过；正常大小的评审不受影响。

---

## P1：稳定性和一致性

### P1-1 闸门状态按 cwd/epoch 收口，过期 pass 不入正常历史

- **证据**：[`gateOf`](./index.js#L627-L646) 的 `unresolved`、`findings`、`rounds` 是整个任务唯一一份；[`pass` 分支](./index.js#L1773-L1798) 只删当前 cwd 的脏项，却无条件清空上述共享字段并重置轮次。另外 [`recordReview`](./index.js#L3117-L3133) 发生在中间件检查 epoch 之前，过期 pass 已经写进历史，之后才由[中间件把闸门改成 stale major](./index.js#L1773-L1778)。
- **问题**：B 目录 fail 后 A 目录 pass，会清掉 B 的 blocker 并重置 `maxReviewRounds` 计数；面板还可能显示“最后一次评审 PASS”而闸门实际是 fail，轮次也会撞号。
- **建议**：`unresolved`/`findings`/`rounds` 归属到 cwd（或一次评审覆盖的 scope）；只有所有 dirty cwd 都通过才做全局清零。把“epoch 仍有效”的判断放进发布结果的同一条状态转换里：过期 pass 标为 stale/不入正常轮次，或直接不 record。面板与运行时只消费这一份最终状态。
- **验收**：B fail → A pass 后 B 的 blocker、轮次和提醒仍在；并发修改时历史与闸门都显示 stale 而不是 pass；跨目录不能重置轮次上限。

### P1-2 状态存储跨进程互斥与读错误分类

- **证据**：[`writeNow`](./state-store.js#L464-L500) 先读盘/合并（466–474）再写临时文件并 rename（477–484），整个读-合并-写没有锁；[`readDocument`](./state-store.js#L186-L205) 把 EACCES/EBUSY 等读取错误也当成 `missing`；Windows 的 [`replaceFile` copyFile 回退](./state-store.js#L438-L447) 可能让读者看到半个文件。现有双实例测试（`test/state-store.test.js:111` 附近）只是顺序交错，没有覆盖同时读旧 revision。
- **问题**：两个 DSH 窗口可同时基于 revision N 各写 revision N+1，后写覆盖前写刚提交的 routes/gates/会话；带锁文件的读取失败被当成“没有数据”，随后本地快照覆盖它；耗时统计的 pending delta 也可能在覆盖中丢失。这与文件头声称的“任意多个交错 writer 精确合并”不符。
- **建议**：用 `stateFile.lock`（`open(..., 'wx')` + 过期租约/退避）把整个读-合并-写包起来，写后校验 revision；只把 ENOENT 当作 missing，其他错误保留原文件并报可诊断状态；在 POSIX 上坚持 rename，Windows 用支持原子替换的 API 或明确锁住读端；为损坏文件保留 `.bak` 或隔离副本，避免自愈=清空。至少补齐并发与故障注入测试。
- **验收**：用 barrier 让两个 store 同时写不同 key 与 additive usage，最终两边的 key 都存在、计数相加不丢；注入 EACCES 不会覆盖原文件；损坏文件能显式恢复/隔离而不是静默重置。

### P1-3 调用次数与软预算口径统一

- **证据**：[`recordSpend`](./index.js#L676-L697) 在 `usage === undefined` 时直接返回；纯文本回答分支只 [`finishCall({ok:true})`](./index.js#L2547-L2558) 就返回，不调用 `recordSpend`；正常分支也只在有 `accountedUsage` 时[记账](./index.js#L2615)。而 [`evaluateCostGuard`](./config-model.js#L222-L242) 用的是 `spends.calls`。
- **问题**：CLI 没报 usage、纯文本回复或旧格式回复的成功调用都不增加 `calls`；`softCallLimit` 的告警因此少算，今日/近 7 日调用数也偏小。tokens 可以未知，但“调用发生过”是已知的。
- **建议**：把“调用计数”和“token 统计”拆开：每次结束时先计一次调用（是否包含失败/中止调用请明确写进注释与 UI），token 字段有则累加、无则跳过；确保内存 spend、磁盘 pending delta、日统计和软预算使用同一口径。
- **验收**：无 usage 的纯文本成功调用会让 `calls+1` 并能在阈值触发告警；续接且 usage 增量为 0 时也只计一次调用；tokens 不虚增。

### P1-4 客户端缓存/轮询生命周期修复（一组）

- **证据**：
  - 失败路径把 `snapshot` 置空、`unavailable` 置真，却保留 `revision`（[client.js:3358–3398](./client.js#L3358-L3398)）；下一轮带旧 `sinceRev` 收到 304 时只重排定时器、不 `notify`（[client.js:3360–3364](./client.js#L3360-L3364)），于是旧缓存无法自动恢复，只能手动点重试（[refresh](./client.js#L3523-L3525)）。
  - `load(sessionId, force)` 绕过 inflight 后仍无条件 `cache.set`（[client.js:1930–1946](./client.js#L1930-L1946)），较早的慢响应可以覆盖较新的强制刷新。
  - 插件页的 `SettingsCard.save` 只写 form（[client.js:766–775](./client.js#L766-L775)）或裸 `postConfig`（[client.js:835–838](./client.js#L835-L838)），不更新 `configStore`；而 `load(..., false)` 命中缓存即返回，导致会话头部胶囊与 `/agy` 仍显示旧路由。
  - `configStore.cache` 没有上限（[client.js:1909](./client.js#L1909)），与已经做了 LRU 的 snapshotHub 不一致。
- **建议**：失败时保留上一份可见快照或清掉 `revision`；304 时也保证当前订阅者收到状态；给每个 key 的请求加 generation/AbortController，只让最新请求提交；插件页保存后失效或更新 `configStore`（含 `refreshModels`/场景路径）；cache 做有界 LRU 并保留当前会话。
- **验收**：200→模拟 500→恢复 304 能自动重新显示实际快照；响应逆序到达时最新状态不被覆盖；插件页改模型后不刷新页面，胶囊与 `/agy` 立即同步；灌入 200 个 session 后缓存不超过上限。

### P1-5 场景预设不得重新启用已关闭档位

- **证据**：快捷弹窗的 [`applyPreset`](./client.js#L2223-L2227) 对每个档位写 `next[...Enabled] = true`；`/agy` 的[场景分支](./client.js#L3989-L3994) 构造 tier 时也硬编码 `enabled: true`。插件页场景（[client.js:807–833](./client.js#L807-L833)）已正确省略 `enabled`，[README 的承诺](./README.md#L294)是“场景只选模型与强度，不会把你手动关掉的档位重新打开”。
- **问题**：用户为了省钱关掉 review 后，从会话头弹窗或 `/agy` 点一个场景就会把它重新打开；两条入口与插件页行为不一致。
- **建议**：三处共用只包含 `model`/`effort` 的 scene payload；服务端合并 session routes 时保留未提交的 `enabled` 字段。补充全局写与会话覆盖两种作用域的测试。
- **验收**：先关闭 review，再分别从弹窗、`/agy`、插件页应用任一场景，`reviewEnabled` 仍为 false。

### P1-6 对齐 DSH 0.3 的 Web 路由鉴权契约

- **证据**：当前安装的 DSH 是 **0.3.0-rc.2**：`dsh-host-webserver` 的 `WebRoute` 有 `auth?: WebAuthenticationRule`（默认 `required`），且已无旧 `connection.requestRejection` 服务（在已安装包中检索不到该符号）。插件的[路由注册](./config-runtime.js#L465-L475)没有声明 `auth`，而 [`rejectionFor`](./config-http.js#L54-L76) 在找不到 `connection` 时只接受 loopback；相关注释（[config-http.js:9–13](./config-http.js#L9-L13)）仍称 Host 没有鉴权。
- **问题**：Host 已认证的、非回环的配对远程请求会被插件二次拒绝为 403，插件页/快捷配置/编排面板失效；注释也会误导以后的安全判断。按 `package.json` 的 `engines.dsh`，同一份代码还要支持没有 `auth` 字段的旧版 DSH。
- **建议**：按 Host 能力探测注册路由，优先显式 `auth: 'required'` 并把身份判定交给 Host 的 peer；只有旧版 Host 没有路由级鉴权时才保留现有 loopback 兜底。同步更新注释与鉴权测试（匿名必须失败，已认证远程应成功）。
- **验收**：在 DSH 0.3 上，已配对的非回环请求访问 config/orchestration 返回 200，匿名请求在 Host 层被拒；旧版 host 的现有测试不回归。

---

## P2：工程、性能与体验

### P2-1 配置 schema、依赖锁定与 CI 真实加载

- **证据**：[`config.js`](./config.js#L28) 导入 `@deepseek-ai/schemastery`，[package.json:85–87](./package.json#L85-L87) 也声明了依赖，但仓库没有 lockfile，当前 checkout 没有 `node_modules`；`npm test` 只跑 `node --test`（[package.json:30–37](./package.json#L30-L37)），从未导入 `config.js`。[publish workflow](./.github/workflows/publish.yml#L50-L53) 靠“测试不需要安装依赖”不执行安装。漂移测试在找不到 DSH 的 standard preset 时直接 skip（`test/preset-drift.test.js:75–80`），CLI 的 `check:drift` 也不在 CI 中。
- **问题**：schema 字段改名、默认值/volatile 误删、依赖升级破坏导入，都可能在 288 项全绿的情况下发布；preset 漂移在 Linux CI 不会拦住。
- **建议**：提交 lockfile，CI 用 `npm ci`；加 `config.js` 导入 + 默认值/volatile 字段契约测试和对 `npm pack` 产物的加载冒烟；把目标 DSH 的 `standard.patch.yml` 固定为 fixture 或显式安装，让 `check:drift` 成为必跑门。再补一个 push/PR CI（当前只有 tag 才触发），至少跑测试、`check:client`、`check:drift` 与核心模块分支覆盖率门槛。
- **验收**：在干净 checkout 上 CI 真正加载 `config.js` 并验证 schema；删掉一个 volatile、改错默认值或删掉任一标准 preset 条目都会变红。

### P2-2 多窗口运行态副本与磁盘合并同步

- **证据**：`createRuntimeState` 构造时从 snapshot 复制出独立的 `routes`/`budgets` Map，getter 读这份副本（[config-runtime.js:50–77](./config-runtime.js#L50-L77)）；store 的 `mergeFromDisk` 只更新 store 内部 Map（[state-store.js:362–392](./state-store.js#L362-L392)）。`index.js` 在 `apply` 时也捕获了这两个 Map（[index.js:422–429](./index.js#L422-L429)），并在挂载时一次性拷贝 conversations/baseHeads/spends（[index.js:514–523](./index.js#L514-L523)）。
- **问题**：即使 P1-2 把落盘写锁修好，另一个窗口写入的路由/预算/会话/花费在本进程仍看不到；本进程整值回写时还可能覆盖磁盘上更新的字段。多窗口支持只停留在文件层，没有到达读取者。
- **建议**：把 getter 做成对 store 的直读（在锁内读取/缓存失效），或给 store 增加 revision/变更订阅，让 runtimeState、preset 工作副本与面板在变更后重新 hydrate；回写路由/预算用字段级合并而不是旧对象整值覆盖。
- **验收**：实例 B 设置 route/budget，实例 A 的 GET/config 与工具读取立即得到相同值；A 随后只改预算不会抹掉 B 的 route；重启恢复与双实例测试都覆盖。

### P2-3 Prompt 尾部预算与裁剪后的增量对比

- **证据**：review tail 中的 `args.work`/`requirements`/`evidence` 和 `gate.findings` 文本没有归一化或长度上限（[index.js:2909–2913](./index.js#L2909-L2913)）；[`runAgy` 对 prompt 的兜底截断是从尾部切](./index.js#L2313)（stdin 路径见 [index.js:2347](./index.js#L2347)），[assembleReview](./index.js#L3070-L3084) 只给 diff 算空间。增量对比用的是裁剪后的 `collected.diff`（[index.js:3008–3024](./index.js#L3008-L3024)），保存的也是裁剪后摘要（[index.js:3138–3141](./index.js#L3138-L3141)）。
- **问题**：超长 evidence/历史 findings 会挤掉评分规则乃至 diff；上一轮因预算被裁掉、但实际仍存在的文件，下一轮会被报成 `reverted` 或误判 changed。
- **建议**：给 tail 每一段设上限并先裁剪低优先级内容（长 evidence 摘要、findings 走 `normalizeFindings`），为评分规则和 diff 保留最小预算；增量摘要改用裁剪前的完整 body，`clipped` 为真时抑制/标注增量结论。
- **验收**：传超长 evidence 仍保留评分规则并明确提示已截断；预算裁剪后的下一轮不出现假 `reverted`；有对应测试。

### P2-4 Git 特殊路径的 diff 保真

- **证据**：[`diffChunkPath`](./agy-git.js#L176-L181) 只匹配未加引号的 `diff --git a/… b/…`；[`splitDiffChunks`](./agy-git.js#L256-L263) 对解析不到路径的 chunk 直接 `continue`。开启 `ignoreGlobs` 时 [`collectDiff` 用 splitDiffChunks 重建 body](./index.js#L2033-L2045)，这些 chunk 会被丢掉；增量 digest 同样看不到它们。
- **问题**：即使传了 `-c core.quotepath=false`，含 tab、换行、反斜杠、引号等字符的路径仍会被 Git 引号化；这样的文件在仓库配置启用了忽略规则时会从评审内容中消失，而不是仅仅被忽略计数。
- **建议**：让 diff header 解析支持 Git C 风格引号路径；无法解析的 chunk 宁可保留并标注未知路径，也不要丢弃；`ignoreGlobs` 匹配前先解码路径。补 tab/引号/反斜杠/中文路径测试。
- **验收**：含 tab 等特殊字符的改动在 `ignoreGlobs` 开启时仍出现在发往 agy 的 diff 与增量摘要里；真正命中 ignore 的路径才被剔除。

### P2-5 评审文本 render→parse 往返完整度

- **证据**：[`review-parser.js`](./review-parser.js#L54-L95) 每个 finding 只取首行，`looksLikePath` 要求路径不含空白；[`renderReview`](./index.js#L296-L312) 又没有把 problem 折成单行，因此多行 problem 在渲染后丢失后半段，含空格的 `file:line` 无法在重启后的面板还原。现有解析器只被用来从工具结果文本还原历史。
- **建议**：要么在渲染前把 problem 规范成单行（并注明截断），要么解析支持续行；路径匹配允许空格并优先从右侧解析 `:line`；长期让工具结果携带机器可读元数据，文本解析仅作旧数据回退。
- **验收**：`renderReview → parseReviewText` 对多行 problem、带空格路径、`:line` 都得到与运行时一致的 finding；面板的运行时与重启推导结果一致。

### P2-6 编排快照轮询热路径降本

- **证据**：[`readSessionEvents`](./orchestration-snapshot.js#L55-L75) 每轮取最多 800 条事件并重建 calls/reviews/plans/steps；[`orchestration-http.js`](./orchestration-http.js#L206-L207) 对包含所有字段的 payload 先 `JSON.stringify` 再 SHA-256，[`sendJson`](./config-http.js#L30-L38) 又序列化一次；运行中每 2 秒一次（[client.js:73–76](./client.js#L73-L76)）。
- **问题**：长任务的面板即使没有变化也要重复做 O(事件数 + 快照大小) 的投影和双重 JSON 序列化；2 秒轮询下会成为 Host 的持续 CPU 开销。
- **建议**：先加一个 1000+ 事件基准；按 `record.revision + 事件 seq + 路由/预算/live 子进程等输入` 缓存构建结果与序列化字节，哈希复用同一字符串；session 事件按增量投影或仅在 seq 变化时重建；304 比较放在最便宜的键上。若仍不够，再把空闲轮询调慢或改成推送。
- **验收**：无变化的轮询不重新投影事件、不重复序列化；1000+ 事件下基准显示明显下降；ETag/304 行为与现有测试不变。

### P2-7 重启后的编排历史保真与事件窗一致性

- **证据**：内存 `record.calls/reviews` 重启即空，面板从事件日志解析渲染文本推导（[orchestration-snapshot.js:275–390](./orchestration-snapshot.js#L275-L390)），因此丢失精确的 model/effort/ms/tokens/adaptive/preflight，只能拿到粗略数据。另外 [`MAX_EVENT_TAIL = 800`](./orchestration-snapshot.js#L35) 只取尾部；没有 `turn/start` 时 [`latestTurnWindow` 返回 open=false](./orchestration-snapshot.js#L111-L136)，`buildSteps` 却仍把无结果步骤标 ACTIVE（[buildSteps](./orchestration-snapshot.js#L226-L231)），而 `callsFromEvents` 会全部标 canceled（[callsFromEvents](./orchestration-snapshot.js#L330-L333)）——长 turn 超过窗口时会自相矛盾；`snapshotEvents` 回退路径也未截断。
- **建议**：在状态文件旁持久化紧凑的评审/调用日志（id、tier、model、effort、耗时、tokens、verdict、cycle、scope、覆盖范围、时间戳），重启后面板优先读它、事件日志仅补充；事件窗至少保证判断 turn open 时向前回溯找到 `turn/start`，fallback 也按尾部截断。
- **验收**：模拟重启后仍有带 model/effort/tokens/ms 的历史评审；构造 801+ 事件的未结束 turn，steps 与 calls 的状态不再互相矛盾。

### P2-8 快捷配置弹窗可访问性

- **证据**：[快捷配置 dialog](./client.js#L2287-L2291) 有 `role="dialog"`/`aria-modal`，但没有 `aria-labelledby`，没有初始聚焦、Tab 焦点圈闭和关闭后的焦点还原；模型输入/强度选择（[client.js:2345–2366](./client.js#L2345-L2366)）没有 `<label>` 关联；策略数字输入框（[client.js:1776–1808](./client.js#L1776-L1808)）只靠附近 span 文字。Esc 关闭与部分键盘展开已有测试。
- **建议**：补 `aria-labelledby`/`aria-describedby`，打开时聚焦首个可操作控件并做 Tab 圈闭，关闭时返回到触发按钮；所有输入关联 label（可用 `htmlFor`/`id` 或包裹式 label）；开关与错误提示用读屏可读的语义属性。
- **验收**：仅用键盘可完成打开→修改→保存→Esc 关闭并回到触发点；读屏能读出名、状态、错误；加入静态/渲染层面的可访问性回归检查。

### P2-9 配置接口的反馈、校验与来源优先级

- **证据**：
  - [`refreshModels` 分支](./config-http.js#L376-L380) 忽略 `probeModels()` 的 boolean 结果（失败路径见 [config-runtime.js:254–291](./config-runtime.js#L254-L291)），CLI 未登录/超时/写 settings 失败仍返回 200 与旧 catalog。
  - [`inspectSession` 对未知 sessionId](./config-http.js#L171-L184) 返回 `rootId = sessionId`、`isBlank = true`，于是[会话级写入分支](./config-http.js#L382-L406) 会接受并持久化无主的 routes/budget，占用 200 个 root 的上限。
  - [`readPreflight`](./config-model.js#L111-L121) 恒返回 `timeoutSeconds: 180`，而 [`resolvePreflight`](./index.js#L1098-L1132) 把 Host 值排在 preset 行之前，导致 `agy-planner` 行配置的预检超时永远不会生效；repo/review/cli/guardrails 也有类似的“默认值遮蔽回退”。
- **建议**：`refreshModels` 返回结构化 `{ refreshed, reason }` 或非 2xx，失败不更新时间戳并让 UI 展示原因；写入会话级覆盖前确认 session 存在（不存在返回 404/400），清理无效 id 的条目；显式区分配置“未设置”和“已设默认值”，要么让 preset 行回退真正生效，要么删除回退承诺并写明字段只归 Host 管。
- **验收**：probe 失败时前端显示失败且 catalog 不变；向未知 sessionId 写 session scope 不改状态；Host 未设某字段时 preset 行的值按文档生效，显式 Host 值优先。

---

## 已有护栏：不要推倒重来

这些是当前实现已经做得好的方向，后续修复应保留并补测试，而不是重写掉：

- **闸门基础**：epoch 防并发改动、按 cwd 的 `dirtyCwds`、shell 前后 fingerprint、失败轮次上限、人工放行带原因、闸门持久化。问题集中在边界输入（P0-3/P0-4/P0-5/P1-1），不是方向错。
- **持久层基础**：temp+rename、revision/writerId、逐键 dirty 合并、spend 的 pending delta、200 root / 400 baseHead / 30 天上限。先补互斥与错误分类（P1-2），再谈替代存储。
- **评审与成本**：diff-first、预检默认关闭且仓库 preflight 需要可信 provenance、自适应快审默认关闭且源码小改另需 opt-in、流式解析与 stdin→argv 回退、会话复用与 usage 水位线、token 计入 thinking、缓存命中率口径 `cached/(input+cached)`。
- **仓库策略**：`.dsh-agy.json` 不跟随符号链接、限制 32KB 与字段长度、忽略 `allowedRoots`、glob 线性编译；只缺“被忽略文件”的信任证明（P0-2）。
- **客户端**：每会话共享 snapshotHub、可见性暂停、同会话单请求、channel LRU、304（已有测试）、中英文 key 对齐、review-parser 共享块自动同步；缺的是失败与并发请求收口（P1-4）和可访问性（P2-8）。
- **测试**：288 项通过、核心模块行覆盖率高、有回归用例意识；缺的是真实多进程、schema 加载、DSH 0.3 路径与上述畸形输入的测试。

## 建议落地顺序

1. **第一批（质量闸门兜底，P0 + P1-1）**：先写会红的回归测试，再修 P0-1 到 P0-5 和闸门状态机归属。这一批完成前，不建议在大任务/多 checkout 场景宣传“闸门必审全”。
2. **第二批（可靠、可恢复、兼容，P1-2 到 P1-6）**：先做 state-store 互斥与错误分类，再修调用计数、客户端缓存/轮询、场景开关和 DSH 0.3 路由鉴权；顺手完成 P2-2 的内存同步。
3. **第三批（工程防线与体验，P2）**：把 config schema、lockfile、漂移检查纳入 CI，再处理大 diff/prompt 保真、轮询性能、重启历史、可访问性与配置 API 语义。

> 不建议当前投入的方向：重写前端框架/引入构建器、给本地状态文件上云或加密、增加新的 agy 工具或档位。当前问题集中在“闸门边界情况、状态竞争、跨入口缓存不同步”，先把这些做扎实收益最高。
