import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// v1.2.5 UI-27: settings policy cards, linked disabling, overview drill-down,
// settings filter, shared usage bars, DoctorReport filter/copy, and /agy menu
// scene activity + tier catalog ordering.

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

function makeDocumentStub() {
  const listeners = new Map()
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    dispatch(type, event) { for (const fn of [...(listeners.get(type) ?? [])]) fn(event) },
    createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }),
    head: { appendChild() {}, removeChild() {} },
    body: {},
  }
}

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
  }
}

function foldStorage(open) {
  return makeMemoryStorage({
    'dsh-agy-mode:settings-fold:v1': JSON.stringify({ overview: open, models: open, behavior: open, review: open, diagnostics: open }),
  })
}

function loadClient(document, { storage } = {}) {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  let definition
  const shim = makeHooksShim()
  const focusCalls = []
  const react = {
    createElement: (type, props, ...children) => {
      const node = { type, props, children }
      const ref = props?.ref
      if (ref !== undefined && ref !== null && typeof ref === 'object' && (ref.current === undefined || ref.current === null)) {
        ref.current = {
          focus() { focusCalls.push(type) },
          scrollIntoView() {},
        }
      }
      return node
    },
    Fragment: Symbol('Fragment'),
    ...shim.hooks,
  }
  const customRequire = (specifier) => {
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return { createPortal: children => children }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }
  const sandboxWindow = { __ModuleLoader__: { load: (value) => { definition = value } } }
  if (storage !== undefined) sandboxWindow.localStorage = storage
  const run = new Function('window', 'document', 'require', 'console', `${source}\n`)
  run(sandboxWindow, document, customRequire, console)
  return { definition, shim, react, customRequire, focusCalls }
}

function collect(node) {
  const out = { texts: [], nodes: [], buttons: [], inputs: [], groups: [] }
  const walk = (n) => {
    if (n === null || n === undefined || n === false || n === true) return
    if (Array.isArray(n)) { n.forEach(walk); return }
    if (typeof n === 'string' || typeof n === 'number') { out.texts.push(String(n)); return }
    if (typeof n !== 'object') return
    if (typeof n.type === 'function') { walk(n.type({ ...n.props })); return }
    out.nodes.push(n)
    const cls = typeof n.props?.className === 'string' ? n.props.className.split(/\s+/).filter(Boolean) : []
    if (n.type === 'button') out.buttons.push(n)
    if (n.type === 'input' || n.type === 'textarea' || n.type === 'select') out.inputs.push(n)
    if (cls.includes('agy-group') && n.props?.['data-group'] !== undefined) out.groups.push(n)
    walk(n.children)
  }
  walk(node)
  return out
}

const hasClass = (node, name) => typeof node.props?.className === 'string'
  && node.props.className.split(/\s+/).includes(name)
const nodesWithClass = (view, name) => view.nodes.filter(node => hasClass(node, name))
const textOf = (node) => collect(node).texts.join(' ')
const byId = (view, id) => view.inputs.find(node => node.props?.id === id)
const flush = async (turns = 6) => { for (let i = 0; i < turns; i += 1) await new Promise(resolve => setImmediate(resolve)) }

function jsonResponse(data) {
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => data }
}

function makeCtx({ form, registered, dictionaries, translate }) {
  return {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject(services, fn) { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get: () => undefined,
    locale: {
      register: (_ns, value) => { if (dictionaries !== undefined) dictionaries.value = value },
      bind: () => (key) => (translate === 'dict' ? (dictionaries?.value?.zh?.[key] ?? key) : key),
    },
    configForms: { get: () => form },
    slots: {
      inject: (_name, fn) => fn(),
      register: (config, component) => { registered.push({ ...config, component }); return () => {} },
    },
  }
}

async function mountSettings({ state, document = makeDocumentStub(), storage = foldStorage(true), translate = 'key', fetchHandler } = {}) {
  const loaded = loadClient(document, { storage })
  const registered = []
  const dictionaries = {}
  const writes = []
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async (field, next) => { writes.push([field, next]); state[field] = next },
  }
  const ctx = makeCtx({ form, registered, dictionaries, translate })
  const bundle = loaded.definition.factory(loaded.customRequire, ctx)
  bundle.apply(ctx)
  const entry = registered.find(item => item.name === 'plugins.bundle.config')
  assert.ok(entry, 'the plugin config slot must register')
  const requests = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    const method = String(options.method ?? 'GET').toUpperCase()
    const body = typeof options.body === 'string' && options.body.length > 0 ? JSON.parse(options.body) : undefined
    requests.push({ url: String(url), method, body })
    if (typeof fetchHandler === 'function') return fetchHandler({ url: String(url), method, body })
    return jsonResponse({ ok: true })
  }
  const render = () => {
    loaded.shim.begin()
    return collect(entry.component({}))
  }
  const close = () => {
    loaded.shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
  return { loaded, bundle, entry, form, writes, dictionaries, requests, render, close, document, ctx }
}

