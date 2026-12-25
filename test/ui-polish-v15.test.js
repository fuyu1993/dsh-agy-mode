import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// UI-15 (v1.2.3 visual polish): contracts for the larger type scale, the
// semantic info colour, the compact settings matrix, the folded quick dialog
// and the status bands shared by the orchestration panel and the tool cards.

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
const start = source.indexOf('const GLOBAL_STYLE = `')
const bodyStart = start + 'const GLOBAL_STYLE = `'.length
const end = source.indexOf('`\n', bodyStart)
assert.ok(start >= 0 && end > bodyStart, 'GLOBAL_STYLE must be present')
const css = source.slice(bodyStart, end)
const tokenBlock = css.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)?.[1] ?? ''

const tokenValue = name => {
  const match = tokenBlock.match(new RegExp(`${name}:([^;]+);`))
  assert.ok(match, `${name} must exist in the token block`)
  return match[1]
}

test('UI-15 tokens: the type scale grows, controls get roomier and info/motion tokens exist', () => {
  for (const [name, value] of [
    ['--agy-fs-2xs', '10px'], ['--agy-fs-xs', '11px'], ['--agy-fs-sm', '12px'],
    ['--agy-fs-base', '13px'], ['--agy-fs-md', '14px'], ['--agy-fs-lg', '16px'], ['--agy-fs-xl', '19px'],
  ]) {
    assert.equal(tokenValue(name), value, `${name} takes its new step on the scale`)
  }
  assert.equal(tokenValue('--agy-info-fg'), 'var(--agy-brand)')
  assert.equal(tokenValue('--agy-info-bg'), 'var(--agy-brand-soft-bg)')
  assert.equal(tokenValue('--agy-info-border'), 'var(--agy-brand-soft-border)')
  assert.match(tokenValue('--agy-dur-fast'), /^\d+ms$/)
  assert.match(tokenValue('--agy-ease'), /^cubic-bezier\(/)

  // Controls and the dialog frame grew together with the text.
  assert.match(css, /\.agy-input,\.agy-select\{[^}]*height:32px/)
  assert.match(css, /\.agy-btn,\.agy-btn-md\{height:30px/)
  assert.match(css, /\.agy-btn-sm,\.agy-orch-control,\.agy-tool-abort,\.agy-orch-copy\{height:28px/)
  assert.match(css, /\.agy-quick-modal\{width:min\(680px,100%\)/)
  assert.match(css, /\.agy-card\{[^}]*gap:18px/)
  assert.match(css, /\.agy-card\{[^}]*container-type:inline-size;container-name:agy-settings/)
})

test('UI-15 layout contracts: matrix fallback, folded scenes, the modal fold and entrance motion', () => {
  assert.match(css, /\.agy-sr-only\{position:absolute/)
  assert.match(css, /\.agy-hero\{flex-direction:row/)
  assert.match(css, /\.agy-group-summary\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/)
  assert.match(css, /\.agy-matrix-head\{display:grid;grid-template-columns:128px minmax\(0,1fr\) 112px/)
  assert.match(css, /\.agy-tier-line\{display:grid;grid-template-columns:128px minmax\(0,1fr\) 112px/)
  assert.match(css, /\.agy-tier-row\+\.agy-tier-row\{border-top:/)
  assert.match(css, /@container agy-settings \(max-width: 560px\) \{[\s\S]*?\.agy-tier-line\{grid-template-columns:minmax\(0,1fr\) 98px/)
  assert.match(css, /@container agy-settings \(max-width: 560px\) \{[\s\S]*?\.agy-group-summary\{grid-template-columns:minmax\(0,1fr\)\}/)

  // The scene routes stay in the DOM for aria-describedby, but only show for
  // the active card (or while it holds focus).
  assert.match(css, /\.agy-scene-preview\{display:none;/)
  assert.match(css, /\.agy-scene-card-box\[data-active="true"\] \.agy-scene-preview,\.agy-scene-card-box:focus-within \.agy-scene-preview\{display:flex\}/)
  assert.match(css, /\.agy-quick-scene-grid\{[^}]*align-items:start/)
  assert.match(css, /\.agy-quick-fold\{display:flex;flex-direction:column/)
  assert.match(css, /\.agy-quick-fold\[open\] \.agy-quick-fold-chev\{transform:rotate\(90deg\)\}/)
  assert.match(css, /\.agy-quick-fold\[open\]/)
  // The old nested cards became flat sections separated by a rule.
  assert.match(css, /\.agy-quick-sec\{[^}]*padding:14px 0 0;border:none;border-top:1px solid var\(--agy-border-2\)/)
  assert.match(css, /\.agy-quick-section-title\{[^}]*font-weight:600/)

  // Entrance motion + hover transitions; the existing reduced-motion guard
  // turns both off for every agy-* element.
  assert.match(css, /@keyframes agy-rise-in\{/)
  assert.match(css, /@keyframes agy-fade-in\{/)
  assert.match(css, /animation:agy-rise-in var\(--agy-dur\) var\(--agy-ease\)/)
  assert.match(css, /transition:background-color var\(--agy-dur-fast\) var\(--agy-ease\)/)
})

test('UI-15 semantic colours: verdict tones drive the strip, review uses info rather than warning', () => {
  for (const tone of ['success', 'warning', 'danger', 'brand']) {
    assert.match(css, new RegExp(`\\.agy-tool-head\\[data-tone="${tone}"\\]\\{`), `${tone} tool tone rule exists`)
  }
  assert.match(css, /\.agy-tool-head\{[^}]*border-inline-start:3px solid var\(--agy-border-1\)/)
  assert.match(css, /\.agy-tool-badge-plan,\.agy-tool-badge-review\{color:var\(--agy-info-fg\)/)
  assert.equal(
    /\.agy-tool-badge-review\{[^}]*--agy-warning-fg/.test(css), false,
    'a normal review tier must not look like a warning',
  )
  assert.match(css, /\.agy-orch-summary-gate\{padding:1px 8px;border-radius:var\(--agy-radius-pill\);font-weight:600\}/)
  assert.match(css, /\.agy-orch-summary-gate\[data-state="fail"\]\{color:var\(--agy-danger-fg\);background:var\(--agy-danger-bg\)\}/)
  assert.match(css, /\.agy-orch-gate\[data-state="fail"\]\{[^}]*border-inline-start-color:var\(--agy-danger-fg\)/)
  assert.match(css, /\.agy-orch-gate\[data-state="stale"\],\.agy-orch-gate\[data-state="dirty"\],\.agy-orch-gate\[data-state="stalled"\]\{/)
  assert.match(css, /\.agy-orch-gate\[data-state="accepted"\],\.agy-orch-gate\[data-state="clean"\]\{/)
  assert.match(css, /\.agy-orch-top\{position:sticky;top:0;z-index:3;[^}]*background:var\(--agy-bg-2\)/)
  assert.match(css, /\.agy-orch-tabs\{display:flex;/)
  assert.match(css, /\.agy-orch-panel-sec\{padding-top:16px;border-top:1px solid var\(--agy-border-2\)\}/)
  // Sticky top:0 positions the margin box. The scrollport's top padding and
  // the header's top margin must both be zero, otherwise scrolled content
  // leaks through a strip above the summary (the gate "下一步" line showed there).
  assert.match(css, /\.agy-orch\{[^}]*padding:0 14px 18px;/)
  assert.match(css, /\.agy-orch-top\{[^}]*margin:0 -14px;padding:10px 14px 0;/)
  assert.equal(/\.agy-orch-summary\{[^}]*margin:-12px/.test(css), false)
  assert.equal(/\.agy-orch-top\{[^}]*margin-top:-12px/.test(css), false)

  // Review-tier call rows follow the same info colour as their tool badges.
  assert.match(css, /\.agy-orch-call-tier\[data-tier="plan"\],\.agy-orch-call-tier\[data-tier="review"\]\{color:var\(--agy-info-fg\)\}/)
  assert.equal(/\.agy-orch-call-tier\[data-tier="review"\]\{[^}]*--agy-warning-fg/.test(css), false)

  // The reviewing gate state has its own pill / tinted-card treatment.
  assert.match(css, /\.agy-orch-summary-gate\[data-state="reviewing"\]\{color:var\(--agy-info-fg\);background:var\(--agy-info-bg\)\}/)
  assert.match(css, /\.agy-orch-gate\[data-state="reviewing"\]\{[^}]*background:color-mix\(in srgb,var\(--agy-info-bg\)/)
  assert.match(css, /\.agy-orch-gate\[data-state="reviewing"\] \.agy-orch-gate-state\{color:var\(--agy-info-fg\)\}/)
  assert.match(css, /\.agy-orch-gate\[data-state="reviewing"\] \.agy-orch-gate-next-title\{color:var\(--agy-info-fg\)\}/)
  // Forced colours keep the new pill boundary and the active scene card.
  assert.match(css, /\.agy-orch-summary-gate[^{]*\{border:1px solid CanvasText\}/)
  assert.match(css, /\.agy-scene-card-box\[data-active="true"\][^{]*\{outline:2px solid Highlight/)

  // The review paragraph no longer collides with the sticky panel header.
  assert.match(css, /\.agy-orch-review-summary\{font-size:var\(--agy-fs-sm\);line-height:18px;color:var\(--agy-text-2\)\}/)
  assert.equal(/\.agy-orch-summary\{font-size/.test(css), false)

  // Wide-screen rows top-align so an expanded combobox never shifts its siblings.
  assert.match(css, /\.agy-tier-line\{display:grid;grid-template-columns:128px minmax\(0,1fr\) 112px;gap:10px;align-items:start;min-width:0\}/)
  assert.match(css, /\.agy-tier-enable\{[^}]*min-height:32px/)
  // Superseded rules stay deleted.
  assert.equal(/\.agy-tier-head\{/.test(css), false)
  assert.equal(/\.agy-scene-card\[aria-pressed="true"\]::after/.test(css), false)
})

test('UI-15 localization: every new label exists in both zh and en dictionaries', () => {
  for (const key of [
    'matrixTier',
    'presetTaglineFrugal', 'presetTaglineBalanced', 'presetTaglineStrict',
    'quickGlobalOn', 'quickGlobalOff', 'quickAdvancedTitle', 'quickAdvancedHint', 'quickRoutesTitle',
    'cmdCurrentActive', 'cmdPickTier',
  ]) {
    assert.equal(source.split(`      ${key}:`).length - 1, 2, `${key} must have one zh and one en entry`)
  }
})


test('UI-16 layout: tab panels hide cleanly, the wide grid engages at 720px and plan progress has tokens', () => {
  assert.match(css, /\.agy-orch-tabpanel\[hidden\]\{display:none!important\}/)
  assert.match(css, /\.agy-orch-tabs\{display:flex;/)
  assert.match(css, /\.agy-orch-tab\[aria-selected="true"\]\{[^}]*border-bottom-color:var\(--agy-brand\)/)
  assert.match(css, /@container agy-orch \(min-width: 720px\) \{[\s\S]*?\.agy-orch-conclusion-grid\[data-cols="2"\]\{display:grid;grid-template-columns:minmax\(0,1\.1fr\) minmax\(0,\.9fr\)/)
  assert.match(css, /@container agy-orch \(min-width: 720px\) \{[\s\S]*?\.agy-orch-config-grid>\.agy-orch-panel-sec\{padding-top:0;border-top:none\}/)
  assert.match(css, /\.agy-orch-tabpanel\{display:flex;flex-direction:column;gap:16px;min-width:0\}/)
  assert.match(css, /@container agy-orch \(min-width: 720px\) \{[\s\S]*?\.agy-orch-config-grid\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/)
  assert.match(css, /@container agy-orch \(max-width: 560px\) \{\n\.agy-orch-summary-usage\{display:none\}\n\}/)
  assert.match(css, /\.agy-orch-progressbar\{[^}]*background:var\(--agy-bg-3\)/)
  assert.match(css, /\.agy-orch-progressbar-fill\{[^}]*background:var\(--agy-success-fg\)/)
  assert.match(css, /\.agy-orch-plan-details\[open\] \.agy-orch-plan-summary-chev\{transform:rotate\(90deg\)\}/)
  assert.match(css, /\.agy-orch-gate-review-link\{/)
  assert.match(css, /\.agy-orch-usage-card\{/)
  assert.match(css, /\.agy-orch-empty-icon\{/)
  // forced colours keep the selected tab and progress bar visible
  assert.match(css, /\.agy-orch-tab\[aria-selected="true"\]\{outline:2px solid Highlight/)
  assert.match(css, /\.agy-orch-progressbar-fill,\.agy-orch-tab-live\{background:Highlight;forced-color-adjust:none\}/)
  assert.match(css, /\.agy-orch-tab-badge,\.agy-orch-progressbar\{border:1px solid CanvasText\}/)
})
