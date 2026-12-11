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

test('the tool-card header cannot overflow its container (box model + wrapping run)', () => {
  // Screenshot bug: the running card's right edge (and its timer) sat under
  // the chat scroll bar. The header was `width:100%` + padding + border with
  // no `box-sizing`, so in a host without a global border-box reset it
  // rendered 22px wider than its container; and the running head never
  // wrapped, squeezing the meta between title and timer.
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
  const sandboxDocument = loaded.sandbox.document
  sandboxDocument.createElement = () => { const node = { style: {}, textContent: '', setAttribute() {}, remove() {} }; injected.push(node); return node }
  sandboxDocument.head = { appendChild: () => {} }
  exportsObject.apply(ctx)
  const css = injected.map(node => node.textContent).join('\n')

  for (const selector of ['.agy-tool-head{', '.agy-orch-seat{']) {
    const start = css.indexOf(selector)
    assert.ok(start >= 0, `${selector} must exist`)
    const rule = css.slice(start, css.indexOf('}', start))
    assert.match(rule, /width:100%/, `${selector} keeps its full-width intent`)
    assert.match(rule, /box-sizing:border-box/, `${selector} must include padding+border inside its width`)
  }
  assert.match(css, /\.agy-tool-head-stack\{[^}]*flex-wrap:wrap/)

  // The running card actually renders with the wrapping head class.
  const registered = []
  const ctx2 = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle2 = definition.factory(seedRequire, ctx2)
  bundle2.apply(ctx2)
  const consultEntry = registered.find(item => item.name === 'tool.call.toolview' && item.key === 'agy_consult')
  const running = consultEntry.component({
    block: { args: { text: key => (key === 'mode' ? 'plan' : (key === 'prompt' ? 'plan it' : undefined)) } },
    useDisclosure: () => ({ exceededPlaceholder: false, expanded: false, toggle: () => {} }),
  })
  const out = { classes: [], texts: [] }
  renderTree(running, out)
  assert.ok(out.classes.some(name => name.includes('agy-tool-head-stack')), `running head must wrap, got: ${out.classes.join(' ')}`)
})

test('toggleOnKey toggles only on Enter and Space (FIX-26)', () => {
  const { definition, seedRequire } = loadBundle()
  const exportsObject = definition.factory(seedRequire, { get: () => undefined })
  const { toggleOnKey } = exportsObject.internals
  let toggles = 0
  let prevented = 0
  const toggle = () => { toggles += 1 }
  toggleOnKey({ key: 'Enter', preventDefault: () => { prevented += 1 } }, toggle)
  toggleOnKey({ key: ' ', preventDefault: () => { prevented += 1 } }, toggle)
  toggleOnKey({ key: 'a', preventDefault: () => { prevented += 1 } }, toggle)
  toggleOnKey({ key: 'Tab', preventDefault: () => { prevented += 1 } }, toggle)
  toggleOnKey(undefined, toggle)
  assert.equal(toggles, 2)
  assert.equal(prevented, 2)
})

test('isSessionMissing404 only accepts the host JSON session-not-found body (FIX-19)', () => {
  const { definition, seedRequire } = loadBundle()
  const exportsObject = definition.factory(seedRequire, { get: () => undefined })
  const { isSessionMissing404 } = exportsObject.internals
  const json404 = { status: 404, headers: { get: () => 'application/json; charset=utf-8' } }
  const html404 = { status: 404, headers: { get: () => 'text/html' } }
  assert.equal(isSessionMissing404(json404, { error: 'session not found' }), true)
  assert.equal(isSessionMissing404(json404, { error: 'not found' }), false)
  assert.equal(isSessionMissing404(json404, undefined), false)
  assert.equal(isSessionMissing404(html404, { error: 'session not found' }), false)
  assert.equal(isSessionMissing404({ status: 200, headers: { get: () => 'application/json' } }, { error: 'session not found' }), false)
  assert.equal(isSessionMissing404(undefined, { error: 'session not found' }), false)
  // A response without headers at all still classifies by body.
  assert.equal(isSessionMissing404({ status: 404 }, { error: 'session not found' }), true)
})

