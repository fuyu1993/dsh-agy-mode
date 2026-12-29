import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// --- minimal bundle loader (stateful hooks shim) ---------------------------
// A trimmed copy of the harness in test/panel-v121.test.js, kept separate so
// the v1.2.2 UI-12 / UI-13 tests do not collide with other workstream tests.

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
    document: {
      createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }),
      head: { appendChild() {}, removeChild() {} },
      addEventListener() {},
      removeEventListener() {},
    },
    console,
  }
  const run = new Function('window', 'document', 'require', 'console', `${source}\n`)
  run(sandbox.window, sandbox.document, seedRequire, console)
  return { definition, shim, react, seedRequire }
}

function makeCtx({ registered, tabs, commands, services = {}, dicts = undefined, locale = 'zh', sidebar = true }) {
  return {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject(servicesWanted, fn) {
      if (servicesWanted.includes('commandUi')) {
        fn({
          get: name => (name === 'commandUi'
            ? { register: spec => { commands.push(spec); return () => {} } }
            : undefined),
          effect: f => f(),
        })
      }
    },
    get(name) {
      if (services[name] !== undefined) return services[name]
      if (name === 'sidebarRightTabs' && sidebar) {
        return { register(definition) { tabs.push(definition); return () => {} } }
      }
      if (name === 'sidebarRight' && sidebar) return { openTab() {}, openTabIn() {} }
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
async function flush(turns = 6) {
  for (let i = 0; i < turns; i += 1) await tick()
}

// --- stubbed element tree helpers ------------------------------------------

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
    if (cls) out.classes.push(cls)
    if (n.type === 'button') out.buttons.push(n)
    if (n.type === 'input' || n.type === 'textarea' || n.type === 'select') out.inputs.push(n)
    walk(n.children)
  }
  walk(node)
  return out
}

const hasClass = (node, name) => typeof node.props?.className === 'string' && node.props.className.split(' ').includes(name)
const textOf = (node) => collect(node).texts.join(' ')
const nodesWithClass = (view, name) => view.nodes.filter(n => hasClass(n, name))
const buttonWithText = (view, needle) => view.buttons.find(b => textOf(b).includes(needle))

/** Fill the same `{name}` placeholders the bundle's fillTemplate fills. */
function fill(template, values) {
  return String(template).replace(/\{(\w+)\}/g, (_match, key) => String(values?.[key] ?? ''))
}

// --- layout snapshot fixtures ----------------------------------------------

function panelBaseSnapshot(overrides = {}) {
  return {
    sessionId: 'session-narrow-v122',
    active: true,
    seats: [
      { tier: 'plan', model: 'gemini-4-hydrogen', effort: 'high', enabled: true, modelSource: 'default' },
      { tier: 'consult', model: 'gemini-3.8-flash', effort: 'low', enabled: true, modelSource: 'default' },
      { tier: 'review', model: 'gemini-4-hydrogen', effort: 'high', enabled: true, modelSource: 'default' },
    ],
    steps: [],
    calls: [],
    reviewHistory: [],
    gate: { state: 'dirty', dirty: 1, cwds: ['/repo'], epoch: 1, rounds: 0, stalled: false, reviewing: 0, unresolved: [], requireReview: true },
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
    ...overrides,
  }
}

function panelHarness({ snapshot, options = {}, services = {}, locale = 'zh' }) {
  const registered = []
  const tabs = []
  const commands = []
  const dictBox = { value: undefined }
  const loaded = loadBundleWithHooks()
  const ctx = makeCtx({ registered, tabs, commands, services, dicts: dictBox, locale })
  const customRequire = (specifier) => {
    if (specifier === 'react') return loaded.react
    if (specifier === 'react-dom') return { createPortal: (children) => children }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }
  const bundle = loaded.definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  assert.ok(body, 'the orchestration tab must register')
  let currentSnapshot = snapshot
  const render = (nextSnapshot) => {
    if (nextSnapshot !== undefined) currentSnapshot = nextSnapshot
    loaded.shim.begin()
    return body.component.preview(currentSnapshot, options)
  }
  return { bundle, ctx, registered, tabs, commands, shim: loaded.shim, body, render, dicts: dictBox }
}

// --- command menu harness --------------------------------------------------

function configPayload(overrides = {}) {
  return {
    ok: true,
    active: true,
    activeSource: 'session',
    preset: 'standard',
    isBlank: false,
    rootId: 's-menu',
    writable: true,
    defaults: {
      tiers: {},
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
      activation: { enabledByDefault: false, defaultPresets: [] },
    },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null, activeOverride: true },
    effective: {
      tiers: {
        plan: { model: 'gemini-4-hydrogen', effort: 'high', enabled: true },
        consult: { model: 'gemini-3.8-flash', effort: 'low', enabled: true },
        review: { model: 'gemini-4-hydrogen', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
    },
    catalog: ['gemini-4-hydrogen', 'gemini-3.8-flash'],
    catalogAt: '',
    efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
    presets: [
      {
        id: 'frugal',
        tiers: {
          plan: { model: 'gemini-3.8-flash', effort: 'medium' },
          consult: { model: 'gemini-3.8-flash', effort: 'none' },
          review: { model: 'gemini-3.8-flash', effort: 'medium' },
        },
      },
      {
        id: 'strict',
        tiers: {
          plan: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
          consult: { model: 'gemini-4-hydrogen', effort: 'medium' },
          review: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
        },
      },
    ],
    ...overrides,
  }
}

function menuHarness({ payload, locale = 'zh', services = {} }) {
  const registered = []
  const tabs = []
  const commands = []
  const dictBox = { value: undefined }
  const loaded = loadBundleWithHooks()
  const ctx = makeCtx({ registered, tabs, commands, services, dicts: dictBox, locale })
  const customRequire = (specifier) => {
    if (specifier === 'react') return loaded.react
    if (specifier === 'react-dom') return { createPortal: (children) => children }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }
  const bundle = loaded.definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  const cmd = commands.find(entry => entry.name === 'agy')
  assert.ok(cmd, '/agy command must register')
  const calls = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    const method = String(options?.method ?? 'GET').toUpperCase()
    const body = typeof options?.body === 'string' ? JSON.parse(options.body) : undefined
    const target = String(url)
    calls.push({ url: target, method, body })
    if (target.includes('/doctor')) {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) }
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload }
  }
  const restore = () => {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
  return {
    bundle,
    ctx,
    cmd,
    loaded,
    registered,
    tabs,
    dicts: dictBox,
    fetchMock: { calls },
    restore,
    rows: () => cmd.ui.options({ sessionId: 's-menu' }),
    select: (row) => cmd.ui.onSelect(row, { sessionId: 's-menu' }),
  }
}

