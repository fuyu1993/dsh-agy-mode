import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Deep Blue Whale (深蓝鲸) design-system guards that complement UI-01 and
// UI-15: extra AA contrast pairs, single-token-block discipline, gradient
// accent limits, the design document and the static preview generator.

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
const cssStart = source.indexOf('const GLOBAL_STYLE = `')
const bodyStart = cssStart + 'const GLOBAL_STYLE = `'.length
const cssEnd = source.indexOf('`\n', bodyStart)
assert.ok(cssStart >= 0 && cssEnd > bodyStart, 'GLOBAL_STYLE must be present')
const css = source.slice(bodyStart, cssEnd)
const tokenMatch = css.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)
assert.ok(tokenMatch, 'the token block opens the stylesheet')
const tokenBlock = tokenMatch[1]
const rest = css.slice(tokenMatch[0].length)

function hexLuminance(hex) {
  const raw = hex.replace('#', '')
  const full = raw.length === 3 ? raw.split('').map(c => c + c).join('') : raw
  const [r, g, b] = [0, 2, 4].map(i => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(a, b) {
  const [hi, lo] = [hexLuminance(a), hexLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function valueOf(name) {
  const match = tokenBlock.match(new RegExp(`${name}:([^;]+);`))
  assert.ok(match, `${name} must exist in the token block`)
  return match[1]
}

function pairOf(name) {
  const matches = [...valueOf(name).matchAll(/light-dark\(([^,()]+),([^()]+)\)/g)]
  assert.ok(matches.length > 0, `${name} needs a light-dark fallback pair`)
  const last = matches.at(-1)
  return [last[1].trim(), last[2].trim()]
}

test('Deep Blue Whale: extended AA contrast pairs across light and dark palettes', () => {
  const pairs = [
    ['--agy-text-2-strong', '--agy-bg-1'],
    ['--agy-text-2-strong', '--agy-bg-2'],
    ['--agy-brand', '--agy-bg-3'],
    ['--agy-brand', '--agy-brand-soft-bg'],
    ['--agy-success-fg', '--agy-bg-1'],
    ['--agy-warning-fg', '--agy-bg-1'],
    ['--agy-danger-fg', '--agy-bg-1'],
  ]
  for (const [fg, bg] of pairs) {
    const [fgLight, fgDark] = pairOf(fg)
    const [bgLight, bgDark] = pairOf(bg)
    const light = contrastRatio(fgLight, bgLight)
    const dark = contrastRatio(fgDark, bgDark)
    assert.ok(light >= 4.5, `${fg} on ${bg} in light is ${light.toFixed(2)}:1`)
    assert.ok(dark >= 4.5, `${fg} on ${bg} in dark is ${dark.toFixed(2)}:1`)
  }
  // On-brand text against both ends of the neutral primary gradient in each scheme.
  const [onLight, onDark] = pairOf('--agy-on-brand')
  const [fillLight, fillDark] = pairOf('--agy-brand-fill')
  const [hoverLight, hoverDark] = pairOf('--agy-brand-fill-hover')
  for (const [fg, bg, label] of [
    [onLight, fillLight, 'light fill'], [onLight, hoverLight, 'light gradient end'],
    [onDark, fillDark, 'dark fill'], [onDark, hoverDark, 'dark gradient end'],
  ]) {
    const ratio = contrastRatio(fg, bg)
    assert.ok(ratio >= 4.5, `primary button text on ${label} is ${ratio.toFixed(2)}:1`)
  }
})

test('Deep Blue Whale: one token block, no raw gradients, and the brand gradient stays an accent', () => {
  assert.equal((css.match(/:root\{/g) ?? []).length, 1, 'only the token block declares :root')
  assert.equal(/linear-gradient\(/.test(rest), false, 'component rules consume gradient tokens instead of raw gradients')
  assert.equal(/radial-gradient\(/.test(rest), false, 'no raw radial gradients outside the token block')
  assert.equal(/--dsw-alias-/.test(rest), false, 'host aliases stay out of component rules')
  assert.match(tokenBlock, /--agy-gradient-brand:linear-gradient\(135deg,var\(--agy-brand-fill\) 0%,var\(--agy-brand-fill-hover\) 100%\)/)
  assert.equal(/#6f52f5|#3f5cf0|#4d6bfe/i.test(css), false, 'the removed blue-purple brand palette is gone')
  assert.match(tokenBlock, /--agy-surface-grad:linear-gradient\(180deg,var\(--agy-bg-1\) 0%,var\(--agy-bg-2\) 100%\)/)

  // The neutral primary gradient is reserved for icons, the primary button,
  // scene indices, the empty-state icon and the progress bar.
  const gradientUses = rest.match(/var\(--agy-gradient-brand\)/g) ?? []
  assert.ok(gradientUses.length >= 5 && gradientUses.length <= 8, `gradient accents stay limited (${gradientUses.length} uses)`)
  for (const selector of ['.agy-hero-icon{', '.agy-quick-head-icon{', '.agy-orch-empty-icon{', '.agy-btn-primary{', '.agy-scene-card-label::before{', '.agy-orch-progressbar-fill{']) {
    const line = rest.split('\n').find(entry => entry.startsWith(selector)) ?? ''
    assert.ok(line.includes('var(--agy-gradient-brand)'), `${selector} carries the brand gradient`)
  }
  // The scene card preview / eyebrow / title / card frame all consume the new tokens.
  assert.match(rest, /\.agy-card\{[^}]*background:var\(--agy-surface-grad\)/)
  assert.match(rest, /\.agy-group-head\{[^}]*background:var\(--agy-gradient-soft\)/)
  assert.match(rest, /\.agy-quick-modal\{[^}]*container-type:inline-size;container-name:agy-quick/)
  assert.match(css, /@container agy-quick \(max-width: 560px\) \{[\s\S]*?\.agy-quick-scene-grid\{grid-template-columns:minmax\(0,1fr\)\}/)
  assert.match(css, /@media \(max-width:560px\)\{\.agy-quick-scene-grid\{grid-template-columns:minmax\(0,1fr\)\}/)
})

test('Deep Blue Whale: design document and preview generator stay wired together', () => {
  const doc = readFileSync(new URL('../docs/UI-DEEP-BLUE-WHALE.md', import.meta.url), 'utf8')
  for (const heading of ['配色', '字体与排版', '圆角、边框、阴影与间距', '动效与状态', '组件样式约定', '硬编码治理', '本地验证步骤']) {
    assert.ok(doc.includes(heading), `design document covers ${heading}`)
  }
  for (const token of ['--agy-brand', '--agy-gradient-brand', '--agy-radius-lg', '--agy-shadow-tint', '--agy-dur-fast', '--agy-label-track']) {
    assert.ok(doc.includes(token), `design document names ${token}`)
  }
  assert.ok(doc.includes('npm run preview:ui'), 'design document documents the preview command')
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.ok(readme.includes('docs/UI-DEEP-BLUE-WHALE.md'), 'README links the design document')
  assert.ok(readme.includes('npm run preview:ui'), 'README shows the preview command')

  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.scripts['preview:ui'], 'node scripts/ui-preview.mjs')
  const previewScript = readFileSync(new URL('../scripts/ui-preview.mjs', import.meta.url), 'utf8')
  assert.ok(previewScript.includes("const marker = 'const GLOBAL_STYLE = `'"), 'preview reads the real stylesheet from client.js')
  for (const surface of ['class="agy-card"', 'class="agy-modal agy-quick-modal"', 'class="agy-orch"', 'class="agy-tool"', 'class="agy-orch-status agy-status"', 'agy-eyebrow']) {
    assert.ok(previewScript.includes(surface), `preview covers ${surface}`)
  }

  const dir = mkdtempSync(join(tmpdir(), 'agy-ui-preview-'))
  try {
    const out = join(dir, 'index.html')
    execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/ui-preview.mjs', import.meta.url)), '--out', out], { stdio: 'pipe' })
    const html = readFileSync(out, 'utf8')
    assert.ok(html.startsWith('<!doctype html>'), 'preview writes a standalone HTML page')
    assert.ok(html.includes(css), 'preview embeds the current GLOBAL_STYLE verbatim')
    for (const surface of ['class="agy-card"', 'class="agy-modal agy-quick-modal"', 'class="agy-orch"', 'class="agy-tool"', 'class="agy-status-view"', 'data-theme-set="dark"', 'data-width-set="280"']) {
      assert.ok(html.includes(surface), `preview renders ${surface}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
