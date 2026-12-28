# 三套主题与切换说明

> 适用范围：`dsh-agy-mode` 插件的全部浏览器界面。
> 参考文件：
> - 深潜终端：`/Users/fuyu/Downloads/deepseek-plugin-styles/01-深潜终端-提示词.md` 与 `01-深潜终端.html`（`data-theme="current"`）
> - 静默工作台：`/Users/fuyu/Downloads/deepseek-plugin-styles/02-静默工作台-提示词.md` 与 `02-静默工作台.html`（`data-theme="quiet"`）
> - 深蓝鲸（原有默认主题，保持不变）：`/Users/fuyu/Downloads/deepseek-plugin-styles/11-深蓝鲸-提示词.md` 与 `11-深蓝鲸.html`（`data-theme="deepseek"`）

## 1. 三套主题

| 主题 id | 名称 | 默认 | 明暗 | 参考 token 前缀 |
| --- | --- | --- | --- | --- |
| `deep-blue-whale` | 深蓝鲸 Deep Blue Whale | 是（首次使用、缺失或无效值回退） | 跟随宿主 `color-scheme`（浅 / 深两套回退色） | 原 `:root` 块既有值未改动；本轮追加 5 个 UI token |
| `quiet-desk` | 静默工作台 Quiet Desk | 否 | 固定浅色 | `:root[data-agy-theme="quiet-desk"]` |
| `deep-current` | 深潜终端 Deep Current | 否 | 固定暗色 | `:root[data-agy-theme="deep-current"]` |

三套主题共用同一套组件结构与数据，只替换 `--agy-*` 令牌与少量主题专属组件规则；默认主题 `:root` token 块的既有值保持原样，未重写。

本轮 UI / UX 重构追加了五个共享 UI token（默认主题写在 `:root` 块末尾，两套主题分别写在自己的 token 块末尾）：

| Token | 默认深蓝鲸 | Quiet Desk | Deep Current |
| --- | --- | --- | --- |
| `--agy-hero-surface` | 淡蓝到雾白的柔和清透底（token 内渐变） | `#f4f7f4` | `#111920` |
| `--agy-nav-surface` | 90% 白 / 92% 深蓝的半透明吸顶栏底 | `rgba(255,255,255,0.94)` | `rgba(17,25,32,0.94)` |
| `--agy-fs-hero` | `clamp(22px,2.4vw,26px)` | `clamp(24px,2.6vw,30px)` | `clamp(22px,2.4vw,24px)` |
| `--agy-emboss-highlight` | 白色高光 | `rgba(255,255,255,0.8)` | `rgba(255,255,255,0.12)` |
| `--agy-emboss-shade` | 深蓝内阴影 | `rgba(23,32,29,0.16)` | `rgba(0,0,0,0.45)` |

> v1.2.4 追加了「紧凑密度作用域」：在 `.agy-card`、`.agy-overlay`、`.agy-orch`、`.agy-tool`、胶囊等插件根节点上重新声明 `--agy-space-*`、`--agy-fs-*`、`--agy-card-pad` 与 `--agy-section-gap`，并追加与主题规则同等特异性的控件高度覆盖。它只收紧字号、间距与控件尺寸，不改变三套主题在 `:root` 上定义的配色、字体族、圆角与阴影；Quiet Desk / Deep Current 的 40 / 44px 固定按钮、输入框高度被压回 25 / 28 / 30px，避免它们在设置页和弹窗里比默认主题大出一档。

### 1.1 静默工作台 Quiet Desk

- 配色严格取自参考 `:root[data-theme="quiet"]`：`--bg:#f2f4f2`、`--bg-2:#e9edea`、`--surface:#ffffff`、`--surface-2:#f6f8f6`、`--surface-3:#edf1ee`、`--ink:#17201d`、`--ink-2:#47564f`、`--ink-3:#5e6e67`、`--line:#dbe2de`、`--line-strong:#b4c2bb`、`--accent:#1f4fd8`、`--accent-hover:#193fb4`、`--accent-2:#1c6b55`、`--ok:#1c6b55`、`--warn:#85560f`、`--danger:#b3342c`。info / 选中态复用 `--accent-soft:#e9effc`，成功 / 警告 / 危险柔底分别为 `#e4f1ec` / `#fbf1df` / `#fbeceb`。
- 字体：标题 `"Songti SC","STSong","Noto Serif SC","SimSun",Georgia,serif`，字重 600–700、字距略收紧（主标题 `-.015em`）；英文副题（眉标中的英文部分）为 `"Iowan Old Style",Georgia,serif` 斜体、小写、弱文字色；正文 PingFang SC，等宽 SF Mono / Menlo / Monaco / Consolas；眉标字距 `0.08em`，正文行高 `1.65`。
- 序号（场景卡 `01 / 02 / 03`）改为衬线斜体、弱文字色，像页码。
- 圆角：小 `6px` / 中 `12px` / 大 `18px` / 按钮 `8px` / 标签 `999px`；输入框用小圆角 `6px`。
- 阴影：画框 `0 1px 2px rgba(23,32,29,0.04), 0 12px 32px rgba(23,32,29,0.06)`；卡片 `0 1px 2px rgba(23,32,29,0.04), 0 8px 24px rgba(23,32,29,0.04)`；弹窗 / Toast `0 24px 64px rgba(23,32,29,0.2)`。
- 间距：卡片内边距 `clamp(18px,2.6vw,24px)`；插件主体左右节奏 `clamp(18px,3vw,32px)`（记录在 `--agy-plugin-pad`）；区块间距 `clamp(22px,2.6vw,28px)`；按钮 / 小按钮 / 输入框高度对齐参考 `.btn` / `.btn--sm` / `.input` 的 `44px` / `40px` / `44px`。
- 组件签名：画框 / 卡片白底 + 浅灰绿细线 + 柔和投影；插件头图标白底细边框；眉标弱化；页签底部细线 + 深色选中文字 + 靛蓝 2px 指示条；主按钮靛蓝填充白字、8px 圆角（无渐变、无投影）；次按钮白底浅线、悬停轻微加深到 `--surface-2`；筛选芯片胶囊形、选中浅靛蓝底；当前快照 / 选中的席位用浅靛蓝底 + 靛蓝细边；弹窗白底细线 + 柔和大投影；无毛玻璃、无彩色渐变。

