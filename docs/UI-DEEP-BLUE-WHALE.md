# 深蓝鲸（Deep Blue Whale）UI 设计规范与重构说明

> 适用范围：`dsh-agy-mode` 插件的全部浏览器界面 —— 插件设置页、首页 / 标题栏胶囊、编排入口、快捷配置弹窗、右侧栏编排面板（结论 / 过程 / 配置）、对话内 `agy_consult` / `agy_review` 工具卡，以及共享状态视图。
>
> 参考来源：
> - `/Users/fuyu/Downloads/deepseek-plugin-styles/11-深蓝鲸-提示词.md`（主规范：配色、字体、圆角、阴影、间距、组件与禁忌）
> - `/Users/fuyu/Downloads/deepseek-plugin-styles/11-深蓝鲸.html`（同一规范的视觉稿，`data-theme="deepseek"` 变量块）
> - <https://leibox.pantoria.cn/>（参考站的视觉气质：粗体大标题、胶囊按钮、克制留白、干净的卡片与轻微悬浮反馈）

## 1. 风格提炼

「深蓝鲸」是 DeepSeek 品牌气质的通透界面：**中性灰白底、纯白卡片、近黑 / 近白主操作、克制的宿主蓝色状态强调、柔和圆角、胶囊按钮与中性投影**，干净、友好、有 AI 助手在场感。配色于 2026-12-28 对齐宿主 DSH 原生色板（`design-platform.css` 的 `body` / `body[data-ds-dark-theme]` token），不再使用高饱和的蓝紫渐变与蓝色表面。

从参考站 LeiBox 吸收的部分：标题的粗字重与紧字距（`700 / -0.03em`）、胶囊形主操作按钮、清晰的版面层级与留白、卡片悬浮时的轻微抬升反馈；不照搬其暗色主视觉与霓虹特效，整体仍保持冷白通透。

这是插件唯一的视觉体系：不提供主题选择，不保存主题偏好，也不写入 `data-agy-theme` 等根属性。浅色与深色只由宿主的 `color-scheme` 驱动。

### 1.1 配色

| 角色 | 浅色（深蓝鲸） | 深色（深蓝鲸 · 夜） | 说明 |
| --- | --- | --- | --- |
| 页面 / 次级底 | `#f5f6f7` | `#151517` | 编排面板、设置卡片外框的底色（宿主 module / base） |
| 次级填充 | `#ebeef2` | `#2c2c2e` | 选中、轨道、弱强调与 hover（宿主 ghost-active / layer-2） |
| 表面 | `#ffffff` | `#232324` | 卡片、输入框、弹窗、工具卡（宿主 layer-1） |
| 主文字 | `#0f1115` | `#f9fafb` | 标题与正文（宿主 label-primary） |
| 次文字 | `#43454a` | `#cfd3d6` | 描述、元信息（宿主 neutral-750 / label-secondary） |
| 强次文字 | `#353638` | `#e1e5ee` | 行标签、关键补充（宿主 neutral-800 / 200） |
| 弱文字 | `#61666b` | `#adb2b8` | 提示、标签（宿主 label-secondary / label-tertiary，浅色仍保证 AA） |
| 分割线 | `rgba(0,0,0,.14)` | `rgba(255,255,255,.16)` | 输入框、按钮描边（宿主 border-l3） |
| 浅分割线 | `rgba(0,0,0,.08)` | `rgba(255,255,255,.10)` | 卡片描边、分隔 |
| 强分割线 | `rgba(0,0,0,.22)` | `rgba(255,255,255,.24)` | 悬停描边 |
| 主强调（文字 / 图标） | `#4868b2` | `#7aaaff` | 链接、选中文字、关键数值；采用宿主 deepseek-600 / deepseek-400，浅色对白底 ≥ 5.3:1 |
| 强调装饰 | `#4176e6` | `#7aaaff` | 圆点、状态指示与焦点环（宿主 state-business-primary） |
| 主按钮填充 | `#0f1115` | `#f9fafb` | 与 `--agy-on-brand` 对比 18.9:1 / 18.1:1（宿主 button-primary-fill） |
| 主按钮悬停 | `#43454a` | `#ebeef2` | 宿主 button-primary-hover |
| 主操作渐变 | `#0f1115 → #43454a` | `#f9fafb → #ebeef2` | 只用于图标、主按钮、序号、进度条，不再使用蓝紫渐变 |
| 选中柔底 | `#ebeef2` | `#2c2c2e` | 选中页签、胶囊、场景卡、徽标 |
| 成功 | 前景 `#15803d` / 底 `#e6faed` | `#4ed17e` / `#233c2c` | 通过、已启用、干净闸门（宿主 green-400 / green-900，浅色前景加深保 AA） |
| 警告 | 前景 `#9a5b00` / 底 `#fef5e7` | `#f7ad31` / `#27241f` | 提醒、待审核、超软上限（宿主 amber 与浅色底） |
| 危险 | 前景 `#c62727` / 底 `#fee2e2` | `#f25a5a` / `#3a1d1d` | 未通过、报错、阻断项（宿主 red-400 / red-100） |

