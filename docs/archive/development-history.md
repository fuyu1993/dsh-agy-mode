# 开发与演进规划 / Development Roadmap（v1.1.0 → v1.8.0）

> **历史归档**：本文件保留 v1.8.0 之前的完整路线图、条目总表与完成记录，仅作追溯；当前开发指南见 [../development.md](../development.md)，文档索引见 [../README.md](../README.md)。

> 当前已发布版本：`v1.8.0`（计划驱动 DAG 编排与兼容层清理，2026-12-30 发布到 npm 与 GitHub），`npm test` **788 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过
>
> 上一版本：`v1.7.0`（团队化与合规 CI 闸门，2026-12-30 发布到 npm 与 GitHub），`npm test` **771 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过
>
> 上一版本：`v1.6.0`（2026-12-30 发布到 npm 与 GitHub），`npm test` **717 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过
>
> 上一版本：`v1.5.1`（2026-12-30 发布到 npm 与 GitHub），`npm test` **686 项通过**  
> 上一版本：`v1.5.0`（2026-12-30 发布到 npm 与 GitHub），`npm test` **683 项通过**  
> 上一已发布版本：`v1.4.0`（2026-12-29 发布到 npm 与 GitHub），`npm test` **645 项通过**  
> 上一版本：`v1.3.2`（2026-12-29 发布到 npm 与 GitHub），`npm test` **567 项通过**  
> 上一版本：`v1.3.1`（repo scope 补丁，2026-12-29 已发布），`npm test` **554 项通过**  
> 上一版本：`v1.3.0`（结构拆分与契约测试，2026-12-29 已发布），`npm test` **550 项通过**  
> 上一版本：`v1.2.6`（编排交互收口与步骤、调用单行列表，2026-12-29 已发布），`npm test` **538 项通过**  
> 上一版本：`v1.2.5`（操作逻辑收口、评审修复闭环与高频提效，2026-12-28 已发布），`npm test` **527 项通过**  
> 上一版本：`v1.2.4`（深蓝鲸单视觉与 LeiBox 首轮 UX，2026-12-28 已发布），`npm test` **509 项通过**  
> 上一版本：`v1.2.3`（UI 美化轮与编排面板整体优化，2026-12-26 已发布），`npm test` **495 项通过**  
> 上一版本：`v1.2.2`（入口、快捷配置、窄屏适配与视觉基线刷新，2026-12-25 已发布），`npm test` **484 项通过**  
> 上一版本：`v1.2.1`（编排面板与工具卡，2026-12-25 已发布），`npm test` **458 项通过**  
> 上一版本：`v1.2.0`（UI 优化①：样式基座与插件页信息架构，2026-12-25 已发布），`npm test` **436 项通过**  
> 上一版本：`v1.1.2`（发布守卫、CI、真机基线与 `agy` 1.6 对齐，2026-12-25 已发布），`npm test` **423 项通过**  
> 当前版本：`v1.8.0`（计划驱动 DAG 编排与兼容层清理；✅ 2026-12-30 已发布）
>
> v1.8.0 更新：完成 `ORC-01`、`ENG-04`：计划驱动 DAG 子任务编排（依赖/文件范围、子代理并行派发、分段评审、集成评审与面板 DAG 视图）、兼容层清理（旧字段/旧导出/legacy preset 移除与一次性迁移提示）；`npm test` **788 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过
>
> 上一版本：`v1.7.0`（团队化与合规 CI 闸门；✅ 2026-12-30 已发布）
>
> v1.7.0 更新：完成 `ECO-01` ~ `ECO-04`、`UX-03`、`UX-04`：Headless CLI 与合规 CI 双轨、Monorepo 分包策略继承、`--project` / `--remote-agent`、英文文档、编排快照 SSE 推送与桌面通知；`npm test` **771 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过
>
> 上一版本：`v1.6.0`（官方共享服务、只读 Custom Agent、账户额度、会话卫生、轮询缓存、质量趋势与历史保真；✅ 2026-12-30 已发布）
>
> v1.6.0 更新：完成 `PERF-01` ~ `PERF-05`、`OBS-02`、`OBS-03`：`serverMode` 共享本地 server 附着与安全回退（第一阶段；常驻 NDJSON 第二阶段暂缓）、`planAgent`/`reviewAgent` 只读 Custom Agent 与模板导出、`agy usage --json` 个人/Workspace 额度、`agy conversations list/clean/compact` 会话卫生、编排快照轮询缓存、30 天质量趋势与独立持久化编排历史；`npm test` **717 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过  
> 上一版本：`v1.5.1`（agy_review 瘦身、默认自动转仓库评审与移除分片/第二意见；✅ 2026-12-30 已发布）  
> v1.5.1 更新：删除 `planner/chunked-review.js` 与全部分片 map-reduce 逻辑，移除 `secondOpinion` / `secondOpinionModel`；`largeDiffMode` 默认 `'repo'`（仅 `repo` / `strict`；旧 `chunked` 兼容读取已在 v1.8.0 移除）、`diffMaxBytes` 默认 `160000`；超预算或裁剪自动改为单次 `scope: "repo"` 并附完整变更清单 / stat / commits / SEC-01 告警与全部上下文，`autoSwitch` 元数据留痕，pass 正常开闸推进基线；`strict` 保留 `PARTIAL REVIEW` 锁门；`npm test` **686 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过
>
> 上一版本：`v1.5.0`（评审闭环、计划驱动与交互体验；✅ 2026-12-30 已发布）  
> v1.5.0 更新：完成 `REV-03` ~ `REV-06`、`REV-08`、`UX-02`、`UX-05`、`UX-06`：finding 申诉 / 误报统计与 rubric 采用确认、结构化计划与验收逐条对照、可选第二意见复核、专项评审 profile 与 `docs/rubrics/` 模板、`renderReview → parseReviewText` 往返保真、finding 草稿插入、快捷弹窗与策略表单可访问性、`refreshModels` 结构化反馈与未知 session 404、Host→仓库预检来源优先级；`npm test` **683 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过  
> 最近更新：2026-12-29（发布 `v1.4.0`：送审前密钥脱敏、预检最小环境与仓库预检一次性确认、官方 `--sandbox` / `--settings permissions.deny` / 可配 Turbo / `extraArgs` 护栏、大改动分片 map-reduce 评审、测试预检证据结构化、Prompt 尾部预算与特殊路径 diff 保真、状态存储跨进程锁与多窗口同步、Markdown/JSON 评审报告导出；`npm test` **645 项通过 / 0 失败**，`check:client` / `check:patch` / `check:schema` 通过）  
> 上一版更新：2026-12-29（发布 `v1.3.2`：质量闸门支持按目录 / 按文件切换（按 `finding.file` 聚合、可点击定位）；计划正文与 `agy_consult` / `agy_review` 工具卡回答支持安全 Markdown「预览 / Markdown」切换；禁止子代理调用全部 `agy_*` 工具并保留根闸门、stale 检测与委派预算；放行临时目录送审产物并补齐评审卡片间距；`npm test` **567 项通过**，`check:client` / `check:patch` / `check:schema` 通过）  
> 上一版更新：2026-12-29（发布 `v1.3.1` 补丁：修复 `agy_review` 显式 `scope: "repo"` 且未传 `work` 时误抛 `No working-tree diff was found` 的 bug；空 diff 拦截限定为 `wanted !== 'repo'`，`work` 统一 trim 判空并用于 tail，显式 `repo` 模式使用准确的全仓审查 prompt 文案，`git diff` 非零退出显式报错不静默回落；补充 4 项回归，`npm test` **554 项通过**，`check:client` / `check:patch` / `check:schema` 通过）  
> 上一版更新：2026-12-29（完成并发布 `v1.3.0` 的 `ENG-01` ~ `ENG-03` 与 `QA-05`：`client.js` 拆为 13 个 `src/client/*` 模块并由零依赖 `scripts/build-client.mjs` 生成（10,416 行产物、预览哈希不变）、`index.js` 拆为 8 个 `planner/*` 模块并保持 47 个导出不变、由 `REPO_CONFIG_SPEC` 生成并发布 `.dsh-agy.json` JSON Schema、落地 agy 1.5.17 / 1.5.28 / 1.6.4 离线契约夹具与 `doctor` 能力漂移提示；`npm test` **550 项通过**，覆盖率 97.49% 行 / 85.44% 分支 / 92.42% 函数）  
> 上一版更新：2026-12-29（完成并发布 `v1.2.6` 的 `UI-28` ~ `UI-31`：胶囊轻浮层与三色图例、窄栏元数据叠放与吸顶头收紧、步骤区与调用轨迹卡片化编号单行列表（角色 / 层级徽章、单行省略、状态勾叉、分隔线、调用用量内联、仅失败调用可点击）、运行中卡片回归普通卡片仅保留小绿点闪动、深蓝鲸胶囊开关、手风琴与滑动指示器、宽容器 6 档强度分段条、模型下拉悬浮层与 modal portal、预览与文档基线；`npm test` **538 项通过**，覆盖率 97.36% 行 / 84.96% 分支 / 92.42% 函数；详见 [VERIFICATION.md](../VERIFICATION.md)）  
> 上一版更新：2026-12-28（完成并发布 `v1.2.5` 的 `UI-24` ~ `UI-27`：评审修复建议/已解决折叠/复制反馈复位、快捷配置防误写与完整变更预览/共享 Combobox/后缀锁定/危险操作确认、编排配置动线去重与工具卡直达、设置页策略拆组联动/过滤/下钻/进度条与 `/agy` 瘦身；`npm test` **527 项通过**，覆盖率 97.36% 行 / 84.96% 分支 / 92.42% 函数；详见 [VERIFICATION.md](../VERIFICATION.md)）  
> 上一版更新：2026-12-28（完成并发布 `v1.2.4` 的深蓝鲸单视觉与 LeiBox 首轮 UX 改造 `UI-21` ~ `UI-23`，并规划 `v1.2.5` `UI-24` ~ `UI-27` 与 `v1.2.6` `UI-28` ~ `UI-31` 两轮 UI/UX 迭代清单；`npm test` **509 项通过**，覆盖率 97.41% 行 / 85.01% 分支 / 92.42% 函数；详见 [UI-DEEP-BLUE-WHALE.md](../UI-DEEP-BLUE-WHALE.md) 与 [UI-UX-LEIBOX.md](../UI-UX-LEIBOX.md)）  
> 上一版更新：2026-12-26（完成并发布 `v1.2.3` 的 UI 美化轮（`UI-15`）+ 编排面板整体优化（`UI-16` ~ `UI-20`）：字号 / 控件放大、info 语义色与状态色带、插件页品牌头 + 概览磁贴 + 三档模型单卡矩阵、快捷弹窗平铺与折叠、`/agy` 菜单瘦身；编排面板三页签（结论 / 过程 / 配置）、紧凑吸顶头、闸门 finding 去重、计划进度与宽窄布局；`npm test` **495 项通过**，覆盖率 97.41% 行 / 85.01% 分支 / 92.42% 函数；详见 [VERIFICATION.md](../VERIFICATION.md)。  
> 上一版更新：2026-12-25（完成并发布 `v1.2.2` 的 `UI-10` ~ `UI-14`：胶囊与入口状态、快捷配置弹窗重排、`/agy` 菜单分组与当前值、窄侧栏容器查询与中间省略、`1.2.x UI 基线` 与渲染守卫；`npm test` 484 项通过，覆盖率 97.41% 行 / 85.01% 分支 / 92.42% 函数）  
> 上一版更新：2026-12-25（完成并发布 `v1.2.1` 的 `UI-05` ~ `UI-09`：编排面板吸顶摘要头与折叠分组、`gate.dirs` 只读目录摘要与闸门「下一步」/放行二次确认、finding 分组与演进筛选/时间线、工具卡结论摘要与报错分类、统一状态视图与轮询失败重试倒计时；`npm test` 458 项通过，覆盖率 97.41% 行 / 85.01% 分支 / 92.42% 函数）  
> 上一版更新：2026-12-25（完成并发布 `v1.2.0` 的 `UI-01` ~ `UI-04`：`--agy-*` token 基座与组件变体、插件页五组信息架构与内嵌可搜索模型选择、字段级保存反馈/防抖/回滚、用量指标网格与自检分组清单；`npm test` 436 项通过，覆盖率 97.38% 行 / 84.70% 分支 / 92.38% 函数；并在隔离 DSH_HOME 的真实 DSH 0.4.0-alpha.1 + agy 1.6.4 上完成插件页渲染与交互验证（23 个真实模型过滤选择、折叠重载保持、自检 19 项 / 6 组））  
> 关联文档：[DETAIL.md](../DETAIL.md)（架构与交互说明）· [VERIFICATION.md](../VERIFICATION.md)（测试与真机验证记录）· [UI-DEEP-BLUE-WHALE.md](../UI-DEEP-BLUE-WHALE.md)（深蓝鲸视觉规范）· [UI-UX-LEIBOX.md](../UI-UX-LEIBOX.md)（LeiBox 交互取舍记录）

---

## 一、定位、核心原则与 Google 官方合规边界

### 1.1 定位与演进主线

1.0 系列完成了「agy 判断、DSH 执行、闸门签收」主链路；**v1.1.0** 已彻底移除独立预设 `preset-agy`，将本插件升级为 Host/profile 层的跨模式独立协同能力（叠加在 Standard / PTC / Creator / Minimal 及任意自定义预设之上），并同步完成了 DSH 0.4.* 适配（`ECO-05` / `QA-06`）。

后续演进沿七条主线推进：

1. **加固质量闸门与高危边界（v1.1.1）**：补齐结构化判定 fail-closed、`.dsh-agy.json` 基线 blob 信任校验、失败调用/`workdir` 脏检测、裁剪 diff 止血、目录级闸门收口与客户端缓存/轮询修复；
2. **夯实工程基线与对齐 `agy` 1.6.x（v1.1.2）**：冻结跨模式桌面 GUI 与真实模型真机基线，补齐三平台 CI、`config.js` 真实加载、lockfile、`none` 强度与动态模型预设、`doctor` 能力/合规水位探测；
3. **插件 UI 优化（v1.2.*）**：在不改动闸门与运行时语义的前提下，统一样式基座，重组插件页信息架构，把编排面板与工具卡改为「先看结论、再看细节」，并梳理胶囊、快捷配置弹窗与 `/agy` 入口，最后刷新真机视觉基线；
4. **结构拆分与契约测试（v1.3.0）**：以 `v1.2.*` 刷新后的 UI 基线为准，完成不改行为的 `client.js` / `index.js` 结构拆分与多版本契约测试；
5. **送审安全、官方权限引擎加固与多进程同步（v1.4.0）**：送审前密钥脱敏、预检执行隔离、接入官方 `--sandbox` + `--settings permissions.deny` 纵深只读防御、大改动分片评审与状态文件跨进程互斥同步；
6. **评审闭环、计划驱动与交互体验（v1.5.0）**：finding 申诉、结构化计划逐条对照验收、第二意见复核、专项 profile、文本往返完整度、可访问性与配置 API 收口；
7. **降冷启动、合规成本观测与走出单机（v1.6.0 ~ v1.8.0）**：以官方 `agy server`（次选 `--input-format stream-json`）替代高风险 ACP 重写，以官方 `--agent` 白名单裁剪工具集，区分个人/Workspace 接入 `agy usage`，为 CI Headless 闸门建立合规计费双轨，最终演进至计划驱动 DAG 编排。

### 1.2 不变的设计原则

- **跨模式零侵入**：未开启反重力协同的会话不注入反重力提示词、不拦截收尾与子代理、不额外触发 git/fs 采样，且不覆盖宿主预设自带的 persona 与工具集；
- **判断与执行分离**：`agy` 始终只读（`--mode plan` + 权限防御），不让它写文件或直接改代码；
- **闸门由插件 fail-closed 判定**：只认经过运行时校验的结构化判定，模型没有任何工具能自己放行；人工控制只由用户点击触发；
- **零后台轮询 CLI**：自检、模型目录、额度、会话列表与服务端状态一律手动点击或随正常调用惰性触发；
- **仓库配置只收紧、不放宽**：`.dsh-agy.json` 这类 agent 可写文件永远不能放宽 `allowedRoots`、脱敏规则或绕过预检确认。

### 1.3 Google 官方合规边界（Antigravity Additional Terms of Service）

当前架构处于 Google 官方明确**允许区**内：通过受支持的官方接口（headless `--print` / `--input-format`、`agy server`、`agy acp`）调用**未修改的官方 `agy` 二进制**，将其作为另一套 agent harness 的协作工具或子代理，并通过原生扩展机制（`--agent`、`--settings`、MCP、Skills、Hooks）定制行为。

后续所有版本必须严守以下 **4 条官方合规红线**：

1. **严禁提取/复用 OAuth 凭证或绕过官方 runtime**：绝不读取或解析 `~/.gemini/antigravity-cli` 中的凭证，也绝不直连后端接口；包括额度（`agy usage`）、会话管理（`agy conversations`）、模型目录（`agy models`）在内的一切交互一律走未修改的官方 CLI。
2. **严禁演进为裸模型代理（Raw Model Proxy）**：绝不新增通用 `/api/agy-mode/consult`、OpenAI/Anthropic 兼容反代或供外部循环直接消费的 HTTP 推理端点；Web 路由始终仅服务本机/已认证 owner 的配置管理、只读编排视图与人工控制。
3. **严禁个人 OAuth 跨人共享 / 团队订阅池化（Subscription Pooling）**：消费级个人账号 OAuth 仅限单人本机人工驱动。多贡献者 CI 流水线、共享团队评审队列（`ECO-01`）必须走官方 API 计费路径（`--settings '{"modelProvider":"gemini"}'` + `GEMINI_API_KEY`、Google Cloud PAYG / Vertex AI、Gemini Enterprise 或官方 Python SDK）。违规可能触发 Antigravity 服务封禁（官方仅提供**一次申诉机会**）。
4. **严禁使用内部未公开 Flag 或绕过组织策略上限**：不透传 `agy acp --help` 暴露的内部参数（如 `--cloud_code_endpoint`、`--override_user_agent_name`、`--use_stubby_auth`、`--is_google3_workspace`）；兼容 Google Workspace / Gemini Enterprise 管理员在 `gemini.admin.google.com` 设定的权限天花板（`Request Review` / `Auto` / `Turbo`）与允许模型清单，且**绝不**将 Workspace 账号引导至个人消费级 `one.google.com/ai/credits` 或 `/credits`。

### 1.4 已有护栏：不要推倒重来

以下现有机制方向正确，后续拆分与修复应保留并补测试，而不是推倒重写：

- **闸门基础**：epoch 防并发改动、按目录的 `dirtyCwds`、shell 前后 fingerprint、失败轮次上限、人工放行带原因、闸门持久化；
- **持久层基础**：temp+rename、revision/writerId、逐键 dirty 合并、spend 的 pending delta、200 root / 400 baseHead / 30 天上限；
- **评审与成本**：diff-first、预检默认关闭且仓库 preflight 需可信 provenance、自适应快审默认关闭且源码小改另需 opt-in、流式解析与 stdin→argv 回退、会话复用与 usage 水位线、token 计入 thinking、缓存命中率口径 `cached/(input+cached)`；
- **仓库策略**：`.dsh-agy.json` 不跟随符号链接、限制 32KB 与字段长度、忽略 `allowedRoots`、glob 线性编译；
- **客户端**：每会话共享 `snapshotHub`、可见性暂停、同会话单请求、channel LRU、304、中英文 key 对齐、`review-parser` 共享块自动同步。

---

## 二、版本总览与依赖关系

> 本规划不再为未发布版本设定时间窗口，也不做人日估算：版本只按下表顺序与「关键依赖链」推进，前一版本的验收项全部勾完即可开工下一版本。

| 版本 | 主题 | 条目 |
|---|---|---|
| **v1.1.0** | 脱离 Agent 预设的跨模式架构 + DSH 0.4.* 适配（✅ 2026-12-24 已发布） | `ARCH-01` ~ `ARCH-07d`、`ECO-05`、`QA-06` |
| **v1.1.1** | 质量闸门加固与高危缺陷修复（✅ 2026-12-25 已发布） | `V1.1.1-FIX-01` ~ `V1.1.1-FIX-11` |
| **v1.1.2** | 发布守卫、CI、真机基线与 `agy` 1.6 对齐（✅ 2026-12-25 已发布） | `QA-01` ~ `QA-04`、`UX-01`、`UX-07` |
| **v1.2.0** | UI 优化①：样式基座与插件页信息架构（✅ 2026-12-25 已发布） | `UI-01` ~ `UI-04` |
| **v1.2.1** | UI 优化②：编排面板与工具卡（✅ 2026-12-25 已发布） | `UI-05` ~ `UI-09` |
| **v1.2.2** | UI 优化③：入口、快捷配置、窄屏适配与视觉基线刷新（✅ 2026-12-25 已发布） | `UI-10` ~ `UI-14` |
| **v1.2.3** | UI 美化轮 + 编排面板整体优化（✅ 2026-12-26 已发布） | `UI-15` ~ `UI-20` |
| **v1.2.4** | 深蓝鲸全站视觉、宿主原生明暗、LeiBox 首轮 UX 与紧凑密度（✅ 2026-12-28 已发布） | `UI-21` ~ `UI-23` |
| **v1.2.5** | UI 优化⑤：操作逻辑收口、评审修复闭环与高频交互提效（✅ 2026-12-28 已发布） | `UI-24` ~ `UI-27` |
| **v1.2.6** | UI 优化⑥：LeiBox 轻浮层、窄栏优化、深蓝鲸微交互与基线收口（✅ 2026-12-29 已发布） | `UI-28` ~ `UI-31` |
| **v1.3.0** | 结构拆分与契约测试（不改行为；✅ 2026-12-29 已发布） | `ENG-01` ~ `ENG-03`、`QA-05` |
| **v1.3.1** | 修复 `agy_review` 显式 `scope: "repo"` 无 `work` 被误拒与 diff 失败静默回落（✅ 2026-12-29 已发布） | — |
| **v1.3.2** | 质量闸门按目录 / 按文件、计划与评审卡片 Markdown 预览、子代理禁用 `agy_*`、临时目录送审产物（✅ 2026-12-29 已发布） | — |
| **v1.4.0** | 送审安全、官方权限引擎加固、大改动评审与多进程同步（✅ 2026-12-29 已发布） | `SEC-01` ~ `SEC-03`、`REV-01`、`REV-02`、`REV-07`、`REL-01`、`OBS-01` |
| **v1.5.0** | 评审闭环、计划驱动与交互体验（✅ 2026-12-30 已发布） | `REV-03` ~ `REV-06`、`REV-08`、`UX-02`、`UX-05`、`UX-06` |
| **v1.5.1** | agy_review 瘦身：移除分片评审与第二意见，默认自动转仓库评审（✅ 2026-12-30 已发布） | — |
| **v1.6.0** | 官方共享服务降冷启动、工具裁剪、成本与质量趋势（✅ 2026-12-30 已发布；PERF-01 第二阶段常驻 NDJSON 暂缓） | `PERF-01` ~ `PERF-05`、`OBS-02`、`OBS-03` |
| **v1.7.0** | 团队化与合规 CI 闸门（✅ 2026-12-30 已发布） | `ECO-01` ~ `ECO-04`、`UX-03`、`UX-04` |
| **v1.8.0** | 编排深化与兼容层清理（✅ 2026-12-30 已发布） | `ORC-01`、`ENG-04` |

```mermaid
flowchart LR
  A0["v1.1.0<br/>脱离预设·跨模式<br/>+ DSH 0.4 适配<br/>已发布"] --> A1["v1.1.1<br/>闸门加固<br/>已发布"]
  A1 --> A2["v1.1.2<br/>CI/真机/1.6对齐<br/>已发布"]
  A2 --> B0["v1.2.0<br/>样式基座·插件页<br/>已发布"]
  B0 --> B1["v1.2.1<br/>编排面板·工具卡<br/>已发布"]
  B1 --> B2["v1.2.2<br/>入口·弹窗·基线刷新<br/>已发布"]
  B2 --> B3["v1.2.3<br/>UI 美化·面板三页签<br/>已发布"]
  B3 --> B4["v1.2.4<br/>深蓝鲸·LeiBox①·紧凑密度<br/>已发布"]
  B4 --> B5["v1.2.5<br/>操作逻辑·评审闭环·提效<br/>已发布"]
  B5 --> B6["v1.2.6<br/>轻浮层·窄栏·微交互·基线<br/>已发布"]
  B6 --> C["v1.3.0<br/>结构拆分与契约<br/>开发完成待发布"]
  C --> C1["v1.3.1<br/>repo scope 修复<br/>已发布"]
  C1 --> C2["v1.3.2<br/>闸门视图·Markdown预览<br/>子代理收口<br/>已发布"]
  C2 --> D["v1.4.0<br/>安全·权限·同步"]
  D --> E["v1.5.0<br/>评审闭环与体验"]
  E --> F["v1.6.0<br/>共享服务与趋势"]
  F --> G["v1.7.0<br/>团队与合规 CI"]
  G --> H["v1.8.0<br/>DAG编排·兼容清理<br/>已发布"]
  P1["PERF-01 agy server 预研<br/>v1.5 收尾"] -.-> F
  P2["PERF-02 --agent 模板预研<br/>v1.5 收尾"] -.-> F
```

