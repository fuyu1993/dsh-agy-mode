# `smoke-dsh04` — real-DSH smoke for `dsh-agy-mode`

一份可重跑的冒烟脚本：在**隔离的 `DSH_HOME`** 里，用**真实 DSH 二进制**验证本包能装上、能加载、`agy-planner` 真的激活了、配置接口能用、跨模式激活正确、重载后状态还在、编排快照完整。

> **本套件会随 npm 包发布**：`package.json#files` 含整个 `scripts/` 目录，所以 `npm pack` / `npm publish` 产出的包里就有 `scripts/smoke-dsh04/`（含 `smoke.mjs`、`probe/index.js`、`prepare-dsh-version.sh`、本 README）。这是**有意保留**的：装上本包的用户可以用它对自己的 DSH 做一次真实自检（换 DSH 版本、换平台、怀疑插件没加载时最有用），不需要从仓库另取脚本。它只依赖 `node:` 内置模块，跑在自己的隔离 `DSH_HOME` 里，不会碰用户正在用的 profile。

它不碰运行中 DSH 的真实 profile（`~/.dsh`、`~/.dsh/profiles/desktop`），不改仓库源码，不依赖任何第三方包（只用 `node:` 内置模块）。跑完自动清理临时目录（`--keep` 可保留现场）。

## 快速开始

```sh
# 当前 PATH 里的 dsh（例如桌面版 0.4）
node scripts/smoke-dsh04/smoke.mjs

# 指定版本：先装到临时前缀，脚本会打印要用的 --dsh-cmd
scripts/smoke-dsh04/prepare-dsh-version.sh 0.3.0-rc.4 /tmp/dsh-030
# → 形如 ELECTRON_RUN_AS_NODE=1 "<DeepSeek Harness 可执行文件>" "/tmp/dsh-030/.../lib/bin.js"

node scripts/smoke-dsh04/smoke.mjs --dsh-cmd '<上面打印的命令>'

# 保留现场便于事后看日志与 report.json
node scripts/smoke-dsh04/smoke.mjs --home /tmp/qa06-04-home --keep
```

退出码：全部通过 `0`，有任一失败 `1`。

## 参数

| 参数 | 说明 |
| --- | --- |
| `--dsh-cmd <cmd>` | 运行 DSH CLI 的命令，默认 `$DSH_CMD` 或 `dsh`。可以带空格（路径被 `sh -c` 处理），也允许带 `VAR=value` 前缀。 |
| `--home <dir>` | 使用的 `DSH_HOME`，不存在会创建。默认在系统临时目录下新建。**脚本只对它读写。** |
| `--profile <name>` | 装进哪个 profile，默认 `web`。 |
| `--timeout <s>` | 等一次 boot 打印 URL 的秒数，默认 `120`。 |
| `--pack-only` | 只 `npm pack` 出 tarball 后退出。 |
| `--keep` | 保留 `DSH_HOME` 与日志（默认跑完删除）。 |
| `--json` | 只输出 JSON 报告（便于 CI 抓取）。 |

## 环境变量

一般不用设；需要覆盖时：

| 变量 | 作用 |
| --- | --- |
| `DSH_CMD` | 同 `--dsh-cmd`（命令行参数优先）。 |
| `npm_config_cache` | npm 缓存目录。默认 `/tmp/agycache`，因为本机 `~/.npm` 可能被 root 占用而 EPERM。`prepare-dsh-version.sh` 用 `NPM_CACHE`。 |
| `DSH_NODE_EXECUTABLE` | `prepare-dsh-version.sh` 用它挑一个满足 CLI `engines.node` 的 Node；桌面版装的是 Electron-as-Node。**不设也能跑**：脚本会回退到桌面版可执行文件，再回退到 `node`。 |

脚本自己设置这些（不要手动覆盖）：`QA06_PROBE_OUT`、`QA06_PROBE_CWD`、`QA06_PROBE_PRESETS`、`QA06_PROBE_GENERATION`。每次 boot 都会重新生成，避免读到上一次的旧文件。

## 检查项

编号与 QA-06 清单一致，输出里逐条 `[PASS]/[FAIL]/[SKIP]`。共 **20 项**：原 QA-06 的 A1–E11 共 18 项，加上本轮补的 **F1/F2**（`agy-planner` 激活的正面证据）。

