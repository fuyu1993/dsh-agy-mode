import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The bundle cannot `require` a server module, so its scene-preset copy is
// duplicated and this suite pins it to the real one (V1-UX-01).
import { SCENE_PRESETS } from '../config-model.js'
// CHORE-01: the card's parser is generated from the server's source.
import { clientSharedBlock, renderSharedBlock } from '../scripts/sync-client-shared.mjs'
import { parseReviewText as parseReviewTextOnServer } from '../orchestration-snapshot.js'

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
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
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
  // The cards read the session's live activity, which only arrives when the
  // registration injects the session id into their props.
  for (const entry of registered.filter(item => item.name === 'tool.call.toolview')) {
    assert.equal(typeof entry.inject, 'function', `${entry.key} must inject sessionId`)
    assert.deepEqual(entry.inject('session-9'), { sessionId: 'session-9' })
  }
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
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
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
  // Token bits now go through locale keys (orchTokCached/orchTokThinking),
  // so the stub locale renders the key names; percentages stay literal.
  // cached/(input+cached): 1.0k of 3.0k total input is 33% (V1-FIX-05).
  assert.match(joined, /orchTokCached 33% \(1\.0k\)/, 'the per-call cached share must render')
  assert.match(joined, /2\.5k orchTokThinking/, 'per-call thinking tokens must render')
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
    if (specifier === 'react-dom') return { createPortal: (children) => children }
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

test('the orchestration panel owns its scroll and never clips it under the host pane (v0.8.3)', () => {
  // The host `.tabBody` is `overflow:hidden` by design, so the panel root
  // must be the scroller: full-height, main-axis shrinkable, wrapping its
  // own overflow. Without `>*{flex:none}` the flex column would squash
  // inner scrollers (plan text) instead of scrolling as a whole.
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

  for (const selector of ['.agy-orch{', '.agy-orch-status{']) {
    const start = css.indexOf(selector)
    assert.ok(start >= 0, `${selector} must exist`)
    const rule = css.slice(start, css.indexOf('}', start))
    assert.match(rule, /min-height:0/, `${selector} must shrink inside the flex pane`)
    assert.match(rule, /overflow-y:auto/, `${selector} must own the vertical scroll`)
    assert.match(rule, /overscroll-behavior:contain/, `${selector} must not chain scroll to the page`)
  }
  assert.match(css, /\.agy-orch>\*\{flex:none\}/, 'panel children must not be squashed instead of scrolled')
  assert.match(css, /\.agy-orch-call-metrics\{[^}]*flex-wrap:wrap/, 'call metrics must wrap in a narrow sidebar')
  assert.match(css, /\.agy-orch-cache\[data-hit="true"\]/, 'cache hits need their highlight rule')
})

test('pure formatters: cycle labels, severity, scope and token bits', () => {
  const { definition, seedRequire } = loadBundle()
  const exportsObject = definition.factory(seedRequire, { get: () => undefined })
  const { formatReviewCycleLabel, severityLabel, scopeLabel, formatTokenBits } = exportsObject.internals
  const dict = key => ({
    orchReviewCycle: '第 {cycle} 轮 · 第 {round} 次评审',
    orchReviewCycleShort: '第{cycle}轮·第{round}次',
    sevBlocker: '阻塞', sevMajor: '严重', sevMinor: '次要', sevNit: '细微',
    orchScopeDiff: '变更 diff', orchScopeRepo: '全仓',
    orchTokIn: '输入', orchTokOut: '输出', orchTokCached: '命中缓存', orchTokThinking: '思考',
  })[key] ?? key

  assert.equal(formatReviewCycleLabel({ cycle: 2, round: 3 }, dict), '第 2 轮 · 第 3 次评审')
  assert.equal(formatReviewCycleLabel({ cycle: 2, round: 3 }, dict, true), '第2轮·第3次')
  assert.equal(formatReviewCycleLabel({}, dict), '第 1 轮 · 第 1 次评审')
  assert.equal(severityLabel('major', dict), '严重')
  assert.equal(severityLabel('unknown-sev', dict), 'unknown-sev')
  assert.equal(scopeLabel('repo', dict), '全仓')

  const bits = formatTokenBits({ input: 2_000, output: 40, cached: 0, thinking: 0 }, dict)
  assert.deepEqual(bits.map(bit => bit.text), ['2.0k 输入', '命中缓存 0% (0)', '40 输出'])
  assert.equal(bits[1].hit, false, 'a counted zero must render but not highlight')
  const hitBits = formatTokenBits({ input: 2_000, output: 40, cached: 1_000, thinking: 2_500 }, dict)
  // 1000 cached against 2000 uncached input is 1000/3000 ≈ 33%, not 50%.
  assert.equal(hitBits[1].text, '命中缓存 33% (1.0k)')
  assert.equal(hitBits[1].hit, true)
})

test('the panel renders review cycle, localized severity and a disabled seat (v0.8.3)', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const tabs = []
  const dictionaries = {}
  // Capture the real dictionaries the bundle registers, then bind zh for
  // real: the previous stub (`key => key`) let English verdicts slip past.
  const ctx = makeCtxWithSidebar({ registered, tabs })
  ctx.locale = {
    register: (_ns, dicts) => { Object.assign(dictionaries, dicts) },
    bind: () => (key => dictionaries.zh?.[key] ?? key),
  }
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)
  assert.ok(dictionaries.zh && dictionaries.en, 'both dictionaries must register')

  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  const snapshot = {
    sessionId: 'session-83',
    active: true,
    seats: [{ tier: 'review', enabled: false, model: 'gemini-4-hydrogen', effort: 'high', modelSource: 'default', effortSource: 'default' }],
    calls: [],
    review: {
      verdict: 'fail', cycle: 2, round: 3, scope: 'diff', summary: 'still bad',
      findings: [{ severity: 'major', problem: 'Null crash', file: 'src/app.js', line: 12 }],
    },
    reviewHistory: [
      { verdict: 'pass', cycle: 1, round: 1, summary: 'first ok', findings: [] },
      {
        verdict: 'fail', cycle: 2, round: 3, scope: 'diff', summary: 'still bad',
        findings: [
          { severity: 'blocker', problem: 'Crash', file: 'src/a.js', line: 1 },
          { severity: 'major', problem: 'Null crash', file: 'src/app.js', line: 12 },
          { severity: 'minor', problem: 'Edge case' },
          { severity: 'nit', problem: 'Typo' },
        ],
      },
    ],
  }
  const out = { classes: [], texts: [], props: [] }
  const walk = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
    if (typeof node.props?.className === 'string') out.classes.push(node.props.className)
    if (node.props !== undefined) out.props.push(node.props)
    if (typeof node.type === 'string') {
      for (const child of node.children ?? []) {
        if (typeof child === 'string' || typeof child === 'number') out.texts.push(String(child))
        else walk(child)
      }
    } else {
      walk(node.children)
    }
  }
  walk(body.component.preview(snapshot, { reviewIndex: 1 }))
  const joined = out.texts.join(' ')

  // Chinese verdicts/severities from the real zh dictionary.
  for (const expected of ['未通过', '通过', '阻塞', '严重', '次要', '细微', '变更 diff', '已关闭', '第 2 轮 · 第 3 次评审']) {
    assert.ok(joined.includes(expected), `zh render must include ${expected}, got: ${joined.slice(0, 400)}`)
  }
  for (const leaked of ['FAIL', 'PASS', 'major', 'minor', 'nit', 'blocker']) {
    assert.equal(joined.includes(leaked), false, `raw English ${leaked} must not leak into the zh render`)
  }
  // The disabled seat carries its state as a prop, not a class.
  const seat = out.props.find(props => props['data-tier'] === 'review' && props.className?.includes('agy-orch-seat'))
  assert.ok(seat, 'the review seat must render')
  assert.equal(seat['data-enabled'], false)
  // English dictionary stays English.
  assert.equal(dictionaries.en.orchReviewFail, 'FAIL')
  assert.equal(dictionaries.en.sevMajor, 'major')
})

