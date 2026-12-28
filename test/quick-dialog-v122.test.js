import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// --- minimal stateful bundle harness for the v1.2.2 quick dialog (UI-11) ----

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
    dispatch(type, event) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event)
    },
    listenerCount(type) { return listeners.get(type)?.size ?? 0 },
    createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }),
    head: { appendChild() {}, removeChild() {} },
    body: {},
  }
}

function loadClient(document) {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  let definition
  const shim = makeHooksShim()
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    ...shim.hooks,
  }
  const customRequire = (specifier) => {
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return { createPortal: (children) => children }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }
  const sandbox = {
    window: { __ModuleLoader__: { load: (value) => { definition = value } } },
    document,
    console,
  }
  const run = new Function('window', 'document', 'require', 'console', `${source}\n`)
  run(sandbox.window, sandbox.document, customRequire, console)
  return { definition, shim, react, customRequire }
}

/** Expand a stubbed element tree, collecting texts, classes, buttons and inputs. */
function collect(node) {
  const out = { texts: [], classes: [], nodes: [], buttons: [], inputs: [] }
  const walk = (n) => {
    if (n === null || n === undefined || n === false || n === true) return
    if (Array.isArray(n)) { n.forEach(walk); return }
    if (typeof n === 'string' || typeof n === 'number') { out.texts.push(String(n)); return }
    if (typeof n !== 'object') return
    if (typeof n.type === 'function') { walk(n.type({ ...n.props })); return }
    out.nodes.push(n)
    const cls = typeof n.props?.className === 'string' ? n.props.className : ''
    if (cls) out.classes.push(...cls.split(/\s+/).filter(Boolean))
    if (n.type === 'button') out.buttons.push(n)
    if (n.type === 'input' || n.type === 'textarea' || n.type === 'select') out.inputs.push(n)
    walk(n.children)
  }
  walk(node)
  return out
}

const hasClass = (node, name) => typeof node.props?.className === 'string'
  && node.props.className.split(/\s+/).includes(name)
const nodesWithClass = (view, name) => view.nodes.filter(node => hasClass(node, name))
const textOf = (node) => collect(node).texts.join(' ')
const buttonWithText = (view, needle) => view.buttons.find(button => textOf(button) === needle)
const buttonContaining = (view, needle) => view.buttons.find(button => textOf(button).includes(needle))

