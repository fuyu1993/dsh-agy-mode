# 迭代路线图 / Roadmap（v1.1.0 已发布 → v2.0.0）

> 已发布版本：`v1.1.0`（`bc6293a`，2026-12-24 发布到 npm 与 GitHub），`npm test` 349 项  
> 前一基线：`v1.0.3`（`30196f7`），`npm test` 288 项  
> 最近更新：2026-12-24（`v1.1.0` 已发布，**ARCH-01 ~ 07 与 `ECO-05` / `QA-06` 同属该版本**；原计划的 `v1.2.0`「DSH 0.4.* 适配」已并入 `v1.1.0`，不再单独占用版本号；下一个版本是 `v1.1.1`）  
> 排期沿革：2026-12-23 将「脱离 Agent 预设、独立跨模式运行」前置为 `v1.1.0` 并顺延后续版本（已保留并衔接 `ds_ROADMAP.md` 全部审查项）；2026-12-24 曾计划单独插入 `v1.2.0` DSH 0.4.* 适配，实际随 `v1.1.0` 一并发布，故该编号作废、后续版本号不变  
> 前置文档：[V1.0_CHECKLIST.md](./V1.0_CHECKLIST.md)（`V1-TEST-01` ~ `03` 与 `CHORE-01` 剩余部分结转至此）、[V1.1.0_CHECKLIST.md](./V1.1.0_CHECKLIST.md)  
> 排期假设：单人开发，按工作日估时（人日）；2027 年元旦（1/1）与春节（2/5 ~ 2/15）不排期；每个版本预留约 20% 缓冲。

## 定位与原则

1.0 系列已经把「agy 判断、DSH 执行、闸门签收」这条主链路做完整了：三档路由、质量闸门、预检、持久化、仓库策略、编排面板、成本护栏都已落地。但目前它绑定在独立的 `preset-agy`（`@deepseek-ai/dsh-agent-preset`）中，靠镜像 Standard 预设的 23 个子插件来运行——既无法叠加在 Standard、PTC、Creator、Minimal 或自定义预设上，又必须持续对抗上游预设清单漂移。

下一阶段按以下六步推进：

1. **先把反重力模式从 Agent 预设里拆分出来（优先）**：移除 `preset-agy`，升级为 Host/profile 层的独立跨模式协同能力，支持在 Standard / PTC / Creator / Minimal 及自定义预设上独立启停与持久化，彻底摆脱预设漂移包袱；
2. **在新架构上补齐闸门可信度与高危边界**：在冻结全量真机基线前，先把结构化判定 fail-closed、`.dsh-agy.json` 信任校验、跨目录/`workdir` 脏检测、裁剪 diff 止血、客户端缓存/轮询与 DSH 0.3 鉴权修牢；
3. **把地基夯实**：基于跨模式新架构完成全量真机验收、跨平台 CI（含 `config.js` 真实加载与 lockfile）、agy 多版本契约测试；DSH 0.4.* 的接口适配已随 `v1.1.0` 落地（`ECO-05` / `QA-06`），接下来做不改行为的结构拆分；
4. **送审安全与多窗口一致性**：密钥脱敏、预检执行边界、大改动分片评审，以及跨进程状态锁与多窗口内存同步；
5. **评审更准、闭环更完整**：finding 可以申诉，计划和实现能逐条对照，补齐解析往返、可访问性与配置接口语义；
6. **更快更省、走出单机**：常驻进程减少冷启动，轮询热路径降本，接入账户额度，最后让同一套闸门能在 CI 里跑。

以下原则不变，所有条目都要遵守：

- **跨模式零侵入**：未开启反重力协同的会话不注入反重力提示词、不拦截收尾与子代理、不额外触发 git/fs 采样，且不覆盖宿主预设自带的 persona 与工具集；
- agy 始终只读（`--mode plan`），不会让它写文件；
- 闸门只认经过运行时校验的结构化判定（fail-closed），模型没有任何工具能自己放行；人工控制只由用户点击触发；
- 不在后台定时轮询 CLI（自检、额度一律手动或按事件触发）；
- `.dsh-agy.json` 这类 agent 可写的配置**只能收紧、不能放宽**安全边界。

### 已有护栏：不要推倒重来

以下现有机制方向正确，后续拆分与修复应保留并补测试，而不是重写：

- **闸门基础**：epoch 防并发改动、按目录的 `dirtyCwds`、shell 前后 fingerprint、失败轮次上限、人工放行带原因、闸门持久化；
- **持久层基础**：temp+rename、revision/writerId、逐键 dirty 合并、spend 的 pending delta、200 root / 400 baseHead / 30 天上限；
- **评审与成本**：diff-first、预检默认关闭且仓库 preflight 需可信 provenance、自适应快审默认关闭且源码小改另需 opt-in、流式解析与 stdin→argv 回退、会话复用与 usage 水位线、token 计入 thinking、缓存命中率口径 `cached/(input+cached)`；
- **仓库策略**：`.dsh-agy.json` 不跟随符号链接、限制 32KB 与字段长度、忽略 `allowedRoots`、glob 线性编译；
- **客户端**：每会话共享 snapshotHub、可见性暂停、同会话单请求、channel LRU、304、中英文 key 对齐、`review-parser` 共享块自动同步。

---

## 总排期

| 版本 | 主题 | 时间窗口 | 条目 | 估时 |
|---|---|---|---|---|
| **v1.1.0** | 脱离 Agent 预设的跨模式架构 + DSH 0.4.* 适配（✅ 已发布） | 12/24 已发布 | `ARCH-01` ~ `ARCH-07`、`ECO-05`、`QA-06` | 13 人日 |
| **v1.1.1** | 质量闸门加固与高危缺陷修复 | 01/11 ~ 01/22 | `V1.1.1-FIX-01` ~ `V1.1.1-FIX-11` | 8 人日 |
| **v1.1.2** | 发布守卫、CI 与全量真机基线验收 | 01/25 ~ 01/29 | `QA-01` ~ `QA-04`、`UX-01` | 4 人日 |
| **v1.3.0** | 结构拆分与契约测试（不改行为） | 02/17 ~ 03/08 | `ENG-01` ~ `ENG-03`、`QA-05` | 11 人日 |
| **v1.4.0** | 送审安全、大改动评审与多进程同步 | 03/09 ~ 04/07 | `SEC-01` ~ `SEC-03`、`REV-01`、`REV-02`、`REV-07`、`REL-01`、`OBS-01` | 18 人日 |
| **v1.5.0** | 评审闭环、计划驱动与交互体验 | 04/08 ~ 05/06 | `REV-03` ~ `REV-06`、`REV-08`、`UX-02`、`UX-05`、`UX-06` | 17 人日 |
| **v1.6.0** | 性能、成本与质量趋势 | 05/07 ~ 06/03 | `PERF-01` ~ `PERF-05`、`OBS-02`、`OBS-03` | 16.5 人日 |
| **v1.7.0** | 团队化与 CI 闸门 | 06/04 ~ 07/01 | `ECO-01` ~ `ECO-04`、`UX-03`、`UX-04` | 16 人日 |
| **v2.0.0** | 编排深化与兼容层清理 | 07/02 ~ 07/19 | `ORC-01`、`ENG-04` | 10 人日 |

```mermaid
flowchart LR
  A0["v1.1.0<br/>脱离预设·跨模式<br/>+ DSH 0.4 适配<br/>12/24 已发布"] --> A1["v1.1.1<br/>闸门加固<br/>01/11-01/22"]
  A1 --> A2["v1.1.2<br/>CI 与真机验收<br/>01/25-01/29"]
  A2 --> C["v1.3.0<br/>结构拆分<br/>02/17-03/08"]
  C --> D["v1.4.0<br/>送审安全与同步<br/>03/09-04/07"]
  D --> E["v1.5.0<br/>评审闭环与体验<br/>04/08-05/06"]
  E --> F["v1.6.0<br/>性能与成本<br/>05/07-06/03"]
  F --> G["v1.7.0<br/>团队与 CI<br/>06/04-07/01"]
  G --> H["v2.0.0<br/>编排深化与清理<br/>07/02-07/19"]
  P1["PERF-01 ACP 预研<br/>v1.4 末尾 2 天"] -.-> F
  P2["PERF-02 工具裁剪预研<br/>v1.5 末尾 1 天"] -.-> F
```

依赖关系里最要紧的是：

- `ARCH-01` ~ `ARCH-07`（先完成脱离 Agent 预设的跨模式架构拆分，避免在即将移除的 `preset-agy` 上白做漂移守卫与真机基线）→ `V1.1.1-FIX-01` ~ `11`（在新架构上修牢闸门、缓存与 DSH 0.3 鉴权）→ `QA-01` / `QA-02`（避免把已知 bug 冻进跨模式真机基线）；
- `ECO-05` / `QA-06`（DSH 0.4.* 适配与 0.3/0.4 双版本冒烟）已在 `v1.1.0` 完成，**早于** `QA-01` 的桌面端 GUI 基线；因此 `QA-01`（`v1.1.2`）仍需补齐，`ENG-01` / `ENG-02`（`v1.3.0` 结构拆分）要能靠这条基线回归；
- `QA-05`（agy 契约录制）→ `PERF-01`（换传输层前先有可回放的行为基准）；
- `ENG-02`（index.js 拆分）→ `REV-01` / `REV-03` / `REV-07`（评审管线改造需要独立的 review 模块）；
- `V1.1.1-FIX-05`（裁剪 diff 止血）→ `REV-01`（大改动分片评审完整解）；
- `V1.1.1-FIX-11`（读错误分类）→ `REL-01`（跨进程锁与多窗口内存同步）；
- `ENG-01` + `ENG-02` → `ECO-01`（Headless CLI 复用拆出来的纯函数模块）。

---

## 条目总表