test('openPanel prefers the session-scoped opener and reports failure honestly (FIX-23/26)', () => {
  const { definition, seedRequire } = loadBundle()

  // Drive the real footer button: it calls `openPanel()` with no session,
  // which is the path reachable from the Plugins page.
  function footerClick(sidebar) {
    const calls = []
    const recording = sidebar === undefined ? undefined : {
      ...(typeof sidebar.openTab === 'function' ? { openTab: (...a) => { calls.push(['tab', ...a]); return sidebar.openTab(...a) } } : {}),
      ...(typeof sidebar.openTabIn === 'function' ? { openTabIn: (...a) => { calls.push(['in', ...a]); return sidebar.openTabIn(...a) } } : {}),
    }
    const registered = []
    const tabs = []
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get(name) {
        if (name === 'sidebarRightTabs') return { register: (d) => { tabs.push(d); return () => {} } }
        if (name === 'sidebarRight') return recording
        return undefined
      },
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(seedRequire, ctx)
    bundle.apply(ctx)
    const card = registered.find(entry => entry.name === 'plugins.bundle.config')
    const buttons = []
    const walk = (node) => {
      if (node === null || node === undefined || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(walk); return }
      if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
      if (node.props?.type === 'button') buttons.push(node)
      walk(node.children)
    }
    walk(card.component({}))
    const button = buttons.find(b => (Array.isArray(b.children) ? b.children : [b.children]).includes('cmdOpenPanel'))
    assert.ok(button, 'the footer open-panel button must render with a sidebar')
    button.props.onClick()
    return calls
  }

  // No session in scope: the unscoped opener is the only applicable path.
  assert.deepEqual(
    footerClick({ openTab() {}, openTabIn() {} }),
    [['tab', 'agy-mode/orchestration']],
  )
  // Only the scoped opener exists: without a session it cannot be used, the
  // click must fail quietly (the button then shows its hint) instead of
  // throwing or calling the wrong session's panel.
  assert.deepEqual(footerClick({ openTabIn() {} }), [])
  // The unscoped opener throws: the failure is contained, nothing propagates.
  assert.deepEqual(
    footerClick({ openTab() { throw new Error('no sidebar') }, openTabIn() {} }),
    [['tab', 'agy-mode/orchestration']],
  )

  // With a session in scope the scoped opener must be tried FIRST (the stub
  // React hooks cannot mount the header entry, which needs a loaded config
  // cache, so the preference order is pinned at the source instead).
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const panelStart = source.indexOf('openPanel(sessionId) {')
  assert.ok(panelStart >= 0)
  // Slice to the function's own closing `return false` (the first one after
  // the `sidebar === undefined` guard is not it; take the one before the
  // store object's end).
  const bodyEnd = source.indexOf('        },\n      }', panelStart)
  assert.ok(bodyEnd > panelStart)
  const body = source.slice(panelStart, bodyEnd)
  const scopedAt = body.indexOf('openTabIn(sessionId')
  const unscopedAt = body.indexOf('openTab(ORCH_TAB_KIND)')
  assert.ok(scopedAt >= 0 && unscopedAt >= 0, 'both openers must be present')
  assert.ok(scopedAt < unscopedAt, 'the session-scoped opener must come before openTab')
})

test('the panel shows cached share and thinking tokens when the snapshot carries them (FIX-21)', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const tabs = []
  const ctx = makeCtxWithSidebar({ registered, tabs })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)
  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  const snapshot = {
    sessionId: 'session-tokens',
    active: true,
    seats: [],
    calls: [
      { id: 'c1', tier: 'plan', mode: 'plan', state: 'done', ms: 1_000, tokens: { input: 2_000, output: 40, cached: 1_000, thinking: 2_500 } },
    ],
    usage: { calls: 1, input: 2_000, output: 40, cached: 1_000, thinking: 2_500 },
  }
  const out = { classes: [], texts: [] }
  renderTree(body.component.preview(snapshot), out)
  const joined = out.texts.join(' ')
  assert.match(joined, /50% cached/, 'the per-call cached share must render')
  assert.match(joined, /2\.5k thinking/, 'per-call thinking tokens must render')
})

