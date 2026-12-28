import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The plugin ships one visual language, Deep Blue Whale, with no theme
// switching or theme persistence. Light and dark are selected by the host's
// `color-scheme`; the plugin only resolves its own tokens with `light-dark()`.

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
const cssStart = source.indexOf('const GLOBAL_STYLE = `')
const bodyStart = cssStart + 'const GLOBAL_STYLE = `'.length
const cssEnd = source.indexOf('`\n', bodyStart)
assert.ok(cssStart >= 0 && cssEnd > bodyStart, 'GLOBAL_STYLE must be present')
const css = source.slice(bodyStart, cssEnd)
const tokenMatch = css.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)
assert.ok(tokenMatch, 'the stylesheet opens with the single token block')
const tokenBlock = tokenMatch[1]
const componentRules = css.slice(tokenMatch[0].length)

function tokenValue(name) {
  const value = tokenBlock.match(new RegExp(`${name}:([^;]+);`))?.[1]
  assert.ok(value !== undefined, `${name} must be defined in the token block`)
  return value
}

test('Appearance: one stylesheet, one token block and no theme infrastructure', () => {
  assert.equal((css.match(/:root\{/g) ?? []).length, 1, 'only the token block declares :root')
  assert.equal(css.includes('data-agy-theme'), false, 'no plugin theme selectors remain')
  assert.equal(/\.agy-theme-/.test(css), false, 'no theme-picker styles remain')
  assert.equal(css.includes('color-scheme'), false, 'the plugin never overrides the host color scheme')
  assert.equal(componentRules.includes('light-dark('), false, 'light/dark pairs stay in the token block')
  for (const marker of [
    'DEFAULT_THEME', 'THEME_STORAGE_KEY', 'THEME_ATTRIBUTE', 'const THEMES',
    'createThemeStore', 'ThemePicker', 'normalizeThemeId', 'data-agy-theme', 'dsh-agy-mode:theme',
  ]) {
    assert.equal(source.includes(marker), false, `${marker} must not exist`)
  }
  assert.equal(/documentElement\.(?:setAttribute|classList|style)/.test(source), false, 'the plugin never writes the document root')
  for (const key of ['themeTitle', 'themeHint', 'themeDeepBlueName', 'themeQuietDeskName', 'themeDeepCurrentName']) {
    assert.equal(source.includes(key), false, `${key} must not remain in the locale dictionaries`)
  }
})

test('Appearance: every adaptive color token carries explicit light and dark values', () => {
  for (const name of [
    '--agy-bg-1', '--agy-bg-2', '--agy-bg-3', '--agy-bg-muted', '--agy-bg-brand',
    '--agy-overlay', '--agy-text-1', '--agy-text-2', '--agy-text-2-strong', '--agy-text-3',
    '--agy-border-1', '--agy-border-2', '--agy-border-strong',
    '--agy-brand', '--agy-brand-bright', '--agy-brand-fill', '--agy-brand-fill-hover', '--agy-on-brand',
    '--agy-brand-soft-bg', '--agy-brand-soft-2', '--agy-brand-soft-border', '--agy-brand-halo',
    '--agy-success-fg', '--agy-success-bg', '--agy-success-border',
    '--agy-warning-fg', '--agy-warning-bg', '--agy-warning-border',
    '--agy-danger-fg', '--agy-danger-bg', '--agy-danger-border',
    '--agy-focus', '--agy-focus-halo', '--agy-nav-surface',
    '--agy-shadow-xs', '--agy-shadow-tint', '--agy-shadow-hover', '--agy-shadow-brand', '--agy-shadow-pop',
    '--agy-emboss-highlight', '--agy-emboss-shade',
  ]) {
    assert.match(tokenValue(name), /^light-dark\(.+\)$/, `${name} resolves both host schemes`)
  }
})

test('Appearance: preview and documentation expose host light/dark, not plugin themes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-appearance-'))
  try {
    const out = join(dir, 'index.html')
    execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/ui-preview.mjs', import.meta.url)), '--out', out], { stdio: 'pipe' })
    const html = readFileSync(out, 'utf8')
    assert.ok(html.includes('<html lang="zh-CN">'), 'the preview root has no plugin theme attribute')
    assert.ok(html.includes('data-theme-set="light"') && html.includes('data-theme-set="dark"'), 'the preview can simulate both host schemes')
    assert.ok(html.includes('root.style.colorScheme = button.getAttribute(\'data-theme-set\')'), 'the preview toggles color-scheme rather than a plugin theme')
    for (const marker of ['data-agy-theme', 'data-agy-theme-pick', 'agy-theme-picker', '界面主题', '三主题']) {
      assert.equal(html.includes(marker), false, `preview must not contain ${marker}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  assert.equal(existsSync(new URL('../docs/UI-THEMES.md', import.meta.url)), false, 'the multi-theme design document is removed')
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.ok(readme.includes('docs/UI-DEEP-BLUE-WHALE.md'), 'README links the single visual design')
  assert.ok(readme.includes('跟随宿主'), 'README explains host-driven light/dark')
  for (const marker of ['三套主题', '界面主题', 'Quiet Desk', 'Deep Current', 'ui-themes.test.js']) {
    assert.equal(readme.includes(marker), false, `README must not advertise ${marker}`)
  }
  const doc = readFileSync(new URL('../docs/UI-DEEP-BLUE-WHALE.md', import.meta.url), 'utf8')
  assert.ok(doc.includes('color-scheme'), 'design document explains the host scheme signal')
  assert.ok(doc.includes('不提供主题选择'), 'design document states that there is no plugin theme picker')
})
