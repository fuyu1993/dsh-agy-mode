import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// v1.2.4 UI follow-up: a compact density scope tightens every plugin surface,
// and scene cards keep their route preview outside the selectable button so
// host button height rules can never clip or overlap the three-tier list.

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
const start = source.indexOf('const GLOBAL_STYLE = `') + 'const GLOBAL_STYLE = `'.length
const end = source.indexOf('`\n', start)
const css = source.slice(start, end)
const densityAt = css.indexOf('/* ===== compact density:')
const density = densityAt >= 0 ? css.slice(densityAt) : ''

test('v1.2.4 density: compact scope tightens type, spacing, controls and card layout on every surface', () => {
  assert.ok(densityAt > 0, 'the compact density block must be appended to GLOBAL_STYLE')
  assert.match(density, /\.agy-card,\.agy-overlay,\.agy-pill,\.agy-orch-pill,\.agy-orch,\.agy-orch-status,\.agy-tool,\.agy-orch-settings,\.agy-orch-tab-chip\{/)
  for (const declaration of [
    '--agy-space-3:9px;',
    '--agy-card-pad:clamp(14px,2vw,18px);',
    '--agy-section-gap:clamp(14px,1.8vw,18px);',
    '--agy-fs-sm:11px;',
    '--agy-fs-base:12px;',
    '--agy-fs-md:13px;',
    '--agy-fs-lg:14px;',
    '--agy-fs-xl:16px;',
    '--agy-fs-hero:clamp(19px,2vw,22px);',
  ]) assert.ok(density.includes(declaration), `${declaration} is part of the compact density scope`)
  for (const rule of [
    '.agy-input,.agy-select{height:30px;',
    '.agy-btn,.agy-btn-md{height:28px;',
    '.agy-btn-sm,.agy-orch-control,.agy-tool-abort,.agy-orch-copy{height:25px;',
    '.agy-pill,.agy-orch-pill{height:26px;',
    '.agy-settings-nav-item{height:24px;',
    '.agy-quick-modal{width:min(620px,100%);gap:var(--agy-space-3)}',
    '.agy-quick-foot{margin:0 calc(var(--agy-space-5) * -1);',
    '.agy-orch{gap:var(--agy-space-3);padding:0 12px 18px}',
    '.agy-orch-top{gap:var(--agy-space-1);margin:0 -12px;padding:10px 12px 0}',
    '.agy-orch-panel-sec{padding:var(--agy-space-3)}',
    '@container agy-settings (min-width: 561px){',
    ':root:is([data-agy-theme="quiet-desk"],[data-agy-theme="deep-current"]) .agy-btn-sm{height:25px;',
    ':root:is([data-agy-theme="quiet-desk"],[data-agy-theme="deep-current"]) .agy-select{height:30px;',
  ]) assert.ok(css.includes(rule), `${rule} keeps the compact geometry`)
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(|(?:linear|radial)-gradient\(/.test(density), false, 'density overrides introduce no raw colours or gradients')
})

test('v1.2.4 scene cards: header button and route preview are separate layout layers', () => {
  const sceneAt = css.indexOf('.agy-scene-presets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-3)')
  const sceneCss = sceneAt >= 0 ? css.slice(sceneAt, densityAt > sceneAt ? densityAt : undefined) : ''
  assert.ok(sceneCss.length > 0, 'the scene-card rules exist')
  assert.match(sceneCss, /\.agy-preset-card\{position:relative;display:flex;flex-direction:column;min-width:0;height:auto;min-height:0;overflow:hidden;/)
  assert.match(sceneCss, /\.agy-preset-card \.agy-preset-chip\{[^}]*height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;/)
  assert.match(sceneCss, /\.agy-preset-card \.agy-preset-chip::before\{content:"";position:absolute;inset:0;z-index:1;border-radius:var\(--agy-radius-card\)\}/, 'the header button overlays the whole card, so routes stay click-to-apply without living inside the button')
  assert.equal(sceneCss.includes('min-height:148px'), false, 'the old fixed-height card is gone')
  assert.match(sceneCss, /\.agy-preset-routes\{display:flex;flex-direction:column;/)
  assert.match(sceneCss, /@container agy-settings \(max-width: 640px\)\{[\s\S]*?\.agy-preset-routes\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/)
})