const policyState = () => ({
  planModel: 'm-plan',
  modelCatalog: 'm-a\nm-b',
  allowRepoConfig: true,
  allowRepoPreflight: false,
  passAllowedRootsToCli: false,
  adaptiveReview: false,
  softCallLimit: 0,
  softTokenLimit: 500,
})

test('UI-27 policy cards: four sub-cards keep every field id and linked disabling works', async () => {
  const state = policyState()
  const h = await mountSettings({ state, translate: 'dict' })
  try {
    let view = h.render()
    const cards = nodesWithClass(view, 'agy-policy-card')
    assert.deepEqual(cards.map(card => card.props['data-policy-card']), ['trust', 'cli', 'adaptive', 'cost'])
    for (const key of ['strategyTitle', 'policyTrustTitle', 'policyCliTitle', 'policyAdaptiveTitle', 'policyCostTitle', 'policyRepoPreflightBadge', 'policyRepoPreflightWarn']) {
      assert.ok(view.texts.includes(h.dictionaries.value.zh[key]), `${key} text must render`)
    }
    for (const id of [
      'agy-policy-allowRepoConfig', 'agy-policy-allowRepoPreflight', 'agy-policy-disableSlashCommands',
      'agy-policy-passAllowedRootsToCli', 'agy-policy-allowedRoots', 'agy-policy-adaptiveReview',
      'agy-policy-adaptiveTinyCode', 'agy-policy-adaptiveMaxLines', 'agy-policy-adaptiveDocsMaxLines',
      'agy-policy-softCallLimit', 'agy-policy-softTokenLimit',
    ]) assert.ok(byId(view, id), `${id} must remain reachable`)
    assert.equal(byId(view, 'agy-policy-allowRepoPreflight').props.checked, false)
    assert.equal(byId(view, 'agy-policy-allowRepoConfig').props.checked, true)
    // adaptiveReview off => both thresholds disabled with a linked hint.
    assert.equal(byId(view, 'agy-policy-adaptiveMaxLines').props.disabled, true)
    assert.equal(byId(view, 'agy-policy-adaptiveDocsMaxLines').props.disabled, true)
    // passAllowedRootsToCli off => allowedRoots disabled with a linked hint.
    assert.equal(byId(view, 'agy-policy-allowedRoots').props.disabled, true)
    assert.ok(view.texts.includes(h.dictionaries.value.zh.policyLinkedHint.replace('{label}', h.dictionaries.value.zh.cliPassRoots)))
    // A 0 soft limit shows the no-limit wording; a positive limit does not.
    assert.equal(view.texts.filter(text => text === h.dictionaries.value.zh.policyUnlimited).length, 1)

    byId(view, 'agy-policy-adaptiveReview').props.onChange({ target: { checked: true } })
    await flush()
    view = h.render()
    assert.equal(byId(view, 'agy-policy-adaptiveMaxLines').props.disabled, false)
    assert.equal(byId(view, 'agy-policy-adaptiveDocsMaxLines').props.disabled, false)
    byId(view, 'agy-policy-passAllowedRootsToCli').props.onChange({ target: { checked: true } })
    await flush()
    view = h.render()
    assert.equal(byId(view, 'agy-policy-allowedRoots').props.disabled, false)
    assert.ok(h.writes.some(([field]) => field === 'adaptiveReview'))
    assert.ok(h.writes.some(([field]) => field === 'passAllowedRootsToCli'))
  } finally {
    h.close()
  }
})