**关键依赖链**：
- `V1.1.1-FIX-01` ~ `11` → `QA-01` / `QA-02`（避免把已知缺陷冻进跨模式真机基线）→ `v1.2.*` UI 优化（`UI-01` ~ `UI-30`）→ `UI-31`（刷新并冻结最终 `v1.2.*` 视觉与渲染基线）→ `ENG-01` / `ENG-02`（重构靠刷新后的基线回归）；
- `UX-07`（`doctor` 能力/合规水位数据）→ `UI-04`（自检结果可视化）；`V1.1.1-FIX-06`（闸门按目录收口）→ `UI-06`（按目录展示闸门）；
- `UI-01` / `UI-21`（深蓝鲸单视觉 token 基座）→ `UI-24` ~ `UI-30`（全部新控件与微交互只消费 `--agy-*` token、保持零额外运行时依赖）；`UI-25`（弹窗 `ModelCombobox` 与交互收口）→ `UI-28`（胶囊轻浮层联动完整弹窗）→ `UX-05`（剩余策略表单语义关联在 `ENG-01` 后收尾）；
- `V1.1.1-FIX-05`（裁剪 diff 止血）→ `REV-01`（大改动分片评审完整解）；
- `V1.1.1-FIX-11`（读错误分类）→ `REL-01`（跨进程锁与多窗口内存同步）；
- `ENG-02`（`index.js` 拆分）→ `REV-01` / `REV-03` / `REV-04` / `REV-07`；
- `QA-05`（agy 1.5/1.6 契约录制）→ `PERF-01`（接入 `agy server` / `stream-json` 前先有可回放基准）；
- `ENG-01` + `ENG-02` + `SEC-01` + `REV-01` + `OBS-01` → `ECO-01`（Headless CLI 复用拆分后的纯函数模块）。

### 条目总表

| ID | 标题 | 优先级 | 版本 |
|---|---|---|---|
| ARCH-01 ~ 07d | 脱离 `preset-agy` 的独立跨模式架构（详见第五节归档） | P0 | ~~v1.1.0~~ ✅ |
| ECO-05 / QA-06 | DSH 0.4.* 接口适配、owner 闸门与 0.3/0.4 双版本冒烟 | P0 | ~~v1.1.0~~ ✅ |
| V1.1.1-FIX-01 | 结构化评审结果 fail-closed（原 `ds_ROADMAP` P0-1） | P0 | v1.1.1 |
| V1.1.1-FIX-02 | 仓库配置信任校验防 `.gitignore` 绕过（原 P0-2） | P0 | v1.1.1 |
| V1.1.1-FIX-03 | 失败的 shell/文件调用也检查是否改盘（原 P0-3） | P0 | v1.1.1 |
| V1.1.1-FIX-04 | 把 `bash`/`pwsh` 的 `workdir` 与文件工具路径纳入脏检测（原 P0-4） | P0 | v1.1.1 |
| V1.1.1-FIX-05 | 被裁剪/省略的 diff 禁止静默签收（原 P0-5 止血版） | P0 | v1.1.1 |
| V1.1.1-FIX-06 | 闸门状态按目录/epoch 收口，过期 pass 不入正常历史（原 P1-1） | P1 | v1.1.1 |
| V1.1.1-FIX-07 | 调用次数与软预算口径统一（原 P1-3） | P1 | v1.1.1 |
| V1.1.1-FIX-08 | 客户端缓存与轮询生命周期修复（原 P1-4） | P1 | v1.1.1 |
| V1.1.1-FIX-09 | 场景预设不得重新启用已关闭档位（原 P1-5） | P1 | v1.1.1 |
| V1.1.1-FIX-10 | 远程配对鉴权收尾与非代理合规边界守卫（原 P1-6 收敛版） | P1 | v1.1.1 |
| V1.1.1-FIX-11 | `state-store` 读错误分类与长 turn 事件窗一致性（原 P1-2/P2-7） | P1 | v1.1.1 |
| QA-01 | 真机 DSH 桌面端跨模式 GUI 冒烟基线（结转 `V1-TEST-01`） | P0 | v1.1.2 |
| QA-02 | 真实模型端到端任务回归（结转 `V1-TEST-02`） | P0 | v1.1.2 |
| QA-03 | 发布脚本集成客户端生成块与补丁结构检查（结转 `V1-TEST-03`） | P0 | v1.1.2 |
| QA-04 | PR / push CI、三平台矩阵、lockfile 与 `config.js` 真实加载（原 P2-1） | P0 | v1.1.2 |
| UX-01 | 对齐官方模型与账号体系：`none` 强度、动态场景预设与 Workspace/ToS 报错分类 | P1 | v1.1.2 |
| UX-07 | `doctor` 升级为 `agy` 1.6.x 能力 + 安全/合规水位零额度自检 | P2 | v1.1.2 |
| UI-01 | 样式基座收口：设计 token、组件变体与动效/高对比度适配 | P1 | v1.2.0 |
| UI-02 | 插件页信息架构重组（分组、折叠、模型选择就近） | P1 | v1.2.0 |
| UI-03 | 插件页字段级保存反馈与输入防抖 | P1 | v1.2.0 |
| UI-04 | 用量统计与自检结果可视化 | P2 | v1.2.0 |
| UI-05 | 编排面板分层布局：摘要头、小节折叠与长列表收纳 | P1 | v1.2.1 |
| UI-06 | 质量闸门状态卡：下一步提示、按目录展开与控制确认 | P1 | v1.2.1 |
| UI-07 | 评审与 finding 阅读体验（分组、筛选、轮次时间线） | P2 | v1.2.1 |
| UI-08 | 工具卡紧凑化：头部结论摘要与报错分类提示 | P1 | v1.2.1 |
| UI-09 | 空态 / 加载态 / 错误态统一 | P2 | v1.2.1 |
| UI-10 | 胶囊与 `◈ 编排` 入口状态一致化 | P1 | v1.2.2 |
| UI-11 | 快捷配置弹窗重排（作用域显式化、场景预览、未保存提示） | P1 | v1.2.2 |
| UI-12 | `/agy` 命令菜单分组与当前值展示 | P2 | v1.2.2 |
| UI-13 | 窄侧栏与中英文排版适配 | P2 | v1.2.2 |
| UI-14 | UI 视觉基线刷新与渲染回归守卫 | P0 | v1.2.2 |
| UI-15 | 字号、状态层与信息密度打磨 | P1 | ~~v1.2.3~~ ✅ |
| UI-16 | 编排面板三页签信息架构（结论 / 过程 / 配置） | P1 | ~~v1.2.3~~ ✅ |
| UI-17 | 紧凑吸顶头与粘性遮挡修复 | P1 | ~~v1.2.3~~ ✅ |
| UI-18 | 闸门 / 评审去重与计划进度 | P1 | ~~v1.2.3~~ ✅ |
| UI-19 | 过程页、配置页与宽栏双列布局 | P2 | ~~v1.2.3~~ ✅ |
| UI-20 | 编排面板响应式、无障碍与回归基线 | P1 | ~~v1.2.3~~ ✅ |
| UI-21 | 深蓝鲸全站单视觉重构与宿主原生明暗适配 | P1 | ~~v1.2.4~~ ✅ |
| UI-22 | LeiBox 首轮 UX 增强（吸顶目录、场景预览卡、弹窗快捷键、评审筛选与摘要复制） | P1 | ~~v1.2.4~~ ✅ |
| UI-23 | 紧凑桌面密度与窄容器场景卡结构解耦修复 | P1 | ~~v1.2.4~~ ✅ |
| UI-24 | 评审修复建议补全、已解决折叠与复制反馈自动复位 | P0 | ~~v1.2.5~~ ✅ |
| UI-25 | 快捷配置弹窗逻辑收口（无改动防误写、完整变更预览、共享 Combobox、后缀强度检测与危险操作确认） | P0 | ~~v1.2.5~~ ✅ |
| UI-26 | 编排配置动线去重、席位聚焦联动与工具卡去重直达 | P1 | ~~v1.2.5~~ ✅ |
| UI-27 | 设置页「评审与安全」拆组联动、概览下钻、过滤检索、诊断进度条与 `/agy` 瘦身 | P1 | ~~v1.2.5~~ ✅ |
| UI-28 | 标题栏胶囊轻浮层与三色状态图例（参考 LeiBox `status-picker`） | P1 | ~~v1.2.6~~ ✅ |
| UI-29 | 窄侧栏元数据叠放展开、吸顶头滚动瘦身与步骤角色区分（参考 LeiBox `stacked-metadata`） | P1 | ~~v1.2.6~~ ✅ |
| UI-30 | 运行态微流光描边与深蓝鲸控件精修（Toggle / 手风琴 / 6 档分段 / 滑动滑块，参考 LeiBox `border-beam`） | P2 | ~~v1.2.6~~ ✅ |
| UI-31 | `v1.2.*` 收口基线刷新、静态预览同步与回归守卫 | P0 | ~~v1.2.6~~ ✅ |
| ENG-01 | 拆分 `client.js` 为 `src/client/*`（结转 `CHORE-01`） | P1 | ~~v1.3.0~~ ✅ |
| ENG-02 | 拆分 `index.js`（规划端运行时） | P1 | ~~v1.3.0~~ ✅ |
| ENG-03 | 发布 `.dsh-agy.json` 的 JSON Schema | P2 | ~~v1.3.0~~ ✅ |
| QA-05 | agy 多版本契约测试（1.5/1.6 stream-json 录制回放 + `--help` 能力快照） | P1 | ~~v1.3.0~~ ✅ |
| SEC-01 | 送审前密钥检测与脱敏 | P0 | v1.4.0 |
| SEC-02 | 预检命令执行加固 | P1 | v1.4.0 |
| SEC-03 | 官方权限引擎纵深防御：`--sandbox`、`--settings permissions.deny`、可配 Turbo 与 `extraArgs` 护栏 | P0 | v1.4.0 |
| REV-01 | 大改动分片评审（map-reduce，衔接 `V1.1.1-FIX-05`） | P0 | v1.4.0 |
| REV-02 | 预检证据结构化（测试数 / 覆盖率） | P1 | v1.4.0 |
| REV-07 | Prompt 尾部预算、裁剪后增量对比与 Git 特殊路径 diff 保真（原 P2-3/P2-4） | P2 | v1.4.0 |
| REL-01 | 状态存储跨进程互斥锁与多窗口运行态磁盘同步（原 P1-2/P2-2） | P1 | v1.4.0 |
| OBS-01 | 评审报告导出（Markdown / JSON） | P2 | v1.4.0 |
| REV-03 | Finding 申诉与误报反馈 | P1 | v1.5.0 |
| REV-04 | 结构化计划与「计划-实现」逐条对照 | P1 | v1.5.0 |
| REV-05 | 高风险改动的第二意见复核 | P2 | v1.5.0 |
| REV-06 | 专项评审 profile 与 rubric 模板库 | P2 | v1.5.0 |
| REV-08 | 评审文本 `renderReview → parseReviewText` 往返完整度（原 P2-5） | P2 | v1.5.0 |
| UX-02 | Finding 一键插入追问草稿 | P2 | v1.5.0 |
| UX-05 | 快捷配置弹窗与策略表单可访问性（原 P2-8） | P2 | v1.5.0 |
| UX-06 | 配置接口反馈、未知 session 校验与来源优先级收口（原 P2-9） | P2 | v1.5.0 |
| PERF-01 | 接入官方 `agy server`（`--server`）与 `--input-format stream-json` 降冷启动 | P1 | v1.6.0 |
| PERF-02 | 基于官方 Custom Agent（`--agent`）白名单裁剪只读工具集 | P1 | v1.6.0 |
| PERF-03 | 接入 `agy usage --json` 账户额度（区分个人与 Workspace 语义） | P1 | v1.6.0 |
| PERF-04 | agy 会话卫生（清理 / 压缩插件创建的会话） | P2 | v1.6.0 |
| PERF-05 | 编排快照轮询热路径降本（原 P2-6） | P2 | v1.6.0 |
| OBS-02 | 质量趋势统计（首轮通过率、平均轮数、问题分布） | P1 | v1.6.0 |
| OBS-03 | 重启后的编排历史保真（原 P2-7 持久化部分） | P2 | v1.6.0 |
| ECO-01 | Headless CLI（个人 hook / 合规 API 计费 CI 双轨闸门） | P1 | v1.7.0 |
| ECO-02 | Monorepo 分包策略继承 | P2 | v1.7.0 |
| ECO-03 | 可选透传 `--project` / `--remote-agent`（合规校验） | P2 | v1.7.0 |
| ECO-04 | 英文文档 | P2 | v1.7.0 |
| UX-03 | 推送替代轮询（SSE，视 Host 能力） | P2 | v1.7.0 |
| UX-04 | 长调用完成 / 闸门停下时的桌面通知 | P2 | v1.7.0 |
| ORC-01 | 计划驱动的子任务编排（plan → DAG → 子代理 → 分段评审） | P1 | v1.8.0 |
| ENG-04 | 清理兼容层（旧字段名、旧导出路径与历史 `preset-agy` 兼容分支） | P2 | v1.8.0 |

---

## 三、未完成版本详细规划（v1.1.1 → v1.8.0）

### v1.1.1 — 质量闸门加固与高危缺陷修复（✅ 已发布）

目标：在跨模式新架构之上，集中清零质量闸门可信度、安全边界、客户端缓存与远程鉴权收尾缺陷，为冻结全量真机基线与结构拆分扫清隐患。所有条目遵循「先写会红的回归测试，再修复」。

