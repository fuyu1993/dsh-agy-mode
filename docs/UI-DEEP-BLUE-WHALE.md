# 深蓝鲸（Deep Blue Whale）UI 设计规范与重构说明

> 适用范围：`dsh-agy-mode` 插件的全部浏览器界面 —— 插件设置页、首页 / 标题栏胶囊、编排入口、快捷配置弹窗、右侧栏编排面板（结论 / 过程 / 配置）、对话内 `agy_consult` / `agy_review` 工具卡，以及共享状态视图。
>
> 参考来源：
> - `/Users/fuyu/Downloads/deepseek-plugin-styles/11-深蓝鲸-提示词.md`（主规范：配色、字体、圆角、阴影、间距、组件与禁忌）
> - `/Users/fuyu/Downloads/deepseek-plugin-styles/11-深蓝鲸.html`（同一规范的视觉稿，`data-theme="deepseek"` 变量块）
> - <https://leibox.pantoria.cn/>（参考站的视觉气质：粗体大标题、胶囊按钮、克制留白、干净的卡片与轻微悬浮反馈）

## 1. 风格提炼

「深蓝鲸」是 DeepSeek 品牌气质的通透浅色界面：**雾白浅蓝底、纯白卡片、DeepSeek 品牌蓝作主强调、星紫作渐变过渡、柔和圆角、胶囊按钮与淡蓝投影**，干净、友好、有 AI 助手在场感。关键词：**品牌蓝、通透、助手感**。

从参考站 LeiBox 吸收的部分：标题的粗字重与紧字距（`700 / -0.03em`）、胶囊形主操作按钮、清晰的版面层级与留白、卡片悬浮时的轻微抬升反馈；不照搬其暗色主视觉与霓虹特效，整体仍保持冷白通透。

### 1.1 配色

| 角色 | 浅色（深蓝鲸） | 深色（深蓝鲸 · 夜） | 说明 |
| --- | --- | --- | --- |
| 页面 / 次级底 | `#f5f7ff` | `#0b1120` | 编排面板、设置卡片外框的底色 |
| 柔蓝底 | `#eaefff` | `#1b2644` | 选中、进度条轨道、弱强调 |
| 纯白表面 | `#ffffff` | `#101729` | 卡片、输入框、弹窗、工具卡 |
| 主文字 | `#1b1f2e` | `#f3f6ff` | 标题与正文 |
| 次文字 | `#4a5268` | `#b9c4e0` | 描述、元信息 |
| 弱文字 | `#5f6780` | `#93a0c2` | 提示、标签（较提示词原值略深，保证 AA 对比度） |
| 分割线 | `#d9e0f5` | `#2c3a60` | 输入框、按钮描边 |
| 浅分割线 | `#e6ebfa` | `#1f2b4a` | 卡片描边、分隔 |
| 强分割线 | `#aab6e8` | `#44578a` | 悬停描边 |
| 主强调（文字 / 图标） | `#3f5cf0` | `#9aacff` | 链接、选中文字、关键数值；对白底 ≥ 4.5:1 |
| 品牌亮蓝（装饰） | `#4d6bfe` | `#8ea2ff` | 圆点、顶部 4px 边、渐变起点 |
| 主按钮填充 | `#3f5cf0` | `#3f5cf0` | 与 `--agy-on-brand` 白字对比 5.25:1 |
| 主按钮悬停 | `#3049d6` | `#5068f5` | |
| 品牌蓝 → 星紫渐变 | `linear-gradient(135deg,#3f5cf0 0%,#6f52f5 100%)` | 同左 | 只用于图标、主按钮、序号、进度条 |
| 主强调柔底 | `#e9eeff` | `#1a2550` | 选中页签、胶囊、场景卡、徽标 |
| 星紫 | `#7c5cff` | `#a78bff` | 渐变的紫端（不单独做大面积强调） |
| 成功 | 前景 `#0a7a54` / 底 `#e3f6ee` | `#5fd3a0` / `#103327` | 通过、已启用、干净闸门 |
| 警告 | 前景 `#946000` / 底 `#fff3da` | `#e3b04b` / `#2a2110` | 提醒、待审核、超软上限 |
| 危险 | 前景 `#c0392b` / 底 `#fde8e6` | `#ff8d82` / `#3a1717` | 未通过、报错、阻断项 |

