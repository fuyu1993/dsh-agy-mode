import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Theme system: the existing Deep Blue Whale default stays untouched,
// while Quiet Desk (02) and Deep Current (01) are added as scoped token blocks
// plus scoped component rules. A client-only store persists the chosen id in
// localStorage, mirrors it onto <html data-agy-theme>, and normalizes any
// missing or invalid value back to the default.

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')

function readGlobalStyle() {
  const start = source.indexOf('const GLOBAL_STYLE = `')
  const bodyStart = start + 'const GLOBAL_STYLE = `'.length
  const end = source.indexOf('`\n', bodyStart)
  assert.ok(start >= 0 && end > bodyStart, 'GLOBAL_STYLE must be present')
  return source.slice(bodyStart, end)
}

const css = readGlobalStyle()
const defaultTokenMatch = css.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)
assert.ok(defaultTokenMatch, 'the default Deep Blue Whale token block opens the stylesheet')
const defaultTokens = defaultTokenMatch[1]
const themeBlockRegex = /\/\* ===== theme tokens[^\n]* ===== \*\/\n:root\[data-agy-theme="([^"]+)"\]\{([\s\S]*?)\n\}/g
const themeBlocks = Object.fromEntries([...css.matchAll(themeBlockRegex)].map(match => [match[1], match[2]]))
const componentRules = css
  .slice(defaultTokenMatch[0].length)
  .replace(/\n\/\* ===== theme tokens[^\n]* ===== \*\/\n:root\[data-agy-theme="[^"]+"\]\{[\s\S]*?\n\}/g, '')

function tokenValue(block, name) {
  const value = block.match(new RegExp(`${name}:([^;]+);`))?.[1]
  assert.ok(value !== undefined, `${name} must be defined`)
  return value
}

/** Minimal stateful React hook shim for rendering function components. */
function makeHooksShim() {
  const slots = []
  const effectDeps = []
  const cleanups = []
  let cursor = 0
  const hooks = {
    useState(init) {
      const i = cursor++
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
      const set = (v) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v }
      return [slots[i], set]
    },
    useRef(init) {
      const i = cursor++
      if (!(i in slots)) slots[i] = { current: init }
      return slots[i]
    },
    useEffect(fn, deps) {
      const i = cursor++
      const prev = effectDeps[i]
      const changed = prev === undefined || deps === undefined || deps.length !== prev.length || deps.some((d, j) => d !== prev[j])
      if (changed) {
        effectDeps[i] = deps === undefined ? undefined : [...deps]
        cleanups[i]?.()
        cleanups[i] = fn()
      }
    },
    useCallback(fn) { cursor++; return fn },
    useSyncExternalStore(_subscribe, get) { cursor++; return get() },
  }
  return {
    hooks,
    begin() { cursor = 0 },
    unmountAll() { for (const fn of cleanups) { try { fn?.() } catch {} } },
  }
}

function makeMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)) },
    removeItem: key => { data.delete(key) },
    _dump: () => Object.fromEntries(data),
  }
}

function makeDocument() {
  const attrs = new Map()
  const styleNodes = []
  return {
    attrs,
    documentElement: {
      getAttribute: name => (attrs.has(name) ? attrs.get(name) : null),
      setAttribute: (name, value) => { attrs.set(name, String(value)) },
      removeAttribute: name => { attrs.delete(name) },
    },
    createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }),
    head: { appendChild(node) { styleNodes.push(node) }, removeChild() {} },
    addEventListener() {},
    removeEventListener() {},
  }
}

function loadClient({ storage, document } = {}) {
  let definition
  const shim = makeHooksShim()
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    ...shim.hooks,
  }
  const customRequire = (specifier) => {
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return { createPortal: children => children }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }
  const windowObject = {
    __ModuleLoader__: { load: (value) => { definition = value } },
    ...(storage === undefined ? {} : { localStorage: storage }),
    addEventListener() {},
    removeEventListener() {},
  }
  const doc = document ?? {
    createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }),
    head: { appendChild() {}, removeChild() {} },
    addEventListener() {},
    removeEventListener() {},
  }
  const run = new Function('window', 'document', 'require', 'console', `${source}\n`)
  run(windowObject, doc, customRequire, console)
  return { definition, shim, react, doc }
}