- [x] **V1.1.1-FIX-01：结构化评审结果 fail-closed**（原 P0-1）
  - 现状：[resolveVerdict](../../index.js#L363-L368) 对 `{}`、`{ verdict: 'error', findings: [] }`、`{ verdict: 'fail', findings: [{ severity: 'critical', problem: 'x' }] }` 等畸形输出均返回 `pass`；下游返回时还会静默填充 `severity ?? 'minor'` 与 `problem ?? ''`。
  - 方案：前置统一的 `validateStructuredReview(structured)` 运行时校验，只接受明确的 `'pass' | 'fail'`、`Array.isArray(findings)`、合法 `severity` 枚举及非空 `problem`；任何非法形状直接报错/保持闸门关闭，不依赖 CLI `--json-schema`；同时保留合法的「`fail` 且仅 `minor`/`nit` → `pass with notes`」语义并移除下游静默兜底。
  - 验收：上述畸形形状均有回归测试且保持闸门关闭；合法的 `pass with notes` 行为不变。
  - ✅ v1.1.1：新增 `validateStructuredReview` 运行时校验（`verdict` 仅 `pass`/`fail`、`findings` 必须是数组、`severity` 必须是合法枚举、`problem` 非空），`agy_review` 先校验再派生判定，畸形输出直接抛错保持闸门关闭；`resolveVerdict` 改为 fail-closed 并删除下游 `severity ?? 'minor'` / `problem ?? ''` 兜底；保留「fail 且仅 minor/nit → pass with notes」。回归：test/index.test.js 2 项。

- [x] **V1.1.1-FIX-02：仓库配置信任校验防 `.gitignore` 绕过**（原 P0-2）
  - 现状：`loadReviewRepoPolicy` 依赖 `git status --porcelain` + `git diff --name-only <base>` 为空来判 `trusted = true`；若 `.gitignore` 忽略 `.dsh-agy.json`，agent 新建的配置文件会让两条命令皆返回空而被误判为可信。
  - 方案：以基线提交中的 blob 为准——先解析该配置文件相对 Git 仓库根目录的路径 `relPath`（兼容子目录 `cwd` 找到配置文件的场景），确认 `baseHead:<relPath>` 存在，再将工作区文件内容与该 blob（或 `git hash-object`）逐字节比对一致才判 `trusted = true`；非 Git 或无 `baseHead` 继续保持 fail-closed。
  - 验收：被 `.gitignore` 忽略的新建配置降级；基线中存在且未改的根目录与子目录 tracked 配置均可信；修改/暂存/重命名均不可信。
  - ✅ v1.1.1：`loadReviewRepoPolicy` 改为基线 blob 校验 —— `git ls-tree <baseHead> -- :(literal).dsh-agy.json`（相对配置文件所在目录）确认基线 blob 存在，再按仓库对象格式（sha1/sha256）对工作区原始字节计算 git blob 哈希并与基线比对；新增 provenance `not-in-baseline`。回归 4 项：`.gitignore` 隐藏的新建配置降级、子目录 tracked 配置可信、根目录 tracked 配置在子目录评审时可信、修改/暂存/重命名均不可信。

- [x] **V1.1.1-FIX-03：失败的工具调用也检查是否改盘**（原 P0-3）
  - 现状：`tools/execute` 中间件仅在 `result.isError === false` 时标脏；非零退出但已写文件的 shell 命令（如格式化、生成器、快照写入失败）不会触发闸门。
  - 方案：运行时对 `SHELL_TOOLS` 无论 `isError` 与否都做调用前后 `repoFingerprint` 对比，指纹变化即标脏（保留非 Git/git 不可用且读数缺失时不误伤只读命令的保护）；直接文件工具在可能部分生效的失败路径按保守策略标脏。事件日志回退 `gateFromEvents` 因无磁盘指纹，不盲目把所有失败 shell（如 `grep` 返回 1）标脏，跨重启保真以 `persistedGate` 为准。
  - 验收：`echo x > a && exit 1` 标脏并触发收尾提醒；纯只读失败命令不标脏；持久化闸门在重启后与运行时一致。
  - ✅ v1.1.1：shell 工具不论 `isError` 都做调用前后 `repoFingerprint` 对比，指纹变化即标脏；无读数且失败时不误伤（只读失败命令不标脏）；失败的文件工具保守标脏。回归 2 项：`echo x > a && exit 1` 标脏并触发收尾提醒且重启持久化一致；`grep` 失败不标脏；失败的 `write` 标脏。

- [x] **V1.1.1-FIX-04：把 `bash`/`pwsh` 的 `workdir` 与文件工具目标路径纳入脏检测**（原 P0-4）
  - 现状：`v1.1.0` 已在 `resolveCwd` 支持 `bash`/`pwsh` 的 `workdir`，但尚未解析 `write`/`edit`/`str_replace_editor`/`apply_patch` 的文件路径参数；且 `baseHeads` 按 `baselineDir`（仓库根）做键而 `dirtyCwds` 按子目录做键，会导致根目录评审清不掉子目录脏项。
  - 方案：将「工具影响目录解析（`resolveToolTargetCwds`）」与 `resolveCwd` 分离，覆盖 `workdir` 及文件工具目标路径的 `dirname`；无法解析时保守标记相关目录；将 Git 仓库内的 `dirtyCwds` 与 `baseHeads` 统一归并到 `baselineDir` 规范化键（明确静态边界：不解析 shell 脚本内部的任意 `cd`）。
  - 验收：A 会话通过 `workdir` 或跨目录 `write` 修改 B 会标脏 B；在 B（或其仓库根）调用 `agy_review` 能覆盖并清除该脏项；只读 `workdir` 命令不标脏。
  - ✅ v1.1.1：新增 `resolveFileTargetCwds` / `patchFilePaths`，覆盖 `bash`/`pwsh` 的 `workdir` 与 `write`/`edit`/`str_replace_editor`/`apply_patch` 的目标路径 `dirname`（无路径时保守回落 workspace）；`dirtyKeyFor` 把 Git 仓库内 `dirtyCwds` 与 `baseHeads` 统一归并到 `baselineDir` 规范化键。回归 2 项：跨仓库 `workdir`/跨目录 `write` 标脏另一仓库并由该仓库评审清除；子目录与根目录双向清除，只读 `workdir` 不标脏。

- [x] **V1.1.1-FIX-05：被裁剪/省略的 diff 禁止静默签收（止血版）**（原 P0-5）
  - 现状：预算耗尽时会发送 `The change was omitted` 后照常请求 verdict；`collected.clipped` 目前只禁止自适应降档，不阻止闸门把不完整评审当成完整 `pass` 并推进 `baseHead`。
  - 方案：先落地低复杂度安全底线（完整分片自动评审留给 `v1.4.0` 的 `REV-01`）：
    1. `diffRoom <= 128` 时直接拒绝走 `diff` 签收，提示改用 `scope: "repo"` 或缩减 `evidence`；
    2. `collected.clipped === true` 或存在被省略的非噪音 untracked 文件时，区分「仅裁剪了锁文件/产物（`LOW_PRIORITY_DIFF_RE`）」与「裁剪了源码/配置文件」；源码/配置被裁时在结果中标记 `partial: true` 与 `omittedFiles`，**禁止清空闸门及推进 `baseHead`**，要求改用 `scope: "repo"`、排除无关路径或由用户人工放行。
  - 验收：超预算源码 diff 与超长 evidence 无法静默 pass；正常大小的评审不受影响。
  - ✅ v1.1.1：`collectDiff` 返回 `omittedFiles`；`diffRoom <= 128` 时在调用 agy 前抛错拒绝 diff 签收并提示缩减 `evidence` 或改用 `scope: "repo"`；源码/配置被裁或非噪音 untracked 被省略时结果标记 `partial: true` + `omittedFiles`，闸门保持关闭且不推进 `baseHead`；仅锁文件/产物被裁仍正常通过。回归 4 项。

- [x] **V1.1.1-FIX-06：闸门状态按目录/epoch 收口，过期 pass 不入正常历史**（原 P1-1）
  - 现状：`gateOf` 的 `unresolved`/`findings`/`rounds`/`epoch` 为全任务共享，A 目录 pass 会清空 B 目录的 blocker 并重置 `maxReviewRounds`，并发改 B 也会误伤 A 的 pass；且 `recordReview` 早于中间件的 epoch 校验，导致过期 pass 进入正常历史。
  - 方案：将 `unresolved`/`findings`/`rounds`/`epoch` 归属到目录（`baselineDir`）维度，仅当所有 dirty 目录均通过时才全局清零，同步做好 `state-store` 旧格式 `gates` 的向后兼容迁移（`reviveGate`）；把 epoch 有效性判断与 `recordReview` 收拢到同一状态转换中，过期 pass 标为 `stale`、不计入正常轮次，面板与运行时只消费这份最终状态。
  - 验收：B fail → A pass 后 B 的 blocker、轮次与提醒仍在；并行改 B 不误伤 A 的 pass；同目录并发修改时历史与闸门一致显示 `stale`。
  - ✅ v1.1.1：gate 新增按目录 `dirs`（`unresolved`/`findings`/`rounds`/`cycle`/`epoch`/`stale` 归目录，`stalled` 仍任务级）；新增 `dirStateOf` / `refreshGateView` / `settleReview` 统一收口（epoch 校验与 `recordReview` 同一状态转换，过期 pass 标 `stale` 并写入历史与面板）；`serializeGate`/`reviveGate` 兼容旧任务级 gates 迁移，`snapshotGate` 按目录聚合。回归：index 3 项 + orchestration-store 3 项。

- [x] **V1.1.1-FIX-07：调用次数与软预算口径统一**（原 P1-3）
  - 现状：`recordSpend` 在 `usage == null` 时直接返回，纯文本回答分支与 usage 增量为 0 的续接调用均不增加 `calls`，导致 `softCallLimit` 与日统计偏小。
  - 方案：将「调用计数」与「token 统计」解耦——每次成功调用均计 `calls + 1`（注释与 UI 明确不含失败/中止调用），token 字段有则累加、无则跳过；内存 spend、pending delta、日统计和软预算统一口径；`costLine` 在 token 全 0 时避免显示误导性的 `0 in, 0 out`。
  - 验收：无 usage 的纯文本成功调用使 `calls + 1` 并触发软上限告警；续接增量为 0 时计一次调用且 token 不虚增。
  - ✅ v1.1.1：`recordSpend` 对没有 usage 的成功调用也 `calls + 1`（token 有则累加、无则加 0），内存 spend、pending delta、日统计与软预算同口径；空回答失败不计入；`costLine` 在 token 全 0 时显示 `no token usage reported` 而非 `0 in, 0 out`；client 用量行 title 说明只统计成功调用。回归 3 项。

- [x] **V1.1.1-FIX-08：客户端缓存与轮询生命周期修复**（原 P1-4）
  - 现状：轮询失败清掉 `snapshot` 却保留 `revision`，下轮 304 直接 return 不通知，UI 永久卡在不可用态；`createConfigStore.load` 的 `force=true` 需完善 `.finally` 校验与并发取消；插件页部分写操作绕过 `configStore` 导致胶囊与 `/agy` 不同步；`configStore.cache` 无上限。
  - 方案：轮询失败时清掉 `revision`（或保留旧快照加弱错误态），304 确保必要时通知订阅者；`configStore.load` 引入 generation/AbortController 并在 `.finally` 校验 `inflight.get(key) === pending`；插件页写操作（含跨模式默认启用策略）统一更新或失效 `configStore`；为 `configStore.cache` 加有界 LRU 并保留当前会话。
  - 验收：200 → 500 → 304 自动恢复展示；逆序响应不覆盖新状态；插件页改模型或默认启用策略后胶囊与 `/agy` 即时同步；灌入 200+ session 缓存受上限约束。
  - ✅ v1.1.1：`snapshotHub` 轮询失败时清掉 `revision`，收到 304 且当前无快照时丢弃 revision 立即重新全量拉取；`configStore.load` 增加每键 AbortController（force 重载 abort 旧请求）与 `.finally` 按 `inflight.get(key) === pending` 清理；cache 改为有界 LRU（200，`peek` 触摸顺序）；插件页 `refreshModels` 与 `applyPreset` 改走 `configStore.save`。回归 4 项（client-bundle）。

- [x] **V1.1.1-FIX-09：场景预设不得重新启用已关闭档位**（原 P1-5）
  - 现状：快捷弹窗 `applyPreset` 写 `next[...Enabled] = true`，`/agy` 场景分支硬编码 `enabled: true`，与插件页及 README 的承诺冲突。
  - 方案：三处共用只含 `model`/`effort` 的 scene payload，依赖服务端保留未提交的 `enabled` 字段。
  - 验收：关闭 review 后分别从弹窗、`/agy`、插件页应用任一场景（含全局与会话覆盖两种作用域），`reviewEnabled` 保持 `false`。
  - ✅ v1.1.1：新增 `sceneTierPayload` 只输出 `model`/`effort`，插件页、快捷弹窗、`/agy` 三处共用；快捷弹窗不再把 draft 的 `*Enabled` 置 true，`/agy` 不再发送 `enabled: true`；服务端逐字段合并保留未提交的 `enabled`。回归 4 项（含全局与会话两种 scope 的 config-http 用例）。

- [x] **V1.1.1-FIX-10：远程配对鉴权收尾与非代理合规边界守卫**（原 P1-6 收敛版）
  - 现状：`v1.1.0` 已在 `config-http.js` 与 `orchestration-http.js` 落地 **owner 闸门**（接收 Host 第 3 参 `peer`：`peer?.principal?.kind === 'owner'` 放行含远程配对，非 owner 返回 403 fail-closed，`peer === undefined` 维持旧宿主 `requestRejection`/回环兜底）。剩余部分为：真实远程配对与本地反代下的非 owner Peer 真机验证，以及确认「非 owner 的远程策略」（如 `share-viewer` 是否一律 403 或提供只读视图）。
  - 方案：
    1. 保持所有写接口与人工控制接口对非 owner 严格 403 fail-closed；决定编排只读 GET 是否对 `share-viewer` 保持 403（默认推荐继续全量 403，最符合单用户隐私与合规边界）；
    2. 补充真机远程配对与本地反代负面用例验证；
    3. 增加合规架构守卫测试：确保 HTTP 路由清单仅包含配置、自检与编排视图/人工控制，绝不暴露通用推理/模型代理端点（守住 Google ToS 禁止 Raw Model Proxy / 多用户中继的红线）。
  - 验收：DSH 0.3/0.4 真实远程配对 owner 正常、反代非 owner 403、旧版 DSH 0.2 保持 fail-closed、路由面合规守卫全绿。
  - ✅ v1.1.1：确认并保持非 owner 对 config 读写、doctor、编排只读 GET 与人工控制全量 403（`share-viewer` 不提供只读视图，最符合单用户隐私与合规边界），owner 放行、旧版 DSH 的 `requestRejection`/回环兜底保持 fail-closed；新增 `test/compliance.test.js` 4 项守卫：只注册 config 前缀与 orchestration 两条路由、无推理/模型代理端点、非 owner 全量 403、owner 放行与旧宿主回退。

- [x] **V1.1.1-FIX-11：`state-store` 读错误分类与长 turn 事件窗一致性**（原 P1-2 / P2-7）
  - 现状：`readDocument` 把 `EACCES`/`EBUSY` 等读错误一律当 `missing`，后续写盘可能静默覆盖用户数据；`orchestration-snapshot.js` 在长 turn 超过 800 事件且 `turn/start` 掉出窗口时，`buildSteps` 标 `ACTIVE` 而 `callsFromEvents` 标 `canceled`，且 `readSessionEvents` fallback 未按尾部截断。
  - 方案：`readDocument` 仅把 `ENOENT` 视作 `missing`，其余 I/O 错误返回可诊断状态且禁止覆盖原文件，损坏文件隔离备份（保留最近 1–2 份 `.corrupt.*.bak`）；`latestTurnWindow` 在窗口未见 `turn/start` 时向前回溯查找（或统一开放态语义），`snapshotEvents` fallback 按 `limit` 尾部截断。
  - 验收：注入 `EACCES` 不会覆盖原文件；损坏文件留有备份；801+ 事件的未结束 turn 下 `steps` 与 `calls` 状态一致。
  - ✅ v1.1.1：`readDocument` 仅 `ENOENT` 视作 missing，其余 I/O 错误（EACCES/EBUSY/EISDIR）返回可诊断状态且写盘拒绝覆盖（`info().readError`）；损坏文档先备份 `.corrupt.<时间>.bak`（最多保留 2 份）；`readSessionEvents` 两种 reader 都按 limit 尾部截断，尾窗无 `turn/start` 时向前回溯（上限 `MAX_EVENT_LOOKBACK`）补上最近 turn start；`latestTurnWindow` 无 turn/start 时统一 `ended: true`/`open: false` 语义，使 `buildSteps` 与 `callsFromEvents` 一致。回归：state-store 2 项 + orchestration-snapshot 4 项。

---

### v1.1.2 — 发布守卫、CI、真机基线与 `agy` 1.6 对齐（✅ 已发布）

目标：在跨模式新架构与闸门加固版本之上，冻结全量真机基线，补齐依赖锁定、`config.js` schema 真实加载与跨平台 CI，并对齐 `agy` 1.6.x 的模型矩阵、思考强度、账户报错语义与零额度自检能力。

- [x] **QA-01：真机 DSH 桌面端跨模式 GUI 冒烟基线**（结转 `V1-TEST-01`）
  - 内容：npm 包装进本地 profile 并重启宿主，逐项截图留档：多模式（Standard / PTC / Creator / Minimal）下首页与标题栏的 `agy` 启停胶囊、插件页全部卡片/默认启用策略/场景按钮、`/agy`、工具卡 `step_update` 实时进度与中止、编排面板 8 个区块的滚动与四个控制、重启后的激活态/闸门/会话恢复，以及 DSH 0.3/0.4 远程鉴权路径。
  - 产出：`docs/VERIFICATION.md` 新增「1.1.2 真机基线」小节，附截图清单，作为 `ENG-01` / `ENG-02` 的回归基准。
  - 验收：清单逐项勾完；发现的问题当场修掉再进入 `v1.2.*`（该基线同时作为 `v1.2.*` UI 改动的「改前」对照）。
  - ✅ 2026-12-25 已完成：`npm pack` 装入隔离 `DSH_HOME` 的真实 DSH `0.4.0-alpha.1`，由 Chromium 逐项操作并留档 28 张截图（`review/v1.1.2-qa/`，清单写入 `docs/VERIFICATION.md`「1.1.2 真机基线」），覆盖四模式首页/标题栏胶囊、插件页（含 1.6.4 自检 7 项全 ✓ 与 23 个模型 chip）、`/agy`、快捷弹窗（含 `repoPolicy`）、工具卡 `step_update` 与「中止」、编排面板 8 区块滚动与人工控制、重启后激活态/持久化 `dirty` 闸门/计划与评审恢复，以及 401/200/403 鉴权与 `smoke-dsh04` 20/20。当场修复 3 个实机问题并补回归：①暗色主题 `.agy-btn-primary` 白底白字；②`resolveScenePresets` 在 `agy 1.6.4` 目录误选 `gemini-4-hydrogen-high`；③编排面板页脚截断显示 `任务 session-`。

- [x] **QA-02：真实模型端到端任务回归**（结转 `V1-TEST-02`）
  - 内容：真实 `agy` 1.6.x + DSH（在 Standard 或 PTC 模式下开启反重力）跑一个小任务的完整链路：跳过开场 → `agy_consult` 规划（至少两版）→ 实现 → 预检失败被拦 → 预检通过送审 → `agy_review` fail → 增量复审 pass → 汇报。
  - 验收：记录每一步的耗时与 token，写进 `VERIFICATION.md`，同时把「未验证」里的「完整真实对话」一项划掉。
  - ✅ 2026-12-25 已完成：使用真实 DSH `0.4.0-alpha.1`（`auto/deepseek-v4.1-flash-1214`）+ 真实 `agy 1.6.4`（`gemini-4-hydrogen` / `high`）在带可信 `.dsh-agy.json` 的隔离 Git 仓库完成全链路（跳过开场 → `plan` v1 & v2 → 实现与 `review` fail ×2 → 增量复审 `pass` 且缓存命中 91%~93% → 开启 `allowRepoPreflight` 后预检失败本地拦截零 agy 调用 → 修正后 `✓ node --test in 140ms` 复审 `pass`），共 6 次成功调用（98.0s，84,954 输入 / 283,276 缓存 / 13,455 输出 / 7,565 思考），逐项记录已写入 `docs/VERIFICATION.md` 并划掉「未验证」对应条目。

- [x] **QA-03：发布脚本集成客户端生成块与补丁结构检查**（结转 `V1-TEST-03`）
  - 现状：`scripts/release.sh` 只跑 `npm test`，`check:client` 与 `check:patch` 需手动执行。
  - 方案：`release.sh` 在测试之后依次跑 `npm run check:client` 与 `npm run check:patch`。
  - 验收：故意改坏 `cordis.patch.yml` 或 `client.js` 生成块，`release:check` 失败退出。
  - ✅ v1.1.2：`scripts/release.sh` 在 `npm test` 之后、notes 校验与 `--dry-run`/打包之前依次执行 `npm run check:client` 与 `npm run check:patch`，任一失败 `fail` 退出；`publish.yml` 也补跑两项守卫。新增 `test/release-guards.test.js` 2 项：断言顺序与失败退出文案，并从脚本提取守卫行用假 `npm` 验证失败时非零退出。临时 git 副本实测 `release:check` 基线 exit 0，改坏 `cordis.patch.yml` 或 `client.js` 生成块后都在打包前 exit 1。

- [x] **QA-04：PR / push CI、三平台矩阵、lockfile 与 `config.js` 真实加载**（原 P2-1）
  - 现状：`.github/workflows/` 只有 tag 触发的 `publish.yml` 且不装依赖；仓库无 lockfile，`npm test` 从未导入依赖 `@deepseek-ai/schemastery` 的 `config.js`。
  - 方案：
    1. 确认 `@deepseek-ai/schemastery` 在公网 registry 可安装后提交 lockfile，CI 与 `publish.yml` 改用 `npm ci`；
    2. 新增 `config.js` 真实导入、默认值 / `volatile()` 字段契约测试，以及对 `npm pack` 产物的加载冒烟；
    3. 新增 `ci.yml`（`push` / `pull_request` 触发，`ubuntu` / `macos` / `windows` × Node `22` / `24`），运行 `npm test`、`check:client`、`check:patch` 与核心模块分支覆盖率门槛。
  - 验收：三平台全绿；删掉一个 `volatile`、改错默认值或破坏 `cordis.patch.yml` 结构都会变红；Windows 失败用例要么修复要么带原因显式 `skip`。
  - ✅ v1.1.2：提交 `package-lock.json`（`@deepseek-ai/schemastery 3.20.1` + `@deepseek-ai/cosmokit 1.10.1` + `@standard-schema/spec 1.1.0`，全部解析自 `registry.npmjs.org`）；`publish.yml` 改为 `npm ci` 并跑两项守卫；新增 `.github/workflows/ci.yml`（`push` / `pull_request` × `ubuntu-latest` / `macos-latest` / `windows-latest` × Node `22` / `24`，跑 `npm test`、`check:client`、`check:patch`，Linux Node 22 额外跑 `npm run test:coverage`）。新增 `test/config-load.test.js` 3 项（真实导入 `config.js`、32 个字段的 volatile 与默认值契约、`none` 强度选项）、`test/pack-smoke.test.js` 1 项（`npm pack` → 解包 → 从产物导入 `config.js` / `index.js`）、`test/ci-config.test.js` 3 项（工作流与 lockfile 契约），以及 CRLF 检出下的生成块比较回归（`client-bundle` 1 项）。`test:coverage` 门槛：分支 80% / 行 90% / 函数 85%（本地实测 84.72% / 97.31% / 92.35%）。Windows 兼容：目录符号链接改 junction，文件符号链接与 `chmod 000` 用例带原因显式 `skip`，预检 shell 断言兼容 `ComSpec`，`DSH_HOME` 断言改用 `path.join`。本地 macOS 全量通过；三平台 CI 首次运行尚待推送后确认。

- [x] **UX-01：对齐官方模型与账号体系——补齐 `none` 强度、动态场景预设与 Workspace / ToS 报错分类**
  - 现状：
    1. `AGY_EFFORTS`（[config-model.js](../../config-model.js#L15)）缺少 `agy` 已支持的 `none` 思考强度；
    2. `SCENE_PRESETS`（[config-model.js](../../config-model.js#L219-L241)）仅写死 `gemini-3.8-flash` 与 `gemini-4-hydrogen`，未覆盖官方旗舰模型 `gemini-4-neon`、`gemini-4-carbon` 与混合路由 `gemini-pro-orchestrator`；且 Free / Starter 账号无权访问 Neon/Carbon，硬编码旗舰 ID 会直接报 entitlement 错误；
    3. `authHint` / `entitlementHint` / `rateLimitHint`（[index.js](../../index.js#L415-L448)）未区分个人账号与 Google Workspace / Team / Enterprise / PAYG 报错，也未单独识别账号受限 / ToS 告警。
  - 方案：
    1. `AGY_EFFORTS` 加入 `none`，插件页与快捷弹窗下拉同步（快问档默认或省钱场景可选 `none`）；
    2. 场景预设支持结合 `modelCatalog`（来自 `agy models`）动态解析：严格把关/日常均衡在账号可用时优先匹配 `gemini-4-neon` / `gemini-4-carbon` / `gemini-pro-orchestrator`，不可用时平滑回落 `gemini-4-hydrogen`；
    3. 细化错误分类与提示文案：
       - Workspace 预付 AI Credits 耗尽 / spending limit / 管理员禁用模型 → 提示联系管理员在 `gemini.admin.google.com` 处理（**绝不**出现 `one.google.com/ai/credits` 或 `/credits` 引导）；
       - 疑似账号受限 / ToS 告警 → 归类为不可重试的快失败并提示查看官方 Antigravity 申诉说明，绝不触发自动重试。
  - 验收：选 `none` 后命令行带 `--effort none`；不同 `modelCatalog` 样本下场景预设不选出无权模型；Workspace 与 ToS 报错样本均命中对应分类且零重试。
  - ✅ v1.1.2：`AGY_EFFORTS` 加入 `none`（`config-model.js` / `index.js` / `client.js` 三处同步），省钱场景快问档默认 `none`；新增 `resolveScenePresets(catalog)`：严格把关优先 `gemini-4-neon` / 快问 `gemini-4-carbon`，日常均衡优先 `gemini-4-carbon`，混合路由 `gemini-pro-orchestrator` 作为候选，均平滑回落 `gemini-4-hydrogen`，目录为空或未读取时保持静态默认，非空目录下绝不选出目录外的模型（支持带强度后缀的 id）；`config-http.js` 的 `presets` 改为动态解析，插件页 / 快捷弹窗 / `/agy` 共用同一响应。新增 `workspaceHint` / `accountRestrictionHint` / `failureHint` 并接入 `runAgy` 的快失败分支（零重试）、最终错误文案与 `agy_models`；Workspace 只引导 `gemini.admin.google.com`，绝不出现消费级 `/credits` 链接，ToS 提示官方申诉说明。回归：`config-model` 3 项、`config-http` 1 项、`index` 3 项（含零重试与 `--effort none` argv 断言）。

- [x] **UX-07：`doctor` 升级为 `agy` 1.6.x 能力与安全/合规水位零额度自检**
  - 现状：[config-runtime.js](../../config-runtime.js#L439-L448) 的 `runDoctor` 仅检测 5 个旧 flag（`stdin` / `streamJson` / `jsonSchema` / `disableSlashCommands` / `addDir`）。
  - 方案：不增加额外额度消耗（复用现有 `--help` 输出解析，按需在用户点击时附查 `agy server status`），扩展返回：
    1. 新能力矩阵：`sandbox`、`settings`、`server`、`agent`、`streamJsonInput`、`usage`、`conversations`；
    2. 当前运行安全/合规水位摘要（只读模式、是否启用 `--sandbox`、是否开启 Turbo / 权限 deny、是否附着共享本地 server、自定义只读 Agent 状态）；
    3. 插件页「环境自检」卡片清晰渲染上述水位标签。
  - 验收：仍保持零 prompt 调用、零后台轮询；模拟 `agy 1.5` 与 `agy 1.6.4` 的 `--help` 输出能准确区分能力开关。
  - ✅ v1.1.2：`config-model.js` 新增 `CLI_SAFETY`（`index.js` 的 argv 构建与 doctor 共用，自检不会声称调用没有使用的保护）与 `parseCliCapabilities(helpText)`（保留旧 `flags` 五项，新增 `capabilities` 七项）；`runDoctor` 返回 `capabilities`、`safety`（`readOnlyMode` / `sandbox` / `turbo` / `permissionDeny` / `sharedServer` / `customReadOnlyAgent`）与 `server`（仅在 CLI 支持 `server` 时附查一次 `agy server status`，零额度、零 prompt）；`doctorLines` 与中英文字典渲染能力矩阵、安全水位与 server 状态，旧报告字段缺失时保持原渲染。回归：`config-model` 1 项、`config-runtime` 2 项（含可选 server 探测失败不中断）、`client-bundle` 1 项（含 zh/en key 对齐）；真机 `agy 1.6.4 --help` 解析七项能力全为 true。

---

### v1.2.* — 插件 UI 优化

目标：在 `v1.1.2` 冻结的真机基线之上，集中优化本插件的全部界面——插件页、编排面板、工具卡、胶囊 / `◈ 编排` 入口、快捷配置弹窗与 `/agy`，解决「信息平铺、结论要找、保存反馈离操作太远、窄侧栏挤压、高频操作路径长」等问题，并在 `v1.3.0` 结构拆分前冻结最终视觉与交互基线。按阶段演进为七个小版本：`v1.2.0` 打样式基座与插件页，`v1.2.1` 做编排面板与工具卡，`v1.2.2` 收口入口、弹窗、窄屏并刷新基线，`v1.2.3` 做字号美化与编排三页签，`v1.2.4` 统一深蓝鲸单视觉 / 宿主明暗与 LeiBox 首轮 UX / 紧凑密度，`v1.2.5` 清零操作逻辑断层并提效高频路径，`v1.2.6` 吸收 LeiBox 轻交互模式完成轻浮层、窄栏优化、微交互打磨与最终基线收口。

全系列共同遵守的范围约束：

- **只改呈现，不改语义**：闸门判定、运行时激活门控、配置合并与持久化逻辑不变；确需新数据时，只允许在快照 / 配置响应中**加法**新增只读字段（如 `gate.dirs`），旧客户端忽略即可；
- **不新增路由、不新增后台轮询**：继续复用 `/api/agy-mode/config`、`/orchestration`、`/doctor`，守住 `V1.1.1-FIX-10` 的路由面合规守卫；新增的刷新 / 重试动作一律由用户点击触发；
- **跨模式零侵入**：未开启协同的会话只保留灰态胶囊与 `/agy` 开关项，不因改版多出任何常驻元素；
- **零依赖与单一视觉**：继续在单文件 `client.js` 内以 `h()` + `GLOBAL_STYLE` 实现，不引入前端框架、CSS 预处理器或额外运行时 npm 依赖；只保留「深蓝鲸」一套视觉并跟随宿主 `color-scheme`（token 块外无裸色 / 裸圆角 / 裸字号）；新增文案中英文 key 同步并通过现有对齐测试，`check:client` / `check:patch` 保持全绿；
- **可访问性不倒退**：新组件沿用 `:focus-visible`、`toggleOnKey` 等现有约定；完整的弹窗焦点圈闭与表单语义仍由 `v1.5.0` 的 `UX-05` 在 `ENG-01` 之后交付，本系列只预留结构钩子。

#### v1.2.0 — 样式基座与插件页信息架构（✅ 已发布）

- [x] **UI-01：样式基座收口（设计 token、组件变体与动效 / 高对比度适配）**
  - 现状：[GLOBAL_STYLE](../../client.js#L1355-L1589) 约 230 条规则逐条内联 `var(--dsw-alias-*, light-dark(...))` 兜底色，同一语义色（品牌 / 成功 / 警告 / 危险）重复数十次；按钮有 `agy-btn`、`agy-orch-control`、`agy-tool-abort`、`agy-orch-copy`、`agy-chip` 等多套近似实现，`agy-quick-repo-policy` 与 `agy-orch-repo-policy` 两套样式几乎相同；字号散落在 9 ~ 14px 之间；脉冲动画不受 `prefers-reduced-motion` 约束。
  - 方案：
    1. 在样式头部集中定义 `--agy-*` 语义 token（文字层级、背景层级、边框、品牌色、success / warning / danger 的前景与底色、圆角、间距、字号阶梯），统一映射宿主 `--dsw-alias-*` 并保留 `light-dark()` 兜底，其余规则只引用 `--agy-*`；
    2. 按钮 / 徽标 / 胶囊收敛为少量变体（`default` / `primary` / `ghost` / `danger` × `sm` / `md`），severity 与 verdict 配色各只定义一次，合并两套 repo-policy 样式；
    3. `prefers-reduced-motion: reduce` 下关闭脉冲动画、改为静态标记；`forced-colors: active` 下状态不只靠颜色区分（补图标或文字）。
  - 验收：与 `QA-01` 截图对比，除有意调整外无视觉回归；新增静态守卫测试——token 块之外不出现裸十六进制色值；明暗主题下各状态文字对比度满足 WCAG AA。
  - ✅ v1.2.0：`GLOBAL_STYLE` 头部以 `:root` 定义 40+ 个 `--agy-*` token（文字/背景/边框/品牌/状态前景与底色/圆角/间距/字号/焦点环），宿主 `--dsw-alias-*` 只在 token 块出现；全部规则改为只引用 `--agy-*`，原始十六进制与 rgba 兜底清零（字号 9–14px 阶梯化、圆角 4–14px 归并）。按钮收敛为 `.agy-btn` 基座 + `primary` / `ghost` / `danger` × `sm` / `md` 变体，`.agy-orch-control`、`.agy-tool-abort`、`.agy-orch-copy` 折叠进共享基座；`.agy-pill` 与 `.agy-orch-pill`、两套 repo-policy、tool card 与编排面板的 severity / verdict 配色各合并为一条分组规则。新增 `prefers-reduced-motion: reduce`（作用域限于 `agy-*` 元素，关闭脉冲与过渡）与 `forced-colors: active`（系统高亮描边/边框 + 现有 ✓/⚠/✗ 文本与图标）两块。兜底色的明暗对比度按 WCAG AA 重新校准（如浅色 text-3 `#676e7d`、brand `#1d6ab0/#6cb6f0`、success `#167747`、warning `#a64c08`、danger `#a3211b`）。回归：`client-bundle` 新增 3 项——token 边界守卫（token 块外无 hex/rgb/host token、引用 token 都有定义、变体与合并规则存在、胶囊 hover 不继承 disabled 样式）、AA 对比度（15 组前景/背景 × 明暗 + 主按钮）、动效与强制配色块。

- [x] **UI-02：插件页信息架构重组**
  - 现状：[SettingsCard](../../client.js#L859-L1184) 自上而下平铺约 12 个区块（三档模型、场景、子代理、行为、默认启用、预检、评审策略、保存状态、用量、自检、模型目录），既不分组也不能折叠；模型目录 chip 在页面最底部，要先聚焦某一档的输入框再滚到底部点选（隐式 `focusedTier` 耦合）；「刷新模型列表」按钮和保存状态挤在页面中部。
  - 方案：
    1. 按使用频率分五组：**状态概览**（激活来源、自检摘要、今日用量）→ **模型与场景**（三档 + 一键场景）→ **协同行为**（默认启用、子代理预算、开场确认、打断）→ **评审与安全**（预检、仓库策略、评审策略）→ **诊断**（完整自检、用量明细）；低频的后两组默认折叠，折叠状态只存在客户端本地；
    2. 每一档改为内嵌可搜索的模型选择（数据仍来自 `modelCatalog`），「刷新模型列表」移到该组标题行，去掉底部全局 chip 区与 `focusedTier` 隐式耦合；
    3. 只读（`writable === false`）原因改为顶部横幅说明，不再散落在页面中部。
  - 验收：所有既有配置项都能在新分组中找到，写入的字段名不变（`form.set` 调用集合有测试守护）；折叠状态在刷新页面后保留；纯键盘可完成模型选择。
  - ✅ v1.2.0：`SettingsCard` 重组为五个 `SettingsGroup`——状态概览（激活来源 / 自检摘要 / 今日用量）、模型与场景、协同行为、评审与安全、诊断；后两组默认折叠，`localStorage['dsh-agy-mode:settings-fold:v1']` 只存客户端折叠状态，刷新后恢复。每档改为内嵌可搜索 combobox：聚焦展开 `modelCatalog`、输入过滤、↑↓ 激活、Enter 选中、Esc 关闭、`aria-activedescendant` + `role="listbox"/"option"`，仍允许直接键入任意模型 id 并保持自由文本；「重新读取本机模型」移到模型组标题行；底部全局 chip 区与 `focusedTier` 耦合删除。只读原因以顶部 `.agy-readonly-banner` 展示（`snapshot.writable !== true`，带 `reason`/`readonlyReason` 时附原因）。回归：`client-bundle` 新增 4 项——模型选择器键盘/鼠标/过滤/自由文本、五组折叠与 localStorage 恢复、29 个配置字段逐项驱动后 `form.set` 字段名集合精确匹配、只读横幅与全部输入禁用。

- [x] **UI-03：插件页字段级保存反馈与输入防抖**
  - 现状：全页只有一个 `note`（已保存 / 保存失败），离被修改的字段很远；子代理数字输入框 `onChange` 每按一次键就 `form.set` 一次，每次都会触发一次 DSH profile 重组；保存失败后输入框仍显示未生效的新值。
  - 方案：保存状态下沉到字段 / 分组（保存中 → ✓ 已保存 → 数秒后淡出；失败就地显示原因并回滚为已生效值）；数字与文本输入改为失焦、回车或短防抖后提交，越界值在本地即时提示、不发请求；同一字段的并发保存以最后一次为准。
  - 验收：连续键入 `12` 只产生一次写入；模拟写入失败时字段回滚并就地报错；不同字段的保存状态互不干扰。
  - ✅ v1.2.0：移除页面级 `saving`/`note`，改为每字段 `FieldStatus`（`saving` → `✓ saved` → 4 秒后淡出；`err` 带错误原因）与分组标题聚合状态；`runAction` 以每字段序号做 last-write-wins，过期成功/失败不会覆盖较新状态。新增 `NumberInput` / `TextInputField` / `useDebouncedScheduler`：数字与文本在失焦、回车或 450ms 静默后提交（模型框只在失焦/回车/点选时提交，避免把未输完的 id 写进配置）；越界整数即时显示 `numberRangeHint` 并 `aria-invalid`，不发请求，失焦回滚；`form.set` 失败时清空草稿回到快照中的已生效值。回归：`client-bundle` 新增 5 项——连续键入 1→12 仅一次写入 + 越界本地拦截 + 失焦回滚、失败字段就地报错回滚而另一字段保持成功、同字段重叠写入以最后一次为准（旧请求随后失败被忽略）、保存进行中继续输入的新草稿不被回写清除、防抖写入在途时失焦不重复提交同一值。

- [x] **UI-04：用量统计与自检结果可视化**
  - 现状：用量是一整行 `今日: … | 近 7 天: …` 的拼接字符串；自检结果是 `doctorLines` 输出的 `<pre>` 纯文本。
  - 方案：用量改为「今日 / 近 7 天」两列小指标网格（调用、输入、输出、思考、缓存命中率），超过软上限的指标标黄；自检改为分组清单（版本 / 登录 / 模型目录 / 能力矩阵 / 安全与合规水位），每项 ✓ / ⚠ / ✗ 附一句处置建议，直接消费 `UX-07` 的能力与水位字段，并保留「复制原始报告」。仍然只在用户点击时执行，不加后台刷新。
  - 依赖：`UX-07`。
  - 验收：模拟 `agy 1.5` 与 `agy 1.6.4` 的自检样本都能正确渲染；字段缺失时回落为文本行而不报错；没有任何后台请求。
  - ✅ v1.2.0：`UsageGrid` 将今日 / 近 7 天改为两列 × 五指标（调用、输入、输出、思考、缓存命中率），调用数与输入+输出+思考超过 `softCallLimit` / `softTokenLimit`（0=关闭，与成本护栏同口径）的指标 `data-over="true"` 标黄并显示软预算告警；概览组显示今日用量摘要。新增 `doctorSections` + `DoctorReport`：按版本 / 登录 / 模型目录 / 能力矩阵 / 安全与合规水位（另有运行环境：暴露工具、状态文件、仓库配置）分组，每项 ✓/⚠/✗ + 详情 + 处置建议，直接消费 `report.capabilities` / `report.safety` / `report.server`（含 `server.error` 兜底）；结构化字段全缺时回落为 `doctorLines` 的 `<pre>` 文本；保留「复制原始报告」（复制未修改的 JSON），新报告到达时重置「已复制」；只读动作使用各自的动词（自检：运行中/已完成/自检失败；用量：刷新中/已刷新/刷新失败；模型：读取中/已读取/读取失败），不再显示「已保存」。插件页与 `/agy` 弹窗共用该组件，仍只在点击时请求。回归：`client-bundle` 新增 2 项——1.5 / 1.6.4 / 未登录 / 缺失字段 / sharedServer 开与关的 `doctorSections` 纯函数断言，以及页面渲染（两列十项指标与标黄、点击前零 doctor 请求、分组清单与建议、只读动作不显示 saved、复制原始 JSON 与新报告重置、旧报告回落文本、三次点击仅三次 doctor 请求）。

#### v1.2.1 — 编排面板与工具卡（✅ 已发布）

- [x] **UI-05：编排面板分层布局（摘要头、小节折叠与长列表收纳）**
  - 现状：[OrchestrationPanelView](../../client.js#L3536-L3710) 的八个小节按固定顺序平铺，最需要注意的成本告警反而放在页脚；调用（≤ 40）与步骤列表全部展开，长任务要大量滚动；小节标题不带数量。
  - 方案：
    1. 顶部新增吸顶摘要头：运行态、闸门一句话状态、成本告警（从页脚上移）与本任务累计用量；
    2. 小节按「结论 → 过程 → 配置」重排：闸门 → 评审 → 计划 → 清单 → 调用 → 步骤 → 席位 / 子代理预算；每个小节可折叠并分别记住状态，标题显示计数（如 `调用 7`、`步骤 23`、`未解决 3`）；
    3. 调用与步骤默认只显示最近 N 条（运行中与失败的条目始终可见），其余收进「展开全部」。
  - 验收：长任务（40 次调用、数百步骤）首屏即可看到闸门与评审结论；折叠状态在重开面板后保留；`QA-01` 记录的「八个区块均可滚动到达」不倒退。
  - ✅ v1.2.1：面板顶部新增吸顶摘要头 `.agy-orch-summary`（运行态 / 闸门一句话 / 成本告警从页脚上移 / 本任务累计用量）；八节按「闸门 → 评审 → 计划 → 清单 → 调用 → 步骤 → 席位 → 预算」重排，`PanelSection` 提供折叠开关与 `aria-expanded`，标题带计数（闸门未解决数、评审轮数、清单/调用/步骤/席位数量），折叠状态写入 `localStorage['dsh-agy-mode:orch-panel-fold:v1']` 并在重开面板后恢复；调用默认显示最近 8 条、步骤最近 12 条（运行中与失败/ERROR/ACTIVE 始终可见），其余收进「展开全部」按钮。回归：`test/panel-v121.test.js` 3 项（摘要头与节顺序/计数、40 调用 + 200 步骤的收纳与展开、折叠状态持久化）。

- [x] **UI-06：质量闸门状态卡（下一步提示、按目录展开与控制确认）**
  - 现状：[GateSection](../../client.js#L3192-L3243) 只展示状态词、轮数与事实标签，下一步要用户自己推断；`V1.1.1-FIX-06` 之后闸门已按目录维护，但快照只给聚合视图；「接受现状放行」与其他控制按钮视觉上等权。
  - 方案：
    1. 状态卡给出一句「下一步」：`dirty` → 等待送审；`fail` → 需修复 N 项 blocker / major；`stalled` → 需要你决定（放行 / 重置轮次）；`stale` → 改动晚于评审，需要重审；`partial` → 评审不完整（列出 `omittedFiles`）；
    2. 快照加法新增只读的 `gate.dirs` 摘要（目录、状态、轮次、未解决数），面板可按目录展开；旧快照没有该字段时维持现有聚合展示；
    3. 控制分级：放行使用 `danger` 变体，必须填写原因并二次确认；进行中与失败原因就地显示在按钮旁。
  - 验收：每种闸门状态样本都有对应的中英文「下一步」文案；多目录样本可展开查看；未填原因时放行不可提交；控制仍只能由用户点击触发，模型没有可达入口。
  - ✅ v1.2.1：`gateNextStep` 为 `dirty` / `fail` / `stalled` / `stale` / `partial`（最新评审 `partial: true`，列出 `omittedFiles`）/ `reviewing` / `accepted` / `clean` 各给出中英文「下一步」标题与建议，渲染在闸门卡片内。快照加法新增只读 `gate.dirs: [{ dir, state: 'dirty'|'fail'|'stale'|'clean', rounds, unresolved }]`（`orchestration-store.js` 的 `snapshotGate`：仅当运行时 `gate.dirs` 为非空 Map 时输出，排序 fail → stale → dirty → clean 再按目录名，上限 32；旧/派生闸门省略该字段，`normalizeGate` 透传；迁移遗留的合成 `(task)` 桶不输出）。面板在 `gate.dirs` 存在时显示「按目录查看 (N)」折叠列表（状态词、目录路径、轮次与未解决数），旧快照维持聚合展示。放行按钮改为 `agy-orch-control-danger` 危险变体，原因必填（空白时禁用并就地提示），首次点击进入二次确认并显示取消与说明，再次点击才调用 `accept-stalled`；忙碌与失败原因仍就地显示。回归：`panel-v121.test.js` 4 项（8 种状态 × 中英文案、多目录展开与旧快照回落、原因/二次确认/取消/忙碌失败提示），`orchestration-store` / `orchestration-snapshot` 新增 6 项（多目录状态排序、截断、旧闸门无 dirs、normalizeGate/assembleSnapshot 透传、迁移桶过滤）。

- [x] **UI-07：评审与 finding 阅读体验**
  - 现状：finding 按返回顺序平铺；问题演进标签（新增 / 仍存在 / 已消除）只是行内小标；轮次串只有 chip，看不出 fail → pass 的走势；过长的 `problem` 完整展开。
  - 方案：finding 按严重度分组并显示组内计数；演进标签做成可点选的筛选 chip；轮次串改为带判定配色的紧凑时间线；长文本默认截断两行、可展开；宿主提供打开文件能力时 `file:line` 可点击，否则保持复制（与 `UX-02` 的插入草稿互不冲突）。
  - 验收：20+ 条 finding 的样本按严重度正确分组；筛选与切换轮次不触发额外请求；宿主没有打开文件 API 时行为与现状一致。
  - ✅ v1.2.1：`ReviewSection` 用 `groupFindingsBySeverity` 把 finding 按 blocker → major → minor → nit 分组并显示组内计数；`new` / `persisted` 演进标签保留在行内，并新增可点选的筛选 chip（全部 / 新增 / 仍存在，带计数，`aria-pressed`，纯本地状态、不发请求）；轮次串改为带判定配色圆点与 PASS / PASS · notes / FAIL / STALE / PARTIAL 文字的紧凑时间线；长 problem（>140 字符或含换行）默认两行截断（`-webkit-line-clamp`）并提供展开/收起；宿主提供 `openFile` / `openDocument` / `open` 服务（候选 `fileViewer` / `fileOpener` / `documentPreview` / `workspaceFiles` / `editor` / `workspaceController`）时 `file:line` 渲染为可点击按钮，否则保持纯文本 + 原有复制动作。回归：`panel-v121.test.js` 3 项（24 条 finding 分组/筛选零请求、长文本截断与宿主打开器、时间线判定配色与切轮次本地化）。

- [x] **UI-08：工具卡紧凑化与报错分类提示**
  - 现状：[AgyToolView](../../client.js#L2888) 结束后只显示判定 chip，要展开才知道问题数量与严重度；调用失败时直接展示原始 stderr。
  - 方案：卡片头部给出结论摘要（如 `FAIL · 2 blocker · 1 minor · 38s · 12k tok`），用词与配色和面板一致；失败卡优先展示分类后的提示与处置建议（登录、限流、权限 / entitlement、Workspace 组织策略，复用 `UX-01` 的分类），原始报错收进折叠区；运行中卡片的「最新活动」行限制高度，避免对话流抖动。
  - 依赖：`UX-01`。
  - 验收：pass / pass with notes / fail / partial / stale 以及各类报错样本的头部摘要都正确；运行中卡片高度保持稳定。
  - ✅ v1.2.1：新增纯函数 `classifyToolError(text, lookup)`（按 Workspace 组织策略 → 账号 / ToS 受限 → 未登录 → 权限 / entitlement → 限流 / 配额 → 通用 的 UX-01 顺序分类，中英文标签、提示与处置建议）、`toolResultMetrics(block)`（只读取已结算 block 真实携带的耗时 / tokens：`durationMs` / `ms` / `meta` / `result` 或 `time - callTime`；tokens 取 input+output+thinking，不估算）、`toolSeverityCounts(findings)`（非零严重度计数）。`AgyToolView` 结束卡头部保留 tier / 标题 / 判定 chip，meta 改为结论摘要（如 `FAIL` + `2 blocker · 1 major · 1 minor · 38s · 12k tok`；无 finding / 指标时回落评审 summary，agy_consult 显示 model · 耗时 · tokens · prompt）。失败卡头部显示分类短标签，展开后先显示 `.agy-tool-error`（分类提示 + 处置建议），原始 stderr 收进默认折叠的 `<details class="agy-tool-raw">`（仍可复制）。运行中卡片的 `.agy-tool-activity-cap` 限制活动行高度，保持头部与卡片高度稳定。回归：`client-bundle` 新增 5 项（分类顺序与本地化、指标只取真实字段、结束卡摘要、失败卡分类提示 + 原始输出折叠、运行卡活动行限高）。

- [x] **UI-09：空态、加载态与错误态统一**
  - 现状：面板的加载、会话不存在（404）、无 bridge（503）、未启用、来自会话日志、轮询失败等状态各自渲染，文案与样式不统一；轮询失败时用户不知道是否还在重试。
  - 方案：抽出统一的状态视图（图标 + 标题 + 一句说明 + 可选操作），首次加载用骨架占位代替空白；轮询失败显示「N 秒后重试」与「立即重试」按钮（沿用现有退避节奏，不提高请求频率）；插件页、弹窗与面板共用同一组状态文案。
  - 验收：各状态都有渲染测试覆盖；「立即重试」只触发一次请求，且不打乱 `snapshotHub` 的 revision 与订阅计数。
  - ✅ v1.2.1：新增 `StatusView({ state, icon, title, description, action, tone, loading })`（图标 + 标题 + 一句说明 + 可选操作；根节点保留 `agy-orch-status` 并加 `agy-status` 与 `data-state="loading|unavailable|empty|inactive|no-session|error"`，loading 时渲染 3 条 `.agy-skeleton-bar` 骨架占位并 `aria-busy`）。`OrchestrationPage` 的未启用 / 无会话 / 首次加载 / 空态 / 不可用（503、旧 Host 非 JSON 404）/ 轮询失败全部改走 `StatusView`，并复用新增的通用状态文案（`stateLoading` / `stateInactive` / `stateSessionMissing` / `stateUnavailable` / `stateEmpty` / `stateError` / `stateErrorHint` / `stateRetryingIn` / `stateRetryNow`）。`createSnapshotHub` 加法：仅在网络 / 非 OK 失败时 `channel.data` 带 `error: true` 与 `retryAt = now + ORCH_POLL_ERROR_MS`，成功 / 503 / 会话不存在时清除；`useOrchestrationSnapshot` 透传 `error` / `retryAt`。轮询失败视图显示「N 秒后重试」倒计时（仅在错误态运行 1s `setInterval`，不增加轮询）与「立即重试」按钮；立即重试经 `refresh(sessionId)` 清 revision、取消已排定计时器并只发一次完整请求，成功后错误态清除，退避常量与订阅计数逻辑不变。插件页 / 快捷弹窗的等价状态本轮未改动（新文案键可复用）。回归：`client-bundle` 新增 3 项（hub 失败标记 / retryAt / 成功清除 / 刷新一次、五种状态统一渲染、倒计时只在错误态运行且立即重试只发一次完整请求）。

#### v1.2.2 — 入口、快捷配置、窄屏适配与视觉基线刷新（✅ 已发布）

- [x] **UI-10：胶囊与 `◈ 编排` 入口状态一致化**
  - 现状：[QuickConfigPill](../../client.js#L2422) 只区分开 / 关与会话覆盖圆点；agy 正在运行或闸门阻塞时，必须打开面板才知道。
  - 方案：胶囊新增「运行中」（脉冲点）与「闸门待处理」（警告点）两种状态，悬停提示汇总三档模型、激活来源与闸门状态；`◈ 编排` 入口显示未解决项计数；首页与标题栏两处的尺寸与截断规则统一走 `shortModel`。状态只复用已有的配置缓存与同会话快照订阅，不新增轮询通道。
  - 验收：未开启的会话仍只显示灰态胶囊；运行中、阻塞、会话覆盖三种状态可同时正确叠加；网络请求数与改版前一致。
  - ✅ v1.2.2：`QuickConfigPill` 以被动订阅（`useOrchestrationSnapshot(sessionId, false)`）复用共享快照通道，不自行启动轮询（挂载胶囊不产生 `/orchestration` 请求，请求数与改版前一致）；激活态可叠加三种指示点：会话覆盖（`data-kind="override"`，品牌色）、运行中（`agy-pill-dot-live` 脉冲、`data-live="true"`）、闸门待处理（`agy-pill-dot-gate` 警告色、`data-gate="true"`）；`title` / `aria-label` 汇总三档模型（含强度与关闭态）、激活来源、闸门一句话（`gateSummaryLine`，无快照时「暂无闸门记录」）与状态摘要；`◈ 编排` 入口（`OrchestrationEntryButton`）读取同一缓存快照，未解决数 > 0 时显示 `.agy-orch-entry-count` 数字徽标与本地化标题，并带 `data-gate="pending|none"`；首页与标题栏胶囊共用 `shortModel` 与 `[data-placement]` 统一截断 CSS（max-width 260 / 模型 130）。未开启会话仍只显示灰态 `agy-pill-off`（不显示状态点）。回归：`test/capsule-v122.test.js` 6 项（三态叠加与提示、指示点子集独立、胶囊不新增轮询且读取共享缓存、hero/header 统一截断、未开启灰态、入口未解决计数与干净态）。

- [x] **UI-11：快捷配置弹窗重排**
  - 现状：[QuickConfigDialogHost](../../client.js#L2483) 的写入作用域由「同时存为全局默认」复选框隐式决定；一键场景点下即应用，事先看不到会改哪些档位；有未保存修改时直接关闭不会提示。
  - 方案：顶部为「本会话开启反重力协同」开关与激活来源；场景改为卡片，选中时预览将改动的模型与强度（仍只写 `model` / `effort`，沿用 `V1.1.1-FIX-09` 语义）；作用域改为显式分段选择（本会话 / 全局默认）；底部吸附保存栏并标出未保存修改，此时 Esc 或点击遮罩需要确认；为 `UX-05` 预留 `aria-labelledby` 等结构钩子。
  - 验收：两种作用域写入的 payload 与改版前一致（复用 config-http 用例）；场景预览与实际写入一致；不会重新启用已关闭的档位。
  - ✅ v1.2.2：`QuickConfigDialogHost` 重排：顶部为保存作用域分段选择（`.agy-scope-option`，`data-scope="session|global"`、`aria-pressed`；空白会话禁用本会话、仅全局）、「本会话开启反重力协同」开关、激活来源与恢复跟随默认按钮；全局默认策略仅在全局作用域可编辑。写入 payload 保持：本会话 `scope:'session', alsoSaveDefault:false`（不含 activation），全局 `scope:'global', alsoSaveDefault:true` + `activation`；`sessionActive` 仅在开关与 `state.active` 不同时发送。一键场景改为 `.agy-scene-card` 卡片（`data-preset`、`aria-pressed`），点选只把 `model` / `effort` 写入 draft（`sceneTierPayload`，不动 enabled 标志），卡片预览与底部 `.agy-quick-save-preview` 都由 draft 对 `state.effective.tiers` 的差异计算，无差异显示 `quickNoChanges`；底部 `.agy-quick-foot` 吸附（`position:sticky`），dirty 时显示 `.agy-quick-dirty`「未保存的修改」；× / 遮罩 / Esc 在 dirty 时改为显示 `.agy-quick-confirm`（`role="alert"`）与「继续编辑 / 放弃修改」，再次 Esc 取消确认；`role="dialog" aria-modal="true" aria-labelledby="agy-quick-title"` 等 UX-05 钩子就位。回归：`test/quick-dialog-v122.test.js` 10 项（aria/结构、两种作用域 payload、空白会话、场景预览与写入一致且不重开档位、无改动文案、dirty + 关闭确认/取消/放弃/恢复、rebase 清除确认、sessionActive/clear/reset/refresh 兼容、zh/en 对齐与 token/sticky CSS、默认 stub 安全）。

- [x] **UI-12：`/agy` 命令菜单分组与当前值展示**
  - 方案：命令项按「开关 / 场景 / 档位模型 / 子代理 / 诊断与配置」分组；每项的描述行显示当前生效值（如 `评审：gemini-4-hydrogen · high · 会话覆盖`）；未开启时不可用的项显示原因而不是直接消失（开关项仍然置顶）。
  - 验收：开启 / 未开启两种状态的菜单结构有测试守护；中英文描述都不截断关键信息。
  - ✅ v1.2.2：`/agy` 的 `options()` 改为五组：开关（`__toggle_active__` 永远第一行，附 `__reset_session__` 与 `__open_panel__`）→ 场景 → 三档模型（每档一个分组，分组标题与每行 detail 都带当前生效值 `model · effort · 来源`，来源按 effectiveTier 语义判断会话覆盖 / 默认 / CLI 默认，含 review→plan 回退与显式空串截断；仅当前模型行 `active: true`）→ 子代理（当前 allow/并发/深度/来源）→ 诊断与配置（自检、完整配置）。未开启时会话开关之外的行仍保留（场景、三档模型、子代理、面板）并在 detail 前加「需先开启本会话反重力协同」原因；对这些行的 `onSelect` 安全 no-op，`__toggle_active__` / `__doctor__` / `__open_dialog__` 仍可用（`__reset_session__` 保持可用以清除覆盖）。中英文 13 个新 key 对齐。回归：`test/agy-menu-narrow-v122.test.js` 8 项（激活分组结构与当前值、来源计算、未开启原因与 no-op、zh/en 对齐、onSelect payload 不变等）；旧 `client-bundle` 的 `/agy` 测试更新为断言未开启行仍存在且带原因、选中不写入。

- [x] **UI-13：窄侧栏与中英文排版适配**
  - 现状：右侧栏较窄时席位行、调用行与闸门控制互相挤压；英文文案明显长于中文，部分标签被截断。
  - 方案：以 280 / 360 / 480px 三档侧栏宽度为基准调整换行与截断策略；宿主支持时用容器查询（`@container`），不支持时回落为 flex 换行；长模型 ID 与路径统一中间省略，并在 `title` 中给出全文；中英文各过一遍截断检查。
  - 验收：三档宽度在中英文下均无溢出、关键信息不被截断，截图纳入 `UI-14` 基线。
  - ✅ v1.2.2：`.agy-orch` 声明 `container-type:inline-size; container-name:agy-orch`；新增 `@container agy-orch (max-width: 480px / 360px / 280px)` 三档规则，调整摘要行、席位行、调用行、闸门控制 / 原因输入、目录行、小节标题等的换行与间距；基础规则已加 `flex-wrap:wrap` / `min-width:0` / `overflow-wrap:anywhere` 作为不支持容器查询时的回退。新增 `middleEllipsis(text, max)`（保留头尾、中间省略，不超 max，非字符串返回空串）并暴露于 internals；用于席位模型（28）、调用模型 + 强度（32）、闸门目录路径（36），元素 `title` 保留全文。回归：`test/agy-menu-narrow-v122.test.js` 含 `middleEllipsis` 边界、席位/调用/目录渲染文本缩短且 title 全文、静态 CSS 断言（容器查询与回退规则）；真实 DSH 插件页窄视口 1100px 截图无溢出（`review/v1.2.2-qa/10-plugin-page-narrow.png`）。

- [x] **UI-14：UI 视觉基线刷新与渲染回归守卫**
  - 方案：
    1. 按 `QA-01` 清单在 Standard / PTC / Creator / Minimal 下重新截图，并补充本系列新增状态（折叠、筛选、闸门各状态、窄侧栏、明暗主题、中英文），在 `docs/VERIFICATION.md` 新增「1.2.x UI 基线」小节，作为 `ENG-01` 的回归基准；
    2. `client-bundle.test.js` 补充关键组件在各状态样本下的渲染断言（断言结构与关键文案，不做像素比对）；
    3. 中英文 key 对齐与样式 token 守卫随 `QA-03` 的 `release:check` 一并执行。
  - 依赖：`UI-01` ~ `UI-13`。
  - 验收：基线截图清单逐项勾完；故意删掉一个英文 key 或写入裸色值时测试变红。
  - ✅ v1.2.2：`docs/VERIFICATION.md` 新增「1.2.x UI 基线」小节（环境、截图清单、逐项状态与未覆盖说明），`review/v1.2.2-qa/` 归档 10 张真实 DSH `0.4.0-alpha.1` + 真实 Chromium 截图（首页胶囊 off/on、`/agy` 未开启/已开启菜单、快捷配置弹窗与未保存确认、插件页暗色 / 浅色方案 / 1100px 窄视口；gitignore，不进包）。渲染回归断言分布在 `capsule-v122.test.js`、`quick-dialog-v122.test.js`、`agy-menu-narrow-v122.test.js`、`panel-v121.test.js` 与既有 `client-bundle.test.js`；`test/ui-baseline-v122.test.js` 守卫基线小节与清单存在。zh/en key 对齐与 token 守卫（无裸色值）仍由 `npm test` 内测试守护，并随 `scripts/release.sh` 的 `npm test` + `check:client` 在 `release:check` 中执行。**未覆盖**：Standard / PTC / Creator / Minimal 会话内界面（编排面板折叠 / 筛选 / 闸门各状态、工具卡 verdict / 报错、会话内快捷弹窗）的真实宿主截图——隔离 DSH_HOME 未登录模型、无法建立会话与 agy 运行；这些状态以渲染断言覆盖，并在基线小节中如实标注。

---

#### v1.2.3 — UI 美化轮（✅ 已发布）

- [x] **UI-15：字号、状态层与信息密度打磨**（`v1.2.3` 的呈现层改动，无运行时 / 闸门 / 配置语义变化）
  - 现状：字号 9–14px（119 处字号声明中 95 处 ≤11px）、控件 24–28px；插件页三档卡各自重复同样的两行提示；快捷弹窗的场景卡把完整模型路线铺成多行等宽文字，且「默认启用策略」常驻首屏；面板 / 工具卡的状态分别用描边、胶囊、文字三套语言，review 档误用 warning 橙；`/agy` 每行 detail 重复完整当前值。
  - 方案：字号压到 10–19px 并放大控件与弹窗；新增 `--agy-info-*` 语义色与过渡 / 入场动效 token；插件页加品牌头、三列概览磁贴与单卡三行矩阵（提示只出现一次）；弹窗 680px 宽、场景卡只留名称 / 定位 / 选中态（路线在选中或聚焦时显示），默认策略与子代理 / 行为折进原生 `<details>`；摘要 / 闸门 / 工具卡改色带 + 胶囊，review 档改 info；`/agy` 当前值仅放在组标题，行只留「当前使用 / 切换到此模型」，未开启原因只出现在组标题。
  - 验收：令牌、布局、语义色与双语 key 有渲染 / 静态守卫；真机（隔离 DSH_HOME）暗 / 浅 / 1100px 窄视口 / 弹窗选中与确认 / `/agy` 菜单截图通过；带数据面板与工具卡以真实组件树静态预览 + 渲染断言验证。
  - ✅ 2026-12-25（已随 v1.2.3 发布）：`npm test` 492 项通过（+8）；`npm run test:coverage`（97.41% / 85.01% / 92.42%）、`check:client`、`check:patch` 通过；截图归档 `review/v1.2.3-ui/` 并在 `docs/VERIFICATION.md` 新增「v1.2.3 — UI 美化轮（开发中，未发布）」；`agy_review` 首轮 3 major / 3 minor / 1 nit（review 摘要类名冲突、调用行 review 仍为 warning 橙、宽屏 combobox 展开时行错位等）已全部修复并补回归；第二轮（scope=repo）**PASS**，无遗留项。
  - 滚动遮挡修复（2026-12-25 后续）：用户反馈编排页滚动时闸门的「下一步：审核进行中」从粘性摘要头上方露出。定位为 `.agy-orch` 顶部 12px padding + 摘要头 `margin-top:-12px` 与 sticky「吸附 margin box」的叠加效应；将二者改为 `padding-top:0` / `margin-top:0` 并补 CSS 守卫。真实宿主右栏用 reviewing 快照复现：修复前 summary.top−scrollport.top=12px，修复后 0px；`test/ui-polish-v15.test.js` 4 项仍通过（总测试数 492）。**未覆盖**：带数据的真实宿主编排面板 / 工具卡（无模型登录），以真实组件树静态截图与渲染断言替代。`package.json` 版本记为 `1.2.3`（开发版本，未发布；发布待开发完成）。

#### v1.2.3 — 编排面板整体优化（UI-16 ~ UI-20，✅ 已发布）

- [x] **UI-16：三页签信息架构。** 编排面板顶部改为 `.agy-orch-top`（吸顶摘要 + 页签）；一级页签为「结论 / 过程 / 配置」，`role="tablist" / "tab" / "tabpanel"`、roving tabIndex、左右方向键 / Home / End，三个 panel 都保留在 DOM 用 `hidden` 切换（`aria-selected` 同步）。默认结论；轮询刷新不重置页签，切页用 ref 记录 / 恢复各自 `scrollTop`，会话切换回结论；`role="status" aria-live="polite"` 的 sr-only 文本只在 live / gate 文案变化时更新。回归：`panel-v121` UI-16 1 项 + `ui-polish-v15` CSS 守卫。
- [x] **UI-17：紧凑吸顶头。** `.agy-orch-summary` 不再自己 sticky，改为与页签一起放进 `.agy-orch-top`（sticky top:0）；`.agy-orch` 顶部 padding 0 与 top 的顶部 margin 0 保持粘性遮挡。用量摘要改短并在容器 ≤560px 隐藏（完整用量移入过程页）；超预算警示行保留。实测：360px 宽正常态 93px（含警示 117px）、280px 92px、772px 99px；真实宿主 675px 宽含 usage + 超预算为 123px。滚动到 scrollTop 280 时 top 与 scroller top 同为 38px 且 `elementFromPoint` 命中 `.agy-orch-top`。
- [x] **UI-18：闸门 / 评审去重与计划进度。** `GateSection` 不再渲染未解决 finding 行，改为「未解决 N 项 + 查看评审中的问题」链接；有评审区时闸门只留未解决数量 + 跳转链接（评审折叠会先展开，再按吸顶栏高度修正 `scrollTop` 滚到评审 section 并回到最新轮次；无评审历史时仍直接渲染 FindingRow），评审区成为 finding 唯一来源。`PlanProgress` 合并计划与清单为「计划与进度」小节（`data-sec="plan"`）：待办进度条（`role="progressbar"`，`aria-valuenow`）、清单、原生 details 折叠的 `agy 计划 vN`（内部保留版本切换）。回归：`panel-v121` UI-18 1 项（含评审折叠后再跳转 / 最新轮次、以及没有评审历史时回退渲染 FindingRow 的断言）。
- [x] **UI-19：过程页、配置页与宽栏布局。** 过程页：用量卡、当前活动、agy 调用、步骤；配置页：席位、子代理预算。`@container agy-orch (min-width: 720px)` 时结论页（1.1fr / 0.9fr）与配置页（1fr / 1fr）两列；窄栏保持单列。空态加图标 / CTA「打开快捷配置」（有 `onOpenSettings` 时），加载 / 错误态沿用 StatusView。
- [x] **UI-20：响应式、无障碍与回归基线。** 页签 / 选中态 / 进度条 / 徽章补 `forced-colors` 守卫；保留 `prefers-reduced-motion`。更新 UI-05 小节顺序（`gate/review/plan/calls/steps/seats/budget`）与计划进度断言、FIX-26 键盘 handler 选择（页签也有 onKeyDown）、`makeHooksShim.reset()`（避免跨组件状态串位）。`npm test` **495 项通过**（+3）；真机 mock fixture 验证页签点击 / 方向键 / 轮询保持 / scrollTop 恢复 / sticky；同一 reviewing 快照内容高 1772px → 962px（一屏）；静态预览覆盖 430 / 360 / 280 / 772。截图见 `review/v1.2.3-ui/20–28-*.png`，未覆盖项（mock 数据、加载/错误态、英文真机）见 VERIFICATION。

---

#### v1.2.4 — 深蓝鲸全站视觉、宿主原生明暗、LeiBox 首轮 UX 与紧凑密度（✅ 2026-12-28 已发布）

- [x] **UI-21：深蓝鲸全站单视觉重构与宿主原生明暗适配**
  - 方案：重写 `GLOBAL_STYLE` 为唯一 `:root` token 块，全部自适应配色以 `light-dark()` 对齐宿主 DSH 原生色板（中性白/灰底、近黑/近白主按钮、克制宿主强调蓝），移除蓝紫渐变与多主题切换基础设施；新增静态预览生成器 `scripts/ui-preview.mjs`（`npm run preview:ui`）。
  - ✅ 已随 v1.2.4 发布（`f195228`、`16b70c1`）：详见 [UI-DEEP-BLUE-WHALE.md](../UI-DEEP-BLUE-WHALE.md)；新增 `test/ui-deep-blue-whale.test.js`、`test/ui-appearance.test.js` 守卫单视觉、宿主明暗双值与 AA 对比度。

- [x] **UI-22：LeiBox 首轮 UX 增强（吸顶目录、场景预览卡、弹窗快捷键、评审筛选与摘要复制）**
  - 方案：吸收 LeiBox「Sailing Scroll Contents」与「Tactile Push Button」交互思路（零依赖重写），新增设置页吸顶目录 `SettingsNav`（滚动高亮 + 精确偏移定位 + 展开/收起全部 + 自动保存状态）、三档路线预览场景卡、概览快捷自检/刷新按钮；快捷弹窗补齐 `Ctrl/⌘+Enter` 保存、Tab 焦点闭环、改动计数/还原与差异行跳转；编排面板补齐评审搜索、严重度筛选、筛选结果复制、过程页「仅看异常」、配置页引导与页脚任务摘要复制。
  - ✅ 已随 v1.2.4 发布（`4e6220d`、`16b70c1`）：详见 [UI-UX-LEIBOX.md](../UI-UX-LEIBOX.md)；`npm test` 增至 **509 项通过**。

- [x] **UI-23：紧凑桌面密度与窄容器场景卡结构解耦修复**
  - 方案：将场景卡解耦为 `article.agy-preset-card` + 卡头 `button.agy-preset-chip`（`::before` 整卡可点 + 高度兜底）+ 兄弟节点 `.agy-preset-routes`（窄容器三列排版 + `@supports` 回退），避免宿主全局按钮高度规则导致重叠溢出；在插件根作用域收紧字号、间距与控件高度（桌面 25–30px 密度）。
  - ✅ 已随 v1.2.4 发布（`caed33e`）：详见 [UI-UX-LEIBOX.md](../UI-UX-LEIBOX.md) 第 6 节；新增 `test/ui-density-v124.test.js` 守卫。

---

#### v1.2.5 — 操作逻辑收口、评审修复闭环与高频提效（✅ 2026-12-28 已发布）

目标：集中清零 `client.js` 现有界面中的操作逻辑断层（漏渲染修复建议、无改动误写会话覆盖、复制态永不复位、弹窗 `<datalist>` 退化、后缀强度静默失效、扁平长表单等），在不大改视觉风格的前提下显著提升日常实操效率。

- [x] **UI-24：评审修复建议补全、已解决折叠与复制反馈自动复位**（P0）
  - 现状：[ReviewSection](../../client.js#L6492-L6496) 的搜索与复制均包含 `finding.fix`，但 [FindingRow](../../client.js#L6151-L6182) 未渲染 `fix`；[resolvedFindings](../../client.js#L6595-L6603) 复用同款 `FindingRow` 且无视觉区分，易与未解决项混淆；`FindingRow`、`ReviewSection`（改筛选条件也不复位）与页脚 `summaryCopied` 三处「已复制」状态永不自动复位。
  - 方案：
    1. `FindingRow` 正文下方补齐修复建议展示（随长条目展开/收起，样式对齐 `AgyToolView`）；
    2. `resolvedFindings` 收纳进默认折叠的绿色「已解决 (N)」卡片，带完成态视觉区分；
    3. 抽出统一 `useCopyFeedback(1800ms)` hook 复用于单条 finding、筛选结果、自检报告与任务摘要复制，并在筛选条件或源数据变化时立即复位；
    4. 评审区新增「复制为修复指令」（带 `file:line`、问题与修复建议的结构化 Markdown 模板），便于直接发回对话框让执行方修复。
  - 验收：搜索命中 `fix` 时卡片内可见修复建议；已解决项默认折叠且有清晰成功态；复制后定时复位且改筛选即刻复位；`panel-v121.test.js` 补齐对应回归。
  - ✅ 已随 v1.2.5 发布：`FindingRow` 正文下方补齐修复建议（`agy-orch-finding-fix`）并支持 `resolved` 完成态；`resolvedFindings` 收进默认折叠的绿色 `<details class="agy-orch-resolved">` 卡片；新增 `useCopyFeedback(1800ms)` 复用于单条 finding、筛选结果、自检报告与任务摘要复制，筛选/源数据变化即复位；新增 `fixPromptMarkdown` 与「复制为修复指令」按钮。回归：`test/panel-v121.test.js` 新增 UI-24 用例（修复建议搜索、已解决折叠、复制 1.8s 自动复位、改筛选立即复位、修复指令 Markdown）。

- [x] **UI-25：快捷配置弹窗逻辑收口与危险操作确认**（P0）
  - 现状：[QuickConfigDialogHost](../../client.js#L5212-L5256) 在 `!dirty` 时仍允许点保存 / `Ctrl+Enter`，在 `session` 作用域会静默写入会话覆盖；底部 `dirtyKeys` 统计 18 个字段，而 `.agy-quick-save-preview` 只对比三档模型/强度，造成计数与「无变更」文案冲突；弹窗模型输入仍用原生 `<datalist>`（[L5480-L5494](../../client.js#L5480-L5494)），与设置页自研 Combobox 割裂；模型 id 带 `-high` 等强度后缀时右侧强度下拉仍可静默编辑；「启动与打断」实际始终写全局却缺少显式标识；左下角无害的「还原更改」与立即清空覆盖的「重置本会话覆盖」（[L5624-L5640](../../client.js#L5624-L5640)）紧邻且无确认，编排面板 [GateControls](../../client.js#L6377-L6425) 的「重置会话 / 重置轮次」同样缺少二次确认。
  - 方案：
    1. **无改动防误写**：`session` 作用域且 `!dirty` 时禁用保存按钮（文案「无改动」）并拦截 `Ctrl/⌘+Enter`；显式切换作用域（如把当前会话有效路由另存为全局默认）时保持可保存；
    2. **完整变更预览**：`.agy-quick-save-preview` 仅在存在改动时渲染，覆盖全部已改字段（档位启停、协同开关、三档路由、子代理预算、启动与打断），每行可点击聚焦对应控件；
    3. **统一可搜索 `ModelCombobox`**：将设置页 `TierFields` 的内嵌可搜索 Combobox 抽为共享组件，替换快捷弹窗 `<datalist>`，并增加一键清空输入按钮；
    4. **后缀强度实时检测**：设置页与快捷弹窗共享正则检测 `-(none|low|medium|high|xhigh|max)$`，命中时自动禁用/弱化同行 `effort` 下拉并展示内联徽章「由模型名决定」；
    5. **作用域显式化**：给「启动与打断」标注 `全局生效` 徽章；「默认启用策略」折页在 `session` 作用域下直接提供「切到全局作用域编辑」按钮；
    6. **破坏性操作护栏**：隔离「还原更改」与「重置本会话覆盖」，为「重置本会话覆盖」及编排面板「重置会话 / 重置轮次」补齐内联二次确认条（与「接受现状放行」体验一致）。
  - 验收：`!dirty` 时本会话点保存 / 快捷键不发 POST；只改子代理或档位开关时预览列表与改动计数一致；弹窗可纯键盘筛选/选中模型；选中 `*-high` 模型后同行强度控件禁用并带提示；破坏性按钮首次点击进入确认态、不直接发请求。
  - ✅ 已随 v1.2.5 发布：`session` 且 `!dirty` 时保存禁用并显示「无改动」、快捷键拦截；`.agy-quick-save-preview` 仅在 dirty 时渲染并按 dirtyKeys 逐字段列出（18 字段全覆盖，可点击聚焦并展开 details）；新增共享 `ModelCombobox` 替换设置页内嵌 combobox 与快捷弹窗 `<datalist>`（含清空按钮与纯键盘筛选）；`modelEffortSuffix` 联动禁用 effort 并显示「由模型名决定」徽章；行为区标注「全局生效」、session 下提供切全局按钮；「重置本会话覆盖」及 `GateControls` 重置会话/轮次改为内联二次确认；`openDialog` 透传 `focusTier` 并高亮定位对应档位。回归：新增 `test/v125-quick-dialog.test.js`（9 项）并同步 `test/quick-dialog-v122.test.js`。

- [x] **UI-26：编排配置动线去重、席位聚焦联动与工具卡去重直达**（P1）
  - 现状：编排面板「配置」页最多出现 4 处「打开快捷配置」入口，且点击「规划 / 快问 / 审核」任一 [SeatRow](../../client.js#L6187-L6222) 打开弹窗后不会定位到对应档位；运行态 [AgyToolView](../../client.js#L5718-L5750) 缺少一键打开编排面板的入口；完成态非错误 `agy_review` 同时展开结构化「问题 (N)」和完整「原始输出」，在对话流里重复冗长。
  - 方案：
    1. 精简编排「配置」页重复 CTA，保留 1 处主编辑入口与历史态启用入口；`openDialog` 支持透传可选 `focusTier`，点击席位行直接聚焦并高亮快捷弹窗对应档位（可选在配置页增加轻量场景切换条）；
    2. 运行中 `AgyToolView` 头部（侧栏可用时）新增「看编排」按钮，与「中止」并列，一键定位右侧实时步骤；
    3. 完成态 `agy_review` 若已解析出结构化问题，将完整「原始输出」像错误态一样默认折叠进 `<details class="agy-tool-raw">`，并为工具卡输出区补齐「复制」按钮。
  - 验收：点击编排「审核」席位打开弹窗后焦点与滚动落在审核档；运行中工具卡点击「看编排」调用 `openPanel`；非错误 `agy_review` 展开后原始输出默认折叠且仍可展开/复制。
  - ✅ 已随 v1.2.5 发布：编排空态重复 CTA 移除，配置页保留 `agy-orch-config-edit` 单主入口与历史态启用入口；`SeatRow` 点击透传 `focusTier`；运行中 `AgyToolView` 在侧栏可用时新增「看编排」按钮（`agy-tool-open-panel`）调用 `openPanel(sessionId)`；完成态非错误 `agy_review` 解析出结构化问题时原始输出折叠进 `<details class="agy-tool-raw">`，并新增 `agy-tool-copy` 复制输出（复用复制反馈）。回归：`test/panel-v121.test.js` 新增 UI-26 用例。

- [x] **UI-27：设置页「评审与安全」拆组联动、概览下钻、过滤检索、诊断进度条与 `/agy` 瘦身**（P1）
  - 现状：[PolicyFields](../../client.js#L1866-L1960) 将 13 个风险差异极大的配置项平铺在单个 `.agy-tier` 框内，且 `adaptiveMaxLines` / `adaptiveDocsMaxLines` / `allowedRoots` 未随对应总开关联动禁用、`allowRepoPreflight` 缺少安全警示；概览三张磁贴不可点击下钻且无异常着色；长设置页缺少快捷搜索过滤；[DoctorReport](../../client.js#L2212-L2256) 无异常筛选；[UsageGrid](../../client.js#L1983-L2026) 与过程页用量卡无软上限进度条；`/agy` 命令菜单将全部模型 × 3 档平铺且场景行不标激活态。
  - 方案：
    1. 将 `PolicyFields` 拆为四张清晰子卡：**仓库信任与命令**（给 `allowRepoPreflight` 补警示徽章与风险说明）、**CLI 沙箱与工作区**、**自适应快审**、**成本护栏**；实现联动禁用（关 `adaptiveReview` 灰掉行阈值、关 `passAllowedRootsToCli` 灰掉 `allowedRoots`），`0` 值软上限旁展示「不限制」语义提示；
    2. 概览三磁贴改为可点击下钻（激活来源 → 协同行为、自检摘要 → 诊断、今日用量 → 用量统计），并按自检 `warn`/`fail` 或超软上限着色；
    3. 吸顶 `SettingsNav` 右侧增加轻量设置过滤框（支持 `/` 聚焦，输入即时展开命中分组并高亮匹配项）；
    4. `DoctorReport` 增加「仅看提醒与异常」筛选开关，并为含终端命令的建议补快捷复制；`UsageGrid` 与编排过程页用量卡展示软上限消费比例进度条（70% 提示 / 100% 标黄）与缓存命中率条；
    5. `/agy` 菜单场景行在匹配当前三档路线时标 `active: true` 并附紧凑路线摘要，档位模型列表将当前激活模型与常用模型置顶。
  - 验收：全部 29 个配置项 `form.set` 字段名保持不变；联动禁用与设置过滤均有回归测试；无任何新增 HTTP 请求或后台轮询。
  - ✅ 已随 v1.2.5 发布：`PolicyFields` 拆为四张 `.agy-policy-card` 子卡（trust/cli/adaptive/cost），`allowRepoPreflight` 补警示徽章与风险说明，`adaptiveReview`/`passAllowedRootsToCli` 联动禁用阈值与目录，0 值软上限显示「不限制」；概览三磁贴改为可点击下钻按钮并按 warn/fail/超软上限着色；`SettingsNav` 新增过滤框（`/` 聚焦、即时展开命中分组并高亮、无匹配提示、Esc/清除）；`DoctorReport` 新增「仅看提醒与异常」与含命令建议的复制；新增共享 `UsageBars` 接入 `UsageGrid` 与编排过程页用量卡（70% warn / 100% over + 缓存命中率条）；`/agy` 场景行匹配当前三档路线时 `active: true` 并附紧凑路线摘要，档位模型按当前激活与场景常用模型置顶。回归：新增 `test/v125-settings-menu.test.js`（5 项），更新 `test/agy-menu-narrow-v122.test.js` 场景摘要断言。

---

#### v1.2.6 — LeiBox 轻浮层、窄栏优化、深蓝鲸微交互与基线收口（✅ 2026-12-29 已发布）

目标：在 `v1.2.5` 理顺操作逻辑后，吸收 LeiBox 实时目录中与本插件场景高度匹配的 3 项交互模式（均以零依赖纯 CSS / React 原生复刻进 `client.js`，只消费 `--agy-*` token、不引入第三方运行时或未验证素材），同步完成深蓝鲸控件精修，并在进入 `v1.3.0` 结构拆分前冻结最终视觉与渲染基线。

> **LeiBox 选型与取舍边界（同步记入 `docs/UI-UX-LEIBOX.md`）**：
> - 吸收交互模式：**Avatar Status Picker**（[预览/文档](https://leibox.pantoria.cn/docs/animations/status-picker)，设计参考 Nitish Khagwal，仅借轻浮层展开与键盘方向键交互，不复制素材/源码）、**Stacked Metadata Tags**（[预览/文档](https://leibox.pantoria.cn/docs/animations/stacked-metadata)，设计参考 Gabriel，仅借窄行标签叠放/悬停聚焦展开交互）、**Border Beam**（[预览/文档](https://leibox.pantoria.cn/docs/animations/border-beam)，上游 Jakub Antalik / Libraries.dev MIT，纯 CSS `conic-gradient` 边框掩码复刻，不引入 `border-beam` / `@base-ui/react` / `lucide-react`）；
> - 主动放弃：`galaxy-effort-slider`（脑形粒子过重）、`dot-status`（emoji 图集许可与气质不符）、`fluid-tooltip`（依赖 `gsap`）。

- [x] **UI-28：标题栏胶囊轻浮层与三色状态图例（参考 LeiBox `status-picker`）**（P1）
  - 现状：[QuickConfigPill](../../client.js#L4841-L4960) 开启态每次点击都弹出 620px 大窗，关闭态点击直接开启却无轻反馈；蓝 / 绿 / 黄三色圆点全靠延迟 ~1s 的原生 `title` 解释，触屏与键盘不可见。
  - 方案：
    1. 点击胶囊改为先弹出紧凑轻浮层（260–300px，贴近胶囊定位，支持方向键切换与 `Esc` / 外部点击关闭）：顶部展示三色状态图例（会话覆盖 / 运行中 / 闸门状态）与「本会话协同总开关」；中部展示三场景一键切换（不重开已关档位）；底部提供「完整快捷配置…」与「打开编排面板」两个直达入口；
    2. 关闭态点击快捷开启后展示简短内联状态反馈，保持未开启会话的零侵入与零额外轮询（仍被动读取共享快照通道）。
  - 依赖：`UI-25`。
  - 验收：未开启会话默认仍是单枚灰态胶囊、零额外 `/orchestration` 请求；轻浮层可纯键盘完成开/关协同、切场景与跳转大弹窗；在首页 hero 与会话 header 两种位置均不溢出视口。
  - ✅ v1.2.6：`QuickConfigPill` 开启态点击先打开 280px `.agy-pill-popover`（`role="dialog"`），含三色图例、`role="switch"` 本会话开关、三场景按钮与「完整快捷配置… / 打开编排面板」入口；支持方向键 / Home / End / Esc / 外部点击，浏览器几何可用时按视口 clamp（下方不足时自动上翻，`popoverPosition` 纯函数可测）；场景复用 `sceneTierPayload`（不写 enabled），关闭态保持一键启用并显示 1.5s「已开启」内联反馈；不新增轮询。回归：`test/capsule-v122.test.js` 新增 3 项。

- [x] **UI-29：窄侧栏元数据叠放展开、吸顶头滚动瘦身与步骤角色区分（参考 LeiBox `stacked-metadata`）**（P1）
  - 现状：280–360px 窄侧栏中，席位 / 调用 / 评审条目同时展示多枚状态、来源、严重度、演进标签，挤压文件名与正文；`.agy-orch-top` 吸顶头占 4 行（~110–130px）且与下方闸门卡重复状态；评审工具条占 4–5 行；`StepRow` 仅靠极淡底色区分 planner 与 executor。
  - 方案：
    1. 在 280–360px 窄栏下对多标签元数据应用叠放展开模式：默认紧凑叠放为标题与文件名让出宽度，悬停、键盘聚焦或轻触时平滑向左展开（`Esc` 收起），宽栏自动平铺展示；
    2. `.agy-orch-top` 监听容器滚动（轻量 `scrollTop > 36` 状态切换），滚动后自动收紧为单行运行点 + 闸门胶囊 + 3 个页签，多释放 ~60px 内容区；
    3. 将评审「演进 + 严重度」筛选收紧为紧凑横向可滚胶囊条，搜索框内嵌清除按钮；
    4. `StepRow` 采用卡片内编号单行列表：以中性等宽胶囊徽章区分 `planner`（agy）与 `executor`（DSH），摘要单行省略，行尾参考 agy 调用显示状态图标（完成 ✓ / 失败 ✗ / 运行中 ◌ / 已取消 –），整行可点击 / 键盘展开完整详情。
  - 依赖：`UI-24`、`UI-26`。
  - 验收：280 / 320 / 360 / 720px 四档宽度无横向溢出；滚动收紧吸顶头不产生顶部漏缝（保持 `UI-17` 0px 守卫）且不触发轮询重渲染抖动；`prefers-reduced-motion` 下无弹性位移。
  - ✅ v1.2.6：新增 `MetaStack` 与席位元数据叠放组，`@container agy-orch (max-width: 360px)` 下负 margin 叠放、hover / focus / 点击展开、Esc 收起；评审筛选合并进可横向滚动 `.agy-orch-filterbar`，搜索框内嵌清除按钮；编排根节点 `onScroll` 在 `scrollTop > 36` 时切换紧凑吸顶头（运行点 + 闸门胶囊 + 3 页签）；`StepRow` 恢复标准卡片画框与 `agy` / `DSH` 胶囊角色徽章，增加序号与单行省略摘要，行尾参考 agy 调用显示状态图标（完成 ✓ / 失败 ✗ / 运行中 ◌ / 已取消 –），整行可点击 / 键盘展开完整详情。回归：`test/panel-v121.test.js` 新增 1 项。

- [x] **UI-30：运行态微流光描边与深蓝鲸控件精修（参考 LeiBox `border-beam`）**（P2）
  - 方案：
    1. **运行态微流光**：给运行中 `AgyToolView`、编排活跃活动条与执行中席位增加纯 CSS 克制宿主蓝（`--agy-brand-bright`）微流光描边，提升「外部 agy 正在工作」的在场感，`prefers-reduced-motion: reduce` 与 `forced-colors: active` 下自动回退静态描边；
    2. **深蓝鲸胶囊 Toggle Switch**：将高频功能开关（协同开关、允许子代理、全局默认开启、自适应快审等）升级为带 `role="switch"` 的深蓝鲸胶囊拨动开关，与普通复选框拉开层级；
    3. **丝滑手风琴与滑动指示器**：设置页 `.agy-group` 与编排 `PanelSection` 补 `grid-template-rows: 0fr → 1fr` 展开过渡（保持现有 ARIA / DOM 语义与测试兼容）；作用域分段与编排三页签补轻量滑动高亮指示器；
    4. **6 档思考强度分段条**：宽容器下的 `effort` 控件升级为紧凑分段胶囊条（`默认 / none / low / medium / high / xhigh / max`），窄容器自动回退原生 `<select>`，并兼容 `UI-25` 的模型后缀锁定态。
  - 依赖：`UI-25`、`UI-27`。
  - 验收：新增规则全部消费 `--agy-*` token，token 块外零裸色 / 裸圆角 / 裸字号；`ui-deep-blue-whale.test.js`、`ui-appearance.test.js`、`ui-polish-v15.test.js`、`ui-density-v124.test.js` 全绿；`prefers-reduced-motion` 下所有动画静默。
  - ✅ v1.2.6：token 块新增 `--agy-beam` / `--agy-beam-mask`；编排活动条与 live 席位使用纯 CSS 微流光，reduced-motion / forced-colors 回退静态描边；聊天流运行中工具卡与审核结果卡共用同一套普通卡片样式，仅保留小绿点闪动（`.agy-tool-live-dot`），`思考中` 保留在 meta 行，活动 / 步骤行在卡片下方独立显示，不覆盖步骤数；共享 `ModelCombobox` 候选项列表通过 portal 挂到最近 `aria-modal` 容器或 body，以 fixed 几何悬浮（不占文档流），纯函数 `modelListPosition` 负责视口 clamp / bottom 锚定上翻 / 可用高度上限，列表可接住滚动条焦点，resize / capture scroll 重算并清理，输入行滚出视口或裁剪容器自动关闭；高频开关统一为 `role="switch"` + `.agy-switch` 胶囊样式（保留 id / `data-agy-field` / `onChange`）；设置分组与编排小节包进 `.agy-accordion-body`（`grid-template-rows: 1fr` + `agy-accordion-open` 动画，折叠时不渲染 body）；作用域分段与三页签补滑动指示器；宽容器（quick ≥561px / settings ≥700px）展示默认 + 6 档 effort 分段条，窄容器回退原生 select，后缀锁定同时禁用两者。回归：`test/ui-v126.test.js` 4 项样式 / 预览 / 文档守卫，`test/v125-quick-dialog.test.js` +2（定位数学与 modal 行为），`test/v125-settings-menu.test.js` +1。

- [x] **UI-31：`v1.2.*` 收口基线刷新、静态预览同步与回归守卫**（P0）
  - 方案：
    1. 同步更新 [scripts/ui-preview.mjs](../../scripts/ui-preview.mjs) 覆盖 `v1.2.5` ~ `v1.2.6` 全部新形态（轻浮层、共享 Combobox、后缀锁定、拆组策略卡、Toggle、6 档强度条、折叠已解决区、窄栏叠放与运行中工具卡），并在明暗双态 + 280 / 320 / 380 / 1024px 检查零横向溢出与零控制台报错；
    2. 同步更新 [UI-UX-LEIBOX.md](../UI-UX-LEIBOX.md) 的 LeiBox 检索、取舍与署名记录，以及 [VERIFICATION.md](../VERIFICATION.md) 的最终 `1.2.x` 视觉与真机验证基线；
    3. 跑通全量 `npm test`、`npm run test:coverage`、`npm run check:client`、`npm run check:patch` 与 `npm run release:check`，正式为 `v1.3.0 ENG-01` 冻结 UI 回归基准。
  - 依赖：`UI-24` ~ `UI-30`。
  - 验收：全套自动化守卫与覆盖率门槛通过；预览与真机未覆盖边界如实记录进 `VERIFICATION.md`。
  - ✅ v1.2.6：`scripts/ui-preview.mjs` 覆盖轻浮层、共享 Combobox（悬浮列表）、后缀锁定、拆组策略卡、胶囊开关、6 档强度条、折叠已解决卡与修复建议、用量条、窄栏叠放、步骤与调用轨迹单行列表（序号 / 徽章 / 状态勾叉 / 分隔线 / token 用量内联 / 失败错误详情）、运行中工具卡、紧凑吸顶头与手风琴容器；本机 Chrome headless 在明暗双态 × 280 / 320 / 380 / 1024px 检查三张编排面板零横向溢出、页面 `scrollWidth == clientWidth`、零控制台错误；新增 `test/ui-v126.test.js`、`docs/UI-UX-LEIBOX.md` 第 7 节与 `docs/VERIFICATION.md` v1.2.6 小节；全量 538 项通过，覆盖率 97.36 / 84.96 / 92.42，`check:client` / `check:patch` 通过；`release:check` 留待发布提交后按发布流程执行。第一轮 agy 复核（5 major / 6 minor / 1 nit）全部修复并补回归，第二轮 `PASS`（余下 3 个 minor/nit 亦已修复）。

---

### v1.3.0 — 结构拆分与契约测试（✅ 2026-12-29 已发布）

目标：把 `v1.2.6` 冻结的 UI 与行为基线原样保留下来，将两个超大单文件拆为可独立测试的模块，并补齐仓库配置 Schema 与 `agy` 多版本契约测试；**本版本不改运行时行为、不新增运行时依赖**。实际规模：拆分前 `client.js` **10,429 行 / 597,885 bytes**、`index.js` **4,484 行**；拆分后 `client.js` 为 13 个 `src/client/*` 模块生成的 10,416 行产物，`index.js` 为 213 行组合根 + 8 个 `planner/*` 模块。

**执行顺序**：先以 `v1.2.6` 全量测试与预览哈希冻结基线；`ENG-01`（客户端）与 `ENG-02`（规划端）代码面互不依赖，可并行实施；`ENG-03` 与 `QA-05` 独立落地；`package.json#files/exports/scripts`、CI 工作流与 `dsh-compat` / `pack-smoke` 守卫由主代理统一合并。

- [x] **ENG-01：拆分 `client.js` 为 `src/client/*`**（结转 `CHORE-01` 剩余部分）
  - 现状与约束：`client.js` 是单个 `window.__ModuleLoader__.load({ id: 'dsh-agy-mode', factory(require) { ... } })` 工厂体，只能 `require('react')` / 懒 `require('react-dom')`；`GLOBAL_STYLE` 模板字面量必须保持原样（`scripts/ui-preview.mjs` 与多项 CSS 守卫按该字面量定义提取），`test/client-bundle.test.js` 还依赖 `openPanel` 源码的精确缩进切片，因此构建不做统一重排缩进。
  - 模块拓扑（固定顺序即无环拓扑序，模块源保留 4 空格工厂缩进）：

    | 顺序 | 模块 | 行数 | 职责 / 依赖 |
    |---:|---|---:|---|
    | 1 | `src/client/ui.js` | 54 | 平台 `react` 适配（`h`/hooks）、图标、`Eyebrow`、计时器与复制反馈；无相对依赖 |
    | 2 | `src/client/constants.js` | 63 | `ENTRY_ID`/`NS`/`EFFORTS`/`TIERS`/`SCENE_PRESETS`、编排轮询常量；无依赖 |
    | 3 | `src/client/dict.js` | 1,065 | `zh` / `en` 全量字典；无依赖 |
    | 4 | `src/client/styles.js` | 1,152 | 唯一 `GLOBAL_STYLE` 模板字面量；无依赖、逐字节搬运 |
    | 5 | `src/client/formatters.js` | 799 | 纯格式器/错误分类/工具结果解析与 `review-parser.js` 生成块（`/* @shared-generated:start */` 新落点）；依赖 `constants` |
    | 6 | `src/client/api.js` | 67 | `fetchConfig`/`postConfig`/`postDoctor`/`postOrchestrationAction`；仅网络传输 |
    | 7 | `src/client/store.js` | 377 | `createConfigStore`、`configStore`/`snapshotHub` 活句柄与 `bindStores`、`useStoreVersion`/`useConfigState`；依赖 `ui/constants/api/formatters` |
    | 8 | `src/client/snapshot-hub.js` | 355 | `createSnapshotHub` 与 `useOrchestrationSnapshot`；独立模块切断 `quick-dialog ↔ orchestration-panel` 环 |
    | 9 | `src/client/settings.js` | 2,351 | 设置页与表单控件：`useForm`、折叠、`NumberInput`、`TextInputField`、`ModelCombobox`、`EffortControl`、三档/策略/委派/预检字段、用量条与 `DoctorReport`、`SettingsCard`；依赖 `ui/constants/formatters/api` |
    | 10 | `src/client/quick-dialog.js` | 1,264 | `QuickConfigPill` / `QuickFold` / `QuickConfigDialogHost`；显式接收 `t` prop，保留懒 `react-dom` portal；依赖 `snapshot-hub/store/settings` |
    | 11 | `src/client/tool-view.js` | 270 | `AgyToolView` 工具卡；显式 `t` prop；依赖 `snapshot-hub/store/api` |
    | 12 | `src/client/orchestration-panel.js` | 2,264 | 面板组件、`OrchestrationPage` / 入口按钮等，`createOrchestrationPanel({ t, ctx })` 保留 locale 与宿主 `findFileOpener` 闭包 |
    | 13 | `src/client/entry.js` | 399 | `clientModule`（`name/inject/internals/apply`）、样式注入、slot 注册、`/agy` 命令；仅做布线 |

  - 构建与双重守卫：
    1. 新增零依赖 `scripts/build-client.mjs`：校验 13 模块固定拓扑序、相对 import 无环、无重复顶层声明、共享块一致；按行剥离相对 `import` 与行首 `export `（不重排模板字面量/缩进），拼接回 `window.__ModuleLoader__.load({ id: 'dsh-agy-mode', factory(require) { ... return clientModule } })`；扫描产物不得残留相对 `require` / `export`；输出固定 LF。`--check` 在内存中重建并逐字节比较（比对前 EOL 归一化，兼容 Windows CRLF 检出）。
    2. `scripts/sync-client-shared.mjs` 的同步落点从 `client.js` 迁到 `src/client/formatters.js`，保留 `renderSharedBlock()` / `clientSharedBlock()` 导出接口与 CRLF 容错；`review-parser.js` 仍是唯一源头。
    3. `package.json` 脚本：`build:client`（生成）、`sync:client`（同步共享块 + 重建）、`check:client`（同步块检查 + 构建产物检查）；`files` 纳入 `src/client` 使发布包同样可重建/校验。
  - 关键风险与对策：闭包捕获的 `t`、`ctx`、`form`、`configStore`、`snapshotHub` 全部显式化/由 `bindStores` 在 slot 注册前绑定；不引入 `useContext/useMemo/useId` 等 hooks shim 未支持的 hook；`internals.configStore/snapshotHub` 保持 getter 语义；产物只保留 `require('react')` 与懒 `require('react-dom')`。
  - 验收与证据：`node scripts/build-client.mjs` / `--check` 幂等通过（13 modules）；`node scripts/sync-client-shared.mjs --check` 通过；`node --check client.js` 通过；`node scripts/ui-preview.mjs` 产出 **216.5 KB** 且 SHA-256 在拆分前后完全一致（`de493150f7086b2a73091d0fd396e65f2d296dc6eaff79f7d8e06b13ea3662ee`）；关键客户端套件 `client-bundle` / `quick-dialog-v122` / `panel-v121` / `ui-v126` / `capsule-v122` / `agy-menu-narrow-v122` / `ui-baseline-v122` **138/138 通过**，全量 `npm test` 通过；生成产物 `client.js` 10,416 行、未手改。

- [x] **ENG-02：拆分 `index.js`**
  - 现状：`index.js` 4,484 行，`apply(ctx, config)` 从 697 行延伸到末尾，gate/baseHead/conversation/spend/diff 等状态都在单一闭包内；对外实际导出 **47 个**名字（含 `agy-git` / `repo-config` / `shared` / `config-model` 的再导出）。
  - 模块划分（`planner/`，工厂注入依赖、无环）：

    | 模块 | 行数 | 职责 |
    |---|---:|---|
    | `planner/consult.js` | 932 | 纯函数（`reconcileEffort`、`tokenSummary`、`summarise`、各类 stderr hint、`conversationLost` 等）+ consult runtime（`runCommand` / 锁 / controller、`runAgy`、stdin/stream/flag 回退、conversation、usage 水位线、spend、call trail）+ `agy_consult` / `agy_models` / `agy_routes` handler |
    | `planner/review.js` | 1,130 | `REVIEW_SCHEMA`、`validateStructuredReview` / `resolveVerdict` / `renderReview`、`tailClipped` / `preflightSummary`、repo policy 信任加载、preflight、Git/非 Git diff 收集、增量/adaptive/裁剪与 `agy_review` handler |
    | `planner/gate.js` | 537 | gate 状态机、按目录 dirty/epoch、`markDirty`、`settleReview`、`tools/execute` 中间件、`agent/turn-stopping` nudge 与人工 controls |
    | `planner/delegation.js` | 54 | 预算规范化、delegation guard、`agy_delegation_budget` handler |
    | `planner/tools.js` | 238 | 五个工具声明、参数/输出 schema、render 定义、统一 `ctx.tools.register` 顺序 |
    | `planner/workspace.js` | 542 | 路径安全、`canonicalCwd`、Git/非 Git baseline、fingerprint、`patchFilePaths`、`runCommand` |
    | `planner/activation.js` | 669 | 协作提示词、legacy preset bridge、跨模式激活、root/preset 解析、工具目录隐藏、system prompt context、用户新消息中断 |
    | `planner/settings.js` | 270 | 配置默认值、三档路由、Host/Live policy/preflight/guardrails 解析 |
    | `index.js`（组合根） | 213 | `name` / `inject` / `apply` 装配、依赖注入、显式保留 `config.reuseConversations` / `config.maxConversationTurns` / `config.maxReviewRounds` 字面量（`check-patch` 扫描约束）与 47 个旧导出名 |

  - 兼容与行为保持：原有 import 路径与 47 个导出名完全一致（新增 `test/planner-modules.test.js` 快照守卫）；旧导出从 `index.js` 原路径再导出；`apply` 安装顺序（水合 → legacy bridge → activation → controls → guard → prompt context → user interrupt → `tools/execute` → `turn-stopping` → 五工具注册）保持不变；所有可选服务仍用 `ctx.get()` + try/catch，不新增 Cordis 必需依赖；`package.json#files` 加入 `planner` 使打包产物可加载全部模块。
  - 验收与证据：`index.js` 4,484 → 213 行，`planner/*` 8 模块共 4,372 行；47 导出名重构前后无差异；`node --test test/index.test.js` **148/148 通过**；`test/planner-modules.test.js` **3/3 通过**；`npm run check:patch` 通过；`pack-smoke` 解包产物可导入 `index.js`；全量 `npm test` 通过。

- [x] **ENG-03：发布 `.dsh-agy.json` 的 JSON Schema**
  - 方案：`repo-config.js` 导出冻结的单一真相源 `REPO_CONFIG_SPEC`（`rubric` 10×240、`focus` 8×80、`ignoreGlobs` / `downweightGlobs` 32×160、`preflightCommand` 500 且 `pattern` 非空白校验），运行时 `normalizeRepoConfig` 与生成器共同消费该定义；新增零依赖 `scripts/build-repo-schema.mjs`（默认写入、`--check` 逐字节校验）产出 `schema/dsh-agy.schema.json`（draft-07、`additionalProperties:false`、允许 `$schema`，明确拒绝 `allowedRoots`；运行时仍保留容忍未知字段并丢弃 `allowedRoots` 的兼容行为）。
  - 打包与门禁：`package.json` 增加 `./schema` 导出、`schema` 进入 `files`、`build:schema` / `check:schema` 脚本；`ci.yml`、`publish.yml` 与 `scripts/release.sh` 在原有测试 / client / patch 守卫后执行 `check:schema`。
  - 验收与证据：`node scripts/build-repo-schema.mjs --check` 通过；`schema/dsh-agy.schema.json` 66 行；新增 `test/repo-schema.test.js` 3 项（字段/上限/default 与 `REPO_CONFIG_SPEC` 一致、生成校验与包导出接线、运行时 `$schema`/`unknownField` 容忍与 `allowedRoots` 警告丢弃）通过；原有 `repo-config.test.js`、`pack-smoke.test.js` 全通过。

- [x] **QA-05：agy 多版本契约测试**
  - 方案：
    1. 新增随包发布的 `agy-contracts.js`：`AGY_HELP_SNAPSHOTS` 录制 `1.5.17` / `1.5.28`（1.5.x：`--input-format` 为 text、无 sandbox/settings/server/agent/stream-json input/usage/conversations）与 `1.6.4`（七项能力全开），`compareHelpCapabilities(helpText, version)` 纯函数按精确版本或同 minor 最新快照比对并返回 `missingFlags / addedFlags / missingCapabilities / addedCapabilities / warnings`；未知版本给出 “no --help capability snapshot” 警告。
    2. `config-runtime.js` 的 `runDoctor` 在原有三次/四次零额度探针（`--version` / `--help` / 可选 `server status` / `models`）内附加 `report.contract = compareHelpCapabilities(helpText, report.version)`，不新增子进程、不运行 `--print`。
    3. `test/fixtures/agy/{1.5.17,1.5.28,1.6.4}/` 提供 `manifest.json`（`redacted:true`）、`version.txt`、`help.txt`、`stream/{consult,structured,continuation,truncated}.ndjson + plain.txt`、`stderr/{auth,rate-limit,entitlement,workspace-policy,account-restriction,transient,conversation-lost}.txt`；新增 `scripts/capture-agy-fixtures.mjs`（`--check` 完全离线校验 manifest / 脱敏 / help 快照；`--version ...` 手动录制 help/version，`--record-calls` 才允许触发一次真实 `--print`，并统一脱敏路径/邮箱/conversation_id/token 形状）。
    4. 新增 `test/agy-contract.test.js` 6 项：夹具完整性/脱敏/help 快照比对、删除 `--disable-slash-commands` 的漂移识别、stream-json 在 chunk 1/7/37/整段的回放、structured_output 解包、续接累计 usage 经 `netUsage` 得净增量、stderr 分类优先级、`runDoctor` 附加 `report.contract` 且探针数不变（4 次、无 `--print`）、脱敏函数。
  - 证据与边界：`node scripts/capture-agy-fixtures.mjs --check` 输出 `agy fixtures OK (1.5.17, 1.5.28, 1.6.4)`；`node --test test/agy-contract.test.js` **6/6 通过**。**数据来源如实记录**：本机仅有 `agy 1.6.4`，其 `version.txt` / `help.txt` 为真实采集；1.5.17 / 1.5.28 的二进制不可得，对应夹具基于既有回归中观察到的 1.5.x help / stream / stderr 形状归一化并在 `manifest.json#source` 标注 `derived-from-observed-1.5.x-samples`，待有对应二进制时用 `scripts/capture-agy-fixtures.mjs` 重录。**另**：按用户要求 `test/` 已加入 `.gitignore` 且不再被 Git 跟踪，因此新增/更新的 `test/*.test.js` 与 `test/fixtures/agy/` 仅保留在本地工作区、参与本地 `npm test`，不会随本次 Git 提交进入远端或 GitHub CI；后续如要恢复 CI 覆盖，需要重新跟踪测试目录。

**v1.3.0 总体验收（本地）**：`npm test` **550 项通过 / 0 失败**（较 v1.2.6 +12：`planner-modules` 3、`repo-schema` 3、`agy-contract` 6）；`npm run check:client`、`npm run check:patch`、`npm run check:schema` 通过；静态预览 216.5 KB 且与拆分前哈希一致；`npm run test:coverage` 通过（550 项，97.49% 行 / 85.44% 分支 / 92.42% 函数，门槛 90/80/85）；未改运行语义、未新增运行时依赖。待发布前仍需在干净提交上执行 `release:check`，真机 `smoke-dsh04` 视环境补跑。

**v1.3.1 补丁（2026-12-29 已发布）**：修复 `planner/review.js` 中 `agy_review` 显式 `scope: "repo"` 且未传 `work` 时误抛 `No working-tree diff was found...` 的 bug：空 diff 拦截仅适用于 `wanted !== 'repo'`；`work` 统一做类型与 `trim()` 判空并同步用于 prompt tail；显式 `repo` 模式使用「调用方显式要求全仓审查，请检查当前工作区改动与相关调用方」的准确首句，仅默认 `diff` 退化为 `repo` 时保留 `No diff was available...`；`collectDiff` 在 `git diff` 非零退出时显式报错而非静默回落。新增 4 项 `test/index.test.js` 回归（显式 repo 无 work、默认空 diff / 空白 work 拒绝、PARTIAL REVIEW 后 `scope: "repo" + requirements + evidence` 推进基线、git diff 失败不启动 agy），`npm test` **554 项通过**。

**v1.3.2 功能版（2026-12-29 已发布）**：
- **质量闸门按目录 / 按文件**：`GateSection` 增加切换，按文件视图从 `gate.unresolved` 按 `finding.file` 聚合问题数（数量降序、路径升序，无文件归入「未指定文件」），路径 `middleEllipsis` 并在宿主提供打开服务时点击定位首个行号；旧快照缺 `gate.dirs` 自动回退文件视图，保留目录视图默认折叠与 480/360px 响应式布局。
- **Markdown 预览切换**：新增零依赖 React 渲染器 `src/client/markdown.js`（安全输出 React 节点、过滤危险链接、原始 HTML 当文本），`MarkdownDocument` 为计划正文及 `agy_consult` / `agy_review` 工具卡回答提供「预览 / Markdown」切换；`file://` 链接复用宿主打开服务并吞掉异常；结构化评审折叠原始输出保留同一组切换。
- **子代理收口**：子代理无论主任务是否激活均隐藏全部 `agy_*` 工具并被 `tools.guard`、`assertSessionActive` 两层拒绝，不注入协作提示词 / 启动策略；`turn-stopping` 统一用 `isSubagent` 判定不催促子代理，主任务闸门标脏、stale 检测与嵌套委派预算保持不变。
- **临时目录送审产物与卡片间距**：`agy_review` 的 `screenshots` / `artifacts` 允许 `os.tmpdir()` 与非 Windows 的 `/tmp`（realpath 去重），`cwd` 与 `--add-dir` 边界不变；工具卡 finding 增加 `.agy-tool-findings` 间距。
- **验证**：`npm test` **567 通过 / 0 失败**；`npm run check:client`（14 modules）、`npm run check:patch`、`npm run check:schema` 通过；质量闸门视图与 Markdown 预览均通过 `agy_review` PASS；静态预览宽屏与 360px 截图无溢出。

---

### v1.4.0 — 送审安全、官方权限引擎加固、大改动评审与多进程同步

> 状态：已实现并发布（`v1.4.0`，2026-12-29）。`SEC-01` ~ `SEC-03`、`REV-01`、`REV-02`、`REV-07`、`REL-01`、`OBS-01` 均已落地；`npm test` **645 项通过 / 0 失败**（全部测试在本地未跟踪的 `test/` 中），`check:client`（15 modules）/ `check:patch` / `check:schema` 通过，详见 [VERIFICATION.md](../VERIFICATION.md)。

目标：在模块化拆分之上解决四类深层风险：送审 diff 的密钥泄露、预检隔离、`agy` 权限边界纵深加固（脱离硬编码 Turbo）、大改动分片全量评审与 diff/prompt 保真，以及多窗口并开时的跨进程互斥与运行态同步。

- [x] **SEC-01：送审前密钥检测与脱敏**
  - 现状：`collectDiff`、非 Git 快照、`artifacts` 内容会原样进入提示词；仓库若误改 `.env` 或硬编码 token，都会发给 agy。
  - 方案：
    1. 在 `agy-git.js` 出口统一过一道扫描：私钥块、AWS / GCP / GitHub / OpenAI 等常见 token 形状、高熵 `KEY=`/`SECRET=` 赋值、JWT；
    2. 命中内容替换为 `[REDACTED:<类型>]`，在提示词中说明「已脱敏 N 处」，让 agy 把「提交了密钥」本身当作 blocker 报出；
    3. `.env*`、`*.pem`、`id_rsa*` 默认不进 diff（只报路径）；
    4. `.dsh-agy.json` 只能**追加**检测规则，不能关闭内置规则；插件页提供总开关（默认开）。
  - 验收：写入假 AWS key 与私钥，送审提示词里看不到原文，评审结果出现对应 blocker，面板显示脱敏计数。

- [x] **SEC-02：预检命令执行加固**
  - 方案：
    1. 预检子进程使用最小环境变量白名单（`PATH`、`HOME`、语言相关），不继承 DSH 进程里的令牌类变量；
    2. 输出捕获设上限（只保留头尾），防止测试刷屏占满内存；
    3. 仓库来源的 `preflightCommand` 首次执行或内容变化时，需要用户在面板确认一次（按命令哈希记住），不只依赖「允许仓库预检」总开关。
  - 验收：未确认的新仓库预检不会执行并在面板给出确认按钮；预检里 `env` 看不到被过滤的变量。

- [x] **SEC-03：官方权限引擎纵深防御（`--sandbox` + `--settings permissions.deny` + 可配 Turbo + `extraArgs` 护栏）**
  - 现状：[index.js](../../index.js#L2907-L2923) 每次调用无条件硬编码 `--dangerously-skip-permissions`（对应官方 **Turbo** 预设，会禁用终端沙箱），且 `extraArgs` 未校验即直接透传。这在 Workspace / Gemini Enterprise 管理员锁定权限上限为 `Auto` / `Request Review` 时会产生策略冲突，也缺少 OS 级沙箱与权限引擎层面的只读兜底。
  - 方案：
    1. **三层纵深只读防御**：
       - 第 1 层：保留 `--mode plan`；
       - 第 2 层：支持 `--sandbox`（以及通过一次性 `--settings '{"enableTerminalSandbox":true}'` 开启，不污染 `~/.gemini/antigravity-cli/settings.json`），旧版 CLI 拒绝时一次性自动回退；
       - 第 3 层：利用官方 `--settings` 注入会话级 `permissions.deny` 规则（官方优先级 $\text{Deny} > \text{Ask} > \text{Allow}$，即使在 Turbo 下也强制拦截写文件与危险命令）；
    2. **可配权限策略**：提供配置项控制是否传递 `--dangerously-skip-permissions`（兼容受管 Workspace 组织上限）；当因组织策略拒绝 Turbo 时给出明确诊断提示，而不是盲目重试；
    3. **`extraArgs` 安全与合规校验**：拒绝覆盖 `--mode` 为可写模式（`auto` / `accept-edits`），拦截内部未公开 flag（`--cloud_code_endpoint`、`--override_user_agent_name`、`--use_stubby_auth`、`--is_google3_workspace` 等），保持严格处于 Google 官方合规参数面内。
  - 验收：开启沙箱与 deny 后命令行携带 `--sandbox` 与一次性 `--settings`；模拟旧 CLI 拒绝时自动回退一次；传入 `--mode auto` 或内部 flag 到 `extraArgs` 会被拒绝或过滤并有回归测试。

- [x] **REV-01：大改动分片评审（map-reduce）**（衔接 `V1.1.1-FIX-05`）
  - 现状：`V1.1.1-FIX-05` 已兜底防止裁剪 diff 静默 pass，但大改动仍需手工走 `scope: "repo"` 或拆分提交。
  - 方案：
    1. 超限时按目录 / 模块把 diff 切成若干片，每片单独走一次 `review` 档（并发数受子任务预算 `maxChildren` 约束）并维护覆盖清单；
    2. 最后一次轻量汇总调用对各片 findings 去重、合并跨片问题，产出一份结构化判定；
    3. 闸门判定规则不变（任意一片有 blocker / major 即 fail）；成本预估在调用前写进工具结果，超过软上限时先提示再执行；
    4. 插件页加开关：`严格提示/裁剪`（保留 `V1.1.1-FIX-05` 止血行为）/ `分片`（新默认）。
  - 依赖：`ENG-02`、`V1.1.1-FIX-05`。
  - 验收：200KB 改动在分片模式下所有文件均进入评审；面板评审区可见每片判定与耗时。

- [x] **REV-02：预检证据结构化**
  - 方案：解析常见测试输出（`node --test` TAP 汇总、Jest / Vitest、pytest、`go test`），提取通过 / 失败 / 跳过数与覆盖率，以结构化字段进评审提示词、工具结果与面板（`✓ pnpm test · 349 passed · 0 failed · 3.2s`）。
  - 验收：四种主流输出各有固定样例回归；解析失败时回落到现有退出码摘要。

- [x] **REV-07：Prompt 尾部预算、裁剪后增量对比与 Git 特殊路径 diff 保真**（原 P2-3 / P2-4）
  - 现状：review tail 中 `work`/`requirements`/`evidence`/`gate.findings` 无长度上限，超限时 `runAgy` 兜底从末尾硬切会裁掉评分规则；增量对比用裁剪后的 `collected.diff` 会误报 `reverted`；`diffChunkPath` 只匹配未引号化的 `diff --git a/... b/...`，开启 `ignoreGlobs` 时含 tab/反斜杠/引号（或路径含 ` b/`）的 chunk 会在 `splitDiffChunks` 中被丢弃。
  - 方案：
    1. 给 tail 各段设独立上限，优先裁剪长 evidence 与规范化 findings，为评分规则与 diff 保留最小预算；
    2. 增量对比区分 `{ shown, all }`（或当 `clipped === true` 时直接抑制增量对比），既不误报 `reverted`，也不把未展示文件标成 `unchanged`；
    3. `diffChunkPath` 支持 Git C 风格引号路径并处理路径含 ` b/` 边界，无法解析的 chunk 保留并标注未知路径，`ignoreGlobs` 匹配前先解码路径。
  - 依赖：`ENG-02`。
  - 验收：超长 evidence 仍保留评分规则并注明截断；裁剪后下一轮不出现假 `reverted` / 假 `unchanged`；特殊字符路径完整保留或精确忽略。

- [x] **REL-01：状态存储跨进程互斥锁与多窗口运行态磁盘同步**（原 P1-2 / P2-2）
  - 现状：`writeNow` 的读-合并-写无跨进程锁，双窗口并发写会互相覆盖 revision；Windows `copyFile` 回退可能让读者读到半截文件；`createRuntimeState` 与 `index.js` 启动时一次性拷贝独立 Map，另一窗口提交的激活态/路由/预算/会话/花费本进程看不到，回写时还可能用旧对象整值覆盖。
  - 方案：
    1. 用 `stateFile.lock`（`open(..., 'wx')` 写入 `{ pid, createdAt }`）包裹读-合并-写并在写后校验 revision；热路径仅做几十毫秒有界同步退避，抢不到锁立即交给异步 `scheduleLockRetry()`，POSIX 通过 `process.kill(pid, 0)` 快速回收死进程残留锁，仅 `dispose()` 允许稍长同步等待；Windows 同步处理写锁与读端容错；
    2. 激活态/`routes`/`budgets` getter 改为直读 store（或按文件 `mtimeMs`/`size` + `revision` 懒刷新，避免脆弱的 `fs.watch`），回写路由/预算使用字段级合并，向 `agy-planner` 同步更新视图。
  - 依赖：`V1.1.1-FIX-11`。
  - 验收：barrier 并发双写不同 key 与 additive usage，两边 key 均保留且计数相加不丢；窗口 B 改激活态/路由/预算后窗口 A 立即读到新值，A 只改预算不抹掉 B 的路由。

- [x] **OBS-01：评审报告导出**
  - 方案：面板评审区与工具卡加「复制为 Markdown」与「导出 JSON」：判定、摘要、findings（含 `file:line`）、预检证据、轮次、模型与成本。Markdown 可直接贴进 PR 描述。
  - 验收：导出内容与面板一致；JSON 带版本号字段，便于 `ECO-01` 复用。

---

### v1.5.1 — agy_review 瘦身：移除分片评审与第二意见

> 状态：已实现并发布（`v1.5.1`，2026-12-30）。删除 `planner/chunked-review.js`（733 行）及 `planner/review.js` 中的分片 map-reduce / 成本预估逻辑，移除 `secondOpinion` / `secondOpinionModel` 与客户端第二意见设置项。

- ✅ `largeDiffMode` 默认 `'repo'`，有效模式仅 `'repo'` / `'strict'`，旧配置 `'chunked'` 在 schema / reader / settings 三层静默回落；`diffMaxBytes` 默认 `160000` 字节。
- ✅ `repo` 模式先完整收集 diff；超过直传预算、发生裁剪或仅未跟踪文件被裁剪时，只发一次 `scope: "repo"` 评审，不标记 `partial`。提示词不含完整 diff 正文，但保留完整变更文件清单（含已提交与未跟踪文件）、`git diff --stat`（含无 HEAD 的 staged+unstaged 回补）、commits、SEC-01 脱敏/敏感文件告警以及 work / requirements / evidence / preflight / rubric / profile / acceptance / disputes / screenshots / artifacts / previousFindings；`autoSwitch: { from, to, reason, diffBytes, diffBudget }` 写入结果、footer、reviewMeta 与历史记录，pass 正常开闸并推进基线。
- ✅ `strict` 保留 `V1.1.1-FIX-05` 严格裁剪与缺文件时的 `PARTIAL REVIEW` 锁门语义。
- ✅ `planner/tools.js` 输出 schema 删除 `chunks` / `costEstimate` / `secondOpinion`，新增 `autoSwitch`；`orchestration-store.js` 与客户端面板 / 导出不再写入旧字段，历史持久化数据中的旧 `chunks` / `costEstimate` / `secondOpinion` 宽容忽略；`client.js` 已重建。
- ✅ `npm test` **686 项通过 / 0 失败**；新增 `test/review-slimming.test.js` 等回归覆盖默认配置、旧值回落、单次自动转 repo、上下文完整保留、strict 锁门与历史数据兼容；`check:client`（15 modules）/ `check:patch` / `check:schema` 通过。

### v1.5.0 — 评审闭环、计划驱动与交互体验

> 状态：已实现并发布（`v1.5.0`，2026-12-30）。`REV-03` ~ `REV-06`、`REV-08`、`UX-02`、`UX-05`、`UX-06` 均已落地；`npm test` **683 项通过 / 0 失败**（全部测试在本地未跟踪的 `test/` 中），`check:client`（15 modules）/ `check:patch` / `check:schema` 通过，详见 [VERIFICATION.md](../VERIFICATION.md)。

目标：让评审从单向变为可申诉、可对照计划验收的闭环，并收口文本解析往返、弹窗可访问性与配置 API 语义细节。

- [x] **REV-03：Finding 申诉与误报反馈**
  - 方案：
    1. `agy_review` 增加可选参数 `disputes: [{ findingId, reason }]`：DSH 认为某条 finding 不成立时附理由提交，agy 在复审里逐条裁决「维持 / 撤回」，判定结果仍由插件规则决定；
    2. 同一条 finding 最多申诉一次，防止来回拉扯；
    3. 面板每条 finding 加「误报」按钮（只有用户能点），误报计入本地统计；同类误报累计后，面板建议用户沉淀成 `.dsh-agy.json` 的 rubric（需用户确认后才写文件）。
  - 验收：申诉被接受时该 finding 进入「已撤回」并不再阻塞闸门；被维持时闸门仍关闭；误报统计跨重启保留。
  - ✅ v1.5.0：`agy_review` 支持 `disputes: [{ findingId, reason }]`（同一 finding 仅可申诉一次、按当前轮 finding 校验），提示词附申诉项，结构化输出逐条返回 `withdraw` / `uphold`；撤回项进入 `withdrawnFindings` 且不再阻塞，维持项标记 `disputeStatus: "upheld"`；未裁决默认维持（fail-closed）。finding 使用稳定内容 ID `f_<10 hex>`。面板每条 finding 提供仅用户可点的「误报」按钮（`mark-false-positive` 动作），误报统计按归一化 problem+file 聚合且持久化跨重启；重复 ≥2 次的误报给出 rubric 建议，采用前必须内联二次确认（`confirm: true`），经普通文件校验（拒绝符号链接 / 超 32KB）后合并写入 `.dsh-agy.json`。

- [x] **REV-04：结构化计划与「计划-实现」逐条对照**
  - 方案：
    1. `agy_consult` 的 plan 档可选结构化输出（`--json-schema`）：`steps[]`、`acceptance[]`、`risks[]`；
    2. 计划步骤可一键同步为 DSH 的 todo 清单；
    3. `agy_review` 自动带上最新计划的验收标准，判定增加 `acceptance: [{ id, status: met | unmet | uncovered }]`，`unmet` 按 major 计；
    4. 面板计划区显示验收标准完成度。
  - 依赖：`ENG-02`。
  - 验收：有计划的任务评审结果逐条列出验收标准状态；没有计划时行为不变。
  - ✅ v1.5.0：新增 `PLAN_SCHEMA` 与 `validateStructuredPlan` / `renderStructuredPlan`；`agy_consult` 传 `structured: true` 时以 `--json-schema` 要求 `steps[]` / `acceptance[]` / `risks[]` 并记录到计划；`agy_review` 带入最新结构化的验收标准，在结构化输出中逐条返回 `acceptance: [{ id, status }]`，未覆盖默认 `uncovered`，任一 `unmet` 直接 `fail` 并生成 major「Acceptance criterion not met [id]」finding；面板在原 Markdown 计划旁展示结构化步骤 / 验收 / 风险与验收完成度，并提供「同步到待办」（`sync-plan-todos` 动作写入 `todo/write` 事件）；无计划时行为不变。

- [x] **REV-05：高风险改动的第二意见复核**
  - 方案：仅当首轮判定出现 blocker 且改动命中敏感文件 / 场景为「严格把关」时，可选用另一个模型只复核这几条 blocker（不重审全量），两边一致才维持；不一致时降为 major 并在汇报里标出分歧。默认关闭。
  - 验收：开关关闭时零额外调用；开启后复核调用在面板单独成行并计入成本。
  - ✅ v1.5.0：新增可选配置 `secondOpinion`（默认关闭，关闭时零额外调用）与 `secondOpinionModel`；仅首轮出现 blocker 且改动命中敏感文件（依赖清单 / 锁文件 / 认证安全 / 迁移 / 配置等）或审核使用 `xhigh` / `max` 的严格档位时，发起一次无状态第二意见调用，只复核这几条 blocker（提示词含 `second-opinion reviewer`）；一致确认维持 blocker，出现分歧则降级为 major 并保留 `originalSeverity` 与 `secondOpinion` 裁决；调用记录以 `mode: "second-opinion"` 单独成行并计入成本，复审摘要写入评审结果与快照。

- [x] **REV-06：专项评审 profile 与 rubric 模板库**
  - 方案：内置「安全 / 性能 / 可访问性 / API 兼容性」等专项 profile（各自一组 focus 与 rubric），`agy_review` 可传 `profile`，`.dsh-agy.json` 可设默认；附带按语言 / 框架整理的 rubric 模板（Node、Python、Go、前端），放在 `docs/rubrics/` 供复制。
  - 验收：指定 profile 后提示词包含对应 rubric；模板通过 `ENG-03` schema 校验。
  - ✅ v1.5.0：新增顶层 `review-profiles.js`（导出 `REVIEW_PROFILES` / `REVIEW_PROFILE_IDS` / `getReviewProfile` / `isReviewProfileId` / `mergeReviewProfile`，内置 security / performance / accessibility / api-compatibility 四套 focus 与 rubric）；`.dsh-agy.json` 新增 `profile` 字段（trim + 小写、最长 40、`^[a-z0-9-]+$`），schema 同步再生成；`agy_review` 可显式传 `profile`（未知值报错），否则使用可信仓库默认；提示词注入 `Review rubric (profile: <id>)`、profile 与仓库 focus/rubric；结果与面板显示 profile 徽标。新增 `docs/rubrics/{node,python,go,frontend}.json` 模板并通过 schema 校验；`review-profiles.js` 已加入 `package.json#exports` / `files`（包内 31 个 JS 源文件）。

- [x] **REV-08：评审文本 `renderReview → parseReviewText` 往返完整度**（原 P2-5）
  - 现状：`renderReview` 未折叠多行 `problem`/`fix`，而 `review-parser.js` 仅取首行且 `looksLikePath` 拒绝含空格路径，导致多行 finding 与含空格的 `file:line` 在重启后丢失。
  - 方案：渲染前将 `problem`/`fix` 折叠为单行（或使用固定缩进续行并让解析器支持），放宽 `looksLikePath` 允许路径含空格并优先从右侧解析 `:line`（保留对 `(edge case)` 等普通括号注记的防误判）。
  - 验收：多行 problem/fix、带空格路径与 `:line` 经 `renderReview → parseReviewText` 往返与运行时一致。
  - ✅ v1.5.0：`renderReview` 将多行 `problem` / `fix` 折叠为单行并输出 `Finding id <id>` 与新增元信息段；`review-parser.js` 支持含空格路径与右侧 `:line` 解析（`(edge case)` 等普通括号仍留在 problem）、兼容历史缩进多行 problem/fix 续行、在空行/页脚处截止，并忽略 Review profile / Finding id(s) / Acceptance / Withdrawn / Second opinion 及其缩进续行；服务端与客户端共享块往返一致。

- [x] **UX-02：Finding 一键插入追问草稿**
  - 方案：若 Host 会话 UI 暴露输入框写入 API，在 finding 旁加「插入草稿」，将 `file:line + 问题 + 修复建议` 写进输入框；无该 API 时保持现有复制按钮。
  - 验收：有 API 时点击后输入框出现草稿且不自动发送。
  - ✅ v1.5.0：编排面板 finding 行与 `agy_review` 工具卡在宿主提供 `inputActions` 的 `insertText` 或 `setDraft` 时显示「插入草稿」按钮，草稿包含 `file:line`、问题与修复建议；同时存在 `insertText` 与 `captureInsertion` 时优先以捕获位置插入，否则调用 `setDraft`，绝不调用 `submit`；插入失败以 `role="alert"` 报错；无宿主 API 时不渲染按钮，原复制按钮保持不变。

- [x] **UX-05：快捷配置弹窗与策略表单可访问性**（原 P2-8）
  - 现状：`v1.2.2` / `v1.2.4` 已先行落地快捷配置弹窗的 `aria-labelledby`、初始聚焦、Tab 焦点闭环与关闭后焦点还原；剩余项为弹窗 `aria-describedby`、全量表单控件与 `<label>` / `aria-labelledby` 语义关联及系统性静态/渲染层可访问性守卫。
  - 方案：补齐弹窗 `aria-describedby` 与未关联控件的 `<label>` / `aria-labelledby`、错误提示 `role="alert"` / `aria-live`，并在 `ENG-01` 拆分后建立统一无障碍回归套件。
  - 依赖：`ENG-01`。
  - 验收：纯键盘完成打开 → 修改 → 保存 → Esc 关闭并回到触发按钮；加入静态/渲染层可访问性回归检查。
  - ✅ v1.5.0：快捷配置弹窗补齐 `aria-describedby` 指向真实描述文本，默认预设 textarea 与子代理数值输入均有关联 `<label htmlFor>`，全部开关/控件具备可访问名称，刷新模型失败以 `role="alert"` 展示、成功以 `role="status"` 清除旧错误；配置页字段统一补齐标签、hint / error 的 `aria-describedby`、越界数字 `aria-invalid="true"` 与 `role="alert"` 错误节点（如 `agy-policy-softCallLimit-error`、`agy-policy-allowedRoots` 禁用提示、`agy-preflight-timeout` 标签）；键盘 open → edit → Ctrl/⌘+Enter save → Esc 关闭并归还焦点回归通过。

- [x] **UX-06：配置接口反馈、未知 session 校验与来源优先级收口**（原 P2-9）
  - 现状：`refreshModels` 忽略 `probeModels()` 失败结果仍返回 200；`inspectSession` 对未知 `sessionId` 返回 `rootId = sessionId` 允许写入无主覆盖占满 200 root 上限；`readPreflight` 等默认值遮蔽 `agy-planner` 行回退。
  - 方案：
    1. `refreshModels` 返回结构化 `{ refreshed, reason? }`（或非 2xx），失败不更新时间戳且 UI 展示原因；
    2. 区分「`sessions` 服务存在但查无此 `sessionId` → 返回 404 拒绝写入」与「极简宿主/旧测试桩无 `sessions` 服务 → 保持兼容」；
    3. 收口配置来源契约：明确 preflight/repo/reviewPolicy/cli/guardrails 归 Host 配置行（`agy-planner-config`）唯一管理（无 Host 行时才由 `agy-planner` 兜底），同步清理旧注释与文档。
  - 验收：probe 失败前端显示失败且 catalog 不变；向未知 `sessionId` 写 session scope 返回 404 且不落盘；配置来源说明与运行时一致。
  - ✅ v1.5.0：`probeModels()` 返回结构化 `{ refreshed: true, count }` 或 `{ refreshed: false, reason }`（`subprocess-unavailable` / `resolve-failed` / `spawn-failed` / `exit-nonzero` / `empty-catalog` / `timeout` / `write-failed`），失败不写目录与时间戳，超时对挂起的 resolve 与 `done` 同样生效，且解析配置的 `command`；`POST /config` 的 `refreshModels` 在 200 响应中带回结果，前端失败显示本地化原因 + 后端 reason，成功清除旧错误并显示状态；当宿主存在 `sessions.get` 且查无此 `sessionId` 时 POST 返回 404 `session-not-found`（不探测、不落盘），无 `sessions` 服务的旧宿主保持兼容；`planner/settings.js` 收口为按方法 Host 优先（存在即原样使用、不与旧配置混用），缺失方法逐项回落旧配置，预检分层为 Host 命令/超时 > 可信仓库预检（沿用 Host 超时）> 旧 config 兜底。

- **预研（v1.5 收尾）**：实测 `agy 1.6.x` 下 `agy server` + `--server`（`PERF-01`）与 `--agent` 只读白名单模板（`PERF-02`）的端到端延迟与 token 变化。

---

### v1.6.0 — 官方共享服务降冷启动、工具裁剪、成本与质量趋势（✅ 2026-12-30 已发布）

目标：借助 `agy` 1.6.x 官方原生能力大幅降低冷启动与固定工具 token 开销，压低轮询热路径成本，补齐重启后历史保真，并合规呈现账户额度与质量趋势。

- [x] **PERF-01：接入官方 `agy server`（`--server`）降冷启动（第一阶段完成；常驻 `--input-format stream-json` 第二阶段暂缓）**
  - 现状：每次调用都要拉起新 `agy` 进程与嵌入式 language server；原路线图曾计划押注 `agy acp`，但 ACP 对 `--mode plan` 与 `--json-schema` 的支持不明确、协议改写成本高。`agy v1.6.0+` 已提供官方共享本地服务（`agy server` / `--server`）与多轮 NDJSON 流式输入（`--input-format stream-json`）。
  - 方案（按优先级两阶段）：
    1. **首选（低成本、零协议退化）：支持 `--server` 附着共享本地 CLI Server**。插件页新增 `serverMode`（`standalone` 默认 / `attach` 传 `--server`，未启动时清晰报错或回落 standalone / `no-server` 显式传 `--no-server`），完整保留现有 `--mode plan`、`--json-schema`、`--output-format stream-json`、`--conversation` 契约；
    2. **备选/增强：`--input-format stream-json` + `--output-format stream-json` 常驻会话**。同一任务根复用单一常驻 NDJSON 进程，直接复用 `stream-parser.js`，空闲超时退出、崩溃自动回落一次性进程（仅在 `--server` 收益不足或需要更低每轮延迟时启用）；原 `agy acp` 方案取消优先排期；
    3. **合规边界**：共享本地服务严格限定单用户本机连接，绝不暴露远程连接或跨用户复用。
  - 依赖：`QA-05`。
  - 验收：开启 `--server` 后同一任务第二次调用的端到端冷启动开销显著下降；server 停止/崩溃时按策略安全回落且不丢结果；中止/打断/预算/记账路径与现有一致。

- [x] **PERF-02：基于官方 Custom Agent（`--agent`）白名单裁剪只读工具集**
  - 现状：每次调用固定携带约 60 个工具（含 16 个浏览器工具），`--settings` 拒绝 `tools` 键。`agy` 官方支持通过 `--agent <name>` 指定自定义 Agent，在 `agent.json` 的 `customAgentSpec.customAgent.toolNames` 中声明工具白名单。
  - 方案：
    1. 提供两份标准只读自定义 Agent 模板（如 `dsh-readonly-planner` 仅含只读文件/检索工具、`dsh-diff-reviewer` 极简审校工具集），彻底剔除 16 个浏览器自动化与全部写文件/执行工具；
    2. 插件页增加可选 `planAgent` / `reviewAgent` 配置（对应 `--agent` 透传，旧版 CLI 或未安装该 agent 时一次性安全回退并提示）；
    3. 严守零侵入原则：不静默写用户 `~/.gemini/antigravity-cli/agents/`，提供 `agy agents` 探测与一键导出/复制到仓库 `.agents/agents/` 的显式引导。
  - 验收：启用只读自定义 Agent 后 `initToolsCount` 与固定输入 token 显著下降；未配置时行为不变；记录实测数据至 `VERIFICATION.md`。

- [x] **PERF-03：接入 `agy usage --json` 账户额度（区分个人与 Workspace 语义）**
  - 方案：自检与插件页用量区加「查看账户额度」，调用未修改的官方 `agy usage --json`（**仅在用户点击时执行，绝不后台轮询**）；
    - **账户类型适配（合规要点）**：个人账号展示 5 小时 / 每周重置窗口；Google Workspace Team / PAYG 账号展示信息性 Team Quota 或 Workspace AI Credits 摘要，**绝不**套用消费级 5 小时重置倒计时，也**绝不**展示 `one.google.com/ai/credits` 或 `/credits` 购买链接（需要增额时仅提示联系管理员在 `gemini.admin.google.com` 调整）；
    - 额度偏低时在面板提示可手动切到「快速省钱」场景，**不自动切换**。
  - 验收：点击后正确展示个人与 Workspace 两种样本；CLI 不支持时按钮隐藏并在自检注明。

- [x] **PERF-04：agy 会话卫生**
  - 方案：通过官方 `agy conversations list` 在插件页展示插件创建的会话数与磁盘占用（手动刷新），提供「清理已结束任务的会话」按钮（`agy conversations clean` / `compact`），只处理状态文件里记录过的 conversation id，不碰用户自己的会话；可选在 LRU 淘汰任务时一并 `compact`。
  - 验收：清理只影响插件记录的 id；清理后续接会自动冷启动而不是报错。

- [x] **PERF-05：编排快照轮询热路径降本**（原 P2-6）
  - 现状：`orchestration-http.js` 每 2 秒轮询都要重扫 800 事件投影、对全量 payload 做 `JSON.stringify` + SHA-256，并在 `sendJson` 中再次序列化。
  - 方案：先补 1000+ 事件基准；按 `record.revision + session.seq + active/routes/budget/defaults 版本 + liveChildren` 缓存投影结果与序列化字节，SHA-256 与 HTTP 响应复用同一份序列化字符串，304 尽量短路在轻量键上。
  - 验收：无变化轮询不重复投影也不双重序列化；1000+ 事件基准耗时显著下降；ETag/304 行为不变。

- [x] **OBS-02：质量趋势统计**
  - 方案：在 `state-store` 的 30 天统计上增加维度：首轮通过率、平均评审轮数、stalled 次数、人工放行次数、finding 严重度分布、每任务平均成本；插件页「近 30 天」区块用纯 CSS 小图展示。
  - 验收：数据跨重启累计；多进程合并写入时同样不重复（复用 `REL-01` 增量合并）。

- [x] **OBS-03：重启后的编排历史保真**（原 P2-7 持久化部分）
  - 现状：内存 `record.calls`/`reviews` 重启即空，回退事件日志解析会丢失精确的 `model`/`effort`/`ms`/`tokens`/`adaptive`/`preflight` 与覆盖范围。
  - 方案：为已运行任务持久化紧凑的评审/调用元信息日志（独立于频繁合并的 `state-store.json`，按任务隔离或独立历史文件并设严格条数与保留期上限），重启后面板优先读取该元信息、事件日志仅作补充。
  - 验收：重启后仍可展示带精确 `model`/`effort`/`tokens`/`ms`/`adaptive` 的评审与调用历史；不拖慢主状态写盘。
- ✅ v1.6.0：`serverMode`（standalone / attach / no-server）与 `planAgent` / `reviewAgent` 已接入 config/schema/reader/settings/argv，共享 server 与 agent 不可用/旧版 CLI 均一次性安全回退且不重复记账，`extraArgs` 拒绝受管 flag；第二阶段常驻 NDJSON 暂缓。
- ✅ v1.6.0：`.agents/agents/{dsh-readonly-planner,dsh-diff-reviewer}` 只读白名单模板、`agy agents` 手动探测与显式导出到仓库、设置页配置与 UI 已补齐；模板随包发布，不写用户 home。
- ✅ v1.6.0：`planner/account.js` 解析 `agy usage --json`（个人 groups/buckets 与 Workspace Team Quota / AI Credits；过滤消费级 5 小时窗口与购买链接），`POST /api/agy-mode/usage` 仅点击触发，插件页额度面板与低额度手动切换提示已接线；不支持时按钮隐藏且自检能力矩阵标注。
- ✅ v1.6.0：`POST /api/agy-mode/conversations` 仅操作状态文件记录的 conversation id（clean/compact，`--yes` 指定 ID），展示总数/磁盘占用/插件会话，清理后遗忘会话自动冷启动；不触碰用户自己的会话。
- ✅ v1.6.0：`orchestration-http.js` 输入签名缓存与序列化字节/ETag 复用，1200 事件 × 40 次轮询基准首次 ~20ms、缓存 ~2.3–2.5ms，投影/序列化/摘要各 1 次；`cacheStats()` 可观测，POST 始终重投影。
- ✅ v1.6.0：`state-store.js` 新增按天质量计数（首轮通过率、平均轮数、stalled/人工放行、严重度分布、平均成本）与 30 天 trend，REL-01 增量合并跨重启不重复；gate/runtime 已接线，插件页纯 CSS 小图展示。
- ✅ v1.6.0：`orchestration-history.js` 独立 `${stateFile}.history/` 持久化（40 calls / 24 reviews / 200 roots / 30 天），store 自动合并且 live 优先，重启后保留精确 model/effort/ms/tokens/adaptive/preflight；与主 state-store 写盘隔离。
- ✅ v1.6.0 验证：`npm test` 717 项通过 / 0 失败；`check:client`（15 modules）/ `check:patch` / `check:schema` 通过；`docs/DETAIL.md`、`README.md`、`docs/VERIFICATION.md` 同步；版本号更新为 `1.6.0`，由 `scripts/release.sh` 推送 `main`、打 `v1.6.0` tag、经 GitHub Actions OIDC 发布 npm 并创建 GitHub Release。

---

### v1.7.0 — 团队化与合规 CI 闸门（✅ 2026-12-30 已发布）

目标：让闸门走出单机会话，同时在团队与 CI 环境下严格满足 Google 官方计费与凭证合规边界。

- [x] **ECO-01：Headless CLI（个人 hook / 合规 API 计费 CI 双轨闸门）**
  - 方案：
    1. 包内提供 `bin/dsh-agy`：`dsh-agy review [--base <ref>] [--format text|json|sarif|github]`，复用拆分后的 diff 收集、仓库策略、脱敏、预检、分片评审与解析模块，不依赖 DSH 运行时；
    2. **合规认证双轨设计（关键）**：
       - **本机个人模式（`pre-push` hook / 本地脚本）**：走本机已登录的 `agy`（单人单机运行）；
       - **CI / 团队自动化模式（`--auth-mode api` 或检测到 `CI=true`）**：默认走官方 API 计费路径——通过一次性 `--settings '{"modelProvider":"gemini"}'` + `GEMINI_API_KEY`（Google AI Studio / BYOK），或 Google Cloud PAYG / Vertex AI（ADC / Express API Key）/ Gemini Enterprise，并评估提供基于官方 **Google Antigravity Python SDK** / Gemini API 的无 OAuth runner 选项；
       - **合规护栏**：当检测到 `CI=true` 且未配置 API Key / GCP 项目时，输出明确警告（提示个人 OAuth 凭据不可用于共享团队 CI 队列，避免触发服务封禁与消耗唯一一次申诉机会）。
  - 依赖：`ENG-01`、`ENG-02`、`SEC-01`、`REV-01`、`OBS-01`。
  - 验收：本仓库 `pre-push` 运行与 DSH 内判定一致；SARIF 输出可被 GitHub Code Scanning 识别；`CI=true` + API 计费模式全链路可跑通，无 API 凭据时触发合规警告。
  - ✅ v1.7.0：新增可执行 `bin/dsh-agy`、`headless-review.js` 与共享 `review-core.js`，与运行时共用 diff 收集、仓库策略、脱敏、预检、`REVIEW_SCHEMA`、`validateStructuredReview` / `resolveVerdict` / `renderReview`；实现 local/API 双轨、`CI=1|true|yes` 合规拒绝（exit 3，绝不回退个人 OAuth）、官方凭据环境变量存在性检测、一次性 `--settings '{"modelProvider":"gemini"}'`、text/json/sarif/github 与 0/1/2/3 退出码；默认大 diff 自动转 `scope: "repo"`，`--large-diff-mode strict` 保留 `PARTIAL REVIEW`；可信仓库预检默认执行并可用 `--no-preflight` 关闭。新增 `test/eco01-headless.test.js` 15 项。

- [x] **ECO-02：Monorepo 分包策略继承**
  - 方案：子包目录下的 `.dsh-agy.json` 叠加在根配置之上；rubric / focus 合并，ignore 只能在根允许的范围内追加；信任判定（沿用 `V1.1.1-FIX-02` 的基线 blob 比对）对每一层单独生效。
  - 验收：子包改动按「根 + 子包」规则评审；修改子包配置只让该层降级。
  - ✅ v1.7.0：`repo-config.js` 新增分层合并与子包 glob 校验/前缀收敛（拒绝绝对路径、`..`、`!`、控制字符与 Windows 盘符/UNC/反斜杠逃逸，合并后仍受原上限）；`review-core.js` 从仓库根沿路径逐层读取并独立做基线 blob 信任比对，改子包配置只降级该层并告警；运行时与 headless 共用同一实现。新增 `test/eco02-monorepo.test.js` 8 项。

- [x] **ECO-03：可选透传 `--project` / `--remote-agent`**
  - 方案：插件页高级区提供 agy 项目名与远端 agent 开关（默认关），用于团队共享 agy 项目上下文或把高强度评审放到远端执行；只读约束与 `cwd` 校验保持不变；对于 Workspace 账号明确提示 Hosted Remote Agents 默认关闭、需管理员在 `gemini.admin.google.com` 开启。
  - 验收：开启后命令行带对应参数；旧版 CLI 不认时一次性回退；Workspace 未开启远端代理的报错能清晰提示管理员配置。
  - ✅ v1.7.0：新增 volatile 配置 `project`（trim/≤64/安全字符校验，非法静默为空）与 `remoteAgent`（默认 false，仅真实 true 生效），贯穿 `config-model` / `config.js` / `config-http` / `planner/settings` / `planner/cli-policy` / `planner/consult`；argv 稳定透传 `--project <name>` 与 `--remote-agent`，旧 CLI 拒绝时一次性回退并记忆，不重复记账并输出 `projectFallback` / `remoteAgentFallback` / `notice`；`extraArgs` 将两参数列为 managed flag；`hostedRemoteAgentsHint` 与客户端 `remote-agents` 分类给出管理员在 `gemini.admin.google.com` 开启的指引；设置页高级区与中英字典补齐。

- [x] **ECO-04：英文文档**
  - 方案：README 与 `docs/DETAIL.md` 提供英文版（`README.en.md`），中文仍是主文档；插件页与客户端已双语，不涉及代码。
  - 验收：npm 页面可找到英文入口链接。
  - ✅ v1.7.0：新增独立 `README.en.md`（由 README 英文段同步）与 `docs/DETAIL.en.md`（全文章节对应），`README.md` 顶部提供 npm 可点击的绝对 GitHub 英文入口，英文文档反链中文；`DETAIL.md` / `DETAIL.en.md` 双向互链；`package.json#files` 纳入 `README.en.md`；新增 `test/eco04-english-docs.test.js` 2 项。

- [x] **UX-03：推送替代轮询（SSE，视 Host 能力）**
  - 方案：若 Host HTTP 层允许长连接，为编排快照增加 SSE 通道，有变化才推送；不支持时保留现有 2s / 6s 轮询 + 304（叠加 `PERF-05` 缓存）。
  - 验收：SSE 可用时运行中网络请求数显著下降；断线自动回落到轮询。
  - ✅ v1.7.0：`GET /api/agy-mode/orchestration` 新增 SSE（`stream=1` / `sse=1` / `Accept: text/event-stream`），复用快照缓存与签名，仅 revision 变化推送 `snapshot`，带 `ready`、心跳、背压超时断开、连接与 `ctx.effect` 生命周期清理；客户端 `snapshot-hub` 优先 EventSource（打开后停轮询），404/405/403/503、网络错误、不支持或 8 秒无首事件自动回落原有轮询 + `sinceRev` 304。新增/更新 `test/ux03-sse.test.js`、`test/ux03-client.test.js` 回归。

- [x] **UX-04：桌面通知**
  - 方案：agy 调用超过一定时长后完成、或闸门进入「已停下」时，在窗口不可见情况下发一次系统通知（视 Host / 浏览器通知权限）；插件页可关。
  - 验收：窗口可见时不通知；权限被拒时静默跳过。
  - ✅ v1.7.0：新增 `desktopNotifications`（默认 true）与 `notificationThresholdSeconds`（默认 30 秒，1–3600），设置页提供开关、阈值与显式「允许桌面通知」按钮（仅在用户点击或打开开关时申请权限）；纯 notifier 仅在窗口隐藏时对超过阈值的调用完成或闸门 `stalled` / `stopped` 发一次通用通知（优先 Host 通知服务，否则浏览器 Notification），按调用/状态去重，可见不通知、拒绝/不支持静默跳过；`snapshot-hub` 在隐藏且通知开启时为可见订阅者保留 SSE/轮询。新增 `test/ux04-notifications.test.js` 9 项。

---

### v1.8.0 — 编排深化与兼容层清理（✅ 2026-12-30 已发布）

- [x] **ORC-01：计划驱动的子任务编排**
  - 方案：在 `REV-04` 结构化计划基础上，将可并行步骤生成子任务 DAG，按子任务预算派给 DSH 子代理；每个子任务完成后按其范围做分段评审，最后总评审只看集成部分。面板新增 DAG 视图（步骤 → 子代理 → 评审状态）。
  - 依赖：`REV-01`、`REV-04`。
  - 验收：可拆分的中型任务能按 DAG 并行完成，每段评审可回看，总成本不高于串行做法的 1.2 倍。
  - ✅ v1.8.0：新增 `planner/dag.js`（依赖/文件范围计划步骤、Kahn 拓扑校验、并行层、快照归一化与成本比）与 `planner/dag-runtime.js`（按 `maxChildren` 并行 `subagents.startActivation`、按 `files` 范围分段评审、全部通过后集成评审并经 `gate.settleReview` 结算闸门、失败阻塞下游、完成通知根代理）；`PLAN_SCHEMA` 增加可选 `dependsOn` / `files`，快照与 `start-dag` 动作接入，面板「计划与进度」新增 DAG 视图（层级、子代理、分段/集成评审、成本比与启动按钮）；`test/v180-orc01.test.js` 11 项、客户端 DAG UI 回归 1 项。

- [x] **ENG-04：清理兼容层**
  - 方案：大版本号允许破坏性变更：移除 `diffMaxChars` / `maxPromptChars` 旧字段名、`index.js` / `orchestration-http.js` 历史转发导出、已废弃配置字段，以及 `v1.1.0` 保留的历史 `preset === 'agy'` 会话兼容回退分支；提供一次性迁移提示。
  - 验收：旧配置首次加载时给出迁移说明；文档同步删除兼容说明。
  - ✅ v1.8.0：`index.js` 仅导出 `name` / `inject` / `apply`，移除历史转发导出与 legacy bridge 调用；`orchestration-http.js` 移除 `liveDescendants` 转发；`planner/settings.js` 仅读 `diffMaxBytes` / `maxPromptBytes`；`Config` 仅接受 `largeDiffMode: repo|strict`；`resolveSessionActivation` / `activation.js` / `config-runtime` / `orchestration-snapshot` / 客户端展示移除 `legacy-preset`；新增 `detectLegacyConfig` / `detectLegacyPreset` / `migrationSummary` / `formatLegacyMigrationNotice`，`mountConfig` 首次挂载提示一次，config payload 与 doctor 报告带 `migration` 摘要；`scripts/smoke-dsh04` C8/F1 同步新契约；`test/v180-eng04.test.js` 7 项。

---

## 四、不做的事、风险与维护约定

### 4.1 不做的事（Non-goals）

- **让 agy 写文件或执行改动**：插件核心价值是「判断与执行分离」，agy 只读不变。
- **自动放行或模型可调用的放行工具**：放行只能由用户在闸门停下后点击。
- **后台定时调用 CLI**：自检、额度、会话列表与服务端检查只在用户点击时执行。
- **由仓库文件放宽安全边界**：`allowedRoots`、脱敏开关、预检确认、权限策略永远不从 `.dsh-agy.json` 读取放宽项。
- **侵占或覆盖宿主预设的 persona 与工具集**：跨模式协同层保持独立可开关，不改写宿主预设原生体验。
- **任何触碰 Google 官方合规红线的能力**：不提取 OAuth token、不直连内部后端、不做裸模型代理/多人共享中继、不引导用个人 OAuth 跑团队 CI。
- **引入重型前端框架/构建器或把本地状态上云加密**：客户端拆分保持零运行时依赖脚本，不新增多余的 agy 工具或档位。

### 4.2 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| agy CLI 升级改变事件形状、模型 ID 或 flag | 解析失败、记账错误或预设报错 | `QA-05` 契约回放 + `UX-07` 自检能力快照 + `UX-01` 动态场景预设；新版本发布先录制再升级 |
| Workspace / Enterprise 管理员策略禁用 Turbo 或指定模型 | 硬传 `--dangerously-skip-permissions` 或固定模型报错 | `SEC-03` 支持可配权限 + `--sandbox` + `--settings permissions.deny`；`UX-01` 准确区分组织策略错误 |
| 团队误用个人 OAuth 跑 `ECO-01` CI 导致服务封禁 | 账号受限（仅一次申诉机会） | `ECO-01` 强制 `CI=true` 告警并默认引导 `--settings modelProvider` + API 计费/Python SDK 轨道 |
| DSH 0.4 仍处 alpha，接口可能继续变化 | 刚适配完又失效 | 以 `0.4.0-alpha.1` 为基线做最小适配；每次 DSH 升级先跑 `scripts/smoke-dsh04/` 与 `npm test`，0.4 正式版发布后复验 |
| 跨进程文件锁阻塞主线程 | Host UI 卡顿 | `REL-01` 同步抢锁严格有界（几十 ms），超时转异步重试并检测死进程 PID |
| `agy server` 或 `--agent` 在某些旧 CLI 版本不可用 | 降冷启动/工具裁剪收益打折 | 全部设计为可选开关 + 探测回退，不影响基础一次性 print 模式主链路 |
| 分片评审成本上升 | 大改动额度消耗翻倍 | 调用前给出成本预估，软上限提示，可切回严格裁剪模式 |
| `v1.2.*` UI 改动与 `v1.3.0` 结构拆分交叉 | 拆分时无法区分「有意的 UI 变化」与「拆分引入的回归」 | `v1.2.*` 不动运行时与闸门语义；`UI-31`（衔接 `UI-14`）在拆分前刷新并冻结最终视觉基线，`ENG-01` 只对照新基线 |
| 宿主 DSW 设计 token 或侧栏容器行为变化 | 插件配色、滚动或布局错位 | `UI-01` / `UI-21` 把宿主原生配色收口到唯一 `:root` token 块并以 `light-dark()` 跟随宿主 `color-scheme`；`UI-13` / `UI-29` 覆盖窄侧栏宽度与容器查询降级 |

### 4.3 维护约定

- 本文件（`docs/development.md`）为唯一开发规划与版本清单入口，不再按版本分散新建独立 checklist 文件；
- 每个版本开工时直接在本文件对应条目勾选并在条目下追加 `✅ vX.Y.Z：...` 说明，发版后可移入第五节「历史里程碑归档」；
- 新发现缺陷用 `<版本>-FIX-xx` 编号插入当期版本，不挤占后续版本；调整条目归属时同步更新版本总览表、条目总表与顶部更新日期；
- 未发布版本不标注时间窗口与人日估算，只维护顺序、优先级与依赖；已发布版本在归档中记录实际发布日期与提交。

---

## 五、历史里程碑归档（v1.0.0 ~ v1.1.0）

### 5.1 v1.1.0 — 脱离 Agent 预设的跨模式架构 + DSH 0.4.* 适配（✅ 2026-12-24 已发布，`bc6293a`）

| 条目 | 状态 | 实现要点与主要证据 |
|---|---|---|
| ARCH-01 DSH 跨预设挂载与隔离边界（Spike） | ✅ | 核对 DSH 0.3.0-rc.4 源码：根作用域工具/系统提示词对全部 preset 可见；`agent.ctx.tools.restrict` 支持按会话隐藏；根上未标记监听器收全量事件；`AssembleContext` 携带 `agent`/`session`。结论记入 `docs/DETAIL.md`。 |
| ARCH-02 移除 `preset-agy`，改为纯 Host/Profile 挂载 | ✅ | `cordis.patch.yml` 仅保留 `agy-planner-config` 与 `agy-planner` 两行 Host 行；删除旧预设漂移脚本，改为 `scripts/check-patch.mjs` + `test/patch-structure.test.js`。 |
| ARCH-03 独立激活状态模型与持久化 | ✅ | `config-model.js` 新增 `enabledByDefault` / `defaultPresets`、`resolveSessionActivation`（会话 > 旧预设兼容 > 预设默认 > 全局默认）；`state-store.js` 加法字段 `activation`（200 root LRU）；安装 `installLegacyPresetBridge` 兼容旧 `agentPreset: 'agy'` 会话。 |
| ARCH-04 非侵入式动态系统提示词注入 | ✅ | 注册 `agy-mode-collaboration`（order 120，`required:true`）、`agy-mode-startup-policy`（order 125，`required:true`）与变量 `agy_startup_policy`；关闭态返回空串零注入；兼容 Minimal `suppressRuntimeContext()` 并按 planMode / 子代理 / PTC 动态拼装。 |
| ARCH-05 运行时全链路按会话激活态门控 | ✅ | 四条钩子前置激活门控，未开启零采样、零拦截、零打断；五个 `agy_*` 工具按会话隐藏；`tools/execute` 兼容 `execution.arguments` 与 `bash/pwsh workdir`。 |
| ARCH-06 HTTP 接口、编排快照与跨模式 UI | ✅ | config/orchestration 接口返回 `active`/`activeSource`/`preset`/`hasHistory`；首页与标题栏全模式灰态/高亮胶囊、`/agy` 首项开关、弹窗与插件页默认启用策略、面板顶部 `Standard + agy` 标识。 |
| ARCH-07 / 07b / 07c / 07d 实机冒烟与两轮审查修复 | ✅ | 隔离 `DSH_HOME` 四模式冒烟 + Antigravity Gemini Neon High 两轮审查修复（+16 回归，测试 314 → 330）；GUI 截图冒烟与真实模型长对话按计划顺延至 `v1.1.2`（`QA-01`/`QA-02`）。 |
| ECO-05 DSH 0.4.* 插件接口适配与 owner 闸门 | ✅ | 对照 `0.4.0-alpha.1`（11 项）与 `0.3.0-rc.4`（13 项）升级指南全部不受影响；`engines.dsh` 放宽至 `>=0.2.3-alpha.3 <0.5.0-0`；两路由新增第 3 参 `peer` 的 **owner 闸门**（非 owner → 403，owner 放行，无 `peer` 退回旧宿主回环兜底）；新增 `test/dsh-compat.test.js`（+19 回归，`npm test` 达 **349 项**）。 |
| QA-06 DSH 0.4.0-alpha.1 / 0.3.0-rc.4 真机双版本冒烟 | ✅ | 新增零依赖隔离冒烟套件 [scripts/smoke-dsh04/](../../scripts/smoke-dsh04/)，0.4.0-alpha.1 与 0.3.0-rc.4 各 20/20 全绿；实测证实 0.4 回环无 cookie → 401、页面 cookie → 200。 |

### 5.2 v1.0.0 ~ v1.0.3 — 持久化、策略、可靠性与去重（✅ 已发布，`b301823` ~ `30196f7`）

- **v1.0.1（2026-12-11，`npm test` 237 → 251）**：
  - `V1-FIX-01`：`baseHeads` 按 `baselineDir()` 仓库根归一；拿不到任务基线时 `.dsh-agy.json` fail-closed 降级并标注原因。
  - `V1-FIX-02`：自适应快审拆分为纯文档（默认 ≤ 400 行 / 20 文件）与极小源码独立开关 `adaptiveTinyCode`（默认关）。
  - `V1-FIX-03`：软预算 `evaluateCostGuard` 计入 `thinking` token。
  - `V1-FIX-04`：会话轮换采用 `max(invocations, num_turns)` 双计数。
  - `V1-FIX-05`：缓存命中率统一改为 `cached / (input + cached)` 并去掉 `Math.min(100, ...)`。
  - `V1-FIX-06`：`stream-parser.netUsage()` 按持久化水位线截取续接净增量，消除重复记账。
  - `V1-UX-01`：插件页一键场景改为单次 `POST /api/agy-mode/config`；累计用量加手动刷新与思考 token。
  - `V1-UX-02`：新增 `createSnapshotHub()` 合并面板与工具卡同会话轮询；工具卡头部新增「中止」按钮。
- **v1.0.2（2026-12-14，`npm test` 251）**：DSH 0.3.0-rc.1 兼容发布（该版本的预设对齐包袱已于 v1.1.0 移除）。
- **v1.0.3（2026-12-14，`npm test` 251 → 288）**：
  - `V1-REL-01`：`state-store` 新增 `gates` 持久化（重启恢复脏目录/未解决项/轮次/stalled/人工放行，刻意不存 `reviews` 与 `nudgedTurn`）。
  - `V1-REL-02`：`state-store` 升级为 `revision` + `writerId` 读-合并-写与加法 pending delta；Windows 改为退避重试 + 原位覆盖。
  - `V1-UX-03`：运行时在预检前发布 `repoPolicy` 摘要（trusted/degraded/invalid/disabled/absent），面板、快捷弹窗与自检同步可见。
  - `CHORE-02`：抽取零依赖共享叶子模块 `shared.js`。
  - `CHORE-01`（前一半）：抽取共享 `review-parser.js` 与 `scripts/sync-client-shared.mjs` 漂移守卫；后一半（`src/client/*` 拆分）结转至 `v1.3.0 ENG-01`。
  - `V1-TEST-01` ~ `03`：结转至 `v1.1.2 QA-01` ~ `QA-03`。

### 5.3 原 `ds_ROADMAP.md`（v1.0.3 审查基线）编号映射表

为便于检索历史审查编号，原 `ds_ROADMAP.md` 全部 19 项审查条目均已完整并入本规划，映射如下：

| 原编号 | 优先级 | 对应当前条目 | 目标版本 |
|---|---|---|---|
| P0-1 | P0 | `V1.1.1-FIX-01`（结构化评审 fail-closed） | v1.1.1 |
| P0-2 | P0 | `V1.1.1-FIX-02`（仓库配置防 `.gitignore` 绕过） | v1.1.1 |
| P0-3 | P0 | `V1.1.1-FIX-03`（失败调用改盘检测） | v1.1.1 |
| P0-4 | P0 | `V1.1.1-FIX-04`（`workdir` 与文件工具路径脏检测） | v1.1.1 |
| P0-5 | P0 | `V1.1.1-FIX-05`（止血）→ `REV-01`（分片完整解） | v1.1.1 / v1.4.0 |
| P1-1 | P1 | `V1.1.1-FIX-06`（按目录/epoch 收口、过期 pass 处理） | v1.1.1 |
| P1-2 | P1 | `V1.1.1-FIX-11`（读错误分类）→ `REL-01`（跨进程互斥锁） | v1.1.1 / v1.4.0 |
| P1-3 | P1 | `V1.1.1-FIX-07`（调用次数与软预算口径统一） | v1.1.1 |
| P1-4 | P1 | `V1.1.1-FIX-08`（客户端缓存与轮询生命周期修复） | v1.1.1 |
| P1-5 | P1 | `V1.1.1-FIX-09`（场景预设不重开已关档位） | v1.1.1 |
| P1-6 | P1 | `ECO-05`（v1.1.0 owner 闸门）→ `V1.1.1-FIX-10`（远程收尾与合规守卫） | v1.1.0 / v1.1.1 |
| P2-1 | P2 | `QA-04`（lockfile、CI 矩阵与 `config.js` 真实加载） | v1.1.2 |
| P2-2 | P2 | `REL-01`（多窗口运行态磁盘同步） | v1.4.0 |
| P2-3 | P2 | `REV-07`（Prompt 尾部预算与裁剪后增量对比） | v1.4.0 |
| P2-4 | P2 | `REV-07`（Git 引号/特殊路径 diff 保真） | v1.4.0 |
| P2-5 | P2 | `REV-08`（评审文本 `render → parse` 往返完整度） | v1.5.0 |
| P2-6 | P2 | `PERF-05`（编排快照轮询热路径降本） | v1.6.0 |
| P2-7 | P2 | `V1.1.1-FIX-11`（事件窗一致）→ `OBS-03`（重启历史保真） | v1.1.1 / v1.6.0 |
| P2-8 | P2 | `UX-05`（快捷配置弹窗与表单可访问性） | v1.5.0 |
| P2-9 | P2 | `UX-06`（配置接口反馈、未知 session 校验与来源收口） | v1.5.0 |
