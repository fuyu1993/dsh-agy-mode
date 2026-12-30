# LeiBox 驱动的插件 UI / UX 重构说明

> 目标：在不引入构建链、不增加运行时 npm 依赖、不破坏现有 538 项回归的前提下，重构 `dsh-agy-mode` 的设置页、快捷配置弹窗与编排面板，显著减少“找设置、猜后果、逐条翻问题”的操作成本。

## 1. LeiBox 检索与取舍

2026-12-28 读取 <https://leibox.pantoria.cn> 的实时目录（129 个组件），按「长页面目录」「设置操作」「评审问题筛选」「运行状态」「低功耗按钮反馈」等用途检索。这个插件是单文件浏览器模块：`client.js` 只能 `require('react')` / `require('react-dom')`，不能相对导入别的包，也没有 Tailwind / GSAP / WebGL 构建步骤。因此逐个评估了候选，而不是整包塞入。

| LeiBox 组件 | 结果 | 原因 |
| --- | --- | --- |
| [Sailing Scroll Contents（帆船滚动目录）](https://leibox.pantoria.cn/docs/animations/sailing-toc) | **采纳交互模式** | 长设置页的粘性目录、滚动高亮与点击直达正对痛点；完整引擎约 201 KB 且带帆船装饰，与深蓝鲸视觉不合，也不适合单文件插件。本轮只在新写的 `SettingsNav` 中复用「粘性目录 + 滚动高亮 + 点击定位」模式，不复制其源码。设计参考：Emir Ayaz，<https://x.com/emirayaz/status/2113414926911881647/video/1>。 |
| [Tactile Push Button（立体按压按钮）](https://leibox.pantoria.cn/docs/animations/tactile-push-button) | **采纳按压反馈思路** | 主按钮与场景卡的「按下内缩 + 高光 / 阴影」反馈被吸收为 token 化的 CSS 变量（`--agy-emboss-highlight` / `--agy-emboss-shade`），保留现有胶囊 / 宿主主操作色 / 克制蓝强调语汇；原组件是灰色拟物按钮且无独立许可证，未复制源码。原作者：少荃（抖音：宝龙体育优品小铺）。 |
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

### 2.4 单一视觉与宿主明暗兼容

- 新增的五个 token（`--agy-hero-surface`、`--agy-nav-surface`、`--agy-fs-hero`、`--agy-emboss-highlight`、`--agy-emboss-shade`）只写入唯一的 `:root` token 块，自适应值以 `light-dark()` 同时给出浅色 / 深色两套结果。
- 新组件规则全部只消费 `--agy-*` token；不写宿主选择器、不写裸色值 / 裸圆角 / 裸字体尺寸 / 裸渐变，`ui-deep-blue-whale.test.js`、`ui-appearance.test.js` 与 `ui-polish-v15.test.js` 的守卫持续通过。
- 界面只保留深蓝鲸一套视觉，不提供主题选择、主题存储或主题根属性；导航、场景卡、筛选条随宿主 `color-scheme` 一起在浅色与「深蓝鲸 · 夜」之间切换。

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

- `npm test`：全量通过；当前共 509 项。`ui-appearance.test.js` 守卫单一视觉与宿主明暗适配，新增设置页目录点击定位的滚动计算回归。
- `npm run check:client`、`npm run check:patch`：保持通过。
- 静态预览用本机 Chrome（Playwright Core）检查 1440×1000 桌面、380 / 320 / 280 侧栏宽度与宿主浅色 / 深色模拟；未发现横向溢出或 JS 运行时错误。
- 未在真实 DSH 用户 profile 中安装 / 重启验证；吸顶目录受宿主滚动容器与顶部栏高度影响，真实宿主里若出现遮挡，可在宿主页面上微调 `.agy-settings-nav` 的 `top` 值，不需要动结构。

## 5. 署名

- Sailing Scroll Contents：LeiBox 组件，设计参考 Emir Ayaz；本轮参考其滚动目录交互，源码未复制。
- Tactile Push Button：LeiBox 社区投稿，作者少荃；本轮参考其按压反馈思路，CSS 由本项目按 token 体系重写，源码未复制。
- 预览与目录来源：<https://leibox.pantoria.cn>。

## 6. v1.2.4 修订：缩小一档与场景卡布局修复

### 6.1 真实宿主截图问题的根因

在当时的临时多主题实现里，末端的主题规则会把按钮 / 输入框高度覆盖为 40 / 44px，特异性高于场景卡标题按钮，导致路线预览被压进按钮。该多主题实现现已整体移除；下面保留场景卡结构解耦与紧凑密度的原因，避免回归。

### 6.2 修复方式

- **结构解耦**：场景卡改为语义化 `article.agy-preset-card`，可选标题只放在内部 `button.agy-preset-chip` 中，三档路线预览 `.agy-preset-routes` 成为按钮的兄弟节点、卡片自身的内容；即使宿主或主题限制按钮高度，路线也处于正常文档流，不可能溢出或重叠。
- **整卡可点**：标题按钮不再借用 `agy-btn` / `agy-btn-sm` 等定高按钮类，改用 `::before` 透明覆盖层铺满整张卡片；点击任意区域都触发按钮，焦点环落在卡片上（`:has(:focus-visible)`），路线通过 `aria-describedby` 与按钮关联。
- **高度兜底**：标题按钮显式声明 `height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important` 与内边距 `!important`，保证卡头内容完整；外层卡片按内容自然撑高。
- **窄容器路线排版**：`@container agy-settings (max-width: 640px)` 下卡片单列，路线预览改为三列（规划 / 快问 / 审核各一列），一屏内同时看到三档路线且不增加纵向高度；对不支持容器查询的旧内核，额外提供 `@supports not (container-type: inline-size)` + `@media (max-width: 640px)` 的单列 / 三列回退。
- **紧凑密度作用域**：在样式末尾追加 `.agy-card,.agy-overlay,.agy-pill,.agy-orch-pill,.agy-orch,.agy-orch-status,.agy-tool,.agy-orch-settings,.agy-orch-tab-chip{…}`，把插件作用域内的间距缩到 3/6/9/12/15/18px、字号缩到 10/10/11/12/13/14/16px、hero 字号缩到 `clamp(19px,2vw,22px)`、卡片内边距缩到 `clamp(14px,2vw,18px)`；输入框 30px、普通按钮 28px、小按钮 25px、胶囊 26px、快捷弹窗宽度 620px，编排面板内边距与 gap 同步收紧。
- **移除主题覆盖**：多主题入口、主题 token 块及其高特异性尺寸覆盖已全部删除；紧凑密度规则直接落在插件自身的选择器上，配色、字体族、圆角、阴影 token 不变。
- **可读性保留**：基础正文 12px、表单标签 12px、按钮 11px、元信息 10px；点击目标保持 25–30px 桌面密度，并保留原有 `focus-visible` 焦点环与键盘操作。

### 6.3 验证补充

- Chrome 预览在宿主浅色与深色模拟下分别检查 1024 / 600 / 430 / 360px：三张场景卡内容全部在卡片边界内，卡头底边不越过路线区顶边，无横向页面溢出。
- 额外注入 `button{height:30px!important;overflow:hidden!important}` 模拟宿主全局按钮规则，场景卡路线仍完整显示，不产生重叠。
- 新增 `test/ui-density-v124.test.js` 两项守卫：紧凑作用域与关键尺寸覆盖存在且不带裸色 / 裸渐变；场景卡外层结构与按钮内 `height:auto!important` 保留；`UX-17 settings` 断言路线列表不再是按钮的子节点。

## 7. v1.2.6 修订：轻浮层、窄栏叠放、微流光与控件精修

### 7.1 本轮 LeiBox 检索与取舍（2026-12-28）

再次读取 <https://leibox.pantoria.cn> 实时目录，针对「标题栏状态轻浮层」「窄侧栏多标签元信息」「运行态边框反馈」三项补充检索，并遵守单文件、零新增运行时依赖与 `--agy-*` token 边界：

| LeiBox 组件 | 结果 | 原因 / 署名 |
| --- | --- | --- |
| [Avatar Status Picker（状态选择轻浮层）](https://leibox.pantoria.cn/docs/animations/status-picker) | **采纳交互模式** | 胶囊点击后先展开轻浮层，状态图例、总开关、场景切换与底部快捷入口分层收纳，支持方向键、Home / End、Esc 与外部点击关闭；仅复刻轻浮层与键盘交互，不复制素材或源码。设计参考：Nitish Khagwal。 |
| [Stacked Metadata Tags（叠放元数据标签）](https://leibox.pantoria.cn/docs/animations/stacked-metadata) | **采纳交互模式** | 280–360px 窄编排侧栏下，席位 / 调用 / 评审标签默认向左叠放，把宽度让给标题、文件名与正文；悬停、键盘聚焦或轻触平滑展开，Esc 收起；宽栏保持平铺。仅复刻排版与展开交互，不复制源码。设计参考：Gabriel。 |
| [Border Beam（边框流光）](https://leibox.pantoria.cn/docs/animations/border-beam) | **采纳视觉模式** | 编排活动条与执行中席位使用纯 CSS `conic-gradient` + `mask` 的克制宿主蓝微流光描边；token 化后放入唯一 `:root` token 块，不引入 `border-beam` / `@base-ui/react` / `lucide-react`。上游参考：Jakub Antalik / Libraries.dev（MIT）。 |
| [Galaxy Effort Slider](https://leibox.pantoria.cn/docs/animations/galaxy-effort-slider) | 不接入 | 脑形粒子过重且依赖 3D / GSAP 运行时，与深蓝鲸克制风格及 6 档 effort 语义不合。 |
| [Dot Status](https://leibox.pantoria.cn/docs/animations/dot-status) | 不接入 | emoji 图集许可与气质不符，已有状态圆点 / 图例足够表达三色语义。 |
| [Fluid Tooltip](https://leibox.pantoria.cn/docs/animations/fluid-tooltip) | 不接入 | 依赖 `gsap`，标题栏与编排面板已有原生 title / aria-label 组合。 |

### 7.2 实现范围

- **UI-28 胶囊轻浮层**：`QuickConfigPill` 开启态点击先打开 280px 轻浮层（`role="dialog"`）：三色状态图例（会话覆盖 / 运行中 / 闸门待处理）、本会话协同开关（`role="switch"`，关闭即收起浮层）、三场景切换（复用 `sceneTierPayload`，只写模型 / 强度，不重开已关闭档位）、「完整快捷配置…」与「打开编排面板」直达；支持方向键 / Home / End 遍历、Esc 关闭并归还焦点、外部点击关闭，并在浏览器提供几何信息时按视口左右边界 clamp，避免首页 hero 与会话 header 边缘溢出。关闭态胶囊仍是一键开启的灰态按钮，开启成功后显示 1.5s 内联「已开启」反馈；轻浮层只被动读取共享快照通道，不新增轮询。
- **UI-29 窄栏叠放与吸顶收缩**：新增 `MetaStack` 与席位元数据叠放组，窄容器 `@container agy-orch (max-width: 360px)` 下通过负向 margin 让标签叠放，hover / focus / 点击展开，Esc 收起；评审「演进 + 严重度」筛选合并进可横向滚动的 `.agy-orch-filterbar`，搜索框内嵌清除按钮并隐藏原生 search 取消控件；编排根节点监听自身 `scrollTop > 36`，吸顶头切换为「运行点 + 闸门胶囊 + 3 页签」单行模式；`StepRow` 最终采用卡片内编号单行列表：显示序号与 `agy` / `DSH` 中性胶囊角色徽章，摘要与错误详情单行省略，整行可点击 / 键盘展开完整详情。
- **UI-30 微流光与控件精修**：聊天流运行中工具卡与审核结果卡共用同一套普通卡片样式，仅保留小绿点闪动，`思考中` 保留在 meta 行，活动 / 步骤行在卡片下方独立显示（不覆盖步骤数）；共享 `ModelCombobox` 候选项列表通过 portal 挂到最近 `aria-modal` 容器或 body，并以 fixed 几何悬浮（不占文档流），纯函数 `modelListPosition` 负责视口 clamp、bottom 锚定上翻与可用高度上限，列表可接住滚动条焦点并在输入行滚出视口时关闭；编排活动条与 live 席位使用 token 化微流光 `--agy-beam` / `--agy-beam-mask`，`prefers-reduced-motion` 与 `forced-colors` 下退回静态描边；高频开关升级为原生 checkbox + `role="switch"` 的深蓝鲸胶囊拨动样式（保留既有 id、`data-agy-field` 与 `onChange` 契约）；设置分组与编排小节增加 `grid-template-rows: 0fr → 1fr` 展开动画（折叠时不渲染 body，保持原 DOM / 测试语义）；作用域分段与三页签补滑动高亮指示器；宽容器下思考强度升级为「默认 + 6 档」胶囊分段条，窄容器自动回退原生 `<select>`，并与 UI-25 的模型后缀锁定态联动。
- **UI-31 预览与基线**：`scripts/ui-preview.mjs` 同步覆盖 v1.2.5 ~ v1.2.6 的新形态（轻浮层、共享 Combobox、后缀锁定、拆组策略卡、胶囊开关、6 档强度条、折叠已解决卡、修复建议、用量条、窄栏叠放、步骤卡片单行列表、运行中工具卡、紧凑吸顶头与手风琴容器），并新增 `test/ui-v126.test.js` 守卫预览与本文档。
- **步骤区卡片化与单行详情**：步骤区保留标准卡片画框；每行依次显示序号、中性等宽胶囊角色徽章（`agy` / `DSH`）、工具名、单行省略摘要（失败错误详情以语义色内联）、耗时与状态图标（参考 agy 调用：完成绿色 `✓`、失败红色 `✗`、运行中蓝色 `◌`、已取消 `–`）；整行可点击或按 Enter / Space 展开完整详情面板，失败与普通步骤行为一致。
- **调用轨迹同款单行列表**：`agy` 调用区与步骤区对齐：每行依次显示序号、层级胶囊徽章（规划 / 审核 / 快问）、模型与强度、token 用量（输入、命中缓存、输出、思考单行内联并以 `·` 分隔，缓存命中绿色高亮，完整文本保留在 title）、耗时与调用行同款状态图标；行间以 `1px` 细线分隔，模型或用量的超出部分单行省略；仅失败调用可点击或按 Enter / Space 展开 `.agy-orch-call-detail`，只展示 CLI 错误信息。

### 7.3 验证与边界

- `npm test`：全量通过（v1.2.6 新增 `test/ui-v126.test.js` 的样式 / 预览 / 文档守卫，并扩充胶囊、编排、设置与弹窗回归）。
- `npm run check:client`、`npm run check:patch`：通过。
- 本机 Google Chrome headless 对生成预览做明暗双态 × 280 / 320 / 380 / 1024px 检查：三张编排面板无横向溢出，页面 `scrollWidth == clientWidth`，无控制台错误或未处理异常；完整记录见 [验证归档](./archive/verification-history.md)。
- **未覆盖**：未在真实 DSH 桌面宿主里逐项点击轻浮层 / 开关 / 分段条与宿主窄侧栏，真实宿主截图与明暗切换瞬间仍留待发布前真机复核；本轮以 hooks shim 渲染交互回归、真实样式表静态预览与全量自动化作为替代。

### 7.4 署名补充

- Avatar Status Picker：LeiBox 组件，设计参考 Nitish Khagwal；本轮只吸收轻浮层展开与键盘方向键交互，未复制素材 / 源码。
- Stacked Metadata Tags：LeiBox 组件，设计参考 Gabriel；本轮只吸收窄行标签叠放 / 展开收起交互，未复制源码。
- Border Beam：LeiBox 组件，上游参考 Jakub Antalik / Libraries.dev（MIT）；本项目用 `--agy-*` token 与纯 CSS mask 重写，不引入上游依赖。
- 检索来源：<https://leibox.pantoria.cn>。