test('the settings card model chips follow the focused tier (FIX-18)', () => {
  // Real focus transition, driven through a minimal stateful hooks shim:
  // focusing another tier's model box must move the `.agy-chip-on` highlight
  // to that tier's saved model. The default loader stub (`useState` always
  // returns undefined) cannot express this, hence the shim: hook slots are
  // indexed in render order and reset at each top-level render, which is
  // enough for this card's deterministic tree.
  const { definition } = loadBundle()
  const slots = []
  const effectDeps = []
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
      if (changed) { effectDeps[i] = deps === undefined ? undefined : [...deps]; fn() }
    },
    useCallback(fn) { cursor++; return fn },
    useSyncExternalStore(_subscribe, get) { cursor++; return get() },
  }
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    ...hooks,
  }
  const customRequire = (specifier) => {
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return { createPortal: () => null }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }

  const registered = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: {
      get: () => ({
        getSnapshot: () => ({
          value: {
            planModel: 'm-plan', consultModel: 'm-consult', reviewModel: 'm-review',
            modelCatalog: 'm-plan\nm-consult\nm-review', modelCatalogAt: '',
          },
          writable: true,
        }),
        subscribe: () => () => {},
      }),
    },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  const card = registered.find(entry => entry.name === 'plugins.bundle.config')

  function collect() {
    cursor = 0
    const out = { chips: [], inputs: [] }
    const walk = (node) => {
      if (node === null || node === undefined || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(walk); return }
      if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
      if (typeof node.props?.className === 'string' && node.props.className.includes('agy-chip')) {
        out.chips.push({ className: node.props.className, label: node.children?.[0] })
      }
      if (typeof node.props?.id === 'string' && node.props.id.startsWith('agy-') && node.props.id.endsWith('-model')) {
        out.inputs.push(node)
      }
      walk(node.children)
    }
    walk(card.component({}))
    return out
  }

  const chipOn = (out, label) => out.chips.find(c => c.label === label)?.className.includes('agy-chip-on') === true

  const first = collect()
  assert.equal(first.inputs.length, 3, 'one model box per tier')
  assert.equal(chipOn(first, 'm-plan'), true, 'the default focused tier (plan) lights its chip')
  assert.equal(chipOn(first, 'm-consult'), false)

  const consultInput = first.inputs.find(input => input.props.id === 'agy-consult-model')
  assert.ok(consultInput, 'the consult model box must render')
  consultInput.props.onFocus()

  const second = collect()
  assert.equal(chipOn(second, 'm-consult'), true, 'focusing the consult box moves the highlight')
  assert.equal(chipOn(second, 'm-plan'), false, 'the plan chip must stop being highlighted')
})

/** Stateful hooks shim: slots in render order, reset per top-level render. */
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

function loadBundleWithHooks(extraSandbox = {}) {
  const { definition, sandbox } = loadBundle()
  // Merge by descriptor, not by value: an accessor such as `visibilityState`
  // must stay live on the sandbox document the bundle closed over, whereas
  // `Object.assign` would snapshot it to the value at load time.
  if (extraSandbox.document !== undefined) {
    for (const key of Reflect.ownKeys(extraSandbox.document)) {
      const descriptor = Object.getOwnPropertyDescriptor(extraSandbox.document, key)
      if (descriptor !== undefined) Object.defineProperty(sandbox.document, key, descriptor)
    }
  }
  if (extraSandbox.window !== undefined) Object.assign(sandbox.window, extraSandbox.window)
  const shim = makeHooksShim()
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
    ...shim.hooks,
  }
  const customRequire = (specifier) => {
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return { createPortal: () => null }
    throw new Error(`client-modules: require("${specifier}") missed the module table`)
  }
  return { definition, customRequire, shim, react }
}