| ID | 标题 | 优先级 | 估时 | 版本 |
|---|---|---|---|---|
| ARCH-01 | DSH 跨预设挂载与 Cordis 隔离边界验证（Spike） | P0 | 1 | ~~v1.1.0~~ ✅ \|
| ARCH-02 | 移除 `preset-agy`，改为纯 Host/Profile 挂载与清单清理 | P0 | 1.5 | ~~v1.1.0~~ ✅ \|
| ARCH-03 | 独立激活状态模型（全局/预设默认 + 单会话覆盖）与持久化 | P0 | 1.5 | ~~v1.1.0~~ ✅ \|
| ARCH-04 | 非侵入式动态系统提示词注入与多模式适配 | P0 | 1.5 | ~~v1.1.0~~ ✅ \|
| ARCH-05 | 运行时全链路按会话激活态门控（零侵入隔离） | P0 | 1.5 | ~~v1.1.0~~ ✅ \|
| ARCH-06 | HTTP 接口、编排快照与客户端跨模式 UI 改造 | P0 | 1.5 | ~~v1.1.0~~ ✅ \|
| ARCH-07 | 跨模式实机冒烟、旧会话升级兼容与文档迁移 | P1 | 0.5 | ~~v1.1.0~~ ✅ \|
| V1.1.1-FIX-01 | 结构化评审结果 fail-closed（源自 P0-1） | P0 | 0.5 | v1.1.1 |
| V1.1.1-FIX-02 | 仓库配置信任校验防 `.gitignore` 绕过（源自 P0-2） | P0 | 1 | v1.1.1 |
| V1.1.1-FIX-03 | 失败的 shell/文件调用也检查是否改盘（源自 P0-3） | P0 | 0.5 | v1.1.1 |
| V1.1.1-FIX-04 | 把 `bash`/`pwsh` 的 `workdir` 与文件工具路径纳入脏检测（源自 P0-4） | P0 | 1 | v1.1.1 |
| V1.1.1-FIX-05 | 被裁剪/省略的 diff 禁止静默签收（源自 P0-5 止血版） | P0 | 0.5 | v1.1.1 |
| V1.1.1-FIX-06 | 闸门状态按目录/epoch 收口，过期 pass 不入正常历史（源自 P1-1） | P1 | 1.5 | v1.1.1 |
| V1.1.1-FIX-07 | 调用次数与软预算口径统一（源自 P1-3） | P1 | 0.5 | v1.1.1 |
| V1.1.1-FIX-08 | 客户端缓存与轮询生命周期修复（源自 P1-4） | P1 | 1 | v1.1.1 |
| V1.1.1-FIX-09 | 场景预设不得重新启用已关闭档位（源自 P1-5） | P1 | 0.5 | v1.1.1 |
| V1.1.1-FIX-10 | 对齐 DSH 0.3 Web 路由鉴权契约（源自 P1-6） | P1 | 0.5 | v1.1.1 |
| V1.1.1-FIX-11 | `state-store` 读错误分类与长 turn 事件窗一致性（源自 P1-2/P2-7） | P1 | 0.5 | v1.1.1 |
| QA-01 | 真机 DSH 桌面端跨模式 GUI 冒烟基线（结转 `V1-TEST-01`） | P0 | 1 | v1.1.2 |
| QA-02 | 真实模型端到端任务回归（结转 `V1-TEST-02`） | P0 | 1 | v1.1.2 |
| QA-03 | 发布脚本集成客户端生成块与补丁结构检查（结转 `V1-TEST-03`） | P0 | 0.5 | v1.1.2 |
| QA-04 | PR / push CI、三平台矩阵、lockfile 与 `config.js` 真实加载（合并 P2-1） | P0 | 1 | v1.1.2 |
| UX-01 | 补齐 `none` 思考强度 | P2 | 0.5 | v1.1.2 |
| ECO-05 | DSH 0.4.* 插件接口适配（升级指南对照与 `engines.dsh` 放宽） | P0 | 3 | ~~v1.1.0~~ ✅ \|
| QA-06 | DSH 0.4.0-alpha.1 真机加载/重载与跨模式冒烟 | P0 | 1 | ~~v1.1.0~~ ✅ \|
| ENG-01 | 拆分 `client.js` 为 `src/client/*`（结转 `CHORE-01`） | P1 | 4 | v1.3.0 |
| ENG-02 | 拆分 `index.js`（规划端运行时） | P1 | 4 | v1.3.0 |
| ENG-03 | 发布 `.dsh-agy.json` 的 JSON Schema | P2 | 1 | v1.3.0 |
| QA-05 | agy 多版本契约测试（stream-json 录制回放 + `--help` 能力快照） | P1 | 2 | v1.3.0 |
| SEC-01 | 送审前密钥检测与脱敏 | P0 | 3 | v1.4.0 |
| SEC-02 | 预检命令执行加固 | P1 | 2 | v1.4.0 |
| SEC-03 | 可选透传 `agy --sandbox` | P2 | 0.5 | v1.4.0 |
| REV-01 | 大改动分片评审（map-reduce，衔接 `V1.1.1-FIX-05`） | P0 | 5 | v1.4.0 |
| REV-02 | 预检证据结构化（测试数 / 覆盖率） | P1 | 2 | v1.4.0 |
| REV-07 | Prompt 尾部预算、裁剪后增量对比与 Git 特殊路径 diff 保真（源自 P2-3/P2-4） | P2 | 1.5 | v1.4.0 |
| REL-01 | 状态存储跨进程互斥锁与多窗口运行态磁盘同步（源自 P1-2/P2-2） | P1 | 2.5 | v1.4.0 |
| OBS-01 | 评审报告导出（Markdown / JSON） | P2 | 1.5 | v1.4.0 |
| REV-03 | Finding 申诉与误报反馈 | P1 | 4 | v1.5.0 |
| REV-04 | 结构化计划与「计划-实现」逐条对照 | P1 | 5 | v1.5.0 |
| REV-05 | 高风险改动的第二意见复核 | P2 | 3 | v1.5.0 |
| REV-06 | 专项评审 profile 与 rubric 模板库 | P2 | 2 | v1.5.0 |
| REV-08 | 评审文本 `renderReview → parseReviewText` 往返完整度（源自 P2-5） | P2 | 0.5 | v1.5.0 |
| UX-02 | Finding 一键插入追问草稿 | P2 | 1 | v1.5.0 |
| UX-05 | 快捷配置弹窗与策略表单可访问性（源自 P2-8） | P2 | 0.5 | v1.5.0 |
| UX-06 | 配置接口反馈、未知 session 校验与来源优先级收口（源自 P2-9） | P2 | 1 | v1.5.0 |
| PERF-01 | `agy acp` 常驻会话，减少冷启动 | P1 | 6 | v1.6.0（预研在 v1.4） |
| PERF-02 | 裁剪 agy 自带工具集（预研，可能无解） | P2 | 2 | v1.6.0（预研在 v1.5） |
| PERF-03 | 接入 `agy usage` 账户额度 | P1 | 1.5 | v1.6.0 |
| PERF-04 | agy 会话卫生（清理 / 压缩插件创建的会话） | P2 | 1.5 | v1.6.0 |
| PERF-05 | 编排快照轮询热路径降本（源自 P2-6） | P2 | 1 | v1.6.0 |
| OBS-02 | 质量趋势统计（首轮通过率、平均轮数、问题分布） | P1 | 3 | v1.6.0 |
| OBS-03 | 重启后的编排历史保真（源自 P2-7 持久化部分） | P2 | 1.5 | v1.6.0 |
| ECO-01 | Headless CLI：在 git hook / CI 里跑同一套闸门 | P1 | 7 | v1.7.0 |
| ECO-02 | Monorepo 分包策略继承 | P2 | 2 | v1.7.0 |
| ECO-03 | 可选透传 `--project` / `--remote-agent` | P2 | 1.5 | v1.7.0 |
| ECO-04 | 英文文档 | P2 | 2 | v1.7.0 |
| UX-03 | 推送替代轮询（SSE，视 Host 能力） | P2 | 2 | v1.7.0 |
| UX-04 | 长调用完成 / 闸门停下时的桌面通知 | P2 | 1 | v1.7.0 |
| ORC-01 | 计划驱动的子任务编排（plan → DAG → 子代理 → 分段评审） | P1 | 8 | v2.0.0 |
| ENG-04 | 清理兼容层（旧字段名、旧导出路径与历史 `preset-agy` 兼容分支） | P2 | 2 | v2.0.0 |

---

## v1.1.0 — 脱离 Agent 预设的跨模式架构 + DSH 0.4.* 适配（✅ 已发布，2026-12-24，`bc6293a`）

> 执行明细与验收说明见 [V1.1.0_CHECKLIST.md](./V1.1.0_CHECKLIST.md)。架构部分 7 项（`ARCH-01` ~ `ARCH-07`）全部完成；DSH 0.4 适配（`ECO-05` / `QA-06`）原计划单列 `v1.2.0`，实际随本版本一并发布，见下方子节。唯一按计划顺延到 v1.1.2（`QA-01` / `QA-02`）的部分是真实桌面端 GUI 截图冒烟与真实模型长对话基线（避免在 `v1.1.1` 闸门加固与鉴权对齐前冻结有已知缺陷的真机基线）。

目标：把反重力规划/评审/质量闸门从 `@deepseek-ai/dsh-agent-preset`（`preset-agy`）中彻底拆离，升级为**独立于 Agent 预设的跨模式插件能力**。用户可以在 Standard、PTC、Creator、Minimal 或任意自定义模式下独立开启或关闭反重力协同，未开启的会话零侵入；同时一举消除镜像 Standard 23 个子插件带来的上游漂移负担。