### 1.2 深潜终端 Deep Current

- 配色严格取自参考 `:root[data-theme="current"]`：`--bg:#0b0f13`、`--bg-2:#0d141a`、`--surface:#111920`、`--surface-2:#16212a`、`--surface-3:#1d2a35`、`--ink:#e9f0f4`、`--ink-2:#a6b7c2`、`--ink-3:#7e929f`、`--line:#24333f`、`--line-strong:#3b4f5e`、`--accent:#4fe0c0`、`--accent-hover:#70e8cf`、`--accent-ink:#05221b`、`--accent-soft:rgba(79,224,192,0.12)`、`--accent-2:#f2b35c`、`--ok:#58d6a8`、`--warn:#f2b35c`、`--danger:#ff8a8a`；成功 / 警告 / 危险柔底为 `rgba(88,214,168,0.13)` / `rgba(242,179,92,0.13)` / `rgba(255,138,138,0.13)`。
- 字体：标题 `"DIN Alternate","Avenir Next","PingFang SC","Hiragino Sans GB",sans-serif`，字重 700，字距约 `-0.02em`；眉标前加 `// ` 前缀并保持等宽大写；英文副题等宽大写、字距 `0.12em`；序号 / 计数 / 时间 / 路径等数据使用 SF Mono / Menlo / Monaco / Consolas；正文行高 `1.65`。
- 圆角：小 `4px` / 中 `8px` / 大 `12px` / 按钮 `4px` / 标签 `4px`；不使用胶囊与超大圆角（圆点指示器仍为 50% 圆形）。
- 阴影：画框 `none`；卡片 `none`；弹窗 / Toast `0 24px 64px rgba(0,0,0,0.55)`；无毛玻璃、无渐变、无卡片发光。
- 间距：卡片内边距 `clamp(16px,2.4vw,20px)`；插件主体左右节奏 `clamp(18px,3vw,28px)`；区块间距 `clamp(20px,2.4vw,24px)`；按钮 / 小按钮 / 输入框高度对齐参考 `.btn` / `.btn--sm` / `.input` 的 `44px` / `40px` / `44px`。
- 组件签名：1px 冷灰蓝线框，无投影；图标为圆角方块 + 冷青柔底 + `rgba(79,224,192,0.35)` 细边；主按钮冷青填充 + 深色文字（hover `#70e8cf`）；次按钮透明底 + 细边框；输入框等宽字体；页签底部 1px 细线，选中项文字提亮并在底部出现 3px 冷青指示条；筛选芯片选中为冷青实底深字；选中的席位 / 当前项用冷青柔底 + 冷青描边；统计数值使用冷青等宽数字；弹窗深色卡片 + 24px 深投影。

## 2. 切换入口与交互

- 位置：插件设置页（DSH「插件 → dsh-agy-mode」配置卡片）头部下方的「界面主题」区块，三张卡片单选（原生按钮上的 `role="radiogroup"` / `role="radio"` / `aria-checked`）。
- 每张卡片展示四个主题色板圆点、主题名称与一句定位；当前选中项有高亮边框、柔底与对勾。
- 交互：点击立即生效；键盘 Tab 进入选中的单选项，方向键 / Home / End 在三项间移动并同时切换（roving `tabIndex`）；`focus-visible` 使用主题焦点环。
- 不提供全局快捷键：主题切换属于外观偏好，避免抢占宿主快捷键；键盘操作由 radiogroup 语义覆盖。
- 即使配置表单未就绪（`configForms` 缺失或只读），主题切换仍可用。