test('the quick-config dialog can switch a tier off and saves enabled=false (v0.8.3)', async () => {
  // Stateful hooks mount of the hero host: open the dialog through the
  // pill's own onClick, untick the review tier, and check both the disabled
  // inputs and the exact payload handed to POST /config.
  const dialogDocument = {
    addEventListener() {},
    removeEventListener() {},
    createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }),
    head: { appendChild() {}, removeChild() {} },
    body: {},
  }
  const { definition, customRequire, shim } = loadBundleWithHooks({ document: dialogDocument })
  const registered = []
  const saved = []
  const configPayload = {
    ok: true,
    active: true,
    isBlank: true,
    rootId: undefined,
    writable: true,
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 }, behavior: {} },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null },
    effective: {
      tiers: {
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: [],
    catalogAt: '',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  }
  const prevFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => configPayload,
  })
  // Capture POST bodies by wrapping the module-level postConfig path: the
  // dialog saves through fetch POST /api/agy-mode/config.
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/config') && options.method === 'POST') {
      saved.push(JSON.parse(options.body))
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => configPayload,
      }
    }
    return realFetch(url, options)
  }

  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const hero = registered.find(entry => entry.name === 'conversation.hero.options')
    assert.ok(hero, 'the hero slot must register the pill + dialog host')

    const collect = () => {
      shim.begin()
      const out = { toggles: [], inputs: [], buttons: [] }
      const walk = (node) => {
        if (node === null || node === undefined || typeof node !== 'object') return
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
        if (typeof node.props?.className === 'string' && node.props.className.includes('agy-tier-toggle')) {
          out.toggles.push(node)
        }
        if (node.props?.type === 'text' || node.props?.type === undefined) {
          if (typeof node.props?.className === 'string' && node.props.className.includes('agy-input')) out.inputs.push(node)
        }
        if (node.props?.type === 'button') out.buttons.push(node)
        walk(node.children)
      }
      walk(hero.component({ sessionId: 's-pop' }))
      return out
    }

    // Pill click opens the dialog (state lives in the store closure). The
    // config load is async (useEffect -> fetch -> notify -> re-render), so
    // let several turns land before collecting.
    for (let i = 0; i < 5; i += 1) {
      await new Promise(resolve => setImmediate(resolve))
      collect()
    }
    const before = collect()
    const pill = before.buttons.find(button => typeof button.props?.onClick === 'function')
    assert.ok(pill, `the hero pill must render, buttons=${before.buttons.length} toggles=${before.toggles.length}`)
    pill.props.onClick()

    // Dialog state lands through the store's async load + notify cycle;
    // collect a few renders until the owner host picks the dialog up.
    for (let i = 0; i < 4; i += 1) { await new Promise(resolve => setImmediate(resolve)); collect() }
    const opened = collect()
    assert.equal(opened.toggles.length, 3, 'one enable toggle per tier')
    const reviewToggle = opened.toggles[2]
    assert.equal(reviewToggle.props.checked, true)
    reviewToggle.props.onChange({ target: { checked: false } })

    const after = collect()
    assert.equal(after.toggles[2].props.checked, false, 'unticking must flip the draft')
    const reviewInputs = after.inputs.filter(input => String(input.props.value ?? '').includes('m-review'))
    assert.ok(reviewInputs.length >= 1, 'the review model input must render')
    assert.ok(reviewInputs.every(input => input.props.disabled === true), 'a switched-off tier disables its inputs')

    const saveButton = after.buttons.find(button => typeof button.props?.onClick === 'function' && button.props.className?.includes('agy-btn-primary'))
    assert.ok(saveButton, 'the save button must render')
    await saveButton.props.onClick()
    assert.equal(saved.length, 1, 'exactly one save POST must fire')
    assert.equal(saved[0].tiers.review.enabled, false, 'the payload must carry reviewEnabled=false')
    assert.equal(saved[0].tiers.plan.enabled, true)
    assert.equal(saved[0].scope, 'global', 'a blank session saves to the global defaults')
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('live activity and clipboard text are formatted for the panel', () => {
  const { definition, seedRequire } = loadBundle()
  const exportsObject = definition.factory(seedRequire, {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  })
  const { formatActivity, findingClipboardText, parseReviewText } = exportsObject.internals
  assert.equal(
    formatActivity({ index: 3, state: 'ACTIVE', type: 'agent_response', text: 'reading src/app.js' }, key => key),
    'orchActivityStep 3 · agent_response · ACTIVE · reading src/app.js',
  )
  assert.equal(formatActivity(undefined, key => key), '')
  assert.equal(
    findingClipboardText({ severity: 'major', file: 'src/app.js', line: 12, problem: 'Null crash', fix: 'Add a guard' }),
    '[major] src/app.js:12 Null crash\nfix: Add a guard',
  )
  assert.equal(findingClipboardText(undefined), '')

  // A configured preflight prefixes the card text; the verdict must still be
  // found under it instead of being folded into the summary.
  const parsed = parseReviewText([
    '✓ npm test in 2.4s',
    '',
    'agy review: PASS with notes',
    'One nit.',
    '- [minor] typo (README.md:3)',
  ].join('\n'))
  assert.equal(parsed.verdictKind, 'notes')
  assert.equal(parsed.summary, 'One nit.')
  assert.equal(parsed.findings[0].problem, 'typo (README.md:3)')
})

test('the panel renders the live activity line and manual controls when actions are wired', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const ctx = makeCtxWithSidebar({ registered, tabs: [] })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)

  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  const snapshot = {
    sessionId: 'session-live',
    active: true,
    live: {
      status: 'running',
      tier: 'review',
      activity: { index: 4, state: 'ACTIVE', type: 'tool_call', text: 'running pnpm test' },
    },
    conversation: { turns: 7, maxTurns: 12 },
    seats: [],
    steps: [],
    calls: [{ id: 'c1', tier: 'review', mode: 'review', state: 'running', startedAt: 1 }],
    reviewHistory: [{ verdict: 'fail', summary: 'still broken', findings: [{ severity: 'major', problem: 'Null crash', file: 'src/app.js', line: 12 }], round: 3 }],
    gate: {
      state: 'stalled',
      dirty: 1,
      cwds: ['/repo'],
      epoch: 2,
      rounds: 3,
      maxRounds: 3,
      stalled: true,
      reviewing: 0,
      unresolved: [{ severity: 'major', problem: 'Null crash' }],
      requireReview: true,
    },
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  }
  const out = { classes: [], texts: [] }
  renderTree(body.component.preview(snapshot, { onAction: () => {} }), out)

  assert.ok(out.classes.includes('agy-orch-activity'), 'live activity must render')
  assert.ok(out.classes.includes('agy-orch-controls'), 'manual controls must render')
  assert.ok(out.classes.includes('agy-orch-control'), 'a control button must render')
  assert.ok(out.classes.includes('agy-orch-copy'), 'a finding must offer a copy action')
  for (const label of ['orchInterrupt', 'orchResetConversation', 'orchAcceptStalled', 'orchResetRounds']) {
    assert.ok(out.texts.includes(label), `${label} must be rendered`)
  }
  assert.match(out.texts.join(' '), /orchConversation 7\/12/)
  assert.match(out.texts.join(' '), /orchActivityStep 4 · tool_call · ACTIVE · running pnpm test/)

  // Without an action callback the buttons are omitted rather than rendered dead.
  const preview = { classes: [], texts: [] }
  renderTree(body.component.preview(snapshot), preview)
  assert.ok(!preview.classes.includes('agy-orch-controls'))
})

test('the plugin page exposes the preflight command and its timeout', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const form = {
    getSnapshot: () => ({ value: { planModel: 'gemini-4-hydrogen', defaultAllowSubagents: true }, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  const ctx = {
    effect(fn) { fn(); return () => {} },
    inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get: () => undefined,
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => form },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  const entry = registered.find(item => item.name === 'plugins.bundle.config')
  assert.ok(entry, 'the settings card must be registered')
  const out = { classes: [], texts: [] }
  renderTree(entry.component({}), out)
  for (const label of ['preflightTitle', 'preflightCommand', 'preflightTimeout', 'preflightNote']) {
    assert.ok(out.texts.includes(label), `${label} must appear on the plugin page`)
  }
})

test('an accepted gate renders the reason the user recorded', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const ctx = makeCtxWithSidebar({ registered, tabs: [] })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)
  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')

  const snapshot = {
    sessionId: 'session-accepted',
    active: true,
    seats: [],
    steps: [],
    calls: [],
    reviewHistory: [],
    gate: {
      state: 'accepted',
      dirty: 0,
      cwds: [],
      epoch: 3,
      rounds: 0,
      maxRounds: 3,
      stalled: false,
      reviewing: 0,
      unresolved: [],
      accepted: { at: 1_000, reason: 'shipping the rest later' },
      requireReview: true,
    },
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  }
  const out = { classes: [], texts: [] }
  renderTree(body.component.preview(snapshot), out)
  assert.ok(out.texts.includes('orchGateAccepted'))
  assert.match(out.texts.join(' '), /orchGateAccepted: shipping the rest later/)
})

