# LeiBox 驱动的插件 UI / UX 重构说明

> 目标：在不引入构建链、不增加运行时 npm 依赖、不破坏现有 506 项回归的前提下，重构 `dsh-agy-mode` 的设置页、快捷配置弹窗与编排面板，显著减少“找设置、猜后果、逐条翻问题”的操作成本。

## 1. LeiBox 检索与取舍

2026-12-28 读取 <https://leibox.pantoria.cn> 的实时目录（129 个组件），按「长页面目录」「设置操作」「评审问题筛选」「运行状态」「低功耗按钮反馈」等用途检索。这个插件是单文件浏览器模块：`client.js` 只能 `require('react')` / `require('react-dom')`，不能相对导入别的包，也没有 Tailwind / GSAP / WebGL 构建步骤。因此逐个评估了候选，而不是整包塞入。

| LeiBox 组件 | 结果 | 原因 |
| --- | --- | --- |
| [Sailing Scroll Contents（帆船滚动目录）](https://leibox.pantoria.cn/docs/animations/sailing-toc) | **采纳交互模式** | 长设置页的粘性目录、滚动高亮与点击直达正对痛点；完整引擎约 201 KB 且带帆船装饰，与深蓝鲸 / 静默工作台 / 深潜终端三套主题都不合，也不适合单文件插件。本轮只在新写的 `SettingsNav` 中复用「粘性目录 + 滚动高亮 + 点击定位」模式，不复制其源码。设计参考：Emir Ayaz，<https://x.com/emirayaz/status/2113414926911881647/video/1>。 |
| [Tactile Push Button（立体按压按钮）](https://leibox.pantoria.cn/docs/animations/tactile-push-button) | **采纳按压反馈思路** | 主按钮与场景卡的「按下内缩 + 高光 / 阴影」反馈被吸收为 token 化的 CSS 变量（`--agy-emboss-highlight` / `--agy-emboss-shade`），保留现有胶囊 / 品牌蓝 / 三主题语汇；原组件是灰色拟物按钮且无独立许可证，未复制源码。原作者：少荃（抖音：宝龙体育优品小铺）。 |
| [Elastic Panel Resize（弹性面板缩放）](https://leibox.pantoria.cn/docs/animations/elastic-panel-resize) | 不接入 | 运行时生成自带固定空白面板与硬编码灰阶颜色，无法包裹宿主真实的右侧栏内容；侧栏宽度由 DSH 宿主管理，不是插件该接管的状态。 |
| [Reasoning Effort Slider（模型思考强度滑块）](https://leibox.pantoria.cn/docs/animations/reasoning-effort-slider) | 不接入 | 仅三档演示，依赖 GSAP、Radix Slider、Tailwind 等；插件实际支持 6 档 effort 且模型 id 可自由输入、还可带 `-high` 后缀，用三档滑块会丢功能。 |
| [Glass Toast / Glass Dialog 等 Liquid Glass 系列](https://leibox.pantoria.cn/docs/animations/liquid-glass-toast) | 不接入 | 需要 React 19、Tailwind v4、`@ui-sdk/*` 与 WebGL 渲染层，体积与视觉风格都不匹配；本插件已有更轻的 inline 保存反馈、确认条与焦点环。 |

简要说：**用了 LeiBox 的两种交互模式（长页目录导航、按压反馈），没有为了“用上组件”而引入重型运行时。** 这样做的性能与一致性收益高于整包嵌入。

## 2. 操作逻辑与体验改动

### 2.1 插件设置页（`SettingsCard` / `SettingsNav`）

- **吸顶设置导航**：状态概览 / 模型与场景 / 协同行为 / 评审与安全 / 诊断五个入口。点击会展开对应分组并滚动到位；`IntersectionObserver` 让当前分组随滚动高亮；`aria-current="step"` 暴露当前位置。
- **展开全部 / 收起全部**：一键切换五组折叠状态，并继续写入原有 `dsh-agy-mode:settings-fold:v1`。
- **自动保存状态**：导航右侧实时显示「已自动保存 / 正在保存… / N 项保存失败」，不用翻到具体字段找反馈；失败态使用危险色点。
- **概览可操作**：状态磁贴下增加「运行自检」「刷新用量」；从概览运行自检后自动展开诊断并滚动到结果，少一次寻找。
- **场景卡片升级**：原三枚极小胶囊改为三张路线预览卡，直接展示规划 / 快问 / 审核的模型与强度；当前已保存路线匹配某个场景时自动显示选中光环与对勾。点击仍然一次写入三档 `model` / `effort`，绝不偷偷改 `enabled` 开关（保留 `V1.1.1-FIX-09` 语义）。
- **Hero 色带**：加深标题层级与品牌色装饰，设置页不再是“白卡片里套一长列灰框”。

### 2.2 快捷配置弹窗（`QuickConfigDialogHost`）

- **键盘优先**：`Ctrl/⌘ + Enter` 直接保存；`Tab` / `Shift+Tab` 在弹窗内循环，不再逃到遮罩后的宿主控件；打开时焦点进入弹窗，关闭后归还触发元素；`Esc` 的未保存确认逻辑保持不变。
- **草稿控制**：未保存时显示精确改动数量（如「2 项改动」）与「还原更改」按钮，一键回到弹窗打开时的基线，不写任何请求。
- **差异行可点击**：保存预览里的每条路线变更都是按钮，点击后滚动并聚焦对应档位的模型输入框，避免在长表单里手动寻找。
- **保存按钮**：可访问名称仍是「保存」，增加快捷键提示与 `aria-keyshortcuts`；窄屏自动隐藏文字提示。

### 2.3 编排面板（`OrchestrationPanelView` / `ReviewSection`）

- **评审搜索**：按文件名、问题描述、修复建议、行号与严重度即时过滤当前轮次，不发起任何请求。
- **严重度筛选**：在原有「全部 / 新增 / 仍存在」演进筛选之外，按实际出现的 blocker / major / minor / nit 分级计数与筛选，两类筛选可叠加。
- **清除与计数**：任一筛选激活时显示「显示 X / Y 项」与一键清除；没有结果时继续显示空结果提示。
- **复制当前结果**：复制经过当前全部筛选后的 findings，适合把未解决项发给执行方；原单条 finding 的复制与修复建议行为不变。
- **过程页「仅看异常」**：只保留运行中 / 失败的调用与激活 / 出错的步骤；无异常时明确说明，不再留空白列表。
- **配置页引导**：新增「本任务生效配置」卡片与主按钮「打开快捷配置」；仍可点击任一席位或预算卡片进入快捷配置。
- **关闭但保留历史时**：提示条新增「打开快捷配置」按钮，直接回到重新开启协同的入口。
- **摘要复制**：页脚新增「复制任务摘要」，包含模式、运行 / 闸门、用量、待办进度与最新评审摘要；页脚仍不显示用量或成本文本，避免窄栏拥挤。

### 2.4 三套主题兼容

- 新增的五个 token（`--agy-hero-surface`、`--agy-nav-surface`、`--agy-fs-hero`、`--agy-emboss-highlight`、`--agy-emboss-shade`）分别写入默认 `:root` 与 Quiet Desk / Deep Current 的主题 token 块。
- 新组件规则全部只消费 `--agy-*` token；不写宿主选择器、不写裸色值 / 裸圆角 / 裸字体尺寸 / 裸渐变，`ui-deep-blue-whale.test.js`、`ui-polish-v15.test.js`、`ui-themes.test.js` 的守卫继续通过。
- Quiet Desk 下导航、场景卡、筛选条保持纸面 / 衬线 / 靛蓝体系；Deep Current 下保持方角、无阴影、冷青等宽数据体系。

## 3. 代码与预览位置

| 位置 | 说明 |
| --- | --- |
| `client.js` · `SettingsNav` / `SETTINGS_SECTIONS` | 粘性目录、状态与展开 / 收起全部 |
| `client.js` · `SettingsCard` | 滚动监听、点击定位、场景卡片与概览快捷动作 |
| `client.js` · `QuickConfigDialogHost` | 草稿计数 / 还原、快捷键、焦点闭环、差异行跳转 |
| `client.js` · `ReviewSection` / `OrchestrationPanelView` | 搜索、严重度、复制、异常过滤、配置 / 历史 CTA、摘要复制 |
| `client.js` · `GLOBAL_STYLE` | 新 token 与追加在末尾的 UX 规则（不重写既有规则） |
| `scripts/ui-preview.mjs` | 静态预览同步了新的导航、场景卡片、搜索条、过程筛选、配置引导与摘要按钮 |
| `test/client-bundle.test.js` · `UX-17 settings` | 目录、状态、展开 / 收起、场景匹配测试 |
| `test/quick-dialog-v122.test.js` · `UX-17 quick dialog` | 草稿计数 / 还原、焦点闭环、`Ctrl+Enter` 保存测试 |
| `test/panel-v121.test.js` · `UX-17 review tools` / `panel actions` | 搜索 / 分级 / 复制 / 过滤 / CTA / 摘要复制测试 |
| `test/ui-density-v124.test.js` | 紧凑密度作用域与场景卡双层结构的样式守卫 |

## 4. 验证与边界

- `npm test`：全量通过（初轮新增 4 个用例；v1.2.4 修订再加 2 个，共 512 项）。
- `npm run check:client`、`npm run check:patch`：保持通过。
- 静态预览用本机 Chrome（Playwright Core）检查 1440×1000 桌面、380 / 320 / 280 侧栏宽度、浅色 / 宿主暗色与三套主题；未发现横向溢出或 JS 运行时错误。
- 未在真实 DSH 用户 profile 中安装 / 重启验证；吸顶目录受宿主滚动容器与顶部栏高度影响，真实宿主里若出现遮挡，可在宿主页面上微调 `.agy-settings-nav` 的 `top` 值，不需要动结构。

## 5. 署名

- Sailing Scroll Contents：LeiBox 组件，设计参考 Emir Ayaz；本轮参考其滚动目录交互，源码未复制。
- Tactile Push Button：LeiBox 社区投稿，作者少荃；本轮参考其按压反馈思路，CSS 由本项目按 token 体系重写，源码未复制。
- 预览与目录来源：<https://leibox.pantoria.cn>。

## 6. v1.2.4 修订：缩小一档与场景卡布局修复

### 6.1 真实宿主截图问题的根因

Quiet Desk 与 Deep Current 的末尾主题规则用 `:root:is([data-agy-theme="quiet-desk"],[data-agy-theme="deep-current"]) .agy-btn-sm{height:40px;padding:0 var(--agy-space-3);font-size:var(--agy-fs-base)}`（以及 `.agy-btn` 44px、输入框 / 下拉框 44px）覆盖控件尺寸，特异性为 `0,3,0`。场景卡初始规则 `.agy-scene-presets .agy-preset-chip` 只有 `0,2,0`，虽然写了 `height:auto` 仍被压成 40px；窄容器查询又把 `min-height:148px` 降为 0，于是三档路线 `.agy-preset-routes` 溢出按钮并与下一张卡、“读取于…”文字重叠。Chrome 静态预览默认使用深蓝鲸主题，没有触发这两条高特异性主题规则，因此预览当时看起来正常。

### 6.2 修复方式

- **结构解耦**：场景卡改为语义化 `article.agy-preset-card`，可选标题只放在内部 `button.agy-preset-chip` 中，三档路线预览 `.agy-preset-routes` 成为按钮的兄弟节点、卡片自身的内容；即使宿主或主题限制按钮高度，路线也处于正常文档流，不可能溢出或重叠。
- **整卡可点**：标题按钮不再借用 `agy-btn` / `agy-btn-sm` 等定高按钮类，改用 `::before` 透明覆盖层铺满整张卡片；点击任意区域都触发按钮，焦点环落在卡片上（`:has(:focus-visible)`），路线通过 `aria-describedby` 与按钮关联。
- **高度兜底**：标题按钮显式声明 `height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important` 与内边距 `!important`，保证卡头内容完整；外层卡片按内容自然撑高。
- **窄容器路线排版**：`@container agy-settings (max-width: 640px)` 下卡片单列，路线预览改为三列（规划 / 快问 / 审核各一列），一屏内同时看到三档路线且不增加纵向高度；对不支持容器查询的旧内核，额外提供 `@supports not (container-type: inline-size)` + `@media (max-width: 640px)` 的单列 / 三列回退。
- **紧凑密度作用域**：在样式末尾追加 `.agy-card,.agy-overlay,.agy-pill,.agy-orch-pill,.agy-orch,.agy-orch-status,.agy-tool,.agy-orch-settings,.agy-orch-tab-chip{…}`，把插件作用域内的间距缩到 3/6/9/12/15/18px、字号缩到 10/10/11/12/13/14/16px、hero 字号缩到 `clamp(19px,2vw,22px)`、卡片内边距缩到 `clamp(14px,2vw,18px)`；输入框 30px、普通按钮 28px、小按钮 25px、胶囊 26px、快捷弹窗宽度 620px，编排面板内边距与 gap 同步收紧。
- **覆盖主题固定尺寸**：追加与主题规则同等特异性的紧凑覆盖，把 Quiet Desk / Deep Current 的 `.agy-btn` / `.agy-btn-md`（44px）、`.agy-btn-sm`（40px）、`.agy-input` / `.agy-select`（44px）与 textarea 行高压回 28 / 25 / 30px；三套主题的配色、字体族、圆角、阴影 token 不变。
- **可读性保留**：基础正文 12px、表单标签 12px、按钮 11px、元信息 10px；点击目标保持 25–30px 桌面密度，并保留原有 `focus-visible` 焦点环与键盘操作。

### 6.3 验证补充

- Chrome 预览默认主题与 Quiet Desk 主题下分别检查 1024 / 600 / 430 / 360px：三张场景卡内容全部在卡片边界内，卡头底边不越过路线区顶边，无横向页面溢出。
- 额外注入 `button{height:30px!important;overflow:hidden!important}` 模拟宿主全局按钮规则，场景卡路线仍完整显示，不产生重叠。
- 新增 `test/ui-density-v124.test.js` 两项守卫：紧凑作用域与关键尺寸覆盖存在且不带裸色 / 裸渐变；场景卡外层结构与按钮内 `height:auto!important` 保留；`UX-17 settings` 断言路线列表不再是按钮的子节点。