- 主操作（按钮、Hero / 弹窗图标、序号、进度条）使用宿主式近黑 / 近白中性填充；蓝色只用于链接、选中态文字、关键数值与焦点，不再铺大面积蓝色表面或紫色渐变。
- 成功 / 警告 / 危险只用于状态、表单反馈与提示条。
- 浅色优先取宿主原生色值，深色取宿主 `body[data-ds-dark-theme]` 对应层级；为保证正文与状态文字在两种宿主配色下均通过 AA，少量前景色沿用宿主色相并小幅加深（`--agy-brand` 浅色取 deepseek-600 而非 4.2:1 的链接蓝）。全部颜色集中在 `GLOBAL_STYLE` 顶部唯一的 `:root` token 块内，token 块之外不允许出现裸十六进制色、`rgb()/rgba()` 或宿主别名。

### 1.2 字体与排版

| 用途 | Token | 值 |
| --- | --- | --- |
| 标题字体 | `--agy-font-display` | `"Avenir Next","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif` |
| 正文字体 | `--agy-font-sans` | `"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif` |
| 等宽字体 | `--agy-mono` | `"SF Mono","Menlo","Monaco","Consolas","Liberation Mono",monospace` |
| 字号阶梯 | `--agy-fs-2xs` … `--agy-fs-xl` | `10 / 11 / 12 / 13 / 14 / 16 / 20px` |
| 标题 | `.agy-title` / `.agy-quick-title` | `700`，字距 `-0.03em`，行高 `1.3` |
| 分组标题 | `.agy-group-title` | `700`，字距 `-0.02em`，行高 `24px` |
| 眉标 / 英文副标题 | `.agy-eyebrow` | 等宽大写，`10px`，字距 `0.12em`，品牌蓝 |
| 统计数值 | `.agy-metric-value` | 品牌蓝、`700`、紧字距、`tabular-nums` |
| 正文 | `.agy-desc` / 对话框正文 | 行高 `1.65` / `1.6` |

### 1.3 圆角、边框、阴影与间距

| 项 | Token / 值 |
| --- | --- |
| 圆角 | `--agy-radius-xs/sm = 8px`，`--agy-radius-md = 12px`，`--agy-radius-lg = 18px`，`--agy-radius-pill = 999px` |
| 语义圆角 | 按钮 `--agy-radius-btn = pill`；输入框 `--agy-radius-input = md`；卡片 `--agy-radius-card = md`；画框 / 面板 / 弹窗 `--agy-radius-panel = lg` |
| 画框阴影 | `0 1px 2px var(--agy-shadow-xs), 0 20px 50px var(--agy-shadow-tint)`（浅色对应 `rgba(15,17,21,.06)` 中性柔影，宿主 elevation 风格） |
| 卡片阴影 | `0 2px 8px var(--agy-shadow-tint)` |
| 悬停 / 主按钮 | `0 8px 18px var(--agy-shadow-brand)`；悬停加 `--agy-shadow-hover` 并上移 1px |
| 弹窗 / Toast | `0 24px 64px var(--agy-shadow-pop)` |
| 间距阶梯 | `--agy-space-1..6 = 4 / 8 / 12 / 16 / 20 / 24px` |
| 流式节奏 | 卡片内边距 `--agy-card-pad = clamp(18px,2.6vw,24px)`；区块间距 `--agy-section-gap = clamp(20px,2.4vw,24px)` |