const configPosts = (harness) => harness.fetchMock.calls
  .filter(call => call.method === 'POST' && call.url.includes('/config'))
  .map(call => call.body)

const NEW_LOCALE_KEYS = [
  'cmdGroupSwitch', 'cmdGroupScenes', 'cmdGroupSubagents', 'cmdGroupDiagnostics',
  'cmdSceneDetail', 'cmdResetSessionDetail', 'cmdGroupTier', 'cmdCurrent', 'cmdSourceSession',
  'cmdInactiveReason', 'cmdSubagentsAllow', 'cmdSubagentsDeny', 'cmdSubagentsDetail',
  'cmdCurrentActive', 'cmdPickTier',
]

// --- UI-12: /agy grouping + current values + inactive reasons --------------

test('UI-12 (active): /agy is grouped into switch, scenes, tier models, subagents and diagnostics with current values', async () => {
  const payload = configPayload({
    session: {
      hasRoutes: true,
      routes: { plan: { model: 'gemini-4-hydrogen', effort: 'high' } },
      hasBudget: true,
      budget: { allow: false, maxChildren: 0, maxDepth: 0 },
      activeOverride: true,
    },
    effective: {
      tiers: {
        plan: { model: 'gemini-4-hydrogen', effort: 'high', enabled: true },
        consult: { model: 'gemini-3.8-flash', effort: 'low', enabled: true },
        review: { model: 'gemini-4-hydrogen', effort: 'high', enabled: true },
      },
      delegation: { allow: false, maxChildren: 0, maxDepth: 0 },
      behavior: {},
    },
  })
  const harness = menuHarness({ payload })
  try {
    const zh = harness.dicts.value.zh
    const rows = await harness.rows()
    const groupOrder = []
    for (const row of rows) {
      assert.equal(typeof row.group?.name, 'string', `${row.id}: every row carries a group`)
      assert.ok(typeof row.group?.label === 'string' && row.group.label.length > 0, `${row.id}: group label`)
      if (groupOrder[groupOrder.length - 1] !== row.group.name) groupOrder.push(row.group.name)
    }
    assert.deepEqual(groupOrder, ['switch', 'scenes', 'plan', 'consult', 'review', 'subagents', 'diagnostics'])
    assert.equal(rows[0].id, '__toggle_active__')
    assert.equal(rows[0].group.name, 'switch')

    const byId = id => rows.find(row => row.id === id)
    assert.deepEqual(
      rows.filter(row => row.group.name === 'switch').map(row => row.id),
      ['__toggle_active__', '__reset_session__', '__open_panel__'],
    )
    assert.equal(byId('__reset_session__').detail, zh.cmdResetSessionDetail)
    assert.equal(byId('__open_panel__').detail, zh.cmdOpenPanelDetail)
    assert.deepEqual(
      rows.filter(row => row.group.name === 'scenes').map(row => row.id),
      ['preset:frugal', 'preset:strict'],
    )
    assert.equal(byId('preset:frugal').label, zh.presetFrugal)
    assert.equal(byId('preset:strict').label, zh.presetStrict)
    assert.equal(
      byId('preset:strict').detail,
      `${zh.tierPlanBadge} gemini-4-hydrogen·xhigh · ${zh.tierQuickBadge} gemini-4-hydrogen·medium · ${zh.tierReviewBadge} gemini-4-hydrogen·xhigh`,
    )

    const expected = {
      plan: { model: 'gemini-4-hydrogen', effort: 'high', source: zh.cmdSourceSession },
      consult: { model: 'gemini-3.8-flash', effort: 'low', source: zh.orchSourceDefault },
      // review inherits the session's plan route when it named nothing itself.
      review: { model: 'gemini-4-hydrogen', effort: 'high', source: zh.cmdSourceSession },
    }
    for (const tier of ['plan', 'consult', 'review']) {
      const current = expected[tier]
      const groupRows = rows.filter(row => row.group.name === tier)
      assert.equal(groupRows.length, 2, `${tier}: one row per catalog model`)
      const labelKey = tier === 'plan' ? 'tierPlan' : tier === 'consult' ? 'tierConsult' : 'tierReview'
      assert.ok(groupRows.every(row => row.group.label === fill(zh.cmdGroupTier, { tier: zh[labelKey], ...current })),
        `${tier}: group label carries the current model, effort and source`)
      for (const row of groupRows) {
        assert.equal(row.id, `${tier}:${row.label}`)
        assert.equal(
          row.detail,
          row.active === true ? zh.cmdCurrentActive : zh.cmdPickTier,
          'the row says what picking it does; the group header carries the current route',
        )
      }
      assert.deepEqual(groupRows.filter(row => row.active === true).map(row => row.label), [current.model])
    }
    assert.equal(
      rows.filter(row => !['plan', 'consult', 'review'].includes(row.group.name)).some(row => row.active === true),
      false,
      'only tier-model rows carry the active mark',
    )

    const sub = byId('__toggle_subagents__')
    assert.equal(sub.group.name, 'subagents')
    assert.equal(sub.label, zh.cmdToggleSubagents)
    assert.equal(sub.detail, fill(zh.cmdSubagentsDetail, {
      state: zh.cmdSubagentsDeny,
      children: '0',
      depth: '0',
      source: zh.cmdSourceSession,
    }))

    assert.deepEqual(rows.filter(row => row.group.name === 'diagnostics').map(row => row.id), ['__doctor__', '__open_dialog__'])
    assert.equal(byId('__doctor__').detail, zh.doctorHint)
    assert.equal(byId('__open_dialog__').detail, zh.cmdOpenDialogDetail)
  } finally {
    harness.restore()
  }
})