test('orchestration polling sends the revision and keeps the panel on a 304', async () => {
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
  const calls = []
  const queue = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (!String(url).includes('/orchestration')) {
      return { status: 200, ok: true, headers: { get: () => 'application/json' }, json: async () => ({ active: true }) }
    }
    calls.push({ url: String(url), options })
    const answer = queue.shift()
    if (answer === undefined) throw new Error('unexpected poll')
    return answer()
  }
  const jsonResponse = (snapshot) => ({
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
        if (name === 'sidebarRightTabs') return { register: () => () => {} }
        if (name === 'sidebarRight') return { openTab() {}, openTabIn() {} }
        return undefined
      },
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const Body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')?.component
    const render = () => {
      shim.begin()
      const element = Body({ sessionId: 's-304', visible: true, tab: {} })
      return element.type({ ...element.props })
    }
    const snapshot = {
      sessionId: 's-304',
      active: true,
      revision: '1-r1',
      seats: [{ tier: 'plan', model: 'm', effort: 'high' }],
      steps: [],
      calls: [],
      reviewHistory: [],
      budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
      derived: { calls: false, reviews: false, plan: false, gate: false },
      updatedAt: 1,
    }

    queue.push(() => jsonResponse(snapshot))
    render()
    for (let i = 0; i < 6; i += 1) await tick()
    const shown = render()
    assert.ok(collectTexts(shown).includes('orchSeats'))

    // Ask again: the hook must carry the last revision, and a 304 must leave the
    // rendered snapshot in place instead of blanking the panel.
    const fire = () => { render(); for (const fn of [...documentState.listeners]) fn() }
    // Queue the 304 before the poll starts: the fetch handler shifts it
    // synchronously, and an empty queue would look like a failed request.
    queue.push(() => ({ status: 304, ok: false, headers: { get: () => 'application/json' } }))
    documentState.visibilityState = 'hidden'
    fire()
    documentState.visibilityState = 'visible'
    fire()
    await new Promise(resolve => setTimeout(resolve, 25))
    assert.ok(calls.length >= 2, 'the panel must poll again')
    assert.match(calls[1].url, /sinceRev=1-r1/)
    for (let i = 0; i < 6; i += 1) await tick()
    const after304 = collectTexts(render())
    assert.ok(after304.includes('orchSeats'), 'a 304 must keep the previous snapshot on screen')
    assert.ok(!after304.includes('orchUnavailable'))
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('preset labels are localized, and the settings card exposes the policy fields', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const form = {
    getSnapshot: () => ({ value: { planModel: 'p', defaultAllowSubagents: true }, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  const ctx = {
    effect(fn) { fn(); return () => {} },
    inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get: () => undefined,
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => form },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  const { presetLabel } = bundle.internals
  assert.equal(presetLabel('frugal', key => key), 'presetFrugal')
  assert.equal(presetLabel('strict', key => key), 'presetStrict')
  assert.equal(presetLabel('unknown', key => key), 'unknown')

  const entry = registered.find(item => item.name === 'plugins.bundle.config')
  const out = { classes: [], texts: [] }
  renderTree(entry.component({}), out)
  for (const label of ['strategyTitle', 'repoConfigAllow', 'cliDisableSlash', 'adaptiveReview', 'softCallLimit', 'softTokenLimit']) {
    assert.ok(out.texts.includes(label), `${label} must appear in the settings card`)
  }

  // Schema defaults decide the initial control state: an unset boolean must not
  // render as "checked" when its default is false, and a numeric default of 30
  // must not display as 0.
  const inputs = []
  const walk = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
    if (typeof node.type === 'string' && node.type === 'input') inputs.push(node)
    walk(node.children)
  }
  walk(entry.component({}))
  const byId = id => inputs.find(input => input.props?.id === id)
  assert.equal(byId('agy-policy-allowRepoPreflight').props.checked, false)
  assert.equal(byId('agy-policy-allowRepoConfig').props.checked, true)
  assert.equal(byId('agy-policy-adaptiveMaxLines').props.value, '30')
})

test('the panel renders plan versions, finding evolution and a soft budget warning', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const ctx = makeCtxWithSidebar({ registered, tabs: [] })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)
  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')

  const snapshot = {
    sessionId: 'session-evolution',
    active: true,
    seats: [],
    steps: [],
    calls: [{ id: 'c1', tier: 'review', mode: 'review', state: 'done', downgraded: true, route: 'consult' }],
    plan: { version: 2, text: 'Plan v2' },
    planHistory: [{ version: 1, text: 'Plan v1' }, { version: 2, text: 'Plan v2' }],
    reviewHistory: [{
      cycle: 1,
      round: 2,
      verdict: 'fail',
      summary: 'still broken',
      adaptive: { reason: 'docs-only', tier: 'consult' },
      findings: [
        { severity: 'major', problem: 'Old crash', file: 'src/a.js', evolution: 'persisted' },
        { severity: 'major', problem: 'New crash', file: 'src/b.js', evolution: 'new' },
      ],
      resolvedFindings: [{ severity: 'minor', problem: 'Typo', file: 'README.md' }],
    }],
    gate: { state: 'fail', dirty: 1, cwds: ['/repo'], epoch: 1, rounds: 1, stalled: false, reviewing: 0, unresolved: [], requireReview: true },
    usage: { calls: 3, input: 1000, output: 100, cached: 500, thinking: 0 },
    costGuard: { exceeded: true, calls: { used: 3, limit: 2 } },
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  }
  const out = { classes: [], texts: [] }
  renderTree(body.component.preview(snapshot), out)
  const text = out.texts.join(' ')
  assert.ok(out.classes.includes('agy-orch-plan-trail'), 'plan version chips must render')
  assert.ok(out.texts.includes('v1') && out.texts.includes('v2'))
  assert.ok(out.texts.includes('orchFindingPersisted') && out.texts.includes('orchFindingNew'))
  assert.match(text, /orchResolved \(1\)/)
  assert.match(text, /orchReviewCycle|orchReviewCycleShort/)
  assert.match(text, /reviewAdaptive · docs-only/)
  assert.match(text, /costGuardWarn: 3\/2 calls/)
  assert.ok(out.classes.includes('agy-orch-evolution'))
})

test('the plugin page applies a scene in one atomic config write (V1-UX-01)', async () => {
  // One click must reach POST /config once with the whole `tiers` object — the
  // same payload the quick dialog uses — instead of up to nine `form.set`
  // calls, each of which re-composed the profile.
  const { definition, customRequire, shim } = loadBundleWithHooks()
  const registered = []
  const posts = []
  const formWrites = []
  const configPayload = {
    ok: true,
    active: true,
    writable: true,
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 }, behavior: {} },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null },
    effective: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 }, behavior: {} },
    // No `presets`: the page must fall back to its own copy.
    stats: { today: { calls: 2, input: 1500, output: 60, cached: 500, thinking: 300, cacheHitPct: 25 }, week: { calls: 2, input: 1500, output: 60, cached: 500, thinking: 300, cacheHitPct: 25 } },
  }
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    posts.push({ url: String(url), body: options.body === undefined ? undefined : JSON.parse(options.body) })
    return { status: 200, ok: true, headers: { get: () => 'application/json' }, json: async () => configPayload }
  }
  const form = {
    getSnapshot: () => ({ value: { planModel: 'gemini-4-hydrogen', adaptiveReview: false }, writable: true }),
    subscribe: () => () => {},
    set: async (field, next) => { formWrites.push({ field, next }) },
  }
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => form },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const entry = registered.find(item => item.name === 'plugins.bundle.config')
    assert.ok(entry)

    // Find the "strict" scene button and click it.
    shim.begin()
    let tree = entry.component({})
    // Let the initial config read settle so `remote` carries the stats.
    for (let i = 0; i < 4; i += 1) await new Promise(resolve => setImmediate(resolve))
    const findButton = (root, label) => {
      let found
      const walk = (node) => {
        if (found !== undefined || node === null || node === undefined || typeof node !== 'object') return
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
        if (node.props?.type === 'button' && Array.isArray(node.children) && node.children.includes(label)) found = node
        walk(node.children)
      }
      walk(root)
      return found
    }
    const strict = findButton(tree, 'presetStrict')
    assert.ok(strict, 'the built-in scene list must render without a serverside presets field')
    strict.props.onClick()
    for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve))

    const configPosts = posts.filter(call => call.url.includes('/api/agy-mode/config') && call.body !== undefined)
    assert.equal(configPosts.length, 1, `a scene must write once, got ${configPosts.length}`)
    assert.equal(configPosts[0].body.scope, 'global')
    assert.deepEqual(configPosts[0].body.tiers, {
      plan: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
      consult: { model: 'gemini-4-hydrogen', effort: 'medium' },
      review: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
    })
    // A scene chooses models only; re-enabling a tier the user switched off
    // would be the old behaviour this fix removed.
    assert.equal('enabled' in configPosts[0].body.tiers.plan, false)
    assert.deepEqual(formWrites, [], 'the scene must not write nine form fields')

    // The usage block renders thinking and can be refreshed on demand.
    shim.begin()
    tree = entry.component({})
    const texts = []
    const collect = (node) => {
      if (node === null || node === undefined || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(collect); return }
      if (typeof node.type === 'function') { collect(node.type({ ...node.props })); return }
      for (const child of node.children ?? []) {
        if (typeof child === 'string' || typeof child === 'number') texts.push(String(child))
        else collect(child)
      }
    }
    collect(tree)
    const joined = texts.join(' ')
    assert.match(joined, /300 statsThinking/, 'thinking tokens must be shown in the usage block')
    const refresh = findButton(tree, 'statsRefresh')
    assert.ok(refresh, 'the usage block needs a manual refresh')
    // Count only the GETs, and change what the route will answer: the assertion
    // is that the click issues a NEW read and the block re-renders the new
    // numbers, not merely that some request ever happened.
    const gets = () => posts.filter(call => call.url.includes('/api/agy-mode/config') && call.body === undefined)
    const before = gets().length
    configPayload.stats = {
      today: { calls: 9, input: 9000, output: 90, cached: 1000, thinking: 700, cacheHitPct: 10 },
      week: { calls: 9, input: 9000, output: 90, cached: 1000, thinking: 700, cacheHitPct: 10 },
    }
    shim.begin()
    refresh.props.onClick()
    for (let i = 0; i < 8; i += 1) await new Promise(resolve => setImmediate(resolve))
    assert.ok(gets().length > before, 'clicking refresh must issue a new config read')
    shim.begin()
    tree = entry.component({})
    const refreshed = []
    const collect2 = (node) => {
      if (node === null || node === undefined || typeof node !== 'object') return
      if (Array.isArray(node)) { node.forEach(collect2); return }
      if (typeof node.type === 'function') { collect2(node.type({ ...node.props })); return }
      for (const child of node.children ?? []) {
        if (typeof child === 'string' || typeof child === 'number') refreshed.push(String(child))
        else collect2(child)
      }
    }
    collect2(tree)
    assert.match(refreshed.join(' '), /9 statsCalls/, 'the refreshed usage block must show the new call count')
    assert.match(refreshed.join(' '), /700 statsThinking/, 'the refreshed usage block must show the new thinking tokens')
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('the built-in scene presets match the server copy exactly', () => {
  const { definition, seedRequire } = loadBundle()
  const bundle = definition.factory(seedRequire, { get: () => undefined })
  assert.deepEqual(bundle.internals.SCENE_PRESETS, SCENE_PRESETS)
})