test('UI-27 overview: tiles drill down, tone reflects doctor/usage state, usage bars render ratios', async () => {
  const state = {
    ...policyState(),
    softCallLimit: 2,
    softTokenLimit: 1000,
  }
  const configPayload = {
    ok: true,
    active: true,
    activeSource: 'session',
    writable: true,
    presets: [],
    stats: {
      today: { calls: 3, input: 400, output: 200, thinking: 100, cached: 100, cacheHitPct: 25 },
      week: { calls: 0, input: 0, output: 0, thinking: 0, cached: 0, cacheHitPct: 0 },
    },
  }
  const report = {
    version: '1.6.4',
    executable: { resolved: '/usr/local/bin/agy' },
    auth: { status: 'signed-out', hint: 'Run `agy models` to check login', modelCount: 2 },
  }
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const copied = []
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (text) => { copied.push(text) } } } })
  const h = await mountSettings({
    state,
    translate: 'dict',
    fetchHandler: ({ url, method }) => {
      if (url.includes('/doctor')) return jsonResponse(report)
      if (method === 'POST') return jsonResponse({ ok: true })
      return jsonResponse(configPayload)
    },
  })
  try {
    let view = h.render()
    await flush()
    view = h.render()
    const tiles = () => nodesWithClass(h.render(), 'agy-summary-item')
    assert.deepEqual(tiles().map(tile => tile.props['data-summary']), ['activation', 'doctor', 'usage'])
    for (const tile of tiles()) assert.equal(tile.type, 'button', 'overview tiles must be clickable buttons')
    assert.equal(tiles()[1].props['data-tone'], 'muted', 'doctor has not run yet')
    assert.equal(tiles()[2].props['data-tone'], 'warning', 'today usage exceeds a soft limit')

    // Usage bars: calls 3/2 -> over 150% (clamped 100), tokens 700/1000 -> warn 70%, cache 25% info.
    const todayBars = nodesWithClass(view, 'agy-usage-bar-row').filter(row => row.props['data-usage-metric'] !== undefined)
    const barsIn = (context) => {
      const col = view.nodes.find(node => hasClass(node, 'agy-metric-col') && node.props['data-bucket'] === context)
      return collect(col).nodes.filter(node => hasClass(node, 'agy-usage-bar-row'))
    }
    const today = barsIn('today')
    const week = barsIn('week')
    assert.deepEqual(today.map(row => row.props['data-usage-metric']), ['calls', 'tokens', 'cache'])
    const barOf = (row) => collect(row).nodes.find(node => hasClass(node, 'agy-usage-bar'))
    assert.equal(barOf(today[0]).props['data-tone'], 'over')
    assert.equal(barOf(today[0]).props['aria-valuenow'], 100)
    assert.equal(barOf(today[1]).props['data-tone'], 'warn')
    assert.equal(barOf(today[1]).props['aria-valuenow'], 70)
    assert.equal(barOf(today[2]).props['data-tone'], 'info')
    assert.equal(barOf(today[2]).props['aria-valuenow'], 25)
    assert.equal(barOf(week[0]).props['data-tone'], 'ok')
    assert.equal(barOf(week[0]).props['aria-valuenow'], 0)
    assert.ok(todayBars.length >= 0)

    // Drill-down: activation -> behavior, doctor -> diagnostics, usage -> diagnostics.
    tiles()[0].props.onClick()
    view = h.render()
    assert.equal(view.groups.find(g => g.props['data-group'] === 'behavior').props['data-open'], 'true')
    tiles()[1].props.onClick()
    view = h.render()
    assert.equal(view.groups.find(g => g.props['data-group'] === 'diagnostics').props['data-open'], 'true')

    // Run the doctor: the summary tile turns danger and the report gets a filter + command copy.
    view.buttons.find(button => button.props['data-action'] === 'doctor').props.onClick()
    await flush()
    view = h.render()
    assert.equal(tiles()[1].props['data-tone'], 'danger')
    const filterButton = view.buttons.find(button => hasClass(button, 'agy-doctor-filter'))
    assert.ok(filterButton, 'doctor filter button renders')
    assert.equal(filterButton.props['aria-pressed'], 'false')
    filterButton.props.onClick()
    view = h.render()
    const items = nodesWithClass(view, 'agy-doctor-item')
    assert.ok(items.length > 0, 'issues-only view still shows problem items')
    assert.ok(items.every(item => item.props['data-status'] !== 'ok'), 'issues-only hides ok items')
    const commandButton = nodesWithClass(view, 'agy-doctor-copy-cmd')[0]
    assert.ok(commandButton, 'advice with a command gets a copy button')
    assert.equal(commandButton.props['data-command'], 'agy models')
    commandButton.props.onClick()
    await flush(2)
    assert.deepEqual(copied, ['agy models'])
    view = h.render()
    assert.equal(textOf(nodesWithClass(view, 'agy-doctor-copy-cmd')[0]), h.dictionaries.value.zh.doctorCopied)
    assert.equal(tiles()[0].props.onClick !== undefined, true)
  } finally {
    h.close()
    if (previousNavigator === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', previousNavigator)
  }
})

