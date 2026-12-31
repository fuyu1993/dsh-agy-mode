# 验证基线

> 当前版本：`v1.8.0`（2026-12-30 发布）。逐版本历史验证记录见 [archive/verification-history.md](./archive/verification-history.md)。
>
> 当前分支已移除 DAG 编排与 Headless CLI/CI；下表为 v1.8.0 发布时基线，移除后的完整测试基线待本地 `test/` 环境重新生成。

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
- **客户端与工具卡**：快照通道与轮询 / SSE 回落、设置页与快捷弹窗、编排面板、Markdown 预览、桌面通知、无障碍与中英文案一致性。
- **契约与包内容**：文档链接、包内容、`cordis.patch.yml` 结构与导出、repo-config schema 守卫。

## 当前分支变更（未发布）

- 移除 DAG 编排：删除 `planner/dag.js`、`planner/dag-runtime.js`，清理结构化计划 `dependsOn` / `files`、分段评审、集成评审、成本比与面板 DAG 视图。
- 移除 Headless CLI/CI：删除 `bin/dsh-agy`、`headless-review.js`，清理 npm `bin` / `exports` / `files` 与相关文档说明。
- 静态检查：`npm run check:client`、`check:patch`、`check:schema` 通过。
- 待补：在包含 `test/` 的本地环境运行 `npm test` 与 `npm run test:coverage`，并更新本文件的测试基线。

## 未验证与已知边界

- 真实 DSH 桌面宿主中的界面交互未逐项点击验证；自动化由 hooks shim、静态预览与单测覆盖。
- 除 `1.5.17` / `1.5.18` / `1.5.28` / `1.6.4` 之外 `agy` 版本上的行为未覆盖。
- 真实双机远程配对与反向代理下的非 owner Peer 鉴权仅由路由级单测守卫。
- Windows / Linux 实机运行与三平台 CI 首次触发尚未实测（本机仅验证 macOS arm64）。
- 并发 `agy` 调用是否共享提示词缓存仅有单次观察，未作为规律验证。

## 手动验证入口

- 插件页 Doctor：检测 `agy` 路径、版本、登录态、CLI 能力矩阵与安全合规水位；
- `npm run preview:ui`：生成本地静态界面预览，检查明暗主题与窄栏布局；
- `scripts/smoke-dsh04/`：隔离 `DSH_HOME` 的 DSH 版本兼容冒烟；
- `npm run release:check -- --notes notes.md`：发布前完整预检。