- [x] **ARCH-01：DSH 跨预设挂载与 Cordis 隔离边界验证（Spike）**
  - 现状：[cordis.patch.yml](../cordis.patch.yml#L29-L195) 之所以把 `agy-planner` 塞进 `preset-agy`，是因为早期为了避免把五个 `agy_*` 工具泄漏给其它模式；但也因此被锁死在 Standard 的复制品里。
  - 方案：在真实 DSH 0.2/0.3 桌面端实测确认以下四条架构前提，再动手改造：
    1. Host/profile 层挂载的 `agy-planner` 所注册的 `tools`（工具 + `tools.guard`）、`systemPrompt`（`variable` + `context`）、`tools/execute`、`agent/turn-stopping`、`agent/inbox/inserted` 是否能穿透到 Standard / PTC / Creator / Minimal 等全部预设（若某项服务被预设 `isolate`，记录其实际挂载点与 DSH 扩展接口）；
    2. Host 层动态注入的协作指引与各预设自带的 `@deepseek-ai/dsh-persona`、`@deepseek-ai/dsh-plan-mode` 共存时的拼接顺序与生效优先级；
    3. 工具目录是否支持按会话显隐，还是为保持 prompt-cache 稳定而全局共享（决定非激活会话的 `agy_*` 工具采用「隐藏」还是「守卫拒调」）；
    4. 移除 `preset-agy` 后，旧版 `v1.0.x` 创建的 `agentPreset: 'agy'` 历史会话在 DSH 重启后的真实表现（回退到默认预设还是只读），据此敲定平滑迁移方案。
  - 验收：输出明确验证结论写入 `docs/DETAIL.md` / `docs/VERIFICATION.md`，锁定 `ARCH-02` ~ `ARCH-06` 的实现边界。

- [x] **ARCH-02：移除 `preset-agy`，改为纯 Host/Profile 挂载与清单清理**
  - 现状：`cordis.patch.yml` 维护 `preset-agy` 及其 23 个 Standard 镜像插件，[scripts/check-preset-drift.mjs](../scripts/check-preset-drift.mjs) 与 [test/preset-drift.test.js](../test/preset-drift.test.js) 专为防漂移而生，且 `engines.dsh` 下界也被 `tool-document` 等子包间接绑死。
  - 方案：
    1. 从 [cordis.patch.yml](../cordis.patch.yml) 移除 `preset-agy`，将 `agy-planner`（`dsh-agy-mode/planner`）提升到 Host/profile 层与 `agy-planner-config`（`dsh-agy-mode` 根条目）并列挂载，保持插件页设置投影与 `./client` bundle 发现契约不变；
    2. 退役针对 `standard.patch.yml` 的预设清单漂移同步（将 `check-preset-drift.mjs` / `preset-drift.test.js` 替换为本包 `cordis.patch.yml` 结构与导出一致性守卫），并移除 `preset-agy` 因 `EntryGroup` 跳过 `!!js` 留下的硬编码中文字面量包袱；
    3. 更新 `package.json` 的描述与 keywords（去除 `agent-preset` 强绑定表述），并按实际依赖重新审视 `engines.dsh` 下界。
  - 验收：重启 DSH 后模式选择器不再出现单独的「反重力规划模式」预设，Standard / PTC / Creator / Minimal 均可正常加载插件且无缺失依赖报错；`npm test` 守护新的 `cordis.patch.yml` 补丁结构。

- [x] **ARCH-03：独立激活状态模型（全局/预设默认 + 单会话覆盖）与持久化**
  - 现状：激活态在 [config-http.js](../config-http.js#L244)、[orchestration-http.js](../orchestration-http.js#L137-L143)、[orchestration-snapshot.js](../orchestration-snapshot.js) 与 [client.js](../client.js) 四处硬编码为 `preset === 'agy'`。
  - 方案：
    1. 将「是否启用反重力协同」建模为独立于 Agent 预设的正交状态，沿用现有「全局默认 + 单会话覆盖」两层模型：
       - **全局/预设默认**（[config.js](../config.js) / [config-model.js](../config-model.js) volatile 字段）：提供全局默认开关（如 `enabledByDefault`，默认 `false` 保证不打扰普通会话）与可选的按预设默认启用集合（如 `defaultPresets`，允许用户配置“仅对 Standard / PTC 默认开启”）；
       - **单会话覆盖**（[config-runtime.js](../config-runtime.js) 的 `agyRuntimeState` + [state-store.js](../state-store.js) 按 `rootId` 持久化，受 200 root LRU 上限约束）：任意会话可独立开启或关闭，子会话自动继承任务根的激活态；
    2. 提供单一真相源 `resolveSessionActive(rootId, preset, defaults)`，优先级为：**会话显式开关 > 历史 `preset === 'agy'` 会话兼容（自动视为激活）> 预设默认 / 全局默认**；
    3. `state-store.js` 以加法字段向后兼容扩展文档结构，旧版 `v1.0.x` 状态文件无缝加载。
  - 验收：新会话遵循默认启用策略；单会话开关跨重启保留；同一会话中途从 Standard 切换到 PTC 后激活态、路由、预算与闸门不丢失；历史 `preset === 'agy'` 会话仍可正确识别为激活。

- [x] **ARCH-04：非侵入式动态系统提示词注入与多模式适配**
  - 现状：原分工说明与 `plan-mode` 协同规则静态写在 [cordis.patch.yml](../cordis.patch.yml#L45-L120) 的 `persona.prefix` 与 `plan-mode.section` 中，脱离预设后不能再覆盖宿主预设自身的 persona。
  - 方案：
    1. 将反重力协作规范（判断与执行分离、`agy_consult` 三档成本策略、`agy_review` 质量签收与闸门规则、以及处于 plan mode 时用 `agy_consult` 产方案的协作提示）抽离为独立的动态 `systemPrompt.context` 区块，与 `agy_startup_policy` 一并注册；
    2. 泛化提示词文案：不再写死“working in 反重力规划模式 / inherits Standard”，改为“叠加在当前 Agent 模式之上的外部规划与质量闸门层”，尊重宿主预设自身的 persona、工具清单与工作流；
    3. **未开启会话零注入**：当 `resolveSessionActive(...) === false` 时返回空内容/跳过注入，不增加非目标会话的 token 与提示词干扰。
  - 验收：开启反重力时系统提示按激活态动态拼入协作规范与启动策略且保留宿主 persona；关闭反重力时系统提示与未安装插件一致。

- [x] **ARCH-05：运行时全链路按会话激活态门控（零侵入隔离）**
  - 现状：[index.js](../index.js#L1583-L1900) 的 `tools.guard`、`tools/execute`、`agent/turn-stopping`、`agent/inbox/inserted` 与五个 `agy_*` 工具此前假定所有经过本 fiber 的会话都处于反重力模式。
  - 方案：
    1. 四条钩子（子代理预算守卫、脏检测/闸门中间件、收尾拦截、用户新消息打断）全部前置 `isSessionActive(rootId)` 门控；未开启会话立即短路放行，**不执行任何 git/fs 指纹采样、不写基线、不拦收尾、不抢打断**；
    2. 五个 `agy_*` 工具按 `ARCH-01` 结论处理非激活会话：支持按会话隐藏则隐藏；若工具目录全局共享，则在 `tools.guard` / 工具入口明确拒绝并返回简明提示（引导通过标题栏胶囊或 `/agy` 开启反重力模式）；
    3. 适配多预设工具差异：无子代理工具的模式（如 Minimal）不误报预算约束；以内容/文档/前端产物为主的模式（如 Creator）无 git 改盘时闸门保持 `clean`，`agy_consult` 与视觉审校完整可用；PTC 下的工具执行与工作流子代理按实测事件口径接入脏检测与预算计数。
  - 验收：未开启反重力的 Standard / PTC / Creator / Minimal 会话写文件、派子代理、发新消息均零拦截、零额外子进程；开启后五工具、预算守卫、脏检测与收尾闸门全部按预期工作。

- [x] **ARCH-06：HTTP 接口、编排快照与客户端跨模式 UI 改造**
  - 现状：[config-http.js](../config-http.js)、[orchestration-http.js](../orchestration-http.js)、[orchestration-snapshot.js](../orchestration-snapshot.js) 与 [client.js](../client.js) 均以 `preset === 'agy'` 控制显隐与面板自动关闭。
  - 方案：
    1. `GET/POST /api/agy-mode/config`：`active` 改由统一激活模型返回，补充 `activeSource`（`session` / `preset-default` / `global-default` / `legacy-preset`）并保留 `preset` 字段标识当前宿主模式；`POST` 新增会话/全局启用状态与按预设默认策略的写入路径；
    2. `GET/POST /api/agy-mode/orchestration` 与快照组装：支持任意已开启反重力的模式，快照携带当前宿主 `preset` 与 `active`，切换底层预设不误判失效；仅当反重力在本会话关闭且无历史数据时提示未启用；
    3. **客户端全模式交互（[client.js](../client.js) 与 `locale/*.json`）**：
       - 首页 `hero` 与会话标题栏 `header` 的 `agy` 胶囊在**所有模式**下均可见：未开启时呈低干扰紧凑灰态开关（`agy · 关`），一键开启或进快捷配置；开启后高亮并展示右侧 `◈ 编排` 面板入口；
       - `/agy` 斜杠命令在所有模式可用，首项提供「开启 / 关闭本会话反重力模式」，开启态继续提供编排面板、一键场景、三档模型与子代理开关；
       - 插件页与快捷配置弹窗新增「默认启用策略」（全局开关 / 按预设默认）与本会话开关；编排面板顶部标明当前叠加的宿主模式（如 `Standard + agy`、`PTC + agy`）。
  - 验收：在 Standard / PTC / Creator / Minimal 下均可通过胶囊或 `/agy` 独立启停反重力并打开编排面板；未开启态视觉克制不抢焦；中英文文案同步补齐。

- [x] **ARCH-07：跨模式实机冒烟、旧会话升级兼容与文档迁移**
  - 内容：在真实 DSH 桌面端对 Standard、PTC、Creator、Minimal 四个内置模式分别走通「未开启零侵入 → 开启 → 规划/实现/评审/闸门 → 编排面板 → 中途关闭或切底层预设 → 重启恢复」；验证旧版 `v1.0.x` 历史会话的升级表现；同步更新 [README.md](../README.md)、[DETAIL.md](./DETAIL.md)、[VERIFICATION.md](./VERIFICATION.md) 与升级迁移说明。
  - 验收：四模式跨模式冒烟记录写入 `docs/VERIFICATION.md`；文档完整转向「跨模式独立插件」定位，无残留的 `preset-agy` 镜像说明。

---

### v1.1.0 追加：DSH 0.4.* 适配（随 v1.1.0 一并发布，2026-12-24）

目标：DSH 0.4.0-alpha.1 已发布，而插件 [package.json](../package.json#L90) 的 `engines.dsh` 上界仍是 `<0.4.0-0`，在 0.4 上会被版本门禁直接拒绝加载。本版本按 0.4 的升级指南逐条核对插件实际使用面并做最小适配，在真实 0.4 profile 上验证加载、重载与跨模式功能，同时保留 0.3.0-rc.4 回归。

- [x] **ECO-05：DSH 0.4.* 插件接口适配**（✅ 2026-12-24 完成，见 [ECO-05_DSH_0.4_AUDIT.md](./ECO-05_DSH_0.4_AUDIT.md)）
  - 现状：`engines.dsh` 为 `>=0.2.3-alpha.3 <0.4.0-0`，本机 DSH 已是 `0.4.0-alpha.1`，会先被版本门禁拒绝加载。初步对照 0.4 升级指南未发现本插件直接使用被移除的 `agentCarrier`、`outputSchema`、`/client/directories` 等接口，`ctx.on` 也没有布尔第三参；仍需按下面步骤逐条核实并实机确认。
  - 方案：
    1. 对照安装包内 `docs/upgrade-guide/v0.3.0-rc.4` 与 `v0.4.0-alpha.1`，按插件实际使用的服务（`tools` / `systemPrompt` / `sessions` / `settings` / `agentPresets` / `subagents` / `planMode` / `workingDirectory` / `webServer` / `connection` / `agents` / `subprocess`）、事件（`session/event`、`agent/created`、`agent/disposed`、`tools/execute`、`agent/turn-stopping`、`agent/inbox/inserted`、`settings/document-updated`）、Client slot 与配置接口逐条核对，把「受影响 / 不受影响 + 证据」矩阵写入 [VERIFICATION.md](./VERIFICATION.md)；
    2. 按审计结论适配 0.4 的 Host 插件、钩子与鉴权接口；把 `engines.dsh` 上界放宽到 `<0.5.0-0`（保留下界，继续支持 0.3.0-rc.4）；能不用 0.4 专属 API 就不用，避免破坏旧版兼容；
    3. 若 `EventOptions` 等只影响测试夹具或注释，也同步修正。
  - 完成：24 条指南条目（`v0.4.0-alpha.1` 11 项 + `v0.3.0-rc.4` 13 项）逐条比对，**全部不受影响**；真正挡住 0.4 的只有版本门禁。`engines.dsh` 放宽为 `>=0.2.3-alpha.3 <0.5.0-0`（`package.json:90`，`version` 未动），并用安装包自带 `dsh-app-boot` 的 `getDshRuntimeVersion()` / `evaluatePluginCompatibility()` 真函数复核：新范围判 0.4 兼容、拒绝 0.5，旧范围对 0.4 判不兼容。代码层**零行为改动**：`config-http.js` / `orchestration-http.js` / `test/config-http.test.js` 仅订正「Web Server 不做鉴权」这一错误前提的注释（真实契约是 `auth` 缺省 `required`，`rejectionFor()` 的回环兜底才是实际生效分支，`requestRejection` 自 `v0.2.2-rc.2` 起已移除）。新增 `test/dsh-compat.test.js` 14 项守卫（10 个已移除接口 0 命中、engines 区间即 `<0.5.0-0`、文档引用同一区间串、两个路由不得声明 `auth`、无 `requestRejection` 的宿主只服务回环），并做过反向验证确认能变红。`npm test` 330 → **349 全绿**（含 owner 闸门与守卫扩充），`check:client` / `check:patch` 通过。已知缺口「远程配对被回环兜底拒 403」自 `0.2.2-rc.2` 起存在、非 0.4 回归，留给 `V1.1.1-FIX-10`，本次不放宽。

- [x] **QA-06：DSH 0.4.0-alpha.1 真机加载/重载与跨模式冒烟**（✅ 2026-12-24 完成）
  - 内容：隔离 `DSH_HOME`，在真实 `DSH 0.4.0-alpha.1` 上验证插件包加载与 Host 两行挂载、插件页配置读写、胶囊与 `/agy` 启停、配置接口、编排面板、会话重载后的激活持久化、子会话继承与旧 `agy` 会话兼容；再回归 `0.3.0-rc.4`。
  - 产出：`docs/VERIFICATION.md` 新增「v1.1.0 DSH 0.4 冒烟」小节（记录版本、命令与结果）；README / DETAIL 的兼容范围与 `package.json` 的 `engines.dsh` 同步。
  - 完成：新增可复现冒烟套件 [scripts/smoke-dsh04/](../scripts/smoke-dsh04/)（`smoke.mjs` 20 项检查、`probe/index.js` 幂等探针、`prepare-dsh-version.sh` 任意版本装配、`README.md`），零第三方依赖、全程隔离 `DSH_HOME`、不碰本机 `~/.dsh`、收尾用端口 `lsof` 复核不留监听。`0.4.0-alpha.1` 与 `0.3.0-rc.4` **各 20/20 全绿**，结论已由 lead 独立复跑复核（0.4 合成 1430 行、0.3 合成 1453 行配置，两版均 `passed 20, failed 0`）。最有价值的单条证据：0.4 上**回环无 cookie → 401、页面 cookie → 200**，即 0.4 认证「页面」而非「套接字」，两个路由无需声明 `auth`——原先 lead 与 `ECO-05` 共同标记的最大风险点已用实测排除。另修正了冒烟脚本自身两个会误导结论的缺陷（探针行追加进 profile 补丁会生成第二个 YAML 文档 → 改用 `--patch` overlay；`sh -c` 脱壳杀不掉真服务进程 → 改用独立进程组 + `lsof` 硬检查）。未覆盖项已如实记录：桌面 GUI 逐项截图冒烟、DOM 级断言、远程配对鉴权（归 `FIX-10`）、真实 `agy` 端到端、DSH 0.2.x 与 Windows/Linux。

---

## v1.1.1 — 质量闸门加固与高危缺陷修复（01/11 ~ 01/22）

目标：在跨模式新架构之上，集中清零质量闸门可信度、安全边界、客户端缓存与 DSH 0.3 兼容性的已证实缺陷，为冻结全量真机基线与结构拆分扫清隐患。所有条目遵循「先写会红的回归测试，再修复」。

> 注：若 `v1.1.0` 真机跨模式验证期间需同步测试 DSH 0.3 远程配对会话，可将 `V1.1.1-FIX-10` 提前合入 `v1.1.0`。

- [ ] **V1.1.1-FIX-01：结构化评审结果 fail-closed**（源自 `ds_ROADMAP` P0-1）
  - 现状：[resolveVerdict](../index.js#L180-L185) 对 `{}`、`{ verdict: 'error', findings: [] }`、`{ verdict: 'fail', findings: [{ severity: 'critical', problem: 'x' }] }` 等畸形输出均返回 `pass`；[index.js](../index.js#L3148-L3157) 返回时还会静默填充 `severity ?? 'minor'` 与 `problem ?? ''`。
  - 方案：前置统一的 `validateStructuredReview(structured)` 运行时校验，只接受明确的 `'pass' | 'fail'`、`Array.isArray(findings)`、合法 `severity` 枚举及非空 `problem`；任何非法形状直接报错/保持闸门关闭，不依赖 CLI `--json-schema`；同时保留合法的「`fail` 且仅 `minor`/`nit` → `pass with notes`」语义并移除下游静默兜底。
  - 验收：上述畸形形状均有回归测试且保持闸门关闭；合法的 `pass with notes` 行为不变。

- [ ] **V1.1.1-FIX-02：仓库配置信任校验防 `.gitignore` 绕过**（源自 `ds_ROADMAP` P0-2）
  - 现状：[loadReviewRepoPolicy](../index.js#L1293-L1322) 依赖 `git status --porcelain` + `git diff --name-only <base>` 为空来判 `trusted = true`；若 `.gitignore` 忽略 `.dsh-agy.json`，agent 新建的配置文件会让两条命令皆返回空而被误判为可信。
  - 方案：以基线提交中的 blob 为准——先解析该配置文件相对 Git 仓库根目录的路径 `relPath`（兼容 `loadReviewRepoPolicy` 在子目录 `cwd` 找到配置文件的场景，避免直接写 `baseHead:.dsh-agy.json` 误查根目录），确认 `baseHead:<relPath>` 存在，再将工作区文件内容与该 blob（或 `git hash-object`）逐字节比对一致才判 `trusted = true`；非 Git 或无 `baseHead` 继续保持 fail-closed。
  - 验收：被 `.gitignore` 忽略的新建配置降级；基线中存在且未改的根目录与子目录 tracked 配置均可信；修改/暂存/重命名均不可信。

- [ ] **V1.1.1-FIX-03：失败的工具调用也检查是否改盘**（源自 `ds_ROADMAP` P0-3）
  - 现状：[tools/execute 中间件](../index.js#L1808-L1838) 仅在 `result.isError === false` 时标脏；非零退出但已写文件的 shell 命令（如格式化、生成器、快照写入失败）不会触发闸门。
  - 方案：运行时对 `SHELL_TOOLS` 无论 `isError` 与否都做调用前后 `repoFingerprint` 对比，指纹变化即标脏（保留非 Git/git 不可用且读数缺失时不误伤只读命令的保护）；直接文件工具在可能部分生效的失败路径按保守策略标脏。事件日志回退 [gateFromEvents](../orchestration-snapshot.js#L539-L558) 因无磁盘指纹，**不**盲目把所有失败 shell（如 `grep` 返回 1）标脏，跨重启保真以 [persistedGate](../orchestration-http.js#L196) 为准。
  - 验收：`echo x > a && exit 1` 标脏并触发收尾提醒；纯只读失败命令不标脏；持久化闸门在重启后与运行时一致。

- [ ] **V1.1.1-FIX-04：把 `bash`/`pwsh` 的 `workdir` 与文件工具目标路径纳入脏检测**（源自 `ds_ROADMAP` P0-4）
  - 现状：[resolveCwd](../index.js#L940-L952) 只读 `args.cwd`，忽略 DSH `bash`/`pwsh` 的 `workdir` 参数以及 `write`/`edit`/`str_replace_editor`/`apply_patch` 的文件路径参数；此外 `baseHeads` 按 [baselineDir](../index.js#L761-L768)（仓库根）做键而 `dirtyCwds` 按子目录做键，会导致根目录评审清不掉子目录脏项。
  - 方案：将「工具影响目录解析（`resolveToolTargetCwds`）」与 `resolveCwd` 分离，解析 `workdir`（相对路径基于会话 workspace 绝对化）及文件工具目标路径的 `dirname`；无法解析时保守标记相关目录；将 Git 仓库内的 `dirtyCwds` 与 `baseHeads` 统一归并到 `baselineDir` 规范化键（明确说明静态边界：不解析 shell 脚本内部的任意 `cd`）。
  - 验收：A 会话通过 `workdir` 或跨目录 `write` 修改 B 会标脏 B；在 B（或其仓库根）调用 `agy_review` 能覆盖并清除该脏项；只读 `workdir` 命令不标脏。

- [ ] **V1.1.1-FIX-05：被裁剪/省略的 diff 禁止静默签收（止血版）**（源自 `ds_ROADMAP` P0-5）
  - 现状：[assembleReview](../index.js#L3068-L3086) 预算耗尽时会发送 `The change was omitted` 后照常请求 verdict；`collected.clipped` 目前只禁止自适应降档，不阻止闸门把不完整评审当成完整 `pass` 并推进 `baseHead`。
  - 方案：先落地低复杂度安全底线（完整分片自动评审留给 `v1.4.0` 的 `REV-01`）：
    1. `diffRoom <= 128` 时直接拒绝走 `diff` 签收，提示改用 `scope: "repo"` 或缩减 `evidence`；
    2. `collected.clipped === true` 或存在被省略的非噪音 untracked 文件时，区分「仅裁剪了锁文件/产物（`LOW_PRIORITY_DIFF_RE`）」与「裁剪了源码/配置文件」；源码/配置被裁时在结果中标记 `partial: true` 与 `omittedFiles`，**禁止清空闸门及推进 `baseHead`**，要求改用 `scope: "repo"`、排除无关路径或由用户人工放行。
  - 验收：超预算源码 diff 与超长 evidence 无法静默 pass；正常大小的评审不受影响。

- [ ] **V1.1.1-FIX-06：闸门状态按目录/epoch 收口，过期 pass 不入正常历史**（源自 `ds_ROADMAP` P1-1）
  - 现状：[gateOf](../index.js#L627-L646) 的 `unresolved`/`findings`/`rounds`/`epoch` 为全任务共享，A 目录 pass 会清空 B 目录的 blocker 并重置 `maxReviewRounds`，并发改 B 也会误伤 A 的 pass；且 [recordReview](../index.js#L3117-L3133) 早于中间件的 epoch 校验，导致过期 pass 进入正常历史。
  - 方案：将 `unresolved`/`findings`/`rounds`/`epoch` 归属到目录（`baselineDir`）维度，仅当所有 dirty 目录均通过时才全局清零，同步做好 `state-store` 旧格式 `gates` 的向后兼容迁移（`reviveGate`）；把 epoch 有效性判断与 `recordReview` 收拢到同一状态转换中，过期 pass 标为 `stale`、不计入正常轮次，面板与运行时只消费这份最终状态。
  - 验收：B fail → A pass 后 B 的 blocker、轮次与提醒仍在；并行改 B 不误伤 A 的 pass；同目录并发修改时历史与闸门一致显示 `stale`。

- [ ] **V1.1.1-FIX-07：调用次数与软预算口径统一**（源自 `ds_ROADMAP` P1-3）
  - 现状：[recordSpend](../index.js#L676-L695) 在 `usage == null` 时直接返回，纯文本回答分支（[index.js](../index.js#L2548-L2555)）与 usage 增量为 0 的续接调用均不增加 `calls`，导致 `softCallLimit` 与日统计偏小。
  - 方案：将「调用计数」与「token 统计」解耦——每次成功调用均计 `calls + 1`（注释与 UI 明确不含失败/中止调用），token 字段有则累加、无则跳过；内存 spend、pending delta、日统计和软预算统一口径；`costLine` 在 token 全 0 时避免显示误导性的 `0 in, 0 out`。
  - 验收：无 usage 的纯文本成功调用使 `calls + 1` 并触发软上限告警；续接增量为 0 时计一次调用且 token 不虚增。

- [ ] **V1.1.1-FIX-08：客户端缓存与轮询生命周期修复**（源自 `ds_ROADMAP` P1-4）
  - 现状：[client.js](../client.js#L3358-L3398) 轮询失败清掉 `snapshot` 却保留 `revision`，下轮 304 直接 return 不通知，UI 永久卡在不可用态；[createConfigStore.load](../client.js#L1928-L1941) 的 `force=true` 允许慢响应覆盖新响应，且旧请求 `.finally` 会误删新请求的 `inflight` 占位；插件页 `save`/`refreshModels`/`applyPreset`（[client.js](../client.js#L766-L845)）绕过 `configStore` 导致胶囊与 `/agy` 不同步；`configStore.cache` 无上限。
  - 方案：轮询失败时清掉 `revision`（或保留旧快照加弱错误态），304 确保必要时通知订阅者；`configStore.load` 引入 generation/AbortController 并在 `.finally` 校验 `inflight.get(key) === pending`；插件页写操作（含跨模式默认启用策略）同步更新或失效 `configStore`；为 `configStore.cache` 加有界 LRU 并保留当前会话。
  - 验收：200 → 500 → 304 自动恢复展示；逆序响应不覆盖新状态；插件页改模型或默认启用策略后胶囊与 `/agy` 即时同步；灌入 200+ session 缓存受上限约束。

- [ ] **V1.1.1-FIX-09：场景预设不得重新启用已关闭档位**（源自 `ds_ROADMAP` P1-5）
  - 现状：快捷弹窗 [applyPreset](../client.js#L2223-L2227) 写 `next[...Enabled] = true`，`/agy` 场景分支（[client.js](../client.js#L3989-L3994)）硬编码 `enabled: true`，与插件页及 [README.md](../README.md#L294) 的承诺冲突。
  - 方案：三处共用只含 `model`/`effort` 的 scene payload，依赖服务端保留未提交的 `enabled` 字段。
  - 验收：关闭 review 后分别从弹窗、`/agy`、插件页应用任一场景（含全局与会话覆盖两种作用域），`reviewEnabled` 保持 `false`。

- [ ] **V1.1.1-FIX-10：对齐 DSH 0.3 Web 路由鉴权契约**（源自 `ds_ROADMAP` P1-6）
  - 现状：DSH 0.3 的 `dsh-host-webserver` 引入路由级 `auth?: WebAuthenticationRule` 且移除了旧 `connection.requestRejection`；插件未声明 `auth`，[rejectionFor](../config-http.js#L54-L76) 找不到 `connection` 时仅放行 loopback，导致已配对的远程会话被二次 403。
  - 方案：在注册路由时按能力声明 `auth: 'required'`，并在 `rejectionFor` 中**仅依据 Host 提供的正向已认证信号**（如 Host 注入的认证 peer/context 或显式路由鉴权能力标志）放行非回环请求——切勿仅因路由对象带了 `auth` 就盲目跳过 loopback 兜底，防止忽略未知字段的旧版 DSH 0.2 出现 fail-open；同步更新注释与测试。
  - 验收：DSH 0.3 上已配对远程请求返回 200，匿名请求在 Host 层被拒；旧版 DSH 0.2 仍保持原有 fail-closed 行为且现有测试全绿。

- [ ] **V1.1.1-FIX-11：`state-store` 读错误分类与长 turn 事件窗一致性**（源自 `ds_ROADMAP` P1-2 / P2-7）
  - 现状：[readDocument](../state-store.js#L186-L205) 把 `EACCES`/`EBUSY` 等读错误一律当 `missing`，后续写盘可能静默覆盖用户数据；[orchestration-snapshot.js](../orchestration-snapshot.js#L111-L137) 在长 turn 超过 800 事件且 `turn/start` 掉出窗口时，`buildSteps` 标 `ACTIVE` 而 `callsFromEvents` 标 `canceled`，且 [readSessionEvents](../orchestration-snapshot.js#L71-L72) 的 fallback 未按尾部截断。
  - 方案：`readDocument` 仅把 `ENOENT` 视作 `missing`，其余 I/O 错误返回可诊断状态且禁止覆盖原文件，损坏文件隔离备份（保留最近 1–2 份 `.corrupt.*.bak`）；`latestTurnWindow` 在窗口未见 `turn/start` 时向前回溯查找（或统一开放态语义），`snapshotEvents` fallback 按 `limit` 尾部截断。
  - 验收：注入 `EACCES` 不会覆盖原文件；损坏文件留有备份；801+ 事件的未结束 turn 下 `steps` 与 `calls` 状态一致。

---

## v1.1.2 — 发布守卫、CI 与全量真机基线验收（01/25 ~ 01/29）

目标：在跨模式新架构与闸门加固版本之上，冻结全量真机基线，补齐依赖锁定、`config.js` schema 真实加载与跨平台 CI，确保后续重构有可靠护栏。

- [ ] **QA-01：真机 DSH 桌面端跨模式 GUI 冒烟基线**（结转 `V1-TEST-01`）
  - 内容：npm 包装进本地 profile 并重启宿主，逐项截图留档：多模式（Standard / PTC / Creator / Minimal）下首页与标题栏的 `agy` 启停胶囊、插件页全部卡片/默认启用策略/场景按钮、`/agy`、工具卡 `step_update` 实时进度与中止、编排面板 8 个区块的滚动与四个控制、重启后的激活态/闸门/会话恢复，以及 DSH 0.3 远程鉴权路径。
  - 产出：`docs/VERIFICATION.md` 新增「1.1.2 真机基线」小节，附截图清单，作为 `ENG-01` / `ENG-02` 的回归基准。
  - 验收：清单逐项勾完；发现的问题当场修掉再进入 `v1.3.0`（结构拆分）。

- [ ] **QA-02：真实模型端到端任务回归**（结转 `V1-TEST-02`）
  - 内容：真实 `agy 1.5.30` + DSH（在 Standard 或 PTC 模式下开启反重力）跑一个小任务的完整链路：跳过开场 → `agy_consult` 规划（至少两版）→ 实现 → 预检失败被拦 → 预检通过送审 → `agy_review` fail → 增量复审 pass → 汇报。
  - 验收：记录每一步的耗时与 token，写进 `VERIFICATION.md`，同时把「未验证」里的「完整真实对话」一项划掉。

- [ ] **QA-03：发布脚本集成客户端生成块与补丁结构检查**（结转 `V1-TEST-03`）
  - 现状：`scripts/release.sh` 只跑 `npm test`，`check:client` 与补丁校验需要手动执行；因 `v1.1.0` 已移除 `preset-agy`，不再需要依赖本机已安装 DSH 做 `standard.patch.yml` 漂移比对。
  - 方案：`release.sh` 在测试之后依次跑 `npm run check:client` 与 `cordis.patch.yml` 结构/导出校验脚本。
  - 验收：故意改坏 `cordis.patch.yml` 或 `client.js` 生成块，`release:check` 失败退出。

- [ ] **QA-04：PR / push CI、三平台矩阵、lockfile 与 `config.js` 真实加载**（合并 `ds_ROADMAP` P2-1）
  - 现状：`.github/workflows/` 只有 tag 触发的 [publish.yml](../.github/workflows/publish.yml#L50-L53) 且不装依赖；仓库无 lockfile，`npm test` 从未导入依赖 `@deepseek-ai/schemastery` 的 [config.js](../config.js#L28)。
  - 方案：
    1. 确认 `@deepseek-ai/schemastery` 在公网 registry 可安装后提交 lockfile，CI 与 `publish.yml` 改用 `npm ci`；
    2. 新增 `config.js` 真实导入、默认值 / `volatile()` 字段契约测试，以及对 `npm pack` 产物的加载冒烟；
    3. 新增 `ci.yml`（`push` / `pull_request` 触发，`ubuntu` / `macos` / `windows` × Node `22` / `24`），运行 `npm test`、`check:client`、补丁结构门禁与核心模块分支覆盖率门槛。
  - 验收：三平台全绿；删掉一个 `volatile`、改错默认值或破坏 `cordis.patch.yml` 结构都会变红；Windows 失败用例要么修复要么带原因显式 `skip`。

- [ ] **UX-01：补齐 `none` 思考强度**
  - 现状：`agy --effort` 支持 `none|low|medium|high|xhigh|max`，插件的 `AGY_EFFORTS` 只有后五档。
  - 方案：`config-model.js` 与 `index.js` 的枚举加 `none`，快捷弹窗与插件页下拉同步；快问档可以选它来进一步省钱。
  - 验收：选 `none` 后实际命令行带 `--effort none`，客户端与配置测试通过。

---

## v1.3.0 — 结构拆分与契约测试（02/17 ~ 03/08）

目标：两个超大文件（`client.js` 约 4,000 行、`index.js` 约 3,300 行）拆成可单独测试的模块，后续评审管线改造才不会每次都动整个文件。**本版本不改行为**，只做结构调整，靠 `QA-01` 基线与全量测试回归。

- [ ] **ENG-01：拆分 `client.js`**（结转 `CHORE-01` 剩余部分）
  - 方案：按 v1.0.3 已冻结的方案拆为 `src/client/{constants,dict,styles,formatters,api,store,settings,quick-dialog,tool-view,orchestration-panel,entry}.js`；零依赖构建脚本 `scripts/build-client.mjs` 按序去掉 import/export、包回 `window.__ModuleLoader__.load` 产出单文件 `client.js`（不引入前端框架或重型打包器）；`check:client` 升级为「构建产物与提交的 `client.js` 逐字节一致」。
  - 验收：`client-bundle.test.js` 不改断言即通过；真机冒烟与 `QA-01` 截图一致。

- [ ] **ENG-02：拆分 `index.js`**
  - 方案：按职责拆为 `planner/consult.js`（调用 agy、重试、stdin 回退）、`planner/review.js`（收集 diff、预检、判定）、`planner/gate.js`（闸门状态机与收尾拦截）、`planner/delegation.js`（子任务预算）、`planner/tools.js`（五个工具声明）；`index.js` 只保留挂载、跨模式激活门控与依赖注入，原有导出路径不变。
  - 验收：现有测试不改 import 即通过；单个模块可以脱离 Cordis 上下文单测。

- [ ] **ENG-03：发布 `.dsh-agy.json` 的 JSON Schema**
  - 方案：在包内提供 `schema/dsh-agy.schema.json`（导出为 `dsh-agy-mode/schema`），支持 `"$schema"` 字段，编辑器即可补全与校验；`repo-config.js` 与 schema 由同一份定义生成或互相校验，避免漂移。
  - 验收：VS Code / JetBrains 打开带 `$schema` 的配置有字段提示；schema 与 `repo-config.js` 的字段集合一致性有测试守护。

- [ ] **QA-05：agy 多版本契约测试**
  - 现状：插件依赖 agy 的若干隐式行为（stream-json 事件形状、`result.usage` 累计语义、`--json-schema` 的 `structured_output`、stderr 登录提示），但「除 1.5.17 之外的版本」仍列在未验证里，CLI 升级时只能靠事后报错发现变化。
  - 方案：
    1. `test/fixtures/agy/<version>/` 存真实录制的 stream-json 输出（脱敏），解析器测试对每个版本回放；
    2. `scripts/capture-agy-fixtures.mjs` 手动录制新版本；
    3. 对 `agy --help` 做能力快照（flag 列表），自检时与快照比对，新增 / 消失的 flag 给出提示。
  - 验收：至少覆盖 1.5.17、1.5.28、1.5.30 三个版本；删掉某个 flag 的模拟 `--help` 能被自检识别。

---

## v1.4.0 — 送审安全、大改动评审与多进程同步（03/09 ~ 04/07）

目标：在模块化拆分之上解决三类深层风险：送审 diff 的密钥泄露与预检隔离；大改动的自动分片全量评审与 diff/prompt 边界保真；以及多窗口并开时的跨进程互斥与运行态同步。

- [ ] **SEC-01：送审前密钥检测与脱敏**
  - 现状：`collectDiff`、非 Git 快照、`artifacts` 的内容会原样进入提示词；仓库里若误改了 `.env` 或硬编码了 token，都会发给 agy。
  - 方案：
    1. 在 `agy-git.js` 出口统一过一道扫描：私钥块、AWS / GCP / GitHub / OpenAI 等常见 token 形状、高熵 `KEY=`/`SECRET=` 赋值、JWT；
    2. 命中内容替换为 `[REDACTED:<类型>]`，在提示词中说明「已脱敏 N 处」，让 agy 把「提交了密钥」本身当作一条 blocker 来报；
    3. `.env*`、`*.pem`、`id_rsa*` 默认不进 diff（只报路径）；
    4. `.dsh-agy.json` 只能**追加**检测规则，不能关闭内置规则；插件页提供总开关（默认开）。
  - 验收：在测试仓库写入假 AWS key 与私钥，送审提示词里看不到原文，评审结果出现对应 blocker，面板显示脱敏计数。

- [ ] **SEC-02：预检命令执行加固**
  - 方案：
    1. 预检子进程使用最小环境变量白名单（`PATH`、`HOME`、语言相关），不继承 DSH 进程里的令牌类变量；
    2. 输出捕获设上限（只保留头尾），防止测试刷屏占满内存；
    3. 仓库来源的 `preflightCommand` 首次执行或内容变化时，需要用户在面板确认一次（按命令哈希记住），不只依赖「允许仓库预检」总开关。
  - 验收：未确认的新仓库预检不会执行并在面板给出确认按钮；预检里 `env` 看不到被过滤的变量。

- [ ] **SEC-03：可选透传 `agy --sandbox`**
  - 方案：插件页加开关（默认关），开启后为 agy 调用追加 `--sandbox`（终端受限），作为 plan 模式之外的又一层保险；旧版 CLI 不认时一次性回退并记住，和 `--disable-slash-commands` 的处理一致。
  - 验收：开关生效时命令行带 `--sandbox`；模拟旧版本拒绝时自动回退且不重复报错。

- [ ] **REV-01：大改动分片评审（map-reduce）**（衔接 `V1.1.1-FIX-05`）
  - 现状：`V1.1.1-FIX-05` 已兜底防止裁剪 diff 静默 pass，但大改动仍需手工走 `scope: "repo"` 或拆分提交。
  - 方案：
    1. 超限时按目录 / 模块把 diff 切成若干片，每片单独走一次 `review` 档（并发数受子任务预算 `maxChildren` 约束）并维护覆盖清单；
    2. 最后一次轻量汇总调用对各片 findings 去重、合并跨片问题，产出一份结构化判定；
    3. 闸门判定规则不变（任意一片有 blocker / major 即 fail）；成本预估在调用前写进工具结果，超过软上限时先提示再执行；
    4. 插件页加开关：`严格提示/裁剪`（保留 `V1.1.1-FIX-05` 止血行为）/ `分片`（新默认）。
  - 依赖：`ENG-02`、`V1.1.1-FIX-05`。
  - 验收：200KB 的改动在分片模式下所有文件都进入评审；面板评审区能看到每片的判定与耗时。

- [ ] **REV-02：预检证据结构化**
  - 方案：解析常见测试输出（`node --test` 的 TAP 汇总、Jest / Vitest、pytest、`go test`），提取通过 / 失败 / 跳过数与覆盖率（如有），以结构化字段进评审提示词、工具结果与面板（`✓ pnpm test · 288 passed · 0 failed · 3.2s`）。
  - 验收：四种主流输出各有固定样例回归；解析失败时回落到现有的退出码摘要。

- [ ] **REV-07：Prompt 尾部预算、裁剪后增量对比与 Git 特殊路径 diff 保真**（源自 `ds_ROADMAP` P2-3 / P2-4）
  - 现状：review tail 中 `work`/`requirements`/`evidence`/`gate.findings` 无长度上限，超限时 `runAgy` 兜底从末尾硬切会裁掉评分规则；增量对比用裁剪后的 `collected.diff` 会误报 `reverted`；[diffChunkPath](../agy-git.js#L177-L181) 只匹配未引号化的 `diff --git a/... b/...`，开启 `ignoreGlobs` 时含 tab/反斜杠/引号（或路径含 ` b/`）的 chunk 会在 [splitDiffChunks](../agy-git.js#L254-L263) 中被丢弃。
  - 方案：
    1. 给 tail 各段设独立上限，优先裁剪长 evidence 与规范化 findings，为评分规则与 diff 保留最小预算；
    2. 增量对比区分 `{ shown, all }`（或当 `clipped === true` 时直接抑制增量对比），既不误报 `reverted`，也**绝不**把上一轮未展示的被裁文件标成 `unchanged (already judged)` 误导模型；
    3. `diffChunkPath` 支持 Git C 风格引号路径并处理路径含 ` b/` 的边界，无法解析的 chunk 宁可保留标注未知路径也不丢弃，`ignoreGlobs` 匹配前先解码路径。
  - 依赖：`ENG-02`。
  - 验收：超长 evidence 仍保留评分规则并注明截断；裁剪后下一轮不出现假 `reverted` 或假 `unchanged`；含 tab/引号/反斜杠/中文与 ` b/` 的路径在 `ignoreGlobs` 开启时完整保留或精确忽略。

- [ ] **REL-01：状态存储跨进程互斥锁与多窗口运行态磁盘同步**（源自 `ds_ROADMAP` P1-2 / P2-2）
  - 现状：[writeNow](../state-store.js#L464-L501) 的读-合并-写无跨进程锁，双窗口并发写会互相覆盖 revision；Windows `copyFile` 回退可能让读者读到半截文件；[createRuntimeState](../config-runtime.js#L50-L77) 与 [index.js](../index.js#L429-L523) 启动时一次性拷贝独立 Map，另一窗口提交的激活态/路由/预算/会话/花费本进程看不到，回写时还可能用旧对象整值覆盖。
  - 方案：
    1. 用 `stateFile.lock`（`open(..., 'wx')` 写入 `{ pid, createdAt }`）包裹读-合并-写，并在写后校验 revision；**注意同步阻塞风险**：热路径仅做极短有界同步退避（几十毫秒），抢不到锁立即交给既有异步 `scheduleLockRetry()`，POSIX 上通过 `process.kill(pid, 0)` 快速回收死进程残留锁，仅 `dispose()` 允许稍长同步等待；Windows 同步处理写锁与读端容错；
    2. 激活态/`routes`/`budgets` getter 改为直读 store（或按文件 `mtimeMs`/`size` + `revision` 懒刷新，避免脆弱的 `fs.watch`），回写路由/预算使用字段级合并，向规划端运行时（`agy-planner`）同步更新视图。
  - 依赖：`V1.1.1-FIX-11`。
  - 验收：barrier 并发双写不同 key 与 additive usage，两边 key 均保留且计数相加不丢；窗口 B 改激活态/路由/预算后窗口 A 的 GET 与工具立即读到新值，A 只改预算不抹掉 B 的路由。

- [ ] **OBS-01：评审报告导出**
  - 方案：面板评审区与工具卡加「复制为 Markdown」与「导出 JSON」：判定、摘要、findings（含 `file:line`）、预检证据、轮次、模型与成本。Markdown 版直接可贴进 PR 描述。
  - 验收：导出内容与面板一致；JSON 有版本号字段，便于 `ECO-01` 复用同一格式。

- **预研（v1.4 末尾 2 天）**：`PERF-01` 的 ACP 可行性验证，见下文。

---

## v1.5.0 — 评审闭环、计划驱动与交互体验（04/08 ~ 05/06）

目标：让评审从单向变为可申诉、可对照计划验收的闭环，并收口文本解析往返、弹窗可访问性与配置 API 语义细节。

- [ ] **REV-03：Finding 申诉与误报反馈**
  - 方案：
    1. `agy_review` 增加可选参数 `disputes: [{ findingId, reason }]`：DSH 认为某条 finding 不成立时附理由提交，agy 在复审里逐条裁决「维持 / 撤回」，判定结果仍由插件规则决定；
    2. 同一条 finding 最多申诉一次，防止来回拉扯；
    3. 面板每条 finding 加「误报」按钮（只有用户能点），误报计入本地统计；同类误报累计后，面板建议用户把它沉淀成 `.dsh-agy.json` 的 rubric（需用户确认后才写文件）。
  - 验收：申诉被接受时该 finding 进入「已撤回」并不再阻塞闸门；被维持时闸门仍关闭；用户误报统计跨重启保留。

- [ ] **REV-04：结构化计划与「计划-实现」逐条对照**
  - 方案：
    1. `agy_consult` 的 plan 档可选结构化输出（`--json-schema`）：`steps[]`、`acceptance[]`、`risks[]`；
    2. 计划的步骤可以一键同步为 DSH 的 todo 清单；
    3. `agy_review` 自动带上最新计划的验收标准，判定里增加 `acceptance: [{ id, status: met | unmet | uncovered }]`，`unmet` 按 major 计；
    4. 面板计划区显示验收标准的完成度。
  - 依赖：`ENG-02`。
  - 验收：有计划的任务，评审结果逐条列出验收标准状态；没有计划时行为与现在完全一致。

- [ ] **REV-05：高风险改动的第二意见复核**
  - 方案：仅当首轮判定出现 blocker 且改动命中敏感文件 / 场景为「严格把关」时，可选用另一个模型只复核这几条 blocker（不重审全量），两边一致才维持；不一致时降为 major 并在汇报里标出分歧。默认关闭。
  - 验收：开关关闭时零额外调用；开启后复核调用在面板单独成行并计入成本。

- [ ] **REV-06：专项评审 profile 与 rubric 模板库**
  - 方案：内置「安全 / 性能 / 可访问性 / API 兼容性」等专项 profile（各自一组 focus 与 rubric），`agy_review` 可传 `profile`，`.dsh-agy.json` 可设默认；附带按语言 / 框架整理的 rubric 模板（Node、Python、Go、前端），放在 `docs/rubrics/` 供直接复制。
  - 验收：指定 profile 后提示词包含对应 rubric；模板文件能通过 `ENG-03` 的 schema 校验。

- [ ] **REV-08：评审文本 `renderReview → parseReviewText` 往返完整度**（源自 `ds_ROADMAP` P2-5）
  - 现状：[renderReview](../index.js#L296-L318) 未折叠多行 `problem`/`fix`，而 [review-parser.js](../review-parser.js#L54-L95) 仅取首行且 `looksLikePath` 拒绝含空格路径，导致多行 finding 与含空格的 `file:line` 在重启后丢失。
  - 方案：在 `renderReview` 渲染前将 `problem`/`fix` 折叠为单行（或使用固定缩进续行并让解析器支持），同时放宽 `looksLikePath` 允许路径含空格并优先从右侧解析 `:line`（保持对普通括号注记如 `(edge case)` 的防误判）。
  - 验收：多行 problem/fix、带空格路径与 `:line` 经 `renderReview → parseReviewText` 往返与运行时一致。

- [ ] **UX-02：Finding 一键插入追问草稿**（`FEAT-01` 未完成的部分）
  - 方案：若 Host 的会话 UI 暴露输入框写入 API，在 finding 旁加「插入草稿」，把 `file:line + 问题 + 修复建议` 写进输入框；没有该 API 时保持现有的复制按钮。
  - 验收：有 API 时点击后输入框出现草稿且不自动发送。

- [ ] **UX-05：快捷配置弹窗与策略表单可访问性**（源自 `ds_ROADMAP` P2-8）
  - 现状：[快捷配置 dialog](../client.js#L2287-L2366) 缺 `aria-labelledby`、初始聚焦、Tab 焦点圈闭与关闭后焦点还原；模型/强度控件及[策略数字输入框](../client.js#L1791-L1809)（已生成 label id 却未绑定 `aria-labelledby`）缺少语义关联。
  - 方案：补齐 `aria-labelledby`/`aria-describedby`、打开聚焦首个控件、Tab 圈闭与关闭还原焦点；所有输入关联 `<label>` 或 `aria-labelledby`，错误提示加 `role="alert"`/`aria-live`。
  - 依赖：`ENG-01`。
  - 验收：纯键盘完成打开 → 修改 → 保存 → Esc 关闭并回到触发按钮；加入静态/渲染层可访问性回归检查。

- [ ] **UX-06：配置接口反馈、未知 session 校验与来源优先级收口**（源自 `ds_ROADMAP` P2-9）
  - 现状：[config-http.js](../config-http.js#L377-L380) 忽略 `probeModels()` 失败结果仍返回 200 令前端误报成功；[inspectSession](../config-http.js#L171-L184) 对未知 `sessionId` 返回 `rootId = sessionId`，允许写入无主覆盖占满 200 root 上限；[readPreflight](../config-model.js#L111-L122) 恒返回默认值 180（加上 [config.js](../config.js#L133) 的 `.default(180)`），导致 `agy-planner` 行同类配置永远被遮蔽。
  - 方案：
    1. `refreshModels` 返回结构化 `{ refreshed, reason? }`（或非 2xx），失败不更新时间戳且 UI 展示原因；
    2. 区分「`sessions` 服务存在但查无此 `sessionId` → 返回 404 拒绝写入」与「极简宿主/旧测试桩无 `sessions` 服务 → 保持兼容」，避免写入脏数据；
    3. 收口配置来源契约（不引入复杂的表单“未设置三态”）：明确 preflight/repo/reviewPolicy/cli/guardrails 归 Host 配置行（`agy-planner-config`）唯一管理（无 Host 行时才由 `agy-planner` 行兜底），同步清理代码注释与文档中的旧回退承诺。
  - 验收：probe 失败前端显示失败且 catalog 不变；向未知 `sessionId` 写 session scope 返回 404 且不落盘；配置来源说明与运行时行为完全一致。

- **预研（v1.5 末尾 1 天）**：`PERF-02` 的 `--agent` / `--settings` 工具裁剪探索。

---

## v1.6.0 — 性能、成本与质量趋势（05/07 ~ 06/03）

目标：降低每次 agy 调用与面板轮询的固定开销，补齐重启后的历史保真，把额度和质量数据摆到用户眼前。

- [ ] **PERF-01：`agy acp` 常驻会话**
  - 现状：每次调用都要拉起一次 agy 进程与 language server；会话续接省了重读仓库的钱，但省不掉进程冷启动。
  - 方案：
    1. 预研（v1.4 末尾）：验证 `agy acp` stdio 服务能否在 plan 模式、只读、带 `--json-schema` 的前提下完成 consult / review，测量冷启动节省；
    2. 落地：每个任务根最多一个常驻 ACP 进程，空闲超时退出、崩溃自动回落到现在的一次性进程；中止、打断、预算、记账路径与现在一致；
    3. 插件页开关，默认关，跑满一个版本无问题后再考虑默认开。
  - 依赖：`QA-05`（行为回放基准）。
  - 验收：同一任务第二次调用的端到端耗时有可测下降（目标 ≥ 30%）；杀掉 ACP 进程后下一次调用自动回落且结果正确。
  - 风险：ACP 协议的 plan 模式与结构化输出支持未知；预研不通过则本条推迟，不影响其它条目。

- [ ] **PERF-02：裁剪 agy 自带工具集**（预研性质）
  - 现状：每次调用固定携带约 60 个工具（16 个是浏览器自动化），`--settings` 拒绝 `tools` / `agents` 键。
  - 方案：探索 `agy agents` + `--agent` 指定一个只读、无浏览器工具的自定义 agent；或找到 `--settings` 的合法键。可行则做成开关并测量 token 变化。
  - 验收：可行时固定开销下降可测；不可行时在 `VERIFICATION.md` 记录尝试过的路径，关闭本条。

- [ ] **PERF-03：接入 `agy usage` 账户额度**
  - 方案：自检与插件页用量区加「查看账户额度」，调用 `agy usage --json`（只在用户点击时执行，不轮询）；额度低于阈值时在面板提示可切换到「快速省钱」场景，**不自动切换**。
  - 验收：点击后显示额度；CLI 不支持该子命令时按钮隐藏并在自检里注明。

- [ ] **PERF-04：agy 会话卫生**
  - 方案：插件页显示插件创建的 agy 会话数与磁盘占用（`agy conversations list`），提供「清理已结束任务的会话」按钮，只处理状态文件里记录过的 conversation id，不碰用户自己的会话；可选在 LRU 淘汰任务时一并 `compact`。
  - 验收：清理只影响插件记录的 id；清理后续接会自动冷启动而不是报错。

- [ ] **PERF-05：编排快照轮询热路径降本**（源自 `ds_ROADMAP` P2-6）
  - 现状：[orchestration-http.js](../orchestration-http.js#L205-L222) 每 2 秒轮询都要重扫 800 事件投影、对全量 payload 做 `JSON.stringify` + SHA-256，并在 `sendJson` 中再次序列化。
  - 方案：先补一个 1000+ 事件基准；按 `record.revision + session.seq + active/routes/budget/defaults 版本 + liveChildren` 缓存投影结果与序列化字节，SHA-256 与 HTTP 响应复用同一份序列化字符串，304 尽量短路在轻量键上（不引入复杂增量引擎，长远推送留给 `UX-03`）。
  - 验收：无变化轮询不重复投影也不双重序列化；1000+ 事件基准耗时显著下降；ETag/304 行为不变。

- [ ] **OBS-02：质量趋势统计**
  - 方案：在 `state-store` 的 30 天统计上增加维度：首轮通过率、平均评审轮数、stalled 次数、人工放行次数、finding 严重度分布、每任务平均成本；插件页「近 30 天」区块用纯 CSS 小图展示。
  - 验收：数据跨重启累计；多进程合并写入时这些计数同样不重复（复用 `REL-01` 的增量合并）。

- [ ] **OBS-03：重启后的编排历史保真**（源自 `ds_ROADMAP` P2-7 持久化部分）
  - 现状：内存 `record.calls`/`reviews` 重启即空，回退事件日志解析会丢失精确的 `model`/`effort`/`ms`/`tokens`/`adaptive`/`preflight` 与覆盖范围。
  - 方案：为已运行任务持久化紧凑的评审/调用元信息日志（**独立于频繁合并的 `state-store.json`**，按任务隔离或独立历史文件并设严格条数与保留期上限），重启后面板优先读取该元信息、事件日志仅作补充。
  - 验收：重启后仍可展示带精确 `model`/`effort`/`tokens`/`ms`/`adaptive` 的评审与调用历史；不拖慢 `state-store` 主状态写盘。

---

## v1.7.0 — 团队化与 CI 闸门（06/04 ~ 07/01）

目标：让闸门走出单机会话：同一套评审规则可以在 git hook 和 CI 里跑，monorepo 和团队项目也有合适的配置方式。

- [ ] **ECO-01：Headless CLI**
  - 方案：包内提供 `bin/dsh-agy`：`dsh-agy review [--base <ref>] [--format text|json|sarif|github]`，复用拆分后的 diff 收集、仓库策略、脱敏、预检、分片评审与解析模块，不依赖 DSH 运行时；可用于 `pre-push` hook 或 CI（CI 中需要能登录的 agy 环境）。
  - 依赖：`ENG-01`、`ENG-02`、`SEC-01`、`REV-01`、`OBS-01`。
  - 验收：在本仓库 `pre-push` 中运行得到与 DSH 内一致的判定；SARIF 输出能被 GitHub Code Scanning 识别。

- [ ] **ECO-02：Monorepo 分包策略继承**
  - 方案：子包目录下的 `.dsh-agy.json` 叠加在根配置之上；rubric / focus 合并，ignore 只能在根允许的范围内追加；信任判定（被本次改动修改即降级，沿用 `V1.1.1-FIX-02` 的基线 blob 比对）对每一层单独生效。
  - 验收：子包改动按「根 + 子包」规则评审；修改子包配置只让该层降级。

- [ ] **ECO-03：可选透传 `--project` / `--remote-agent`**
  - 方案：插件页高级区提供 agy 项目名与远端 agent 开关（默认关），用于团队共享 agy 项目上下文或把高强度评审放到远端执行；只读约束与 `cwd` 校验保持不变。
  - 验收：开启后命令行带对应参数；旧版 CLI 不认时一次性回退。

- [ ] **ECO-04：英文文档**
  - 方案：README 与 `docs/DETAIL.md` 提供英文版（`README.en.md`），中文仍是主文档；插件页与客户端已双语，不涉及代码。
  - 验收：npm 页面可以找到英文入口链接。

- [ ] **UX-03：推送替代轮询**（`FEAT-02` 中预留的升级项）
  - 方案：若 Host 的 HTTP 层允许长连接，为编排快照增加 SSE 通道，有变化才推送；不支持时保留现有的 2s / 6s 轮询 + 304（叠加 `PERF-05` 缓存）。
  - 验收：SSE 可用时运行中网络请求数显著下降；断线自动回落到轮询。

- [ ] **UX-04：桌面通知**
  - 方案：agy 调用超过一定时长后完成、或闸门进入「已停下」时，在窗口不可见的情况下发一次系统通知（视 Host / 浏览器通知权限而定）；插件页可关。
  - 验收：窗口可见时不通知；权限被拒时静默跳过。

---

## v2.0.0 — 编排深化与兼容层清理（07/02 ~ 07/19）

DSH 0.4.* 的接口适配已随 `v1.1.0` 发布（`ECO-05` / `QA-06`），本版本只保留编排深化与兼容层清理。

- [ ] **ORC-01：计划驱动的子任务编排**
  - 方案：在 `REV-04` 的结构化计划基础上，把可并行的步骤生成子任务 DAG，按子任务预算派给 DSH 子代理；每个子任务完成后按其范围做一次分段评审，最后总评审只看集成部分。面板新增 DAG 视图（步骤 → 子代理 → 评审状态）。
  - 依赖：`REV-01`、`REV-04`。
  - 验收：一个可拆分的中型任务能按 DAG 并行完成，每段评审可回看，总成本不高于串行做法的 1.2 倍。

- [ ] **ENG-04：清理兼容层**
  - 方案：大版本号允许破坏性变更：移除 `diffMaxChars` / `maxPromptChars` 旧字段名、`index.js` / `orchestration-http.js` 的历史转发导出、已废弃的配置字段，以及 `v1.1.0` 保留的历史 `preset === 'agy'` 会话兼容回退分支；提供一次性迁移提示。
  - 验收：旧配置首次加载时给出迁移说明；文档同步删除兼容说明。

---

## 不做的事（Non-goals）

- **让 agy 写文件或执行改动**：插件的核心价值就是「判断与执行分离」，agy 只读不变。
- **自动放行或模型可调用的放行工具**：放行只能由用户在闸门停下后点击。
- **后台定时调用 CLI**：自检、额度、会话列表都只在用户点击时执行。
- **由仓库文件放宽安全边界**：`allowedRoots`、脱敏开关、预检确认等永远不从 `.dsh-agy.json` 读取放宽项。
- **侵占或覆盖宿主预设的 persona 与工具集**：拆离预设后反重力只作为可独立开关的协同层存在，不强行改写 Standard / PTC / Creator / Minimal 等预设的原生体验。
- **引入重型前端框架/构建器或把本地状态上云加密**：客户端拆分保持零运行时依赖脚本，不新增多余的 agy 工具或档位。

## 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| DSH 预设 `isolate` 边界限制 Host 层直接穿透 `tools` / `systemPrompt` / `plan-mode` | `v1.1.0` 跨模式挂载需调整接入方式 | `ARCH-01` 先做实机验证，锁定可用挂载点与工具显隐/拒调策略，并提前确认历史 `preset-agy` 会话的升级表现 |
| agy CLI 升级改变事件形状或 flag | 解析失败、记账错误 | `QA-05` 契约回放 + 自检能力快照，新版本发布后先录制再升级 |
| DSH 0.3 / 0.4 鉴权与插件接口变化 | 远程会话 403 或旧版 fail-open | `V1.1.1-FIX-10` 仅认正向认证信号；`v1.1.0` 已逐条对照 0.4 升级指南，并在 0.4.0-alpha.1 与 0.3.0-rc.4 上各跑一轮真机冒烟 |
| DSH 0.4 仍处 alpha，接口可能继续变化 | 刚适配完又失效 | `v1.1.0` 以 0.4.0-alpha.1 为实测基线、只做最小适配；每次 DSH 升级先跑 `QA-06` 与 `npm test`，0.4 正式版发布后再复验 |
| 跨进程文件锁阻塞主线程 | Host UI 卡顿 | `REL-01` 同步抢锁严格有界（几十 ms），超时转异步重试并检测死进程 PID |
| ACP / 工具裁剪不可行 | v1.6.0 收益缩水 | 两项都先预研，不通过就关闭，不阻塞其它条目 |
| 分片评审成本上升 | 大改动额度消耗翻倍 | 调用前给出成本预估，软上限提示，可切回严格裁剪模式 |
| 元旦与春节假期 | 有效工作日减少 | 已在排期中扣除，`v1.1.1` 跳过元旦，`v1.1.2` 之后的 02 月窗口跳过春节 |

## 维护约定

- 每个版本开工时把本文件对应小节的条目复制成该版本的执行清单，完成后在条目下追加 `✅ vX.Y.Z：...` 说明（格式同 [V1.0_CHECKLIST.md](./V1.0_CHECKLIST.md)）；
- 新发现的缺陷用 `<版本>-FIX-xx` 编号，插入当期版本，不挤占后续版本；
- 调整排期时同步改「总排期」表与条目总表，并在本文件顶部更新整理日期。