test('UI-27 settings filter: / focuses, matching groups open and highlight, Escape and clear reset', async () => {
  const state = policyState()
  const document = makeDocumentStub()
  const h = await mountSettings({ state, document, storage: foldStorage(false), translate: 'dict' })
  try {
    let view = h.render()
    const filter = () => h.render().inputs.find(node => hasClass(node, 'agy-settings-filter'))
    assert.ok(filter(), 'the settings filter input renders')
    assert.equal(filter().props.placeholder, h.dictionaries.value.zh.settingsFilterPlaceholder)
    assert.equal(filter().props['aria-label'], h.dictionaries.value.zh.settingsFilterLabel)
    assert.equal(h.render().groups.find(g => g.props['data-group'] === 'review').props['data-open'], 'false')

    // '/' focuses the filter unless typing in a control.
    let prevented = false
    document.dispatch('keydown', { key: '/', target: { tagName: 'BODY' }, preventDefault() { prevented = true } })
    assert.equal(prevented, true)
    assert.ok(h.loaded.focusCalls.length >= 1, 'the filter input is focused')
    const before = h.loaded.focusCalls.length
    document.dispatch('keydown', { key: '/', target: { tagName: 'INPUT' }, preventDefault() {} })
    assert.equal(h.loaded.focusCalls.length, before, '/ inside an input does not steal focus')

    filter().props.onChange({ target: { value: '预检' } })
    view = h.render()
    assert.equal(view.groups.find(g => g.props['data-group'] === 'review').props['data-open'], 'true', 'matching group opens')
    assert.equal(view.groups.find(g => g.props['data-group'] === 'review').props.hidden, undefined)
    for (const id of ['overview', 'models', 'behavior', 'diagnostics']) {
      assert.equal(view.groups.find(g => g.props['data-group'] === id).props.hidden, true, `${id} hidden when unmatched`)
    }
    assert.ok(view.texts.some(text => text.includes('1 项匹配')), 'match count is shown')
    assert.ok(nodesWithClass(view, 'agy-settings-filter-clear').length === 1, 'clear button appears with a query')

    // Field-level highlight: soft limit labels are marked inside the policy cards.
    filter().props.onChange({ target: { value: '软上限' } })
    view = h.render()
    const hitNodes = nodesWithClass(view, 'agy-filter-hit')
    assert.ok(hitNodes.length > 0, 'matching fields get the highlight class')
    assert.ok(hitNodes.some(node => collect(node).inputs.some(input => input.props?.id === 'agy-policy-softCallLimit')), 'softCallLimit field is highlighted')

    filter().props.onChange({ target: { value: 'zzzz-no-match' } })
    view = h.render()
    assert.equal(view.groups.every(group => group.props.hidden === true), true)
    assert.ok(view.texts.includes(h.dictionaries.value.zh.settingsFilterEmpty), 'empty match message renders')
    nodesWithClass(view, 'agy-settings-filter-clear')[0].props.onClick()
    view = h.render()
    assert.equal(filter().props.value, '')
    assert.equal(view.groups.some(group => group.props.hidden === true), false)

    filter().props.onChange({ target: { value: '诊断' } })
    view = h.render()
    assert.equal(view.groups.find(g => g.props['data-group'] === 'diagnostics').props.hidden, undefined)
    filter().props.onKeyDown({ key: 'Escape', preventDefault() {} })
    view = h.render()
    assert.equal(filter().props.value, '', 'Escape clears the filter')
    assert.equal(view.groups.some(group => group.props.hidden === true), false)
  } finally {
    h.close()
  }
})