- 主强调只用于主按钮、选中态、关键数值与焦点；星紫只做小面积渐变辅助。
- 成功 / 警告 / 危险只用于状态、表单反馈与提示条。
- 浅色值严格按提示词；深色为派生的「深蓝鲸 · 夜」，保证宿主切换暗色主题时仍保持同一品牌气质与 AA 对比度。全部颜色集中在 `GLOBAL_STYLE` 顶部唯一的 `:root` token 块内，token 块之外不允许出现裸十六进制色、`rgb()/rgba()` 或宿主别名。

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
| 画框阴影 | `0 1px 2px var(--agy-shadow-xs), 0 20px 50px var(--agy-shadow-tint)`（浅色对应 `rgba(77,107,254,.10)` 淡蓝柔影） |
| 卡片阴影 | `0 2px 8px var(--agy-shadow-tint)` |
| 悬停 / 主按钮 | `0 8px 18px var(--agy-shadow-brand)`；悬停加 `--agy-shadow-hover` 并上移 1px |
| 弹窗 / Toast | `0 24px 64px var(--agy-shadow-pop)` |
| 间距阶梯 | `--agy-space-1..6 = 4 / 8 / 12 / 16 / 20 / 24px` |
| 流式节奏 | 卡片内边距 `--agy-card-pad = clamp(18px,2.6vw,24px)`；区块间距 `--agy-section-gap = clamp(20px,2.4vw,24px)` |

- 渐变只用于：Hero / 弹窗图标、主按钮、场景卡序号、编排空态图标、进度条填充。
- 画框：1px 浅蓝细线 + 淡蓝大柔影；分组头为浅蓝 → 白的柔和渐变表面。
- 弹窗：1px 浅蓝细线 + 顶部 4px 品牌蓝边 + 18px 圆角 + 深色弹窗阴影。

### 1.4 动效与状态

- 时长：`--agy-dur-fast = 160ms`，`--agy-dur = 240ms`；缓动 `cubic-bezier(.2,.8,.2,1)`。
- 悬停：按钮 / 胶囊浅蓝柔底 + 描边加深；主按钮上移 1px 并增强蓝影；卡片轻微抬升。
- 聚焦：按钮 / 胶囊 / 页签使用 `2px solid var(--agy-focus)` 外描边；输入框使用品牌描边 + 3px 柔光环 `--agy-focus-halo`。
- 按下：按钮下移 1px；禁用：`opacity:.55` + `cursor:not-allowed`。
- 动效克制，`prefers-reduced-motion: reduce` 下所有 `agy-*` 元素关闭动画与过渡。
- `forced-colors: active` 下保留系统高亮、`CanvasText` 边框与状态标识。

### 1.5 关键 Token 速查