function applyHarness({ storage, document, form } = {}) {
  const doc = document ?? makeDocument()
  const { definition, shim, doc: sandboxDoc } = loadClient({ storage, document: doc })
  const registered = []
  const cleanups = []
  let dictionaries
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return typeof cleanup === 'function' ? cleanup : () => {}
    },
    inject() {},
    get: () => undefined,
    locale: {
      register(_ns, dicts) { dictionaries = dicts },
      bind: () => (key => key),
    },
    configForms: { get: () => form },
    slots: { inject: (_name, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const exportsObject = definition.factory(key => {
    if (key === 'react') return { createElement: (type, props, ...children) => ({ type, props, children }), Fragment: Symbol('Fragment'), ...shim.hooks }
    if (key === 'react-dom') return { createPortal: children => children }
    throw new Error(`unexpected require ${key}`)
  })
  exportsObject.apply(ctx)
  return { exportsObject, registered, cleanups, shim, doc: sandboxDoc, dictionaries }
}

function collectTree(node, out = { nodes: [], texts: [] }) {
  if (node === null || node === undefined || node === false || node === true) return out
  if (Array.isArray(node)) { node.forEach(child => collectTree(child, out)); return out }
  if (typeof node === 'string' || typeof node === 'number') { out.texts.push(String(node)); return out }
  if (typeof node !== 'object') return out
  if (typeof node.type === 'function') {
    collectTree(node.type({ ...node.props }), out)
    return out
  }
  out.nodes.push(node)
  collectTree(node.children, out)
  return out
}

const findThemeOption = (tree, id) => tree.nodes.find(node =>
  typeof node.props?.className === 'string'
  && node.props.className.includes('agy-theme-option')
  && node.props['data-theme-option'] === id)

test('theme tokens: Quiet Desk and Deep Current copy the reference palettes, type, radii, spacing, shadows and motion', () => {
  assert.deepEqual(Object.keys(themeBlocks).sort(), ['deep-current', 'quiet-desk'])
  assert.ok(defaultTokens.includes('--agy-bg-1:light-dark(#ffffff,#101729)'), 'the default Deep Blue Whale palette is unchanged')
  assert.ok(defaultTokens.includes('--agy-gradient-brand:linear-gradient(135deg,#3f5cf0 0%,#6f52f5 100%)'), 'the default brand gradient is unchanged')

  const quiet = themeBlocks['quiet-desk']
  for (const [name, expected] of Object.entries({
    '--agy-bg-1': '#ffffff', '--agy-bg-2': '#f2f4f2', '--agy-bg-3': '#edf1ee', '--agy-bg-muted': '#f6f8f6',
    '--agy-bg-brand': '#e9effc', '--agy-text-1': '#17201d', '--agy-text-2': '#47564f', '--agy-text-2-strong': '#17201d',
    '--agy-text-3': '#5e6e67', '--agy-border-1': '#b4c2bb', '--agy-border-2': '#dbe2de', '--agy-brand': '#1f4fd8',
    '--agy-brand-bright': '#1f4fd8', '--agy-brand-fill': '#1f4fd8', '--agy-brand-fill-hover': '#193fb4', '--agy-on-brand': '#ffffff',
    '--agy-brand-soft-bg': '#e9effc', '--agy-brand-soft-2': '#edf1ee', '--agy-success-fg': '#1c6b55', '--agy-success-bg': '#e4f1ec',
    '--agy-warning-fg': '#85560f', '--agy-warning-bg': '#fbf1df', '--agy-danger-fg': '#b3342c', '--agy-danger-bg': '#fbeceb',
    '--agy-focus': '#1f4fd8', '--agy-font-display': '"Songti SC","STSong","Noto Serif SC","SimSun",Georgia,serif',
    '--agy-font-serif-en': '"Iowan Old Style",Georgia,serif', '--agy-radius-xs': '6px', '--agy-radius-sm': '6px',
    '--agy-radius-md': '12px', '--agy-radius-lg': '18px', '--agy-radius-pill': '999px', '--agy-radius-btn': '8px',
    '--agy-radius-input': 'var(--agy-radius-sm)', '--agy-card-pad': 'clamp(18px,2.6vw,24px)', '--agy-plugin-pad': 'clamp(18px,3vw,32px)',
    '--agy-section-gap': 'clamp(22px,2.6vw,28px)', '--agy-label-track': '0.08em', '--agy-lh-base': '1.65',
    '--agy-gradient-brand': 'none', '--agy-shadow-frame': '0 1px 2px rgba(23,32,29,0.04),0 12px 32px rgba(23,32,29,0.06)',
    '--agy-shadow-card': '0 1px 2px rgba(23,32,29,0.04),0 8px 24px rgba(23,32,29,0.04)', '--agy-shadow-pop': 'rgba(23,32,29,0.2)',
  })) {
    assert.equal(tokenValue(quiet, name), expected, `Quiet Desk ${name}`)
  }

  const deep = themeBlocks['deep-current']
  for (const [name, expected] of Object.entries({
    '--agy-bg-1': '#111920', '--agy-bg-2': '#0b0f13', '--agy-bg-3': '#1d2a35', '--agy-bg-muted': '#16212a',
    '--agy-bg-brand': 'rgba(79,224,192,0.12)', '--agy-text-1': '#e9f0f4', '--agy-text-2': '#a6b7c2', '--agy-text-2-strong': '#e9f0f4',
    '--agy-text-3': '#7e929f', '--agy-border-1': '#3b4f5e', '--agy-border-2': '#24333f', '--agy-brand': '#4fe0c0',
    '--agy-brand-bright': '#4fe0c0', '--agy-brand-fill': '#4fe0c0', '--agy-brand-fill-hover': '#70e8cf', '--agy-on-brand': '#05221b',
    '--agy-brand-soft-bg': 'rgba(79,224,192,0.12)', '--agy-brand-soft-2': '#1d2a35', '--agy-success-fg': '#58d6a8',
    '--agy-success-bg': 'rgba(88,214,168,0.13)', '--agy-warning-fg': '#f2b35c', '--agy-warning-bg': 'rgba(242,179,92,0.13)',
    '--agy-danger-fg': '#ff8a8a', '--agy-danger-bg': 'rgba(255,138,138,0.13)', '--agy-focus': '#7debd3',
    '--agy-font-display': '"DIN Alternate","Avenir Next","PingFang SC","Hiragino Sans GB",sans-serif',
    '--agy-radius-xs': '4px', '--agy-radius-sm': '4px', '--agy-radius-md': '8px', '--agy-radius-lg': '12px',
    '--agy-radius-pill': '4px', '--agy-radius-btn': '4px', '--agy-radius-input': 'var(--agy-radius-sm)',
    '--agy-card-pad': 'clamp(16px,2.4vw,20px)', '--agy-plugin-pad': 'clamp(18px,3vw,28px)', '--agy-section-gap': 'clamp(20px,2.4vw,24px)',
    '--agy-label-track': '0.12em', '--agy-lh-base': '1.65', '--agy-gradient-brand': 'none', '--agy-gradient-soft': '#16212a',
    '--agy-shadow-frame': 'none', '--agy-shadow-card': 'none', '--agy-shadow-pop': 'rgba(0,0,0,0.55)',
  })) {
    assert.equal(tokenValue(deep, name), expected, `Deep Current ${name}`)
  }
  // Both new themes are fixed-scheme references; no light-dark() fallbacks.
  assert.equal(/light-dark\(/.test(quiet), false, 'Quiet Desk is a fixed light theme')
  assert.equal(/light-dark\(/.test(deep), false, 'Deep Current is a fixed dark theme')
})

test('theme scope: colours stay in token blocks, overrides target plugin selectors under the data attribute only', () => {
  // Raw colours and host aliases only exist in the three token blocks.
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(componentRules), false, 'no raw hex colours in component rules')
  assert.equal(/rgba?\(/.test(componentRules), false, 'no raw rgb()/rgba() in component rules')
  assert.equal(componentRules.includes('--dsw-alias-'), false, 'host aliases never enter component rules')
  // No component rule styles the host or another plugin.
  assert.equal(/^(?:body|html)\b|\[data-theme=/m.test(componentRules), false, 'no host-level selectors')
  // The fixed color scheme is applied to plugin roots, never to <html> itself.
  assert.equal(/color-scheme:/.test(Object.values(themeBlocks).join('\n')), false, 'theme token blocks never set color-scheme on the root')
  assert.match(componentRules, /:root\[data-agy-theme="quiet-desk"\] :is\([^)]*\.agy-card[^)]*\.agy-overlay[^)]*\)\{color-scheme:light\}/)
  assert.match(componentRules, /:root\[data-agy-theme="deep-current"\] :is\([^)]*\.agy-card[^)]*\.agy-overlay[^)]*\)\{color-scheme:dark\}/)

  // Signatures from the two reference HTML files are present.
  assert.match(componentRules, /:root\[data-agy-theme="deep-current"\] \.agy-eyebrow::before\{content:"\/\/ ";color:var\(--agy-brand\)\}/)
  assert.match(componentRules, /:root\[data-agy-theme="quiet-desk"\] \.agy-eyebrow-en\{font-family:var\(--agy-font-serif-en\);font-style:italic;[^}]*text-transform:lowercase/)
  assert.match(componentRules, /:root:is\(\[data-agy-theme="quiet-desk"\],\[data-agy-theme="deep-current"\]\) \.agy-orch-tab\[aria-selected="true"\]::after\{[^}]*height:2px;[^}]*background:var\(--agy-brand\)\}/)
  assert.match(componentRules, /:root\[data-agy-theme="deep-current"\] \.agy-orch-tab\[aria-selected="true"\]::after\{height:3px\}/)
  assert.match(componentRules, /:root\[data-agy-theme="quiet-desk"\] \.agy-btn,[^{]*\{background:var\(--agy-bg-1\)/)
  assert.match(componentRules, /:root\[data-agy-theme="deep-current"\] \.agy-btn,[^{]*\{background:transparent;border-color:var\(--agy-border-1\)/)
  assert.match(componentRules, /:root:is\([^)]*\) \.agy-btn-primary\{background-color:var\(--agy-brand-fill\);background-image:none;/)
  assert.match(componentRules, /:root:is\([^)]*\) \.agy-overlay\{background:var\(--agy-overlay\);backdrop-filter:none\}/)
  assert.match(componentRules, /:root:is\([^)]*\) \.agy-modal\{[^}]*border-top:1px solid var\(--agy-border-1\);[^}]*box-shadow:0 24px 64px var\(--agy-shadow-pop\)\}/)
  assert.match(componentRules, /:root\[data-agy-theme="deep-current"\] \.agy-orch-filter-chip\[aria-pressed="true"\],\n:root\[data-agy-theme="deep-current"\] \.agy-chip-on\{background:var\(--agy-brand-fill\)/)
  assert.match(componentRules, /:root\[data-agy-theme="quiet-desk"\] \.agy-scene-card-label::before\{font-family:var\(--agy-font-display\);font-style:italic;/)
  assert.match(componentRules, /:root\[data-agy-theme="quiet-desk"\] \.agy-metric-value\{[^}]*color:var\(--agy-text-1\)\}/)
  assert.match(componentRules, /:root\[data-agy-theme="deep-current"\] \.agy-metric-value\{font-family:var\(--agy-mono\);[^}]*color:var\(--agy-brand\)\}/)
  assert.match(componentRules, /:root:is\([^)]*\) \.agy-theme-option\[aria-checked="true"\]\{border-color:var\(--agy-brand-soft-border\);background:var\(--agy-brand-soft-bg\);box-shadow:none\}/)

  // Every referenced --agy-* token is defined by the default or a theme block.
  const defined = new Set([defaultTokens, ...Object.values(themeBlocks)]
    .flatMap(block => [...block.matchAll(/(--agy-[a-z0-9-]+)\s*:/g)].map(match => match[1])))
  const used = new Set([...componentRules.matchAll(/var\((--agy-[a-z0-9-]+)/g)].map(match => match[1]))
  assert.deepEqual([...used].filter(name => !defined.has(name)), [], 'every referenced --agy-* token is defined')
})