test('UI-27 usage bars: zero soft limits render the no-limit wording instead of an empty bar', async () => {
  const state = { ...policyState(), softCallLimit: 0, softTokenLimit: 0 }
  const configPayload = {
    ok: true, active: true, activeSource: 'session', writable: true, presets: [],
    stats: {
      today: { calls: 1, input: 10, output: 5, thinking: 0, cached: 0, cacheHitPct: 0 },
      week: { calls: 0, input: 0, output: 0, thinking: 0, cached: 0, cacheHitPct: 0 },
    },
  }
  const h = await mountSettings({ state, translate: 'dict', fetchHandler: ({ url, method }) => method === 'GET' && !url.includes('/doctor') ? jsonResponse(configPayload) : jsonResponse({ ok: true }) })
  try {
    h.render()
    await flush()
    const view = h.render()
    const todayCol = view.nodes.find(node => hasClass(node, 'agy-metric-col') && node.props['data-bucket'] === 'today')
    const rows = collect(todayCol).nodes.filter(node => hasClass(node, 'agy-usage-bar-row'))
    const callsRow = rows.find(row => row.props['data-usage-metric'] === 'calls')
    const tokensRow = rows.find(row => row.props['data-usage-metric'] === 'tokens')
    assert.equal(callsRow.props['data-unlimited'], 'true')
    assert.equal(tokensRow.props['data-unlimited'], 'true')
    assert.ok(textOf(callsRow).includes(h.dictionaries.value.zh.policyUnlimited))
    assert.equal(collect(callsRow).nodes.some(node => hasClass(node, 'agy-usage-bar')), false)
    const cacheRow = rows.find(row => row.props['data-usage-metric'] === 'cache')
    assert.equal(collect(cacheRow).nodes.some(node => hasClass(node, 'agy-usage-bar')), true, 'cache bar always renders')
  } finally {
    h.close()
  }
})

