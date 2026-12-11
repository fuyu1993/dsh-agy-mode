import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * Load `client.js` the way DSH's client loader does.
 *
 * The bundle is not a Node module: it calls `window.__ModuleLoader__.load` and
 * receives its platform dependencies through an injected `require`. That
 * `require` only resolves platform seeds and registered package ids, so a
 * relative path throws there while working fine under Node's own resolver — the
 * bug this test exists to catch.
 */
function loadBundle({ strict = true } = {}) {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let definition
  const required = []
  const seedRequire = (specifier) => {
    required.push(specifier)
    // A createElement that records what it was asked to build: returning null
    // would hide whether the component actually produced an element tree.
    if (specifier === 'react') {
      return {
        createElement: (type, props, ...children) => ({ type, props, children }),
        Fragment: Symbol('Fragment'),
        useState: () => [undefined, () => {}],
        useEffect: () => {},
        useCallback: fn => fn,
        useRef: () => ({ current: undefined }),
        // The settings card reads its config form through this hook; without it
        // a test that renders the card throws inside React's API surface.
        useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
      }
    }
    if (specifier === 'react-dom') return { createPortal: () => null }
    if (strict) throw new Error(`client-modules: require("${specifier}") missed the module table`)
    return {}
  }
  const sandbox = {
    window: { __ModuleLoader__: { load: (value) => { definition = value } } },
    // `document` is passed by reference and the bundle reads properties off it at
    // call time, so a test can replace `head`/`createElement` after loading.
    document: { createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }), head: { appendChild() {}, removeChild() {} } },
    console,
  }
  // The bundle's factory receives `require` as its own parameter, so the sandbox
  // `require` below is what a closure inside the factory would resolve.
  const run = new Function('window', 'document', 'require', 'console', `${source}\n`)
  run(sandbox.window, sandbox.document, seedRequire, console)
  return { definition, required, sandbox, seedRequire }
}

test('the client bundle loads through a loader require that only knows platform seeds', () => {
  // If this throws, the whole bundle fails in DSH — including the settings card.
  const { definition, required } = loadBundle()
  assert.ok(definition !== undefined, 'the bundle must register itself')
  assert.equal(definition.id, 'dsh-agy-mode')
  assert.equal(typeof definition.factory, 'function')
  for (const specifier of required) {
    assert.ok(specifier === 'react' || specifier === 'react-dom', `a client bundle cannot require ${specifier}`)
  }
})

test('the factory runs and registers all UI slots and /agy command without a relative require', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const commands = []
  const effects = []
  const ctx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') effects.push(d); return d },
    inject(services, fn) {
      if (services.includes('commandUi')) {
        fn({
          get: name => (name === 'commandUi' ? { register: cmd => { commands.push(cmd); return () => {} } } : undefined),
          effect: fn => fn(),
        })
      }
    },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: {
      inject: (_name, fn) => fn(),
      register: (config, component) => { registered.push({ ...config, component }); return () => {} },
    },
  }
  const exportsObject = definition.factory(seedRequire, ctx)
  assert.equal(exportsObject.name, 'dsh-agy-mode')
  exportsObject.apply(ctx)
  const names = registered.map(entry => entry.name)
  assert.ok(names.includes('plugins.bundle.config'), names.join(','))
  assert.ok(names.includes('conversation.hero.options'), names.join(','))
  // The runtime dashboard is gone; nothing may re-register a sidebar entry for it.
  assert.ok(!names.includes('sidebar.footer.action'), names.join(','))
  assert.ok(names.includes('conversation.session.header.actions'), names.join(','))
  const toolViews = registered.filter(entry => entry.name === 'tool.call.toolview').map(entry => entry.key)
  assert.deepEqual(toolViews.sort(), ['agy_consult', 'agy_review'])
  assert.equal(commands.length, 1)
  assert.equal(commands[0].name, 'agy')
})