- 渐变只用于：Hero / 弹窗图标、主按钮、场景卡序号、编排空态图标、进度条填充，且只在中性主操作色之间过渡，不再出现蓝色 → 紫色渐变。
- 画框：1px 中性细线 + 中性大柔影；分组头为极淡蓝 → 白的柔和表面（深色为中性深灰 → 深灰）。
- 弹窗：1px 中性细线 + 18px 圆角 + 深色弹窗阴影，顶部不加彩色描边。

### 1.4 动效与状态

- 时长：`--agy-dur-fast = 160ms`，`--agy-dur = 240ms`；缓动 `cubic-bezier(.2,.8,.2,1)`。
- 悬停：按钮 / 胶囊中性柔底 + 描边加深；主按钮上移 1px 并增强中性投影；卡片轻微抬升。
- 聚焦：按钮 / 胶囊 / 页签使用 `2px solid var(--agy-focus)` 外描边；输入框使用品牌描边 + 3px 柔光环 `--agy-focus-halo`。
- 按下：按钮下移 1px；禁用：`opacity:.55` + `cursor:not-allowed`。
- 动效克制，`prefers-reduced-motion: reduce` 下所有 `agy-*` 元素关闭动画与过渡。
- `forced-colors: active` 下保留系统高亮、`CanvasText` 边框与状态标识。

### 1.5 关键 Token 速查

