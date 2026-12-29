import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// UI-25 (v1.2.5): quick-config dialog logic, shared ModelCombobox, effort
// suffix locking, scope explicitness and destructive-action confirmations.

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

function loadClient(document, extraWindow = {}, { createPortal } = {}) {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  let definition
  const shim = makeHooksShim()
  const focusLog = []
  const react = {
    createElement: (type, props, ...children) => {
      const ref = props?.ref
      if (ref !== undefined && ref !== null && typeof ref === 'object' && ref.current === undefined) {
        ref.current = {
          scrollTop: 0,
          focus() {},
          querySelector(selector) {
            const details = { open: false }
            const target = {
              selector,
              focused: 0,
              scrolled: 0,
              focus() { target.focused += 1 },
              scrollIntoView() { target.scrolled += 1 },
              closest(tag) { return String(tag).toLowerCase() === 'details' ? details : null },
              parentElement: null,
            }
            focusLog.push({ selector, target, details })
            return target
          },
          querySelectorAll() { return [] },
        }
      }
      return { type, props, children }
    },
    Fragment: Symbol('Fragment'),
    ...shim.hooks,
  }
  const customRequire = (specifier) => {
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return { createPortal: createPortal ?? ((children) => children) }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }
  const sandbox = {
    window: { __ModuleLoader__: { load: (value) => { definition = value } }, ...extraWindow },
    document,
    console,
  }
  const run = new Function('window', 'document', 'require', 'console', `${source}\n`)
  run(sandbox.window, sandbox.document, customRequire, console)
  return { definition, shim, react, customRequire, focusLog }
}

function collect(node) {
  const out = { texts: [], classes: [], nodes: [], buttons: [], inputs: [], options: [] }
  const walk = (n) => {
    if (n === null || n === undefined || n === false || n === true) return
    if (Array.isArray(n)) { n.forEach(walk); return }
    if (typeof n === 'string' || typeof n === 'number') { out.texts.push(String(n)); return }
    if (typeof n !== 'object') return
    if (typeof n.type === 'function') { walk(n.type({ ...n.props })); return }
    if (typeof n.type === 'symbol') { walk(n.children); return }
    out.nodes.push(n)
    const cls = typeof n.props?.className === 'string' ? n.props.className : ''
    if (cls) out.classes.push(cls)
    if (n.type === 'button') out.buttons.push(n)
    if (n.type === 'input' || n.type === 'textarea' || n.type === 'select') out.inputs.push(n)
    if (n.props?.role === 'option') out.options.push(n)
    walk(n.children)
  }
  walk(node)
  return out
}
const hasClass = (node, name) => typeof node.props?.className === 'string' && node.props.className.split(/\s+/).includes(name)
const nodesWithClass = (view, name) => view.nodes.filter(node => hasClass(node, name))
const textOf = (node) => collect(node).texts.join(' ')
const buttonWithText = (view, needle) => view.buttons.find(button => textOf(button).includes(needle))
const inputByField = (view, field) => view.inputs.find(node => node.props?.['data-agy-field'] === field)
const tick = async (turns = 8) => { for (let i = 0; i < turns; i += 1) await new Promise(resolve => setImmediate(resolve)) }