test('normalizeThemeId: valid ids pass, missing or invalid values fall back to the default', () => {
  const { definition, shim } = loadClient({ storage: makeMemoryStorage(), document: makeDocument() })
  const { internals } = definition.factory(specifier => {
    if (specifier === 'react') return { createElement: () => null, ...shim.hooks }
    if (specifier === 'react-dom') return { createPortal: () => null }
    throw new Error(specifier)
  })
  assert.equal(internals.DEFAULT_THEME, 'deep-blue-whale')
  assert.deepEqual(internals.THEMES.map(theme => theme.id), ['deep-blue-whale', 'quiet-desk', 'deep-current'])
  for (const id of ['deep-blue-whale', 'quiet-desk', 'deep-current', ' quiet-desk ']) {
    assert.equal(internals.normalizeThemeId(id), id.trim())
  }
  for (const bad of [undefined, null, '', '   ', 'no-such-theme', 'quiet', 'current', 'deepseek', 'QUIET-DESK', '__proto__', 42, {}, [], true]) {
    assert.equal(internals.normalizeThemeId(bad), 'deep-blue-whale', `${String(bad)} falls back to the default theme`)
  }
})

test('createThemeStore: applies synchronously, persists, notifies, syncs across windows and restores on dispose', () => {
  const { definition, shim } = loadClient({ storage: makeMemoryStorage(), document: makeDocument() })
  const { internals } = definition.factory(specifier => {
    if (specifier === 'react') return { createElement: () => null, ...shim.hooks }
    if (specifier === 'react-dom') return { createPortal: () => null }
    throw new Error(specifier)
  })
  const storage = makeMemoryStorage()
  const doc = makeDocument()
  doc.documentElement.setAttribute('data-agy-theme', 'host-owned')
  const store = internals.createThemeStore({ storage, document: doc })
  assert.equal(store.getTheme(), 'deep-blue-whale', 'missing storage means the default theme')
  assert.equal(doc.attrs.get('data-agy-theme'), 'deep-blue-whale', 'the attribute is set before first paint')
  const seen = []
  const unsubscribe = store.subscribe(value => seen.push(value))
  assert.equal(store.setTheme('quiet-desk'), 'quiet-desk')
  assert.equal(storage.getItem(internals.THEME_STORAGE_KEY), 'quiet-desk')
  assert.equal(doc.attrs.get('data-agy-theme'), 'quiet-desk')
  assert.deepEqual(seen, ['quiet-desk'])
  // Unknown values never crash and fall back to the default.
  assert.equal(store.setTheme('garbage'), 'deep-blue-whale')
  assert.equal(storage.getItem(internals.THEME_STORAGE_KEY), 'deep-blue-whale')
  assert.equal(doc.attrs.get('data-agy-theme'), 'deep-blue-whale')
  // Another window changed the same localStorage key.
  storage.setItem(internals.THEME_STORAGE_KEY, 'deep-current')
  store.syncFromStorage()
  assert.equal(store.getTheme(), 'deep-current')
  assert.equal(doc.attrs.get('data-agy-theme'), 'deep-current')
  assert.deepEqual(seen, ['quiet-desk', 'deep-blue-whale', 'deep-current'])
  unsubscribe()
  store.setTheme('quiet-desk')
  assert.equal(seen.length, 3, 'unsubscribed listeners stop receiving updates')
  store.dispose()
  assert.equal(doc.attrs.get('data-agy-theme'), 'host-owned', 'unloading restores the host attribute')
})