test('UI-12 (sources): tier labels tell session override, saved default and CLI default apart', async () => {
  const payload = configPayload({
    session: {
      hasRoutes: true,
      routes: { plan: { model: '', effort: '' } },
      hasBudget: false,
      budget: null,
      activeOverride: true,
    },
    effective: {
      tiers: {
        plan: { enabled: true },
        consult: { model: 'gemini-3.8-flash', effort: 'low', enabled: true },
        review: { enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
    },
  })
  const harness = menuHarness({ payload })
  try {
    const zh = harness.dicts.value.zh
    const rows = await harness.rows()
    const groupLabel = name => rows.find(row => row.group.name === name).group.label
    const tierDetail = name => rows.find(row => row.id.startsWith(`${name}:`)).detail
    const cliValues = { model: zh.orchNoModel, effort: zh.effortDefault, source: zh.orchSourceCli }
    assert.equal(groupLabel('plan'), fill(zh.cmdGroupTier, { tier: zh.tierPlan, ...cliValues }))
    assert.equal(groupLabel('review'), fill(zh.cmdGroupTier, { tier: zh.tierReview, ...cliValues }))
    assert.equal(tierDetail('plan'), zh.cmdPickTier)
    assert.equal(tierDetail('review'), zh.cmdPickTier)
    assert.equal(
      groupLabel('consult'),
      fill(zh.cmdGroupTier, { tier: zh.tierConsult, model: 'gemini-3.8-flash', effort: 'low', source: zh.orchSourceDefault }),
    )
    assert.equal(rows.find(row => row.id === 'consult:gemini-3.8-flash').detail, zh.cmdCurrentActive)
    assert.equal(rows.find(row => row.id === 'consult:gemini-4-hydrogen').detail, zh.cmdPickTier)
    // No effective model → no presentation-only active row.
    assert.equal(
      rows.filter(row => row.group.name === 'plan' || row.group.name === 'review').some(row => row.active === true),
      false,
    )
    assert.deepEqual(rows.filter(row => row.group.name === 'consult' && row.active === true).map(row => row.label), ['gemini-3.8-flash'])
    // No session budget override → the subagent detail names the default source.
    assert.ok(rows.find(row => row.id === '__toggle_subagents__').detail.includes(zh.orchSourceDefault))
  } finally {
    harness.restore()
  }

  // A session override that only sets effort is still a session override; the
  // model keeps the CLI-default placeholder instead of disappearing.
  const effortOnly = configPayload({
    session: { hasRoutes: true, routes: { plan: { effort: 'low' } }, hasBudget: false, budget: null, activeOverride: true },
    effective: {
      tiers: {
        plan: { effort: 'low', enabled: true },
        consult: { enabled: true },
        review: { enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
    },
  })
  const second = menuHarness({ payload: effortOnly })
  try {
    const zh = second.dicts.value.zh
    const rows = await second.rows()
    const plan = rows.find(row => row.id === 'plan:gemini-4-hydrogen')
    assert.equal(plan.group.label, fill(zh.cmdGroupTier, {
      tier: zh.tierPlan,
      model: zh.orchNoModel,
      effort: 'low',
      source: zh.cmdSourceSession,
    }))
    assert.equal(plan.detail, zh.cmdPickTier, 'no active model means every row offers a plain switch')
  } finally {
    second.restore()
  }

  // A session effort override on top of a saved default model still reports
  // the session override as the source (both displayed fields matter).
  const effortOnDefault = configPayload({
    session: { hasRoutes: true, routes: { plan: { effort: 'low' } }, hasBudget: false, budget: null, activeOverride: true },
    effective: {
      tiers: {
        plan: { model: 'gemini-4-hydrogen', effort: 'low', enabled: true },
        consult: { enabled: true },
        review: { enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
    },
  })
  const third = menuHarness({ payload: effortOnDefault })
  try {
    const zh = third.dicts.value.zh
    const rows = await third.rows()
    const plan = rows.find(row => row.id.startsWith('plan:'))
    assert.equal(plan.group.label, fill(zh.cmdGroupTier, {
      tier: zh.tierPlan,
      model: 'gemini-4-hydrogen',
      effort: 'low',
      source: zh.cmdSourceSession,
    }))
    assert.equal(rows.find(row => row.id === 'plan:gemini-4-hydrogen').active, true)
    assert.equal(rows.find(row => row.id === 'plan:gemini-4-hydrogen').detail, zh.cmdCurrentActive)
    assert.equal(rows.find(row => row.id === 'plan:gemini-3.8-flash').detail, zh.cmdPickTier)
  } finally {
    third.restore()
  }

  // An explicit empty review.model stops the review→plan fallback: only the
  // default effort remains, so the source is the saved default, not the session.
  const clearedReview = configPayload({
    session: {
      hasRoutes: true,
      routes: { plan: { model: 'gemini-4-hydrogen' }, review: { model: '' } },
      hasBudget: false,
      budget: null,
      activeOverride: true,
    },
    effective: {
      tiers: {
        plan: { model: 'gemini-4-hydrogen', enabled: true },
        consult: { enabled: true },
        review: { effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
    },
  })
  const fourth = menuHarness({ payload: clearedReview })
  try {
    const zh = fourth.dicts.value.zh
    const rows = await fourth.rows()
    const review = rows.find(row => row.id === 'review:gemini-4-hydrogen')
    assert.equal(review.group.label, fill(zh.cmdGroupTier, {
      tier: zh.tierReview,
      model: zh.orchNoModel,
      effort: 'high',
      source: zh.orchSourceDefault,
    }))
    assert.equal(review.detail, zh.cmdPickTier)
    // The plan model is still supplied by the session route.
    assert.ok(rows.find(row => row.id === 'plan:gemini-4-hydrogen').group.label.includes(zh.cmdSourceSession))
  } finally {
    fourth.restore()
  }

  // Without a session route/budget override there is no reset row.
  const noOverride = menuHarness({ payload: configPayload() })
  try {
    const rows = await noOverride.rows()
    assert.equal(rows.some(row => row.id === '__reset_session__'), false)
    assert.equal(rows.some(row => row.id === '__open_panel__'), true, 'the sidebar-ready host still offers the panel')
  } finally {
    noOverride.restore()
  }
})

test('UI-12 (inactive): gated rows stay visible with a reason and are safe no-ops; toggle/doctor/dialog still work', async () => {
  const recorder = { openTab: 0, openTabIn: [] }
  const payload = configPayload({
    active: false,
    activeSource: 'default',
    session: {
      hasRoutes: true,
      routes: { plan: { model: 'gemini-4-hydrogen', effort: 'high' } },
      hasBudget: true,
      budget: { allow: true, maxChildren: 2, maxDepth: 1 },
      activeOverride: false,
    },
  })
  const harness = menuHarness({
    payload,
    services: {
      sidebarRight: {
        openTab() { recorder.openTab += 1 },
        openTabIn(sid, kind) { recorder.openTabIn.push([sid, kind]) },
      },
    },
  })
  try {
    const zh = harness.dicts.value.zh
    const rows = await harness.rows()
    const byId = id => rows.find(row => row.id === id)
    const reason = zh.cmdInactiveReason
    assert.equal(rows[0].id, '__toggle_active__')
    assert.equal(rows[0].group.name, 'switch')

    const gatedIds = [
      'preset:frugal', 'preset:strict',
      'plan:gemini-4-hydrogen', 'plan:gemini-3.8-flash',
      'consult:gemini-4-hydrogen', 'consult:gemini-3.8-flash',
      'review:gemini-4-hydrogen', 'review:gemini-3.8-flash',
      '__toggle_subagents__', '__open_panel__',
    ]
    for (const id of gatedIds) {
      const row = byId(id)
      assert.ok(row, `${id} must stay in the inactive menu`)
      const reasonScope = id.startsWith('preset:') || /^(plan|consult|review):/.test(id)
        ? row.group.label
        : String(row.detail ?? '')
      assert.ok(reasonScope.includes(reason), `${id}: the inactive reason is shown above scene/tier rows, inline on single rows`)
    }
    assert.equal(byId('plan:gemini-4-hydrogen').group.label, `${zh.tierPlan} · ${reason}`)
    assert.equal(byId('preset:frugal').group.label, `${zh.cmdGroupScenes} · ${reason}`)
    assert.equal(byId('plan:gemini-4-hydrogen').detail, zh.cmdCurrentActive)
    assert.equal(byId('plan:gemini-3.8-flash').detail, zh.cmdPickTier, 'tier rows stay short while the group states the reason once')
    assert.ok(byId('__toggle_subagents__').detail.includes(zh.cmdSubagentsAllow))
    assert.ok(byId('__open_panel__').detail.includes(zh.cmdOpenPanelDetail))

    // Rows that still work keep their normal details.
    assert.equal(byId('__toggle_active__').detail, zh.cmdToggleActiveDetailOff)
    assert.equal(byId('__doctor__').detail, zh.doctorHint)
    assert.equal(byId('__open_dialog__').detail, zh.cmdOpenDialogDetail)
    assert.equal(byId('__reset_session__').detail, zh.cmdResetSessionDetail)

    // Selecting any gated row must not write or open the panel.
    for (const id of gatedIds) await harness.select(byId(id))
    await flush()
    assert.equal(harness.fetchMock.calls.some(call => call.method === 'POST'), false, 'gated rows must not POST')
    assert.equal(recorder.openTab, 0)
    assert.deepEqual(recorder.openTabIn, [])
    assert.equal(harness.bundle.internals.configStore.getDialog().open, false)

    // Doctor runs the check and opens the dialog; the dialog row opens it too.
    await harness.select(byId('__doctor__'))
    await flush()
    assert.equal(harness.fetchMock.calls.filter(call => call.url.includes('/doctor')).length, 1)
    assert.equal(harness.bundle.internals.configStore.getDialog().open, true)
    harness.bundle.internals.configStore.closeDialog()
    await harness.select(byId('__open_dialog__'))
    assert.equal(harness.bundle.internals.configStore.getDialog().open, true)

    // The toggle still writes the activation change from the inactive state.
    await harness.select(byId('__toggle_active__'))
    assert.deepEqual(configPosts(harness), [{ sessionId: 's-menu', scope: 'session', active: true }])

    // Clearing a session override is not activation-gated: it still writes.
    await harness.select(byId('__reset_session__'))
    const posts = configPosts(harness)
    assert.equal(posts.length, 2)
    assert.deepEqual(posts[1], { sessionId: 's-menu', scope: 'session', clearSession: true })
  } finally {
    harness.restore()
  }
})

test('UI-12: zh and en menus both render complete details and keep the dictionaries aligned', async () => {
  const payload = configPayload({
    session: {
      hasRoutes: true,
      routes: { plan: { model: 'gemini-4-hydrogen', effort: 'high' } },
      hasBudget: true,
      budget: { allow: false, maxChildren: 3, maxDepth: 2 },
      activeOverride: true,
    },
    effective: {
      tiers: {
        plan: { model: 'gemini-4-hydrogen', effort: 'high', enabled: true },
        consult: { model: 'gemini-3.8-flash', effort: 'low', enabled: true },
        review: { model: 'gemini-4-hydrogen', effort: 'high', enabled: true },
      },
      delegation: { allow: false, maxChildren: 3, maxDepth: 2 },
      behavior: {},
    },
  })
  const dicts = {}
  for (const locale of ['zh', 'en']) {
    const harness = menuHarness({ payload, locale })
    try {
      dicts[locale] = harness.dicts.value[locale]
      const d = dicts[locale]
      const rows = await harness.rows()
      assert.ok(rows.length > 0)
      for (const row of rows) {
        assert.ok(row.group && typeof row.group.label === 'string' && row.group.label.trim().length > 0, `${locale}/${row.id}: group label`)
        assert.ok(typeof row.detail === 'string' && row.detail.trim().length > 0, `${locale}/${row.id}: detail must be non-empty`)
      }
      const tierRow = rows.find(row => row.id === 'review:gemini-4-hydrogen')
      assert.ok(tierRow.group.label.includes('gemini-4-hydrogen'))
      assert.ok(tierRow.group.label.includes('high'))
      assert.ok(tierRow.group.label.includes(d.cmdSourceSession))
      assert.equal(tierRow.detail, d.cmdCurrentActive)
      assert.ok(rows.filter(row => row.group.name === 'review' && row.active !== true).every(row => row.detail === d.cmdPickTier))
      const sub = rows.find(row => row.id === '__toggle_subagents__')
      assert.ok(sub.detail.includes('3') && sub.detail.includes('2'), `${locale}: counts stay in the subagent detail`)
      assert.ok(sub.detail.includes(d.cmdSubagentsDeny))
      assert.ok(sub.detail.includes(d.cmdSourceSession))
    } finally {
      harness.restore()
    }

    const inactive = menuHarness({ payload: { ...payload, active: false }, locale })
    try {
      const d = inactive.dicts.value[locale]
      const rows = await inactive.rows()
      for (const id of ['preset:frugal', 'plan:gemini-4-hydrogen', '__toggle_subagents__', '__open_panel__']) {
        const row = rows.find(entry => entry.id === id)
        assert.ok(row, `${locale}/${id}: inactive row exists`)
        assert.ok(
          row.detail.includes(d.cmdInactiveReason) || row.group.label.includes(d.cmdInactiveReason),
          `${locale}/${id}: inactive reason is rendered once`,
        )
      }
      assert.equal(rows.find(entry => entry.id === 'plan:gemini-4-hydrogen').group.label, `${d.tierPlan} · ${d.cmdInactiveReason}`)
    } finally {
      inactive.restore()
    }
  }
  assert.deepEqual(Object.keys(dicts.zh).sort(), Object.keys(dicts.en).sort(), 'zh and en dictionaries stay aligned')
  for (const key of NEW_LOCALE_KEYS) {
    assert.equal(typeof dicts.zh[key], 'string', `zh.${key}`)
    assert.equal(typeof dicts.en[key], 'string', `en.${key}`)
    assert.ok(dicts.zh[key].length > 0 && dicts.en[key].length > 0, `${key} must not be empty in either locale`)
  }
})

test('UI-12: active onSelect payloads are unchanged (scenes only write model/effort, tier rows only their model)', async () => {
  const recorder = { openTab: 0, openTabIn: [] }
  const payload = configPayload({
    session: {
      hasRoutes: true,
      routes: { plan: { model: 'gemini-4-hydrogen', effort: 'high' } },
      hasBudget: false,
      budget: null,
      activeOverride: true,
    },
  })
  const harness = menuHarness({
    payload,
    services: {
      sidebarRight: {
        openTab() { recorder.openTab += 1 },
        openTabIn(sid, kind) { recorder.openTabIn.push([sid, kind]) },
      },
    },
  })
  try {
    const rows = await harness.rows()
    const byId = id => rows.find(row => row.id === id)

    await harness.select(byId('preset:strict'))
    let posts = configPosts(harness)
    assert.equal(posts.length, 1)
    assert.deepEqual(posts[0], {
      sessionId: 's-menu',
      scope: 'session',
      tiers: {
        plan: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
        consult: { model: 'gemini-4-hydrogen', effort: 'medium' },
        review: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
      },
    })
    for (const tier of ['plan', 'consult', 'review']) {
      assert.deepEqual(Object.keys(posts[0].tiers[tier]).sort(), ['effort', 'model'], 'a scene writes model and effort only')
      assert.equal('enabled' in posts[0].tiers[tier], false)
    }

    await harness.select(byId('plan:gemini-3.8-flash'))
    posts = configPosts(harness)
    assert.deepEqual(posts.at(-1), { sessionId: 's-menu', scope: 'session', tiers: { plan: { model: 'gemini-3.8-flash' } } })

    await harness.select(byId('consult:gemini-4-hydrogen'))
    posts = configPosts(harness)
    assert.deepEqual(posts.at(-1), { sessionId: 's-menu', scope: 'session', tiers: { consult: { model: 'gemini-4-hydrogen' } } })

    await harness.select(byId('review:gemini-3.8-flash'))
    posts = configPosts(harness)
    assert.deepEqual(posts.at(-1), { sessionId: 's-menu', scope: 'session', tiers: { review: { model: 'gemini-3.8-flash' } } })

    await harness.select(byId('__toggle_subagents__'))
    posts = configPosts(harness)
    assert.deepEqual(posts.at(-1), {
      sessionId: 's-menu',
      scope: 'session',
      delegation: { allow: false, maxChildren: 0, maxDepth: 0 },
    })

    await harness.select(byId('__reset_session__'))
    posts = configPosts(harness)
    assert.deepEqual(posts.at(-1), { sessionId: 's-menu', scope: 'session', clearSession: true })

    await harness.select(byId('__open_panel__'))
    assert.deepEqual(recorder.openTabIn, [['s-menu', 'agy-mode/orchestration']])
    assert.equal(recorder.openTab, 0)

    await harness.select(byId('__toggle_active__'))
    posts = configPosts(harness)
    assert.deepEqual(posts.at(-1), { sessionId: 's-menu', scope: 'session', active: false })
  } finally {
    harness.restore()
  }
})

// --- UI-13: middle ellipsis helper + rendered title attributes --------------

test('UI-13: middleEllipsis keeps both ends within the budget and tolerates edge inputs', () => {
  const loaded = loadBundleWithHooks()
  const bundle = loaded.definition.factory(loaded.seedRequire, {})
  const middleEllipsis = bundle.internals.middleEllipsis
  assert.equal(typeof middleEllipsis, 'function')

  // Short strings (and an exact fit) are returned untouched.
  assert.equal(middleEllipsis('gemini-4-hydrogen', 30), 'gemini-4-hydrogen')
  assert.equal(middleEllipsis('abcdefghij', 10), 'abcdefghij')
  // Empty and missing inputs degrade to an empty string.
  assert.equal(middleEllipsis('', 10), '')
  assert.equal(middleEllipsis(undefined, 10), '')
  assert.equal(middleEllipsis(null, 10), '')
  // A non-positive or non-finite limit disables truncation.
  assert.equal(middleEllipsis('abcdefghij', 0), 'abcdefghij')
  assert.equal(middleEllipsis('abcdefghij', Number.NaN), 'abcdefghij')
  assert.equal(middleEllipsis('abcdefghij', 1), '…')
  // Odd budgets split the kept characters evenly: head + ellipsis + tail.
  assert.equal(middleEllipsis('abcdefghij', 5), 'ab…ij')

  const long = 'gemini-4-hydrogen-ultra-long-routing-suffix-tail'
  for (let max = 2; max <= 16; max += 1) {
    const cut = middleEllipsis(long, max)
    assert.ok(cut.length <= max, `max ${max}: ${cut.length} > ${max}`)
    assert.equal(cut.includes('…'), true, `max ${max}: ellipsis inserted`)
    assert.equal(cut[0], 'g', `max ${max}: head kept`)
    if (max >= 3) assert.equal(cut[cut.length - 1], 'l', `max ${max}: tail kept`)
  }
})

test('UI-13: long seat model, call model and gate dir path render shortened text with the full original in title', () => {
  const longModel = 'gemini-4-hydrogen-ultra-long-route-name-for-narrow-sidebar-tail42'
  const shortModel = 'gemini-3.8-flash'
  const longDir = '/Users/fuyu/CodeProjects/dsh-agy-mode/packages/very-long-package-name/src/nested/components/gate-directory-tail42'
  const snapshot = panelBaseSnapshot({
    seats: [
      { tier: 'plan', model: longModel, effort: 'high', enabled: true, modelSource: 'session' },
      { tier: 'consult', model: shortModel, effort: 'low', enabled: true, modelSource: 'default' },
      { tier: 'review', model: longModel, effort: 'high', enabled: true, modelSource: 'default' },
    ],
    calls: [{ id: 'c1', tier: 'plan', state: 'done', model: longModel, effort: 'high', ms: 1200, tokens: { input: 100, output: 10 } }],
    gate: {
      state: 'dirty', dirty: 1, cwds: [longDir], epoch: 1, rounds: 1, stalled: false, reviewing: 0, unresolved: [], requireReview: true,
      dirs: [{ dir: longDir, state: 'dirty', rounds: 1, unresolved: 2 }],
    },
  })
  const harness = panelHarness({ snapshot })
  const middleEllipsis = harness.bundle.internals.middleEllipsis
  try {
    let view = collect(harness.render())
    const seatModels = nodesWithClass(view, 'agy-orch-seat-model')
    assert.equal(seatModels.length, 3)
    const longSeat = seatModels.find(node => node.props.title === longModel)
    assert.ok(longSeat, 'the seat model title must carry the full model id')
    assert.equal(textOf(longSeat), middleEllipsis(longModel, 28))
    assert.ok(textOf(longSeat).includes('…'))
    assert.ok(textOf(longSeat).length <= 28)
    assert.ok(textOf(longSeat).startsWith('gemini-4'))
    assert.ok(textOf(longSeat).endsWith('tail42'))
    const shortSeat = seatModels.find(node => node.props.title === shortModel)
    assert.ok(shortSeat)
    assert.equal(textOf(shortSeat), shortModel, 'a short model id is not shortened')

    const callModel = nodesWithClass(view, 'agy-orch-call-model')[0]
    assert.ok(callModel)
    const fullCall = `${longModel} · high`
    assert.equal(callModel.props.title, fullCall)
    assert.equal(textOf(callModel), middleEllipsis(fullCall, 32))
    assert.ok(textOf(callModel).includes('…'))
    assert.ok(textOf(callModel).length <= 32)

    // Expand the gate directories: the path row must carry both ends and the full title.
    const toggle = buttonWithText(view, harness.dicts.value.zh.orchGateDirs)
    assert.ok(toggle)
    toggle.props.onClick()
    view = collect(harness.render())
    const dirPath = nodesWithClass(view, 'agy-orch-gate-dir-path')[0]
    assert.ok(dirPath)
    assert.equal(dirPath.props.title, longDir)
    assert.equal(textOf(dirPath), middleEllipsis(longDir, 36))
    assert.ok(textOf(dirPath).includes('…'))
    assert.ok(textOf(dirPath).length <= 36)
    assert.ok(textOf(dirPath).endsWith('tail42'))
  } finally {
    harness.shim.unmountAll()
  }
})

// --- UI-13: static container-query + fallback wrapping assertions ----------

function readGlobalStyle() {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  const start = source.indexOf('const GLOBAL_STYLE = `')
  const bodyStart = start + 'const GLOBAL_STYLE = `'.length
  const end = source.indexOf('`\n', bodyStart)
  assert.ok(start >= 0 && end > bodyStart, 'GLOBAL_STYLE must be present')
  return source.slice(bodyStart, end)
}

test('UI-13: the stylesheet declares the panel query container, base wrapping and the 480/360/280 rules', () => {
  const style = readGlobalStyle()
  assert.match(style, /\.agy-orch\{[^}]*container-type:inline-size/, '.agy-orch is an inline-size query container')
  assert.match(style, /\.agy-orch\{[^}]*container-name:agy-orch/)
  assert.match(style, /@container agy-orch \(max-width: 480px\)/)
  assert.match(style, /@container agy-orch \(max-width: 360px\)/)
  assert.match(style, /@container agy-orch \(max-width: 280px\)/)

  // Base wrapping in the owned block works on hosts without container queries.
  assert.match(style, /\.agy-orch-seat\{[^}]*flex-wrap:wrap/)
  assert.match(style, /\.agy-orch-gate-dir\{[^}]*flex-wrap:wrap/)
  assert.match(style, /\.agy-orch-sec-head\{[^}]*flex-wrap:wrap/)
  assert.match(style, /\.agy-orch-seat-model\{[^}]*flex:1 1 8em/)
  // Call rows stay on one numbered line with separators and inline metrics.
  assert.match(style, /\.agy-orch-call-head\{[^}]*flex-wrap:nowrap/)
  assert.match(style, /\.agy-orch-call\+\.agy-orch-call\{border-top:1px solid var\(--agy-border-2\)\}/)
  assert.match(style, /\.agy-orch-call-index\{flex:none;min-width:18px/)
  assert.match(style, /\.agy-orch-call-metrics\{[^}]*text-overflow:ellipsis;white-space:nowrap/)
  assert.match(style, /\.agy-orch-call-metric\[data-hit="true"\]\{color:var\(--agy-success-fg\)/)
  assert.match(style, /\.agy-orch-controls\{[^}]*flex-wrap:wrap/)
  assert.match(style, /\.agy-orch-summary-row\{[^}]*flex-wrap:wrap/)

  // Token discipline: rules outside the token block never write raw colours or host aliases.
  const tokenMatch = style.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)
  assert.ok(tokenMatch, 'the token block opens the stylesheet')
  const rest = style.slice(tokenMatch[0].length)
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(rest), false, 'no raw hex outside the token block')
  assert.equal(/rgba?\(/.test(rest), false, 'no raw rgb()/rgba() outside the token block')
  assert.equal(/--dsw-alias-/.test(rest), false, 'host tokens only live in the token block')
  assert.equal(style.includes('data-agy-theme'), false, 'no plugin theme selectors remain')
})