test('the stylesheet is injected globally, not only on the Plugins page', () => {
  // The quick dialog and the tool cards live outside the settings card, so their
  // rules must be in the globally injected sheet or they render unstyled.
  const loaded = loadBundle()
  const { definition, seedRequire } = loaded
  const injected = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  }
  const exportsObject = definition.factory(seedRequire, ctx)
  // The factory closes over the `document` the bundle was run with, so that
  // sandbox object is what must record the injected node — patching
  // globalThis.document after the fact would test nothing.
  const sandboxDocument = loaded.sandbox.document
  sandboxDocument.createElement = () => { const node = { style: {}, textContent: '', setAttribute() {}, remove() {} }; injected.push(node); return node }
  sandboxDocument.head = { appendChild: () => {} }
  exportsObject.apply(ctx)
  const css = injected.map(node => node.textContent).join('\n')
  for (const rule of [
    '.agy-card{',
    '.agy-overlay{',
    '.agy-modal{',
    '.agy-close{',
    '.agy-pill{',
    '.agy-tool{',
    '.agy-quick-modal{',
    '.agy-orch{',
    '.agy-orch-seat{',
    '.agy-orch-gate{',
    '.agy-orch-pill{',
  ]) {
    assert.ok(css.includes(rule), `${rule} must be in the global sheet`)
  }
})

test('registered agy_review and agy_consult tool views render both running and finished states cleanly', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)

  const reviewEntry = registered.find(item => item.name === 'tool.call.toolview' && item.key === 'agy_review')
  const consultEntry = registered.find(item => item.name === 'tool.call.toolview' && item.key === 'agy_consult')
  assert.ok(reviewEntry && consultEntry)

  // Render finished agy_review with findings (expanded).
  const finishedReview = reviewEntry.component({
    sessionId: 'sess-1',
    block: {
      kind: 'result',
      isError: false,
      call: { argsRaw: JSON.stringify({ requirements: 'Check visual layout' }) },
      content: [{
        type: 'text',
        text: 'agy review: FAIL — 1 blocking finding(s) remain (round 1)\nMissing null guard.\n- [major] Null crash (src/app.js:12)\n   fix: Add guard\n\nscope: diff · agy so far: 1 call(s)',
      }],
    },
    useDisclosure: () => ({ expanded: true, toggle: () => {} }),
  })
  assert.ok(finishedReview !== null && finishedReview !== undefined)

  // Render running agy_consult (no `kind` property on block).
  const runningConsult = consultEntry.component({
    sessionId: 'sess-1',
    block: {
      args: { text: key => (key === 'mode' ? 'quick' : (key === 'prompt' ? 'Where is main?' : undefined)) },
    },
    useDisclosure: () => ({ expanded: false, toggle: () => {} }),
  })
  assert.ok(runningConsult !== null && runningConsult !== undefined)
})

/** A Cordis-like ctx that also offers a right-sidebar service, so the tab installs. */
function makeCtxWithSidebar({ registered, tabs }) {
  return {
    effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject(services, fn) {
      if (services.includes('commandUi')) {
        fn({ get: () => undefined, effect: f => f() })
      }
    },
    get(name) {
      if (name === 'sidebarRightTabs') {
        return {
          register(definition) {
            tabs.push(definition)
            return () => {}
          },
        }
      }
      if (name === 'sidebarRight') {
        return {
          openTab() {},
          openTabIn() {},
        }
      }
      return undefined
    },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: {
      inject: (_name, fn) => fn(),
      register: (config, component) => { registered.push({ ...config, component }); return () => {} },
    },
  }
}

/** Execute a stubbed element tree, collecting class names and text. */
function renderTree(node, out) {
  if (node === null || node === undefined || node === false || node === true) return
  if (Array.isArray(node)) {
    for (const child of node) renderTree(child, out)
    return
  }
  if (typeof node === 'string' || typeof node === 'number') {
    out.texts.push(String(node))
    return
  }
  if (typeof node !== 'object') return
  if (typeof node.type === 'function') {
    renderTree(node.type({ ...node.props }), out)
    return
  }
  if (typeof node.props?.className === 'string') out.classes.push(node.props.className)
  renderTree(node.children, out)
}