function makePayload(overrides = {}) {
  const base = {
    ok: true,
    active: true,
    activeSource: 'session',
    isBlank: false,
    rootId: 's-v125',
    writable: true,
    defaults: {
      tiers: {
        plan: { model: 'm-default-plan', effort: 'medium', enabled: true },
        consult: { model: 'm-default-consult', effort: 'low', enabled: true },
        review: { model: 'm-default-review', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
      activation: { enabledByDefault: false, defaultPresets: ['standard'] },
    },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null, activeOverride: true },
    effective: {
      tiers: {
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: ['m-plan', 'm-consult', 'm-review', 'm-extra'],
    catalogAt: 'now',
    efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
    presets: [{
      id: 'strict',
      tiers: {
        plan: { model: 'm-extra', effort: 'xhigh' },
        consult: { model: 'm-extra', effort: 'medium' },
        review: { model: 'm-extra', effort: 'xhigh' },
      },
    }],
  }
  return {
    ...base,
    ...overrides,
    defaults: {
      ...base.defaults,
      ...(overrides.defaults ?? {}),
      activation: { ...base.defaults.activation, ...(overrides.defaults?.activation ?? {}) },
    },
    session: { ...base.session, ...(overrides.session ?? {}) },
    effective: {
      ...base.effective,
      ...(overrides.effective ?? {}),
      tiers: {
        plan: { ...base.effective.tiers.plan, ...(overrides.effective?.tiers?.plan ?? {}) },
        consult: { ...base.effective.tiers.consult, ...(overrides.effective?.tiers?.consult ?? {}) },
        review: { ...base.effective.tiers.review, ...(overrides.effective?.tiers?.review ?? {}) },
      },
      delegation: { ...base.effective.delegation, ...(overrides.effective?.delegation ?? {}) },
      behavior: { ...base.effective.behavior, ...(overrides.effective?.behavior ?? {}) },
    },
  }
}

function createQuickHarness({ payload = makePayload(), sessionId = 's-v125', windowExtra = {}, createPortal } = {}) {
  const document = makeDocumentStub()
  const loaded = loadClient(document, windowExtra, { createPortal })
  const { definition, shim, customRequire, focusLog } = loaded
  const registered = []
  const dictionaries = {}
  const savedBodies = []
  const requests = []
  let currentPayload = payload
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method ?? 'GET'
    const body = typeof options.body === 'string' && options.body.length > 0 ? JSON.parse(options.body) : undefined
    requests.push({ url: String(url), method, body })
    if (method === 'POST' && body !== undefined) savedBodies.push(body)
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => currentPayload }
  }
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject(services, fn) { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get: () => undefined,
    locale: {
      register: (_ns, value) => { Object.assign(dictionaries, value) },
      bind: () => (key) => (dictionaries.zh?.[key] ?? key),
    },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: {
      inject: (_name, fn) => fn(),
      register: (config, component) => { registered.push({ ...config, component }); return () => {} },
    },
  }
  const bundle = definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  const store = bundle.internals.configStore
  const hero = registered.find(entry => entry.name === 'conversation.hero.options')
  assert.ok(hero, 'hero slot registers the quick dialog host')
  const render = () => {
    shim.begin()
    return collect(hero.component({ sessionId }))
  }
  const open = async (focusTier) => {
    render()
    await store.load(sessionId)
    store.openDialog(sessionId, undefined, focusTier)
    render()
    await tick()
    render()
    return render()
  }
  const close = () => {
    try { shim.unmountAll() } catch {}
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
  return {
    bundle, ctx, store, document, dictionaries, savedBodies, requests, focusLog, sessionId,
    tick, render, open, close,
    setPayload(next) { currentPayload = next },
  }
}

test('UI-25 no-change guard: a clean session scope cannot save or POST via click / Ctrl+Enter', async () => {
  const h = createQuickHarness()
  try {
    let view = await h.open()
    assert.equal(nodesWithClass(view, 'agy-quick-save-preview').length, 0, 'clean draft renders no preview')
    const save = view.buttons.find(b => hasClass(b, 'agy-quick-save'))
    assert.ok(save)
    assert.equal(save.props.disabled, true)
    assert.equal(textOf(save), '无改动')
    await save.props.onClick()
    h.document.dispatch('keydown', { key: 'Enter' })
    nodesWithClass(view, 'agy-quick-modal')[0].props.onKeyDown({ key: 'Enter', ctrlKey: true, preventDefault() {} })
    await h.tick()
    assert.equal(h.savedBodies.length, 0, 'clean session click / shortcut never POST')
    // Global scope is a real write even when unchanged, so it stays saveable.
    nodesWithClass(view, 'agy-scope-option').find(b => b.props['data-scope'] === 'global').props.onClick()
    view = h.render()
    const globalSave = view.buttons.find(b => hasClass(b, 'agy-quick-save'))
    assert.equal(globalSave.props.disabled, false)
    assert.equal(textOf(globalSave), '保存')
    await globalSave.props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 1)
    assert.equal(h.savedBodies[0].scope, 'global')
  } finally {
    h.close()
  }
})

test('UI-30 model combobox floats inside the modal, keeps focus on the list, and cleans up listeners', async () => {
  const listeners = { resize: new Set(), scroll: new Set() }
  const windowExtra = {
    innerWidth: 800,
    innerHeight: 600,
    addEventListener(type, fn) { listeners[type]?.add(fn) },
    removeEventListener(type, fn) { listeners[type]?.delete(fn) },
  }
  const portals = []
  const createPortal = (children, target) => { portals.push({ children, target }); return children }
  const h = createQuickHarness({ windowExtra, createPortal })
  try {
    let view = await h.open()
    const input = inputByField(view, 'plan-model')
    const rowNode = view.nodes.find(node => hasClass(node, 'agy-model-input-row')
      && collect(node).inputs.some(child => child.props?.['data-agy-field'] === 'plan-model'))
    assert.ok(rowNode, 'the plan model picker renders an input row')
    const row = rowNode.props.ref.current
    const rect = { left: 100, top: 500, right: 300, bottom: 530, width: 200, height: 30 }
    row.getBoundingClientRect = () => rect
    const modalHost = { id: 'agy-modal-host' }
    row.closest = selector => selector === '[aria-modal="true"]' ? modalHost : null
    input.props.onFocus()
    view = h.render()
    view = h.render()
    assert.equal(listeners.resize.size, 1, 'the open list listens for resize')
    assert.equal(listeners.scroll.size, 1, 'the open list listens for scroll')
    assert.ok(portals.some(call => call.target === modalHost), 'the list portals into the nearest aria-modal dialog')
    const list = nodesWithClass(view, 'agy-model-list')[0]
    assert.ok(list, 'the open list renders')
    assert.equal(list.props.style.position, 'fixed')
    assert.equal(list.props.style.top, 'auto', 'a low field flips the list above')
    assert.equal(list.props.style.bottom, '104px', 'the flipped list is anchored 4px above the input row')
    assert.equal(list.props.tabIndex, -1, 'the list can take focus without entering the tab order')
    rect.left = 140
    for (const fn of [...listeners.scroll]) fn({ target: list.props.ref.current })
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-model-list')[0].props.style.left, '100px', 'scrolling inside the list does not reposition it')
    rect.left = 100
    input.props.onBlur({ relatedTarget: list.props.ref.current })
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-model-list').length, 1, 'focus moving to the list or its scrollbar keeps it open')
    nodesWithClass(view, 'agy-model-list')[0].props.onBlur({ relatedTarget: null })
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-model-list').length, 0, 'focus leaving the focused list closes it')
    assert.equal(listeners.resize.size, 0, 'closing removes the resize listener')
    assert.equal(listeners.scroll.size, 0, 'closing removes the scroll listener')
    inputByField(view, 'plan-model').props.onFocus()
    view = h.render()
    view = h.render()
    let focused = 0
    const escapeInput = inputByField(view, 'plan-model')
    escapeInput.props.ref.current.focus = () => { focused += 1 }
    nodesWithClass(view, 'agy-model-list')[0].props.onKeyDown({
      key: 'Escape', preventDefault() {}, stopPropagation() {}, nativeEvent: {},
    })
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-model-list').length, 0, 'Escape from the list closes it')
    assert.equal(focused, 1, 'Escape from the list returns focus to the input')
    assert.equal(listeners.scroll.size, 0, 'closing from the list removes its listeners')
    inputByField(view, 'plan-model').props.onFocus()
    view = h.render()
    view = h.render()
    assert.equal(listeners.scroll.size, 1)
    rect.top = -100
    rect.bottom = -70
    for (const fn of [...listeners.scroll]) fn({ target: null })
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-model-list').length, 0, 'a row scrolled out of the viewport closes the list')
    assert.equal(listeners.resize.size, 0, 'the closed list removes its listeners')
    rect.top = 500
    rect.bottom = 530
    inputByField(view, 'plan-model').props.onFocus()
    view = h.render()
    view = h.render()
    assert.equal(listeners.scroll.size, 1)
    h.close()
    assert.equal(listeners.resize.size, 0, 'unmounting the dialog removes the resize listener')
    assert.equal(listeners.scroll.size, 0, 'unmounting the dialog removes the scroll listener')
  } finally {
    h.close()
  }
})

test('UI-25 full preview: one line per dirty field, covering switches, routes, budget and behavior', async () => {
  const h = createQuickHarness()
  try {
    let view = await h.open()
    const modal = () => nodesWithClass(h.render(), 'agy-quick-modal')[0]
    // Change subagent budget only.
    inputByField(view, 'delegation-maxChildren').props.onChange({ target: { value: '3' } })
    view = h.render()
    let lines = nodesWithClass(view, 'agy-quick-diff-line')
    assert.equal(lines.length, 1)
    assert.equal(lines[0].props['data-key'], 'maxChildren')
    assert.equal(lines[0].props['data-field'], 'delegation-maxChildren')
    assert.match(textOf(lines[0]), /最大并发数：2 → 3/)
    assert.match(textOf(nodesWithClass(view, 'agy-quick-dirty-count')[0]), /1 项改动/)
    // The line focuses its control and opens a folded parent details.
    lines[0].props.onClick()
    const focused = h.focusLog.at(-1)
    assert.equal(focused.selector, '[data-agy-field="delegation-maxChildren"]')
    assert.equal(focused.target.focused, 1)
    assert.equal(focused.target.scrolled, 1)
    assert.equal(focused.details.open, true, 'focused control inside a fold opens it')
    // Change a tier switch, a behavior switch and a route.
    inputByField(view, 'plan-enabled').props.onChange({ target: { checked: false } })
    view = h.render()
    inputByField(view, 'behavior-skipStartup').props.onChange({ target: { checked: false } })
    view = h.render()
    inputByField(view, 'consult-model').props.onChange({ target: { value: 'm-extra' } })
    view = h.render()
    lines = nodesWithClass(view, 'agy-quick-diff-line')
    assert.deepEqual(lines.map(line => line.props['data-key']), ['planEnabled', 'consultModel', 'maxChildren', 'skipStartupQuestions'])
    assert.match(textOf(nodesWithClass(view, 'agy-quick-dirty-count')[0]), /4 项改动/)
    // Global-scope activation fields also appear in the same list.
    nodesWithClass(view, 'agy-scope-option').find(b => b.props['data-scope'] === 'global').props.onClick()
    view = h.render()
    inputByField(view, 'activation-enabledByDefault').props.onChange({ target: { checked: true } })
    view = h.render()
    inputByField(view, 'activation-defaultPresets').props.onChange({ target: { value: 'standard\nptc' } })
    view = h.render()
    lines = nodesWithClass(view, 'agy-quick-diff-line')
    assert.ok(lines.some(line => line.props['data-field'] === 'activation-enabledByDefault'))
    assert.ok(lines.some(line => line.props['data-field'] === 'activation-defaultPresets'))
    const countMatch = /(\d+) 项改动/.exec(textOf(nodesWithClass(view, 'agy-quick-dirty-count')[0]))
    assert.ok(countMatch, 'dirty count renders')
    assert.equal(lines.length, Number(countMatch[1]), 'preview line count equals the dirty counter')
  } finally {
    h.close()
  }
})

test('UI-25 ModelCombobox: quick dialog filters/selects with keyboard, has no datalist, and clears in one click', async () => {
  const h = createQuickHarness()
  try {
    let view = await h.open()
    assert.equal(view.nodes.some(node => node.type === 'datalist'), false, 'quick dialog no longer uses datalist')
    const planModel = () => inputByField(view, 'plan-model')
    assert.ok(planModel())
    planModel().props.onFocus()
    view = h.render()
    assert.equal(view.options.length, 4, 'focus opens the full catalog')
    planModel().props.onChange({ target: { value: 'extra' } })
    view = h.render()
    assert.deepEqual(view.options.map(textOf), ['m-extra'], 'typing filters the catalog')
    planModel().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} })
    view = h.render()
    assert.equal(view.options[0].props['data-active'], 'true')
    planModel().props.onKeyDown({ key: 'Enter', preventDefault() {} })
    view = h.render()
    assert.equal(inputByField(view, 'plan-model').props.value, 'm-extra', 'keyboard selection updates the draft')
    assert.equal(view.options.length, 0, 'selection closes the list')
    assert.equal(h.savedBodies.length, 0, 'selecting a model only edits the draft')
    const clear = view.buttons.find(b => hasClass(b, 'agy-model-clear'))
    assert.ok(clear, 'a one-click clear button renders when a model is set')
    assert.equal(clear.props['aria-label'], '清空模型输入')
    clear.props.onClick()
    view = h.render()
    assert.equal(inputByField(view, 'plan-model').props.value, '', 'clear empties the draft field')
    assert.equal(h.savedBodies.length, 0)
  } finally {
    h.close()
  }
})

