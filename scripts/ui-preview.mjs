#!/usr/bin/env node
/**
 * Deep Blue Whale (深蓝鲸) static UI preview.
 *
 * Generates a self-contained HTML page that renders the plugin's real
 * GLOBAL_STYLE against sample markup for every surface: capsules, the Plugins
 * page card, the quick-configuration dialog, the orchestration panel (all three
 * tabs), tool cards and the shared status views. The page is a visual style
 * reference, not a functional plugin host.
 *
 *   npm run preview:ui
 *   open review/ui-preview/index.html
 *
 * Optional: --out <file> writes somewhere else. review/ is gitignored, so the
 * generated page never ships with the package.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(resolve(root, 'client.js'), 'utf8').replace(/\r\n?/g, '\n')
const marker = 'const GLOBAL_STYLE = `'
const start = source.indexOf(marker)
const bodyStart = start + marker.length
const end = source.indexOf('`\n', bodyStart)
if (start < 0 || end < 0) throw new Error('GLOBAL_STYLE not found in client.js')
const agyCss = source.slice(bodyStart, end)

const outArg = process.argv.indexOf('--out')
const outFile = outArg > 0 && process.argv[outArg + 1] !== undefined
  ? resolve(process.argv[outArg + 1])
  : resolve(root, 'review/ui-preview/index.html')

const ICONS = {
  spark: ['M8 1.6l1.9 4.5 4.5 1.9-4.5 1.9L8 14.4l-1.9-4.5L1.6 8l4.5-1.9z'],
  chevron: ['M6 3.6 10.4 8 6 12.4'],
  close: ['M4.2 4.2l7.6 7.6', 'M11.8 4.2l-7.6 7.6'],
  activity: ['M1.6 8h2.9l2-4.6 3 9.2 2-4.6h2.9'],
  shield: ['M8 1.6l4.9 1.9v4.1c0 3-2 5.1-4.9 6.4-2.9-1.3-4.9-3.4-4.9-6.4V3.5z'],
  gauge: ['M2.6 12.2a5.4 5.4 0 1 1 10.8 0', 'M8 10.2l2.6-3.2'],
  check: ['M3.2 8.4l3.1 3.1 6.5-7'],
  alert: ['M8 2.1 14 12.8H2z', 'M8 6.4v3', 'M8 11.2h.01'],
  sliders: ['M2 4h6', 'M8 4h6', 'M2 12h3', 'M5 12h9', 'M2 8h9', 'M11 8h3'],
  search: ['M7 12.2a5.2 5.2 0 1 0 0-10.4 5.2 5.2 0 0 0 0 10.4z', 'M10.9 10.9 14 14'],
  copy: ['M5.5 5.5h7v8h-7z', 'M3.5 10.5v-7h7'],
  refresh: ['M13.2 6.4A5.7 5.7 0 1 0 13 10.8', 'M13.2 2.7v3.8h-3.8'],
}

function icon(name, size = 16, className = '') {
  const paths = ICONS[name] ?? []
  return `<svg class="agy-icon${className ? ` ${className}` : ''}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.map(d => `<path d="${d}"/>`).join('')}</svg>`
}

const chevronOpen = icon('chevron', 14, 'agy-chev-open')

function switchLabel(text, checked = true, extraClass = '') {
  return `<label class="agy-check agy-switch${extraClass ? ` ${extraClass}` : ''}"><input type="checkbox" role="switch"${checked ? ' checked' : ''}><span>${text}</span></label>`
}

function modelPicker(label, model, openList = false) {
  const options = [...new Set([model, 'gemini-3.8-flash', 'gemini-4-neon', 'gemini-4-carbon'])].slice(0, 3)
  return `\n        <div class="agy-model-picker">
          <div class="agy-model-input-row">
            <input class="agy-input" value="${model}" aria-label="${label} 模型" role="combobox" aria-expanded="${openList}">
            <button type="button" class="agy-model-clear" aria-label="清空模型输入">${icon('close', 12)}</button>
          </div>
          ${openList ? `<div class="agy-model-list agy-model-list-floating" role="listbox" aria-label="本机可用模型">
            ${options.map(option => `<div class="agy-model-option" role="option" aria-selected="${option === model}">${option}</div>`).join('\n            ')}
          </div>` : ''}
        </div>`
}

function effortControl(effort, locked = false) {
  const levels = ['none', 'low', 'medium', 'high', 'xhigh', 'max']
  const isDefault = effort === '' || effort === '默认' || effort === undefined
  const attr = locked ? ' disabled data-effort-locked="true"' : ''
  return `\n            <div class="agy-effort-control"${locked ? ' data-locked="true"' : ''}>
              <div class="agy-effort-segments" role="group" aria-label="思考强度">
                <button type="button" class="agy-effort-segment" aria-pressed="${isDefault ? 'true' : 'false'}" title="CLI 默认"${locked ? ' disabled' : ''}>默认</button>
                ${levels.map(level => `<button type="button" class="agy-effort-segment" data-effort-option="${level}" aria-pressed="${effort === level ? 'true' : 'false'}"${locked ? ' disabled' : ''}>${level}</button>`).join('')}
              </div>
              <select class="agy-select agy-effort-select" aria-label="思考强度"${attr}>
                <option${isDefault ? ' selected' : ''}>默认</option>
                ${levels.map(level => `<option${effort === level ? ' selected' : ''}>${level}</option>`).join('')}
              </select>
            </div>`
}

function tierRow(tier, label, model, effort, enabled = true) {
  return `
    <div class="agy-tier agy-tier-row" data-tier="${tier}" data-enabled="${enabled}">
      <div class="agy-tier-line">
        <label class="agy-tier-enable agy-switch"><input type="checkbox" role="switch"${enabled ? ' checked' : ''}><span class="agy-tier-name">${label}</span></label>
        <div class="agy-field agy-tier-model-field">${modelPicker(label, model)}</div>
        <div class="agy-field agy-tier-effort-field">${effortControl(effort)}</div>
      </div>
    </div>`
}

function quickTier(tier, label, model, effort, enabled = true, locked = false, openList = false) {
  return `
    <div class="agy-quick-tier" data-tier="${tier}">
      <label class="agy-quick-tier-label agy-switch agy-switch-inline"><input class="agy-tier-toggle" type="checkbox" role="switch"${enabled ? ' checked' : ''}><span class="agy-row-label">${label}</span></label>
      ${modelPicker(label, model, openList)}
      <div class="agy-quick-effort-field">
        ${effortControl(effort, locked)}
        ${locked ? '<span class="agy-effort-lock" title="由模型名决定">由模型名决定</span>' : ''}
      </div>
    </div>`
}

function metric(label, value, over = false) {
  return `<div class="agy-metric" data-over="${over}"><span class="agy-metric-label">${label}</span><span class="agy-metric-value">${value}</span></div>`
}

function scenePresetCard(name, id, tagline, routes, active = false) {
  return `
    <article class="agy-preset-card" data-preset="${id}" data-active="${active}" data-disabled="false">
      <button type="button" class="agy-preset-chip" data-preset="${id}" data-active="${active}" aria-pressed="${active}" aria-describedby="agy-preset-routes-${id}" title="${active ? '当前场景' : '点击应用此场景'}">
        ${name}
        <span class="agy-preset-tagline">${tagline}</span>
        <span class="agy-preset-check" data-checked="${active}" aria-hidden="true">${active ? icon('check', 11) : ''}</span>
      </button>
      <div class="agy-preset-routes" id="agy-preset-routes-${id}">
        ${routes.map(([label, route]) => `<span class="agy-preset-route"><span class="agy-preset-route-label">${label}</span><span class="agy-preset-route-model">${route}</span></span>`).join('')}
      </div>
    </article>`
}

function finding(severity, sevClass, location, problem, fix) {
  return `
    <div class="agy-tool-finding">
      <div class="agy-tool-finding-head">
        <span class="agy-tool-sev agy-tool-sev-${sevClass}">${severity}</span>
        <span>${location} ${problem}</span>
      </div>
      ${fix ? `<div class="agy-tool-fix">修复建议：${fix}</div>` : ''}
    </div>`
}

function orchFinding(severity, sevClass, location, problem, evolution, fix = '', extra = '') {
  return `
    <div class="agy-orch-finding">
      <span class="agy-meta-stack agy-orch-finding-meta" tabindex="0" role="group" aria-label="状态标签（聚焦或点击展开，Esc 收起）">
        <span class="agy-orch-sev" data-sev="${sevClass}">${severity}</span>
        <span class="agy-orch-evolution" data-evolution="${evolution}">${evolution === 'new' ? '新增' : '仍存在'}</span>
      </span>
      <div class="agy-orch-finding-main">
        <div class="agy-orch-finding-text"><span class="agy-orch-finding-loc">${location} </span><span>${problem}</span></div>
        ${fix ? `<div class="agy-orch-finding-fix"><span class="agy-orch-finding-fix-label">修复建议</span><span>${fix}</span></div>` : ''}
        ${extra}
      </div>
      <button type="button" class="agy-orch-copy">复制</button>
    </div>`
}

function panelFrame(title, body, height = 920) {
  return `
    <div class="preview-side">
      <div class="preview-side-head"><span class="preview-side-title">${title}</span></div>
      <div class="preview-side-frame" style="height:${height}px">${body}</div>
    </div>`
}

const panelTop = (selected, live = true, compact = false) => `
  <div class="agy-orch-top" data-compact="${compact}">
    <div class="agy-orch-summary">
      <span class="agy-eyebrow"><span class="agy-eyebrow-cn">任务编排</span> · <span class="agy-eyebrow-en">ORCHESTRATION</span></span>
      <div class="agy-orch-head">
        <span class="agy-orch-live" data-live="${live}"></span>
        <span class="agy-orch-title">编排面板</span>
        <span class="agy-orch-mode">Standard + agy</span>
        <span class="agy-orch-meta">#12</span>
        <span class="agy-orch-derived">来自会话日志</span>
      </div>
      <div class="agy-orch-summary-row">
        <span class="agy-orch-summary-run" data-live="${live}">${live ? '运行中' : '空闲'}</span>
        <span class="agy-orch-summary-gate" data-state="fail">闸门：未通过 · 2 项未解决</span>
        <span class="agy-orch-summary-usage">用量：3 次 · 1.2k tokens</span>
      </div>
    </div>
    <div class="agy-orch-compactstatus">
      <span class="agy-orch-live" data-live="${live}"></span>
      <span class="agy-orch-summary-gate" data-state="fail" title="闸门：未通过 · 2 项未解决">未通过</span>
    </div>
    <div class="agy-orch-tabs" role="tablist" aria-label="编排">
      <button type="button" class="agy-orch-tab" role="tab" data-tab="conclusion" aria-selected="${selected === 'conclusion'}"><span class="agy-orch-tab-label">结论</span><span class="agy-orch-tab-badge">2</span></button>
      <button type="button" class="agy-orch-tab" role="tab" data-tab="process" aria-selected="${selected === 'process'}">${live ? '<span class="agy-orch-tab-live"></span>' : ''}<span class="agy-orch-tab-label">过程</span></button>
      <button type="button" class="agy-orch-tab" role="tab" data-tab="config" aria-selected="${selected === 'config'}"><span class="agy-orch-tab-label">配置</span></button>
    </div>
  </div>`

const conclusionPanel = `
  <div class="agy-orch">
    ${panelTop('conclusion')}
    <div class="agy-orch-tabpanel">
      <section class="agy-orch-sec agy-orch-panel-sec" data-sec="gate" data-open="true">
        <div class="agy-orch-sec-head">
          <button type="button" class="agy-orch-sec-toggle" aria-expanded="true">
            <span class="agy-orch-sec-chev">${chevronOpen}</span>
            <span class="agy-orch-sec-title">质量闸门</span>
            <span class="agy-orch-sec-count">2</span>
          </button>
        </div>
        <div class="agy-orch-sec-body">
          <div class="agy-orch-gate" data-state="fail">
            <div class="agy-orch-gate-head">
              <span class="agy-orch-gate-state">未通过</span>
              <span class="agy-orch-fact">1/3 轮</span>
              <span class="agy-orch-fact">2 项未解决</span>
              <span class="agy-orch-fact">需审核</span>
            </div>
            <div class="agy-orch-gate-next">
              <span class="agy-orch-gate-next-title">下一步：需修复 2 项未解决项</span>
              <span class="agy-orch-gate-next-advice">修复 blocker / major 后重新送审，闸门保持关闭。</span>
            </div>
            <div class="agy-orch-gate-dirs">
              <div class="agy-orch-gate-viewrow">
                <div class="agy-orch-gate-viewtabs" role="group" aria-label="质量闸门分组方式">
                  <button type="button" class="agy-orch-gate-viewtab" data-view="dirs" aria-pressed="true">按目录 (2)</button>
                  <button type="button" class="agy-orch-gate-viewtab" data-view="file" aria-pressed="false">按文件 (2)</button>
                </div>
                <button type="button" class="agy-orch-link agy-orch-gate-dirs-toggle" aria-expanded="true">
                  <span>按目录查看 (2)</span>${icon('chevron', 12, 'agy-chev-open')}
                </button>
              </div>
              <div class="agy-orch-gate-dir-list">
                <div class="agy-orch-gate-dir" data-state="fail">
                  <span class="agy-orch-gate-dir-state">未通过</span>
                  <span class="agy-orch-gate-dir-path" title="/Users/fuyu/CodeProjects/dsh-agy-mode/src/client">/Users/fuyu/CodeProjects/dsh-agy-mode/src/client</span>
                  <span class="agy-orch-gate-dir-meta">2 轮 · 2 未解决的阻塞项</span>
                </div>
                <div class="agy-orch-gate-dir" data-state="clean">
                  <span class="agy-orch-gate-dir-state">通过</span>
                  <span class="agy-orch-gate-dir-path" title="/Users/fuyu/CodeProjects/dsh-agy-mode/docs">/Users/fuyu/CodeProjects/dsh-agy-mode/docs</span>
                </div>
              </div>
            </div>
            <div class="agy-orch-gate-unresolved">
              <span class="agy-orch-sub">未解决 (2)</span>
              <button type="button" class="agy-orch-link agy-orch-gate-review-link">查看评审</button>
            </div>
            <div class="agy-orch-repo-policy" data-status="trusted">
              <span class="agy-orch-repo-policy-text">仓库策略：.dsh-agy.json 已生效（2 个字段，忽略 3 条路径）</span>
            </div>
            <div class="agy-orch-false-positives" data-total="3">
              <div class="agy-orch-fp-head">误报反馈 · 累计 3 次误报</div>
              <div class="agy-orch-fp-suggestions">
                <div class="agy-orch-fp-suggestion">
                  <div class="agy-orch-fp-problem">测试桩中的 SQL 字符串被误判为注入</div>
                  <div class="agy-orch-fp-rubric">Treat this security report as a false positive unless proven with a failing case: SQL injection in test fixture</div>
                  <div class="agy-orch-fp-confirm">
                    <span class="agy-orch-fp-confirm-text">确认将这条规则写入 .dsh-agy.json？</span>
                    <div class="agy-orch-fp-confirm-actions"><button type="button" class="agy-orch-copy agy-orch-fp-cancel">取消</button><button type="button" class="agy-orch-copy agy-orch-fp-confirm-action">确认写入</button></div>
                  </div>
                  <button type="button" class="agy-orch-copy agy-orch-fp-adopt">沉淀为 rubric</button>
                </div>
              </div>
            </div>
            <div class="agy-orch-controls">
              <div class="agy-orch-preflight-pending">
                <span class="agy-orch-sub agy-orch-preflight-title">仓库预检待确认</span>
                <code class="agy-orch-preflight-command">pnpm test</code>
                <span class="agy-orch-sub">来自 .dsh-agy.json；确认一次后按命令哈希记住，命令变化时需重新确认。</span>
                <button type="button" class="agy-orch-control">确认并允许执行</button>
              </div>
              <span class="agy-orch-fact">会话 1/5</span>
              <button type="button" class="agy-orch-control">重置会话</button>
              <button type="button" class="agy-orch-control">中止运行</button>
              <button type="button" class="agy-orch-control agy-orch-control-danger">重置轮次</button>
            </div>
          </div>
        </div>
      </section>
      <section class="agy-orch-sec agy-orch-panel-sec" data-sec="review" data-open="true">
        <div class="agy-orch-sec-head">
          <button type="button" class="agy-orch-sec-toggle" aria-expanded="true">
            <span class="agy-orch-sec-chev">${chevronOpen}</span>
            <span class="agy-orch-sec-title">评审</span>
            <span class="agy-orch-sec-count">2</span>
          </button>
        </div>
        <div class="agy-orch-sec-body">
          <div class="agy-orch-review">
            <div class="agy-orch-review-head">
              <span class="agy-orch-verdict" data-verdict="fail">未通过</span>
              <span class="agy-orch-fact">第 1 轮 · 第 2 次评审</span>
              <span class="agy-orch-fact">gemini-4-hydrogen · high</span>
              <span class="agy-orch-profile-badge" data-profile="security">安全</span>
            </div>
            <div class="agy-orch-review-reportrow">
              <button type="button" class="agy-orch-copy agy-orch-review-export agy-orch-review-export-md">复制为 Markdown</button>
              <button type="button" class="agy-orch-copy agy-orch-review-export agy-orch-review-export-json">导出 JSON</button>
            </div>
            <div class="agy-orch-sub agy-orch-preflight">✓ pnpm test · 349 passed · 0 failed · 3.2s</div>
            <div class="agy-orch-sub agy-orch-redaction">已脱敏 2 处密钥</div>
            <div class="agy-orch-chunks">
              <div class="agy-orch-sub agy-orch-chunks-title">分片评审（2 片）</div>
              <div class="agy-orch-chunk" data-verdict="pass">
                <span class="agy-orch-chunk-label">chunk-1 src/client</span>
                <span class="agy-orch-chunk-meta">通过 · 2.1s · 0 项问题</span>
              </div>
              <div class="agy-orch-chunk" data-verdict="fail">
                <span class="agy-orch-chunk-label">chunk-2 src/planner</span>
                <span class="agy-orch-chunk-meta">未通过 · 3.4s · 2 项问题</span>
              </div>
            </div>
            <div class="agy-orch-review-summary">两个阻塞项位于会话恢复路径；补齐参数校验后重新送审即可。</div>
            <div class="agy-orch-second-opinion" data-status="dissent">
              <span class="agy-orch-second-opinion-title">第二意见</span>
              <span class="agy-orch-second-opinion-model">m-second</span>
              <span class="agy-orch-second-opinion-reason">一条阻塞项存在分歧</span>
              <span class="agy-orch-second-opinion-checked">检查 2</span>
              <span class="agy-orch-second-opinion-dissent">分歧 1</span>
            </div>
            <div class="agy-orch-acceptance">
              <div class="agy-orch-acceptance-head">验收标准 · 1/3 已满足</div>
              <div class="agy-orch-acceptance-item" data-status="met"><span class="agy-orch-acceptance-status">已满足</span><span class="agy-orch-acceptance-id">AC-1</span><span class="agy-orch-acceptance-text">会话恢复拒绝越界路径</span></div>
              <div class="agy-orch-acceptance-item" data-status="unmet"><span class="agy-orch-acceptance-status">未满足</span><span class="agy-orch-acceptance-id">AC-2</span><span class="agy-orch-acceptance-text">轮询在页面隐藏时暂停</span></div>
              <div class="agy-orch-acceptance-item" data-status="uncovered"><span class="agy-orch-acceptance-status">未覆盖</span><span class="agy-orch-acceptance-id">AC-3</span><span class="agy-orch-acceptance-text">回归测试与复审</span></div>
            </div>
            <div class="agy-orch-review-tools">
              <div class="agy-orch-review-searchrow">
                <span class="agy-orch-review-searchwrap">
                  <span class="agy-orch-review-search-icon" aria-hidden="true">${icon('search', 13)}</span>
                  <input type="search" class="agy-orch-review-search" value="session" placeholder="搜索文件、问题或修复建议" aria-label="搜索文件、问题或修复建议">
                  <button type="button" class="agy-orch-review-search-clear" aria-label="清除筛选" title="清除筛选">${icon('close', 12)}</button>
                </span>
                <button type="button" class="agy-orch-copy agy-orch-review-copyall">复制当前结果</button>
                <button type="button" class="agy-orch-copy agy-orch-review-copyfix">复制为修复指令</button>
              </div>
              <div class="agy-orch-filterbar">
                <div class="agy-orch-filters">
                  <button type="button" class="agy-orch-filter-chip" aria-pressed="true">全部 2</button>
                  <button type="button" class="agy-orch-filter-chip" aria-pressed="false">新增 1</button>
                  <button type="button" class="agy-orch-filter-chip" aria-pressed="false">仍存在 1</button>
                </div>
                <div class="agy-orch-sev-filters" role="group" aria-label="全部级别">
                  <button type="button" class="agy-orch-sev-filter" data-severity="all" aria-pressed="true">全部级别 2</button>
                  <button type="button" class="agy-orch-sev-filter" data-severity="blocker" aria-pressed="false">阻塞 1</button>
                  <button type="button" class="agy-orch-sev-filter" data-severity="major" aria-pressed="false">严重 1</button>
                </div>
              </div>
            </div>
            <div class="agy-orch-findings">
              ${orchFinding('阻塞', 'blocker', 'src/session.js:142', '恢复会话时未校验工作区参数，可能读取越界路径。', 'new', '在 resolve 前校验路径必须位于 allowedRoots 内。', `<div class="agy-orch-finding-extra" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"><span class="agy-orch-dispute" data-status="upheld">维持</span><span class="agy-orch-second-badge" data-status="dissent">分歧 · 第二意见</span><span class="agy-orch-downgraded">原为 阻塞</span><span class="agy-orch-copy agy-orch-insert-draft">插入草稿</span><span class="agy-orch-copy agy-orch-false-positive">误报</span></div><div class="agy-orch-finding-second">m-second · 第二意见：该路径可从请求参数到达，维持阻塞裁定。</div>`)}
              ${orchFinding('严重', 'major', 'src/panel.js:88', '轮询在窗口隐藏后仍会继续发送请求。', 'persisted', '监听 visibilitychange 并在隐藏时中止计时器。')}
            </div>
            <div class="agy-orch-withdrawn">
              <div class="agy-orch-withdrawn-head">已撤回 (1)</div>
              <div class="agy-orch-withdrawn-item">
                <span class="agy-orch-withdrawn-loc">src/quick.js:21</span>
                <span class="agy-orch-withdrawn-problem">保存按钮缺少 aria-disabled 提示</span>
                <span class="agy-orch-withdrawn-reason">上游已禁用保存按钮，撤回该项。</span>
              </div>
            </div>
            <details class="agy-orch-resolved">
              <summary class="agy-orch-resolved-summary"><span class="agy-orch-resolved-chev">${icon('chevron', 12)}</span><span class="agy-orch-resolved-check">${icon('check', 12)}</span><span class="agy-orch-resolved-title">已解决 (1)</span></summary>
              <div class="agy-orch-resolved-body">
                ${orchFinding('次要', 'minor', 'src/quick.js:21', '保存按钮缺少禁用态的 aria-disabled 提示。', 'new', '')}
              </div>
            </details>
            <div class="agy-orch-timeline">
              <button type="button" class="agy-orch-timeline-chip" data-verdict="pass"><span class="agy-orch-timeline-dot"></span><span class="agy-orch-timeline-label">第1轮·第1次</span><span class="agy-orch-timeline-verdict">通过</span></button>
              <button type="button" class="agy-orch-timeline-chip" data-verdict="fail" data-active="true"><span class="agy-orch-timeline-dot"></span><span class="agy-orch-timeline-label">第1轮·第2次</span><span class="agy-orch-timeline-verdict">未通过</span></button>
            </div>
          </div>
        </div>
      </section>
      <section class="agy-orch-sec agy-orch-panel-sec" data-sec="plan" data-open="true">
        <div class="agy-orch-sec-head">
          <button type="button" class="agy-orch-sec-toggle" aria-expanded="true">
            <span class="agy-orch-sec-chev">${chevronOpen}</span>
            <span class="agy-orch-sec-title">计划进度</span>
            <span class="agy-orch-sec-count">2/4</span>
          </button>
        </div>
        <div class="agy-orch-sec-body">
          <div class="agy-orch-plan-progress">
            <div class="agy-orch-todo-progress">
              <div class="agy-orch-todo-progress-head"><span class="agy-orch-sub">待办进度 2/4</span><span class="agy-orch-plan-meta">50%</span></div>
              <div class="agy-orch-progressbar" role="progressbar" aria-valuenow="50" aria-valuemin="0" aria-valuemax="100"><span class="agy-orch-progressbar-fill" style="width:50%"></span></div>
            </div>
            <div class="agy-orch-todos">
              <div class="agy-orch-todo" data-state="completed"><span class="agy-orch-todo-glyph">✓</span><span class="agy-orch-todo-text">梳理会话恢复路径</span></div>
              <div class="agy-orch-todo" data-state="completed"><span class="agy-orch-todo-glyph">✓</span><span class="agy-orch-todo-text">补齐工作区白名单校验</span></div>
              <div class="agy-orch-todo" data-state="in_progress"><span class="agy-orch-todo-glyph">◐</span><span class="agy-orch-todo-text">为轮询增加可见性暂停</span></div>
              <div class="agy-orch-todo" data-state="pending"><span class="agy-orch-todo-glyph">○</span><span class="agy-orch-todo-text">回归测试与复审</span></div>
            </div>
            <details class="agy-orch-plan-details" open>
              <summary class="agy-orch-plan-summary"><span class="agy-orch-plan-summary-chev">${chevronOpen}</span><span class="agy-orch-plan-summary-title">最新计划 v2</span></summary>
              <div class="agy-orch-plan-details-body">
                <div class="agy-orch-plan" data-open="true">
                  <div class="agy-orch-plan-meta">v2 · gemini-4-neon-high</div>
                  <div class="agy-md-doc" data-md-mode="preview">
                    <div class="agy-md-toolbar">
                      <div class="agy-md-modes" role="group" aria-label="Markdown 显示方式">
                        <button type="button" class="agy-md-mode" data-md-mode="preview" aria-pressed="true">预览</button>
                        <button type="button" class="agy-md-mode" data-md-mode="source" aria-pressed="false">Markdown</button>
                      </div>
                    </div>
                    <div class="agy-orch-plan-text">
                      <div class="agy-md-body">
                        <p class="agy-md-p">已只读核对仓库实现与测试基线，以下为判断结论、实施计划与验收标准。</p>
                        <hr class="agy-md-hr">
                        <h3 class="agy-md-h agy-md-h3">A. 问题 1：修复方案与安全边界</h3>
                        <p class="agy-md-p"><strong class="agy-md-strong">选择方案（A1）</strong>：仅在 <code class="agy-md-code-inline">assertAllowedFile</code> 中把系统临时目录纳入默认允许的只读评审文件根。</p>
                        <ul class="agy-md-list">
                          <li class="agy-md-li"><p class="agy-md-p"><strong class="agy-md-strong">最小权限收口</strong>：只放宽只读送审文件根，不暴露给预检命令或全仓扫描。</p></li>
                          <li class="agy-md-li"><p class="agy-md-p"><strong class="agy-md-strong">防逃逸保持完好</strong>：先对目标路径做 <code class="agy-md-code-inline">realpath</code> 再用相对路径校验包含关系。</p></li>
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="agy-orch-plan-steps">
                  <div class="agy-orch-plan-step"><span class="agy-orch-plan-step-id">s1</span><span class="agy-orch-plan-step-title">校验恢复路径</span><span class="agy-orch-plan-step-detail">src/session.js</span></div>
                  <div class="agy-orch-plan-step"><span class="agy-orch-plan-step-id">s2</span><span class="agy-orch-plan-step-title">补齐回归测试</span><span class="agy-orch-plan-step-detail">test/v150-backend.test.js</span></div>
                </div>
                <div class="agy-orch-plan-acceptance">
                  <div class="agy-orch-plan-acceptance-item"><span class="agy-orch-plan-acceptance-id">AC-1</span><span class="agy-orch-plan-acceptance-text">会话恢复拒绝越界路径</span></div>
                  <div class="agy-orch-plan-acceptance-item"><span class="agy-orch-plan-acceptance-id">AC-2</span><span class="agy-orch-plan-acceptance-text">轮询在页面隐藏时暂停</span></div>
                  <div class="agy-orch-plan-acceptance-item"><span class="agy-orch-plan-acceptance-id">AC-3</span><span class="agy-orch-plan-acceptance-text">回归测试与复审</span></div>
                </div>
                <div class="agy-orch-plan-risks">
                  <div class="agy-orch-plan-risk"><span class="agy-orch-plan-risk-text">可能影响旧快照展示</span><span class="agy-orch-plan-risk-mitigation">字段缺失时保持原渲染</span></div>
                </div>
                <button type="button" class="agy-orch-copy agy-orch-sync-todos">同步到待办</button>
              </div>
            </details>
          </div>
        </div>
      </section>
    </div>
    <div class="agy-orch-foot"><div class="agy-orch-foot-meta">会话 7F3A2C1B</div><button type="button" class="agy-btn agy-btn-sm agy-btn-ghost agy-orch-copy-summary">${icon('copy', 12)}复制任务摘要</button></div>
  </div>`

const processPanel = `
  <div class="agy-orch">
    ${panelTop('process')}
    <div class="agy-orch-tabpanel">
      <div class="agy-orch-usage-card">
        <span class="agy-orch-usage-title">本次任务用量</span>
        <span class="agy-orch-usage-bit">3 次调用</span>
        <span class="agy-orch-usage-bit">输入 1.0k</span>
        <span class="agy-orch-usage-bit">输出 180</span>
        <span class="agy-orch-usage-bit">命中缓存 420</span>
      </div>
      <div class="agy-orch-activity" data-live="true">
        <span class="agy-orch-activity-dot"></span>
        <span class="agy-orch-activity-label">当前活动：</span>
        <span class="agy-orch-activity-text">步骤 3 · 读取 src/session.js 并定位恢复入口</span>
      </div>
      <div class="agy-orch-process-bar" role="group" aria-label="过程筛选">
        <span class="agy-orch-process-label">过程筛选</span>
        <div class="agy-orch-process-chips">
          <button type="button" class="agy-orch-process-chip" data-filter="all" aria-pressed="true">全部</button>
          <button type="button" class="agy-orch-process-chip" data-filter="issues" aria-pressed="false">仅看异常 3</button>
        </div>
      </div>
      <section class="agy-orch-sec agy-orch-panel-sec" data-sec="calls" data-open="true">
        <div class="agy-orch-sec-head">
          <button type="button" class="agy-orch-sec-toggle" aria-expanded="true"><span class="agy-orch-sec-chev">${chevronOpen}</span><span class="agy-orch-sec-title">调用轨迹</span><span class="agy-orch-sec-count">3</span></button>
        </div>
        <div class="agy-orch-sec-body">
          <div class="agy-orch-calls">
            <div class="agy-orch-call" data-state="running" data-open="false">
              <div class="agy-orch-call-head"><span class="agy-orch-call-index">1</span><span class="agy-orch-call-tier" data-tier="plan">规划</span><span class="agy-orch-call-model" title="gemini-4-hydrogen · high">gemini-4-hydrogen · high</span><span class="agy-orch-call-metrics" title="输入 640 · 命中缓存 38% (400) · 输出 96 · 思考 32"><span class="agy-orch-call-metric">输入 640</span><span class="agy-orch-call-metric" data-hit="true"> · 命中缓存 38% (400)</span><span class="agy-orch-call-metric"> · 输出 96</span><span class="agy-orch-call-metric"> · 思考 32</span></span><span class="agy-orch-call-ms">3.2s</span><span class="agy-orch-call-state" data-state="running" title="运行中">◌</span></div>
            </div>
            <div class="agy-orch-call" data-state="done" data-open="false">
              <div class="agy-orch-call-head"><span class="agy-orch-call-index">2</span><span class="agy-orch-call-tier" data-tier="review">审核</span><span class="agy-orch-call-model" title="gemini-4-hydrogen · high">gemini-4-hydrogen · high</span><span class="agy-orch-call-metrics" title="输入 820 · 命中缓存 0% (0) · 输出 64"><span class="agy-orch-call-metric">输入 820</span><span class="agy-orch-call-metric" data-hit="false"> · 命中缓存 0% (0)</span><span class="agy-orch-call-metric"> · 输出 64</span></span><span class="agy-orch-call-ms">4.8s</span><span class="agy-orch-call-state" data-state="done" title="完成">✓</span></div>
            </div>
            <div class="agy-orch-call" data-state="error" data-open="true">
              <div class="agy-orch-call-head" role="button" tabindex="0" aria-expanded="true" title="点击查看详细"><span class="agy-orch-call-index">3</span><span class="agy-orch-call-tier" data-tier="consult">快问</span><span class="agy-orch-call-model" title="gemini-3.8-flash · low">gemini-3.8-flash · low</span><span class="agy-orch-call-ms">1.1s</span><span class="agy-orch-call-state" data-state="error" title="错误">✗</span></div>
              <div class="agy-orch-call-detail"><pre class="agy-orch-call-error">agy: rate limit reached for this account; retry after 60s</pre></div>
            </div>
            <div class="agy-orch-call" data-state="done" data-open="false" data-mode="second-opinion">
              <div class="agy-orch-call-head"><span class="agy-orch-call-index">4</span><span class="agy-orch-call-tier" data-tier="second-opinion">第二意见</span><span class="agy-orch-call-model" title="m-second · high">m-second · high</span><span class="agy-orch-call-metrics" title="输入 240 · 命中缓存 0% (0) · 输出 32"><span class="agy-orch-call-metric">输入 240</span><span class="agy-orch-call-metric" data-hit="false"> · 命中缓存 0% (0)</span><span class="agy-orch-call-metric"> · 输出 32</span></span><span class="agy-orch-call-ms">1.4s</span><span class="agy-orch-call-state" data-state="done" title="完成">✓</span></div>
            </div>
          </div>
        </div>
      </section>
      <section class="agy-orch-sec agy-orch-panel-sec" data-sec="steps" data-open="true">
        <div class="agy-orch-sec-head">
          <button type="button" class="agy-orch-sec-toggle" aria-expanded="true"><span class="agy-orch-sec-chev">${chevronOpen}</span><span class="agy-orch-sec-title">步骤流</span><span class="agy-orch-sec-count">4</span></button>
        </div>
        <div class="agy-orch-sec-body">
          <div class="agy-orch-steps">
            <div class="agy-orch-step-item" data-seat="planner" data-state="DONE" data-open="false">
              <div class="agy-orch-step" role="button" tabindex="0" aria-expanded="false" title="点击查看详细" data-seat="planner" data-state="DONE"><span class="agy-orch-step-index">1</span><span class="agy-sr-only">完成</span><span class="agy-orch-step-role" data-role="planner">agy</span><span class="agy-orch-step-tool" title="read_file">read_file</span><span class="agy-orch-step-brief" title="src/session.js">src/session.js</span><span class="agy-orch-step-ms">120ms</span><span class="agy-orch-step-state" data-state="done" aria-hidden="true" title="完成">✓</span></div>
            </div>
            <div class="agy-orch-step-item" data-seat="executor" data-state="ACTIVE" data-open="false">
              <div class="agy-orch-step" role="button" tabindex="0" aria-expanded="false" title="点击查看详细" data-seat="executor" data-state="ACTIVE"><span class="agy-orch-step-index">2</span><span class="agy-sr-only">进行中</span><span class="agy-orch-step-role" data-role="executor">DSH</span><span class="agy-orch-step-tool" title="grep">grep</span><span class="agy-orch-step-brief" title="restoreSession 的调用点">restoreSession 的调用点</span><span class="agy-orch-step-ms" data-live="true">80ms</span><span class="agy-orch-step-state" data-state="running" aria-hidden="true" title="进行中">◌</span></div>
            </div>
            <div class="agy-orch-step-item" data-seat="executor" data-state="DONE" data-open="false">
              <div class="agy-orch-step" role="button" tabindex="0" aria-expanded="false" title="点击查看详细" data-seat="executor" data-state="DONE"><span class="agy-orch-step-index">3</span><span class="agy-sr-only">完成</span><span class="agy-orch-step-role" data-role="executor">DSH</span><span class="agy-orch-step-tool" title="write_file">write_file</span><span class="agy-orch-step-brief" title="src/session.js">src/session.js</span><span class="agy-orch-step-ms">42ms</span><span class="agy-orch-step-state" data-state="done" aria-hidden="true" title="完成">✓</span></div>
            </div>
            <div class="agy-orch-step-item" data-seat="executor" data-state="ERROR" data-open="true">
              <div class="agy-orch-step" role="button" tabindex="0" aria-expanded="true" title="点击查看详细" data-seat="executor" data-state="ERROR"><span class="agy-orch-step-index">4</span><span class="agy-sr-only">失败</span><span class="agy-orch-step-role" data-role="executor">DSH</span><span class="agy-orch-step-tool" title="bash">bash</span><span class="agy-orch-step-brief" title="npm test · 1 test failed: session restore rejects outside workspace">npm test<span class="agy-orch-step-detail-inline"> · 1 test failed: session restore rejects outside workspace</span></span><span class="agy-orch-step-ms">2.4s</span><span class="agy-orch-step-state" data-state="error" aria-hidden="true" title="失败">✗</span></div>
              <div class="agy-orch-step-detail"><div class="agy-orch-step-detail-tool">bash</div><div class="agy-orch-step-detail-brief">npm test</div><div class="agy-orch-step-detail-error">1 test failed: session restore rejects outside workspace</div></div>
            </div>
          </div>
        </div>
      </section>
    </div>
    <div class="agy-orch-foot"><div class="agy-orch-foot-meta">会话 7F3A2C1B</div><button type="button" class="agy-btn agy-btn-sm agy-btn-ghost agy-orch-copy-summary">${icon('copy', 12)}复制任务摘要</button></div>
  </div>`

const configPanel = `
  <div class="agy-orch">
    ${panelTop('config', false, true)}
    <div class="agy-orch-tabpanel">
      <div class="agy-orch-config-hero">
        <div class="agy-orch-config-hero-copy">
          <span class="agy-orch-config-hero-title">本任务生效配置</span>
          <span class="agy-orch-config-hero-hint">席位与预算来自本会话覆盖和全局默认；修改后下一次调用生效。</span>
        </div>
        <button type="button" class="agy-btn agy-btn-sm agy-btn-primary agy-orch-config-edit">打开快捷配置</button>
      </div>
      <div class="agy-orch-config-grid">
        <section class="agy-orch-sec agy-orch-panel-sec" data-sec="seats" data-open="true">
          <div class="agy-orch-sec-head">
            <button type="button" class="agy-orch-sec-toggle" aria-expanded="true"><span class="agy-orch-sec-chev">${chevronOpen}</span><span class="agy-orch-sec-title">席位</span><span class="agy-orch-sec-count">3</span><span class="agy-orch-sec-hint">点击任一席位打开快捷配置</span></button>
          </div>
          <div class="agy-orch-sec-body">
            <div class="agy-orch-seats">
              <button type="button" class="agy-orch-seat" data-tier="plan" data-live="true" data-enabled="true"><span class="agy-orch-seat-label">规划</span><span class="agy-orch-seat-model">gemini-4-hydrogen</span><span class="agy-meta-stack agy-orch-seat-meta"><span class="agy-orch-effort">high</span><span class="agy-orch-src" data-src="session">会话覆盖</span></span></button>
              <button type="button" class="agy-orch-seat" data-tier="consult" data-live="false" data-enabled="true"><span class="agy-orch-seat-label">快问</span><span class="agy-orch-seat-model">gemini-3.8-flash</span><span class="agy-meta-stack agy-orch-seat-meta"><span class="agy-orch-effort">low</span><span class="agy-orch-src" data-src="default">全局默认</span></span></button>
              <button type="button" class="agy-orch-seat" data-tier="review" data-live="false" data-enabled="false"><span class="agy-orch-seat-label">审核</span><span class="agy-orch-seat-model">gemini-4-hydrogen</span><span class="agy-meta-stack agy-orch-seat-meta"><span class="agy-orch-effort">已关闭</span><span class="agy-orch-src" data-src="cli">CLI 默认</span></span></button>
            </div>
          </div>
        </section>
        <section class="agy-orch-sec agy-orch-panel-sec" data-sec="budget" data-open="true">
          <div class="agy-orch-sec-head">
            <button type="button" class="agy-orch-sec-toggle" aria-expanded="true"><span class="agy-orch-sec-chev">${chevronOpen}</span><span class="agy-orch-sec-title">子代理预算</span></button>
          </div>
          <div class="agy-orch-sec-body">
            <div class="agy-orch-budget">
              <span class="agy-orch-fact">允许子代理</span>
              <span class="agy-orch-fact">并发 2</span>
              <span class="agy-orch-fact">深度 1</span>
              <span class="agy-orch-src" data-src="session">会话覆盖</span>
            </div>
            <div class="agy-orch-settings">
              <div class="agy-orch-settings-text"><span class="agy-orch-sec-title">全局默认</span><span class="agy-orch-sub">在插件页或快捷配置中修改三档路线。</span></div>
              <button type="button" class="agy-btn agy-btn-sm">打开快捷配置</button>
            </div>
          </div>
        </section>
      </div>
      <div class="agy-orch-inactive-note"><span>本会话已关闭反重力协同；以下为历史记录，不会继续轮询。</span><button type="button" class="agy-btn agy-btn-sm agy-orch-inactive-open">打开快捷配置</button></div>
    </div>
    <div class="agy-orch-foot"><div class="agy-orch-foot-meta">会话 7F3A2C1B</div><button type="button" class="agy-btn agy-btn-sm agy-btn-ghost agy-orch-copy-summary">${icon('copy', 12)}复制任务摘要</button></div>
  </div>`

const settingsNav = `
    <nav class="agy-settings-nav" aria-label="设置导航">
      <div class="agy-settings-nav-inner">
        <div class="agy-settings-nav-rail">
          <button type="button" class="agy-settings-nav-item" data-nav="overview" aria-current="step">${icon('gauge', 12)}<span>状态概览</span></button>
          <button type="button" class="agy-settings-nav-item" data-nav="models">${icon('spark', 12)}<span>模型与场景</span></button>
          <button type="button" class="agy-settings-nav-item" data-nav="behavior">${icon('sliders', 12)}<span>协同行为</span></button>
          <button type="button" class="agy-settings-nav-item" data-nav="review">${icon('shield', 12)}<span>评审与安全</span></button>
          <button type="button" class="agy-settings-nav-item" data-nav="diagnostics">${icon('activity', 12)}<span>诊断</span></button>
        </div>
        <div class="agy-settings-nav-meta">
          <span class="agy-settings-filter-wrap">
            <span class="agy-settings-filter-icon" aria-hidden="true">${icon('search', 12)}</span>
            <input type="search" class="agy-settings-filter" value="模型" placeholder="筛选设置项" aria-label="筛选设置项">
            <button type="button" class="agy-settings-filter-clear" aria-label="清除筛选" title="清除筛选">${icon('close', 12)}</button>
          </span>
          <span class="agy-settings-filter-count">2 个分组</span>
          <span class="agy-settings-nav-status" data-tone="ok" title="更改自动保存，下一次 agy 调用生效">已自动保存</span>
          <button type="button" class="agy-btn agy-btn-sm agy-btn-ghost agy-settings-nav-toggle">收起全部</button>
        </div>
      </div>
    </nav>`

const settingsCard = `
  <div class="agy-card">
    <div class="agy-head agy-hero">
      <span class="agy-hero-icon" aria-hidden="true">${icon('spark', 22)}</span>
      <span class="agy-hero-copy">
        <span class="agy-eyebrow"><span class="agy-eyebrow-cn">反重力协同</span> · <span class="agy-eyebrow-en">PLUGIN</span></span>
        <span class="agy-title">反重力协同（跨模式）</span>
        <span class="agy-desc">叠加在当前宿主预设之上的外部规划、评审与质量闸门层：可配置三档模型与思考强度、默认启用策略以及仓库与成本策略。</span>
      </span>
    </div>
    ${settingsNav}

    <section class="agy-group" data-group="overview" data-open="true">
      <div class="agy-group-head">
        <button type="button" class="agy-group-toggle" aria-expanded="true">
          <span class="agy-group-chev">${chevronOpen}</span>
          <span class="agy-group-title">状态概览</span>
          <span class="agy-group-hint">激活来源、自检摘要与今日用量</span>
        </button>
      </div>
      <div class="agy-group-body">
        <div class="agy-group-summary">
          <div class="agy-summary-item" data-summary="activation">
            <span class="agy-summary-label">${icon('activity', 14)}激活来源</span>
            <span class="agy-summary-value">已启用 · 全局默认</span>
          </div>
          <div class="agy-summary-item" data-summary="doctor">
            <span class="agy-summary-label">${icon('shield', 14)}自检摘要</span>
            <span class="agy-summary-value">8 项正常 · 1 项提醒 · 0 项异常</span>
          </div>
          <div class="agy-summary-item" data-summary="usage">
            <span class="agy-summary-label">${icon('gauge', 14)}今日用量</span>
            <span class="agy-summary-value">12 次调用 · 48.6k tokens · 缓存命中 67%</span>
          </div>
        </div>
        <div class="agy-overview-actions">
          <button type="button" class="agy-btn agy-btn-sm agy-overview-action" data-action="doctor">${icon('shield', 13)}运行自检</button>
          <button type="button" class="agy-btn agy-btn-sm agy-overview-action" data-action="stats">${icon('refresh', 13)}刷新用量</button>
          <span class="agy-hint agy-overview-autosave">更改自动保存，下一次 agy 调用生效</span>
        </div>
      </div>
    </section>

    <section class="agy-group" data-group="models" data-open="true">
      <div class="agy-group-head">
        <button type="button" class="agy-group-toggle" aria-expanded="true">
          <span class="agy-group-chev">${chevronOpen}</span>
          <span class="agy-group-title">模型与场景</span>
          <span class="agy-group-hint">三档模型、思考强度与一键场景</span>
        </button>
        <div class="agy-group-actions"><button type="button" class="agy-btn agy-btn-sm">重新读取本机模型</button></div>
      </div>
      <div class="agy-group-body">
        <div class="agy-matrix">
          <div class="agy-matrix-head" aria-hidden="true"><span>档位</span><span>模型</span><span>思考强度</span></div>
          ${tierRow('plan', '规划档', 'gemini-4-hydrogen', 'high')}
          ${tierRow('consult', '快问档', 'gemini-3.8-flash', 'low')}
          ${tierRow('review', '审核档', 'gemini-4-hydrogen', 'high')}
        </div>
        <div class="agy-tier-matrix-hints">
          <span class="agy-hint">输入可筛选；按 ↓ 选择后回车，或直接键入模型 id。</span>
          <span class="agy-hint">模型 id 以强度结尾（如 -high）时会自带强度，此时强度选项不生效。</span>
        </div>
        <div class="agy-tier">
          <div class="agy-row">
            <span class="agy-row-label">一键场景</span>
            <span class="agy-hint">点击场景卡片一次写入三档路线；只改模型与强度，不改开关。</span>
          </div>
          <div class="agy-scene-presets" role="group" aria-label="一键场景">
            ${scenePresetCard('快速省钱', 'frugal', '更省的模型组合', [['规划', 'flash · medium'], ['快问', 'flash · none'], ['审核', 'flash · medium']])}
            ${scenePresetCard('日常均衡', 'balanced', '日常的均衡组合', [['规划', 'hydrogen · high'], ['快问', 'flash · low'], ['审核', 'hydrogen · high']], true)}
            ${scenePresetCard('严格把关', 'strict', '更强的评审把关', [['规划', 'hydrogen · xhigh'], ['快问', 'hydrogen · medium'], ['审核', 'hydrogen · xhigh']])}
          </div>
        </div>
      </div>
    </section>

    <section class="agy-group" data-group="behavior" data-open="true">
      <div class="agy-group-head">
        <button type="button" class="agy-group-toggle" aria-expanded="true">
          <span class="agy-group-chev">${chevronOpen}</span>
          <span class="agy-group-title">协同行为</span>
          <span class="agy-group-hint">默认启用、子代理预算、开场与打断</span>
        </button>
      </div>
      <div class="agy-group-body">
        <div class="agy-tier">
          <div class="agy-row"><span class="agy-row-label">默认启用策略</span><span class="agy-hint">只决定没有显式开关的会话是否默认开启。</span></div>
          <label class="agy-check agy-switch"><input type="checkbox" role="switch" checked><span>全局默认：新会话默认开启</span></label>
          <div class="agy-field">
            <span class="agy-hint">按宿主预设默认启用（每行一个预设 id）</span>
            <textarea class="agy-textarea" rows="2">standard
ptc</textarea>
          </div>
        </div>
        <div class="agy-tier">
          <div class="agy-row"><span class="agy-row-label">默认子代理预算</span><span class="agy-hint">持久化保存后，新任务直接生效。</span></div>
          <label class="agy-check agy-switch"><input type="checkbox" role="switch" checked><span>允许派发子代理</span></label>
          <div class="agy-grid-2">
            <div class="agy-field"><span class="agy-hint">最大并发数</span><input class="agy-input" type="number" value="2"></div>
            <div class="agy-field"><span class="agy-hint">最大递归深度</span><input class="agy-input" type="number" value="1"></div>
          </div>
        </div>
        <div class="agy-tier">
          <div class="agy-row"><span class="agy-row-label">启动与打断</span><span class="agy-hint">全局设置，保存后对所有会话生效。</span></div>
          <label class="agy-check agy-switch"><input type="checkbox" role="switch" checked><span>沿用默认配置（跳过开场确认）</span></label>
          <label class="agy-check agy-switch"><input type="checkbox" role="switch" checked><span>发新消息时中止运行中的 agy</span></label>
        </div>
      </div>
    </section>

    <section class="agy-group" data-group="review" data-open="true">
      <div class="agy-group-head">
        <button type="button" class="agy-group-toggle" aria-expanded="true">
          <span class="agy-group-chev">${chevronOpen}</span>
          <span class="agy-group-title">评审与安全</span>
          <span class="agy-group-hint">预检命令、仓库策略与评审策略</span>
        </button>
      </div>
      <div class="agy-group-body agy-accordion-body">
        <div class="agy-accordion-inner">
          <div class="agy-policy-grid">
            <span class="agy-row-label">评审与安全策略</span>
            <section class="agy-policy-card" data-policy-card="trust">
              <span class="agy-policy-card-title">仓库信任与命令</span>
              ${switchLabel('允许读取仓库 .dsh-agy.json', true)}
              <div class="agy-policy-check-block">
                ${switchLabel('允许仓库预检命令', false)}
                <span class="agy-policy-badge">需信任仓库</span>
                <span class="agy-policy-warn">仓库中的命令会在本机执行；仅对可信仓库开启。</span>
              </div>
            </section>
            <section class="agy-policy-card" data-policy-card="cli">
              <span class="agy-policy-card-title">CLI 沙箱与工作区</span>
              ${switchLabel('禁用斜杠命令与 Skill 展开', true)}
              ${switchLabel('向 agy 透传 allowedRoots', true)}
            </section>
            <section class="agy-policy-card" data-policy-card="adaptive">
              <span class="agy-policy-card-title">自适应快审</span>
              ${switchLabel('文档改动走快问档', false)}
              ${switchLabel('极小源码改动也快审', false)}
            </section>
            <section class="agy-policy-card" data-policy-card="cost">
              <span class="agy-policy-card-title">成本护栏</span>
              <span class="agy-hint">软上限仅提醒，不拦截；0 表示不限制。</span>
            </section>
          </div>
        </div>
      </div>
    </section>

    <section class="agy-group" data-group="diagnostics" data-open="true">
      <div class="agy-group-head">
        <button type="button" class="agy-group-toggle" aria-expanded="true">
          <span class="agy-group-chev">${chevronOpen}</span>
          <span class="agy-group-title">诊断</span>
          <span class="agy-group-hint">完整自检与用量明细（仅手动触发）</span>
        </button>
      </div>
      <div class="agy-group-body">
        <div class="agy-tier">
          <div class="agy-row"><span class="agy-row-label">环境自检</span><span class="agy-hint">检查 CLI 版本、登录、模型目录与能力矩阵。</span></div>
          <div class="agy-actions"><button type="button" class="agy-btn agy-btn-sm">运行自检</button></div>
          <div class="agy-doctor">
            <div class="agy-doctor-toolbar">
              <span class="agy-doctor-summary">✓ 8 · ⚠ 1 · ✗ 0</span>
              <button type="button" class="agy-doctor-filter" aria-pressed="false">仅看提醒与异常</button>
              <button type="button" class="agy-btn agy-btn-sm agy-btn-ghost">复制原始报告</button>
            </div>
            <div class="agy-doctor-group" data-group="version">
              <span class="agy-doctor-group-title">版本</span>
              <div class="agy-doctor-item" data-status="ok"><span class="agy-doctor-glyph">✓</span><div class="agy-doctor-item-body"><span class="agy-doctor-item-label">可执行文件: ~/.local/antigravity/bin/agy</span><span class="agy-doctor-item-detail">版本 1.5.18</span></div></div>
              <div class="agy-doctor-item" data-status="warn"><span class="agy-doctor-glyph">⚠</span><div class="agy-doctor-item-body"><span class="agy-doctor-item-label">登录状态: 未登录 Antigravity</span><span class="agy-doctor-advice">在终端运行一次 agy 并完成 Google 登录。</span></div></div>
            </div>
          </div>
        </div>
        <div class="agy-tier">
          <div class="agy-row"><span class="agy-row-label">用量统计</span><span class="agy-hint">按今日 / 近 7 天汇总；超过软上限的指标标黄</span></div>
          <div class="agy-actions"><button type="button" class="agy-btn agy-btn-sm">刷新用量</button></div>
          <div class="agy-usage">
            <div class="agy-metrics">
              <div class="agy-metric-col">
                <span class="agy-metric-col-title">今日</span>
                <div class="agy-metric-grid">
                  ${metric('调用', '12')}
                  ${metric('输入', '28.4k', true)}
                  ${metric('输出', '2.1k')}
                  ${metric('思考', '6.4k')}
                  ${metric('命中缓存', '67%')}
                </div>
              </div>
              <div class="agy-metric-col">
                <span class="agy-metric-col-title">近 7 天</span>
                <div class="agy-metric-grid">
                  ${metric('调用', '86')}
                  ${metric('输入', '164k')}
                  ${metric('输出', '12.8k')}
                  ${metric('思考', '31.2k')}
                  ${metric('命中缓存', '61%')}
                </div>
              </div>
            </div>
            <div class="agy-usage-bars">
              <div class="agy-usage-bar-row" data-usage-metric="calls">
                <div class="agy-usage-bar-head"><span class="agy-usage-bar-label">调用 12 / 20</span><span class="agy-usage-bar-pct">60%</span></div>
                <div class="agy-usage-bar" data-tone="ok" role="progressbar" aria-valuenow="60" aria-valuemin="0" aria-valuemax="100"><span class="agy-usage-bar-fill" style="width:60%"></span></div>
              </div>
              <div class="agy-usage-bar-row" data-usage-metric="tokens">
                <div class="agy-usage-bar-head"><span class="agy-usage-bar-label">Tokens 28.4k / 20k</span><span class="agy-usage-bar-pct">100%</span></div>
                <div class="agy-usage-bar" data-tone="over" role="progressbar" aria-valuenow="100" aria-valuemin="0" aria-valuemax="100"><span class="agy-usage-bar-fill" style="width:100%"></span></div>
              </div>
              <div class="agy-usage-bar-row" data-usage-metric="cache">
                <div class="agy-usage-bar-head"><span class="agy-usage-bar-label">缓存命中率</span><span class="agy-usage-bar-pct">67%</span></div>
                <div class="agy-usage-bar" data-tone="info" role="progressbar" aria-valuenow="67" aria-valuemin="0" aria-valuemax="100"><span class="agy-usage-bar-fill" style="width:67%"></span></div>
              </div>
            </div>
            <span class="agy-metric-warn" role="status">⚠ 今日输入 token 已超过软上限 20k（仅提醒，不拦截）</span>
          </div>
        </div>
      </div>
    </section>
  </div>`

const quickDialog = `
  <div class="agy-modal agy-quick-modal" style="max-height:none;overflow:visible">
    <button type="button" class="agy-close" aria-label="关闭">${icon('close', 16)}</button>
    <div class="agy-quick-head">
      <span class="agy-quick-dialog-head">
        <span class="agy-quick-head-icon" aria-hidden="true">${icon('spark', 15)}</span>
        <span class="agy-quick-head-copy">
          <span class="agy-eyebrow"><span class="agy-eyebrow-cn">快捷配置</span> · <span class="agy-eyebrow-en">QUICK CONFIG</span></span>
          <span class="agy-quick-title">反重力快捷配置</span>
        </span>
      </span>
    </div>
    <div class="agy-quick-scope-bar">
      <div class="agy-quick-scope-row">
        <span class="agy-row-label">保存作用域</span>
        <div class="agy-quick-scope" role="group" aria-label="保存作用域" data-scope="session">
          <button type="button" class="agy-scope-option" aria-pressed="true">本会话</button>
          <button type="button" class="agy-scope-option" aria-pressed="false">全局默认</button>
        </div>
      </div>
      <span class="agy-hint agy-quick-scope-hint">「本会话」只写当前会话的覆盖；「全局默认」影响所有跟随默认的会话。</span>
    </div>
    <div class="agy-quick-sec">
      <span class="agy-row-label">反重力协同（跨模式）</span>
      <label class="agy-check agy-switch"><input type="checkbox" role="switch" checked><span>本会话开启反重力协同</span></label>
      <span class="agy-hint agy-quick-source">激活来源: 本会话覆盖</span>
    </div>
    <div class="agy-quick-presets">
      <span class="agy-hint">一键场景 · 选择后只写三档模型与思考强度</span>
      <div class="agy-quick-scene-grid" role="group" aria-label="一键场景">
        <div class="agy-scene-card-box" data-active="false">
          <button type="button" class="agy-scene-card" aria-pressed="false"><span class="agy-scene-card-label">快速省钱</span><span class="agy-scene-card-check"></span></button>
          <span class="agy-scene-tagline">更省的模型组合</span>
        </div>
        <div class="agy-scene-card-box" data-active="true">
          <button type="button" class="agy-scene-card" aria-pressed="true"><span class="agy-scene-card-label">日常均衡</span><span class="agy-scene-card-check">${icon('check', 12)}</span></button>
          <span class="agy-scene-tagline">日常的均衡组合</span>
          <div class="agy-scene-preview">
            <span class="agy-scene-preview-line">快问档: gemini-4-hydrogen · high → gemini-3.8-flash · low</span>
          </div>
        </div>
        <div class="agy-scene-card-box" data-active="false">
          <button type="button" class="agy-scene-card" aria-pressed="false"><span class="agy-scene-card-label">严格把关</span><span class="agy-scene-card-check"></span></button>
          <span class="agy-scene-tagline">更强的评审把关</span>
        </div>
      </div>
    </div>
    <div class="agy-quick-save-preview">
      <span class="agy-hint">保存将改动的档位路线</span>
      <button type="button" class="agy-quick-diff-line" data-tier="consult">快问档: gemini-4-hydrogen · high → gemini-3.8-flash · low</button>
    </div>
    <div class="agy-quick-sec">
      <span class="agy-quick-section-title">三档路线</span>
      ${quickTier('plan', '规划档', 'gemini-4-hydrogen', 'high')}
      ${quickTier('consult', '快问档', 'gemini-3.8-flash', 'low', true, false, true)}
      ${quickTier('review', '审核档', 'gemini-4-neon-high', 'high', true, true, false)}
      <div class="agy-actions"><button type="button" class="agy-btn agy-btn-sm">重新读取本机模型</button></div>
    </div>
    <details class="agy-quick-fold agy-quick-advanced" open>
      <summary><span class="agy-quick-fold-chev">${icon('chevron', 12)}</span><span class="agy-quick-fold-title">子代理与行为</span><span class="agy-hint">默认预算、开场与打断</span></summary>
      <div class="agy-quick-fold-body">
        <div class="agy-quick-sec">
          <label class="agy-check agy-switch"><input type="checkbox" role="switch" checked><span>允许派发子代理</span></label>
          <div class="agy-grid-2">
            <div class="agy-field"><span class="agy-hint">最大并发数</span><input class="agy-input" type="number" value="2"></div>
            <div class="agy-field"><span class="agy-hint">最大递归深度</span><input class="agy-input" type="number" value="1"></div>
          </div>
        </div>
        <div class="agy-quick-sec">
          <label class="agy-check agy-switch"><input type="checkbox" role="switch" checked><span>沿用默认配置（跳过开场确认）</span></label>
          <label class="agy-check agy-switch"><input type="checkbox" role="switch" checked><span>发新消息时中止运行中的 agy</span></label>
          <span class="agy-hint">启动与打断是全局设置，保存后对所有会话生效。</span>
        </div>
      </div>
    </details>
    <div class="agy-quick-repo-policy" data-status="trusted">
      <span class="agy-hint agy-quick-repo-policy-text">仓库策略：.dsh-agy.json 已生效</span>
    </div>
    <div class="agy-quick-foot">
      <div class="agy-quick-foot-info">
        <span class="agy-quick-dirty" role="status">未保存的修改</span>
        <span class="agy-quick-dirty-count">2 项改动</span>
        <button type="button" class="agy-btn agy-btn-sm agy-quick-revert">还原更改</button>
      </div>
      <div class="agy-actions agy-quick-foot-actions">
        <span class="agy-quick-shortcut">Ctrl/⌘ + Enter 保存</span>
        <button type="button" class="agy-btn agy-btn-primary">保存</button>
      </div>
    </div>
  </div>`

const toolCards = `
  <div class="preview-stack">
    <div class="agy-tool">
      <button type="button" class="agy-tool-head" data-tone="danger" aria-expanded="true">
        <span class="agy-tool-badge agy-tool-badge-review">REVIEW</span>
        <span class="agy-tool-title">agy_review</span>
        <span class="agy-tool-verdict agy-tool-verdict-fail">未通过</span>
        <span class="agy-tool-meta agy-tool-summary">2 阻塞 · 1 严重 · 4.2s · 1.2k tok</span>
        <span class="agy-tool-chev">${icon('chevron', 14)}</span>
      </button>
      <div class="agy-tool-body">
        <div>
          <div class="agy-tool-sec">问题 (3)</div>
          <div class="agy-tool-findings">
            ${finding('阻塞', 'blocker', 'src/session.js:142', '恢复会话时未校验工作区参数，可能读取越界路径。', '在 resolve 前校验路径必须位于 allowedRoots 内。')}
            ${finding('严重', 'major', 'src/panel.js:88', '轮询在窗口隐藏后仍会继续发送请求。', '监听 visibilitychange 并在隐藏时中止计时器。')}
            ${finding('次要', 'minor', 'src/quick.js:21', '保存按钮缺少禁用态的 aria-disabled 提示。', '')}
          </div>
        </div>
        <div>
          <div class="agy-tool-sec">送审内容</div>
          <pre class="agy-tool-pre">diff --git a/src/session.js b/src/session.js
@@ -138,6 +138,9 @@ export function restoreSession(id) {
-  const record = readRecord(id)
+  const record = readRecord(id)
+  if (!insideAllowedRoots(record.cwd)) {
+    throw new Error('cwd outside allowed roots')
+  }</pre>
        </div>
        <div class="agy-md-doc" data-md-mode="preview">
          <div class="agy-md-toolbar">
            <span class="agy-md-label">agy 回复</span>
            <div class="agy-md-modes" role="group" aria-label="Markdown 显示方式">
              <button type="button" class="agy-md-mode" data-md-mode="preview" aria-pressed="true">预览</button>
              <button type="button" class="agy-md-mode" data-md-mode="source" aria-pressed="false">Markdown</button>
            </div>
          </div>
          <div class="agy-tool-pre">
            <div class="agy-md-body">
              <h2 class="agy-md-h agy-md-h2">评审结论</h2>
              <p class="agy-md-p">发现 <strong class="agy-md-strong">1 项阻塞</strong> 与 2 项修复建议，请先处理越界路径校验。</p>
              <ul class="agy-md-list">
                <li class="agy-md-li"><p class="agy-md-p"><code class="agy-md-code-inline">src/session.js:142</code> 恢复会话前校验工作区路径。</p></li>
                <li class="agy-md-li"><p class="agy-md-p"><code class="agy-md-code-inline">src/panel.js:88</code> 在页面不可见时暂停轮询。</p></li>
              </ul>
            </div>
          </div>
        </div>
      </div>
      <div class="agy-tool-actions">
        <button type="button" class="agy-orch-copy agy-tool-export">复制为 Markdown</button>
        <button type="button" class="agy-orch-copy agy-tool-export">导出 JSON</button>
        <button type="button" class="agy-orch-copy agy-tool-copy">复制输出</button>
      </div>
    </div>

    <div class="agy-tool agy-tool-running" data-running="true">
      <div class="agy-tool-head agy-tool-head-static agy-tool-head-stack" data-tone="brand">
        <span class="agy-tool-live-dot" aria-hidden="true"></span>
        <span class="agy-tool-badge agy-tool-badge-review">审核</span>
        <span class="agy-tool-title">agy_review</span>
        <span class="agy-tool-meta" role="status" title="gemini-4-neon-high · 思考中 · 发送新消息可随时打断">gemini-4-neon-high · 思考中 · 发送新消息可随时打断</span>
        <span class="agy-tool-timer">1m 22s</span>
        <span class="agy-tool-head-actions">
          <button type="button" class="agy-tool-open-panel">看编排</button>
          <button type="button" class="agy-tool-abort">中止</button>
        </span>
      </div>
      <div class="agy-tool-activity agy-tool-activity-cap">当前活动: 步骤 15 · tool · DONE</div>
    </div>

    <div class="agy-tool">
      <button type="button" class="agy-tool-head" data-tone="success" aria-expanded="false">
        <span class="agy-tool-badge agy-tool-badge-review">REVIEW</span>
        <span class="agy-tool-title">agy_review</span>
        <span class="agy-tool-verdict agy-tool-verdict-pass">通过</span>
        <span class="agy-tool-meta agy-tool-summary">0 阻塞 · 2.8s · 860 tok</span>
        <span class="agy-tool-chev">${icon('chevron', 14)}</span>
      </button>
    </div>

    <div class="agy-tool">
      <button type="button" class="agy-tool-head" data-tone="danger" aria-expanded="true">
        <span class="agy-tool-badge agy-tool-badge-quick">QUICK</span>
        <span class="agy-tool-title">agy_consult</span>
        <span class="agy-tool-verdict agy-tool-verdict-fail">调用失败</span>
        <span class="agy-tool-meta agy-tool-summary">限流或额度已用尽</span>
        <span class="agy-tool-chev">${icon('chevron', 14)}</span>
      </button>
      <div class="agy-tool-body">
        <div class="agy-tool-error" data-category="rate-limit">
          <div class="agy-tool-error-hint">反重力对这次调用限流，或配额 / 额度已用尽。</div>
          <div class="agy-tool-error-advice">请等额度重置后再重试；插件不会自动重试被限流的调用。</div>
        </div>
        <details class="agy-tool-raw" open>
          <summary class="agy-tool-raw-toggle">原始输出</summary>
          <pre class="agy-tool-pre">agy: rate limit reached for this account; retry after 60s</pre>
        </details>
      </div>
    </div>
  </div>`

const statusViews = `
  <div class="preview-stack">
    <div class="agy-orch-status agy-status" data-state="error" data-tone="danger" role="alert">
      <div class="agy-status-view">
        <span class="agy-status-icon" aria-hidden="true">${icon('alert', 16)}</span>
        <div class="agy-status-copy">
          <div class="agy-status-title">编排数据暂时不可用</div>
          <div class="agy-status-desc">这次读取没有拿到快照；插件会在稍后自动重试，也可以立即重试。</div>
          <div class="agy-status-actions"><button type="button" class="agy-btn agy-btn-sm">立即重试</button></div>
        </div>
      </div>
    </div>
    <div class="agy-orch-status agy-status" data-state="loading" data-tone="brand" role="status" aria-busy="true">
      <div class="agy-status-view">
        <span class="agy-status-icon" aria-hidden="true">${icon('spark', 16)}</span>
        <div class="agy-status-copy">
          <div class="agy-status-title">正在读取编排数据</div>
          <div class="agy-skeleton" aria-hidden="true"><span class="agy-skeleton-bar"></span><span class="agy-skeleton-bar" data-span="2"></span><span class="agy-skeleton-bar" data-span="3"></span></div>
        </div>
      </div>
    </div>
    <div class="agy-orch-empty">
      <span class="agy-orch-empty-icon" aria-hidden="true">${icon('spark', 20)}</span>
      <div class="agy-orch-empty-copy">
        <div class="agy-orch-empty-title">还没有编排记录</div>
        <div class="agy-orch-sub">开启反重力协同后，一次 agy_consult 或 agy_review 就会把席位、闸门与调用轨迹带到这里。</div>
      </div>
      <button type="button" class="agy-btn agy-btn-sm">打开快捷配置</button>
    </div>
  </div>`

const previewChrome = `
:root{color-scheme:light}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body.preview{background:var(--agy-bg-2);color:var(--agy-text-1);font-family:var(--agy-font-sans);line-height:1.6;-webkit-font-smoothing:antialiased}
.preview-bar{position:sticky;top:0;z-index:100;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:14px 28px;border-bottom:1px solid var(--agy-border-2);background:color-mix(in srgb,var(--agy-bg-1) 88%,transparent);backdrop-filter:blur(14px)}
.preview-bar-left{display:flex;align-items:center;gap:12px;min-width:0}
.preview-mark{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:12px;background:var(--agy-gradient-brand);color:var(--agy-on-brand);box-shadow:0 10px 22px var(--agy-shadow-brand);flex:none}
.preview-bar-title{display:flex;flex-direction:column;gap:1px;min-width:0}
.preview-bar-title strong{font-family:var(--agy-font-display);font-size:16px;font-weight:700;letter-spacing:-.02em}
.preview-bar-title span{font-family:var(--agy-mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--agy-text-3)}
.preview-bar-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.preview-bar-group{display:inline-flex;align-items:center;gap:3px;padding:3px;border:1px solid var(--agy-border-2);border-radius:999px;background:var(--agy-bg-2)}
.preview-bar-group button{height:28px;padding:0 12px;border:none;border-radius:999px;background:transparent;color:var(--agy-text-2);font:inherit;font-size:12px;font-weight:600;cursor:pointer}
.preview-bar-group button[aria-pressed="true"]{background:var(--agy-bg-1);color:var(--agy-brand);box-shadow:0 1px 2px var(--agy-shadow-xs)}
.preview-wrap{max-width:1360px;margin:0 auto;padding:32px 28px 96px;display:flex;flex-direction:column;gap:44px}
.preview-sec{display:flex;flex-direction:column;gap:16px;min-width:0}
.preview-sec-head{display:flex;flex-direction:column;gap:4px}
.preview-sec-title{font-family:var(--agy-font-display);font-size:22px;line-height:1.25;font-weight:700;letter-spacing:-.03em}
.preview-sec-desc{font-size:13px;line-height:1.65;color:var(--agy-text-2);max-width:760px}
.preview-hostbar{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:16px 20px;border:1px solid var(--agy-border-2);border-radius:18px;background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.preview-hostbar-title{font-family:var(--agy-font-display);font-size:15px;font-weight:700;letter-spacing:-.01em}
.preview-hostbar-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.preview-settings{max-width:1000px}
.preview-settings .agy-settings-nav{top:66px}
.preview-two-col{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:24px;align-items:start}
.preview-two-col .agy-quick-foot{position:static}
.preview-stack{display:flex;flex-direction:column;gap:16px;min-width:0}
.preview-panel-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:20px;align-items:start}
.preview-side{display:flex;flex-direction:column;gap:8px;min-width:0}
.preview-side-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.preview-side-title{font-family:var(--agy-mono);font-size:10px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--agy-text-3)}
.preview-side-frame{min-width:0;border:1px solid var(--agy-border-2);border-radius:18px;overflow:hidden;background:var(--agy-bg-2);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.preview-side-frame>.agy-orch{height:100%}
.preview-note{font-size:12px;color:var(--agy-text-3)}
@media (max-width:1080px){.preview-two-col{grid-template-columns:minmax(0,1fr)}}
@media (max-width:640px){.preview-wrap{padding:22px 16px 72px}.preview-bar{padding:12px 16px}}
`

const previewScript = `
(function () {
  var root = document.documentElement
  var themeButtons = document.querySelectorAll('[data-theme-set]')
  themeButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      root.style.colorScheme = button.getAttribute('data-theme-set')
      themeButtons.forEach(function (other) { other.setAttribute('aria-pressed', String(other === button)) })
    })
  })
  var widthButtons = document.querySelectorAll('[data-width-set]')
  widthButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var width = button.getAttribute('data-width-set')
      document.querySelectorAll('.preview-side-frame').forEach(function (frame) {
        frame.style.width = width + 'px'
        frame.style.maxWidth = '100%'
      })
      widthButtons.forEach(function (other) { other.setAttribute('aria-pressed', String(other === button)) })
    })
  })
  var navItems = document.querySelectorAll('.agy-settings-nav-item')
  var scrollSettingsGroup = function (group) {
    var nav = document.querySelector('.agy-settings-nav')
    var reserved = 12
    if (nav) {
      var style = window.getComputedStyle(nav)
      var stickyTop = style.position === 'sticky' || style.position === 'fixed' ? (parseFloat(style.top) || 0) : 0
      reserved += stickyTop + nav.getBoundingClientRect().height
    }
    var y = window.scrollY + group.getBoundingClientRect().top - reserved
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' })
  }
  navItems.forEach(function (button) {
    button.addEventListener('click', function () {
      var id = button.getAttribute('data-nav')
      navItems.forEach(function (other) { other.removeAttribute('aria-current'); if (other === button) other.setAttribute('aria-current', 'step') })
      var group = document.querySelector('.agy-group[data-group="' + id + '"]')
      if (!group) return
      if (group.getAttribute('data-open') === 'false') {
        group.setAttribute('data-open', 'true')
        var toggle = group.querySelector('.agy-group-toggle')
        if (toggle) toggle.setAttribute('aria-expanded', 'true')
        var body = group.querySelector('.agy-group-body')
        if (body) body.hidden = false
      }
      scrollSettingsGroup(group)
    })
  })
  var navGroups = document.querySelectorAll('.agy-group[data-group]')
  navGroups.forEach(function (group) {
    var toggle = group.querySelector('.agy-group-toggle')
    if (!toggle) return
    toggle.addEventListener('click', function () {
      var open = group.getAttribute('data-open') !== 'false'
      group.setAttribute('data-open', String(!open))
      toggle.setAttribute('aria-expanded', String(!open))
      var body = group.querySelector('.agy-group-body')
      if (body) body.hidden = open
    })
  })
  var navAll = document.querySelector('.agy-settings-nav-toggle')
  if (navAll) {
    var expanded = true
    navAll.addEventListener('click', function () {
      expanded = !expanded
      navGroups.forEach(function (group) {
        group.setAttribute('data-open', String(expanded))
        var toggle = group.querySelector('.agy-group-toggle')
        if (toggle) toggle.setAttribute('aria-expanded', String(expanded))
        var body = group.querySelector('.agy-group-body')
        if (body) body.hidden = !expanded
      })
      navAll.textContent = expanded ? '收起全部' : '展开全部'
    })
  }
})()
`

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>深蓝鲸 · dsh-agy-mode UI 预览</title>
<style>
${agyCss}
</style>
<style>
${previewChrome}
</style>
</head>
<body class="preview">
<div class="preview-bar">
  <div class="preview-bar-left">
    <span class="preview-mark" aria-hidden="true">${icon('spark', 20)}</span>
    <span class="preview-bar-title"><strong>深蓝鲸 · dsh-agy-mode UI 预览</strong><span>DEEPSEEK BLUE · HOST LIGHT / DARK PREVIEW</span></span>
  </div>
  <div class="preview-bar-actions">
    <div class="preview-bar-group" role="group" aria-label="模拟宿主明暗">
      <button type="button" data-theme-set="light" aria-pressed="true">浅色 · 深蓝鲸</button>
      <button type="button" data-theme-set="dark" aria-pressed="false">深色 · 深蓝鲸夜</button>
    </div>
    <div class="preview-bar-group" role="group" aria-label="侧栏宽度">
      <button type="button" data-width-set="380" aria-pressed="true">380</button>
      <button type="button" data-width-set="320" aria-pressed="false">320</button>
      <button type="button" data-width-set="280" aria-pressed="false">280</button>
    </div>
  </div>
</div>
<main class="preview-wrap">
  <section class="preview-sec">
    <div class="preview-sec-head">
      <span class="agy-eyebrow">01 · CAPSULES &amp; ENTRY</span>
      <h2 class="preview-sec-title">胶囊与编排入口</h2>
      <p class="preview-sec-desc">克制的宿主蓝文字、中性柔底与胶囊圆角；运行中、闸门待处理与会话覆盖用三色圆点叠加表达，未开启时保持安静的灰态。点击开启态胶囊会先展开 280px 轻浮层：三色状态图例、本会话总开关、三场景切换与完整配置 / 编排直达，支持方向键与 Esc。</p>
    </div>
    <div class="preview-hostbar">
      <span class="preview-hostbar-title">会话标题栏 · Standard + agy</span>
      <div class="preview-hostbar-actions">
        <button type="button" class="agy-pill agy-pill-on" data-live="false" data-gate="false">
          <span class="agy-pill-tag">agy</span>
          <span class="agy-pill-model">gemini-4-hydrogen</span>
          <span class="agy-pill-sub">· 子代理 ×2</span>
        </button>
        <button type="button" class="agy-pill agy-pill-on" data-live="true" data-gate="true" data-override="true">
          <span class="agy-pill-dots"><span class="agy-pill-dot" data-kind="override"></span><span class="agy-pill-dot agy-pill-dot-live"></span><span class="agy-pill-dot agy-pill-dot-gate"></span></span>
          <span class="agy-pill-tag">agy</span>
          <span class="agy-pill-model">gemini-4-hydrogen</span>
          <span class="agy-pill-sub">· 子代理 ×2</span>
        </button>
        <button type="button" class="agy-pill agy-pill-off"><span class="agy-pill-tag">agy</span><span class="agy-pill-sub">· 关</span></button>
        <button type="button" class="agy-orch-pill"><span class="agy-orch-glyph" aria-hidden="true">◈</span><span>编排</span><span class="agy-orch-entry-count">2</span></button>
      </div>
    </div>
    <div class="preview-hostbar" style="align-items:flex-start">
      <span class="preview-hostbar-title">v1.2.6 · 胶囊轻浮层（方向键切换 · Esc / 外部点击关闭）</span>
      <div class="agy-pill-wrap">
        <div class="agy-pill-popover" role="dialog" aria-label="反重力协同状态与快捷操作" tabindex="-1" style="position:static;width:280px;max-width:none">
          <div class="agy-pill-pop-head">
            <span class="agy-pill-pop-title">反重力快捷配置</span>
            <span class="agy-pill-pop-hint">↑↓ 切换 · Esc 关闭</span>
          </div>
          <div class="agy-pill-legend" role="group" aria-label="状态图例">
            <span class="agy-pill-legend-item" data-kind="override" data-on="true"><span class="agy-pill-dot"></span><span>会话覆盖</span></span>
            <span class="agy-pill-legend-item" data-kind="live" data-on="true"><span class="agy-pill-dot"></span><span>运行中</span></span>
            <span class="agy-pill-legend-item" data-kind="gate" data-on="false"><span class="agy-pill-dot"></span><span>闸门待处理</span></span>
          </div>
          <label class="agy-switch agy-pill-switch">
            <span>本会话协同</span>
            <input type="checkbox" role="switch" checked>
          </label>
          <div class="agy-pill-scenes" role="group" aria-label="一键场景">
            <button type="button" class="agy-pill-scene" data-preset="frugal" aria-pressed="false">快速省钱</button>
            <button type="button" class="agy-pill-scene" data-preset="balanced" aria-pressed="true">日常均衡</button>
            <button type="button" class="agy-pill-scene" data-preset="strict" aria-pressed="false">严格把关</button>
          </div>
          <div class="agy-pill-pop-actions">
            <button type="button" class="agy-pill-action agy-pill-action-primary">完整快捷配置…</button>
            <button type="button" class="agy-pill-action">打开编排面板</button>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section class="preview-sec">
    <div class="preview-sec-head">
      <span class="agy-eyebrow">02 · PLUGINS PAGE</span>
      <h2 class="preview-sec-title">插件设置页</h2>
      <p class="preview-sec-desc">Hero 色带 + 吸顶设置导航（滚动定位、自动保存状态、过滤框、展开 / 收起全部）+ 可操作状态磁贴；场景卡与拆组策略卡统一到同一套 token；开关升级为胶囊拨动开关，宽容器展示 6 档强度分段条，窄容器回退原生 select；用量区展示软上限与缓存命中率进度条。</p>
    </div>
    <div class="preview-settings">${settingsCard}</div>
  </section>

  <section class="preview-sec">
    <div class="preview-sec-head">
      <span class="agy-eyebrow">03 · QUICK CONFIG &amp; TOOL CARDS</span>
      <h2 class="preview-sec-title">快捷配置弹窗与对话工具卡</h2>
      <p class="preview-sec-desc">弹窗支持 Ctrl/⌘ + Enter 保存、草稿还原与 Tab 焦点闭环；共享可搜索 Combobox 与模型后缀强度锁定；中性细线边框、中性渐变图标与吸附保存栏；可点击的差异行直达对应档位；工具卡用左侧语义色带与胶囊徽标表达结论。运行中卡片与审核结果卡共用同一套普通卡片样式，仅保留小绿点闪动，活动行在卡片下方独立显示，不覆盖步骤数，并保留看编排 / 中止与复制输出动作。</p>
    </div>
    <div class="preview-two-col">
      <div>${quickDialog}</div>
      <div class="preview-stack">
        ${toolCards}
        <div class="preview-sec-head" style="margin-top:8px"><span class="agy-eyebrow">STATUS VIEWS</span></div>
        ${statusViews}
      </div>
    </div>
  </section>

  <section class="preview-sec">
    <div class="preview-sec-head">
      <span class="agy-eyebrow">04 · ORCHESTRATION PANEL</span>
      <h2 class="preview-sec-title">编排面板：结论 / 过程 / 配置</h2>
      <p class="preview-sec-desc">结论页新增评审搜索（内嵌清除）、横向可滚筛选胶囊条、修复建议、折叠已解决卡与复制修复指令；过程页支持“仅看异常”、带序号、角色徽章与成功勾 / 错误叉的卡片式步骤与 agy 调用单行列表（分割线分隔、单行省略，调用行的输入 / 命中缓存 / 输出 / 思考直接内联显示，仅失败调用可点击查看错误详情）与窄栏元数据叠放；配置页紧凑吸顶头并增加生效配置引导；顶部宽度按钮可切换 380 / 320 / 280 检查窄栏布局。</p>
    </div>
    <div class="preview-panel-grid">
      ${panelFrame('Conclusion · 结论', conclusionPanel)}
      ${panelFrame('Process · 过程', processPanel)}
      ${panelFrame('Config · 配置', configPanel)}
    </div>
  </section>
</main>
<script>
${previewScript}
</script>
</body>
</html>
`

mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, html)
console.log(`wrote ${outFile} (${(html.length / 1024).toFixed(1)} KB)`)