| Token | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--agy-bg-1` / `--agy-bg-2` / `--agy-bg-3` | `#ffffff` / `#f5f6f7` / `#ebeef2` | `#232324` / `#151517` / `#2c2c2e` | 表面 / 页面底 / 次级填充 |
| `--agy-bg-muted` / `--agy-bg-brand` | `#f5f6f7` / `#edf3fe` | `#353638` / `#2c2c2e` | 次级底 / 极淡蓝柔底 |
| `--agy-text-1` / `--agy-text-2` / `--agy-text-2-strong` / `--agy-text-3` | `#0f1115` / `#43454a` / `#353638` / `#61666b` | `#f9fafb` / `#cfd3d6` / `#e1e5ee` / `#adb2b8` | 主 / 次 / 强次 / 弱文字 |
| `--agy-border-1` / `--agy-border-2` / `--agy-border-strong` | `rgba(0,0,0,.14)` / `.08` / `.22` | `rgba(255,255,255,.16)` / `.10` / `.24` | 分割线 / 浅分割线 / 悬停描边 |
| `--agy-brand` | `#4868b2` | `#7aaaff` | 主强调文字与图标（AA 达标） |
| `--agy-brand-bright` | `#4176e6` | `#7aaaff` | 宿主强调蓝装饰（圆点、顶部边） |
| `--agy-brand-fill` / `--agy-brand-fill-hover` / `--agy-on-brand` | `#0f1115` / `#43454a` / `#ffffff` | `#f9fafb` / `#ebeef2` / `#0f1115` | 主操作填充 / 悬停 / 前景 |
| `--agy-brand-soft-bg` / `--agy-brand-soft-2` / `--agy-brand-soft-border` | `#ebeef2` / `#f5f6f7` / `rgba(0,0,0,.18)` | `#2c2c2e` / `#353638` / `rgba(255,255,255,.20)` | 选中 / 柔底 / 柔边 |
| `--agy-brand-halo` / `--agy-focus-halo` | `rgba(72,104,178,.12)` / `rgba(65,118,230,.16)` | `rgba(122,170,255,.16)` / `.22` | 场景卡光环 / 输入框聚焦光环 |
| `--agy-gradient-brand` / `--agy-gradient-soft` | 中性主操作色渐变 / 极淡蓝 → 白 | 近白主操作色渐变 / 深灰 → 深灰 | 图标、主按钮、序号、进度条 / 分组头 |
| `--agy-success-fg` / `-bg` / `-border` | `#15803d` / `#e6faed` / `#b7dfc7` | `#4ed17e` / `#233c2c` / `#2f5a40` | 成功 |
| `--agy-warning-fg` / `-bg` / `-border` | `#9a5b00` / `#fef5e7` / `#ecd2a2` | `#f7ad31` / `#27241f` / `#665127` | 警告 |
| `--agy-danger-fg` / `-bg` / `-border` | `#c62727` / `#fee2e2` / `#f1b8b8` | `#f25a5a` / `#3a1d1d` / `#6b3535` | 危险 |
| `--agy-shadow-xs` / `--agy-shadow-tint` / `--agy-shadow-hover` / `--agy-shadow-brand` / `--agy-shadow-pop` | 中性淡墨 / 淡墨 / 淡墨 / 中性 / 深墨 | 黑 / 黑 / 黑 / 黑 / 深黑 | 画框、卡片、悬停、主按钮、弹窗 |
| `--agy-focus` / `--agy-focus-ring` | `#4176e6` / `2px solid var(--agy-focus)` | `#7aaaff` / 同左 | 宿主焦点色 / 焦点环 |
| `--agy-overlay` | `rgba(15,17,21,.32)` | `rgba(0,0,0,.64)` | 弹窗遮罩 |
| `--agy-font-display` / `--agy-font-sans` / `--agy-mono` | Avenir Next / PingFang SC；PingFang SC；SF Mono | 同左 | 标题 / 正文 / 等宽 |
| `--agy-label-track` | `0.12em` | 同左 | 眉标与英文副标题字距 |
| `--agy-dur-fast` / `--agy-dur` / `--agy-ease` | `160ms` / `240ms` / `cubic-bezier(.2,.8,.2,1)` | 同左 | 微交互 / 弹窗入场 / 缓动 |

## 2. 组件样式约定

| 组件 | 深蓝鲸处理 |
| --- | --- |
| 设置页画框 `.agy-card` | 18px 圆角、白 → 灰白渐变表面、中性细线、中性柔影；内边距使用 `--agy-card-pad` |
| 插件头 `.agy-hero` | 46px 中性主操作渐变圆角图标 + 与背景对比的前景星芒；眉标、20px 粗标题、说明三段式 |
| 分组 `.agy-group` | 白底 18px 卡片；分组头极淡蓝 → 白（深色为深灰 → 深灰）、圆形柔底箭头、700 标题；展开态内容 16px 内边距 |
| 概览磁贴 `.agy-summary-item` | 白底 12px 小卡；等宽大写标签 + 强调色图标；值为 600 字重 |
| 三档矩阵 `.agy-matrix` | 白底 12px 卡片，表头灰白底等宽大写；行悬停浅灰底；控件 34px 高、12px 圆角 |
| 按钮 `.agy-btn` | 全胶囊；默认表面底 + 中性描边 + 强调蓝文字，悬停中性柔底；主按钮为宿主式近黑 / 近白中性填充 + 对比前景 + 中性投影；幽灵按钮透明；危险按钮表面底红描边 |
| 输入框 / 下拉 / 文本域 | 表面底、中性描边、12px 圆角、34px 高；聚焦强调蓝描边 + 柔光环 |
| 胶囊 `.agy-pill` | 30px 高胶囊；开启态中性柔底 + 中性描边 + 蓝字；关闭态透明灰字；三色状态圆点（会话覆盖蓝、运行中绿、闸门黄） |
| 页签 `.agy-orch-tab` | 无下划线；选中项中性柔底 + 强调蓝文字 + 700 字重，顶部圆角 12px；计数徽标为主操作色实底 + 对比文字 |
| 快捷配置弹窗 | 680px、18px 圆角、中性细线边框（无顶部彩色条）、中性主操作渐变图标 + 眉标；场景卡带中性渐变序号与淡蓝选中光环；底部吸附保存栏 |
| 编排面板 `.agy-orch` | 中性灰底 + 表面色 18px 卡片；吸顶摘要条（眉标 / 标题 / 运行态 / 闸门胶囊 / 用量）；闸门卡片按状态着色 + 左侧 3px 语义色带；席位 / 调用行悬停表面抬升 |
| 工具卡 `.agy-tool` | 表面底 12px 卡片 + 左侧 3px 语义色带；胶囊徽标（PLAN / REVIEW / QUICK）与裁定胶囊；展开体表面底卡片；代码块中性柔底 |
| 状态视图 `.agy-status-view` | 表面底 18px 卡片、主操作渐变或柔底图标、700 标题；加载态用胶囊骨架条；空态使用中性渐变图标 + 说明 + 胶囊 CTA |