test('UI-25 effort suffix: a *-high model disables the same-row effort select with an inline badge', async () => {
  const h = createQuickHarness()
  try {
    let view = await h.open()
    inputByField(view, 'plan-model').props.onChange({ target: { value: 'gemini-4-neon-high' } })
    view = h.render()
    const effort = inputByField(view, 'plan-effort')
    assert.equal(effort.props.disabled, true, 'suffix locks the effort select')
    assert.equal(effort.props['data-effort-locked'], 'true')
    assert.ok(textOf(nodesWithClass(view, 'agy-effort-lock')[0]).includes('由模型名决定'))
    // A model without a suffix unlocks it again.
    inputByField(view, 'plan-model').props.onChange({ target: { value: 'gemini-4-neon' } })
    view = h.render()
    assert.equal(inputByField(view, 'plan-effort').props.disabled, false)
    assert.equal(nodesWithClass(view, 'agy-effort-lock').length, 0)
  } finally {
    h.close()
  }
})

test('UI-25 scope explicitness: behavior carries a global badge and session scope can switch to global edit', async () => {
  const h = createQuickHarness()
  try {
    let view = await h.open()
    assert.ok(textOf(nodesWithClass(view, 'agy-scope-badge')[0]).includes('全局生效'))
    const switcher = view.buttons.find(b => hasClass(b, 'agy-quick-switch-global'))
    assert.ok(switcher, 'session scope offers a direct switch to global editing')
    assert.equal(textOf(switcher), '切到全局作用域编辑')
    switcher.props.onClick()
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-scope-option').find(b => b.props['data-scope'] === 'global').props['aria-pressed'], true)
    assert.equal(inputByField(view, 'activation-enabledByDefault').props.disabled, false)
    assert.equal(view.buttons.some(b => hasClass(b, 'agy-quick-switch-global')), false, 'the switch disappears in global scope')
  } finally {
    h.close()
  }
})