test('the orchestration tab registers under its own id and never lists a global guide entry', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const tabs = []
  const ctx = makeCtxWithSidebar({ registered, tabs })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)

  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].id, 'dsh-agy-mode/orchestration')
  assert.equal(tabs[0].kind, 'agy-mode/orchestration')
  // The right-sidebar guide is global, not per session: a guide entry here would
  // advertise the panel in modes that cannot use it.
  assert.equal('guide' in tabs[0], false)

  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  const title = registered.find(entry => entry.name === 'sidebar.right.pane.tab.title')
  assert.ok(body, 'the panel body must be registered')
  assert.ok(title, 'the tab title must be registered')
  assert.equal(body.key, 'dsh-agy-mode/orchestration')
  assert.equal(title.key, 'dsh-agy-mode/orchestration')
  assert.equal(typeof body.component.preview, 'function', 'the body must expose a deterministic preview')
})

test('the orchestration panel renders every section from one snapshot', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const tabs = []
  const ctx = makeCtxWithSidebar({ registered, tabs })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)

  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  const snapshot = {
    sessionId: 'session-1',
    active: true,
    preset: 'agy',
    turn: 3,
    turnOpen: false,
    seats: [
      { tier: 'plan', model: 'gemini-4-hydrogen', effort: 'high', modelSource: 'session', effortSource: 'default' },
      { tier: 'consult', model: 'gemini-3.8-flash', effort: 'low', modelSource: 'default', effortSource: 'default' },
      { tier: 'review', model: 'gemini-4-hydrogen', effort: 'high', modelSource: 'default', effortSource: 'default', lastUsed: { model: 'gemini-4-hydrogen', effort: 'high' } },
    ],
    gate: {
      state: 'fail',
      dirty: 1,
      cwds: ['/repo'],
      epoch: 2,
      rounds: 1,
      maxRounds: 3,
      stalled: false,
      reviewing: 0,
      unresolved: [{ severity: 'major', problem: 'Null crash', file: 'src/app.js', line: 12 }],
      requireReview: true,
    },
    plan: { text: 'Step 1\nStep 2', model: 'gemini-4-hydrogen' },
    todos: [
      { content: 'Inspect the repo', status: 'completed' },
      { content: 'Add the guard', status: 'in_progress' },
    ],
    review: { verdict: 'fail', summary: 'Missing guard', findings: [{ severity: 'major', problem: 'Null crash' }], round: 1, scope: 'diff' },
    reviewHistory: [
      { verdict: 'fail', summary: 'Missing guard', findings: [], round: 1 },
      { verdict: 'pass', summary: 'Ok now', findings: [], round: 2, notes: true },
    ],
    calls: [
      { id: 'c1', tier: 'plan', mode: 'plan', model: 'gemini-4-hydrogen', effort: 'high', state: 'done', ms: 4_000, tokens: { input: 1_200, output: 40 } },
      { id: 'c2', tier: 'review', mode: 'review', state: 'error', ms: 900, error: 'agy exited with code 2' },
    ],
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default', liveChildren: 1 },
    usage: { calls: 2, input: 1_500, output: 60, cached: 0, thinking: 0 },
    steps: [
      { id: 's1', seat: 'planner', tool: 'agy_consult', brief: 'plan it', state: 'DONE', startedAt: 0, endedAt: 1_000 },
      { id: 's2', seat: 'executor', tool: 'write', brief: 'src/app.js', state: 'ACTIVE', startedAt: 2_000 },
    ],
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  }
  const element = body.component.preview(snapshot)
  const out = { classes: [], texts: [] }
  renderTree(element, out)
  const classes = out.classes.join(' ')

  for (const klass of [
    'agy-orch',
    'agy-orch-seat',
    'agy-orch-gate',
    'agy-orch-verdict',
    'agy-orch-plan-text',
    'agy-orch-todo',
    'agy-orch-call',
    'agy-orch-step',
    'agy-orch-budget',
  ]) {
    assert.ok(out.classes.includes(klass), `${klass} must render from the snapshot`)
  }
  assert.match(classes, /agy-orch-verdict/)
  // The failure verdict and the failing gate state are what the fixture says.
  const verdicts = []
  const collect = (node) => {
    if (node === null || node === undefined) return
    if (Array.isArray(node)) { node.forEach(collect); return }
    if (typeof node !== 'object') return
    if (typeof node.type === 'function') { collect(node.type({ ...node.props })); return }
    if (node.props?.['data-verdict'] !== undefined) verdicts.push(node.props['data-verdict'])
    collect(node.children)
  }
  collect(element)
  assert.ok(verdicts.includes('fail'))
  assert.ok(verdicts.includes('notes'))
})

