# 验证基线

> 当前版本：`v1.8.0`（2026-12-30 发布）。逐版本历史验证记录见 [archive/verification-history.md](./archive/verification-history.md)。

## 当前自动化结果

| 检查 | v1.8.0 结果 |
|---|---|
| `npm test` | 788 项通过 / 0 失败 |
| `npm run test:coverage` | 95.89% 行 / 83.41% 分支 / 91.92% 函数（门槛 90 / 80 / 85） |
| `npm run check:client` | 通过（15 个模块） |
| `npm run check:patch` | 通过 |
| `npm run check:schema` | 通过 |
| `npm pack --dry-run` | 51 files，包含 `planner/dag.js` 与 `planner/dag-runtime.js` |

`test/` 按 `.gitignore` 保持本地未跟踪，不随包发布。以上为 v1.8.0 发布时记录；当前改动请重新运行上述命令更新本节。

## 测试覆盖范围

- **纯函数与共享模块**：评审判定、diff 裁剪与优先级、Git 路径解析、提示词预算、流式解析与 usage 净增量、`boundedSet` / `liveDescendants` / `findRepoRootSync`。
- **质量闸门**：按目录 / epoch 收口、并发改动判 stale、失败轮次与人工放行、跨重启恢复、派生闸门与持久化闸门一致性。
- **评审与安全**：结构化输出 fail-closed、真实 diff / 未跟踪 / 任务内提交收集、大改动自动转 repo、预检确认与最小环境、密钥脱敏与敏感文件省略、仓库策略可信判定与分层合并。
- **状态与编排**：读-合并-写跨实例合并、损坏自愈、Windows 重命名回退、编排记录与快照组装、HTTP 路由鉴权 / 同源 / 304 / SSE 生命周期、持久化历史保真。
- **客户端与工具卡**：快照通道与轮询 / SSE 回落、设置页与快捷弹窗、编排面板与 DAG 视图、Markdown 预览、桌面通知、无障碍与中英文案一致性。
- **Headless CLI 与契约**：输出格式（text / json / sarif / github）、退出码与认证合规拒绝、文档链接与包内容守卫、`cordis.patch.yml` 结构与导出契约。

## v1.8.0 验证摘要

- `ORC-01`：新增 DAG 拓扑 / 错误、计划字段、快照派生、成本比、分段过滤、并行调度 / 阻塞 / 预算、HTTP `start-dag` 共 11 项回归；客户端 DAG 面板渲染 1 项。
- `ENG-04`：旧导出 / 旧字段 / legacy preset 移除、迁移检测与一次性提示共 7 项回归，并更新既有契约测试。
- 静态与打包检查：`check:client`（15 modules）、`check:patch`、`check:schema`、`npm pack --dry-run` 全部通过。
- 验证边界：DAG 运行时通过模拟 `subagents` / `review` / 会话上下文单测验证，未在真实 DSH 桌面会话中派发真实模型子代理；DAG 状态保存在内存，重启后只能由结构化计划重新派生 ready 视图；成本比按串行基线计算，超过 1.2x 仅告警不阻断；v1.8.0 未真实运行 `scripts/smoke-dsh04`。

## 未验证与已知边界

- 真实 DSH 桌面宿主中的 v1.8.0 交互未逐项点击验证；自动化由 hooks shim、静态预览与单测覆盖。
- 除 `1.5.17` / `1.5.18` / `1.5.28` / `1.6.4` 之外 `agy` 版本上的行为未覆盖。
- 真实双机远程配对与反向代理下的非 owner Peer 鉴权仅由路由级单测守卫。
- Windows / Linux 实机运行与三平台 CI 首次触发尚未实测（本机仅验证 macOS arm64）。
- 并发 `agy` 调用是否共享提示词缓存仅有单次观察，未作为规律验证。

## 手动验证入口

- 插件页 Doctor：检测 `agy` 路径、版本、登录态、CLI 能力矩阵与安全合规水位；
- `npm run preview:ui`：生成本地静态界面预览，检查明暗主题与窄栏布局；
- `scripts/smoke-dsh04/`：隔离 `DSH_HOME` 的 DSH 版本兼容冒烟；
- `npm run release:check -- --notes notes.md`：发布前完整预检。