test('createThemeStore: persisted invalid value falls back and broken storage is tolerated', () => {
  const { definition, shim } = loadClient({ storage: makeMemoryStorage(), document: makeDocument() })
  const { internals } = definition.factory(specifier => {
    if (specifier === 'react') return { createElement: () => null, ...shim.hooks }
    if (specifier === 'react-dom') return { createPortal: () => null }
    throw new Error(specifier)
  })
  const brokenStorage = {
    getItem() { throw new Error('denied') },
    setItem() { throw new Error('denied') },
  }
  const doc = makeDocument()
  const store = internals.createThemeStore({ storage: brokenStorage, document: doc })
  assert.equal(store.getTheme(), 'deep-blue-whale')
  assert.equal(doc.attrs.get('data-agy-theme'), 'deep-blue-whale')
  assert.doesNotThrow(() => store.setTheme('quiet-desk'))
  assert.equal(store.getTheme(), 'quiet-desk', 'the live session still switches without storage')

  const invalid = makeMemoryStorage({ [internals.THEME_STORAGE_KEY]: 'not-a-theme' })
  const fallback = internals.createThemeStore({ storage: invalid, document: makeDocument() })
  assert.equal(fallback.getTheme(), 'deep-blue-whale')
  const valid = makeMemoryStorage({ [internals.THEME_STORAGE_KEY]: 'quiet-desk' })
  const restored = internals.createThemeStore({ storage: valid, document: makeDocument() })
  assert.equal(restored.getTheme(), 'quiet-desk')
})

