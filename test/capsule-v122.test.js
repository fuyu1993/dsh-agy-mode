import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// --- minimal bundle loader (stateful hooks shim) ---------------------------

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

function loadBundleWithHooks(extraWindow = {}) {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  let definition
  const shim = makeHooksShim()
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    ...shim.hooks,
  }
  const seedRequire = (specifier) => {
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return { createPortal: (children) => children }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }
  const sandbox = {
    window: { __ModuleLoader__: { load: (value) => { definition = value } }, ...(extraWindow ?? {}) },
    document: { createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }), head: { appendChild() {}, removeChild() {} }, addEventListener() {}, removeEventListener() {} },
    console,
  }
  const run = new Function('window', 'document', 'require', 'console', `${source}\n`)
  run(sandbox.window, sandbox.document, seedRequire, console)
  return { definition, shim, react, seedRequire }
}

function makeCtxWithSidebar({ registered, tabs, services = {}, dicts = undefined, locale = 'zh' }) {
  return {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject(servicesWanted, fn) {
      if (servicesWanted.includes('commandUi')) fn({ get: () => undefined, effect: f => f() })
    },
    get(name) {
      if (services[name] !== undefined) return services[name]
      if (name === 'sidebarRightTabs') return { register(definition) { tabs.push(definition); return () => {} } }
      if (name === 'sidebarRight') return { openTab() {}, openTabIn() {} }
      return undefined
    },
    locale: {
      register: (_ns, value) => { if (dicts !== undefined) dicts.value = value },
      bind: () => (key => (dicts?.value?.[locale]?.[key] ?? key)),
    },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: {
      inject: (_name, fn) => fn(),
      register: (config, component) => { registered.push({ ...config, component }); return () => {} },
    },
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))
async function flush(turns = 6) { for (let i = 0; i < turns; i += 1) await tick() }

/** Expand a stubbed element tree, collecting texts, classes and raw nodes. */
function collect(node) {
  const out = { texts: [], classes: [], nodes: [], buttons: [] }
  const walk = (n) => {
    if (n === null || n === undefined || n === false || n === true) return
    if (Array.isArray(n)) { n.forEach(walk); return }
    if (typeof n === 'string' || typeof n === 'number') { out.texts.push(String(n)); return }
    if (typeof n !== 'object') return
    if (typeof n.type === 'function') { walk(n.type({ ...n.props })); return }
    out.nodes.push(n)
    const cls = typeof n.props?.className === 'string' ? n.props.className : ''
    if (cls) out.classes.push(cls)
    if (n.type === 'button') out.buttons.push(n)
    walk(n.children)
  }
  walk(node)
  return out
}

const hasClass = (node, name) => typeof node.props?.className === 'string' && node.props.className.split(' ').includes(name)
const textOf = (node) => collect(node).texts.join(' ')

