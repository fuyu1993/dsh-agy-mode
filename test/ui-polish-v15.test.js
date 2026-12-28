import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// UI-15 / UI-16 — Deep Blue Whale (深蓝鲸) visual system contracts.
//
// The old v1.2.3 polish guards described the neutral host-token skin. The
// Deep Blue Whale redesign keeps the same structural promises (compact tier
// matrix, folded quick-dialog sections, semantic status bands, sticky panel
// header, wide layout) while moving every colour, radius, shadow, font and
// motion value onto the self-contained --agy-* token layer.

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
const start = source.indexOf('const GLOBAL_STYLE = `')
const bodyStart = start + 'const GLOBAL_STYLE = `'.length
const end = source.indexOf('`\n', bodyStart)
assert.ok(start >= 0 && end > bodyStart, 'GLOBAL_STYLE must be present')
const css = source.slice(bodyStart, end)
const tokenBlock = css.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)?.[1] ?? ''
const rest = css.slice(css.indexOf('\n}', css.indexOf(':root{')) + 2)

const tokenValue = name => {
  const match = tokenBlock.match(new RegExp(`${name}:([^;]+);`))
  assert.ok(match, `${name} must exist in the token block`)
  return match[1]
}

test('UI-15 tokens: Deep Blue Whale palette, type scale, radii, spacing, shadows and motion', () => {
  // Palette anchors follow the DSH host: neutral white/grey surfaces, near-black
  // primary actions in light, near-white in dark, and a restrained host blue.
  assert.equal(tokenValue('--agy-bg-1'), 'light-dark(#ffffff,#232324)')
  assert.equal(tokenValue('--agy-bg-2'), 'light-dark(#f5f6f7,#151517)')
  assert.equal(tokenValue('--agy-bg-3'), 'light-dark(#ebeef2,#2c2c2e)')
  assert.equal(tokenValue('--agy-bg-muted'), 'light-dark(#f5f6f7,#353638)')
  assert.equal(tokenValue('--agy-text-1'), 'light-dark(#0f1115,#f9fafb)')
  assert.equal(tokenValue('--agy-text-2'), 'light-dark(#43454a,#cfd3d6)')
  assert.equal(tokenValue('--agy-border-1'), 'light-dark(rgba(0,0,0,.14),rgba(255,255,255,.16))')
  assert.equal(tokenValue('--agy-brand'), 'light-dark(#4868b2,#7aaaff)')
  assert.equal(tokenValue('--agy-brand-bright'), 'light-dark(#4176e6,#7aaaff)')
  assert.equal(tokenValue('--agy-brand-fill'), 'light-dark(#0f1115,#f9fafb)')
  assert.equal(tokenValue('--agy-on-brand'), 'light-dark(#ffffff,#0f1115)')
  assert.equal(tokenValue('--agy-brand-soft-bg'), 'light-dark(#ebeef2,#2c2c2e)')
  assert.equal(tokenValue('--agy-gradient-brand'), 'linear-gradient(135deg,var(--agy-brand-fill) 0%,var(--agy-brand-fill-hover) 100%)')

  // Semantic status colours, mapped to their soft surfaces.
  assert.equal(tokenValue('--agy-success-fg'), 'light-dark(#15803d,#4ed17e)')
  assert.equal(tokenValue('--agy-success-bg'), 'light-dark(#e6faed,#233c2c)')
  assert.equal(tokenValue('--agy-warning-fg'), 'light-dark(#9a5b00,#f7ad31)')
  assert.equal(tokenValue('--agy-warning-bg'), 'light-dark(#fef5e7,#27241f)')
  assert.equal(tokenValue('--agy-danger-fg'), 'light-dark(#c62727,#f25a5a)')
  assert.equal(tokenValue('--agy-danger-bg'), 'light-dark(#fee2e2,#3a1d1d)')

  // Type scale and the three font stacks from the prompt.
  for (const [name, value] of [
    ['--agy-fs-2xs', '10px'], ['--agy-fs-xs', '11px'], ['--agy-fs-sm', '12px'],
    ['--agy-fs-base', '13px'], ['--agy-fs-md', '14px'], ['--agy-fs-lg', '16px'], ['--agy-fs-xl', '20px'],
  ]) {
    assert.equal(tokenValue(name), value, `${name} takes its step on the type scale`)
  }
  assert.match(tokenValue('--agy-font-display'), /^"Avenir Next","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif$/)
  assert.match(tokenValue('--agy-font-sans'), /^"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif$/)
  assert.match(tokenValue('--agy-mono'), /^"SF Mono","Menlo","Monaco","Consolas","Liberation Mono",monospace$/)
  assert.equal(tokenValue('--agy-label-track'), '0.12em')
  assert.equal(tokenValue('--agy-lh-loose'), '1.65')

  // Radius scale: 8 / 12 / 18 / 999, with button, input, card and panel aliases.
  for (const [name, value] of [
    ['--agy-radius-xs', '8px'], ['--agy-radius-sm', '8px'], ['--agy-radius-md', '12px'],
    ['--agy-radius-lg', '18px'], ['--agy-radius-pill', '999px'],
    ['--agy-radius-btn', 'var(--agy-radius-pill)'], ['--agy-radius-input', 'var(--agy-radius-md)'],
    ['--agy-radius-card', 'var(--agy-radius-md)'], ['--agy-radius-panel', 'var(--agy-radius-lg)'],
  ]) {
    assert.equal(tokenValue(name), value, `${name} is part of the radius scale`)
  }

  // Spacing rhythm: 4 / 8 / 12 / 16 / 20 / 24, plus fluid card / section steps.
  for (const [name, value] of [
    ['--agy-space-1', '4px'], ['--agy-space-2', '8px'], ['--agy-space-3', '12px'],
    ['--agy-space-4', '16px'], ['--agy-space-5', '20px'], ['--agy-space-6', '24px'],
    ['--agy-card-pad', 'clamp(18px,2.6vw,24px)'], ['--agy-section-gap', 'clamp(20px,2.4vw,24px)'],
  ]) {
    assert.equal(tokenValue(name), value, `${name} keeps the spacing rhythm`)
  }

  // Neutral shadows, motion and info alias.
  assert.match(tokenValue('--agy-shadow-xs'), /^light-dark\(rgba\(15,17,21,\.06\),rgba\(0,0,0,\.45\)\)$/)
  assert.match(tokenValue('--agy-shadow-tint'), /^light-dark\(rgba\(15,17,21,\.06\),rgba\(0,0,0,\.5\)\)$/)
  assert.match(tokenValue('--agy-shadow-pop'), /^light-dark\(rgba\(15,17,21,\.20\),rgba\(0,0,0,\.72\)\)$/)
  assert.equal(tokenValue('--agy-dur-fast'), '160ms')
  assert.equal(tokenValue('--agy-dur'), '240ms')
  assert.match(tokenValue('--agy-ease'), /^cubic-bezier\(/)
  assert.equal(tokenValue('--agy-info-fg'), 'var(--agy-brand)')
  assert.equal(tokenValue('--agy-info-bg'), 'var(--agy-brand-soft-bg)')
  assert.equal(tokenValue('--agy-info-border'), 'var(--agy-brand-soft-border)')
  assert.match(tokenValue('--agy-focus-ring'), /^2px solid var\(--agy-focus\)$/)

  // Controls and the dialog frame grew together with the new scale.
  assert.match(css, /\.agy-input,\.agy-select\{[^}]*height:34px/)
  assert.match(css, /\.agy-btn,\.agy-btn-md\{height:32px/)
  assert.match(css, /\.agy-btn-sm,\.agy-orch-control,\.agy-tool-abort,\.agy-orch-copy\{height:28px/)
  assert.match(css, /\.agy-quick-modal\{width:min\(680px,100%\)/)
  assert.match(css, /\.agy-card\{[^}]*gap:var\(--agy-section-gap\)/)
  assert.match(css, /\.agy-card\{[^}]*container-type:inline-size;container-name:agy-settings/)
})

test('UI-15 design system: capsule controls, white-card surfaces and token-only visual values', () => {
  // The card is the "画框": 1px light-blue line, 18px radius and a soft blue shadow.
  assert.match(css, /\.agy-card\{[^}]*padding:var\(--agy-card-pad\)[^}]*border:1px solid var\(--agy-border-2\)[^}]*border-radius:var\(--agy-radius-panel\)[^}]*background:var\(--agy-surface-grad\)[^}]*box-shadow:0 1px 2px var\(--agy-shadow-xs\),0 20px 50px var\(--agy-shadow-tint\)/)
  // Hero: gradient rounded icon tile + mono uppercase eyebrow + bold display title.
  assert.match(css, /\.agy-hero\{flex-direction:row;align-items:center;gap:var\(--agy-space-3\)\}/)
  assert.match(css, /\.agy-hero-icon\{[^}]*border-radius:var\(--agy-radius-md\);background:var\(--agy-gradient-brand\);color:var\(--agy-on-brand\);box-shadow:0 10px 22px var\(--agy-shadow-brand\)\}/)
  assert.match(css, /\.agy-eyebrow\{[^}]*font-family:var\(--agy-mono\)[^}]*letter-spacing:var\(--agy-label-track\);text-transform:uppercase;color:var\(--agy-brand\)\}/)
  assert.match(css, /\.agy-title\{[^}]*font-family:var\(--agy-font-display\)[^}]*font-weight:700;letter-spacing:-\.03em/)
  assert.match(css, /\.agy-desc\{[^}]*line-height:var\(--agy-lh-loose\)/)
  // Every button family is a capsule sharing one base rule.
  assert.match(css, /\.agy-btn,\.agy-orch-control,\.agy-tool-abort,\.agy-orch-copy\{[^}]*border-radius:var\(--agy-radius-btn\)/)
  assert.match(css, /\.agy-btn-primary\{background-color:var\(--agy-brand-fill\);background-image:var\(--agy-gradient-brand\);[^}]*color:var\(--agy-on-brand\);box-shadow:0 8px 18px var\(--agy-shadow-brand\)\}/)
  assert.match(css, /\.agy-btn-primary:hover:not\(:disabled\)\{[^}]*box-shadow:0 10px 24px var\(--agy-shadow-brand\),0 2px 10px var\(--agy-shadow-hover\);transform:translateY\(-1px\)\}/)
  assert.match(css, /\.agy-btn-ghost,\.agy-tool-abort,\.agy-orch-copy\{background:transparent;border-color:transparent;color:var\(--agy-text-2\)\}/)
  assert.match(css, /\.agy-btn-danger\{color:var\(--agy-danger-fg\);border-color:var\(--agy-danger-border\);background:var\(--agy-bg-1\)\}/)
  // Inputs: 12px radius, light-blue line, brand focus halo.
  assert.match(css, /\.agy-input,\.agy-select\{[^}]*border-radius:var\(--agy-radius-input\)/)
  assert.match(css, /\.agy-input:focus-visible,\.agy-select:focus-visible,\.agy-textarea:focus-visible\{outline:none;border-color:var\(--agy-brand-bright\);box-shadow:0 0 0 3px var\(--agy-focus-halo\)\}/)
  // Capsules, chips and segmented options are all pill-shaped with soft selected states.
  assert.match(css, /\.agy-pill,\.agy-orch-pill\{[^}]*border-radius:var\(--agy-radius-pill\)/)
  assert.match(css, /\.agy-pill-on\{border-color:var\(--agy-brand-soft-border\);background:var\(--agy-brand-soft-bg\);box-shadow:0 2px 8px var\(--agy-shadow-tint\)\}/)
  assert.match(css, /\.agy-chip\{[^}]*border-radius:var\(--agy-radius-pill\)/)
  assert.match(css, /\.agy-chip-on\{border-color:var\(--agy-brand-soft-border\);color:var\(--agy-brand\);background:var\(--agy-brand-soft-bg\);font-weight:600\}/)
  assert.match(css, /\.agy-quick-scope\{[^}]*border-radius:var\(--agy-radius-pill\)/)
  assert.match(css, /\.agy-scope-option\[aria-pressed="true"\]\{border-color:var\(--agy-brand-soft-border\);background:var\(--agy-bg-1\);color:var\(--agy-brand\)/)
  // Modal: light-blue line, 4px brand top edge, 18px radius and pop shadow.
  assert.match(css, /\.agy-modal\{[^}]*border:1px solid var\(--agy-border-2\);border-radius:var\(--agy-radius-lg\);background:var\(--agy-bg-1\);box-shadow:0 24px 64px var\(--agy-shadow-pop\)/)
  assert.equal(/\.agy-modal\{[^}]*border-top:/.test(css), false, 'the modal has no coloured top strip')
  assert.match(css, /\.agy-overlay\{[^}]*background:var\(--agy-overlay\);backdrop-filter:blur\(4px\)/)
  // The scene cards use the gradient index and the selected soft-blue ring.
  assert.match(css, /\.agy-scene-card-box\[data-active="true"\]\{border-color:var\(--agy-brand-soft-border\);background:var\(--agy-brand-soft-bg\);box-shadow:0 0 0 3px var\(--agy-brand-halo\)\}/)
  assert.match(css, /\.agy-scene-card-label::before\{[^}]*content:counter\(agy-scene,decimal-leading-zero\)[^}]*background:var\(--agy-gradient-brand\);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent\}/)
  // Section cards stay white with the soft blue shadow, not flat gray boxes.
  assert.match(css, /\.agy-group\{[^}]*border-radius:var\(--agy-radius-panel\);background:var\(--agy-bg-1\);box-shadow:0 2px 8px var\(--agy-shadow-tint\)\}/)
  assert.match(css, /\.agy-orch-panel-sec\{padding:var\(--agy-space-4\);border:1px solid var\(--agy-border-2\);border-radius:var\(--agy-radius-panel\);background:var\(--agy-bg-1\);box-shadow:0 2px 8px var\(--agy-shadow-tint\)\}/)

  // No hard-coded radii or shadows remain outside the token block: radii use
  // the 8 / 12 / 18 / 999 scale (or 50% circles) and shadows compose tokens.
  const rawRadii = [...rest.matchAll(/border-radius:([^;}]+)/g)]
    .map(match => match[1].trim())
    .filter(value => !value.includes('var(--agy-') && value !== '0' && value !== '50%' && value !== 'inherit')
  assert.deepEqual([...new Set(rawRadii)], [], 'every border-radius outside the token block consumes a radius token')
  const rawShadows = [...rest.matchAll(/box-shadow:([^;}]+)/g)]
    .map(match => match[1].trim())
    .filter(value => /px/.test(value) && !value.includes('var(--agy-'))
  assert.deepEqual([...new Set(rawShadows)], [], 'every box-shadow composes shadow tokens')
  const rawFonts = [...rest.matchAll(/font-family:([^;}]+)/g)]
    .map(match => match[1].trim())
    .filter(value => !value.includes('var(--agy-') && value !== 'inherit')
  assert.deepEqual([...new Set(rawFonts)], [], 'every font-family consumes a font token')
  const rawFontSizes = [...rest.matchAll(/font-size:([^;}]+)/g)]
    .map(match => match[1].trim())
    .filter(value => !value.includes('var(--agy-'))
  assert.deepEqual([...new Set(rawFontSizes)], [], 'every font-size consumes the type scale')
})