test('UI-25 destructive guard: reset session needs inline confirmation and is isolated from revert', async () => {
  const h = createQuickHarness({ payload: makePayload({ session: { hasRoutes: true, routes: null, hasBudget: false, budget: null, activeOverride: true } }) })
  try {
    let view = await h.open()
    const reset = view.buttons.find(b => hasClass(b, 'agy-quick-reset'))
    assert.ok(reset, 'reset session button shows when an override exists')
    assert.ok(nodesWithClass(view, 'agy-quick-foot-danger').length === 1, 'reset lives in its own danger zone')
    await reset.props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 0, 'the first reset click never POSTs')
    view = h.render()
    const confirmBar = nodesWithClass(view, 'agy-quick-reset-confirm')[0]
    assert.ok(confirmBar, 'inline confirmation renders')
    assert.match(textOf(confirmBar), /将清除本会话的全部模型与预算覆盖/)
    // Cancel leaves everything untouched.
    view.buttons.find(b => hasClass(b, 'agy-quick-reset-cancel')).props.onClick()
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-quick-reset-confirm').length, 0)
    assert.equal(h.savedBodies.length, 0)
    // Re-arm and confirm.
    view.buttons.find(b => hasClass(b, 'agy-quick-reset')).props.onClick()
    view = h.render()
    await view.buttons.find(b => hasClass(b, 'agy-quick-reset-confirm-action')).props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 1)
    assert.deepEqual(h.savedBodies[0], { sessionId: 's-v125', scope: 'session', clearSession: true })
  } finally {
    h.close()
  }
})