function makePayload(overrides = {}) {
  const base = {
    ok: true,
    active: true,
    activeSource: 'session',
    isBlank: false,
    rootId: 's-v122',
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
    session: {
      hasRoutes: false,
      routes: null,
      hasBudget: false,
      budget: null,
      activeOverride: true,
    },
    effective: {
      tiers: {
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: false },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: ['m-plan', 'm-consult', 'm-review', 'm-strict'],
    catalogAt: 'now',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    presets: [{
      id: 'strict',
      tiers: {
        plan: { model: 'm-strict', effort: 'xhigh' },
        consult: { model: 'm-strict', effort: 'medium' },
        review: { model: 'm-strict', effort: 'xhigh' },
      },
    }],
  }
  return {
    ...base,
    ...overrides,
    defaults: {
      ...base.defaults,
      ...(overrides.defaults ?? {}),
      activation: {
        ...base.defaults.activation,
        ...(overrides.defaults?.activation ?? {}),
      },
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

/** A fetch stub that answers GET with the payload and records every POST body. */
function createQuickDialogHarness({ payload = makePayload(), sessionId = 's-v122', translate = 'key', locale = 'zh' } = {}) {
  const document = makeDocumentStub()
  const { definition, shim, customRequire } = loadClient(document)
  const registered = []
  const dictionaries = {}
  const savedBodies = []
  const requests = []
  let currentPayload = payload
  const prevFetch = globalThis.fetch
  const jsonResponse = (data) => ({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => data,
  })
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method ?? 'GET'
    const body = typeof options.body === 'string' && options.body.length > 0 ? JSON.parse(options.body) : undefined
    requests.push({ url: String(url), method, body })
    if (method === 'POST' && body !== undefined) savedBodies.push(body)
    return jsonResponse(currentPayload)
  }
  const ctx = {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject(services, fn) { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get: () => undefined,
    locale: {
      register: (_ns, value) => { Object.assign(dictionaries, value) },
      bind: () => (key) => (translate === 'dict' ? (dictionaries[locale]?.[key] ?? key) : key),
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
  assert.ok(hero, 'the hero slot must register the quick dialog host')

  const tick = async (turns = 6) => {
    for (let i = 0; i < turns; i += 1) await new Promise(resolve => setImmediate(resolve))
  }
  const render = () => {
    shim.begin()
    return collect(hero.component({ sessionId }))
  }
  const open = async () => {
    render() // mount the host so registerHost records 'hero:<sessionId>'
    await store.load(sessionId)
    store.openDialog(sessionId)
    render() // runs the rebase effect (sets draft/baseline/scope)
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
    bundle,
    ctx,
    store,
    document,
    dictionaries,
    savedBodies,
    requests,
    sessionId,
    tick,
    render,
    open,
    close,
    setPayload(next) { currentPayload = next },
    payload: () => currentPayload,
  }
}

const scopeButton = (view, scope) => nodesWithClass(view, 'agy-scope-option')
  .find(node => node.props?.['data-scope'] === scope)
const closeButton = (view) => nodesWithClass(view, 'agy-close')[0]
const overlayOf = (view) => nodesWithClass(view, 'agy-overlay')[0]
const dirtyOf = (view) => nodesWithClass(view, 'agy-quick-dirty')[0]
const confirmOf = (view) => nodesWithClass(view, 'agy-quick-confirm')[0]
const sceneCardOf = (view, preset = 'strict') => nodesWithClass(view, 'agy-scene-card')
  .find(node => node.props?.['data-preset'] === preset)
const sceneBoxOf = (view, preset = 'strict') => nodesWithClass(view, 'agy-scene-card-box')
  .find(node => node.props?.['data-preset'] === preset)
const savePreviewLines = (view) => nodesWithClass(view, 'agy-quick-diff-line')
const scenePreviewLines = (view, preset = 'strict') => collect(sceneBoxOf(view, preset)).nodes
  .filter(node => hasClass(node, 'agy-scene-preview-line'))
const inputsByClass = (view, cls) => view.inputs.filter(node => hasClass(node, cls))
const sessionToggle = (view) => inputsByClass(view, 'agy-activation-session')[0]
const globalToggle = (view) => inputsByClass(view, 'agy-activation-global')[0]
const defaultPresetsArea = (view) => inputsByClass(view, 'agy-textarea')[0]
const modelInputs = (view) => view.inputs.filter(node => node.props?.type === 'text')
const effortSelects = (view) => view.inputs.filter(node => node.type === 'select')
const tierToggles = (view) => inputsByClass(view, 'agy-tier-toggle')

test('UI-11 structure: dialog root aria hooks, title id and scope buttons with aria-pressed', async () => {
  const h = createQuickDialogHarness()
  try {
    const view = await h.open()
    const root = overlayOf(view)
    assert.ok(root, 'the dialog root must render')
    assert.equal(root.props.role, 'dialog')
    assert.equal(root.props['aria-modal'], 'true')
    assert.equal(root.props['aria-labelledby'], 'agy-quick-title')
    const title = view.nodes.find(node => node.props?.id === 'agy-quick-title')
    assert.ok(title, 'the element with id agy-quick-title must exist')
    assert.equal(textOf(title), 'quickTitle')
    assert.equal(closeButton(view).props['aria-label'], 'close')

    const scopes = nodesWithClass(view, 'agy-scope-option')
    assert.equal(scopes.length, 2, 'the scope control must be a two-option segmented control')
    assert.deepEqual(scopes.map(node => node.props['data-scope']).sort(), ['global', 'session'])
    for (const scope of scopes) assert.equal(typeof scope.props['aria-pressed'], 'boolean')
    assert.equal(scopeButton(view, 'session').props['aria-pressed'], true)
    assert.equal(scopeButton(view, 'global').props['aria-pressed'], false)
    assert.equal(scopeButton(view, 'session').props.disabled, false)
    assert.equal(view.texts.includes('quickAlsoDefault'), false, 'the old footer also-default checkbox is gone')
    assert.equal(view.texts.includes('quickScopeTitle'), true)
  } finally {
    h.close()
  }
})

test('UI-11 scope: session save keeps the old session payload shape, global save carries activation', async () => {
  const h = createQuickDialogHarness({
    payload: makePayload({ defaults: { activation: { enabledByDefault: false, defaultPresets: ['standard', 'ptc'] } } }),
  })
  try {
    let view = await h.open()
    assert.equal(h.savedBodies.length, 0, 'opening the dialog must not write')
    // Session scope: global defaults are visible but read-only.
    assert.equal(globalToggle(view).props.disabled, true)
    assert.equal(defaultPresetsArea(view).props.disabled, true)
    assert.equal(defaultPresetsArea(view).props.value, 'standard\nptc')

    // UI-25: a clean session scope has nothing to save; the save button is
    // disabled and neither a click nor Ctrl+Enter may POST.
    const cleanSave = buttonWithText(view, 'quickNoChanges')
    assert.ok(cleanSave, 'a clean session dialog labels its disabled save button "No changes"')
    assert.equal(cleanSave.props.disabled, true)
    await cleanSave.props.onClick()
    nodesWithClass(view, 'agy-quick-modal')[0].props.onKeyDown({ key: 'Enter', ctrlKey: true, preventDefault() {} })
    await h.tick()
    assert.equal(h.savedBodies.length, 0, 'a clean session scope must not write an override')
    assert.equal(nodesWithClass(view, 'agy-quick-save-preview').length, 0, 'a clean draft renders no save preview')
    modelInputs(view)[0].props.onChange({ target: { value: 'm-edited' } })
    view = h.render()
    await buttonWithText(view, 'quickSave').props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 1)
    const sessionBody = h.savedBodies[0]
    assert.equal(sessionBody.sessionId, 's-v122')
    assert.equal(sessionBody.scope, 'session')
    assert.equal(sessionBody.alsoSaveDefault, false)
    assert.equal('activation' in sessionBody, false, 'a session save must not write the global activation policy')
    assert.equal('sessionActive' in sessionBody, false, 'an unchanged active toggle must not pin the session')
    assert.deepEqual(sessionBody.tiers, {
      plan: { model: 'm-edited', effort: 'high', enabled: true },
      consult: { model: 'm-consult', effort: 'low', enabled: true },
      review: { model: 'm-review', effort: 'high', enabled: false },
    })
    assert.deepEqual(sessionBody.delegation, { allow: true, maxChildren: 2, maxDepth: 1 })
    assert.deepEqual(sessionBody.behavior, { skipStartupQuestions: true, interruptOnUserMessage: true })
    assert.equal(h.store.getDialog().open, false, 'a successful save closes the dialog')

    // Reopen, switch the explicit scope to global and edit the global defaults.
    view = await h.open()
    assert.equal(globalToggle(view).props.disabled, true)
    scopeButton(view, 'global').props.onClick()
    view = h.render()
    assert.equal(scopeButton(view, 'global').props['aria-pressed'], true)
    assert.equal(scopeButton(view, 'session').props['aria-pressed'], false)
    assert.equal(globalToggle(view).props.disabled, false, 'global defaults are editable in global scope')
    assert.equal(defaultPresetsArea(view).props.disabled, false)
    globalToggle(view).props.onChange({ target: { checked: true } })
    view = h.render()
    defaultPresetsArea(view).props.onChange({ target: { value: 'standard\nptc\nminimal' } })
    view = h.render()
    assert.ok(dirtyOf(view))
    // Leaving global scope drops global-only edits: a session save cannot write them.
    scopeButton(view, 'session').props.onClick()
    view = h.render()
    assert.equal(globalToggle(view).props.disabled, true)
    assert.equal(globalToggle(view).props.checked, false, 'baseline enabledByDefault is restored')
    assert.equal(defaultPresetsArea(view).props.value, 'standard\nptc')
    assert.equal(dirtyOf(view), undefined, 'leaving global scope clears its dirty edits')
    // Go back to global and make the edits that get saved.
    scopeButton(view, 'global').props.onClick()
    view = h.render()
    globalToggle(view).props.onChange({ target: { checked: true } })
    view = h.render()
    defaultPresetsArea(view).props.onChange({ target: { value: 'standard\nptc\nminimal' } })
    view = h.render()
    await buttonWithText(view, 'quickSave').props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 2)
    const globalBody = h.savedBodies[1]
    assert.equal(globalBody.scope, 'global')
    assert.equal(globalBody.alsoSaveDefault, true)
    assert.deepEqual(globalBody.activation, { enabledByDefault: true, defaultPresets: 'standard\nptc\nminimal' })
    assert.equal('sessionActive' in globalBody, false)
    assert.deepEqual(globalBody.tiers, {
      plan: { model: 'm-plan', effort: 'high', enabled: true },
      consult: { model: 'm-consult', effort: 'low', enabled: true },
      review: { model: 'm-review', effort: 'high', enabled: false },
    })

    // Switching back to session makes the global fields read-only again.
    view = await h.open()
    scopeButton(view, 'global').props.onClick()
    view = h.render()
    assert.equal(globalToggle(view).props.disabled, false)
    scopeButton(view, 'session').props.onClick()
    view = h.render()
    assert.equal(globalToggle(view).props.disabled, true)
    assert.equal(defaultPresetsArea(view).props.disabled, true)
  } finally {
    h.close()
  }
})

test('UI-11 scope: a blank session only offers global and always saves with activation', async () => {
  const blankPayload = makePayload({
    active: false,
    activeSource: 'global-default',
    isBlank: true,
    rootId: undefined,
    session: { hasRoutes: false, hasBudget: false, activeOverride: undefined },
  })
  const h = createQuickDialogHarness({ payload: blankPayload })
  try {
    let view = await h.open()
    assert.equal(scopeButton(view, 'session').props.disabled, true, 'a blank session cannot choose session scope')
    assert.equal(scopeButton(view, 'session').props['aria-pressed'], false)
    assert.equal(scopeButton(view, 'global').props['aria-pressed'], true)
    assert.equal(globalToggle(view).props.disabled, false)
    assert.equal(defaultPresetsArea(view).props.disabled, false)
    assert.equal(view.texts.includes('quickScopeBlankHint'), true)
    assert.equal(sessionToggle(view), undefined, 'a blank session has no session activation switch')
    await buttonWithText(view, 'quickSave').props.onClick()
    await h.tick()
    const body = h.savedBodies[0]
    assert.equal(body.scope, 'global')
    assert.equal(body.alsoSaveDefault, true)
    assert.equal(body.activation.enabledByDefault, false)
    assert.equal(body.activation.defaultPresets, 'standard')
    assert.equal('sessionActive' in body, false)
  } finally {
    h.close()
  }

  // rootId missing (even without isBlank) also forces global scope.
  const h2 = createQuickDialogHarness({ payload: makePayload({ rootId: undefined, isBlank: false }) })
  try {
    const view = await h2.open()
    assert.equal(scopeButton(view, 'session').props.disabled, true)
    assert.equal(scopeButton(view, 'global').props['aria-pressed'], true)
  } finally {
    h2.close()
  }
})

test('UI-11 scene cards: selecting a card previews the draft, saves the preview and keeps switched-off tiers off', async () => {
  const h = createQuickDialogHarness()
  try {
    let view = await h.open()
    const card = sceneCardOf(view, 'strict')
    assert.ok(card, 'the strict scene must render as a card')
    assert.equal(card.type, 'button')
    assert.equal(textOf(card), 'presetStrict', 'the card label keeps the localized preset label as its own text')
    assert.equal(card.props['data-preset'], 'strict')
    assert.equal(card.props['aria-pressed'], false, 'the card is not selected while the draft uses other routes')

    const box = sceneBoxOf(view, 'strict')
    assert.ok(box, 'the card pays a stable agy-scene-card-box class')
    assert.equal(box.props['data-preset'], 'strict')
    // Before selection the preview already shows which tiers the scene will change.
    let preview = scenePreviewLines(view, 'strict')
    assert.deepEqual(preview.map(node => node.props['data-tier']), ['plan', 'consult', 'review'])
    assert.equal(textOf(preview[0]), 'tierPlan: m-plan · high → m-strict · xhigh')
    assert.equal(textOf(preview[1]), 'tierConsult: m-consult · low → m-strict · medium')
    assert.equal(textOf(preview[2]), 'tierReview: m-review · high → m-strict · xhigh')
    assert.equal(savePreviewLines(view).length, 0, 'the draft still matches the effective tiers')
    assert.equal(nodesWithClass(view, 'agy-quick-save-preview').length, 0, 'a clean draft renders no save preview')

    // Selecting the card only edits the draft (models and efforts), never saves.
    card.props.onClick()
    view = h.render()
    assert.equal(h.savedBodies.length, 0, 'clicking a scene card must not save immediately')
    assert.deepEqual(modelInputs(view).map(node => node.props.value), ['m-strict', 'm-strict', 'm-strict'])
    assert.deepEqual(effortSelects(view).map(node => node.props.value), ['xhigh', 'medium', 'xhigh'])
    assert.equal(tierToggles(view)[0].props.checked, true)
    assert.equal(tierToggles(view)[2].props.checked, false, 'a scene must not re-enable a switched-off tier')
    assert.equal(sceneCardOf(view, 'strict').props['aria-pressed'], true)
    assert.equal(dirtyOf(view) !== undefined, true, 'selecting a scene leaves an unsaved draft')

    // After selection the scene preview still shows the three changed tiers,
    // while the save preview lists every dirty field (one line per field).
    preview = scenePreviewLines(view, 'strict')
    const draftPreview = savePreviewLines(view)
    assert.equal(preview.length, 3)
    assert.equal(draftPreview.length, 6)
    assert.deepEqual(draftPreview.map(node => node.props['data-key']), [
      'planModel', 'planEffort', 'consultModel', 'consultEffort', 'reviewModel', 'reviewEffort',
    ])
    assert.equal(draftPreview.every(node => node.props['data-field'] !== undefined), true)
    assert.equal(scenePreviewLines(view, 'strict').every(node => node.props['data-tier'] !== undefined), true)

    await buttonWithText(view, 'quickSave').props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 1)
    const body = h.savedBodies[0]
    assert.equal(body.scope, 'session')
    assert.deepEqual(body.tiers, {
      plan: { model: 'm-strict', effort: 'xhigh', enabled: true },
      consult: { model: 'm-strict', effort: 'medium', enabled: true },
      review: { model: 'm-strict', effort: 'xhigh', enabled: false },
    })
    // Every saved route has a preview line for its tier and field.
    for (const tier of ['plan', 'consult', 'review']) {
      const modelLine = draftPreview.find(node => node.props['data-key'] === `${tier}Model`)
      const effortLine = draftPreview.find(node => node.props['data-key'] === `${tier}Effort`)
      assert.ok(modelLine && modelLine.props['data-tier'] === tier)
      assert.ok(effortLine && effortLine.props['data-tier'] === tier)
    }
  } finally {
    h.close()
  }
})

test('UI-11 scene cards: a scene that matches the effective routes shows the localized no-change line', async () => {
  const matching = {
    id: 'balanced',
    tiers: {
      plan: { model: 'm-plan', effort: 'high' },
      consult: { model: 'm-consult', effort: 'low' },
      review: { model: 'm-review', effort: 'high' },
    },
  }
  const h = createQuickDialogHarness({ payload: makePayload({ presets: [matching] }), translate: 'dict', locale: 'zh' })
  try {
    const view = await h.open()
    assert.equal(scenePreviewLines(view, 'balanced').length, 0)
    const box = sceneBoxOf(view, 'balanced')
    assert.ok(textOf(box).includes('无改动'), `zh no-change line must render, got: ${textOf(box)}`)
    assert.equal(sceneCardOf(view, 'balanced').props['aria-pressed'], true)
    assert.equal(textOf(sceneCardOf(view, 'balanced')), '日常均衡')
    assert.equal(nodesWithClass(view, 'agy-quick-save-preview').length, 0, 'a clean draft renders no save preview')
  } finally {
    h.close()
  }
})

test('UI-11 dirty + close: editing flags the draft; close/overlay/Escape ask first; cancel keeps it; discard closes', async () => {
  const h = createQuickDialogHarness()
  try {
    // A clean dialog closes immediately from the close button.
    let view = await h.open()
    assert.equal(dirtyOf(view), undefined)
    closeButton(view).props.onClick()
    assert.equal(h.store.getDialog().open, false, 'a clean dialog closes without confirmation')
    await h.tick()

    view = await h.open()
    modelInputs(view)[0].props.onChange({ target: { value: 'm-edited' } })
    view = h.render()
    assert.ok(dirtyOf(view), 'editing a field must show the unsaved indicator')
    assert.equal(textOf(dirtyOf(view)), 'quickDirty')
    assert.equal(buttonWithText(view, 'quickSave').props.disabled, false, 'Save remains enabled while dirty')
    assert.equal(savePreviewLines(view).length, 1, 'one dirty field renders one preview line')
    assert.equal(savePreviewLines(view)[0].props['data-key'], 'planModel')

    // × shows the inline confirmation instead of closing.
    closeButton(view).props.onClick()
    view = h.render()
    assert.equal(h.store.getDialog().open, true, 'the close button must not discard unsaved edits')
    assert.ok(confirmOf(view), 'the inline confirmation must render')
    assert.match(textOf(confirmOf(view)), /quickDiscardConfirm/)
    assert.ok(buttonContaining(collect(confirmOf(view)), 'quickDiscard'))
    assert.ok(buttonContaining(collect(confirmOf(view)), 'quickKeepEditing'))
    assert.equal(nodesWithClass(view, 'agy-quick-confirm-text')[0].props.role, 'alert', 'the confirmation text is announced')
    assert.ok(
      collect(nodesWithClass(view, 'agy-quick-foot')[0]).nodes.some(node => hasClass(node, 'agy-quick-confirm')),
      'the confirmation lives inside the sticky footer so it stays visible at any scroll position',
    )

    // Reverting the edit dismisses the confirmation and the dirty indicator.
    modelInputs(view)[0].props.onChange({ target: { value: 'm-plan' } })
    view = h.render()
    assert.equal(dirtyOf(view), undefined, 'reverting to the baseline clears the dirty indicator')
    assert.equal(confirmOf(view), undefined, 'reverting to the baseline clears the confirmation')
    modelInputs(view)[0].props.onChange({ target: { value: 'm-edited' } })
    view = h.render()
    closeButton(view).props.onClick()
    view = h.render()
    assert.ok(confirmOf(view))

    // Cancel keeps the dialog and the dirty draft.
    buttonWithText(collect(confirmOf(view)), 'quickKeepEditing').props.onClick()
    view = h.render()
    assert.equal(confirmOf(view), undefined, 'cancelling hides the confirmation')
    assert.equal(h.store.getDialog().open, true)
    assert.ok(dirtyOf(view))
    assert.equal(modelInputs(view)[0].props.value, 'm-edited')

    // × again then discard closes the dialog.
    closeButton(view).props.onClick()
    view = h.render()
    buttonWithText(collect(confirmOf(view)), 'quickDiscard').props.onClick()
    view = h.render()
    assert.equal(h.store.getDialog().open, false, 'discarding closes the dialog')
    assert.equal(overlayOf(view), undefined)

    // Overlay backdrop while dirty also asks instead of closing.
    view = await h.open()
    assert.equal(dirtyOf(view), undefined, 'reopening rebases the draft and clears dirty')
    assert.equal(confirmOf(view), undefined)
    modelInputs(view)[0].props.onChange({ target: { value: 'm-edited-2' } })
    view = h.render()
    const overlay = overlayOf(view)
    overlay.props.onClick({ target: overlay, currentTarget: overlay })
    view = h.render()
    assert.equal(h.store.getDialog().open, true)
    assert.ok(confirmOf(view), 'clicking the overlay while dirty shows the confirmation')

    // Escape with the confirmation visible cancels the confirmation only.
    h.document.dispatch('keydown', { key: 'Escape' })
    view = h.render()
    assert.equal(confirmOf(view), undefined, 'Escape cancels the visible confirmation')
    assert.equal(h.store.getDialog().open, true)

    // Escape while dirty (and no confirmation) opens the confirmation.
    h.document.dispatch('keydown', { key: 'Escape' })
    view = h.render()
    assert.ok(confirmOf(view), 'Escape while dirty shows the confirmation')
    assert.equal(h.store.getDialog().open, true)

    // Escape twice cancels the confirmation, then discard via the button.
    h.document.dispatch('keydown', { key: 'Escape' })
    view = h.render()
    assert.equal(confirmOf(view), undefined)
    closeButton(view).props.onClick()
    view = h.render()
    buttonWithText(collect(confirmOf(view)), 'quickDiscard').props.onClick()
    view = h.render()
    assert.equal(h.store.getDialog().open, false)

    // A clean dialog still closes on Escape immediately.
    view = await h.open()
    h.document.dispatch('keydown', { key: 'Escape' })
    assert.equal(h.store.getDialog().open, false, 'Escape closes a clean dialog')
    await h.tick()
  } finally {
    h.close()
  }
})

test('UI-11 dirty + rebase: confirmation clears when the store rebases the draft', async () => {
  const h = createQuickDialogHarness()
  try {
    let view = await h.open()
    modelInputs(view)[0].props.onChange({ target: { value: 'm-edited' } })
    view = h.render()
    closeButton(view).props.onClick()
    view = h.render()
    assert.ok(confirmOf(view))

    h.setPayload(makePayload({ effective: { tiers: { plan: { model: 'm-remote', effort: 'high' } } } }))
    await h.store.load(h.sessionId, true)
    view = h.render()
    view = h.render()
    assert.equal(confirmOf(view), undefined, 'rebasing clears a visible confirmation')
    assert.equal(dirtyOf(view), undefined, 'the draft is rebased clean')
    assert.equal(modelInputs(view)[0].props.value, 'm-remote')
  } finally {
    h.close()
  }
})

test('UI-11 existing behavior: sessionActive only on change; clear override, reset session and refresh models still work', async () => {
  const payload = makePayload({
    session: { hasRoutes: true, routes: null, hasBudget: false, budget: null, activeOverride: true },
  })
  const h = createQuickDialogHarness({ payload })
  try {
    let view = await h.open()
    const dialogText = view.texts.join(' ')
    assert.match(dialogText, /overviewActivation: activeSourceSession/, 'the activation source is labeled at the top')
    assert.ok(buttonWithText(view, 'activeClearOverride'), 'the clear-override button shows when an override exists')

    // A clean session scope cannot save, so an unchanged toggle cannot be written.
    const cleanSave = buttonWithText(view, 'quickNoChanges')
    assert.ok(cleanSave && cleanSave.props.disabled === true)
    await cleanSave.props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 0, 'a clean session scope must not POST')

    // Toggling the session switch off makes the draft dirty and sends sessionActive:false.
    sessionToggle(view).props.onChange({ target: { checked: false } })
    view = h.render()
    await buttonWithText(view, 'quickSave').props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 1)
    assert.equal(h.savedBodies[0].sessionActive, false)

    // Clear override writes only clearActive.
    view = await h.open()
    await buttonWithText(view, 'activeClearOverride').props.onClick()
    await h.tick()
    assert.deepEqual(h.savedBodies[1], { sessionId: 's-v122', scope: 'session', clearActive: true })

    // Reset session needs a second inline confirmation before clearSession.
    view = h.render()
    view = h.render()
    const reset = buttonWithText(view, 'quickResetSession')
    assert.ok(reset, 'the reset button shows in the footer when a session override exists')
    await reset.props.onClick()
    await h.tick()
    assert.equal(h.savedBodies.length, 2, 'the first reset click only arms the confirmation')
    view = h.render()
    const resetConfirm = view.buttons.find(b => hasClass(b, 'agy-quick-reset-confirm-action'))
    assert.ok(resetConfirm, 'the inline reset confirmation offers a confirm button')
    await resetConfirm.props.onClick()
    await h.tick()
    assert.deepEqual(h.savedBodies[2], { sessionId: 's-v122', scope: 'session', clearSession: true })
    assert.equal(h.store.getDialog().open, false)

    // Refresh models still posts refreshModels:true and keeps the dialog open.
    view = await h.open()
    await buttonWithText(view, 'listModels').props.onClick()
    await h.tick()
    assert.deepEqual(h.savedBodies[3], { sessionId: 's-v122', refreshModels: true })
    view = h.render()
    view = h.render()
    assert.equal(h.store.getDialog().open, true)
  } finally {
    h.close()
  }
})

test('UI-11 locale and stylesheet: zh/en keys align, zh labels render, CSS uses tokens + sticky footer', async () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  const cssStart = source.indexOf('const GLOBAL_STYLE = `')
  const bodyStart = cssStart + 'const GLOBAL_STYLE = `'.length
  const cssEnd = source.indexOf('`\n', bodyStart)
  assert.ok(cssStart >= 0 && cssEnd > bodyStart, 'GLOBAL_STYLE must be present')
  const stylesheet = source.slice(bodyStart, cssEnd)
  const tokenMatch = stylesheet.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)
  assert.ok(tokenMatch, 'the token block opens the stylesheet')
  const block = stylesheet.slice(tokenMatch[0].length)
  assert.equal(stylesheet.includes('data-agy-theme'), false, 'no plugin theme selectors remain')
  for (const selector of [
    '.agy-quick-foot{position:sticky',
    '.agy-quick-confirm{',
    '.agy-quick-dirty{',
    '.agy-scene-card{',
    '.agy-scene-card-box{',
    '.agy-scope-option[aria-pressed="true"]{',
    '.agy-quick-modal{width:min(680px,100%);',
    '.agy-quick-head-copy{',
  ]) {
    assert.ok(block.includes(selector), `${selector} must be in the stylesheet`)
  }
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(block), false, 'no raw hex colours outside the token blocks')
  assert.equal(/rgba?\(/.test(block), false, 'no raw rgb()/rgba() outside the token blocks')
  assert.equal(block.includes('--dsw-alias-'), false, 'host tokens stay in the token blocks')

  const h = createQuickDialogHarness({ translate: 'dict', locale: 'zh' })
  try {
    assert.deepEqual(
      Object.keys(h.dictionaries.zh).sort(),
      Object.keys(h.dictionaries.en).sort(),
      'zh and en dictionaries must stay aligned',
    )
    for (const key of [
      'quickScopeTitle', 'quickScopeHint', 'quickScopeBlankHint', 'quickSaveChanges', 'quickNoChanges',
      'quickDirty', 'quickDiscardConfirm', 'quickDiscard', 'quickKeepEditing',
    ]) {
      assert.equal(typeof h.dictionaries.zh[key], 'string', `zh ${key} must exist`)
      assert.equal(typeof h.dictionaries.en[key], 'string', `en ${key} must exist`)
    }
    assert.equal(h.dictionaries.zh.quickDirty, '未保存的修改')
    assert.equal(h.dictionaries.en.quickDirty, 'Unsaved changes')
    assert.equal(h.dictionaries.zh.quickNoChanges, '无改动')
    assert.equal(h.dictionaries.en.quickNoChanges, 'No changes')

    let view = await h.open()
    assert.equal(textOf(scopeButton(view, 'session')), '本会话')
    assert.equal(textOf(scopeButton(view, 'global')), '全局默认')
    assert.equal(textOf(buttonWithText(view, '严格把关') ?? sceneCardOf(view, 'strict')), '严格把关')
    assert.ok(textOf(sceneBoxOf(view, 'strict')).includes('规划档'))
    assert.ok(textOf(sceneBoxOf(view, 'strict')).includes('→'))
    assert.equal(nodesWithClass(view, 'agy-quick-save-preview').length, 0, 'a clean draft renders no save preview')

    modelInputs(view)[0].props.onChange({ target: { value: 'm-zh' } })
    view = h.render()
    assert.equal(textOf(dirtyOf(view)), '未保存的修改')
    closeButton(view).props.onClick()
    view = h.render()
    assert.match(textOf(confirmOf(view)), /有未保存的修改，确定关闭？/)
    assert.ok(buttonWithText(collect(confirmOf(view)), '放弃修改'))
    assert.ok(buttonWithText(collect(confirmOf(view)), '继续编辑'))
  } finally {
    h.close()
  }
})