function activeConfigPayload(overrides = {}) {
  return {
    ok: true,
    active: true,
    activeSource: 'session',
    preset: 'standard',
    isBlank: false,
    rootId: 's-1',
    writable: true,
    defaults: {
      tiers: {},
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
      activation: { enabledByDefault: false, defaultPresets: [] },
    },
    session: { hasRoutes: true, routes: { plan: { model: 'gemini-4-hydrogen', effort: 'high' } }, hasBudget: false, budget: null, activeOverride: true },
    effective: {
      tiers: {
        plan: { model: 'gemini-4-hydrogen', effort: 'high', enabled: true },
        consult: { model: 'gemini-3.8-flash', effort: 'low', enabled: true },
        review: { model: 'gemini-4-hydrogen', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: [],
    catalogAt: '',
    efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
    presets: [],
    ...overrides,
  }
}

function snapshotPayload({ live = false, gate } = {}) {
  return {
    sessionId: 's-1',
    active: true,
    seats: [],
    calls: [],
    steps: [],
    reviewHistory: [],
    ...gate === undefined ? {} : { gate },
    live: live ? { status: 'running', activity: { kind: 'step', index: 1 } } : { status: 'idle' },
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  }
}

/**
 * Mount the bundle with a stub fetch; returns helpers to render the hero or
 * session-header capsule surfaces and to seed the shared snapshot channel.
 */
function mountCapsule({ configPayload, snapshot, dicts, locale = 'zh' }) {
  const registered = []
  const tabs = []
  const requests = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    const text = String(url)
    requests.push({ url: text, method: options.method ?? 'GET' })
    if (text.includes('/api/agy-mode/orchestration')) {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => snapshot ?? snapshotPayload() }
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => configPayload }
  }
  const loaded = loadBundleWithHooks()
  const ctx = makeCtxWithSidebar({ registered, tabs, dicts, locale })
  const bundle = loaded.definition.factory(loaded.seedRequire, ctx)
  bundle.apply(ctx)
  const hero = registered.find(entry => entry.name === 'conversation.hero.options')
  const header = registered.find(entry => entry.name === 'conversation.session.header.actions')
  assert.ok(hero && header, 'the hero and session-header slots must register')
  const store = bundle.internals.configStore
  const hub = bundle.internals.snapshotHub
  const renderSurface = (surface, sessionId = 's-1') => {
    loaded.shim.begin()
    return surface.component({ sessionId })
  }
  return {
    bundle, store, hub, hero, header, requests, shim: loaded.shim,
    renderHero: (sessionId) => renderSurface(hero, sessionId),
    renderHeader: (sessionId) => renderSurface(header, sessionId),
    restore() {
      loaded.shim.unmountAll()
      if (prevFetch === undefined) delete globalThis.fetch
      else globalThis.fetch = prevFetch
    },
  }
}

async function seedSnapshot(h, sessionId = 's-1') {
  // A visible subscriber (like an open panel / running tool card) loads the
  // snapshot into the shared channel; the capsule only reads that cached state.
  const detach = h.hub.attach(sessionId, true, () => {})
  await flush()
  detach()
  await flush(2)
}

test('UI-10: the capsule stacks running, gate-pending and session-override states with a summary tooltip', async () => {
  const dicts = { value: undefined }
  const snapshot = snapshotPayload({
    live: true,
    gate: { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 1, reviewing: 0, unresolved: [{ severity: 'major', problem: 'a' }, { severity: 'major', problem: 'b' }] },
  })
  const h = mountCapsule({ configPayload: activeConfigPayload(), snapshot, dicts, locale: 'zh' })
  try {
    await h.store.load('s-1')
    await seedSnapshot(h)
    assert.ok(h.requests.some(r => r.url.includes('/orchestration')), 'the seed subscriber loaded the snapshot once')
    const view = collect(h.renderHero('s-1'))
    const pill = view.buttons.find(b => hasClass(b, 'agy-pill-on'))
    assert.ok(pill, 'an active capsule renders')
    assert.equal(pill.props['data-live'], 'true')
    assert.equal(pill.props['data-gate'], 'true')
    assert.equal(pill.props['data-override'], 'true')
    // Three stacked indicator dots: override (brand), live (pulsing success) and gate (warning).
    const dots = view.nodes.filter(n => hasClass(n, 'agy-pill-dot'))
    assert.deepEqual(dots.map(d => d.props['data-kind']), ['override', 'live', 'gate'])
    assert.ok(dots.some(d => hasClass(d, 'agy-pill-dot-live')), 'the running dot uses the pulsing class')
    assert.ok(dots.some(d => hasClass(d, 'agy-pill-dot-gate')), 'the gate dot uses the warning class')
    assert.ok(view.nodes.some(n => hasClass(n, 'agy-pill-dots')), 'the dots share one wrapper')

    // Hover title summarizes the three tier routes, activation source, gate and states.
    const title = String(pill.props.title ?? '')
    assert.ok(title.includes(dicts.value.zh.quickTitle), 'tooltip starts with the dialog title')
    assert.match(title, /规划档: gemini-4-hydrogen · high/)
    assert.match(title, /快问档: gemini-3\.8-flash · low/)
    assert.match(title, /审核档: gemini-4-hydrogen · high/)
    assert.ok(title.includes(`${dicts.value.zh.overviewActivation}: ${dicts.value.zh.activeSourceSession}`))
    assert.ok(title.includes(dicts.value.zh.orchGateFail), 'the gate state is in the tooltip')
    assert.match(title, /2 未解决的阻塞项/)
    assert.ok(title.includes(dicts.value.zh.orchLive), 'running is named in the tooltip')
    assert.ok(title.includes(dicts.value.zh.pillStateOverride), 'the session override is named in the tooltip')
    assert.ok(title.includes(dicts.value.zh.pillGatePending), 'gate pending is named in the tooltip')
    assert.ok(String(pill.props['aria-label'] ?? '').length > 0, 'an accessible label carries the summary')
  } finally {
    h.restore()
  }
})

test('UI-10: dot subsets are independent (override only / live only / gate only)', async () => {
  const dicts = { value: undefined }
  // Only override: active config with session routes, snapshot cached but clean & idle.
  {
    const snapshot = snapshotPayload({ live: false, gate: { state: 'clean', dirty: 0, cwds: [], epoch: 1, rounds: 0, reviewing: 0, unresolved: [] } })
    const h = mountCapsule({ configPayload: activeConfigPayload(), snapshot, dicts })
    try {
      await h.store.load('s-1')
      await seedSnapshot(h)
      const view = collect(h.renderHero('s-1'))
      const pill = view.buttons.find(b => hasClass(b, 'agy-pill-on'))
      assert.deepEqual(view.nodes.filter(n => hasClass(n, 'agy-pill-dot')).map(d => d.props['data-kind']), ['override'])
      assert.equal(pill.props['data-live'], 'false')
      assert.equal(pill.props['data-gate'], 'false')
    } finally {
      h.restore()
    }
  }
  // Live + gate but no session override: routes fall back to defaults (hasRoutes false).
  {
    const config = activeConfigPayload({
      session: { hasRoutes: false, routes: null, hasBudget: false, budget: null, activeOverride: null },
    })
    const snapshot = snapshotPayload({ live: true, gate: { state: 'dirty', dirty: 1, cwds: ['/r'], epoch: 1, rounds: 0, reviewing: 0, unresolved: [] } })
    const h = mountCapsule({ configPayload: config, snapshot, dicts })
    try {
      await h.store.load('s-1')
      await seedSnapshot(h)
      const view = collect(h.renderHero('s-1'))
      const pill = view.buttons.find(b => hasClass(b, 'agy-pill-on'))
      assert.deepEqual(view.nodes.filter(n => hasClass(n, 'agy-pill-dot')).map(d => d.props['data-kind']), ['live', 'gate'])
      assert.equal(pill.props['data-override'], 'false')
      assert.ok(!String(pill.props.title).includes(dicts.value.zh.pillStateOverride))
    } finally {
      h.restore()
    }
  }
})

test('UI-10: the capsule never starts its own snapshot poll (request count unchanged)', async () => {
  const dicts = { value: undefined }
  const h = mountCapsule({ configPayload: activeConfigPayload(), snapshot: snapshotPayload({ live: true }), dicts })
  try {
    await h.store.load('s-1')
    // Mounting the capsule (hero and header) without any panel / running tool card
    // must only read config: no orchestration request is issued by the capsule.
    let view = collect(h.renderHero('s-1'))
    view = collect(h.renderHeader('s-1'))
    await flush(4)
    const snapshotRequests = () => h.requests.filter(r => r.url.includes('/orchestration')).length
    assert.equal(snapshotRequests(), 0, 'a passive capsule must not create a polling channel')
    const pill = view.buttons.find(b => hasClass(b, 'agy-pill-on'))
    assert.equal(pill.props['data-live'], 'false', 'no cached snapshot means no live dot')
    // When another surface (panel / running tool card) keeps the shared channel
    // alive, the capsule reads the same cached data without adding a request.
    await seedSnapshot(h)
    const seeded = snapshotRequests()
    assert.equal(seeded, 1)
    const after = collect(h.renderHero('s-1'))
    const pillAfter = after.buttons.find(b => hasClass(b, 'agy-pill-on'))
    assert.equal(pillAfter.props['data-live'], 'true', 'the capsule picks up the shared channel state')
    await flush(4)
    assert.equal(snapshotRequests(), seeded, 'rendering the capsule adds no request')
  } finally {
    h.restore()
  }
})

test('UI-10: hero and header capsules share one shortModel truncation and size rule', async () => {
  const dicts = { value: undefined }
  const config = activeConfigPayload()
  config.effective.tiers.plan.model = 'gemini-4-neon-xhigh'
  const h = mountCapsule({ configPayload: config, snapshot: snapshotPayload(), dicts })
  try {
    await h.store.load('s-1')
    const hero = collect(h.renderHero('s-1'))
    const header = collect(h.renderHeader('s-1'))
    const heroPill = hero.buttons.find(b => hasClass(b, 'agy-pill-on'))
    const headerPill = header.buttons.find(b => hasClass(b, 'agy-pill-on'))
    assert.ok(heroPill && headerPill)
    assert.equal(heroPill.props['data-placement'], 'hero')
    assert.equal(headerPill.props['data-placement'], 'header')
    assert.equal(hasClass(heroPill, 'agy-pill'), true)
    assert.equal(hasClass(headerPill, 'agy-pill'), true)
    const modelOf = (view) => {
      const node = view.nodes.find(n => hasClass(n, 'agy-pill-model'))
      return node === undefined ? undefined : textOf(node)
    }
    assert.equal(modelOf(hero), 'g-4-neon-xhigh', 'the hero capsule uses shortModel')
    assert.equal(modelOf(header), 'g-4-neon-xhigh', 'the header capsule uses the same shortModel text')
    assert.equal(modelOf(hero), modelOf(header), 'both placements truncate identically')
    // The unified CSS rule covers both placements.
    const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
    assert.match(source, /\.agy-pill\[data-placement\]\{max-width:260px\}/)
    assert.match(source, /\.agy-pill\[data-placement\] \.agy-pill-model\{max-width:130px\}/)
  } finally {
    h.restore()
  }
})

test('UI-10: an inactive session keeps the quiet grey capsule even when a snapshot is cached', async () => {
  const dicts = { value: undefined }
  const config = activeConfigPayload({ active: false, activeSource: 'global-default' })
  const snapshot = snapshotPayload({ live: true, gate: { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 1, rounds: 1, reviewing: 0, unresolved: [{ severity: 'major', problem: 'x' }] } })
  const h = mountCapsule({ configPayload: config, snapshot, dicts })
  try {
    await h.store.load('s-1')
    await seedSnapshot(h)
    const view = collect(h.renderHero('s-1'))
    const pill = view.buttons.find(b => hasClass(b, 'agy-pill-off'))
    assert.ok(pill, 'inactive sessions keep the grey capsule')
    assert.equal(hasClass(pill, 'agy-pill-on'), false)
    assert.equal(pill.props['data-active'], 'false')
    assert.equal(pill.props.title, dicts.value.zh.pillEnableTitle)
    assert.equal(view.nodes.some(n => hasClass(n, 'agy-pill-dot')), false, 'no status dots on the inactive capsule')
    assert.equal(textOf(pill).includes(dicts.value.zh.pillOff), true)
  } finally {
    h.restore()
  }
})

test('UI-10: the ◈ orchestration entry shows the unresolved count from the shared snapshot', async () => {
  const dicts = { value: undefined }
  const snapshot = snapshotPayload({
    gate: { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 1, reviewing: 0, unresolved: [{ severity: 'major', problem: 'a' }, { severity: 'major', problem: 'b' }, { severity: 'major', problem: 'c' }] },
  })
  const h = mountCapsule({ configPayload: activeConfigPayload(), snapshot, dicts })
  try {
    await h.store.load('s-1')
    h.store.markSidebarReady(true)
    await seedSnapshot(h)
    let view = collect(h.renderHeader('s-1'))
    const entry = () => view.buttons.find(b => hasClass(b, 'agy-orch-pill'))
    assert.ok(entry(), 'the orchestration entry renders when the sidebar is available')
    assert.equal(entry().props['data-gate'], 'pending')
    const count = view.nodes.find(n => hasClass(n, 'agy-orch-entry-count'))
    assert.ok(count, 'the unresolved count badge renders')
    assert.equal(textOf(count), '3')
    assert.ok(String(entry().props.title).includes('3 项未解决'), 'the title carries the localized count')
    // Clean gate: no count badge, neutral state.
    const clean = snapshotPayload({ gate: { state: 'clean', dirty: 0, cwds: [], epoch: 1, rounds: 0, reviewing: 0, unresolved: [] } })
    const h2 = mountCapsule({ configPayload: activeConfigPayload(), snapshot: clean, dicts })
    try {
      await h2.store.load('s-1')
      h2.store.markSidebarReady(true)
      await seedSnapshot(h2)
      const view2 = collect(h2.renderHeader('s-1'))
      const entry2 = view2.buttons.find(b => hasClass(b, 'agy-orch-pill'))
      assert.ok(entry2)
      assert.equal(entry2.props['data-gate'], 'none')
      assert.equal(view2.nodes.some(n => hasClass(n, 'agy-orch-entry-count')), false)
      assert.equal(entry2.props.title, dicts.value.zh.orchOpenTitle)
    } finally {
      h2.restore()
    }
  } finally {
    h.restore()
  }
})