## 3. 硬编码治理

- 颜色、字体、字号、圆角、阴影颜色、间距、时长全部落在 `:root` token 块中；组件规则只消费 `var(--agy-*)`。
- 不提供界面主题选择或主题存储；宿主之外无人改写 `color-scheme`，也不存在 `data-agy-theme` 作用域、主题选择器或主题语言包。
- 新守卫（`test/ui-polish-v15.test.js`）在 token 块之外强制：
  - 不出现裸十六进制 / `rgb()/rgba()` / `--dsw-alias-*`；
  - `border-radius` 不得写死像素（只允许 token、`0`、`50%`、`inherit`）；
  - `box-shadow` 必须由 `--agy-shadow-*` token 组合；
  - `font-family` 必须使用字体 token；
  - `font-size` 必须使用字号阶梯 token。
- 既有 `UI-01` 守卫继续检查浅 / 深两套回退色的 WCAG AA 对比度、token 完整性、共享语义色规则、强制配色与减少动态效果；`test/ui-appearance.test.js` 守卫单一视觉、无主题入口与两套 `light-dark()` 值。

### 3.1 明暗适配与主题边界

- 所有自适应颜色 / 阴影 / 遮罩均以 `light-dark(浅色, 深色)` 声明在唯一 `:root` token 块中；`light-dark()` 的取值取决于元素继承到的 `color-scheme`，而插件根表面不设置 `color-scheme`，因此始终跟随宿主。已核实宿主 `ThemePresenter.apply()` 会同步设置 `document.documentElement.style.colorScheme` 与 `body[data-ds-dark-theme]`，插件只消费前者。
- 宿主从浅色切到深色（或反向）时，只需更新自身的 `color-scheme`；本插件无需重新挂载、无需 effect、无需读写 `localStorage`，所有 `.agy-*` 表面在同一次样式计算中切换。
- 预览页的「浅色 · 深蓝鲸 / 深色 · 深蓝鲸夜」只模拟宿主，切换的是预览文档根元素的 `color-scheme`；插件自身不提供任何主题按钮、radiogroup 或快捷键。
- 之前的三套可选主题（其中包含 Quiet Desk 与 Deep Current）及其选择器、持久化键、根属性、语言包、预览控件与测试已全部移除。

## 4. 改动文件清单