test('QA-04: the generated client block comparison tolerates a CRLF checkout (Windows)', () => {
  const source = readFileSync(new URL('../review-parser.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  const lf = renderSharedBlock(source)
  assert.equal(renderSharedBlock(source.replace(/\n/g, '\r\n')), lf)
  const crlfClient = `/* @shared-generated:start */\r\n${lf.replace(/\n/g, '\r\n')}\r\n/* @shared-generated:end */`
  assert.equal(clientSharedBlock(crlfClient), lf)
  const lfClient = `/* @shared-generated:start */\n${lf}\n/* @shared-generated:end */`
  assert.equal(clientSharedBlock(lfClient), lf)
})

test('UX-07: doctorLines renders the capability matrix, server state and safety posture with aligned zh/en keys', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const tabs = []
  const dictionaries = {}
  const ctx = makeCtxWithSidebar({ registered, tabs })
  ctx.locale = {
    register: (_ns, dicts) => { Object.assign(dictionaries, dicts) },
    bind: () => (key => dictionaries.zh?.[key] ?? key),
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  assert.ok(dictionaries.zh && dictionaries.en)
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort(), 'zh and en dictionaries must stay aligned')

  const report = {
    ok: true,
    flags: { stdin: true, streamJson: true, jsonSchema: true, disableSlashCommands: true, addDir: true },
    capabilities: { sandbox: true, settings: true, server: true, agent: false, streamJsonInput: true, usage: true, conversations: false },
    safety: { readOnlyMode: true, sandbox: false, turbo: true, permissionDeny: false, sharedServer: false, customReadOnlyAgent: false },
    server: { supported: true, active: false, status: 'inactive', message: 'Status: inactive' },
    auth: { status: 'ok', modelCount: 5 },
    exposedTools: { toolsCount: 12 },
  }
  const zh = bundle.internals.doctorLines(report, key => dictionaries.zh?.[key] ?? key).join('\n')
  assert.match(zh, /能力矩阵:/)
  assert.match(zh, /✓ 终端沙箱（--sandbox）/)
  assert.match(zh, /✗ 自定义 Agent（--agent）/)
  assert.match(zh, /✓ 多轮流式输入（--input-format stream-json）/)
  assert.match(zh, /✗ 会话管理（agy conversations）/)
  assert.match(zh, /共享本地 server: 未运行 \(Status: inactive\)/)
  assert.match(zh, /安全与合规水位:/)
  assert.match(zh, /✓ 只读模式（--mode plan）: 已启用/)
  assert.match(zh, /⚠ 终端沙箱（--sandbox）: 未启用/)
  assert.match(zh, /⚠ Turbo（--dangerously-skip-permissions）: 已启用/)
  assert.match(zh, /⚠ 权限 deny 规则（--settings）: 未启用/)
  assert.match(zh, /• 显式附着共享本地 server（--server）: 未启用/)
  assert.match(zh, /⚠ 自定义只读 Agent（--agent）: 未启用/)
  const en = bundle.internals.doctorLines(report, key => dictionaries.en?.[key] ?? key).join('\n')
  assert.match(en, /Capability matrix:/)
  assert.match(en, /Safety & compliance posture:/)
  assert.match(en, /Shared local server: not running/)

  // A report from an older host (no capabilities / safety / server fields)
  // keeps rendering the original flags line instead of throwing or blanking.
  const legacy = bundle.internals.doctorLines({ flags: { stdin: true } }, key => dictionaries.zh?.[key] ?? key).join('\n')
  assert.match(legacy, /CLI 能力: stdin/)
  assert.ok(!legacy.includes('能力矩阵'))
})

test('one snapshot channel serves every surface of a session (V1-UX-02)', async () => {
  // The hub is the thing that used to be duplicated: each surface held its own
  // timer and its own `revision`. Assert the contract directly and against the
  // singleton the whole bundle uses, so a second poll cannot hide behind the
  // React hook shim.
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, seedRequire } = loadBundle()
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  const hub = bundle.internals.snapshotHub
  assert.ok(hub, 'the bundle must expose the shared channel hub it polls through')

  const polls = []
  const held = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = (url, options = {}) => {
    polls.push({ url: String(url), signal: options.signal })
    // Hold the request open so "does a second surface start its own poll?" is
    // observable while the first is still in flight.
    return new Promise((resolve, reject) => {
      options.signal?.addEventListener?.('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      })
      held.push(() => resolve({
        status: 200,
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => ({
          sessionId: 's-hub',
          active: true,
          revision: '7-r7',
          live: { status: 'running' },
          seats: [],
          steps: [],
          calls: [],
          reviewHistory: [],
          derived: { calls: false, reviews: false, plan: false, gate: false },
          updatedAt: 1,
        }),
      }))
    })
  }
  try {
    const seenA = []
    const seenB = []
    const detachA = hub.attach('s-hub', true, (data) => seenA.push(data))
    assert.equal(polls.length, 1, 'the first surface starts one poll')
    // A second surface joins the SAME channel while that request is in flight.
    const detachB = hub.attach('s-hub', true, (data) => seenB.push(data))
    assert.equal(polls.length, 1, 'joining a live channel must not start a second request')
    assert.equal(seenB.length, 1, 'the joiner receives the channel’s current data at once')

    // Let the held answer land: one payload reaches both surfaces.
    held.shift()()
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(seenB.at(-1)?.snapshot?.revision, '7-r7')
    assert.equal(seenA.at(-1)?.snapshot?.revision, '7-r7')

    // A manual control asks for one full reload, not one per surface.
    hub.refresh('s-hub')
    assert.equal(polls.length, 2, 'refresh must issue exactly one request for the channel')
    assert.equal(polls[1].url.includes('sinceRev'), false, 'a refresh clears the revision for a full payload')

    // Detaching one surface keeps the channel alive.
    detachA()
    for (let i = 0; i < 4; i += 1) await tick()
    hub.refresh('s-hub')
    assert.equal(polls.length, 3, 'a channel with one subscriber still polls')

    // The cached snapshot survives the last detach: a re-joining surface reads
    // it instead of blinking back to "loading".
    detachB()
    const cached = hub.peek('s-hub')
    assert.equal(cached?.snapshot?.revision, '7-r7', 'an idle channel keeps its snapshot')
    const seenC = []
    const detachC = hub.attach('s-hub', true, (data) => seenC.push(data))
    assert.equal(seenC[0]?.snapshot?.revision, '7-r7', 'a re-mount reads the cached snapshot first')
    detachC()
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('a running tool card can interrupt the call directly (V1-UX-02)', async () => {
  const { definition, customRequire, shim } = loadBundleWithHooks()
  const registered = []
  const actions = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/orchestration') && options.method === 'POST') {
      actions.push(JSON.parse(options.body))
      return { status: 200, ok: true, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) }
    }
    return {
      status: 200,
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ sessionId: 's-abort', active: true, seats: [], steps: [], calls: [], reviewHistory: [] }),
    }
  }
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const consult = registered.find(item => item.name === 'tool.call.toolview' && item.key === 'agy_consult')
    shim.begin()
    const card = consult.component({
      sessionId: 's-abort',
      block: { args: { text: () => undefined } },
      useDisclosure: () => ({ expanded: false, toggle: () => {} }),
    })
    const findButton = (root, label) => {
      let found
      const walk = (node) => {
        if (found !== undefined || node === null || node === undefined || typeof node !== 'object') return
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
        if (node.props?.type === 'button' && Array.isArray(node.children) && node.children.includes(label)) found = node
        walk(node.children)
      }
      walk(root)
      return found
    }
    const abort = findButton(card, 'toolAbort')
    assert.ok(abort, 'a running card must offer the interrupt control')
    assert.equal(abort.props.disabled, false)
    shim.begin()
    abort.props.onClick()
    for (let i = 0; i < 4; i += 1) await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(actions, [{ sessionId: 's-abort', action: 'interrupt' }])
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('the channel hub evicts idle leftovers without cancelling the session being opened (V1-UX-02)', async () => {
  // Two failure modes this pins:
  //  - a long-lived subscribed session at the front must not pin idle channels
  //    behind it out of the `MAX_CHANNELS` eviction scan;
  //  - the brand-new channel must not be evicted by its own insertion, which
  //    would hand `attach()` a cancelled, unmapped channel stuck on "loading".
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, seedRequire } = loadBundle()
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  const hub = bundle.internals.snapshotHub
  assert.ok(hub)

  const polls = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const sid = /sessionId=([^&]+)/.exec(String(url))?.[1] ?? 'unknown'
    polls.push(sid)
    return {
      status: 200,
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({
        sessionId: sid,
        active: true,
        revision: `1-${sid}`,
        live: { status: 'idle' },
        seats: [],
        steps: [],
        calls: [],
        reviewHistory: [],
        derived: { calls: false, reviews: false, plan: false, gate: false },
        updatedAt: 1,
      }),
    }
  }
  const detachers = []
  try {
    // An idle channel parked behind a subscribed one.
    detachers.push(hub.attach('s-a', true, () => {}))
    const parked = hub.attach('s-idle', true, () => {})
    parked()
    // Fill the map to the cap with subscribed sessions.
    for (const id of ['s-b', 's-c', 's-d', 's-e', 's-f', 's-g']) {
      detachers.push(hub.attach(id, true, () => {}))
    }
    for (let i = 0; i < 8; i += 1) await tick()
    // The next session needs room, so the idle one behind s-a is dropped...
    detachers.push(hub.attach('s-h', true, () => {}))
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(hub.peek('s-idle'), undefined, 'an idle channel behind an active head must be evicted')
    assert.ok(hub.peek('s-h'), 'the session being opened must survive its own insertion')

    // Now every open channel is subscribed: opening one more must not cancel it.
    const extra = []
    const extraDetach = hub.attach('s-extra', true, (data) => extra.push(data))
    detachers.push(extraDetach)
    for (let i = 0; i < 8; i += 1) await tick()
    assert.ok(hub.peek('s-extra'), 'a new channel must not self-evict when every open channel is in use')
    assert.equal(extra.at(-1)?.snapshot?.revision, '1-s-extra', 'its own response must land instead of being dropped')
    assert.ok(polls.includes('s-extra'), 'its poll must actually reach the route')
    // ...and it stays addressable, so a manual control can refresh it.
    const before = polls.length
    hub.refresh('s-extra')
    for (let i = 0; i < 4; i += 1) await tick()
    assert.ok(polls.length > before, 'the surviving channel must still be reachable for a refresh')
  } finally {
    for (const detach of detachers) detach()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('one helper names what the repo policy did, for the panel and the dialog (V1-UX-03)', () => {
  const { definition, seedRequire } = loadBundle()
  const bundle = definition.factory(seedRequire, makeCtxWithSidebar({ registered: [], tabs: [] }))
  const { repoPolicyLine } = bundle.internals
  const t = key => key

  const trusted = repoPolicyLine({
    status: 'trusted',
    present: true,
    trusted: true,
    provenance: 'clean',
    fields: ['rubric', 'ignoreGlobs'],
    ignoreGlobsCount: 2,
    ignoredPaths: 3,
    preflightActive: true,
  }, t)
  assert.equal(trusted.status, 'trusted')
  assert.match(trusted.text, /orchRepoPolicy/)
  assert.match(trusted.text, /orchRepoPolicyTrusted/)
  assert.match(trusted.text, /rubric, ignoreGlobs/)
  assert.match(trusted.text, /orchRepoPolicyIgnored/)
  assert.match(trusted.text, /orchRepoPolicyPreflight/)
  assert.equal(trusted.warning, undefined)

  const degraded = repoPolicyLine({
    status: 'degraded',
    present: true,
    provenance: 'changed-since-baseline',
    warnings: ['the file could not be proven unchanged'],
  }, t)
  assert.match(degraded.text, /changed-since-baseline/)
  assert.equal(degraded.warning, 'the file could not be proven unchanged')

  // Nothing to say for an absent file or a malformed summary; the panel must
  // stay quiet rather than show an empty "Repo policy" row on every task.
  assert.equal(repoPolicyLine({ status: 'absent' }, t), undefined)
  assert.equal(repoPolicyLine(undefined, t), undefined)
  assert.equal(repoPolicyLine(null, t), undefined)
  assert.equal(repoPolicyLine({ status: 'disabled' }, t).status, 'disabled')
})

test('the panel renders a trusted and a degraded repo policy inside the gate (V1-UX-03)', () => {
  const { definition, seedRequire } = loadBundle()
  const registered = []
  const tabs = []
  const ctx = makeCtxWithSidebar({ registered, tabs })
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)
  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')

  const snapshot = (repoPolicy) => ({
    sessionId: 'session-1',
    active: true,
    preset: 'agy',
    seats: [],
    gate: {
      state: 'dirty',
      dirty: 1,
      cwds: ['/repo'],
      epoch: 2,
      rounds: 1,
      maxRounds: 3,
      stalled: false,
      reviewing: 0,
      unresolved: [],
      requireReview: true,
    },
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
    repoPolicy,
    updatedAt: 1,
  })

  const trustedOut = { classes: [], texts: [] }
  renderTree(body.component.preview(snapshot({
    status: 'trusted',
    present: true,
    fields: ['rubric'],
    ignoredPaths: 2,
    preflightActive: true,
  })), trustedOut)
  assert.ok(trustedOut.classes.includes('agy-orch-repo-policy'))
  assert.match(trustedOut.texts.join(' '), /orchRepoPolicyTrusted/)
  assert.match(trustedOut.texts.join(' '), /orchRepoPolicyPreflight/)

  const degradedOut = { classes: [], texts: [] }
  renderTree(body.component.preview(snapshot({
    status: 'degraded',
    present: true,
    provenance: 'changed-since-baseline',
    warnings: ['the file could not be proven unchanged'],
  })), degradedOut)
  const text = degradedOut.texts.join(' ')
  assert.match(text, /orchRepoPolicyDegraded/)
  assert.match(text, /changed-since-baseline/)
  // The reason a policy was dropped is what makes the row actionable.
  assert.match(text, /could not be proven unchanged/)
  assert.ok(degradedOut.classes.includes('agy-orch-repo-policy-warn'))
})

test('the generated parser block in client.js matches review-parser.js (CHORE-01)', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.equal(
    clientSharedBlock(source),
    renderSharedBlock(),
    'client.js is out of date with review-parser.js; run `npm run sync:client`',
  )
})