test('the Plugins page footer only offers the panel when the sidebar is available', () => {
  const { definition, seedRequire } = loadBundle()

  // Without a right sidebar there is nothing to open, so the footer is absent.
  const withoutSidebar = []
  const plainCtx = {
    effect(fn) { fn(); return () => {} },
    inject: () => {},
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { withoutSidebar.push({ ...config, component }); return () => {} } },
  }
  const plainBundle = definition.factory(seedRequire, plainCtx)
  plainBundle.apply(plainCtx)
  const plainCard = withoutSidebar.find(entry => entry.name === 'plugins.bundle.config')
  const plainOut = { classes: [], texts: [] }
  renderTree(plainCard.component({}), plainOut)
  assert.equal(plainOut.classes.includes('agy-orch-settings'), false)

  // With one, the footer appears next to the card.
  const registered = []
  const tabs = []
  const ctx = makeCtxWithSidebar({ registered, tabs })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)
  const card = registered.find(entry => entry.name === 'plugins.bundle.config')
  const out = { classes: [], texts: [] }
  renderTree(card.component({}), out)
  assert.ok(out.classes.includes('agy-orch-settings'))
})

test('the quick-config dialog picks a mounted host instead of the header host by name', () => {
  // `/agy` used to hand the dialog to `header:<sid>`, which is not mounted on a
  // home / blank session, so the dialog opened into nothing.
  const { definition, seedRequire } = loadBundle()
  const exportsObject = definition.factory(seedRequire, { get: () => undefined })
  const { pickDialogHost } = exportsObject.internals

  assert.equal(pickDialogHost(new Set(['hero:s1']), 's1'), 'hero:s1')
  assert.equal(pickDialogHost(new Set(['hero:s1', 'header:s1', 'orchestration:s1']), 's1'), 'header:s1')
  assert.equal(pickDialogHost(new Set(['hero:']), undefined), 'hero:')
  assert.equal(pickDialogHost(new Set(['sidebar-global']), 's1'), 'sidebar-global')
  // A host mounted for another session is still a better owner than none.
  assert.equal(pickDialogHost(new Set(['header:other']), 's1'), 'header:other')
  assert.equal(pickDialogHost(new Set(), 's1'), undefined)
})

test('the review-trail index is clamped to the rounds the task actually has', () => {
  const { definition, seedRequire } = loadBundle()
  const exportsObject = definition.factory(seedRequire, { get: () => undefined })
  const { clampReviewIndex } = exportsObject.internals

  assert.equal(clampReviewIndex(2, 1), 0)
  assert.equal(clampReviewIndex(5, 3), 2)
  assert.equal(clampReviewIndex(-3, 4), 0)
  assert.equal(clampReviewIndex(undefined, 2), 1)
  assert.equal(clampReviewIndex(0, 0), -1)
})

test('a stale review index from a bigger task still renders the new task review', () => {
  // Three rounds selected, then the panel is reused for a one-round task:
  // `history[index]` used to be undefined and the whole review section vanished.
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const tabs = []
  const ctx = makeCtxWithSidebar({ registered, tabs })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)
  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')

  const snapshot = {
    sessionId: 'session-2',
    active: true,
    seats: [],
    calls: [],
    review: { verdict: 'pass', summary: 'new task passed', findings: [], round: 1 },
    reviewHistory: [{ verdict: 'pass', summary: 'new task passed', findings: [], round: 1 }],
  }
  const out = { classes: [], texts: [] }
  renderTree(body.component.preview(snapshot, { reviewIndex: 2 }), out)
  assert.ok(out.classes.includes('agy-orch-review'))
  assert.ok(out.texts.includes('new task passed'))
})