test('UI-27 /agy menu: matching scenes are active with a compact summary and tier catalogs put current/common models first', async () => {
  const document = makeDocumentStub()
  const loaded = loadClient(document)
  const registered = []
  const commands = []
  const dictionaries = {}
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject(services, fn) {
      if (services.includes('commandUi')) {
        fn({
          get: name => (name === 'commandUi' ? { register: cmd => { commands.push(cmd); return () => {} } } : undefined),
          effect: fn => fn(),
        })
      }
    },
    get: () => undefined,
    locale: {
      register: (_ns, value) => { Object.assign(dictionaries, value) },
      bind: () => (key) => dictionaries.zh?.[key] ?? key,
    },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_name, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = loaded.definition.factory(loaded.customRequire, ctx)
  bundle.apply(ctx)
  const cmd = commands.find(entry => entry.name === 'agy')
  assert.ok(cmd, '/agy command must register')
  const payload = {
    ok: true, active: true, activeSource: 'session', preset: 'standard', isBlank: false, rootId: 's-menu', writable: true,
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 }, behavior: {}, activation: { enabledByDefault: false, defaultPresets: [] } },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null, activeOverride: true },
    effective: {
      tiers: {
        plan: { model: 'm-strict', effort: 'xhigh', enabled: true },
        consult: { model: 'm-strict', effort: 'medium', enabled: true },
        review: { model: 'm-strict', effort: 'xhigh', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
    },
    catalog: ['m-other', 'm-common', 'm-strict'],
    catalogAt: '',
    efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
    presets: [
      { id: 'strict', tiers: { plan: { model: 'm-strict', effort: 'xhigh' }, consult: { model: 'm-strict', effort: 'medium' }, review: { model: 'm-strict', effort: 'xhigh' } } },
      { id: 'balanced', tiers: { plan: { model: 'm-common', effort: 'high' }, consult: { model: 'm-common', effort: 'low' }, review: { model: 'm-common', effort: 'high' } } },
    ],
  }
  const prevFetch = globalThis.fetch
  globalThis.fetch = async () => jsonResponse(payload)
  try {
    const rows = await cmd.ui.options({ sessionId: 's-menu' })
    const byRow = id => rows.find(row => row.id === id)
    const zh = dictionaries.zh
    assert.equal(byRow('preset:strict').active, true, 'matching scene is marked active')
    assert.equal(byRow('preset:balanced').active, undefined, 'non-matching scene is not active')
    assert.equal(
      byRow('preset:strict').detail,
      `${zh.tierPlanBadge} m-strict·xhigh · ${zh.tierQuickBadge} m-strict·medium · ${zh.tierReviewBadge} m-strict·xhigh`,
    )
    const planRows = rows.filter(row => row.group.name === 'plan')
    assert.deepEqual(planRows.map(row => row.label), ['m-strict', 'm-common', 'm-other'], 'current and scene-common models lead the catalog')
    assert.equal(planRows[0].active, true)
    assert.equal(planRows[0].detail, zh.cmdCurrentActive)
    assert.equal(planRows[1].detail, zh.cmdPickTier)
    assert.equal(rows.filter(row => row.group.name === 'consult').map(row => row.label)[0], 'm-strict')
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
    loaded.shim.unmountAll()
  }
})
test('UI-27 layout guards: policy heading spans the grid, filter clears both icons and native search cancel, effort badge ellipsizes', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  assert.ok(source.includes('.agy-policy-grid>.agy-row-label{grid-column:1/-1}'), 'the policy heading spans every grid column')
  assert.match(source, /\.agy-settings-filter\{[^}]*padding:0 26px 0 24px/, 'filter padding clears the search and clear icons')
  assert.ok(source.includes('.agy-settings-filter::-webkit-search-cancel-button{-webkit-appearance:none;display:none}'), 'native search cancel is hidden')
  assert.match(source, /\.agy-effort-lock\{[^}]*max-width:100%[^}]*text-overflow:ellipsis/, 'the effort badge cannot overflow its narrow column')
 assert.ok(source.includes('.agy-orch-finding-fix-clamped{'), 'long finding fixes clamp with the row toggle')
})

test('UI-30: high-frequency settings switches use role=switch and the 6-level effort control keeps select + segments in sync', async () => {
  const state = {
    ...policyState(),
    planEffort: 'high',
    consultEffort: 'low',
    reviewEffort: 'high',
    enabledByDefault: false,
    defaultAllowSubagents: true,
    skipStartupQuestions: true,
    interruptOnUserMessage: true,
  }
  const h = await mountSettings({ state })
  try {
    let view = h.render()
    for (const id of ['agy-default-allow-subagents', 'agy-activation-global', 'agy-policy-adaptiveReview', 'agy-plan-enabled']) {
      const input = byId(view, id)
      assert.ok(input, `${id} must render`)
      assert.equal(input.props.role, 'switch', `${id} is a capsule switch`)
    }
    assert.ok(nodesWithClass(view, 'agy-switch').length >= 8, 'settings switches share the capsule switch class')
    const segments = nodesWithClass(view, 'agy-effort-segments')
    assert.equal(segments.length, 3, 'one segmented effort bar per tier')
    assert.equal(nodesWithClass(view, 'agy-effort-segment').length, 21, 'default + six efforts per tier')
    assert.equal(byId(view, 'agy-plan-effort').props.disabled, false, 'the native select fallback stays in the DOM')
    const planBar = segments[0]
    const planLow = collect(planBar).buttons.find(button => button.props['data-effort-option'] === 'low')
    assert.ok(planLow)
    planLow.props.onClick()
    await flush(2)
    assert.deepEqual(h.writes.at(-1), ['planEffort', 'low'], 'a segment click writes the same field as the select')
    view = h.render()
    assert.equal(nodesWithClass(collect(nodesWithClass(view, 'agy-effort-segments')[0]), 'agy-effort-segment').find(button => button.props['data-effort-option'] === 'low').props['aria-pressed'], 'true')
    assert.ok(nodesWithClass(view, 'agy-accordion-inner').length > 0, 'open settings groups use the grid-rows accordion wrapper')
  } finally {
    h.close()
  }
})
