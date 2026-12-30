# 开发指南 / Development Guide

> 当前版本：`v1.8.0`（2026-12-30 发布）
>
> 本文只描述当前有效的定位、架构、开发流程与维护约定。已完成版本的规划与逐版本验证记录已移至 [docs/archive/](./archive/)。
>
> 关联文档：[文档索引](./README.md) · [架构与交互说明](./DETAIL.md) · [验证基线](./VERIFICATION.md) · [贡献与发布](../CONTRIBUTING.md)

## 1. 定位与设计原则

`dsh-agy-mode` 在 DSH Host 层提供外部规划、评审与质量闸门：本机 `agy` 只读地做判断，DSH 执行与验证。插件不镜像或覆盖任何宿主预设，可叠加在 Standard / PTC / Creator / Minimal 与自定义预设之上。

- **判断与执行分离**：`agy` 始终以 `--mode plan` 及权限防御参数运行，不写文件、不执行改动。
- **跨模式零侵入**：未开启协同的会话不注入提示词、不拦截收尾与子代理、不触发 git/fs 采样，且隐藏全部 `agy_*` 工具。
- **闸门 fail-closed**：只接受通过运行时校验的结构化评审；存在 `blocker` / `major` 时闸门关闭，模型没有放行工具，人工控制仅由用户点击触发。
- **零后台轮询 CLI**：自检、模型目录、额度、会话列表与服务端状态只由用户手动触发，或随正常调用惰性触发。
- **仓库配置只收紧、不放宽**：`.dsh-agy.json` 永远不能放宽 `allowedRoots`、脱敏规则或绕过预检确认。

## 2. 官方合规红线

插件只通过未修改的官方 `agy` 二进制及其受支持接口工作，后续开发必须保持以下边界：

1. 不读取、解析或复用 OAuth 凭证，不直连后端接口；额度、会话与模型信息一律走官方 CLI。
2. 不演进为裸模型代理，不提供供外部循环消费的推理 HTTP 端点；Web 路由只服务已认证 owner 的配置、只读视图与人工控制。
3. 个人 OAuth 仅限单人本机使用；团队 / CI 场景必须走官方 API 计费路径。
4. 不使用未公开的内部 flag，不绕过 Google Workspace / Gemini Enterprise 管理员策略与模型白名单。

## 3. 架构与模块地图

### Host 挂载

`cordis.patch.yml` 只声明两行 Host 服务：

- `agy-planner-config`（`dsh-agy-mode`）：配置行，`config.js` 注册 volatile 配置、默认值读取器与共享运行态；
- `agy-planner`（`dsh-agy-mode/planner`）：运行时，`index.js` 组合各 `planner/*` 模块并注册工具、钩子与系统提示词。

### 服务端模块

| 区域 | 模块 | 职责 |
|---|---|---|
| 配置与状态 | `config.js`、`config-model.js`、`config-runtime.js`、`config-http.js`、`state-store.js` | 配置 schema / 纯解析、激活判定、运行态与 HTTP 路由、任务状态持久化 |
| 规划运行时 | `index.js`、`planner/{workspace,settings,consult,review,gate,delegation,tools,activation}.js` | 组合根、工作区解析、工具实现、评审与闸门、子代理守卫、按会话激活 |
| 安全与评审 | `planner/{redaction,preflight-security,cli-policy,evidence-parser,prompt-budget}.js`、`review-core.js`、`review-profiles.js` | 脱敏、预检隔离与证据解析、官方只读参数、提示词预算、共享评审核心 |
| 编排与观测 | `orchestration-{store,history,snapshot,http}.js`、`planner/account.js` | 内存记录、持久化历史、快照组装、HTTP / SSE 路由、额度查询 |
| 共享纯函数 | `shared.js`、`agy-git.js`、`repo-config.js`、`review-parser.js`、`stream-parser.js`、`agy-contracts.js` | 通用工具、Git diff / 指纹、仓库策略与 schema 源、评审文本解析、流式解析、CLI 能力契约 |
| Headless CLI | `bin/dsh-agy`、`headless-review.js` | 不依赖 DSH 运行时的评审入口，复用 `review-core.js` |

### 客户端与生成物