test('orchestration polling pauses, aborts and resumes with window visibility (FIX-20)', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const documentState = { visibilityState: 'visible', listeners: new Set() }
  const visDocument = {
    get visibilityState() { return documentState.visibilityState },
    addEventListener: (name, fn) => { if (name === 'visibilitychange') documentState.listeners.add(fn) },
    removeEventListener: (_name, fn) => { documentState.listeners.delete(fn) },
    createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }),
    head: { appendChild() {}, removeChild() {} },
  }
  const { definition, customRequire, shim } = loadBundleWithHooks({ document: visDocument })
  const registered = []
  const tabs = []
  const fetchCalls = []
  let pending = null
  const prevFetch = globalThis.fetch
  globalThis.fetch = (url, options = {}) => {
    // Config reads (no signal) are not polls; answer them immediately so
    // they never become the pending request the visibility flow drives.
    if (!String(url).includes('/orchestration')) {
      return Promise.resolve({
        status: 200,
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({ active: true }),
      })
    }
    const call = { url, signal: options.signal }
    fetchCalls.push(call)
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, call }
      options.signal?.addEventListener?.('abort', () => {
        const err = new Error('aborted')
        err.name = 'AbortError'
        reject(err)
      })
    })
  }
  const okResponse = (snapshot) => ({
    status: 200,
    ok: true,
    headers: { get: () => 'application/json' },
    json: async () => snapshot,
  })
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get(name) {
        if (name === 'sidebarRightTabs') return { register: (d) => { tabs.push(d); return () => {} } }
        if (name === 'sidebarRight') return { openTab() {}, openTabIn() {} }
        return undefined
      },
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const stableTab = {}
    const Body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')?.component
    assert.ok(Body, 'the panel body must be registered')
    const render = () => {
      shim.begin()
      const pageEl = Body({ sessionId: 's-vis', visible: true, tab: stableTab })
      assert.equal(typeof pageEl.type, 'function', 'Body must delegate to OrchestrationPage')
      return pageEl.type({ ...pageEl.props })
    }

    // First render kicks off the poll: hooks run effects, fetch starts.
    render()
    // Listeners are asserted below via the abort they trigger.
    assert.ok(fetchCalls.length >= 1, `expected at least one poll, got ${fetchCalls.length}`)
    const pollsAfterFirstRender = fetchCalls.length
    for (const call of fetchCalls) assert.ok(call.signal, 'every poll fetch must carry an AbortSignal')
    const firstSignal = fetchCalls[fetchCalls.length - 1].signal
    assert.ok(firstSignal, 'the poll fetch must carry an AbortSignal')

    const fireVisibility = () => {
      // Re-render once so the effect (and its listener registration) has run
      // in this shim pass before the visibility flip is dispatched.
      render()
      for (const fn of [...documentState.listeners]) fn()
    }

    // Hide while the request is in flight: it must be aborted, and the
    // AbortError must not flip the panel into the unavailable state.
    documentState.visibilityState = 'hidden'
    fireVisibility()
    const liveSignal = fetchCalls[fetchCalls.length - 1].signal
    assert.equal(liveSignal.aborted, true, 'hiding the window must abort the in-flight poll')
    await tick(); await tick()
    const hiddenRender = render()
    assert.equal(collectTexts(hiddenRender).includes('orchUnavailable'), false, 'AbortError must not flip the panel into the unavailable state')
    assert.equal(fetchCalls.length, pollsAfterFirstRender, 'no new poll may start while hidden')

    // Back to visible: an immediate poll starts. Recovery goes through
    // `schedule(0)`, i.e. a real 0ms timer, so wait long enough for it to
    // fire before asserting (two immediates can elapse before a timer).
    documentState.visibilityState = 'visible'
    fireVisibility()
    await new Promise(resolve => setTimeout(resolve, 25))
    assert.ok(fetchCalls.length > pollsAfterFirstRender, 'returning to visible must poll immediately')
    // Answer it with an idle (not live) snapshot; the panel then renders.
    // The payload mirrors `buildOrchestrationSnapshot`'s current-session
    // shape, so `forSession`/`current` and the non-empty panel branch are
    // exercised rather than the loading placeholder.
    pending.resolve(okResponse({
      sessionId: 's-vis',
      active: true,
      preset: 'agy',
      turn: 1,
      turnOpen: false,
      live: { status: 'idle' },
      seats: [],
      steps: [],
      calls: [],
      reviewHistory: [],
      derived: { calls: false, reviews: false, plan: false, gate: false },
      updatedAt: 1,
    }))
    // Fetch resolution -> `response.json()` -> setData spans several
    // microtasks; drain them, then re-render. The re-render itself must not
    // supersede the just-landed poll: `render()` does not abort in-flight
    // requests, only visibility changes and a new poll do.
    for (let i = 0; i < 5; i += 1) await tick()
    const shown = render()
    const texts = collectTexts(shown)
    assert.ok(texts.includes('orchSeats') && texts.includes('orchBudget'), `the panel must render after polling resumes, got: ${texts.join('|')}`)

    // 404 classification flows through the same hook: a JSON
    // "session not found" lands in the quiet empty state, not unavailable.
    // Recovery is a 0ms timer again, so wait for the poll before answering.
    documentState.visibilityState = 'hidden'
    fireVisibility()
    documentState.visibilityState = 'visible'
    fireVisibility()
    await new Promise(resolve => setTimeout(resolve, 25))
    pending?.resolve({
      status: 404,
      ok: false,
      headers: { get: () => 'application/json' },
      json: async () => ({ error: 'session not found' }),
    })
    for (let i = 0; i < 5; i += 1) await tick()
    const emptyRender = render()
    assert.equal(collectTexts(emptyRender).includes('orchUnavailable'), false, 'a session-not-found 404 must not show the unavailable hint')
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