| 编号 | 含义 | 判定方式 |
| --- | --- | --- |
| A1 | 打包 + 安装 | `npm pack` 出 tgz，`dsh plugin --profile <p> add <tgz>` 退出码 0，且 profile `package.json` 出现依赖 |
| A2 | 补丁组合 | `dsh --profile <p> --dump-config` **退出码 0**，且输出里同时有 `agy-planner-config` 与 `agy-planner` 两行，无解析/找不到模块错误 |
| A3 | 真实启动 | `dsh --profile <p> --no-open --port 0 --host 127.0.0.1` 起得来，首页 200，日志里无插件加载错误。判定包含 `did not activate`、`startup failed`、`failed to import`、`skippedBundles`、`incompatible`、`TypeError`、`ReferenceError`（前三条是 DSH 自己的激活失败告警文案） |
| B4 | 配置接口读 | `GET /api/agy-mode/config` 200，含 `active`/`activeSource`/`defaults.activation` |
| B4a | 路由鉴权策略 | 无 cookie 请求被拒（401/403 之一），带页面 cookie 请求 200。**两者都要**：只测一边证明不了策略 |
| B5 | 配置行 + bundle 注册 | `agy-planner-config` 行的 **5 个** volatile 字段全在；包出现在 `dsh.profile.bundles`。两项都进判定（以前只打印 `bundle listed=` 不算数） |
| C6 | 跨模式激活 | 四个预设（Standard / PTC / Creator / Minimal）各建真实会话，先用默认值读，再把 `defaultPresets` 设成 `ptc,cordis,minimal` 读一次；另测会话级显式开关 |
| C7 | 子会话继承 | 子会话（`parentSession` 指向根）经配置接口解析出的 `rootId` 是根，且继承根的激活态 |
| C8 | 旧 `agy` 预设 | `header.agentPreset === 'agy'` 的会话仍报 `activeSource: legacy-preset`；显式关掉后报 `session` |
| D9 | 重启保持 | 停进程再起：配置接口 `status === 200` **且 `ok === true`**，全局默认与会话级覆盖都还在；两条路由都重新注册（配置侧必须 200+`ok`，编排侧 200 时校验 `sessionId`/`active`，404 时必须是它自己的 `session not found`） |
| D10 | 禁用再启用 | `dsh plugin remove` 后再 `add`，重启后接口 200 **且 `ok === true`**、`active` 是布尔值，日志里无重复路由 |
| E11 | 编排快照 | `GET /api/agy-mode/orchestration?sessionId=…` 200，`sessionId` 与请求**一致**、`active === true`，`seats`/`steps`/`budget`/`derived` 齐全；数据型区块按实际情况记录 |
| **F1** | 探针自身可信 | 探针结果 `ok === true`、`errors` 为空、`resolve('agy')` 解析成 `standard`。C/E 系列全靠这份结果，探针半途失败时它们会评估一张空矩阵，所以探针自己的结论单列一项 |
| **F2** | `agy-planner` 真的激活了 | 正面证据（只有 `index.js` 那一行能产生）：①五个 `agy_*` 工具已注册；②一个**当时确实处于关闭态**的会话，其工具目录里**没有**它们，经运行时开关打开后**有**（`tools.restrict` 的隐藏/放开，前后同一个 Agent，只有激活态变了）；③`agyRuntimeState.controls` 由 planner 发布（四个控制函数存在，且 `interrupt`/`resetConversation` 无副作用实调返回 `{interrupted:0}` / `{hadConversation:false}`）；④两个提示词上下文与 `agy_startup_policy` 变量已注册，且只对激活会话渲染出非空文本。探针会把自己改的会话开关**还原成原值**，不动冒烟自己写入的状态 |
| Z1 | 不残留端口 | 每次 boot 记录 `--port 0` 分配到的端口，收尾逐个 `lsof` 复核；有残留判 **fail**；`lsof` 不存在/报错/超时（无法证明）判 **skip** 并写明原因，**不会**把「没查」当「查过没问题」 |

### 为什么必须有 F1/F2

`/api/agy-mode/config`、`/api/agy-mode/orchestration` 这些路由**全部由 `agy-planner-config` 注册**（`config-runtime.js`），不经过 `index.js`。所以只测 HTTP 面的话，即使 `index.js`（插件主体，约 3.9k 行）在某个 DSH 版本上整行瘫痪——五个 `agy_*` 工具没注册、系统提示词没注入、质量闸门没挂载——A1–E11 依然可能全绿。F1/F2 就是补这个缺口的：它们读的是只有 `index.js` 跑完 `apply()` 才会出现的证据。

反向验证（本套件自己验证过）：在 `index.js` 的 `apply()` 开头临时插一句 `throw new Error('probe-break')` 后再跑，A3 报 `did not activate`、F2 报工具体系缺失，套件退出码 1。

## 输出

- 人类可读逐项结果打到 stdout。
- 机器可读报告：`<DSH_HOME>-work/report.json`（每个检查的 `status`/`detail`/`extra`）。
- 每次 boot 的完整日志：`<DSH_HOME>-work/boot-N.log`。
- 组合后的配置树：`<DSH_HOME>-work/dump-config.yml`。
- 探针结果：`<DSH_HOME>-work/boot-N.probe.json`。