test('UI-26 focusTier: opening from a seat focuses and highlights that tier only', async () => {
  const h = createQuickHarness()
  try {
    let view = await h.open('review')
    await new Promise(resolve => setTimeout(resolve, 10))
    view = h.render()
    const rows = nodesWithClass(view, 'agy-quick-tier')
    assert.equal(rows.find(row => row.props['data-tier'] === 'review').props['data-focused'], 'true')
    assert.equal(rows.filter(row => row.props['data-focused'] === 'true').length, 1)
    assert.ok(h.focusLog.some(entry => entry.selector === '[data-agy-field="review-model"]'), 'focus effect targets the review model input')
    // No focusTier means no highlighted row.
    h.focusLog.length = 0
    view = await h.open()
    await new Promise(resolve => setTimeout(resolve, 10))
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-quick-tier').filter(row => row.props['data-focused'] === 'true').length, 0)
    assert.equal(h.focusLog.some(entry => entry.selector.includes('-model')), false)
  } finally {
    h.close()
  }
})

test('UI-25 settings TierFields: suffix lock badge and clear button save once', async () => {
  const document = makeDocumentStub()
  const storage = makeMemoryStorage({ 'dsh-agy-mode:settings-fold:v1': JSON.stringify({ overview: true, models: true, behavior: true, review: true, diagnostics: true }) })
  const loaded = loadClient(document, { localStorage: storage })
  const { definition, shim, customRequire } = loaded
  const writes = []
  const state = { planModel: 'gemini-4-neon-high', consultModel: 'm-consult', reviewModel: 'm-review', modelCatalog: 'm-plan\nm-consult\nm-review\ngemini-4-neon-high', modelCatalogAt: '' }
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async (field, value) => { writes.push([field, value]); state[field] = value },
  }
  const dictionaries = {}
  const registered = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) })
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: (_ns, value) => Object.assign(dictionaries, value), bind: () => (key) => dictionaries.zh?.[key] ?? key },
      configForms: { get: () => form },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const entry = registered.find(item => item.name === 'plugins.bundle.config')
    const render = () => { shim.begin(); return collect(entry.component({})) }
    let view = render()
    const effort = view.inputs.find(node => node.props?.id === 'agy-plan-effort')
    assert.equal(effort.props.disabled, true, 'settings effort select locks for a suffixed model')
    assert.equal(effort.props['data-effort-locked'], 'true')
    assert.ok(textOf(nodesWithClass(view, 'agy-effort-lock')[0]).includes('由模型名决定'))
    const clear = view.buttons.find(b => hasClass(b, 'agy-model-clear') && b.props['aria-label'] === '清空模型输入')
    assert.ok(clear, 'settings combobox offers the same clear button')
    clear.props.onClick()
    await tick()
    view = render()
    assert.deepEqual(writes, [['planModel', '']], 'clear writes the empty model once')
    assert.equal(view.inputs.find(node => node.props?.id === 'agy-plan-effort').props.disabled, false)
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('UI-25 GateControls: reset conversation / rounds arm an inline confirmation before posting', () => {
  const document = makeDocumentStub()
  const loaded = loadClient(document)
  const { definition, shim, customRequire } = loaded
  const registered = []
  const dictionaries = {}
  const actions = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get: (name) => {
      if (name === 'sidebarRightTabs') return { register() { return () => {} } }
      if (name === 'sidebarRight') return { openTab() {}, openTabIn() {} }
      return undefined
    },
    locale: { register: (_ns, value) => Object.assign(dictionaries, value), bind: () => (key) => dictionaries.zh?.[key] ?? key },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  assert.ok(body)
  const snapshot = (epoch = 1) => ({
    sessionId: 'session-gate-v125',
    active: true,
    preset: 'standard',
    seats: [], steps: [], calls: [], reviewHistory: [],
    gate: { state: 'stalled', dirty: 1, cwds: ['/repo'], epoch, rounds: 1, stalled: true, reviewing: 0, unresolved: [{ severity: 'major', problem: 'p' }], requireReview: true },
    live: { status: 'running' },
    conversation: { turns: 1, maxTurns: 5 },
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  })
  const render = (snap = snapshot()) => { shim.begin(); return collect(body.component.preview(snap, { onAction: (action, extra) => actions.push([action, extra]) })) }
  let view = render()
  const button = (label) => view.buttons.find(b => textOf(b).includes(label))
  // Reset conversation: first click arms, cancel hides, confirm posts.
  button('重置 agy 会话').props.onClick()
  view = render()
  assert.equal(actions.length, 0, 'first click does not post')
  let bar = nodesWithClass(view, 'agy-orch-confirm')[0]
  assert.ok(bar, 'inline confirmation bar renders')
  assert.match(textOf(bar), /确认重置本会话的 agy 续接会话/)
  button('取消').props.onClick()
  view = render()
  assert.equal(nodesWithClass(view, 'agy-orch-confirm').length, 0)
  button('重置 agy 会话').props.onClick()
  view = render()
  view.buttons.find(b => b.props['data-confirm-action'] === 'reset-conversation').props.onClick()
  assert.deepEqual(actions, [['reset-conversation', undefined]])
  // Reset rounds: same guard, and an epoch change disarms it.
  view = render()
  button('重置轮次继续修复').props.onClick()
  view = render()
  assert.equal(actions.length, 1)
  bar = nodesWithClass(view, 'agy-orch-confirm')[0]
  assert.match(textOf(bar), /确认重置轮次并继续修复/)
  view = render(snapshot(2))
  view = render(snapshot(2))
  assert.equal(nodesWithClass(view, 'agy-orch-confirm').length, 0, 'a gate epoch change disarms the confirmation')
  button('重置轮次继续修复').props.onClick()
  view = render(snapshot(2))
  view = render(snapshot(2))
  view.buttons.find(b => b.props['data-confirm-action'] === 'reset-rounds').props.onClick()
  assert.deepEqual(actions, [['reset-conversation', undefined], ['reset-rounds', undefined]])
  shim.unmountAll()
})
test('UI-25 keyboard: Escape closes only an open combobox and Ctrl+Enter saves without selecting an option', async () => {
  const h = createQuickHarness()
  try {
    let view = await h.open()
    const planModel = () => inputByField(h.render(), 'plan-model')
    planModel().props.onFocus()
    view = h.render()
    assert.equal(view.options.length, 4, 'the catalog is open before Escape')
    let prevented = false
    let stopped = false
    let immediate = false
    planModel().props.onKeyDown({
      key: 'Escape',
      preventDefault() { prevented = true },
      stopPropagation() { stopped = true },
      nativeEvent: { stopImmediatePropagation() { immediate = true } },
    })
    assert.equal(prevented, true)
    assert.equal(stopped, true, 'Escape must not bubble to the modal/document close handler')
    assert.equal(immediate, true)
    view = h.render()
    assert.equal(view.options.length, 0, 'Escape closes the listbox')
    assert.equal(h.store.getDialog().open, true, 'Escape in an open combobox must not close the clean dialog')
    // Even if a document listener receives an already-handled Escape, it stays quiet.
    h.document.dispatch('keydown', { key: 'Escape', defaultPrevented: true })
    assert.equal(h.store.getDialog().open, true, 'a defaultPrevented Escape does not close the dialog')

    // Dirty draft: Escape on the open combobox must not arm the close confirmation.
    planModel().props.onChange({ target: { value: 'm-edited' } })
    view = h.render()
    planModel().props.onFocus()
    view = h.render()
    assert.ok(view.options.length > 0)
    planModel().props.onKeyDown({
      key: 'Escape',
      preventDefault() {},
      stopPropagation() {},
      nativeEvent: { stopImmediatePropagation() {} },
    })
    view = h.render()
    assert.equal(view.options.length, 0)
    assert.equal(nodesWithClass(view, 'agy-quick-confirm').length, 0, 'Escape in the combobox does not arm discard confirmation')
    assert.equal(h.store.getDialog().open, true)

    // Ctrl+Enter while an option is active must not select that option first.
    planModel().props.onChange({ target: { value: 'm-edited-2' } })
    view = h.render()
    planModel().props.onFocus()
    view = h.render()
    planModel().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} })
    view = h.render()
    assert.equal(view.options[0].props['data-active'], 'true')
    let ctrlPrevented = false
    planModel().props.onKeyDown({ key: 'Enter', ctrlKey: true, preventDefault() { ctrlPrevented = true } })
    assert.equal(ctrlPrevented, false, 'the combobox leaves Ctrl+Enter to the dialog save shortcut')
    view = h.render()
    assert.equal(inputByField(view, 'plan-model').props.value, 'm-edited-2', 'Ctrl+Enter did not select the active option')
    nodesWithClass(view, 'agy-quick-modal')[0].props.onKeyDown({ key: 'Enter', ctrlKey: true, preventDefault() {} })
    await tick()
    assert.equal(h.savedBodies.length, 1, 'Ctrl+Enter saves the dialog once')
    assert.equal(h.savedBodies[0].tiers.plan.model, 'm-edited-2')
    assert.equal(h.store.getDialog().open, false)
  } finally {
    h.close()
  }
})