function collectTexts(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) { node.forEach(n => collectTexts(n, out)); return out }
  if (typeof node.type === 'function') { collectTexts(node.type({ ...node.props }), out); return out }
  // Fragments (symbol type) carry their children without a DOM node; the
  // loaded panel returns one wrapping the view and the dialog host.
  if (typeof node.type === 'symbol') {
    for (const child of node.children ?? []) {
      if (typeof child === 'string' || typeof child === 'number') out.push(String(child))
      else collectTexts(child, out)
    }
    return out
  }
  if (typeof node.type === 'string') {
    for (const child of node.children ?? []) {
      if (typeof child === 'string' || typeof child === 'number') out.push(String(child))
      else collectTexts(child, out)
    }
  }
  return out
}

test('CallRow and StepRow expand from the keyboard, and the footer hint renders on failure (FIX-26)', () => {
  const { definition, customRequire, shim } = loadBundleWithHooks()
  const registered = []
  const tabs = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get(name) {
      if (name === 'sidebarRightTabs') return { register: (d) => { tabs.push(d); return () => {} } }
      if (name === 'sidebarRight') return { openTab() { throw new Error('no sidebar') }, openTabIn() { throw new Error('no sidebar') } }
      return undefined
    },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  const tabEntry = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  assert.ok(tabEntry)

  const findKeyHandlers = (root) => {
    const handlers = []
    const walk = (node) => {
      if (node === null || node === undefined || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(walk); return }
      if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
      if (typeof node.props?.onKeyDown === 'function') handlers.push(node.props.onKeyDown)
      walk(node.children)
    }
    walk(root)
    return handlers
  }

  const snapshot = {
    sessionId: 's-kbd',
    active: true,
    seats: [],
    calls: [{ id: 'c1', tier: 'plan', mode: 'plan', state: 'error', error: 'boom detail' }],
    steps: [{ id: 's1', seat: 'executor', tool: 'bash', brief: 'npm test', state: 'ERROR', detail: 'exit 1' }],
  }
  shim.begin()
  const panel = tabEntry.component.preview(snapshot)
  const handlers = findKeyHandlers(panel)
  assert.ok(handlers.length >= 2, `expected CallRow and StepRow keyboard handlers, got ${handlers.length}`)
  let prevented = 0
  handlers[0]({ key: 'Enter', preventDefault: () => { prevented += 1 } })
  assert.equal(prevented, 1)

  // Footer: with every opener throwing, openPanel returns false and the
  // hint text must render instead of the normal hint.
  const card = registered.find(entry => entry.name === 'plugins.bundle.config')
  const findButton = (root) => {
    let found
    const walk = (node) => {
      if (found !== undefined || node === null || node === undefined || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(walk); return }
      if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
      if (node.props?.type === 'button' && Array.isArray(node.children) && node.children.includes('cmdOpenPanel')) found = node
      walk(node.children)
    }
    walk(root)
    return found
  }
  shim.begin()
  let tree = card.component({})
  const button = findButton(tree)
  assert.ok(button, 'the footer button must render')
  shim.begin()
  button.props.onClick()
  shim.begin()
  tree = card.component({})
  const texts = []
  const textWalk = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(textWalk); return }
    if (typeof node.type === 'function') { textWalk(node.type({ ...node.props })); return }
    for (const child of node.children ?? []) {
      if (typeof child === 'string' || typeof child === 'number') texts.push(String(child))
      else textWalk(child)
    }
  }
  textWalk(tree)
  assert.ok(texts.includes('orchOpenFailedHint'), `expected the open-failed hint, got: ${texts.join('|')}`)
  void tabs
})