test('UI-11 defaults stubs: the dialog host renders null with undefined state', () => {
  const document = makeDocumentStub()
  const { definition, customRequire, shim, react } = loadClient(document)
  let hero
  const ctx = {
    effect(fn) { fn(); return () => {} },
    inject: () => {},
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: {
      inject: (_name, fn) => fn(),
      register: (config, component) => {
        if (config.name === 'conversation.hero.options') hero = { ...config, component }
        return () => {}
      },
    },
  }
  const bundle = definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  assert.ok(hero)
  shim.begin()
  const out = collect(hero.component({ sessionId: 's-stub' }))
  assert.equal(out.classes.includes('agy-overlay'), false, 'no dialog is open with the default stub store')
  assert.equal(typeof react.createElement, 'function')
})

test('UI-15 quick dialog: scene routes fold until active; defaults and advanced controls use native folds', async () => {
  const presets = [
    { id: 'frugal', tiers: { plan: { model: 'm-cheap', effort: 'low' }, consult: { model: 'm-cheap', effort: 'none' }, review: { model: 'm-cheap', effort: 'low' } } },
    { id: 'balanced', tiers: { plan: { model: 'm-mid', effort: 'medium' }, consult: { model: 'm-mid', effort: 'low' }, review: { model: 'm-mid', effort: 'medium' } } },
    { id: 'strict', tiers: { plan: { model: 'm-strict', effort: 'xhigh' }, consult: { model: 'm-strict', effort: 'medium' }, review: { model: 'm-strict', effort: 'xhigh' } } },
  ]
  const h = createQuickDialogHarness({ payload: makePayload({ presets }) })
  try {
    let view = await h.open()
    const folds = view.nodes.filter(n => n.type === 'details')
    const globalFold = folds.find(n => hasClass(n, 'agy-quick-global-defaults'))
    const advanced = folds.find(n => hasClass(n, 'agy-quick-advanced'))
    assert.ok(globalFold, 'the global activation defaults sit in a details fold')
    assert.ok(advanced, 'subagents + behaviour share one details fold')
    assert.equal('open' in globalFold.props, false, 'global defaults start collapsed')
    assert.equal('open' in advanced.props, false, 'advanced controls start collapsed')
    assert.ok(hasClass(globalFold, 'agy-quick-fold'))
    const advancedSummary = advanced.children.find(child => child?.type === 'summary')
    assert.ok(advancedSummary, 'a native summary is the disclosure control')
    assert.ok(textOf(advancedSummary).includes('quickAdvancedTitle'))
    assert.ok(textOf(advancedSummary).includes('quickAdvancedHint'))
    assert.equal(view.nodes.filter(n => hasClass(n, 'agy-quick-fold-chev')).length, 2, 'each fold gets an SVG chevron span')
    assert.ok(view.nodes.some(n => n.type === 'svg'), 'quick dialog uses inline SVG icons')

    // Fields stay in the DOM while visually folded (tests and assistive tech look them up).
    assert.ok(globalToggle(view), 'global defaults checkbox stays reachable inside the fold')
    assert.ok(defaultPresetsArea(view))
    assert.equal(view.texts.filter(t => t === 'quickAdvancedTitle').length, 1)

    // Scene cards advertise a short positioning line instead of dumping the full route.
    for (const [id, key] of [['frugal', 'presetTaglineFrugal'], ['balanced', 'presetTaglineBalanced'], ['strict', 'presetTaglineStrict']]) {
      const box = sceneBoxOf(view, id)
      assert.ok(textOf(box).includes(key), `${id}: tagline renders`)
      assert.equal(collect(box).nodes.filter(n => hasClass(n, 'agy-scene-tagline')).length, 1)
    }
    // The route preview still exists for aria-describedby and is only shown by
    // CSS for the active or focused card; data-active is what changes on click.
    assert.equal(scenePreviewLines(view, 'strict').length, 3)
    assert.equal(sceneBoxOf(view, 'strict').props['data-active'], 'false')
    sceneCardOf(view, 'strict').props.onClick()
    view = h.render()
    assert.equal(sceneBoxOf(view, 'strict').props['data-active'], 'true', 'selecting a scene opens its preview')
    assert.equal(hasClass(view.nodes.find(n => n.type === 'details' && hasClass(n, 'agy-quick-advanced')), 'agy-quick-advanced'), true)
  } finally {
    h.close()
  }
})