test('UI-15 layout contracts: matrix fallback, folded scenes, the modal fold and entrance motion', () => {
  assert.match(css, /\.agy-sr-only\{position:absolute/)
  assert.match(css, /\.agy-group-summary\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/)
  assert.match(css, /\.agy-matrix-head\{display:grid;grid-template-columns:128px minmax\(0,1fr\) 112px/)
  assert.match(css, /\.agy-tier-line\{display:grid;grid-template-columns:128px minmax\(0,1fr\) 112px/)
  assert.match(css, /\.agy-tier-row\+\.agy-tier-row\{border-top:1px solid var\(--agy-border-2\)\}/)
  assert.match(css, /@container agy-settings \(max-width: 560px\) \{[\s\S]*?\.agy-tier-line\{grid-template-columns:minmax\(0,1fr\) 98px/)
  assert.match(css, /@container agy-settings \(max-width: 560px\) \{[\s\S]*?\.agy-group-summary\{grid-template-columns:minmax\(0,1fr\)\}/)

  // Scene routes stay in the DOM for aria-describedby, shown only for the
  // active card (or while it holds focus).
  assert.match(css, /\.agy-scene-preview\{display:none;/)
  assert.match(css, /\.agy-scene-card-box\[data-active="true"\] \.agy-scene-preview,\.agy-scene-card-box:focus-within \.agy-scene-preview\{display:flex\}/)
  assert.match(css, /\.agy-quick-scene-grid\{[^}]*align-items:start;counter-reset:agy-scene\}/)
  assert.match(css, /\.agy-quick-fold\{display:flex;flex-direction:column/)
  assert.match(css, /\.agy-quick-fold\[open\] \.agy-quick-fold-chev\{transform:rotate\(90deg\)\}/)
  // Quick-dialog sections are flat bands separated by a rule.
  assert.match(css, /\.agy-quick-sec\{[^}]*padding:var\(--agy-space-4\) 0 0;border:none;border-top:1px solid var\(--agy-border-2\)/)
  assert.match(css, /\.agy-quick-section-title\{[^}]*font-weight:700/)

  // Entrance motion + hover transitions; reduced motion turns both off.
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
  assert.match(css, /\.agy-orch-summary-gate\{padding:1px var\(--agy-space-2\);border-radius:var\(--agy-radius-pill\);font-weight:600/)
  assert.match(css, /\.agy-orch-summary-gate\[data-state="fail"\]\{color:var\(--agy-danger-fg\);background:var\(--agy-danger-bg\)\}/)
  assert.match(css, /\.agy-orch-gate\[data-state="fail"\]\{[^}]*border-inline-start-color:var\(--agy-danger-fg\)/)
  assert.match(css, /\.agy-orch-gate\[data-state="stale"\],\.agy-orch-gate\[data-state="dirty"\],\.agy-orch-gate\[data-state="stalled"\]\{/)
  assert.match(css, /\.agy-orch-gate\[data-state="accepted"\],\.agy-orch-gate\[data-state="clean"\]\{/)
  // Sticky top bar: zero top padding and zero top margin on the sticky block,
  // with negative margins that exactly cancel the panel's 16px inline padding.
  assert.match(css, /\.agy-orch-top\{position:sticky;top:0;z-index:3;[^}]*margin:0 -16px;padding:14px 16px 0;[^}]*background:var\(--agy-bg-2\)/)
  assert.match(css, /\.agy-orch\{[^}]*padding:0 16px 24px;/)
  assert.equal(/\.agy-orch-summary\{[^}]*margin:-/.test(css), false)
  assert.equal(/\.agy-orch-top\{[^}]*margin-top:-/.test(css), false)

  // Review-tier call rows follow the same info colour as their tool badges.
  assert.match(css, /\.agy-orch-call-tier\[data-tier="plan"\],\.agy-orch-call-tier\[data-tier="review"\]\{color:var\(--agy-info-fg\)\}/)
  assert.equal(/\.agy-orch-call-tier\[data-tier="review"\]\{[^}]*--agy-warning-fg/.test(css), false)

  // The reviewing gate state has its own pill / tinted-card treatment.
  assert.match(css, /\.agy-orch-summary-gate\[data-state="reviewing"\]\{color:var\(--agy-info-fg\);background:var\(--agy-info-bg\)\}/)
  assert.match(css, /\.agy-orch-gate\[data-state="reviewing"\]\{[^}]*background:color-mix\(in srgb,var\(--agy-info-bg\)/)
  assert.match(css, /\.agy-orch-gate\[data-state="reviewing"\] \.agy-orch-gate-state\{color:var\(--agy-info-fg\)\}/)
  assert.match(css, /\.agy-orch-gate\[data-state="reviewing"\] \.agy-orch-gate-next-title\{color:var\(--agy-info-fg\)\}/)
  // Forced colours keep the pill boundary and the active scene card.
  assert.match(css, /\.agy-orch-summary-gate[^{]*\{border:1px solid CanvasText\}/)
  assert.match(css, /\.agy-scene-card-box\[data-active="true"\][^{]*\{outline:2px solid Highlight/)

  // The review paragraph no longer collides with the sticky panel header.
  assert.match(css, /\.agy-orch-review-summary\{font-size:var\(--agy-fs-sm\);line-height:18px;color:var\(--agy-text-2\)\}/)
  assert.equal(/\.agy-orch-summary\{font-size/.test(css), false)

  // Wide-screen rows top-align so an expanded combobox never shifts siblings.
  assert.match(css, /\.agy-tier-line\{display:grid;grid-template-columns:128px minmax\(0,1fr\) 112px;gap:var\(--agy-space-3\);align-items:start;min-width:0\}/)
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
    'heroEyebrow', 'quickEyebrow', 'orchEyebrow',
  ]) {
    assert.equal(source.split(`      ${key}:`).length - 1, 2, `${key} must have one zh and one en entry`)
  }
})

test('UI-16 layout: tab panels hide cleanly, the wide grid engages at 720px and plan progress has tokens', () => {
  assert.match(css, /\.agy-orch-tabpanel\[hidden\]\{display:none!important\}/)
  assert.match(css, /\.agy-orch-tabs\{display:flex;align-items:stretch;/)
  // Deep Blue Whale tabs: soft-blue selected surface, brand text, top-rounded
  // corners and no underline.
  assert.match(css, /\.agy-orch-tab\{[^}]*border-radius:var\(--agy-radius-md\) var\(--agy-radius-md\) 0 0;[^}]*background:transparent;color:var\(--agy-text-2\)/)
  assert.match(css, /\.agy-orch-tab\[aria-selected="true"\]\{color:var\(--agy-brand\);background:var\(--agy-brand-soft-bg\);font-weight:700\}/)
  assert.equal(/\.agy-orch-tab\[aria-selected="true"\]\{[^}]*border-bottom/.test(css), false, 'selected tabs are not underlined')
  assert.match(css, /\.agy-orch-tab-badge\{[^}]*background:var\(--agy-brand-fill\);color:var\(--agy-on-brand\)/)
  assert.match(css, /@container agy-orch \(min-width: 720px\) \{[\s\S]*?\.agy-orch-conclusion-grid\[data-cols="2"\]\{display:grid;grid-template-columns:minmax\(0,1\.1fr\) minmax\(0,\.9fr\)/)
  assert.match(css, /@container agy-orch \(min-width: 720px\) \{[\s\S]*?\.agy-orch-config-grid\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/)
  assert.match(css, /\.agy-orch-tabpanel\{display:flex;flex-direction:column;gap:var\(--agy-space-4\);min-width:0\}/)
  assert.match(css, /@container agy-orch \(max-width: 560px\) \{\n\.agy-orch-summary-usage\{display:none\}\n\}/)
  assert.match(css, /\.agy-orch-progressbar\{height:8px;border-radius:var\(--agy-radius-pill\);background:var\(--agy-bg-3\);overflow:hidden\}/)
  assert.match(css, /\.agy-orch-progressbar-fill\{display:block;height:100%;border-radius:inherit;background:var\(--agy-gradient-brand\)\}/)
  assert.match(css, /\.agy-orch-plan-details\[open\] \.agy-orch-plan-summary-chev\{transform:rotate\(90deg\)\}/)
  assert.match(css, /\.agy-orch-gate-review-link\{/)
  assert.match(css, /\.agy-orch-usage-card\{/)
  assert.match(css, /\.agy-orch-empty-icon\{[^}]*background:var\(--agy-gradient-brand\)/)
  // Forced colours keep the selected tab and progress bar visible.
  assert.match(css, /\.agy-orch-tab\[aria-selected="true"\]\{outline:2px solid Highlight/)
  assert.match(css, /\.agy-orch-progressbar-fill,\.agy-orch-tab-live\{background:Highlight;forced-color-adjust:none\}/)
  assert.match(css, /\.agy-orch-tab-badge,\.agy-orch-progressbar\{border:1px solid CanvasText\}/)
})