## 3. 持久化与边界

- 键：`localStorage['dsh-agy-mode:theme:v1']`，值为三个主题 id 之一；与现有 `dsh-agy-mode:settings-fold:v1`、`dsh-agy-mode:orch-panel-fold:v1` 同为客户端 UI 偏好，不改 Host 配置 schema、不写 profile 配置文件、不发额外网络请求。
- 首次使用或键缺失：使用 `deep-blue-whale`（现有默认主题），不报错。
- 持久化值为空、非字符串、未知 id 或大小写不匹配：`normalizeThemeId` 回退到 `deep-blue-whale`，不崩溃；损坏的 `localStorage`（getter / setter 抛错）也只会退化为当前会话内存偏好，不影响页面渲染。
- 切换与启动时防闪烁：`apply` 在任何 slot 渲染前同步创建 theme store，读取 `localStorage` 并设置 `data-agy-theme`；切换时先同步更新根属性（CSS 变量立即重算）再通知订阅者，不注入 / 不移除大段样式表。
- 跨窗口同步：监听 `window` 的 `storage` 事件，另一个窗口改写同一键时重新读取并更新根属性；插件卸载时注销监听并恢复宿主原有的 `data-agy-theme` 属性（若没有则移除）。

## 4. 作用范围

- 唯一写入宿主 DOM 的内容是 `<html data-agy-theme="…">` 与插件自己注入的 `<style data-agy-mode>`；不写宿主 `color-scheme`、不写宿主 class、不读改其他插件样式表。
- 两套新主题的全部令牌声明在 `:root[data-agy-theme="quiet-desk"]` / `:root[data-agy-theme="deep-current"]` 作用域内，且仅使用 `--agy-*` 前缀；组件覆盖规则全部以 `:root[data-agy-theme=…]` 或 `:root:is([data-agy-theme=…])` 开头，只命中 `.agy-*` 组件类。
- 固定明暗的 `color-scheme:light` / `color-scheme:dark` 只加在插件根表面（`.agy-card`、`.agy-pill`、`.agy-orch-pill`、`.agy-overlay`、`.agy-orch`、`.agy-orch-status`、`.agy-orch-tab-chip`、`.agy-tool`）上，不作用于 `<html>` / `<body>`。
- 组件规则中不出现裸色值或宿主别名 `--dsw-alias-*`；所有裸色值只存在于默认 `:root` token 块与两个主题 token 块，`test/ui-themes.test.js` 与既有 `UI-01` 守卫共同约束。
- 默认主题 `:root` token 块与既有组件规则的既有值未重写；三套主题共用的交互样式与两套主题的覆盖规则都追加在样式末尾，主题覆盖只在对应 `data-agy-theme` 值出现时生效。

## 5. 关键代码位置

| 位置 | 说明 |
| --- | --- |
| `client.js` 顶部常量 | `DEFAULT_THEME`、`THEME_STORAGE_KEY`、`THEME_ATTRIBUTE`、`THEMES` |
| `normalizeThemeId` / `createThemeStore` / `useTheme` | 规范化回退、localStorage 持久化、根属性镜像、订阅与清理 |
| `ThemePicker` | 设置页三选一 radiogroup 控件 |
| `Eyebrow` | 把中英文眉标拆成 `.agy-eyebrow-cn` / `.agy-eyebrow-en`，供两套主题分别排版英文副题 |
| `GLOBAL_STYLE` | 默认 token 块 + 两个主题 token 块 + 主题组件覆盖与 `.agy-theme-*` 控件样式 |
| `apply(ctx)` | `agy-mode:theme` effect：渲染前安装、监听 `storage`、卸载时恢复 |
| `scripts/ui-preview.mjs` | 静态预览新增三套主题切换与主题选择器样例 |
| `test/ui-themes.test.js` | 令牌 / 作用域 / 规范化 / 持久化 / 回退 / 切换 / 键盘 / 预览守卫 |

## 6. 本地验证

```bash
cd dsh-agy-mode
npm test
npm run check:client
npm run check:patch
npm run preview:ui
open review/ui-preview/index.html
```

静态预览顶部「深蓝鲸 / 静默工作台 / 深潜终端」切换插件主题；「宿主浅色 / 宿主深色」只切换默认深蓝鲸的明暗回退，用于确认默认主题在宿主两种配色下都保持原样。已在本机用真实 `GLOBAL_STYLE` 渲染的预览逐屏检查三套主题的设置页、快捷配置弹窗、工具卡、状态视图与三页编排面板（1400px 宽度），并核对两套新主题的令牌值与参考 `-提示词.md` / `.html` 一致。

未验证：真实 DSH 桌面宿主内的页面刷新 / 进程重启（当前环境未装入运行中的用户 profile；持久化行为由 `test/ui-themes.test.js` 的 `localStorage` 重载模拟覆盖）；真实宿主内宿主暗色与 Quiet Desk 浅色的混合切换外观需在桌面端复核。