| 文件 | 说明 |
| --- | --- |
| `client.js` | 重写 `GLOBAL_STYLE`（token 层 + 全站组件样式）；配色对齐宿主 DSH 原生中性色板，移除蓝紫渐变；新增 `heroEyebrow` / `quickEyebrow` / `orchEyebrow` 三组中英文案；更新文件头注释 |
| `test/ui-deep-blue-whale.test.js` | 新增 3 项守卫：扩展 AA 对比度组合、单一 token 块与渐变克制、设计文档 / 预览生成器联动（真实运行 `ui-preview.mjs` 校验输出） |
| `test/ui-polish-v15.test.js` | 重写为深蓝鲸设计系统守卫：token 色板、字号 / 圆角 / 间距 / 阴影 / 动效、胶囊控件、白卡表面、无硬编码守卫、语义色与页签 / 进度条 / 窄栏规则 |
| `test/client-bundle.test.js` | 更新 QA-01 主按钮断言（近黑 / 近白主操作 + 中性渐变）与 AA 对比度守卫 |
| `test/agy-menu-narrow-v122.test.js` | UI-13 样式守卫改为全表检查（不再依赖旧注释锚点） |
| `test/quick-dialog-v122.test.js` | UI-11 样式守卫改为 token 块之外的全表检查，并补弹窗头部断言 |
| `scripts/ui-preview.mjs` | 新增静态预览生成器：抽取真实 `GLOBAL_STYLE`，渲染胶囊、设置页、快捷弹窗、三页编排面板、工具卡与状态视图，支持模拟宿主明暗与 380 / 320 / 280 面板宽度切换 |
| `package.json` | 新增 `preview:ui` 脚本 |
| `docs/UI-DEEP-BLUE-WHALE.md` | 本文档：设计规范、token 表、组件约定、验证步骤 |
| `docs/VERIFICATION.md` | 新增本次深蓝鲸重构的验证记录（历史记录已归档至 [archive/verification-history.md](./archive/verification-history.md)） |
| `README.md` | 补充界面风格说明与预览命令 |

## 5. 本地验证步骤

### 5.1 静态预览（无需宿主登录）

```bash
cd dsh-agy-mode
npm ci                 # 首次需要；安装 @deepseek-ai/schemastery
npm run preview:ui     # 生成 review/ui-preview/index.html
open review/ui-preview/index.html
```

页面顶部可切换「浅色 · 深蓝鲸 / 深色 · 深蓝鲸夜」来模拟宿主明暗，并切换编排面板 380 / 320 / 280 三档宽度；这里切换的是预览文档根元素的 `color-scheme`，不是插件主题。预览页是样式参考（静态示例数据），不是可交互的插件宿主。

### 5.2 自动化校验

```bash
npm test               # 509 项，含深蓝鲸 token / 对比度 / 无硬编码 / 无主题入口 / 渲染守卫
npm run check:client   # 客户端共享代码漂移检查
npm run check:patch    # cordis.patch.yml 结构检查
```

### 5.3 装进真实 DSH 查看

1. `npm pack` 生成 `dsh-agy-mode-1.2.3.tgz`。
2. 在隔离的 `DSH_HOME` 中执行 `dsh plugin --profile web add ./dsh-agy-mode-1.2.3.tgz`（或把包加入当前 profile）。
3. 启动 `dsh --profile web --host 127.0.0.1 --port 0`，打开日志给出的本地地址。
4. 在「插件 → dsh-agy-mode」查看设置页卡片；在会话首页 / 标题栏查看 `agy` 胶囊与 `◈ 编排` 入口；点击胶囊查看快捷配置弹窗；开启协同后打开右侧栏「编排」查看结论 / 过程 / 配置三页；在会话中触发一次 `agy_consult` / `agy_review` 查看工具卡与状态视图。
5. 切换宿主浅色 / 暗色主题与 280 / 360 / 480px 窄侧栏，确认没有横向滚动、文字截断或对比度问题。

### 5.4 已知边界

- 本次未在真实 DSH 宿主里逐屏截图：当前环境未登录 DSH 模型账号，会话内的 `agy_consult` / `agy_review` 工具卡与带数据的编排面板无法真实驱动；已用「真实 `GLOBAL_STYLE` + 与组件同构的静态示例」逐屏检查浅色、深色、窄栏与移动宽度，并用 `node --test` 的渲染树断言覆盖真实组件结构。
- 深色配色取宿主 `body[data-ds-dark-theme]` 层级；静态预览通过根元素 `color-scheme` 验证了双态，真实 DSH 宿主内的明暗切换仍需在桌面端最终复核。
- 编排面板的「配置」页在宽栏（容器 ≥720px）才变为两列；380px 侧栏下为单列是预期行为。