test('apply installs the persisted theme before slots render and cleans up on unload', () => {
  const storage = makeMemoryStorage({ 'dsh-agy-mode:theme:v1': 'quiet-desk' })
  const doc = makeDocument()
  doc.documentElement.setAttribute('data-agy-theme', 'host-owned')
  const harness = applyHarness({ storage, document: doc, form: undefined })
  assert.equal(doc.attrs.get('data-agy-theme'), 'quiet-desk')
  assert.equal(harness.exportsObject.internals.themeStore.getTheme(), 'quiet-desk')
  for (const cleanup of harness.cleanups) {
    try { cleanup() } catch {}
  }
  assert.equal(doc.attrs.get('data-agy-theme'), 'host-owned')
})

test('SettingsCard theme picker: three options, live switch, persistence across reload, keyboard and fallback', () => {
  const storage = makeMemoryStorage()
  const form = {
    getSnapshot: () => ({ value: { planModel: 'p', defaultAllowSubagents: true }, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  const first = applyHarness({ storage, form })
  const entry = first.registered.find(item => item.name === 'plugins.bundle.config')
  assert.ok(entry !== undefined, 'the settings card is registered')
  const render = () => {
    first.shim.begin()
    return collectTree(entry.component({}))
  }
  let tree = render()
  assert.equal(tree.nodes.filter(node => typeof node.props?.className === 'string' && node.props.className.split(' ').includes('agy-theme-option')).length, 3)
  assert.equal(tree.nodes.filter(node => node.props?.role === 'radio').length, 3)
  assert.equal(findThemeOption(tree, 'deep-blue-whale').props['aria-checked'], 'true')
  assert.equal(findThemeOption(tree, 'quiet-desk').props['aria-checked'], 'false')
  assert.equal(findThemeOption(tree, 'deep-current').props['aria-checked'], 'false')
  assert.equal(first.doc.attrs.get('data-agy-theme'), 'deep-blue-whale', 'first use defaults to the existing theme')

  findThemeOption(tree, 'quiet-desk').props.onClick()
  assert.equal(storage.getItem('dsh-agy-mode:theme:v1'), 'quiet-desk')
  assert.equal(first.doc.attrs.get('data-agy-theme'), 'quiet-desk', 'clicking applies before the next paint')
  tree = render()
  assert.equal(findThemeOption(tree, 'quiet-desk').props['aria-checked'], 'true')
  assert.equal(findThemeOption(tree, 'deep-blue-whale').props['aria-checked'], 'false')
  assert.equal(findThemeOption(tree, 'quiet-desk').props.tabIndex, 0)
  assert.equal(findThemeOption(tree, 'deep-blue-whale').props.tabIndex, -1)

  // Arrow keys move the radio selection and update the live theme.
  findThemeOption(tree, 'quiet-desk').props.onKeyDown({ key: 'ArrowRight', preventDefault() {} })
  assert.equal(storage.getItem('dsh-agy-mode:theme:v1'), 'deep-current')
  assert.equal(first.doc.attrs.get('data-agy-theme'), 'deep-current')
  tree = render()
  findThemeOption(tree, 'deep-current').props.onKeyDown({ key: 'Home', preventDefault() {} })
  assert.equal(storage.getItem('dsh-agy-mode:theme:v1'), 'deep-blue-whale')

  // A fresh plugin load with the same storage keeps the last selected theme.
  storage.setItem('dsh-agy-mode:theme:v1', 'quiet-desk')
  const second = applyHarness({ storage, form })
  const entry2 = second.registered.find(item => item.name === 'plugins.bundle.config')
  second.shim.begin()
  const tree2 = collectTree(entry2.component({}))
  assert.equal(findThemeOption(tree2, 'quiet-desk').props['aria-checked'], 'true')
  assert.equal(second.doc.attrs.get('data-agy-theme'), 'quiet-desk')

  // An invalid persisted value falls back cleanly with the default selected.
  storage.setItem('dsh-agy-mode:theme:v1', 'definitely-not-a-theme')
  const third = applyHarness({ storage, form })
  const entry3 = third.registered.find(item => item.name === 'plugins.bundle.config')
  third.shim.begin()
  const tree3 = collectTree(entry3.component({}))
  assert.equal(findThemeOption(tree3, 'deep-blue-whale').props['aria-checked'], 'true')
  assert.equal(third.doc.attrs.get('data-agy-theme'), 'deep-blue-whale')

  // Even without a config form the picker is still reachable.
  const noForm = applyHarness({ storage: makeMemoryStorage(), form: undefined })
  const entry4 = noForm.registered.find(item => item.name === 'plugins.bundle.config')
  noForm.shim.begin()
  const tree4 = collectTree(entry4.component({}))
  assert.equal(tree4.nodes.filter(node => node.props?.role === 'radio').length, 3)
})