test('UX-17 quick dialog: dirty count, revert, focus trap and Ctrl/⌘+Enter save', async () => {
  const h = createQuickDialogHarness()
  try {
    let view = await h.open()
    const modalOf = () => nodesWithClass(h.render(), 'agy-quick-modal')[0]
    let focusFirst = 0
    let prevented = false
    modalOf().props.onKeyDown({
      key: 'Tab',
      shiftKey: false,
      currentTarget: { querySelectorAll: () => [{ getAttribute: () => null, focus: () => { focusFirst += 1 } }] },
      preventDefault: () => { prevented = true },
    })
    assert.equal(prevented, true, 'Tab with focus outside the modal is captured')
    assert.equal(focusFirst, 1, 'focus moves to the first focusable control')
    assert.equal(nodesWithClass(view, 'agy-quick-revert').length, 0, 'a clean dialog has nothing to revert')

    modelInputs(view)[0].props.onChange({ target: { value: 'm-edited' } })
    view = h.render()
    assert.equal(textOf(nodesWithClass(view, 'agy-quick-dirty-count')[0]), 'quickDirtyCount')
    assert.equal(nodesWithClass(view, 'agy-quick-diff-line')[0].type, 'button', 'diff lines jump to their field')
    assert.equal(typeof nodesWithClass(view, 'agy-quick-diff-line')[0].props.onClick, 'function')
    assert.ok(buttonWithText(view, 'quickRevertAll'), 'dirty drafts offer revert-all')
    buttonWithText(view, 'quickRevertAll').props.onClick()
    view = h.render()
    assert.equal(modelInputs(view)[0].props.value, 'm-plan', 'revert restores the baseline')
    assert.equal(dirtyOf(view), undefined, 'revert clears the dirty state')
    assert.equal(buttonWithText(view, 'quickRevertAll'), undefined)
    assert.equal(h.savedBodies.length, 0, 'reverting never writes')

    modelInputs(view)[0].props.onChange({ target: { value: 'm-edited-2' } })
    view = h.render()
    prevented = false
    nodesWithClass(view, 'agy-quick-modal')[0].props.onKeyDown({
      key: 'Enter', ctrlKey: true, preventDefault: () => { prevented = true },
    })
    await h.tick()
    assert.equal(prevented, true)
    assert.equal(h.savedBodies.length, 1, 'Ctrl+Enter saves once')
    assert.equal(h.savedBodies[0].tiers.plan.model, 'm-edited-2')
    assert.equal(h.store.getDialog().open, false, 'a successful keyboard save closes the dialog')
  } finally {
    h.close()
  }
})