| Token | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--agy-bg-1` / `--agy-bg-2` / `--agy-bg-3` | `#ffffff` / `#f5f7ff` / `#eaefff` | `#101729` / `#0b1120` / `#1b2644` | 表面 / 页面底 / 柔蓝底 |
| `--agy-bg-muted` / `--agy-bg-brand` | `#eef1fc` / `#f2f5ff` | `#141c31` / `#131c3a` | 次级底 / 品牌柔底 |
| `--agy-text-1` / `--agy-text-2` / `--agy-text-2-strong` / `--agy-text-3` | `#1b1f2e` / `#4a5268` / `#3d4560` / `#5f6780` | `#f3f6ff` / `#b9c4e0` / `#ccd5ef` / `#93a0c2` | 主 / 次 / 强次 / 弱文字 |
| `--agy-border-1` / `--agy-border-2` / `--agy-border-strong` | `#d9e0f5` / `#e6ebfa` / `#aab6e8` | `#2c3a60` / `#1f2b4a` / `#44578a` | 分割线 / 浅分割线 / 悬停描边 |
| `--agy-brand` | `#3f5cf0` | `#9aacff` | 主强调文字与图标（AA 达标） |
| `--agy-brand-bright` | `#4d6bfe` | `#8ea2ff` | 品牌亮蓝装饰（圆点、顶部边） |
| `--agy-brand-fill` / `--agy-brand-fill-hover` / `--agy-on-brand` | `#3f5cf0` / `#3049d6` / `#ffffff` | `#3f5cf0` / `#5068f5` / `#ffffff` | 主按钮填充 / 悬停 / 前景 |
| `--agy-brand-soft-bg` / `--agy-brand-soft-2` / `--agy-brand-soft-border` | `#e9eeff` / `#f2f5ff` / `#c5d0ff` | `#1a2550` / `#141d38` / `#33488f` | 选中 / 柔底 / 柔边 |
| `--agy-brand-halo` / `--agy-focus-halo` | `rgba(77,107,254,.18)` / `rgba(77,107,254,.22)` | `rgba(124,150,255,.28)` / `rgba(124,150,255,.32)` | 场景卡光环 / 输入框聚焦光环 |
| `--agy-gradient-brand` / `--agy-gradient-soft` | `linear-gradient(135deg,#3f5cf0 0%,#6f52f5 100%)` / 柔蓝 → 白 | 同左 / 柔蓝 → 表面 | 图标、主按钮、序号、进度条 / 分组头 |
| `--agy-success-fg` / `-bg` / `-border` | `#0a7a54` / `#e3f6ee` / `#b9e3d1` | `#5fd3a0` / `#103327` / `#1d5a44` | 成功 |
| `--agy-warning-fg` / `-bg` / `-border` | `#946000` / `#fff3da` / `#eed3a0` | `#e3b04b` / `#2a2110` / `#665127` | 警告 |
| `--agy-danger-fg` / `-bg` / `-border` | `#c0392b` / `#fde8e6` / `#f1beb8` | `#ff8d82` / `#3a1717` / `#6d322e` | 危险 |
| `--agy-shadow-xs` / `--agy-shadow-tint` / `--agy-shadow-hover` / `--agy-shadow-brand` / `--agy-shadow-pop` | 淡墨 / 淡蓝 / 蓝 / 品牌蓝 / 深墨 | 黑 / 黑 / 黑 / 品牌蓝 / 深黑 | 画框、卡片、悬停、主按钮、弹窗 |
| `--agy-focus` / `--agy-focus-ring` | `#3f5cf0` / `2px solid var(--agy-focus)` | `#9aacff` / 同左 | 焦点色 / 焦点环 |
| `--agy-overlay` | `rgba(27,31,46,.42)` | `rgba(2,6,18,.72)` | 弹窗遮罩 |
| `--agy-font-display` / `--agy-font-sans` / `--agy-mono` | Avenir Next / PingFang SC；PingFang SC；SF Mono | 同左 | 标题 / 正文 / 等宽 |
| `--agy-label-track` | `0.12em` | 同左 | 眉标与英文副标题字距 |
| `--agy-dur-fast` / `--agy-dur` / `--agy-ease` | `160ms` / `240ms` / `cubic-bezier(.2,.8,.2,1)` | 同左 | 微交互 / 弹窗入场 / 缓动 |

## 2. 组件样式约定

| 组件 | 深蓝鲸处理 |
| --- | --- |
| 设置页画框 `.agy-card` | 18px 圆角、白 → 浅蓝渐变表面、浅蓝细线、淡蓝大柔影；内边距使用 `--agy-card-pad` |
| 插件头 `.agy-hero` | 46px 蓝紫渐变圆角图标 + 白色星芒；眉标、20px 粗标题、说明三段式 |
| 分组 `.agy-group` | 白底 18px 卡片；分组头浅蓝渐变、圆形柔底箭头、700 标题；展开态内容 16px 内边距 |
| 概览磁贴 `.agy-summary-item` | 白底 12px 小卡；等宽大写标签 + 品牌图标；值为 600 字重 |
| 三档矩阵 `.agy-matrix` | 白底 12px 卡片，表头浅蓝底等宽大写；行悬停浅蓝底；控件 34px 高、12px 圆角 |
| 按钮 `.agy-btn` | 全胶囊；默认白底浅蓝描边 + 品牌蓝文字，悬停浅蓝柔底；主按钮蓝紫渐变 + 白字 + 蓝影；幽灵按钮透明；危险按钮白底红描边 |
| 输入框 / 下拉 / 文本域 | 白底、浅蓝描边、12px 圆角、34px 高；聚焦品牌描边 + 柔光环 |
| 胶囊 `.agy-pill` | 30px 高胶囊；开启态浅蓝柔底 + 品牌蓝描边；关闭态透明灰字；三色状态圆点（会话覆盖蓝、运行中绿、闸门黄） |
| 页签 `.agy-orch-tab` | 无下划线；选中项浅蓝柔底 + 品牌蓝文字 + 700 字重，顶部圆角 12px；计数徽标品牌蓝实底白字 |
| 快捷配置弹窗 | 680px、18px 圆角、顶部 4px 品牌蓝边、渐变图标 + 眉标；场景卡带渐变序号与浅蓝选中光环；底部吸附保存栏 |
| 编排面板 `.agy-orch` | 浅蓝雾白底 + 白色 18px 卡片；吸顶摘要条（眉标 / 标题 / 运行态 / 闸门胶囊 / 用量）；闸门卡片按状态着色 + 左侧 3px 语义色带；席位 / 调用行悬停白底抬升 |
| 工具卡 `.agy-tool` | 白底 12px 卡片 + 左侧 3px 语义色带；胶囊徽标（PLAN / REVIEW / QUICK）与裁定胶囊；展开体白底卡片；代码块浅蓝底 |
| 状态视图 `.agy-status-view` | 白底 18px 卡片、渐变或柔底图标、700 标题；加载态用胶囊骨架条；空态使用渐变图标 + 说明 + 胶囊 CTA |