test('the card parser and the panel parser agree on every verdict shape (CHORE-01)', () => {
  const { definition, seedRequire } = loadBundle()
  const bundle = definition.factory(seedRequire, makeCtxWithSidebar({ registered: [], tabs: [] }))
  const { parseReviewText } = bundle.internals
  const cases = [
    'agy review: PASS\nLooks good.\n\nscope: diff',
    'agy review: PASS with notes\nOne nit.\n- [minor] typo (README.md:3)',
    '✓ pnpm test in 1.1s\n\nagy review: FAIL — 1 blocking finding(s) remain (round 2)\nBad.\n- [major] Crash on open (src/app.js:12)',
  ]
  for (const raw of cases) {
    const card = parseReviewText(raw)
    const panel = parseReviewTextOnServer(raw)
    assert.equal(
      card.verdictKind,
      panel.verdict === 'pass' ? 'pass' : panel.verdict === 'pass_with_notes' ? 'notes' : 'fail',
      `verdict mismatch for ${JSON.stringify(raw.split('\n')[0])}`,
    )
    assert.equal(card.summary, panel.summary)
    assert.equal(card.findings.length, panel.findings.length)
    assert.equal(card.foot, panel.foot ?? '')
  }
  assert.equal(parseReviewText('not a review').verdictKind, 'unknown')
})

test('host preset headers and history detection keep the panel cross-mode readable (ARCH-06)', () => {
  const { definition, seedRequire } = loadBundle()
  const made = definition.factory(seedRequire, {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  })
  const { hostModeLabel, hostPresetLabel, snapshotHasHistory, activeSourceLabel } = made.internals
  assert.equal(hostPresetLabel('standard'), 'Standard')
  assert.equal(hostPresetLabel('ptc'), 'PTC')
  assert.equal(hostPresetLabel('cordis'), 'Creator')
  assert.equal(hostModeLabel('standard'), 'Standard + agy')
  assert.equal(hostModeLabel('ptc'), 'PTC + agy')
  assert.equal(hostModeLabel('minimal'), 'Minimal + agy')
  assert.equal(hostModeLabel(undefined), 'agy')
  assert.equal(snapshotHasHistory({ calls: [] }), false)
  assert.equal(snapshotHasHistory({ calls: [{ id: 'c1' }] }), true)
  assert.equal(snapshotHasHistory({ hasHistory: true }), true)
  assert.equal(snapshotHasHistory({ hasHistory: false, calls: [{ id: 'c1' }] }), false)
  assert.equal(activeSourceLabel('session', key => key), 'activeSourceSession')
  assert.equal(activeSourceLabel('legacy-preset', key => key), 'activeSourceLegacy')
  assert.equal(activeSourceLabel('preset-default', key => key), 'activeSourcePreset')
  assert.equal(activeSourceLabel('global-default', key => key), 'activeSourceGlobal')

  const registered = []
  const ctx = makeCtxWithSidebar({ registered, tabs: [] })
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  const body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')
  const base = {
    sessionId: 's-mode',
    seats: [],
    steps: [],
    calls: [{ id: 'c1', tier: 'plan', mode: 'plan', state: 'done', ms: 1000 }],
    reviewHistory: [],
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  }
  const active = { classes: [], texts: [] }
  renderTree(body.component.preview({ ...base, active: true, preset: 'standard', hasHistory: true }), active)
  assert.ok(active.texts.includes('Standard + agy'), 'panel header must name the host preset')
  assert.equal(active.texts.includes('orchInactiveHistory'), false)

  const historical = { classes: [], texts: [] }
  renderTree(body.component.preview({ ...base, active: false, preset: 'ptc', hasHistory: true }), historical)
  assert.ok(historical.texts.includes('PTC + agy'))
  assert.ok(historical.texts.includes('orchInactiveHistory'), 'off but with history stays readable')
})