test('UI-30 quick dialog: scope indicator, segmented effort, suffix locking and switches stay in sync', async () => {
  const h = createQuickHarness()
  try {
    let view = await h.open()
    assert.equal(nodesWithClass(view, 'agy-quick-scope')[0].props['data-scope'], 'session')
    nodesWithClass(view, 'agy-scope-option').find(button => button.props['data-scope'] === 'global').props.onClick()
    view = h.render()
    assert.equal(nodesWithClass(view, 'agy-quick-scope')[0].props['data-scope'], 'global', 'the sliding scope indicator follows the chosen scope')
    const bars = nodesWithClass(view, 'agy-effort-segments')
    assert.equal(bars.length, 3, 'each tier has a 6-level + default segmented bar')
    assert.equal(collect(bars[0]).buttons.filter(button => button.props['data-effort-option'] !== undefined).length, 7)
    const planLow = collect(bars[0]).buttons.find(button => button.props['data-effort-option'] === 'low')
    planLow.props.onClick()
    view = h.render()
    assert.equal(inputByField(view, 'plan-effort').props.value, 'low', 'segment clicks update the same draft as the native select')
    inputByField(view, 'plan-model').props.onChange({ target: { value: 'gemini-4-neon-high' } })
    view = h.render()
    const lockedBar = collect(nodesWithClass(view, 'agy-effort-segments')[0]).buttons
    assert.ok(lockedBar.every(button => button.props.disabled === true), 'a suffixed model disables the segmented effort controls too')
    assert.equal(inputByField(view, 'plan-effort').props.disabled, true)
    const activeSwitch = view.inputs.find(input => input.props?.['data-agy-field'] === 'active')
    assert.equal(activeSwitch.props.role, 'switch')
    const tierSwitch = inputByField(view, 'plan-enabled')
    assert.equal(tierSwitch.props.role, 'switch')
    assert.ok(nodesWithClass(view, 'agy-switch').length >= 4, 'quick-dialog toggles use the capsule switch class')
    const { modelListPosition } = h.bundle.internals
    const below = modelListPosition({ left: 100, top: 10, right: 300, bottom: 40, width: 200, height: 30 }, { width: 800, height: 600 })
    assert.equal(below.position, 'fixed')
    assert.equal(below.top, '44px')
    assert.equal(below.bottom, 'auto')
    assert.equal(below.left, '100px')
    assert.equal(below.width, '200px')
    assert.equal(below.maxHeight, '168px')
    assert.equal(below.right, 'auto')
    const clamped = modelListPosition({ left: 750, top: 10, right: 950, bottom: 40, width: 200, height: 30 }, { width: 800, height: 600 })
    assert.equal(clamped.left, '592px', 'the floating list clamps inside the right viewport margin')
    const flipped = modelListPosition({ left: 100, top: 560, right: 300, bottom: 590, width: 200, height: 30 }, { width: 800, height: 600 })
    assert.equal(flipped.top, 'auto')
    assert.equal(flipped.bottom, '44px', 'a flipped list anchors its bottom edge 4px above the input')
    assert.equal(flipped.maxHeight, '168px')
    const tight = modelListPosition({ left: 100, top: 100, right: 300, bottom: 130, width: 200, height: 30 }, { width: 800, height: 140 })
    assert.equal(tight.top, 'auto')
    assert.equal(tight.bottom, '44px')
    assert.equal(tight.maxHeight, '88px', 'a short viewport never asks for more height than the space above the input')
    assert.ok(140 - Number.parseInt(tight.bottom, 10) <= 100 - 4, 'the flipped list bottom never overlaps the input')
  } finally {
    h.close()
  }
})