## 3. 硬编码治理

- 颜色、字体、字号、圆角、阴影颜色、间距、时长全部落在 `:root` token 块中；组件规则只消费 `var(--agy-*)`。
- 新守卫（`test/ui-polish-v15.test.js`）在 token 块之外强制：
  - 不出现裸十六进制 / `rgb()/rgba()` / `--dsw-alias-*`；
  - `border-radius` 不得写死像素（只允许 token、`0`、`50%`、`inherit`）；
  - `box-shadow` 必须由 `--agy-shadow-*` token 组合；
  - `font-family` 必须使用字体 token；
  - `font-size` 必须使用字号阶梯 token。
- 既有 `UI-01` 守卫继续检查浅 / 深两套回退色的 WCAG AA 对比度、token 完整性、共享语义色规则、强制配色与减少动态效果。

## 4. 改动文件清单

| 文件 | 说明 |
| --- | --- |
| `client.js` | 重写 `GLOBAL_STYLE`（token 层 + 全站组件样式）；新增 `heroEyebrow` / `quickEyebrow` / `orchEyebrow` 三组中英文案；设置页 Hero、快捷弹窗头部与编排面板摘要加入眉标结构；更新文件头注释 |
| `test/ui-deep-blue-whale.test.js` | 新增 3 项守卫：扩展 AA 对比度组合、单一 token 块与渐变克制、设计文档 / 预览生成器联动（真实运行 `ui-preview.mjs` 校验输出） |
| `test/ui-polish-v15.test.js` | 重写为深蓝鲸设计系统守卫：token 色板、字号 / 圆角 / 间距 / 阴影 / 动效、胶囊控件、白卡表面、无硬编码守卫、语义色与页签 / 进度条 / 窄栏规则 |
| `test/client-bundle.test.js` | 更新 QA-01 主按钮断言（自包含品牌 token + 蓝紫渐变） |
| `test/agy-menu-narrow-v122.test.js` | UI-13 样式守卫改为全表检查（不再依赖旧注释锚点） |
| `test/quick-dialog-v122.test.js` | UI-11 样式守卫改为 token 块之外的全表检查，并补弹窗头部断言 |
| `scripts/ui-preview.mjs` | 新增静态预览生成器：抽取真实 `GLOBAL_STYLE`，渲染胶囊、设置页、快捷弹窗、三页编排面板、工具卡与状态视图，支持明暗主题与 380 / 320 / 280 面板宽度切换 |
| `package.json` | 新增 `preview:ui` 脚本 |
| `docs/UI-DEEP-BLUE-WHALE.md` | 本文档：设计规范、token 表、组件约定、验证步骤 |
| `docs/VERIFICATION.md` | 新增本次深蓝鲸重构的验证记录 |
| `README.md` | 补充界面风格说明与预览命令 |

## 5. 本地验证步骤

### 5.1 静态预览（无需宿主登录）

```bash
cd dsh-agy-mode
npm ci                 # 首次需要；安装 @deepseek-ai/schemastery
npm run preview:ui     # 生成 review/ui-preview/index.html
open review/ui-preview/index.html
```

页面顶部可切换「浅色 · 深蓝鲸 / 深色 · 深蓝鲸夜」，并切换编排面板 380 / 320 / 280 三档宽度。预览页是样式参考（静态示例数据），不是可交互的插件宿主。

### 5.2 自动化校验

```bash
npm test               # 499 项，含深蓝鲸 token / 对比度 / 无硬编码 / 渲染守卫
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
- 深色主题是「深蓝鲸 · 夜」派生方案；宿主是否按 `color-scheme` 同步主题需在真实宿主里最终确认。
- 编排面板的「配置」页在宽栏（容器 ≥720px）才变为两列；380px 侧栏下为单列是预期行为。