- `src/client/*` 是客户端源码（入口 `entry.js`，含设置页、快捷弹窗、编排面板、工具卡与快照通道）；
- `client.js` 由 `scripts/build-client.mjs` 生成，**不要直接编辑**；改动源码后运行 `npm run sync:client`（同步共享解析块并重建产物）；
- `review-parser.js` 与客户端共享解析块由 `scripts/sync-client-shared.mjs` 保持逐字节一致，`npm run check:client` 会守卫漂移；
- `schema/dsh-agy.schema.json` 由 `repo-config.js` 的 `REPO_CONFIG_SPEC` 生成，改动后运行 `npm run build:schema`。

## 4. 开发流程与常用命令

```bash
npm ci
npm test                     # 全部单元测试与契约守卫
npm run test:coverage        # 覆盖率门槛：行 90 / 分支 80 / 函数 85
npm run check:client         # 共享块与 client.js 生成物一致性
npm run check:patch          # cordis.patch.yml 结构与导出一致性
npm run check:schema         # .dsh-agy.json schema 一致性
npm run preview:ui           # 生成本地静态界面预览
npm run release:check -- --notes notes.md
npm run release       -- --notes notes.md
```

- `test/` 按 `.gitignore` 保持本地未跟踪，不随包发布；修改代码时同步补充对应回归。
- 客户端改动：编辑 `src/client/` → `npm run sync:client` → `npm run check:client`。
- 仓库策略改动：编辑 `repo-config.js` → `npm run build:schema` → `npm run check:schema`。
- DSH 兼容冒烟：`scripts/smoke-dsh04/`（隔离 `DSH_HOME` 的跨版本脚本）。
- 提交信息、发布说明与发布顺序见 [CONTRIBUTING.md](../CONTRIBUTING.md)。

## 5. 关键契约（不要破坏）

- **激活优先级**：会话显式覆盖 > 预设默认（`defaultPresets`）> 全局默认（`enabledByDefault`）；子会话归到任务根继承，子代理永远不可见、不可调用 `agy_*` 工具。
- **闸门**：结构化输出校验失败即报错并保持关闭；`blocker` / `major` 使闸门失败；仅用户可通过面板中止、重置会话、接受停滞、重置轮次。
- **评审输入**：默认送真实 diff；大改动按 `largeDiffMode: repo` 自动转单次仓库评审，`strict` 保留裁剪与 `PARTIAL REVIEW` 锁门。
- **安全边界**：送审内容统一脱敏；敏感文件只报路径；仓库来源的预检命令需用户按命令哈希确认一次；仓库配置被本次改动修改时该层规则失效。
- **持久化**：`$DSH_HOME/agy-mode-state.json` 使用原子替换与读-合并-写；闸门的持久化半份跨重启恢复；编排历史另存于 `${stateFile}.history/`。
- **路由鉴权**：config / orchestration 路由使用 Host owner 闸门；POST 额外做同源校验。
- **共享解析**：服务端与客户端使用同一份 `review-parser` 逻辑，禁止只手改生成块。

## 6. 当前状态与暂缓事项

- v1.8.0 的规划条目已全部完成并归档，当前没有进行中的版本条目。
- **暂缓**：`PERF-01` 第二阶段——常驻 `--input-format stream-json` NDJSON 会话。原因是输入协议尚无现有夹具定义；第一阶段 `serverMode` 已发布。
- **已知验证边界**：DAG 运行时的并行子代理派发仅用模拟 `subagents` / `review` 上下文验证，未在真实 DSH 会话中派发真实模型子代理；DAG 状态只在内存，重启后只能从计划重新派生 ready 视图；v1.8.0 未重跑 `scripts/smoke-dsh04`。详见 [VERIFICATION.md](./VERIFICATION.md)。

新工作项请直接在本文件新增当前计划小节；完成后将实现细节移入归档，主文档保持当前状态。

## 7. 文档与归档

- [文档索引](./README.md)：当前文档与归档入口；
- [archive/development-history.md](./archive/development-history.md)：v1.0.0 ~ v1.8.0 的完整路线图、条目总表与完成证据；
- [archive/verification-history.md](./archive/verification-history.md)：v1.8.0 之前的逐版本验证记录；
- [archive/release-history.md](./archive/release-history.md) / [英文版](./archive/release-history.en.md)：v1.4.0 ~ v1.8.0 发版说明。

维护约定：主文档只保留当前有效信息；版本发布后将已完成条目与详细验证记录移入 `docs/archive/`，并在原位置留下简短索引。