test('the capsule is visible in every mode: inactive shows agy · off and enables the session on click (ARCH-06)', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, customRequire, shim } = loadBundleWithHooks()
  const registered = []
  const inactivePayload = {
    ok: true,
    active: false,
    activeSource: 'global-default',
    preset: 'standard',
    isBlank: true,
    rootId: 's-off',
    writable: true,
    defaults: {
      tiers: {},
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: {},
      activation: { enabledByDefault: false, defaultPresets: [] },
    },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null, activeOverride: null },
    effective: {
      tiers: {
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: [],
    catalogAt: '',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  }
  const activePayload = {
    ...inactivePayload,
    active: true,
    activeSource: 'session',
    session: { ...inactivePayload.session, activeOverride: true },
  }
  const savedBodies = []
  let current = inactivePayload
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/config') && options.method === 'POST') {
      savedBodies.push(JSON.parse(options.body))
      current = activePayload
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => current }
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => current }
  }
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const hero = registered.find(entry => entry.name === 'conversation.hero.options')
    const collect = () => {
      shim.begin()
      const out = { buttons: [], texts: [] }
      const walk = (node) => {
        if (node === null || node === undefined || typeof node !== 'object') {
          if (typeof node === 'string' || typeof node === 'number') out.texts.push(String(node))
          return
        }
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
        if (node.props?.type === 'button') out.buttons.push(node)
        if (typeof node.props?.className === 'string') out.texts.push(node.props.className)
        walk(node.children)
      }
      walk(hero.component({ sessionId: 's-off' }))
      return out
    }
    for (let i = 0; i < 5; i += 1) { await tick(); collect() }
    const before = collect()
    const offPill = before.buttons.find(button => String(button.props?.className).includes('agy-pill-off'))
    assert.ok(offPill, 'inactive capsule must render in the hero slot')
    assert.ok(before.texts.some(text => text.includes('pillOff')), 'the off capsule is a compact agy · off toggle')
    await offPill.props.onClick()
    assert.deepEqual(savedBodies, [{ sessionId: 's-off', scope: 'session', active: true }])
    for (let i = 0; i < 3; i += 1) { await tick(); collect() }
    const after = collect()
    assert.ok(after.buttons.some(button => String(button.props?.className).includes('agy-pill-on')), 'after enabling the capsule highlights')
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('/agy is available in every mode and its first option toggles session activation (ARCH-06)', async () => {
  const { definition, seedRequire } = loadBundle()
  const commands = []
  const savedBodies = []
  const inactivePayload = {
    ok: true,
    active: false,
    activeSource: 'global-default',
    preset: 'minimal',
    isBlank: false,
    rootId: 's-cmd',
    writable: true,
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 }, behavior: {}, activation: { enabledByDefault: false, defaultPresets: [] } },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null, activeOverride: null },
    effective: {
      tiers: {
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: ['m-plan'],
    catalogAt: '',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    presets: [],
  }
  const activePayload = { ...inactivePayload, active: true, activeSource: 'session', session: { ...inactivePayload.session, activeOverride: true } }
  let current = inactivePayload
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/config') && options.method === 'POST') {
      savedBodies.push(JSON.parse(options.body))
      current = activePayload
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => current }
    }
    if (String(url).includes('/doctor')) {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) }
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => current }
  }
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject(services, fn) {
        if (services.includes('commandUi')) {
          fn({
            get: name => (name === 'commandUi' ? { register: cmd => { commands.push(cmd); return () => {} } } : undefined),
            effect: f => f(),
          })
        }
      },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: () => () => {} },
    }
    const bundle = definition.factory(seedRequire, ctx)
    bundle.apply(ctx)
    assert.equal(commands.length, 1)
    const cmd = commands[0]
    assert.equal(cmd.available({ sessionId: 's-cmd' }), true, '/agy must be available outside the old preset')
    const rows = await cmd.ui.options({ sessionId: 's-cmd' })
    assert.equal(rows[0].id, '__toggle_active__')
    assert.equal(rows[0].label, 'cmdToggleActiveOff')
    assert.equal(rows.some(row => row.id === '__open_panel__'), false, 'inactive mode hides the panel entry')
    assert.equal(rows.some(row => row.id === '__toggle_subagents__'), false, 'inactive mode hides active-only controls')
    await cmd.ui.onSelect(rows[0], { sessionId: 's-cmd' })
    assert.deepEqual(savedBodies, [{ sessionId: 's-cmd', scope: 'session', active: true }])

    const afterRows = await cmd.ui.options({ sessionId: 's-cmd' })
    assert.equal(afterRows[0].label, 'cmdToggleActiveOn')
    assert.equal(afterRows.some(row => row.id === '__toggle_subagents__'), true)
    assert.equal(afterRows.some(row => row.id === 'plan:m-plan'), true)
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('the plugin page exposes the cross-mode activation defaults and writes them via the form (ARCH-06)', async () => {
  const { definition, customRequire, shim } = loadBundleWithHooks()
  const registered = []
  const setCalls = []
  const form = {
    getSnapshot: () => ({ value: { enabledByDefault: false, defaultPresets: 'standard' }, writable: true }),
    subscribe: () => () => {},
    set: async (field, value) => { setCalls.push([field, value]) },
  }
  const prevFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) })
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => form },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const entry = registered.find(item => item.name === 'plugins.bundle.config')
    const collect = () => {
      shim.begin()
      const out = { texts: [], inputs: [] }
      const walk = (node) => {
        if (node === null || node === undefined || typeof node !== 'object') {
          if (typeof node === 'string' || typeof node === 'number') out.texts.push(String(node))
          return
        }
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
        if (node.props?.className !== undefined && typeof node.props.className === 'string') {
          if (node.props.className.includes('agy-activation-global')) out.inputs.push(node)
          if (node.props.className.includes('agy-textarea')) out.inputs.push(node)
        }
        walk(node.children)
      }
      walk(entry.component({}))
      return out
    }
    const first = collect()
    for (const label of ['activationTitle', 'activationGlobal', 'activationPresets']) {
      assert.ok(first.texts.includes(label), `${label} must appear on the plugin page`)
    }
    const checkbox = first.inputs.find(node => String(node.props.className).includes('agy-activation-global'))
    assert.ok(checkbox, 'global activation checkbox must render')
    assert.equal(checkbox.props.checked, false)
    await checkbox.props.onChange({ target: { checked: true } })
    assert.deepEqual(setCalls, [['enabledByDefault', true]])

    let textarea = first.inputs.find(node => String(node.props.className).includes('agy-textarea'))
    assert.ok(textarea, 'defaultPresets textarea must render')
    assert.equal(textarea.props.value, 'standard')
    textarea.props.onChange({ target: { value: 'standard\nptc' } })
    const second = collect()
    textarea = second.inputs.find(node => String(node.props.className).includes('agy-textarea'))
    await textarea.props.onBlur()
    assert.ok(setCalls.some(([field, value]) => field === 'defaultPresets' && value === 'standard\nptc'))
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('config store reloads a cached session after a global save invalidates it (ARCH-06)', async () => {
  const { definition, seedRequire } = loadBundle()
  const made = definition.factory(seedRequire, {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  })
  const store = made.internals.createConfigStore({})
  let gets = 0
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (_url, options = {}) => {
    if (options.method === 'POST') {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true, active: true }) }
    }
    gets += 1
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true, sessionId: 's1', active: true, nonce: gets }),
    }
  }
  try {
    const first = await store.load('s1')
    assert.equal(first.nonce, 1)
    assert.ok(store.peek('s1'))
    await store.save({ scope: 'global', active: true })
    assert.equal(store.peek('s1'), undefined, 'a global save drops other cached sessions')
    const second = await store.load('s1')
    assert.equal(second.nonce, 2)
    assert.ok(store.peek('s1'), 'the next load repopulates the cache the pill needs')
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('refreshing an idle snapshot channel drops its stale inactive snapshot (ARCH-06)', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, seedRequire } = loadBundle()
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  const hub = bundle.internals.snapshotHub
  assert.ok(hub)
  let active = false
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const sid = /sessionId=([^&]+)/.exec(String(url))?.[1] ?? 'unknown'
    return {
      status: 200,
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({
        sessionId: sid,
        active,
        revision: `${active ? 'a' : 'b'}-${Date.now()}`,
        live: { status: 'idle' },
        seats: [],
        steps: [],
        calls: [],
        reviewHistory: [],
        derived: { calls: false, reviews: false, plan: false, gate: false },
        updatedAt: 1,
      }),
    }
  }
  try {
    const first = []
    const detach = hub.attach('s-stale', true, data => first.push(data))
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(first.at(-1)?.snapshot?.active, false)
    detach()
    assert.equal(hub.peek('s-stale')?.snapshot?.active, false, 'the idle channel keeps its cached answer')

    active = true
    hub.refresh('s-stale')
    assert.equal(hub.peek('s-stale'), undefined,
      'refresh must drop an idle channel instead of keeping a stale snapshot')

    const second = []
    const detach2 = hub.attach('s-stale', true, data => second.push(data))
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(second.at(-1)?.snapshot?.active, true,
      'a reopened panel must load the fresh active snapshot')
    detach2()
    hub.refreshAll()
    assert.equal(hub.peek('s-stale'), undefined, 'refreshAll also drops idle channels')
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('config store ignores a superseded response when forced loads overlap (ARCH-06)', async () => {
  const { definition, seedRequire } = loadBundle()
  const made = definition.factory(seedRequire, {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  })
  const store = made.internals.createConfigStore({})
  const resolvers = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = () => new Promise(resolve => resolvers.push(resolve))
  try {
    const first = store.load('s-seq', true)
    const second = store.load('s-seq', true)
    assert.equal(resolvers.length, 2)
    const response = nonce => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ nonce }),
    })
    resolvers[1](response(2))
    await second
    resolvers[0](response(1))
    await first
    assert.equal(store.peek('s-seq').nonce, 2,
      'a late older response must not overwrite the newer cache')
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('a mounted capsule refetches itself after a global save clears its cache (ARCH-06)', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, customRequire, shim } = loadBundleWithHooks()
  const registered = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get: () => undefined,
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  const store = bundle.internals.configStore
  assert.ok(store)
  const hero = registered.find(entry => entry.name === 'conversation.hero.options')
  assert.ok(hero)
  const payload = {
    ok: true,
    active: true,
    activeSource: 'session',
    preset: 'standard',
    isBlank: false,
    rootId: 's-reload',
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
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: [],
    catalogAt: '',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  }
  let gets = 0
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/config') && options.method !== 'POST') gets += 1
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload }
  }
  const collect = () => {
    shim.begin()
    const out = { buttons: [], texts: [] }
    const walk = (node) => {
      if (node === null || node === undefined || typeof node !== 'object') {
        if (typeof node === 'string' || typeof node === 'number') out.texts.push(String(node))
        return
      }
      if (Array.isArray(node)) { node.forEach(walk); return }
      if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
      if (node.props?.type === 'button') out.buttons.push(node)
      if (typeof node.props?.className === 'string') out.texts.push(node.props.className)
      walk(node.children)
    }
    walk(hero.component({ sessionId: 's-reload' }))
    return out
  }
  try {
    await store.load('s-reload')
    assert.equal(gets, 1)
    await store.save({ scope: 'global', active: true })
    assert.equal(store.peek('s-reload'), undefined)

    collect()
    for (let i = 0; i < 6; i += 1) await tick()
    const after = collect()
    assert.equal(gets, 2, 'the mounted capsule must refetch its dropped cache entry')
    assert.ok(after.buttons.some(button => String(button.props?.className).includes('agy-pill-on')),
      'the capsule returns after the reload')
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('a stale inactive snapshot cannot auto-close a panel whose config says active (ARCH-06)', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, customRequire, shim } = loadBundleWithHooks()
  const registered = []
  const tabs = []
  const ctx = makeCtxWithSidebar({ registered, tabs })
  const bundle = definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  const store = bundle.internals.configStore
  const hub = bundle.internals.snapshotHub
  assert.ok(store && hub)
  const Body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')?.component
  assert.ok(Body)
  let snapshotActive = false
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).includes('/orchestration')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          sessionId: 's-stale',
          active: snapshotActive,
          revision: `${snapshotActive ? 'a' : 'b'}-1`,
          live: { status: 'idle' },
          seats: [],
          steps: [],
          calls: [],
          reviewHistory: [],
          derived: { calls: false, reviews: false, plan: false, gate: false },
          updatedAt: 1,
        }),
      }
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true, active: true }),
    }
  }
  try {
    await store.load('s-stale')
    assert.equal(store.peek('s-stale')?.active, true)
    // Prime an idle hub channel with the old inactive answer.
    const detach = hub.attach('s-stale', true, () => {})
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(hub.peek('s-stale')?.snapshot?.active, false)
    detach()

    snapshotActive = true
    let closes = 0
    const tab = { visible: true, actions: { close: () => { closes += 1 } } }
    const render = () => {
      shim.begin()
      const pageEl = Body({ sessionId: 's-stale', visible: true, tab })
      assert.equal(typeof pageEl.type, 'function')
      return pageEl.type({ ...pageEl.props })
    }
    render()
    for (let i = 0; i < 8; i += 1) await tick()
    const tree = render()
    assert.equal(closes, 0, 'a known-active config must veto the stale-snapshot auto-close')
    assert.equal(collectTexts(tree).includes('orchInactiveMode'), false)
    assert.equal(hub.peek('s-stale')?.snapshot?.active, true, 'the reopened panel refreshes to the live answer')
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('plugin form changes refresh cached configs and invalidate idle snapshots (ARCH-06)', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, seedRequire } = loadBundle()
  let formListener
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: {
      get: () => ({
        getSnapshot: () => ({}),
        subscribe: (listener) => { formListener = listener; return () => {} },
      }),
    },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  assert.equal(typeof formListener, 'function', 'apply must subscribe to the plugin form')
  const store = bundle.internals.configStore
  const hub = bundle.internals.snapshotHub
  let gets = 0
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).includes('/orchestration')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          sessionId: 's-form',
          active: false,
          revision: 'b-1',
          live: { status: 'idle' },
          seats: [],
          steps: [],
          calls: [],
          reviewHistory: [],
          derived: { calls: false, reviews: false, plan: false, gate: false },
          updatedAt: 1,
        }),
      }
    }
    gets += 1
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true, active: false, nonce: gets }),
    }
  }
  try {
    await store.load('s-form')
    assert.equal(gets, 1)
    const detach = hub.attach('s-form', true, () => {})
    for (let i = 0; i < 6; i += 1) await tick()
    detach()
    assert.ok(hub.peek('s-form'), 'the idle channel is cached')

    formListener()
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(gets, 2, 'a form change must refetch cached session configs')
    assert.equal(hub.peek('s-form'), undefined, 'a form change must drop idle snapshot channels')
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('the quick dialog can clear an explicit session activation override (ARCH-06)', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, customRequire, shim } = loadBundleWithHooks({
    document: { addEventListener() {}, removeEventListener() {} },
  })
  const registered = []
  const payload = {
    ok: true,
    active: true,
    activeSource: 'session',
    preset: 'standard',
    isBlank: false,
    rootId: 's-clear',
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
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: true },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: [],
    catalogAt: '',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  }
  const savedBodies = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/config') && options.method === 'POST') {
      savedBodies.push(JSON.parse(options.body))
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          ...payload,
          activeSource: 'global-default',
          session: { ...payload.session, activeOverride: null },
        }),
      }
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload }
  }
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const store = bundle.internals.configStore
    const hero = registered.find(entry => entry.name === 'conversation.hero.options')
    assert.ok(hero)
    const textOf = (node) => {
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) return node.map(textOf).join('')
      if (node !== null && typeof node === 'object') return (node.children ?? []).map(textOf).join('')
      return ''
    }
    const collect = () => {
      shim.begin()
      const out = { buttons: [] }
      const walk = (node) => {
        if (node === null || node === undefined || typeof node !== 'object') return
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
        if (node.props?.type === 'button') out.buttons.push(node)
        walk(node.children)
      }
      walk(hero.component({ sessionId: 's-clear' }))
      return out
    }

    await store.load('s-clear')
    collect() // mount the hero dialog host so openDialog can hand it the dialog
    store.openDialog('s-clear')
    let clear
    for (let i = 0; i < 8 && clear === undefined; i += 1) {
      await tick()
      clear = collect().buttons.find(button => textOf(button) === 'activeClearOverride')
    }
    assert.ok(clear, 'the dialog must offer the clear-override action')
    await clear.props.onClick()
    assert.deepEqual(savedBodies.at(-1), { sessionId: 's-clear', scope: 'session', clearActive: true })
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('V1.1.1-FIX-08: a failed snapshot poll recovers instead of sticking on an unreported 304', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, seedRequire, sandbox } = loadBundle()
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  const hub = bundle.internals.snapshotHub
  assert.ok(hub)

  // The bundle's `window` object is what `later()` prefers; giving it fake
  // timers lets the test drive the poll cadence without waiting six seconds.
  let nextId = 1
  const timers = new Map()
  sandbox.window.setTimeout = (fn, delay) => { const id = nextId++; timers.set(id, { fn, delay }); return id }
  sandbox.window.clearTimeout = (id) => { timers.delete(id) }
  const runTimers = () => {
    const pending = [...timers.values()]
    timers.clear()
    for (const timer of pending) timer.fn()
  }

  const payload = () => ({
    sessionId: 's-rec',
    active: true,
    revision: 'rev-1',
    live: { status: 'idle' },
    seats: [],
    steps: [],
    calls: [],
    reviewHistory: [],
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  })
  const urls = []
  let calls = 0
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    urls.push(String(url))
    calls += 1
    // 1: 200 with a revision. 2: a transient 500. 3: the server would answer
    // 304 to a conditional request (the old client sent `sinceRev` and stayed
    // unavailable forever); the fixed client asks unconditionally and gets 200.
    if (calls === 2) return { ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({}) }
    if (String(url).includes('sinceRev')) return { ok: true, status: 304, headers: { get: () => 'application/json' }, json: async () => ({}) }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload() }
  }
  try {
    const seen = []
    const detach = hub.attach('s-rec', true, (data) => seen.push(data))
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(urls.length, 1)
    assert.equal(seen.at(-1)?.snapshot?.active, true)
    assert.equal(seen.at(-1)?.unavailable, false)

    // Poll 2: the server fails; the panel shows the unavailable state.
    runTimers()
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(urls.length, 2)
    assert.ok(urls[1].includes('sinceRev=rev-1'), 'a healthy poll sends the conditional revision')
    assert.equal(seen.at(-1)?.unavailable, true)
    assert.equal(seen.at(-1)?.snapshot, null)

    // Poll 3: recovery. No stale revision may be sent, so the server answers 200.
    runTimers()
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(urls.length, 3)
    assert.equal(urls[2].includes('sinceRev'), false, 'the failure must drop the revision')
    assert.equal(seen.at(-1)?.unavailable, false, 'the panel must recover after 200 -> 500')
    assert.equal(seen.at(-1)?.snapshot?.active, true)
    detach()
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('V1.1.1-FIX-08: a forced config load aborts the superseded request and keeps the inflight slot', async () => {
  const { definition, seedRequire } = loadBundle()
  const made = definition.factory(seedRequire, {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  })
  const store = made.internals.createConfigStore({})
  const pending = []
  const prevFetch = globalThis.fetch
  globalThis.fetch = (_url, options = {}) => new Promise((resolve, reject) => {
    const entry = { resolve, signal: options.signal }
    pending.push(entry)
    options.signal?.addEventListener?.('abort', () => {
      const error = new Error('aborted')
      error.name = 'AbortError'
      reject(error)
    })
  })
  try {
    const first = store.load('s-abort', true)
    const second = store.load('s-abort', true)
    assert.equal(pending.length, 2)
    assert.equal(pending[0].signal?.aborted, true, 'the superseded request must be aborted')
    assert.equal(pending[1].signal?.aborted, false)

    // A plain load while the newer forced one is in flight joins that request
    // instead of starting a third one.
    const joined = store.load('s-abort', false)
    assert.equal(pending.length, 2)
    pending[1].resolve({ ok: true, status: 200, json: async () => ({ nonce: 2 }) })
    assert.deepEqual(await second, { nonce: 2 })
    await joined
    assert.equal(store.peek('s-abort').nonce, 2)
    // The aborted request settling later must not delete the newer slot or
    // overwrite the cache.
    await first
    assert.equal(store.peek('s-abort').nonce, 2)
    const cached = store.load('s-abort', false)
    assert.equal(pending.length, 2, 'the cache answers without another request')
    assert.equal((await cached).nonce, 2)
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('V1.1.1-FIX-08: the config cache is a bounded LRU that keeps the current session', async () => {
  const { definition, seedRequire } = loadBundle()
  const made = definition.factory(seedRequire, {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  })
  const store = made.internals.createConfigStore({})
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const sid = /sessionId=([^&]+)/.exec(String(url))?.[1] ?? 'global'
    return { ok: true, status: 200, json: async () => ({ sessionId: decodeURIComponent(sid), active: true }) }
  }
  try {
    for (let i = 0; i < 260; i += 1) await store.load(`s-${i}`)
    assert.ok(store.cacheSize() <= 200, `the cache must be bounded, got ${store.cacheSize()}`)
    assert.equal(store.peek('s-259')?.sessionId, 's-259', 'the newest session stays cached')
    assert.equal(store.peek('s-0'), undefined, 'the oldest entries are evicted')

    // Reading an old entry makes it recent: it survives the next insert while
    // its untouched neighbour is the one evicted.
    assert.equal(store.cacheSize(), 200)
    assert.ok(store.peek('s-60'), 'the oldest surviving entry is present before touching')
    await store.load('s-touch')
    assert.equal(store.cacheSize(), 200)
    assert.ok(store.peek('s-60'), 'the touched entry survives the next insert')
    assert.equal(store.peek('s-61'), undefined, 'the untouched neighbour was evicted')
    await store.load('s-touch-2')
    assert.ok(store.cacheSize() <= 200)
    assert.ok(store.peek('s-60'), 'the touched entry is still recent')
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('V1.1.1-FIX-08: a plugin-page scene write goes through configStore and notifies the capsule readers', async () => {
  const { definition, customRequire, shim } = loadBundleWithHooks()
  const registered = []
  const posts = []
  const configPayload = {
    ok: true,
    active: true,
    writable: true,
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 }, behavior: {} },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null },
    effective: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 }, behavior: {} },
  }
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    posts.push({ url: String(url), body: options.body === undefined ? undefined : JSON.parse(options.body) })
    return { status: 200, ok: true, headers: { get: () => 'application/json' }, json: async () => configPayload }
  }
  const form = {
    getSnapshot: () => ({ value: { planModel: 'gemini-4-hydrogen' }, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => form },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const store = bundle.internals.configStore
    // Warm the per-session cache a capsule / `/agy` would read.
    await store.load('s-cached')
    assert.ok(store.peek('s-cached'))
    let notified = 0
    const off = store.subscribe(() => { notified += 1 })
    const entry = registered.find(item => item.name === 'plugins.bundle.config')
    shim.begin()
    const tree = entry.component({})
    for (let i = 0; i < 4; i += 1) await new Promise(resolve => setImmediate(resolve))
    const findButton = (root, label) => {
      let found
      const walk = (node) => {
        if (found !== undefined || node === null || node === undefined || typeof node !== 'object') return
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
        if (node.props?.type === 'button' && Array.isArray(node.children) && node.children.includes(label)) found = node
        walk(node.children)
      }
      walk(root)
      return found
    }
    const strict = findButton(tree, 'presetStrict')
    assert.ok(strict)
    strict.props.onClick()
    for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve))
    assert.ok(notified > 0, 'the store must notify its subscribers after the scene write')
    assert.equal(store.peek('s-cached'), undefined, 'a global scene invalidates other cached sessions')
    assert.ok(store.peek(), 'the global config the capsule reads is updated in place')
    off()
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('V1.1.1-FIX-09: the shared scene payload carries only model and effort', () => {
  const { definition, seedRequire } = loadBundle()
  const bundle = definition.factory(seedRequire, { get: () => undefined })
  const payload = bundle.internals.sceneTierPayload({
    id: 'strict',
    tiers: {
      plan: { model: 'm1', effort: 'xhigh', enabled: true },
      consult: { model: 'm2' },
      review: { effort: 'high' },
      extra: { model: 'ignored' },
    },
  })
  assert.deepEqual(payload, {
    plan: { model: 'm1', effort: 'xhigh' },
    consult: { model: 'm2' },
    review: { effort: 'high' },
  })
  for (const tier of Object.values(payload)) {
    assert.equal('enabled' in tier, false, 'a scene must never carry an enabled flag')
  }
  assert.deepEqual(bundle.internals.sceneTierPayload(undefined), {})
  assert.deepEqual(bundle.internals.sceneTierPayload({ tiers: { plan: { model: 5, effort: null } } }), {})
})

test('V1.1.1-FIX-09: applying a scene from the quick dialog keeps a switched-off review tier off', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, customRequire, shim } = loadBundleWithHooks({
    document: { addEventListener() {}, removeEventListener() {} },
  })
  const registered = []
  const savedBodies = []
  const payload = {
    ok: true,
    active: true,
    activeSource: 'session',
    preset: 'standard',
    isBlank: false,
    rootId: 's-scene',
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
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: false },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: ['m-plan'],
    catalogAt: '',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    presets: [{
      id: 'strict',
      tiers: {
        plan: { model: 'm-plan', effort: 'xhigh' },
        consult: { model: 'm-plan', effort: 'medium' },
        review: { model: 'm-plan', effort: 'xhigh' },
      },
    }],
  }
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/config') && options.method === 'POST') {
      savedBodies.push(JSON.parse(options.body))
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload }
  }
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
    }
    const bundle = definition.factory(customRequire, ctx)
    bundle.apply(ctx)
    const store = bundle.internals.configStore
    const hero = registered.find(entry => entry.name === 'conversation.hero.options')
    assert.ok(hero)
    const textOf = (node) => {
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      if (Array.isArray(node)) return node.map(textOf).join('')
      if (node !== null && typeof node === 'object') return (node.children ?? []).map(textOf).join('')
      return ''
    }
    const collect = () => {
      shim.begin()
      const out = { buttons: [] }
      const walk = (node) => {
        if (node === null || node === undefined || typeof node !== 'object') return
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
        if (node.props?.type === 'button') out.buttons.push(node)
        walk(node.children)
      }
      walk(hero.component({ sessionId: 's-scene' }))
      return out
    }

    await store.load('s-scene')
    collect() // mount the dialog host so openDialog can find it
    store.openDialog('s-scene')
    let presetButton
    for (let i = 0; i < 8 && presetButton === undefined; i += 1) {
      await tick()
      presetButton = collect().buttons.find(button => textOf(button) === 'presetStrict')
    }
    assert.ok(presetButton, 'the dialog must render the scene buttons')
    presetButton.props.onClick()
    for (let i = 0; i < 4; i += 1) await tick()
    const save = collect().buttons.find(button => textOf(button) === 'quickSave')
    assert.ok(save, 'the dialog must offer Save')
    await save.props.onClick()
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(savedBodies.length, 1)
    const body = savedBodies[0]
    assert.equal(body.tiers.review.enabled, false, 'a scene must not re-enable the switched-off review tier')
    assert.equal(body.tiers.plan.enabled, true)
    assert.equal(body.tiers.review.model, 'm-plan', 'the scene still fills the model')
    assert.equal(body.tiers.review.effort, 'xhigh')
  } finally {
    shim.unmountAll()
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('V1.1.1-FIX-09: the /agy scene option sends no enabled flag', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const { definition, seedRequire } = loadBundle()
  const commands = []
  const savedBodies = []
  const payload = {
    ok: true,
    active: true,
    activeSource: 'session',
    isBlank: false,
    rootId: 's-cmd-scene',
    writable: true,
    defaults: { tiers: {}, delegation: { allow: true, maxChildren: 2, maxDepth: 1 }, behavior: {} },
    session: { hasRoutes: false, routes: null, hasBudget: false, budget: null, activeOverride: true },
    effective: {
      tiers: {
        plan: { model: 'm-plan', effort: 'high', enabled: true },
        consult: { model: 'm-consult', effort: 'low', enabled: true },
        review: { model: 'm-review', effort: 'high', enabled: false },
      },
      delegation: { allow: true, maxChildren: 2, maxDepth: 1 },
      behavior: { skipStartupQuestions: true, interruptOnUserMessage: true },
    },
    catalog: ['m-plan'],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    presets: [{
      id: 'strict',
      tiers: {
        plan: { model: 'm-plan', effort: 'xhigh' },
        consult: { model: 'm-plan', effort: 'medium' },
        review: { model: 'm-plan', effort: 'xhigh' },
      },
    }],
  }
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/config') && options.method === 'POST') {
      savedBodies.push(JSON.parse(options.body))
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload }
  }
  try {
    const ctx = {
      effect(fn) { fn(); return () => {} },
      inject(services, fn) {
        if (services.includes('commandUi')) {
          fn({
            get: name => (name === 'commandUi' ? { register: cmd => { commands.push(cmd); return () => {} } } : undefined),
            effect: f => f(),
          })
        }
      },
      get: () => undefined,
      locale: { register: () => {}, bind: () => (key => key) },
      configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
      slots: { inject: (_n, fn) => fn(), register: () => () => {} },
    }
    const bundle = definition.factory(seedRequire, ctx)
    bundle.apply(ctx)
    const cmd = commands[0]
    assert.ok(cmd)
    const rows = await cmd.ui.options({ sessionId: 's-cmd-scene' })
    const row = rows.find(entry => entry.id === 'preset:strict')
    assert.ok(row, 'the active /agy menu must list the scene')
    await cmd.ui.onSelect(row, { sessionId: 's-cmd-scene' })
    for (let i = 0; i < 4; i += 1) await tick()
    assert.equal(savedBodies.length, 1)
    const body = savedBodies[0]
    assert.equal(body.scope, 'session')
    for (const tier of ['plan', 'consult', 'review']) {
      assert.equal('enabled' in body.tiers[tier], false, `the /agy scene must not send enabled for ${tier}`)
    }
    assert.deepEqual(body.tiers.review, { model: 'm-plan', effort: 'xhigh' })
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('V1.1.1-FIX-08: refreshModels invalidates other cached sessions like a global write', async () => {
  const { definition, seedRequire } = loadBundle()
  const made = definition.factory(seedRequire, {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: () => () => {} },
  })
  const store = made.internals.createConfigStore({})
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url, options = {}) => {
    const sid = /sessionId=([^&]+)/.exec(String(url))?.[1] ?? 'global'
    return { ok: true, status: 200, json: async () => ({ sessionId: decodeURIComponent(sid), nonce: options.method === 'POST' ? 2 : 1 }) }
  }
  try {
    await store.load('s-a')
    await store.load('s-b')
    assert.ok(store.peek('s-a') && store.peek('s-b'))
    await store.save({ refreshModels: true })
    assert.equal(store.peek('s-a'), undefined, 'the refreshed catalog invalidates other cached sessions')
    assert.equal(store.peek('s-b'), undefined)
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('V1.1.1-FIX-05: the client parser marks a PARTIAL REVIEW text as partial, not a clean pass', () => {
  const { definition, seedRequire } = loadBundle()
  const bundle = definition.factory(seedRequire, { get: () => undefined })
  const parsed = bundle.internals.parseReviewText([
    'agy review: PASS',
    'ok',
    '',
    'PARTIAL REVIEW — not signed off: omitted 1 file(s): src/app.js',
  ].join('\n'))
  assert.equal(parsed.verdictKind, 'partial')
})

test('QA-01 fixes: primary button uses DSH foreground token and orchestration footer strips session- prefix', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const btnRule = source.match(/\.agy-btn-primary\{[^}]+\}/)?.[0] ?? ''
  assert.ok(btnRule.includes('--dsw-alias-label-primary-foreground'), 'primary button must not hardcode white-on-white text in dark mode')
  assert.ok(!/color:\s*#fff\s*[;}]/.test(btnRule))

  const { definition, seedRequire } = loadBundle()
  const registered = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get(name) {
      if (name === 'sidebarRightTabs') return { register: () => () => {} }
      if (name === 'sidebarRight') return { openTab() {}, openTabIn() {} }
      return undefined
    },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = definition.factory(seedRequire, ctx)
  bundle.apply(ctx)
  const Body = registered.find(entry => entry.name === 'sidebar.right.pane.tab')?.component
  const tree = Body.preview({
    sessionId: 'session-62cb3c37-c244-4cd8-bdb0-aadaeb98f578',
    active: true,
    seats: [],
    steps: [],
    calls: [],
    reviewHistory: [],
    budget: { allow: true, maxChildren: 2, maxDepth: 1, source: 'default' },
    derived: { calls: false, reviews: false, plan: false, gate: false },
  })
  const texts = collectTexts(tree)
  assert.ok(texts.includes('orchSession 62cb3c37'), `expected stripped short id in footer, got: ${JSON.stringify(texts)}`)
})
