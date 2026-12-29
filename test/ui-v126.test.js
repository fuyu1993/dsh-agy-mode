import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// v1.2.6 UI-28 ~ UI-31: capsule popover, narrow metadata stacks, compact
// sticky header, running beam, capsule switches, accordion motion, segmented
// effort control and the synchronized static preview/documentation baseline.

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
const start = source.indexOf('const GLOBAL_STYLE = `')
const bodyStart = start + 'const GLOBAL_STYLE = `'.length
const end = source.indexOf('`\n', bodyStart)
assert.ok(start >= 0 && end > bodyStart, 'GLOBAL_STYLE must be present')
const css = source.slice(bodyStart, end)
const tokenBlock = css.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)?.[1] ?? ''
assert.ok(tokenBlock.length > 0, 'the token block must open the stylesheet')
const rest = css.slice(css.indexOf('\n}', css.indexOf(':root{')) + 2)

test('UI-28: popover, legend, compact header, filter bar and metadata stack contracts stay token-only', () => {
  assert.match(rest, /\.agy-pill-wrap\{position:relative;display:inline-flex/)
  assert.match(rest, /\.agy-pill-popover\{[^}]*width:280px;max-width:calc\(100vw - 16px\)/)
  assert.match(rest, /\.agy-pill-legend-item\[data-on="true"\]\{/)
  assert.match(rest, /\.agy-pill-scenes\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/)
  assert.match(rest, /\.agy-pill-action:focus-visible\{outline:var\(--agy-focus-ring\)/)
  assert.match(rest, /\.agy-meta-stack\{display:inline-flex;align-items:center;justify-content:flex-end/)
  assert.match(rest, /@container agy-orch \(max-width: 360px\)\{[^}]*\.agy-meta-stack:not\(\.agy-orch-seat-meta\):not\(\[data-open="true"\]\):not\(:hover\):not\(:focus-within\):not\(:focus\)>\*\+\*\{margin-inline-start:calc\(var\(--agy-space-2\) \* -1\)\}/)
  assert.match(rest, /\.agy-orch-seat:hover \.agy-orch-seat-meta>\*\+\*,\.agy-orch-seat:focus-visible \.agy-orch-seat-meta>\*\+\*/)
  assert.match(rest, /\.agy-orch-top\[data-compact="true"\]\{flex-direction:row;align-items:center/)
  assert.match(rest, /\.agy-orch-top\[data-compact="true"\] \.agy-orch-summary\{display:none\}/)
  assert.match(rest, /\.agy-orch-top\[data-compact="true"\] \.agy-orch-compactstatus\{display:inline-flex\}/)
  assert.match(rest, /\.agy-orch-filterbar\{[^}]*overflow-x:auto/)
  assert.match(rest, /\.agy-orch-review-searchwrap\{position:relative;display:flex/)
  assert.match(rest, /\.agy-orch-review-search-clear\{position:absolute/)
  assert.match(rest, /\.agy-model-list\{display:flex;flex-direction:column;box-sizing:border-box;max-height:168px;overflow:auto;padding:var\(--agy-space-1\);border:1px solid var\(--agy-border-1\);border-radius:var\(--agy-radius-sm\);background:var\(--agy-bg-1\);box-shadow:0 8px 24px var\(--agy-shadow-tint\);font-family:var\(--agy-font-sans\)\}/)
  assert.match(rest, /\.agy-model-list-floating\{position:absolute;top:calc\(100% \+ var\(--agy-space-1\)\);inset-inline-start:0;min-width:100%;z-index:30\}/)
  assert.match(rest, /\.agy-card,\.agy-overlay,[^{]*\.agy-model-list\{/)
  assert.ok(source.includes("closest('[aria-modal=\"true\"]')"), 'the list stays inside the nearest modal dialog when one exists')
  assert.ok(source.includes('createPortal('), 'the live combobox list portals out of document flow')
  assert.ok(source.includes("style: listStyle ?? { position: 'fixed', visibility: 'hidden', minWidth: 0 }"), 'the portal placeholder is hidden only while measuring')
  // Steps stay a flat hairline list: no section card frame, no leading colour
  // badge or pill, and the role stays plain muted mono text.
  assert.match(rest, /\.agy-orch-panel-plain\{padding:0;border:0;border-radius:0;background:transparent;box-shadow:none\}/)
  assert.match(rest, /\.agy-orch-panel-plain \.agy-orch-sec-chev\{width:16px;height:16px;background:transparent;color:var\(--agy-text-3\)\}/)
  assert.match(rest, /\.agy-orch-steps\{display:flex;flex-direction:column\}/)
  assert.match(rest, /\.agy-orch-step\+\.agy-orch-step\{border-top:1px solid var\(--agy-border-2\)\}/)
  assert.match(rest, /\.agy-orch-step-role\{[^}]*font-family:var\(--agy-mono\)[^}]*color:var\(--agy-text-3\)\}/)
  assert.equal(/\.agy-orch-step-dot\{/.test(rest), false, 'no leading status badge renders on a step row')
  assert.equal(/\.agy-orch-step\[data-seat=/.test(rest), false, 'no seat colour strip or tint remains on a step row')
  assert.equal(/\.agy-orch-step-role\{[^}]*(?:border:|background:)/.test(rest), false, 'the step role is plain text, not a pill badge')
  for (const marker of ['agy-pill-popover', 'agy-meta-stack', 'agy-orch-compactstatus', 'agy-orch-filterbar', 'agy-orch-step-role', 'agy-orch-panel-plain', 'agy-orch-review-search-clear']) {
    assert.ok(source.includes(marker), `${marker} is rendered by the bundle`)
  }
})

test('UI-30: switch, beam, accordion, effort segments and sliding indicators consume tokens and respect reduced motion', () => {
  assert.match(tokenBlock, /--agy-beam:conic-gradient\(from var\(--agy-beam-angle,0deg\),transparent 0deg 55%,var\(--agy-brand-bright\) 72%,transparent 88% 360deg\)/)
  assert.match(tokenBlock, /--agy-beam-mask:linear-gradient\(#000 0 0\) content-box,linear-gradient\(#000 0 0\)/)
  assert.equal(tokenBlock.includes('--agy-running-sweep'), false, 'no dedicated running-card sweep token remains')
  assert.equal(rest.includes('agy-running-'), false, 'the running card has no custom surface / sweep / ping animation')
  assert.equal(rest.includes('.agy-tool-status{'), false, 'no separate running status pill overrides the settled-card hierarchy')
  assert.equal(rest.includes('.agy-tool-activity-bar'), false, 'the activity line stays outside the running card')
  assert.match(rest, /\.agy-tool-head\[data-tone="brand"\]\{border-inline-start-color:var\(--agy-brand-bright\);background:var\(--agy-bg-1\)\}/)
  assert.match(rest, /\.agy-tool-live-dot\{width:7px;height:7px;border-radius:50%;flex:none;background:var\(--agy-success-fg\);animation:agy-pulse 1\.4s ease-in-out infinite\}/)
  assert.match(rest, /\.agy-orch-activity\[data-live="true"\]::before,\.agy-orch-seat\[data-live="true"\]::before\{[^}]*background:var\(--agy-beam\);/)
  assert.match(rest, /@keyframes agy-border-beam\{to\{--agy-beam-angle:360deg\}\}/)
  assert.match(rest, /\.agy-switch>input\[type="checkbox"\]\{appearance:none;-webkit-appearance:none;/)
  assert.match(rest, /\.agy-switch>input\[type="checkbox"\]:checked\{background:var\(--agy-brand-fill\);border-color:transparent\}/)
  assert.match(rest, /\.agy-switch>input\[type="checkbox"\]:checked::after\{transform:translateX\(12px\);background:var\(--agy-on-brand\)\}/)
  assert.match(rest, /\.agy-accordion-body\{display:grid;grid-template-rows:1fr;overflow:hidden;animation:agy-accordion-open/)
  assert.match(rest, /@keyframes agy-accordion-open\{from\{grid-template-rows:0fr;opacity:0\}to\{grid-template-rows:1fr;opacity:1\}\}/)
  assert.match(rest, /\.agy-effort-segments\{display:none;align-items:center;/)
  assert.match(rest, /@container agy-quick \(min-width: 561px\)\{[^}]*\.agy-quick-tier\{grid-template-columns:96px minmax\(0,1fr\) 252px\}[^}]*\.agy-effort-control>\.agy-effort-segments\{display:flex\}[^}]*\.agy-effort-control>\.agy-effort-select\{display:none\}/)
  assert.match(rest, /@container agy-settings \(min-width: 700px\)\{\s*\.agy-matrix-head,\.agy-tier-line\{[^}]*\}\s*\.agy-effort-control>\.agy-effort-segments\{display:flex\}\s*\.agy-effort-control>\.agy-effort-select\{display:none\}/)
  assert.match(rest, /\.agy-quick-scope::before\{[^}]*transition:transform var\(--agy-dur\)/)
  assert.match(rest, /\.agy-quick-scope\[data-scope="global"\]::before\{transform:translateX\(calc\(100% \+ 2px\)\)\}/)
  assert.match(rest, /\.agy-orch-tabs:has\(\.agy-orch-tab\[data-tab="process"\]\[aria-selected="true"\]\)::before\{transform:translateX/)
  assert.match(rest, /@media \(prefers-reduced-motion:reduce\)\{[\s\S]*?\.agy-orch-activity\[data-live="true"\]::before,\.agy-orch-seat\[data-live="true"\]::before\{display:none\}/)
  assert.match(rest, /@media \(forced-colors:active\)\{[\s\S]*?\.agy-orch-activity\[data-live="true"\]\{outline:2px solid Highlight;outline-offset:-1px\}/)
  assert.match(rest, /@media \(forced-colors:active\)\{[\s\S]*?\.agy-switch>input\[type="checkbox"\]:checked\{background:Highlight;forced-color-adjust:none\}/)
  assert.equal(rest.includes('light-dark('), false, 'component rules never use light-dark directly')
  assert.equal(/conic-gradient\(/.test(rest), false, 'the beam gradient lives in the token block only')
  for (const marker of ['agy-effort-segments', 'agy-accordion-inner', 'agy-pill-popover', 'agy-switch agy-pill-switch', 'agy-orch-finding-meta', 'agy-tool-live-dot']) {
    assert.ok(source.includes(marker), `${marker} is rendered`)
  }
})

test('UI-31: static preview covers every v1.2.5/v1.2.6 shape and embeds the live stylesheet', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-v126-preview-'))
  try {
    const out = join(dir, 'index.html')
    execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/ui-preview.mjs', import.meta.url)), '--out', out], { stdio: 'pipe' })
    const html = readFileSync(out, 'utf8')
    assert.ok(html.includes(css), 'preview embeds the current GLOBAL_STYLE verbatim')
    for (const marker of [
      'agy-pill-popover', 'agy-pill-legend-item', 'agy-pill-action', 'agy-switch agy-pill-switch',
      'agy-effort-segments', 'agy-effort-segment', 'agy-effort-select', 'agy-effort-lock',
      'agy-model-picker', 'agy-model-input-row', 'agy-model-list', 'agy-model-clear',
      'agy-model-list-floating',
      'agy-policy-grid', 'agy-policy-card', 'agy-policy-warn', 'agy-policy-badge',
      'agy-usage-bars', 'agy-usage-bar-row', 'agy-doctor-filter', 'agy-settings-filter',
      'agy-orch-finding-fix', 'agy-orch-resolved', 'agy-meta-stack agy-orch-finding-meta',
      'agy-orch-filterbar', 'agy-orch-review-searchwrap', 'agy-orch-review-search-clear',
      'agy-orch-compactstatus', 'agy-orch-step-role', 'agy-orch-panel-plain', 'agy-orch-seat-meta', 'agy-orch-call-metrics',
      'agy-tool agy-tool-running', 'agy-tool-live-dot', 'agy-tool-open-panel', 'agy-tool-copy',
      'agy-accordion-body', 'agy-accordion-inner', 'data-compact="true"',
    ]) {
      assert.ok(html.includes(marker), `preview must include ${marker}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('UI-31: LeiBox rationale and verification baseline record the v1.2.6 choices and boundaries', () => {
  const ux = readFileSync(new URL('../docs/UI-UX-LEIBOX.md', import.meta.url), 'utf8')
  const verification = readFileSync(new URL('../docs/VERIFICATION.md', import.meta.url), 'utf8')
  for (const term of ['Avatar Status Picker', 'Stacked Metadata Tags', 'Border Beam', 'Nitish Khagwal', 'Gabriel', 'Jakub Antalik', 'v1.2.6']) {
    assert.ok(ux.includes(term), `UI-UX-LEIBOX.md must record ${term}`)
  }
  for (const term of ['v1.2.6', '280 / 320 / 380 / 1024', '零横向溢出', '零控制台报错']) {
    assert.ok(verification.includes(term), `VERIFICATION.md must record ${term}`)
  }
})