`--keep` 时这些以及 `DSH_HOME` 本身都会留下，方便复核。

## 探针（`probe/`）

`probe/index.js` 是一个**只为冒烟存在**的 Host 行，通过 `--patch <overlay>` 叠加进 profile，**不写进** profile 自己的 `cordis.patch.yml`（那个文件会被 settings 服务写，混在一起会互相踩）。

它为什么必须存在：插件从**真实 DSH 会话**的 `header.agentPreset` 与任务根解析激活态，配置接口无法凭空造出这种会话。探针只调用 DSH 自己的 `ctx.agents.create` + `ctx.agentPresets.mount`（与 `@deepseek-ai/dsh-cua-mcp` 同一条路径），然后：

1. 按 Standard / PTC / Creator(`cordis`) / Minimal 各建一个会话；
2. 建一个 `header.agentPreset: 'agy'`、实际挂 `resolve('agy')` 解析出来的预设的**旧会话**（解析不出 id 时**记错并判失败**，不再静默挂 Standard）；
3. 建一个 `parentSession` 指向 Standard 根的**子会话**；
4. **采集 `agy-planner` 的激活证据**（F2 的输入）：
   - 用 `tools.names()`（0.3/0.4 都有）确认五个 `agy_*` 已由 Host 层注册；
   - 找一个**当时确实处于关闭态**的会话，读它 `tools.getAll(agent)` 的目录（应无五个工具），再通过 `agyRuntimeState.setActivation(id, true)` 打开——这条路径正是快捷开关走的那条——重读同一 Agent 的目录（应有五个工具），最后把会话开关**还原成原值**；
   - 读 `agyRuntimeState.controls`，并实调 `interrupt(undefined)` / `resetConversation(undefined)`（对未知任务是文档化的 no-op，返回 `{interrupted:0}` / `{hadConversation:false}`）证明闭包真的挂上了；
   - 从 `systemPrompt` 的注册表读 `agy-mode-collaboration` / `agy-mode-startup-policy` 与 `agy_startup_policy` 变量，并分别对「关闭态」和「打开态」渲染长度：应为 `0` 与 `>0`；
5. 把会话 id、名册信息与上述证据写进 `QA06_PROBE_OUT`。

两个已适配的 DSH 差异：

- `agentPresets.list()` 在每个受支持版本上都是 **async**（`0.3.0-rc.4` 就已经是，从未返回过裸数组），所以探针 `await` 并做形状检查；这只是环境事实，插件源码从不调它。
- `ctx.inject` 在依赖服务被替换时会重跑，所以探针是**幂等**的：会话已存在就复用，不重复创建、不报错。
- 重启后的那一代进程里会话并未 resume，没有 live Agent：探针明确记一条 `note`（证据在创建会话的那次 boot 采集），不编造也不报假错。

写文件前会先等 `agy-planner` 挂载完成（最多 15 s：五个工具已注册且 `controls` 已发布），避免把「还没加载完」误报成「没激活」。

## 已知边界

- **只验证 Host 服务与 HTTP 面**：桌面 GUI 里的胶囊点击、插件页表单渲染、`/agy` 面板像素表现不在本脚本范围内（需要人在真实桌面里点）。报告里按「未覆盖 + 原因 + 替代手段」记录。
- C6 的四个预设是**真实 Host 会话**，但本脚本**不验证客户端 bundle 在浏览器中的挂载**，只验证 Host 侧接口与服务面（**首页 `200` 不能作为「客户端 bundle 已加载」的证据**）。客户端 bundle 的挂载需要人工 GUI 冒烟，或另做 HTTP 下发探测，本脚本两者都没做。
- 远程配对鉴权（v1.1.1 的 FIX-10）**不在**本脚本范围；负面用例只测回环。
- `agy` CLI 的登录与真实模型调用不在范围内：冒烟不发送 prompt，因此不需要 `DEEPSEEK_API_KEY`。
- **F2 依赖 DSH 自身的三处接口**：`tools.names()/getAll()`、`systemPrompt.layers.merge()`（注册表视图）、`agyRuntimeState.controls`。DSH 若改名或改形，F2 会**明确判失败**并说明缺哪一块，而不是静默放过；那时需要同步更新 `probe/index.js`（`readRegistrations` / `readPromptRegistry` / `readControls`）。
- **Z1 依赖 `lsof`**：没有 `lsof`（精简 Linux、Windows）或它报错/超时时，Z1 判 `skip` 并写明「无法验证」——仍然能拦住「有残留」，但无法证明「没有残留」。这是刻意的：不把「没查」当「查过没问题」。
- 通用 `run()` 的超时只杀 `sh -c` 的 shell 本身（`npm pack`、`dsh plugin add` 这类短命令）；只有 boot 路径按**进程组**收尸，因为只有它会长驻并占端口。
