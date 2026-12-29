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
function loadBundle({ strict = true, window: extraWindow } = {}) {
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
    window: { __ModuleLoader__: { load: (value) => { definition = value } }, ...(extraWindow ?? {}) },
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

test('UI-02: each tier has an inline searchable model picker that works from the keyboard and the mouse', async () => {
  const writes = []
  const state = {
    planModel: '',
    consultModel: 'm-consult',
    reviewModel: 'm-review',
    modelCatalog: 'm-plan\nm-consult\nm-extra',
    modelCatalogAt: '',
  }
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async (field, value) => { writes.push([field, value]); state[field] = value },
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form })
    try {
      let view = collectTree(render())
      const modelInputs = () => view.inputs.filter(n => String(n.props?.id ?? '').endsWith('-model'))
      assert.equal(modelInputs().length, 3, 'one combobox per tier')
      assert.equal(view.options.length, 0, 'the catalog list starts closed')
      const planInput = () => view.inputs.find(n => n.props?.id === 'agy-plan-model')

      // Focus opens the whole catalog; typing narrows it.
      planInput().props.onFocus()
      view = collectTree(render())
      assert.equal(view.options.length, 3, 'focusing the box opens every model in the catalog')
      assert.equal(view.options[0].props.role, 'option')
      assert.equal(planInput().props.role, 'combobox')
      assert.equal(planInput().props['aria-expanded'], 'true')

      // ArrowDown activates the first option, Enter selects it with one write.
      planInput().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} })
      view = collectTree(render())
      assert.equal(view.options[0].props['data-active'], 'true')
      planInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
      await flush()
      assert.deepEqual(writes, [['planModel', 'm-plan']])
      view = collectTree(render())
      assert.equal(view.options.length, 0, 'a selection closes the list')

      // Choosing the already saved model again is a no-op.
      planInput().props.onFocus()
      view = collectTree(render())
      planInput().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} })
      view = collectTree(render())
      planInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
      await flush()
      assert.deepEqual(writes, [['planModel', 'm-plan']])

      // Typing filters; Enter on the active option picks the filtered model.
      planInput().props.onChange({ target: { value: 'extra' } })
      view = collectTree(render())
      assert.deepEqual(view.options.map(textOf), ['m-extra'])
      planInput().props.onKeyDown({ key: 'ArrowDown', preventDefault() {} })
      view = collectTree(render())
      planInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
      await flush()
      assert.deepEqual(writes.at(-1), ['planModel', 'm-extra'])

      // A click selects too; mousedown is cancelled so the box keeps focus.
      planInput().props.onFocus()
      view = collectTree(render())
      const consultOption = view.options.find(o => textOf(o) === 'm-consult')
      assert.ok(consultOption, 'every catalog model is offered')
      let prevented = false
      consultOption.props.onMouseDown({ preventDefault() { prevented = true } })
      assert.equal(prevented, true)
      consultOption.props.onClick()
      await flush()
      assert.deepEqual(writes.at(-1), ['planModel', 'm-consult'])

      // A typed id is still accepted as free text on Enter.
      view = collectTree(render())
      planInput().props.onChange({ target: { value: '  custom-model  ' } })
      view = collectTree(render())
      planInput().props.onKeyDown({ key: 'Enter', preventDefault() {} })
      await flush()
      assert.deepEqual(writes.at(-1), ['planModel', 'custom-model'])

      // Escape closes the list without writing.
      view = collectTree(render())
      const before = writes.length
      planInput().props.onFocus()
      view = collectTree(render())
      planInput().props.onKeyDown({ key: 'Escape', preventDefault() {} })
      view = collectTree(render())
      assert.equal(view.options.length, 0)
      assert.equal(writes.length, before)
      // Each tier keeps its own saved model; no focus-driven global highlight.
      assert.equal(view.inputs.find(n => n.props?.id === 'agy-consult-model').props.value, 'm-consult')
      assert.equal(view.inputs.find(n => n.props?.id === 'agy-review-model').props.value, 'm-review')
    } finally {
      shim.unmountAll()
    }
  })
})

test('UI-02: the settings page is five collapsible groups and remembers its fold state', async () => {
  const storage = makeMemoryStorage()
  const form = {
    getSnapshot: () => ({ value: { planModel: 'p', defaultAllowSubagents: true }, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  await withFetchStub(jsonFetch({}), async () => {
    const first = mountSettings({ form, storage })
    try {
      let view = collectTree(first.render())
      const group = id => view.groups.find(g => g.props['data-group'] === id)
      assert.deepEqual(view.groups.map(g => g.props['data-group']), ['overview', 'models', 'behavior', 'review', 'diagnostics'])
      for (const title of ['groupOverview', 'groupModels', 'groupBehavior', 'groupReview', 'groupDiagnostics']) {
        assert.ok(view.texts.includes(title), `${title} must render as a group title`)
      }
      assert.equal(group('overview').props['data-open'], 'true')
      assert.equal(group('models').props['data-open'], 'true')
      assert.equal(group('behavior').props['data-open'], 'true')
      assert.equal(group('review').props['data-open'], 'false', 'review & safety starts folded')
      assert.equal(group('diagnostics').props['data-open'], 'false', 'diagnostics starts folded')
      // Folded bodies are not rendered at all.
      assert.equal(view.texts.includes('preflightTitle'), false)
      assert.equal(view.texts.includes('statsTitle'), false)
      // The overview carries activation source, check summary and today's usage.
      assert.ok(view.texts.includes('overviewActivation'))
      assert.ok(view.texts.includes('overviewDoctor'))
      assert.ok(view.texts.includes('overviewUsage'))

      // Toggling review open reveals its body and persists the choice.
      const toggle = id => view.buttons.find(b => b.props.className === 'agy-group-toggle' && textOf(b).includes(id))
      assert.equal(toggle('groupReview').props['aria-expanded'], 'false')
      toggle('groupReview').props.onClick()
      view = collectTree(first.render())
      assert.equal(group('review').props['data-open'], 'true')
      assert.ok(view.texts.includes('preflightTitle'))
      assert.deepEqual(JSON.parse(storage.getItem('dsh-agy-mode:settings-fold:v1')), { review: true })

      // Toggling diagnostics open adds the full check and usage detail.
      toggle('groupDiagnostics').props.onClick()
      view = collectTree(first.render())
      assert.equal(group('diagnostics').props['data-open'], 'true')
      assert.ok(view.texts.includes('doctorTitle'))
      assert.ok(view.texts.includes('statsTitle'))
    } finally {
      first.shim.unmountAll()
    }

    // A fresh mount (a page reload) restores both open groups from localStorage.
    const second = mountSettings({ form, storage })
    try {
      const view = collectTree(second.render())
      const open = id => view.groups.find(g => g.props['data-group'] === id).props['data-open']
      assert.equal(open('review'), 'true')
      assert.equal(open('diagnostics'), 'true')
      assert.equal(open('models'), 'true')
    } finally {
      second.shim.unmountAll()
    }
  })
})

test('UI-02: every existing config field is reachable in the new groups and keeps its form.set name', async () => {
  const writes = []
  const state = { planModel: '', consultModel: '', reviewModel: '', modelCatalog: 'm-a\nm-b', modelCatalogAt: '' }
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async (field, value) => { writes.push(field); state[field] = value },
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, storage: allGroupsOpen() })
    try {
      let view = collectTree(render())
      const byId = id => view.inputs.find(n => n.props?.id === id)
      const requiredIds = [
        'agy-plan-model', 'agy-consult-model', 'agy-review-model',
        'agy-plan-effort', 'agy-consult-effort', 'agy-review-effort',
        'agy-plan-enabled', 'agy-consult-enabled', 'agy-review-enabled',
        'agy-default-presets', 'agy-default-allow-subagents', 'agy-default-children', 'agy-default-depth',
        'agy-default-skip-startup', 'agy-default-interrupt',
        'agy-preflight-command', 'agy-preflight-timeout',
        'agy-policy-allowRepoConfig', 'agy-policy-allowRepoPreflight', 'agy-policy-disableSlashCommands',
        'agy-policy-passAllowedRootsToCli', 'agy-policy-allowedRoots', 'agy-policy-adaptiveReview',
        'agy-policy-adaptiveTinyCode', 'agy-policy-adaptiveMaxLines', 'agy-policy-adaptiveDocsMaxLines',
        'agy-policy-softCallLimit', 'agy-policy-softTokenLimit', 'agy-activation-global',
      ]
      for (const id of requiredIds) assert.ok(byId(id), `${id} must still be reachable`)
      for (const label of ['presetFrugal', 'presetBalanced', 'presetStrict', 'listModels', 'doctorRun', 'statsRefresh']) {
        assert.ok(view.texts.includes(label), `${label} action must still render`)
      }

      // Drive every field once through the UI and pin the exact form.set names.
      const rerender = () => { view = collectTree(render()); return view }
      const checkboxIds = [
        'agy-plan-enabled', 'agy-consult-enabled', 'agy-review-enabled',
        'agy-default-allow-subagents', 'agy-default-skip-startup', 'agy-default-interrupt',
        'agy-activation-global', 'agy-policy-allowRepoConfig', 'agy-policy-allowRepoPreflight',
        'agy-policy-disableSlashCommands', 'agy-policy-passAllowedRootsToCli',
        'agy-policy-adaptiveReview', 'agy-policy-adaptiveTinyCode',
      ]
      for (const id of checkboxIds) {
        const input = byId(id)
        assert.ok(input, `${id} checkbox must render`)
        assert.equal(input.props.type, 'checkbox', `${id} must be a checkbox`)
        input.props.onChange({ target: { checked: !input.props.checked } })
        await flush(2)
        rerender()
      }
      for (const id of ['agy-plan-effort', 'agy-consult-effort', 'agy-review-effort']) {
        byId(id).props.onChange({ target: { value: 'high' } })
        await flush(2)
        rerender()
      }
      for (const id of ['agy-plan-model', 'agy-consult-model', 'agy-review-model']) {
        byId(id).props.onChange({ target: { value: `custom-${id}` } })
        rerender()
        byId(id).props.onKeyDown({ key: 'Enter', preventDefault() {} })
        await flush(2)
        rerender()
      }
      for (const [id, value] of [['agy-default-presets', 'standard\nptc'], ['agy-preflight-command', ' npm test '], ['agy-policy-allowedRoots', '/tmp/extra']]) {
        byId(id).props.onChange({ target: { value } })
        rerender()
        byId(id).props.onBlur()
        await flush(2)
        rerender()
      }
      for (const [id, value] of [
        ['agy-default-children', '3'], ['agy-default-depth', '2'], ['agy-preflight-timeout', '181'],
        ['agy-policy-adaptiveMaxLines', '31'], ['agy-policy-adaptiveDocsMaxLines', '401'],
        ['agy-policy-softCallLimit', '1'], ['agy-policy-softTokenLimit', '1'],
      ]) {
        byId(id).props.onChange({ target: { value } })
        rerender()
        byId(id).props.onBlur()
        await flush(2)
        rerender()
      }

      const expected = [
        'planModel', 'consultModel', 'reviewModel',
        'planEffort', 'consultEffort', 'reviewEffort',
        'planEnabled', 'consultEnabled', 'reviewEnabled',
        'enabledByDefault', 'defaultPresets', 'defaultAllowSubagents', 'defaultMaxChildren', 'defaultMaxDepth',
        'skipStartupQuestions', 'interruptOnUserMessage',
        'preflightCommand', 'preflightTimeoutSeconds',
        'allowRepoConfig', 'allowRepoPreflight', 'disableSlashCommands', 'passAllowedRootsToCli',
        'allowedRoots', 'adaptiveReview', 'adaptiveTinyCode', 'adaptiveMaxLines', 'adaptiveDocsMaxLines',
        'softCallLimit', 'softTokenLimit',
      ].sort()
      assert.deepEqual([...new Set(writes)].sort(), expected, 'the settings page writes exactly the documented fields')
      assert.ok(writes.includes('preflightCommand'))
      assert.equal(state.preflightCommand, 'npm test', 'the preflight command is still stored trimmed')
    } finally {
      shim.unmountAll()
    }
  })
})

test('UI-02: a non-writable config is explained by a banner at the top and every field is disabled', async () => {
  const form = {
    getSnapshot: () => ({ value: { planModel: 'p' }, writable: false, reason: 'profile is read-only' }),
    subscribe: () => () => {},
    set: async () => { throw new Error('must not write a read-only config') },
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, storage: allGroupsOpen() })
    try {
      const view = collectTree(render())
      const banner = view.classes.find(c => c.includes('agy-readonly-banner'))
      assert.ok(banner !== undefined, 'the read-only reason renders as a top banner')
      assert.match(view.texts.join(' '), /readonly/)
      assert.match(view.texts.join(' '), /profile is read-only/)
      // The banner comes before the first group in document order.
      const bannerAt = view.order.indexOf('agy-readonly-banner')
      const firstGroupAt = view.order.indexOf('agy-group')
      assert.ok(bannerAt >= 0 && firstGroupAt > bannerAt, 'banner sits above the groups')
      for (const input of view.inputs) {
        assert.equal(input.props.disabled, true, `${input.props.id ?? input.props.className} must be disabled`)
      }
    } finally {
      shim.unmountAll()
    }
  })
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
    // Drop state left by one component tree before rendering another with
    // the same shim (e.g. the panel's extra tab state vs. the settings card).
    reset() {
      slots.length = 0
      effectDeps.length = 0
      cleanups.length = 0
      cursor = 0
    },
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

/** localStorage stand-in for the fold-state tests (UI-02). */
function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
    snapshot: () => Object.fromEntries(map),
  }
}

/** Flush a few microtask/macrotask turns so promise handlers settle. */
async function flush(turns = 6) {
  for (let i = 0; i < turns; i += 1) await new Promise(resolve => setImmediate(resolve))
}

/** Run a test body with a stubbed global fetch, restoring the previous one. */
async function withFetchStub(impl, body) {
  const previous = globalThis.fetch
  globalThis.fetch = impl
  try {
    return await body()
  } finally {
    if (previous === undefined) delete globalThis.fetch
    else globalThis.fetch = previous
  }
}

/** A fetch stub that answers every request with one JSON payload. */
function jsonFetch(payload, onRequest) {
  return async (url, options = {}) => {
    if (onRequest !== undefined) onRequest(String(url), options)
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => payload,
    }
  }
}

/**
 * Render a stubbed element tree, expanding function components and collecting
 * the pieces the UI-01..UI-04 tests assert on.
 */
function collectTree(node) {
  const out = {
    texts: [],
    classes: [],
    order: [],
    inputs: [],
    buttons: [],
    options: [],
    groups: [],
    metrics: [],
    doctorItems: [],
    statuses: [],
  }
  const walk = (n, bucket) => {
    if (n === null || n === undefined || n === false || n === true) return
    if (Array.isArray(n)) { n.forEach(child => walk(child, bucket)); return }
    if (typeof n === 'string' || typeof n === 'number') { out.texts.push(String(n)); return }
    if (typeof n !== 'object') return
    if (typeof n.type === 'function') { walk(n.type({ ...n.props }), bucket); return }
    const cls = typeof n.props?.className === 'string' ? n.props.className : ''
    if (cls) {
      out.classes.push(cls)
      out.order.push(cls.split(' ')[0])
      if (cls.split(' ').includes('agy-field-status')) out.statuses.push(n)
    }
    if (n.type === 'input' || n.type === 'textarea' || n.type === 'select') out.inputs.push(n)
    if (n.type === 'button') out.buttons.push(n)
    if (n.props?.role === 'option') out.options.push(n)
    if (n.props?.['data-group'] !== undefined && cls.split(' ').includes('agy-group')) out.groups.push(n)
    if (n.props?.['data-metric'] !== undefined) out.metrics.push({ node: n, metric: n.props['data-metric'], bucket: bucket ?? n.props['data-bucket'] })
    if (cls.split(' ').includes('agy-doctor-item')) out.doctorItems.push(n)
    walk(n.children, n.props?.['data-bucket'] ?? bucket)
  }
  walk(node, undefined)
  return out
}

/** All text under one stubbed node. */
function textOf(node) {
  const texts = []
  const walk = (n) => {
    if (n === null || n === undefined || n === false || n === true) return
    if (Array.isArray(n)) { n.forEach(walk); return }
    if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }
    if (typeof n !== 'object') return
    if (typeof n.type === 'function') { walk(n.type({ ...n.props })); return }
    walk(n.children)
  }
  walk(node)
  return texts.join(' ')
}

/** Mount the Plugins-page settings card with the stateful hooks shim. */
function mountSettings({ form, storage, windowExtras, documentExtras } = {}) {
  const extraWindow = { ...(windowExtras ?? {}) }
  if (storage !== undefined) extraWindow.localStorage = storage
  const { definition, customRequire, shim } = loadBundleWithHooks({ window: extraWindow, document: documentExtras })
  const registered = []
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
  const render = () => {
    shim.begin()
    return entry.component({})
  }
  return { bundle, registered, entry, render, shim }
}

/** Fold state that opens every group, for tests that inspect the folded ones. */
function allGroupsOpen() {
  return makeMemoryStorage({
    'dsh-agy-mode:settings-fold:v1': JSON.stringify({ overview: true, models: true, behavior: true, review: true, diagnostics: true }),
  })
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
      const cls = typeof node.props?.className === 'string' ? node.props.className : ''
      // The tablist also has onKeyDown; this test is about the call / step rows.
      if (typeof node.props?.onKeyDown === 'function' && (cls.includes('agy-orch-call-head') || cls.includes('agy-orch-step'))) {
        handlers.push(node.props.onKeyDown)
      }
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
  shim.reset()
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
  assert.match(css, /\.agy-orch-call-metrics\{[^}]*text-overflow:ellipsis;white-space:nowrap/, 'call metrics stay inline on the single call line')
  assert.match(css, /\.agy-orch-call-metric\[data-hit="true"\]\{color:var\(--agy-success-fg\)/, 'cache hits need their highlight rule')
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

    // v1.2.6: the pill opens the light popover first; its primary action opens
    // the dialog (state lives in the store closure). The config load is async
    // (useEffect -> fetch -> notify -> re-render), so let several turns land.
    for (let i = 0; i < 5; i += 1) {
      await new Promise(resolve => setImmediate(resolve))
      collect()
    }
    const before = collect()
    const pill = before.buttons.find(button => typeof button.props?.onClick === 'function' && String(button.props?.className ?? '').includes('agy-pill'))
    assert.ok(pill, `the hero pill must render, buttons=${before.buttons.length} toggles=${before.toggles.length}`)
    pill.props.onClick()
    const popover = collect()
    const openQuick = popover.buttons.find(button => String(button.props?.className ?? '').includes('agy-pill-action-primary'))
    assert.ok(openQuick, 'the pill popover must offer the full quick-config action')
    openQuick.props.onClick()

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

test('the plugin page exposes the preflight command and its timeout', async () => {
  const form = {
    getSnapshot: () => ({ value: { planModel: 'gemini-4-hydrogen', defaultAllowSubagents: true }, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, storage: allGroupsOpen() })
    try {
      const view = collectTree(render())
      for (const label of ['preflightTitle', 'preflightCommand', 'preflightTimeout', 'preflightNote']) {
        assert.ok(view.texts.includes(label), `${label} must appear on the plugin page`)
      }
      assert.ok(view.inputs.find(n => n.props?.id === 'agy-preflight-command'))
      assert.ok(view.inputs.find(n => n.props?.id === 'agy-preflight-timeout'))
    } finally {
      shim.unmountAll()
    }
  })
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

test('preset labels are localized, and the settings card exposes the policy fields', async () => {
  const form = {
    getSnapshot: () => ({ value: { planModel: 'p', defaultAllowSubagents: true }, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { bundle, shim, render } = mountSettings({ form, storage: allGroupsOpen() })
    try {
      const { presetLabel } = bundle.internals
      assert.equal(presetLabel('frugal', key => key), 'presetFrugal')
      assert.equal(presetLabel('strict', key => key), 'presetStrict')
      assert.equal(presetLabel('unknown', key => key), 'unknown')

      const view = collectTree(render())
      for (const label of ['strategyTitle', 'repoConfigAllow', 'cliDisableSlash', 'adaptiveReview', 'softCallLimit', 'softTokenLimit']) {
        assert.ok(view.texts.includes(label), `${label} must appear in the settings card`)
      }

      // Schema defaults decide the initial control state: an unset boolean must not
      // render as "checked" when its default is false, and a numeric default of 30
      // must not display as 0.
      const byId = id => view.inputs.find(n => n.props?.id === id)
      assert.equal(byId('agy-policy-allowRepoPreflight').props.checked, false)
      assert.equal(byId('agy-policy-allowRepoConfig').props.checked, true)
      assert.equal(byId('agy-policy-adaptiveMaxLines').props.value, '30')
    } finally {
      shim.unmountAll()
    }
  })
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
  const form = {
    getSnapshot: () => ({ value: { planModel: 'gemini-4-hydrogen', adaptiveReview: false }, writable: true }),
    subscribe: () => () => {},
    set: async (field, next) => { formWrites.push({ field, next }) },
  }
  await withFetchStub(async (url, options = {}) => {
    posts.push({ url: String(url), body: options.body === undefined ? undefined : JSON.parse(options.body) })
    return { status: 200, ok: true, headers: { get: () => 'application/json' }, json: async () => configPayload }
  }, async () => {
    const { shim, render } = mountSettings({ form, storage: allGroupsOpen() })
    try {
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

      // Find the "strict" scene button and click it.
      let tree = render()
      await flush(4)
      const strict = findButton(tree, 'presetStrict')
      assert.ok(strict, 'the built-in scene list must render without a serverside presets field')
      strict.props.onClick()
      await flush(6)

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

      // The usage block renders the metric grid (UI-04) and refreshes on demand.
      tree = render()
      let view = collectTree(tree)
      const metric = (name, bucket) => view.metrics.find(m => m.metric === name && m.bucket === bucket)
      assert.ok(metric('thinking', 'today'), 'today has a thinking metric')
      assert.ok(metric('thinking', 'week'), 'the week column has a thinking metric')
      assert.match(textOf(metric('thinking', 'today').node), /statsThinking/)
      assert.match(textOf(metric('thinking', 'today').node), /300/)
      assert.match(textOf(metric('calls', 'today').node), /statsCallsLabel/)
      assert.match(textOf(metric('calls', 'today').node), /2/)
      assert.match(textOf(metric('cache', 'today').node), /25%/)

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
      refresh.props.onClick()
      await flush(8)
      assert.ok(gets().length > before, 'clicking refresh must issue a new config read')
      tree = render()
      view = collectTree(tree)
      assert.match(textOf(view.metrics.find(m => m.metric === 'calls' && m.bucket === 'today').node), /9/)
      assert.match(textOf(view.metrics.find(m => m.metric === 'thinking' && m.bucket === 'today').node), /700/)
    } finally {
      shim.unmountAll()
    }
  })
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
    // UI-12: inactive mode keeps the gated rows visible with a reason instead
    // of silently dropping them, and selecting one is a no-op.
    const inactiveSubagents = rows.find(row => row.id === '__toggle_subagents__')
    assert.ok(inactiveSubagents, 'inactive mode keeps the subagent row with a reason')
    assert.ok(String(inactiveSubagents.detail ?? '').length > 0, 'the inactive row explains why it is unavailable')
    const inactivePlan = rows.find(row => row.id === 'plan:m-plan')
    assert.ok(inactivePlan, 'inactive mode still lists tier rows')
    assert.ok(String(inactivePlan.detail ?? '').length > 0)
    await cmd.ui.onSelect(inactiveSubagents, { sessionId: 's-cmd' })
    await cmd.ui.onSelect(inactivePlan, { sessionId: 's-cmd' })
    assert.deepEqual(savedBodies, [], 'selecting an unavailable row writes nothing')
    await cmd.ui.onSelect(rows[0], { sessionId: 's-cmd' })
    assert.deepEqual(savedBodies, [{ sessionId: 's-cmd', scope: 'session', active: true }])

    const afterRows = await cmd.ui.options({ sessionId: 's-cmd' })
    assert.equal(afterRows[0].label, 'cmdToggleActiveOn')
    assert.equal(afterRows.some(row => row.id === '__toggle_subagents__'), true)
    assert.equal(afterRows.some(row => row.id === 'plan:m-plan'), true)
    assert.ok(afterRows[0].group?.label !== undefined, 'rows are grouped (UI-12)')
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

test('QA-01 fixes: primary button uses the Deep Blue Whale brand tokens and orchestration footer strips session- prefix', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  // Deep Blue Whale: the self-contained token layer owns the palette, and the
  // primary button consumes the neutral host-aligned primary tokens.
  const tokenBlock = source.match(/:root\{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.match(tokenBlock, /--agy-on-brand:light-dark\(#ffffff,#0f1115\)/, 'primary foreground flips with the host light/dark action')
  assert.match(tokenBlock, /--agy-brand-fill:light-dark\(#0f1115,#f9fafb\)/, 'primary fill uses the host near-black / near-white action colour')
  const btnRule = source.match(/\.agy-btn-primary\{[^}]+\}/)?.[0] ?? ''
  assert.match(btnRule, /color:var\(--agy-on-brand\)/, 'primary button must not hardcode white-on-white text in dark mode')
  assert.match(btnRule, /background-color:var\(--agy-brand-fill\)/)
  assert.match(btnRule, /background-image:var\(--agy-gradient-brand\)/, 'primary button consumes the neutral primary gradient token')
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

// --- UI-01: tokenised stylesheet guards -----------------------------------

/** Extract GLOBAL_STYLE from client.js source (LF-normalised). */
function readGlobalStyle() {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n')
  const start = source.indexOf('const GLOBAL_STYLE = `')
  const bodyStart = start + 'const GLOBAL_STYLE = `'.length
  const end = source.indexOf('`\n', bodyStart)
  assert.ok(start >= 0 && end > bodyStart, 'GLOBAL_STYLE must be present')
  return source.slice(bodyStart, end)
}

function hexLuminance(hex) {
  const raw = hex.replace('#', '')
  const full = raw.length === 3 ? raw.split('').map(c => c + c).join('') : raw
  const [r, g, b] = [0, 2, 4].map(i => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(a, b) {
  const [hi, lo] = [hexLuminance(a), hexLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('UI-01: raw colours live only in the --agy-* token block and every rule consumes the tokens', () => {
  const css = readGlobalStyle()
  const tokenMatch = css.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)
  assert.ok(tokenMatch, 'the stylesheet opens with the token block')
  const tokenBlock = tokenMatch[1]
  const rest = css.slice(tokenMatch[0].length)
  assert.equal(css.includes('data-agy-theme'), false, 'no theme selector blocks remain')
  assert.deepEqual([...new Set(rest.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [])], [], 'no raw hex colours outside the token block')
  assert.equal(/rgba?\(/.test(rest), false, 'no raw rgb()/rgba() outside the token block')
  assert.deepEqual([...new Set(rest.match(/--dsw-alias-[a-z0-9-]+/g) ?? [])], [], 'host tokens are mapped only inside the token block')

  const defined = new Set([...tokenBlock.matchAll(/(--agy-[a-z0-9-]+)\s*:/g)].map(m => m[1]))
  for (const name of [
    '--agy-text-1', '--agy-text-2', '--agy-text-2-strong', '--agy-text-3',
    '--agy-bg-1', '--agy-bg-2', '--agy-bg-3', '--agy-bg-muted', '--agy-border-1', '--agy-border-2',
    '--agy-brand', '--agy-brand-fill', '--agy-on-brand',
    '--agy-success-fg', '--agy-success-bg', '--agy-warning-fg', '--agy-warning-bg',
    '--agy-danger-fg', '--agy-danger-bg', '--agy-radius-sm', '--agy-space-2', '--agy-fs-base', '--agy-focus-ring',
  ]) {
    assert.ok(defined.has(name), `${name} must be defined in the token block`)
  }
  const used = new Set([...rest.matchAll(/var\((--agy-[a-z0-9-]+)/g)].map(m => m[1]))
  assert.deepEqual([...used].filter(name => !defined.has(name)), [], 'every referenced --agy-* token is defined')

  // Component variants converge on one base plus size/colour modifiers.
  for (const selector of ['.agy-btn,', '.agy-btn-sm,', '.agy-btn-ghost,', '.agy-btn-danger{', '.agy-btn-primary{']) {
    assert.ok(css.includes(selector), `${selector} variant must exist`)
  }
  // Severity and verdict colour pairs are each declared once, shared by the
  // tool card and the orchestration panel.
  const severityRule = rest.match(/^\.agy-tool-sev-blocker[^\n]*\{[^\n]*\}/m)?.[0] ?? ''
  assert.match(severityRule, /\.agy-orch-sev\[data-sev="blocker"\]/)
  assert.match(severityRule, /--agy-danger-fg/)
  const verdictRule = rest.match(/^\.agy-tool-verdict-pass[^\n]*\{[^\n]*\}/m)?.[0] ?? ''
  assert.match(verdictRule, /\.agy-orch-verdict\[data-verdict="pass"\]/)
  assert.match(verdictRule, /--agy-success-fg/)
  // The dialog and the panel share one repo-policy rule and one pill rule.
  assert.match(rest, /\.agy-quick-repo-policy,\.agy-orch-repo-policy\{/)
  assert.match(rest, /\.agy-pill,\.agy-orch-pill\{/)
  // Hovering the capsule highlights it; only a disabled pill is dimmed (review round 1).
  const pillHover = rest.match(/^\.agy-pill:hover[^\n]*\{[^\n]*\}/m)?.[0] ?? ''
  assert.match(pillHover, /background:var\(--agy-bg-2\)/, 'hover highlights the capsule background')
  assert.equal(/^\.agy-pill:hover[^\n]*opacity/m.test(rest), false, 'hover never takes the disabled opacity')
  assert.match(rest, /^\.agy-pill:disabled\{[^}]*opacity:\.6[^}]*cursor:default\}/m)
  // The old per-component duplicates are gone.
  assert.equal(/^\.agy-orch-control\{/m.test(rest), false, '.agy-orch-control folds into the shared button base')
  assert.equal(/^\.agy-orch-copy\{[^}]*background/m.test(rest), false, '.agy-orch-copy takes its surface from the shared ghost variant')
})

test('UI-01: light and dark fallback pairs meet WCAG AA contrast', () => {
  const css = readGlobalStyle()
  const tokenBlock = css.match(/^\/\* ===== agy design tokens[\s\S]*?\n:root\{([\s\S]*?)\n\}/)?.[1] ?? ''
  const valueOf = (name) => {
    const m = tokenBlock.match(new RegExp(`${name}:([^;]+);`))
    assert.ok(m, `${name} must exist in the token block`)
    return m[1]
  }
  const pairOf = (name) => {
    const matches = [...valueOf(name).matchAll(/light-dark\(([^,()]+),([^()]+)\)/g)]
    assert.ok(matches.length > 0, `${name} needs a light-dark fallback pair`)
    const last = matches.at(-1)
    return [last[1].trim(), last[2].trim()]
  }
  const pairs = [
    ['--agy-text-1', '--agy-bg-1'], ['--agy-text-1', '--agy-bg-2'],
    ['--agy-text-2', '--agy-bg-1'], ['--agy-text-2', '--agy-bg-2'],
    ['--agy-text-3', '--agy-bg-1'], ['--agy-text-3', '--agy-bg-2'], ['--agy-text-3', '--agy-bg-muted'],
    ['--agy-success-fg', '--agy-success-bg'], ['--agy-warning-fg', '--agy-warning-bg'], ['--agy-danger-fg', '--agy-danger-bg'],
    ['--agy-success-fg', '--agy-bg-2'], ['--agy-warning-fg', '--agy-bg-2'], ['--agy-danger-fg', '--agy-bg-2'],
    ['--agy-brand', '--agy-bg-1'], ['--agy-brand', '--agy-bg-2'],
  ]
  for (const [fg, bg] of pairs) {
    const [fgLight, fgDark] = pairOf(fg)
    const [bgLight, bgDark] = pairOf(bg)
    const light = contrastRatio(fgLight, bgLight)
    const dark = contrastRatio(fgDark, bgDark)
    assert.ok(light >= 4.5, `${fg} on ${bg} in light is ${light.toFixed(2)}:1`)
    assert.ok(dark >= 4.5, `${fg} on ${bg} in dark is ${dark.toFixed(2)}:1`)
  }
  // Primary button: foreground against its fill, in both themes.
  const fillPair = [...valueOf('--agy-brand-fill').matchAll(/light-dark\(([^,()]+),([^()]+)\)/g)].at(-1)
  const hoverPair = [...valueOf('--agy-brand-fill-hover').matchAll(/light-dark\(([^,()]+),([^()]+)\)/g)].at(-1)
  const onPair = [...valueOf('--agy-on-brand').matchAll(/light-dark\(([^,()]+),([^()]+)\)/g)].at(-1)
  assert.ok(fillPair !== undefined && hoverPair !== undefined && onPair !== undefined)
  assert.ok(contrastRatio(onPair[1].trim(), fillPair[1].trim()) >= 4.5, 'primary button light contrast')
  assert.ok(contrastRatio(onPair[2].trim(), fillPair[2].trim()) >= 4.5, 'primary button dark contrast')
  assert.ok(contrastRatio(onPair[1].trim(), hoverPair[1].trim()) >= 4.5, 'primary button light gradient end contrast')
  assert.ok(contrastRatio(onPair[2].trim(), hoverPair[2].trim()) >= 4.5, 'primary button dark gradient end contrast')
})

test('UI-01: reduced motion stops pulses and forced colours keep state readable without colour alone', () => {
  const css = readGlobalStyle()
  const reduce = css.match(/@media \(prefers-reduced-motion:reduce\)\{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.ok(reduce.length > 0, 'a prefers-reduced-motion block exists')
  assert.match(reduce, /animation:none!important/)
  assert.match(reduce, /transition:none!important/)
  assert.ok(reduce.includes('[class^="agy-"]'), 'the motion reset is scoped to agy elements')
  const forced = css.match(/@media \(forced-colors:active\)\{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.ok(forced.length > 0, 'a forced-colors block exists')
  assert.ok(forced.includes('Highlight'), 'selected/live states use a system highlight')
  assert.ok(forced.includes('CanvasText'), 'borders keep a system colour')
  assert.match(forced, /\.agy-chip-on/)
  assert.match(forced, /\.agy-tool-verdict/)
  // The pulse animation is still defined, only for live indicators; the
  // reduced-motion block above turns it off.
  assert.match(css, /@keyframes agy-pulse/)
})

// --- UI-03: field-level save feedback, debounce, validation, rollback -------

test('UI-03: typing is debounced into one write, and out-of-range values are flagged locally without a request', async () => {
  const timers = []
  let nextId = 1
  const fakeWindow = {
    setTimeout: (fn, ms) => {
      const id = nextId++
      timers.push({ id, fn, ms, cleared: false })
      return id
    },
    clearTimeout: (id) => {
      const timer = timers.find(t => t.id === id)
      if (timer !== undefined) timer.cleared = true
    },
  }
  const runTimers = () => {
    for (const timer of timers.splice(0)) {
      if (!timer.cleared) timer.fn()
    }
  }
  const writes = []
  const state = { defaultMaxChildren: 2 }
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async (field, value) => { writes.push([field, value]); state[field] = value },
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, windowExtras: fakeWindow })
    try {
      await flush()
      let view = collectTree(render())
      const children = () => view.inputs.find(n => n.props?.id === 'agy-default-children')

      // Typing 1 then 12 arms one debounce and writes only the final value.
      children().props.onChange({ target: { value: '1' } })
      view = collectTree(render())
      children().props.onChange({ target: { value: '12' } })
      view = collectTree(render())
      assert.deepEqual(writes, [], 'no write while typing')
      assert.ok(timers.some(t => t.ms === 450 && !t.cleared), 'a debounce timer is armed')
      runTimers()
      await flush()
      assert.deepEqual(writes, [['defaultMaxChildren', 12]], 'one write for the final value')
      view = collectTree(render())
      assert.equal(children().props.value, '12')

      // Out of range is flagged locally and never sent.
      children().props.onChange({ target: { value: '99' } })
      view = collectTree(render())
      assert.equal(children().props['aria-invalid'], 'true')
      assert.ok(view.texts.some(t => t.includes('numberRangeHint')), 'the local range hint renders')
      runTimers()
      await flush()
      assert.deepEqual(writes, [['defaultMaxChildren', 12]], 'no request for an out-of-range value')

      // Blur reverts the invalid draft to the value in effect.
      children().props.onBlur()
      view = collectTree(render())
      assert.equal(children().props.value, '12')
      assert.equal(children().props['aria-invalid'], undefined)
      assert.deepEqual(writes, [['defaultMaxChildren', 12]])
    } finally {
      shim.unmountAll()
    }
  })
})

test('UI-03: a failed write rolls the field back in place while another field keeps its own status', async () => {
  const state = { defaultMaxChildren: 2, defaultMaxDepth: 1 }
  const writes = []
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async (field, value) => {
      writes.push([field, value])
      if (field === 'defaultMaxChildren') throw new Error('disk full')
      state[field] = value
    },
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form })
    try {
      let view = collectTree(render())
      const input = id => view.inputs.find(n => n.props?.id === id)
      input('agy-default-children').props.onChange({ target: { value: '5' } })
      view = collectTree(render())
      input('agy-default-children').props.onBlur()
      input('agy-default-depth').props.onChange({ target: { value: '3' } })
      view = collectTree(render())
      input('agy-default-depth').props.onBlur()
      await flush()
      view = collectTree(render())
      assert.deepEqual(writes, [['defaultMaxChildren', 5], ['defaultMaxDepth', 3]])
      assert.equal(input('agy-default-children').props.value, '2', 'the failed field rolls back to the value in effect')
      assert.equal(input('agy-default-depth').props.value, '3')
      const statusTexts = view.statuses.map(textOf)
      // The failure is shown with its reason; the group header aggregates the
      // same state. The untouched field keeps its own success note.
      assert.ok(statusTexts.some(t => t.includes('saveFailed') && t.includes('disk full')), 'the failure is shown with its reason')
      assert.equal(statusTexts.filter(t => t.includes('saved') && !t.includes('saveFailed')).length, 1, 'the other field shows its own success')
    } finally {
      shim.unmountAll()
    }
  })
})

test('UI-03: overlapping writes to one field keep the newest status (last write wins)', async () => {
  let rejectFirst
  const state = { softCallLimit: 0 }
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: (field, value) => {
      if (value === 1) return new Promise((_resolve, reject) => { rejectFirst = reject })
      state[field] = value
      return Promise.resolve()
    },
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, storage: allGroupsOpen() })
    try {
      let view = collectTree(render())
      const field = () => view.inputs.find(n => n.props?.id === 'agy-policy-softCallLimit')
      field().props.onChange({ target: { value: '1' } })
      view = collectTree(render())
      field().props.onBlur()
      view = collectTree(render())
      assert.ok(view.statuses.some(t => textOf(t) === 'saving'), 'the first write shows saving')

      field().props.onChange({ target: { value: '2' } })
      view = collectTree(render())
      field().props.onBlur()
      await flush()
      view = collectTree(render())
      assert.equal(field().props.value, '2')
      assert.ok(view.statuses.some(t => textOf(t).includes('saved')))
      assert.equal(view.statuses.some(t => textOf(t).includes('saveFailed')), false)

      // The older write fails afterwards: it must not overwrite the newer status.
      rejectFirst(new Error('stale failure'))
      await flush()
      view = collectTree(render())
      assert.equal(view.statuses.some(t => textOf(t).includes('saveFailed') || textOf(t).includes('stale failure')), false, 'a stale failure is ignored')
      assert.equal(field().props.value, '2')
      assert.ok(view.statuses.some(t => textOf(t).includes('saved')), 'the newest success remains')
    } finally {
      shim.unmountAll()
    }
  })
})

test('UI-03: typing during an in-flight save keeps the newer keystrokes (review round 1)', async () => {
  const timers = []
  let nextId = 1
  const fakeWindow = {
    setTimeout: (fn, ms) => { const id = nextId++; timers.push({ id, fn, ms, cleared: false }); return id },
    clearTimeout: (id) => { const timer = timers.find(t => t.id === id); if (timer !== undefined) timer.cleared = true },
  }
  const runTimers = () => { for (const timer of timers.splice(0)) if (!timer.cleared) timer.fn() }
  const writes = []
  const state = { defaultMaxChildren: 2 }
  let resolveFirst
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: (field, value) => {
      writes.push([field, value])
      if (value === 5) return new Promise((resolve) => { resolveFirst = () => { state[field] = value; resolve() } })
      state[field] = value
      return Promise.resolve()
    },
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, windowExtras: fakeWindow })
    try {
      let view = collectTree(render())
      const field = () => view.inputs.find(n => n.props?.id === 'agy-default-children')
      field().props.onChange({ target: { value: '5' } })
      view = collectTree(render())
      runTimers()
      await flush(2)
      assert.deepEqual(writes, [['defaultMaxChildren', 5]])
      view = collectTree(render())
      assert.ok(view.statuses.some(t => textOf(t) === 'saving'), 'the write is in flight')

      // The user types a newer value while the first write is still pending.
      field().props.onChange({ target: { value: '6' } })
      view = collectTree(render())
      assert.equal(field().props.value, '6')
      resolveFirst()
      await flush()
      view = collectTree(render())
      assert.equal(field().props.value, '6', 'the settling save must not wipe the newer draft')

      // The newer value is then debounced and written on its own.
      runTimers()
      await flush()
      assert.deepEqual(writes, [['defaultMaxChildren', 5], ['defaultMaxChildren', 6]])
      view = collectTree(render())
      assert.equal(field().props.value, '6')
      assert.ok(view.statuses.some(t => textOf(t).includes('saved')))
    } finally {
      shim.unmountAll()
    }
  })
})

test('UI-03: blur during an in-flight debounced save does not duplicate the write (review round 1)', async () => {
  const timers = []
  let nextId = 1
  const fakeWindow = {
    setTimeout: (fn, ms) => { const id = nextId++; timers.push({ id, fn, ms, cleared: false }); return id },
    clearTimeout: (id) => { const timer = timers.find(t => t.id === id); if (timer !== undefined) timer.cleared = true },
  }
  const runTimers = () => { for (const timer of timers.splice(0)) if (!timer.cleared) timer.fn() }
  const writes = []
  const state = { defaultMaxChildren: 2 }
  let resolveSave
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: (field, value) => {
      writes.push([field, value])
      return new Promise((resolve) => { resolveSave = () => { state[field] = value; resolve() } })
    },
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, windowExtras: fakeWindow })
    try {
      let view = collectTree(render())
      const field = () => view.inputs.find(n => n.props?.id === 'agy-default-children')
      field().props.onChange({ target: { value: '5' } })
      view = collectTree(render())
      runTimers()
      await flush(2)
      assert.deepEqual(writes, [['defaultMaxChildren', 5]])
      view = collectTree(render())

      // Blurring while the debounced write is in flight must not send it again.
      field().props.onBlur()
      await flush(2)
      assert.deepEqual(writes, [['defaultMaxChildren', 5]], 'the same value is written once')

      resolveSave()
      await flush()
      view = collectTree(render())
      assert.equal(field().props.value, '5')
      assert.ok(view.statuses.some(t => textOf(t).includes('saved')))
    } finally {
      shim.unmountAll()
    }
  })
})

// --- UI-04: usage grid and doctor checklist ---------------------------------

const DOCTOR_CAPABILITIES_16 = {
  sandbox: true, settings: true, server: true, agent: true, streamJsonInput: true, usage: true, conversations: true,
}
const DOCTOR_CAPABILITIES_15 = {
  sandbox: false, settings: false, server: false, agent: false, streamJsonInput: false, usage: false, conversations: false,
}
const DOCTOR_SAFETY = {
  readOnlyMode: true, sandbox: false, turbo: true, permissionDeny: false, sharedServer: false, customReadOnlyAgent: false,
}
function doctorReport15() {
  return {
    ok: true,
    executable: { configured: 'agy', resolved: '/usr/local/bin/agy', ok: true },
    version: '1.5.0',
    flags: { streamJson: true },
    auth: { status: 'ok', modelCount: 4 },
    capabilities: { ...DOCTOR_CAPABILITIES_15 },
    server: { supported: false, active: false, status: 'unsupported' },
    safety: { ...DOCTOR_SAFETY },
  }
}
function doctorReport16() {
  return {
    ...doctorReport15(),
    version: '1.6.4',
    auth: { status: 'ok', modelCount: 23 },
    capabilities: { ...DOCTOR_CAPABILITIES_16 },
    server: { supported: true, active: true, status: 'active', message: 'Status: active' },
  }
}

test('UI-04: doctorSections renders agy 1.5 and 1.6.4 reports as grouped checklists with advice', () => {
  const { definition, seedRequire } = loadBundle()
  const bundle = definition.factory(seedRequire, { get: () => undefined })
  const { doctorSections, doctorLines } = bundle.internals

  const g15 = doctorSections(doctorReport15(), key => key)
  assert.deepEqual(g15.map(g => g.id), ['version', 'auth', 'models', 'capabilities', 'safety'])
  const cap15 = g15.find(g => g.id === 'capabilities')
  const caps15 = cap15.items.filter(i => i.id.startsWith('cap-'))
  assert.equal(caps15.length, 7)
  assert.ok(caps15.every(i => i.status === 'warn' && i.advice === 'doctorAdviceCapability'), 'agy 1.5 capabilities are flagged with advice')
  assert.equal(cap15.items.find(i => i.id === 'server').status, 'warn')
  assert.equal(cap15.items.find(i => i.id === 'server').advice, 'doctorAdviceServer')
  const safety15 = g15.find(g => g.id === 'safety')
  assert.equal(safety15.items.find(i => i.id === 'safety-readOnlyMode').status, 'ok')
  assert.equal(safety15.items.find(i => i.id === 'safety-turbo').status, 'warn')
  assert.equal(safety15.items.find(i => i.id === 'safety-turbo').advice, 'doctorAdviceTurbo')
  assert.equal(g15.find(g => g.id === 'models').items[0].status, 'ok')

  const g16 = doctorSections(doctorReport16(), key => key)
  const cap16 = g16.find(g => g.id === 'capabilities')
  const caps16 = cap16.items.filter(i => i.id.startsWith('cap-'))
  assert.ok(caps16.every(i => i.status === 'ok' && i.advice === undefined), 'agy 1.6.4 capabilities are ok without advice')
  assert.equal(cap16.items.find(i => i.id === 'server').status, 'ok')
  assert.match(cap16.items.find(i => i.id === 'server').detail, /Status: active/)
  assert.equal(g16.find(g => g.id === 'models').items[0].detail, '23')

  // An explicit shared server is a warning with advice that matches the state
  // (not the "unsupported / not detected" advice used when it is absent).
  const sharedOn = doctorSections({ ...doctorReport16(), safety: { ...DOCTOR_SAFETY, sharedServer: true } }, key => key)
    .find(g => g.id === 'safety').items.find(i => i.id === 'safety-sharedServer')
  assert.equal(sharedOn.status, 'warn')
  assert.equal(sharedOn.advice, 'doctorAdviceSharedServerOn')
  const sharedOff = doctorSections({ ...doctorReport16(), safety: { ...DOCTOR_SAFETY, sharedServer: false } }, key => key)
    .find(g => g.id === 'safety').items.find(i => i.id === 'safety-sharedServer')
  assert.equal(sharedOff.status, 'ok')
  assert.equal(sharedOff.advice, undefined)

  // Signed-out auth is a failure with the login advice; the model catalog warns.
  const signedOut = doctorSections({ ...doctorReport16(), auth: { status: 'signed-out', hint: 'Run agy once in a terminal and finish the Google sign-in.' } }, key => key)
  const authItem = signedOut.find(g => g.id === 'auth').items[0]
  assert.equal(authItem.status, 'fail')
  assert.match(authItem.advice, /Run agy once/)
  // An older report without any structured field yields no groups, so the
  // renderer falls back to the text lines; it never throws on missing fields.
  assert.deepEqual(doctorSections({ ok: true, flags: { streamJson: true } }, key => key), [])
  assert.deepEqual(doctorSections({}, key => key), [])
  assert.deepEqual(doctorSections(undefined, key => key), [])
  assert.ok(doctorLines({ ok: true, version: '1.5.0' }, key => key).length > 0)
})

test('UI-04: the plugin page renders the doctor checklist, copies the raw report, and falls back to text for old reports', async () => {
  let report = doctorReport15()
  const posts = []
  const copied = []
  const form = {
    getSnapshot: () => ({ value: { planModel: 'p', softCallLimit: 2, softTokenLimit: 150 }, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  const stats = {
    today: { calls: 5, input: 100, output: 50, thinking: 50, cached: 20, cacheHitPct: 40 },
    week: { calls: 6, input: 300, output: 80, thinking: 90, cached: 60, cacheHitPct: 30 },
  }
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (text) => { copied.push(text) } } } })
  try {
    await withFetchStub(async (url, options = {}) => {
      posts.push({ url: String(url), method: options.method ?? 'GET' })
      const payload = String(url).includes('/doctor') ? report : { ok: true, stats }
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => payload }
    }, async () => {
      const { shim, render } = mountSettings({ form, storage: allGroupsOpen() })
      try {
        let view = collectTree(render())
        await flush()
        view = collectTree(render())
        // Rendering the page never runs the doctor; only the click does.
        assert.equal(posts.filter(p => p.url.includes('/doctor')).length, 0, 'the check never runs in the background')

        // Usage grid: two columns and the over-limit metrics turn amber.
        assert.equal(view.metrics.length, 10, 'two buckets × five metrics')
        const metric = (name, bucket) => view.metrics.find(m => m.metric === name && m.bucket === bucket)
        assert.equal(metric('calls', 'today').node.props['data-over'], 'true', 'calls over the soft call limit')
        assert.equal(metric('input', 'today').node.props['data-over'], 'true', 'tokens over the soft token limit')
        assert.equal(metric('output', 'today').node.props['data-over'], 'true')
        assert.equal(metric('thinking', 'today').node.props['data-over'], 'true')
        assert.equal(metric('cache', 'today').node.props['data-over'], 'false', 'the cache hit rate is not a budget')
        assert.equal(metric('cache', 'today').node.props['data-over'], 'false')
        assert.match(textOf(metric('cache', 'week').node), /30%/)
        assert.ok(view.texts.some(t => t.includes('costGuardWarn')), 'the soft budget warning shows')

        // Manual run: the checklist renders with per-item statuses and advice.
        const findButton = label => view.buttons.find(b => b.props.type === 'button' && Array.isArray(b.children) && b.children.includes(label))
        findButton('doctorRun').props.onClick()
        await flush()
        view = collectTree(render())
        assert.equal(posts.filter(p => p.url.includes('/doctor')).length, 1)
        assert.ok(view.doctorItems.length >= 10, 'the grouped checklist renders its items')
        assert.ok(view.doctorItems.some(item => item.props['data-status'] === 'warn'), 'agy 1.5 shows warnings')
        assert.ok(view.doctorItems.some(item => item.props['data-status'] === 'ok'))
        assert.ok(view.texts.some(t => t.includes('doctorAdviceCapability')), 'a warning carries its advice')
        assert.ok(view.texts.some(t => t.includes('doctorGroupVersion')))
        assert.ok(view.texts.some(t => t.includes('doctorGroupSafety')))
        // Read-only actions use their own verbs, never "saved" (review round 1).
        const doctorStatuses = view.statuses.map(textOf)
        assert.ok(doctorStatuses.some(t => t.includes('doctorDone')), 'a finished check says done')
        const wrongStatuses = view.statuses.filter(n => ['save', 'stats', 'models'].includes(n.props['data-kind'] ?? 'save')).map(textOf)
        assert.deepEqual(wrongStatuses, [], `a check never claims a save: ${JSON.stringify(doctorStatuses)}`)

        // Copy raw report copies the untouched JSON.
        findButton('doctorCopyRaw').props.onClick()
        await flush(2)
        assert.equal(copied.length, 1)
        assert.deepEqual(JSON.parse(copied[0]), report)
        view = collectTree(render())
        assert.ok(findButton('doctorCopied'), 'the copy button reports copied')

        // A second report resets the copy label and renders the 1.6.4 checklist.
        report = doctorReport16()
        findButton('doctorRun').props.onClick()
        await flush()
        view = collectTree(render())
        // The reset runs in an effect, so the shim needs one more render to see it.
        view = collectTree(render())
        assert.ok(findButton('doctorCopyRaw'), 'a fresh report resets the copied label')
        assert.ok(view.texts.some(t => t.includes('doctorVersion') && t.includes('1.6.4')), 'the second report replaces the first one')
        assert.ok(view.texts.some(t => t.includes('可用模型数') || t.includes('doctorModels')), 'the 1.6.4 sample renders its model count')

        // An old report with no structured fields falls back to the text lines.
        report = { ok: true, flags: { streamJson: true } }
        view = collectTree(render())
        findButton('doctorRun').props.onClick()
        await flush()
        view = collectTree(render())
        assert.equal(view.doctorItems.length, 0)
        assert.ok(view.classes.some(c => c.includes('agy-tool-pre')), 'falls back to the text <pre>')
        assert.ok(view.texts.some(t => t.includes('auth: unknown')), 'the fallback shows the doctorLines text')
        assert.equal(posts.filter(p => p.url.includes('/doctor')).length, 3, 'only the three manual clicks called the doctor')
      } finally {
        shim.unmountAll()
      }
    })
  } finally {
    if (originalNavigator === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', originalNavigator)
  }
})

// --- UI-08 / UI-09: tool card compactness, classified errors and unified states ---

/** Bundle with stateful hooks plus real zh/en dictionaries for the UI-08/09 tests. */
function loadV121Client(locale = 'en', windowExtras = {}) {
  const { definition, customRequire, shim, react } = loadBundleWithHooks({ window: windowExtras })
  const dictionaries = {}
  const registered = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    inject: (services, fn) => { if (services.includes('commandUi')) fn({ get: () => undefined, effect: f => f() }) },
    get(name) {
      if (name === 'sidebarRightTabs') return { register: () => () => {} }
      if (name === 'sidebarRight') return { openTab() {}, openTabIn() {} }
      return undefined
    },
    locale: {
      register: (_ns, value) => { Object.assign(dictionaries, value) },
      bind: () => (key => dictionaries[locale]?.[key] ?? key),
    },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const bundle = definition.factory(customRequire, ctx)
  bundle.apply(ctx)
  return { bundle, dictionaries, registered, shim, react }
}

/** Render one registered tool view (slot wrapper, then AgyToolView with a stateful hooks cursor). */
function renderToolViewV121(harness, key, props) {
  const entry = harness.registered.find(item => item.name === 'tool.call.toolview' && item.key === key)
  assert.ok(entry, `the ${key} tool view must be registered`)
  const element = entry.component(props)
  harness.shim.begin()
  return element.type({ ...element.props })
}

/** Render the orchestration tab body; the hooks cursor resets before OrchestrationPage runs. */
function renderPanelV121(harness, props) {
  const Body = harness.registered.find(item => item.name === 'sidebar.right.pane.tab')?.component
  assert.ok(Body, 'the panel body must be registered')
  const element = Body({ visible: true, tab: {}, ...props })
  harness.shim.begin()
  return element.type({ ...element.props })
}

/** Walk a hook-free element tree (StatusView and host nodes only) and visit host nodes. */
function walkV121HostNodes(node, visit) {
  if (node === null || node === undefined || typeof node !== 'object') return
  if (Array.isArray(node)) { node.forEach(child => walkV121HostNodes(child, visit)); return }
  if (typeof node.type === 'function') { walkV121HostNodes(node.type({ ...node.props }), visit); return }
  if (typeof node.type === 'symbol') { walkV121HostNodes(node.children, visit); return }
  if (typeof node.type === 'string') visit(node)
  walkV121HostNodes(node.children, visit)
}

/** The single agy-orch-status root of a rendered status tree. */
function statusRootV121(tree) {
  let found
  walkV121HostNodes(tree, (node) => {
    if (found === undefined && String(node.props?.className ?? '').split(' ').includes('agy-orch-status')) found = node
  })
  return found
}

function buttonsV121(tree) {
  const buttons = []
  walkV121HostNodes(tree, (node) => { if (node.type === 'button') buttons.push(node) })
  return buttons
}

test('UI-08: classifyToolError mirrors the server advice order and localizes every category', () => {
  const { definition, seedRequire } = loadBundle()
  const bundle = definition.factory(seedRequire, { get: () => undefined })
  const { classifyToolError } = bundle.internals
  assert.equal(typeof classifyToolError, 'function')

  const samples = [
    ['workspace', 'Gemini Enterprise policy: this model is disabled by your administrator.'],
    ['workspace', 'Your Google Workspace AI credits are exhausted for this project.'],
    ['account', 'Your account has been suspended for a Terms of Service violation.'],
    ['account', 'This account is under review.'],
    ['auth', 'Error: not logged into Antigravity. Run agy to sign in.'],
    ['auth', 'Request failed: unauthenticated'],
    ['rate-limit', 'HTTP 429 Too Many Requests'],
    ['rate-limit', 'Status: RESOURCE_EXHAUSTED'],
    ['entitlement', 'No entitlement for this account; permission denied.'],
    ['entitlement', 'HTTP 403 Forbidden: model not available for your plan'],
    ['generic', 'agy exited with code 1'],
  ]
  const byCategory = new Map()
  for (const [category, text] of samples) {
    const result = classifyToolError(text)
    assert.equal(result.category, category, `${text} should classify as ${category}`)
    assert.match(result.labelKey, /^toolError/)
    assert.match(result.hintKey, /^toolError/)
    assert.match(result.adviceKey, /^toolError/)
    if (!byCategory.has(category)) byCategory.set(category, { text, keys: result })
  }
  // Workspace policy comes before the entitlement / 403 / limit wording it often
  // carries; a Workspace mention does not hide an explicit ToS restriction.
  assert.equal(classifyToolError('Google Workspace: 403 permission denied, AI credits limit reached').category, 'workspace')
  assert.equal(classifyToolError('Google Workspace account suspended for violating the Terms of Service').category, 'account')
  assert.equal(classifyToolError('rate limit exceeded: 429').category, 'rate-limit')
  assert.equal(classifyToolError('').category, 'generic')

  const { dictionaries } = loadV121Client('zh')
  assert.ok(dictionaries.zh && dictionaries.en, 'both dictionaries must register')
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort(), 'zh and en dictionaries must stay aligned')
  for (const [category, sample] of byCategory) {
    for (const locale of ['zh', 'en']) {
      const result = classifyToolError(sample.text, key => dictionaries[locale][key] ?? key)
      assert.equal(result.category, category)
      for (const field of ['label', 'hint', 'advice']) {
        assert.ok(typeof result[field] === 'string' && result[field].length > 0, `${category}.${field} must be localized`)
        assert.equal(result[field], dictionaries[locale][sample.keys[`${field}Key`]], `${category}.${field} uses its ${locale} key`)
      }
    }
  }
  assert.notEqual(
    classifyToolError(samples[0][1], key => dictionaries.zh[key] ?? key).hint,
    classifyToolError(samples[0][1], key => dictionaries.en[key] ?? key).hint,
    'zh and en hints actually differ',
  )
})

test('UI-08: toolResultMetrics only reports duration and tokens the settled block carries', () => {
  const { definition, seedRequire } = loadBundle()
  const bundle = definition.factory(seedRequire, { get: () => undefined })
  const { toolResultMetrics } = bundle.internals
  assert.equal(typeof toolResultMetrics, 'function')

  // The real DSH ToolResultNode shape: result time minus call time.
  assert.deepEqual(toolResultMetrics({ kind: 'tool-result', time: 39_000, callTime: 1_000 }), { durationMs: 38_000, tokens: undefined })
  assert.deepEqual(toolResultMetrics({ kind: 'tool-result' }), { durationMs: undefined, tokens: undefined }, 'no timestamps means no duration')
  assert.deepEqual(toolResultMetrics({ durationMs: 38_000, tokens: { input: 11_000, output: 1_000, cached: 5_000, thinking: 0 } }), { durationMs: 38_000, tokens: 12_000 }, 'cached reads are not added to the total')
  assert.deepEqual(toolResultMetrics({ meta: { ms: 1_500, tokens: 400 } }), { durationMs: 1_500, tokens: 400 })
  assert.deepEqual(toolResultMetrics({ result: { durationMs: 2_000, tokens: { input_tokens: 300, output_tokens: 200, thinking_tokens: 50 } } }), { durationMs: 2_000, tokens: 550 })
  assert.deepEqual(toolResultMetrics({ tokens: 0 }), { durationMs: undefined, tokens: undefined })
  assert.deepEqual(toolResultMetrics({ time: 5, callTime: 10 }), { durationMs: undefined, tokens: undefined }, 'a backwards interval is not invented')
  assert.deepEqual(toolResultMetrics(null), { durationMs: undefined, tokens: undefined })

  const { toolSeverityCounts } = bundle.internals
  assert.deepEqual(toolSeverityCounts([
    { severity: 'minor' }, { severity: 'blocker' }, { severity: 'major' }, { severity: 'blocker' }, { severity: 'nit' },
  ]), [
    { severity: 'blocker', count: 2 },
    { severity: 'major', count: 1 },
    { severity: 'minor', count: 1 },
    { severity: 'nit', count: 1 },
  ], 'severity counts are ordered and complete')
  assert.deepEqual(toolSeverityCounts([]), [])
})

test('UI-08: a finished review header summarizes verdict, severity counts, duration and tokens', () => {
  const harness = loadV121Client('en')
  const reviewText = [
    'agy review: FAIL — 4 findings remaining (round 1)',
    'Still failing on edge cases.',
    '- [blocker] Crash on boot (src/a.js:1)',
    '- [blocker] Data loss (src/b.js:2)',
    '- [major] Null dereference (src/c.js:3)',
    '- [minor] Copy typo',
    '',
    'scope: diff · agy so far: 1 call(s)',
  ].join('\n')
  const render = (block, expanded = false) => renderToolViewV121(harness, 'agy_review', {
    block,
    useDisclosure: () => ({ expanded, toggle: () => {} }),
  })

  const timed = {
    kind: 'tool-result',
    isError: false,
    callTime: 1_000,
    time: 39_000,
    call: { name: 'agy_review', argsRaw: JSON.stringify({ requirements: 'Check layout' }) },
    content: [{ type: 'text', text: reviewText }],
  }
  const out = { classes: [], texts: [] }
  renderTree(render(timed), out)
  const headerText = out.texts.join(' ')
  assert.ok(headerText.includes('FAIL'), 'the existing verdict chip wording stays')
  assert.ok(headerText.includes('2 blocker') && headerText.includes('1 major') && headerText.includes('1 minor'), `severity counts render, got: ${headerText}`)
  assert.equal(headerText.includes('0 nit'), false, 'zero severities are omitted')
  assert.ok(headerText.includes('38s'), 'duration comes from time - callTime')
  assert.equal(headerText.includes('tok'), false, 'no token total is invented when the block has none')
  assert.ok(out.classes.some(name => name.split(' ').includes('agy-tool-verdict-fail')))
  assert.ok(out.classes.some(name => name.split(' ').includes('agy-tool-summary')))

  // Tokens are shown only when the settled block actually exposes them.
  const withTokens = { ...timed, meta: { tokens: { input: 11_000, output: 1_000, cached: 4_000 } } }
  const tokenOut = { classes: [], texts: [] }
  renderTree(render(withTokens), tokenOut)
  assert.ok(tokenOut.texts.join(' ').includes('12k tok'), `tokens render compactly, got: ${tokenOut.texts.join(' ')}`)

  // pass / pass-with-notes / partial / stale keep their own chip classes and labels.
  const verdictCases = [
    ['agy review: PASS\nEverything is fine.', 'agy-tool-verdict-pass', 'PASS'],
    ['agy review: PASS with notes\nMinor remark only.', 'agy-tool-verdict-notes', 'PASS · notes'],
    ['agy review: PASS\nPARTIAL REVIEW — not signed off: omitted 1 file(s): src/app.js', 'agy-tool-verdict-stale', 'PARTIAL'],
    ['agy review: STALE\nThe diff moved on.', 'agy-tool-verdict-stale', 'STALE'],
  ]
  for (const [text, expectedClass, expectedLabel] of verdictCases) {
    const block = { kind: 'tool-result', isError: false, content: [{ type: 'text', text }] }
    const caseOut = { classes: [], texts: [] }
    renderTree(render(block), caseOut)
    assert.ok(caseOut.classes.some(name => name.split(' ').includes(expectedClass)), `${expectedLabel} chip class`)
    assert.ok(caseOut.texts.join(' ').includes(expectedLabel), `${expectedLabel} label`)
  }

  // A fact-less pass still shows its summary; a consult keeps model + prompt + facts.
  const passOut = { classes: [], texts: [] }
  renderTree(render({ kind: 'tool-result', isError: false, content: [{ type: 'text', text: 'agy review: PASS\nEverything is fine.' }] }), passOut)
  assert.ok(passOut.texts.join(' ').includes('Everything is fine.'), 'a review with no counts or metrics falls back to its summary')
  const consultOut = { classes: [], texts: [] }
  renderTree(renderToolViewV121(harness, 'agy_consult', {
    block: {
      kind: 'tool-result',
      isError: false,
      durationMs: 2_000,
      tokens: 500,
      call: { name: 'agy_consult', argsRaw: JSON.stringify({ model: 'gemini-4-hydrogen', prompt: 'Where is main?' }) },
      content: [{ type: 'text', text: 'It is in src/main.js.' }],
    },
    useDisclosure: () => ({ expanded: false, toggle: () => {} }),
  }), consultOut)
  const consultText = consultOut.texts.join(' ')
  assert.ok(consultText.includes('Where is main?') && consultText.includes('2s') && consultText.includes('500 tok'), `consult summary stays concise, got: ${consultText}`)

  // Chinese severity labels come from the same dictionaries.
  const zh = loadV121Client('zh')
  const zhOut = { classes: [], texts: [] }
  renderTree(renderToolViewV121(zh, 'agy_review', { block: timed, useDisclosure: () => ({ expanded: false, toggle: () => {} }) }), zhOut)
  const zhText = zhOut.texts.join(' ')
  for (const expected of ['未通过', '2 阻塞', '1 严重', '1 次要', '38s']) {
    assert.ok(zhText.includes(expected), `zh review summary includes ${expected}, got: ${zhText}`)
  }
  const zhTokens = { classes: [], texts: [] }
  renderTree(renderToolViewV121(zh, 'agy_review', { block: withTokens, useDisclosure: () => ({ expanded: false, toggle: () => {} }) }), zhTokens)
  assert.ok(zhTokens.texts.join(' ').includes('12k tok'))
  assert.equal(zhText.includes('blocker'), false, 'zh header never leaks English severity names')
})

test('UI-08: a failed tool card leads with the classified hint and folds raw stderr behind a details toggle', () => {
  const harness = loadV121Client('en')
  const raw = 'Error: Antigravity CLI is not logged into Antigravity. Run agy --login.\nstack line 2'
  const block = {
    kind: 'tool-result',
    isError: true,
    call: { name: 'agy_review', argsRaw: JSON.stringify({ requirements: 'Review the fix' }) },
    content: [{ type: 'text', text: raw }],
  }
  const make = (expanded) => renderToolViewV121(harness, 'agy_review', {
    block,
    useDisclosure: () => ({ expanded, toggle: () => {} }),
  })

  const collapsed = { classes: [], texts: [] }
  renderTree(make(false), collapsed)
  const headerText = collapsed.texts.join(' ')
  assert.ok(headerText.includes('Not signed in'), `the header shows the short failure class, got: ${headerText}`)
  assert.ok(headerText.includes('failed'), 'the verdict chip still says failed')
  assert.equal(headerText.includes('stack line 2'), false, 'a collapsed error card shows no raw stderr')

  const elements = []
  const textsInOrder = []
  const walk = (node) => {
    if (node === null || node === undefined || node === false || node === true) return
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (typeof node === 'string' || typeof node === 'number') { textsInOrder.push(String(node)); return }
    if (typeof node !== 'object') return
    if (typeof node.type === 'function') { walk(node.type({ ...node.props })); return }
    if (typeof node.type === 'symbol') { walk(node.children); return }
    elements.push(node)
    walk(node.children)
  }
  walk(make(true))

  const errorBox = elements.find(node => node.props?.className === 'agy-tool-error')
  assert.ok(errorBox, 'the classified error block renders in the expanded body')
  assert.equal(errorBox.props['data-category'], 'auth')
  assert.ok(textOf(errorBox).includes(harness.dictionaries.en.toolErrorAuthHint))
  assert.ok(textOf(errorBox).includes(harness.dictionaries.en.toolErrorAuthAdvice))
  const hintAt = textsInOrder.indexOf(harness.dictionaries.en.toolErrorAuthHint)
  const adviceAt = textsInOrder.indexOf(harness.dictionaries.en.toolErrorAuthAdvice)
  const rawAt = textsInOrder.findIndex(text => text.includes('stack line 2'))
  assert.ok(hintAt >= 0 && adviceAt > hintAt, 'hint and actionable advice come first')
  assert.ok(rawAt > adviceAt, 'the raw output comes after the classified advice')

  const details = elements.find(node => node.type === 'details')
  assert.ok(details, 'raw stderr is folded inside a native details element')
  assert.equal(details.props.className, 'agy-tool-raw')
  assert.equal(details.props.open, undefined, 'the raw output is collapsed by default')
  const summary = elements.find(node => node.type === 'summary')
  assert.ok(summary && textOf(summary).includes(harness.dictionaries.en.toolRawOutput), 'the toggle is labelled by the dictionary')
  assert.ok(textOf(details).includes('stack line 2'), 'the raw output stays available for copy and inspection')

  // Unknown failures still get a class label, never a first-line stderr dump.
  const generic = { ...block, content: [{ type: 'text', text: 'agy exited with code 1' }] }
  const genericOut = { classes: [], texts: [] }
  renderTree(renderToolViewV121(harness, 'agy_review', {
    block: generic,
    useDisclosure: () => ({ expanded: false, toggle: () => {} }),
  }), genericOut)
  assert.ok(genericOut.texts.join(' ').includes('Call failed'), 'the generic class label lands in the header')
})

test('UI-08: the running card clamps its activity line while keeping the live header', async () => {
  const snapshot = {
    sessionId: 's-running',
    active: true,
    revision: 'r1',
    live: { status: 'running', activity: { index: 4, type: 'tool', state: 'RUNNING', text: 'inspecting the long file '.repeat(20) } },
    seats: [],
    steps: [],
    calls: [],
    reviewHistory: [],
    derived: { calls: false, reviews: false, plan: false, gate: false },
    updatedAt: 1,
  }
  const harness = loadV121Client('en')
  try {
    await withFetchStub(async (url) => ({
      status: 200,
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => (String(url).includes('/orchestration') ? snapshot : { active: true }),
    }), async () => {
      const props = {
        sessionId: 's-running',
        block: { args: { text: key => (key === 'mode' ? 'plan' : (key === 'prompt' ? 'plan it' : undefined)) } },
        useDisclosure: () => ({ expanded: false, toggle: () => {} }),
      }
      renderToolViewV121(harness, 'agy_consult', props)
      await flush()
      const tree = renderToolViewV121(harness, 'agy_consult', props)
      const out = { classes: [], texts: [] }
      renderTree(tree, out)
      assert.ok(out.classes.some(name => name.includes('agy-tool-head-stack')), 'the running head keeps the wrapping class')
      assert.ok(out.classes.some(name => name.split(' ').includes('agy-tool-live-dot')), 'the live dot stays')
      assert.ok(out.classes.some(name => name.split(' ').includes('agy-tool-head-static')), 'the running card reuses the regular tool-card head')
      assert.equal(out.classes.some(name => name.split(' ').includes('agy-tool-status')), false, 'the running card keeps the settled-card meta hierarchy')
      assert.ok(out.classes.some(name => name.split(' ').includes('agy-tool-timer')), 'the timer stays')
      assert.ok(out.classes.some(name => name.split(' ').includes('agy-tool-abort')), 'the abort button stays')
      const activityClass = out.classes.find(name => name.split(' ').includes('agy-tool-activity'))
      assert.ok(activityClass !== undefined, 'the latest activity renders')
      assert.ok(activityClass.split(' ').includes('agy-tool-activity-cap'), 'the activity line carries the clamp class')
      assert.equal(out.classes.some(name => name.split(' ').includes('agy-tool-activity-bar')), false, 'the activity line stays outside the running card')
      assert.ok(out.texts.join(' ').includes('inspecting the long file'), 'the activity text still renders')
    })
  } finally {
    harness.shim.unmountAll()
  }
  const css = readGlobalStyle()
  const rule = css.match(/^\.agy-tool-activity-cap\{([^}]*)\}/m)?.[1] ?? ''
  assert.match(rule, /max-height:/)
  assert.match(rule, /overflow:hidden/)
  assert.match(rule, /-webkit-line-clamp:2/)
})

test('UI-09: the snapshot hub marks poll failures with retryAt, clears them on success, and refreshes once', async () => {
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

  let nextId = 1
  const timers = new Map()
  sandbox.window.setTimeout = (fn, delay) => { const id = nextId++; timers.set(id, { fn, delay }); return id }
  sandbox.window.clearTimeout = (id) => { timers.delete(id) }

  const urls = []
  let calls = 0
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    urls.push(String(url))
    calls += 1
    if (calls === 2) return { ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({}) }
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({
        sessionId: 's-retry', active: true, revision: `r${calls}`, live: { status: 'idle' },
        seats: [], steps: [], calls: [], reviewHistory: [], derived: { calls: false, reviews: false, plan: false, gate: false }, updatedAt: calls,
      }),
    }
  }
  try {
    const seen = []
    const detach = hub.attach('s-retry', true, (data) => seen.push(data))
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(calls, 1)
    assert.equal(urls[0].includes('sinceRev'), false)
    assert.equal(seen.at(-1)?.error === true, false, 'a healthy poll is not an error')
    const idle = [...timers.values()].find(timer => timer.delay === 6000)
    assert.ok(idle, 'a healthy poll schedules the idle cadence')

    idle.fn()
    timers.clear()
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(calls, 2)
    assert.equal(urls[1].includes('sinceRev=r1'), true, 'the second poll uses the cached revision')
    const failed = seen.at(-1)
    assert.equal(failed.unavailable, true, 'existing readers still see unavailable')
    assert.equal(failed.error, true, 'the failure is marked as a polling error')
    assert.equal(typeof failed.retryAt, 'number')
    assert.ok(failed.retryAt > Date.now(), 'retryAt points in the future')
    assert.ok(failed.retryAt <= Date.now() + 15_000, 'retryAt stays within the 15s error cadence')
    assert.equal(failed.snapshot, null)
    const errorTimers = [...timers.entries()].filter(([, timer]) => timer.delay === 15_000)
    assert.equal(errorTimers.length, 1, 'exactly one 15s retry is scheduled')
    const errorTimerId = errorTimers[0][0]

    hub.refresh('s-retry')
    assert.equal(calls, 3, 'refresh issues exactly one full request')
    assert.equal(timers.has(errorTimerId), false, 'the scheduled retry is cancelled, not duplicated')
    assert.equal(urls[2].includes('sinceRev'), false, 'the failed poll dropped the revision; retry asks for the full payload')
    for (let i = 0; i < 6; i += 1) await tick()
    assert.equal(calls, 3, 'the response does not trigger another request')
    const recovered = seen.at(-1)
    assert.equal(recovered.error === true, false, 'a successful poll clears the error flag')
    assert.equal(recovered.retryAt, undefined, 'a successful poll clears retryAt')
    assert.equal(recovered.unavailable, false)
    assert.equal(recovered.snapshot.revision, 'r3')
    detach()
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('UI-09: the panel renders loading, no-session, empty, inactive and unavailable through one status view', async () => {
  const prevFetch = globalThis.fetch
  const json = (payload, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => payload,
  })
  const idleSnapshot = (sessionId, active) => ({
    sessionId, active, revision: 'r1', live: { status: 'idle' }, seats: [], steps: [], calls: [], reviewHistory: [],
    derived: { calls: false, reviews: false, plan: false, gate: false }, updatedAt: 1,
  })
  try {
    // loading (first poll still in flight) and no-session
    {
      const harness = loadV121Client('en')
      globalThis.fetch = (url) => {
        if (String(url).includes('/orchestration')) return new Promise(() => {})
        return Promise.resolve(json({ active: true }))
      }
      try {
        const loading = renderPanelV121(harness, { sessionId: 's-loading' })
        const status = statusRootV121(loading)
        assert.ok(status, 'the loading root keeps the agy-orch-status class')
        assert.equal(status.props['data-state'], 'loading')
        assert.equal(status.props['aria-busy'], 'true')
        assert.equal(status.props.role, 'status')
        const loadingText = collectTexts(loading).join(' ')
        assert.ok(loadingText.includes('Loading orchestration state'), `loading copy comes from the dictionary, got: ${loadingText}`)
        let skeletonBars = 0
        walkV121HostNodes(loading, (node) => { if (String(node.props?.className ?? '').split(' ').includes('agy-skeleton-bar')) skeletonBars += 1 })
        assert.ok(skeletonBars >= 2, 'first load renders skeleton bars instead of bare text')

        const noSession = renderPanelV121(harness, { sessionId: '' })
        const noSessionStatus = statusRootV121(noSession)
        assert.equal(noSessionStatus.props['data-state'], 'no-session')
        const noSessionText = collectTexts(noSession).join(' ')
        assert.ok(noSessionText.includes('No task selected'))
        assert.ok(noSessionText.includes('No session yet: open a task first.'))
      } finally {
        harness.shim.unmountAll()
      }
    }

    // empty: a JSON "session not found" 404
    {
      const harness = loadV121Client('en')
      globalThis.fetch = async (url) => (String(url).includes('/orchestration') ? json({ error: 'session not found' }, 404) : json({ active: true }))
      try {
        renderPanelV121(harness, { sessionId: 's-empty' })
        await flush()
        const tree = renderPanelV121(harness, { sessionId: 's-empty' })
        const status = statusRootV121(tree)
        assert.equal(status.props['data-state'], 'empty')
        const text = collectTexts(tree).join(' ')
        assert.ok(text.includes('No orchestration yet'))
        assert.ok(text.includes('Once an agy_consult or agy_review runs'), `the empty hint renders, got: ${text}`)
      } finally {
        harness.shim.unmountAll()
      }
    }

    // inactive: collaboration off with no history (the shared close behaviour stays)
    {
      const harness = loadV121Client('en')
      globalThis.fetch = async (url) => (String(url).includes('/orchestration') ? json(idleSnapshot('s-off', false)) : json({ active: false }))
      try {
        let closed = 0
        const tab = { visible: true, actions: { close: () => { closed += 1 } } }
        renderPanelV121(harness, { sessionId: 's-off', tab })
        await flush()
        const tree = renderPanelV121(harness, { sessionId: 's-off', tab })
        const status = statusRootV121(tree)
        assert.equal(status.props['data-state'], 'inactive')
        const text = collectTexts(tree).join(' ')
        assert.ok(text.includes('Antigravity collaboration is off'))
        assert.ok(text.includes('Antigravity collaboration is not enabled for this session yet'))
        assert.equal(closed, 1, 'the existing auto-close still happens for an inactive session')
      } finally {
        harness.shim.unmountAll()
      }
    }

    // unavailable: 503 from the orchestration bridge is a distinct state with a retry action
    {
      const harness = loadV121Client('en')
      globalThis.fetch = async (url) => (String(url).includes('/orchestration') ? json({}, 503) : json({ active: true }))
      try {
        renderPanelV121(harness, { sessionId: 's-503' })
        await flush()
        const tree = renderPanelV121(harness, { sessionId: 's-503' })
        const status = statusRootV121(tree)
        assert.equal(status.props['data-state'], 'unavailable')
        assert.equal(status.props['data-tone'], 'warn')
        const text = collectTexts(tree).join(' ')
        assert.ok(text.includes('Orchestration is unavailable'))
        assert.ok(text.includes('restart DSH and retry'))
        const retry = buttonsV121(tree).find(button => textOf(button).trim() === 'Retry')
        assert.ok(retry, 'unavailable keeps its manual retry action')
        assert.equal(retry.props.type, 'button')
      } finally {
        harness.shim.unmountAll()
      }
    }

    // unavailable: a legacy host with no orchestration route answers a non-JSON 404.
    // It must keep the restart hint state, never become a transient polling error.
    {
      const harness = loadV121Client('en')
      globalThis.fetch = async (url) => (String(url).includes('/orchestration')
        ? { ok: false, status: 404, headers: { get: () => 'text/html' }, json: async () => { throw new Error('not JSON') } }
        : json({ active: true }))
      try {
        renderPanelV121(harness, { sessionId: 's-no-route' })
        await flush()
        const tree = renderPanelV121(harness, { sessionId: 's-no-route' })
        const status = statusRootV121(tree)
        assert.equal(status.props['data-state'], 'unavailable', 'a legacy-host 404 stays the unavailable state')
        const text = collectTexts(tree).join(' ')
        assert.ok(text.includes('Orchestration is unavailable'))
        assert.ok(text.includes('restart DSH and retry'))
        const cached = harness.bundle.internals.snapshotHub.peek('s-no-route')
        assert.equal(cached?.unavailable, true)
        assert.equal(cached?.error === true, false, 'a legacy-host 404 is not a transient polling error')
      } finally {
        harness.shim.unmountAll()
      }
    }
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

test('UI-09: a failed poll shows a 1s countdown only in error state, and Retry now issues one full request', async () => {
  const realNow = Date.now
  const realSetInterval = globalThis.setInterval
  const realClearInterval = globalThis.clearInterval
  const prevFetch = globalThis.fetch
  let clock = 1_700_000_000_000
  Date.now = () => clock
  const ticks = []
  globalThis.setInterval = (fn, ms) => { const entry = { fn, ms, cleared: false }; ticks.push(entry); return entry }
  globalThis.clearInterval = (entry) => {
    if (entry !== null && typeof entry === 'object' && 'cleared' in entry) entry.cleared = true
    else realClearInterval(entry)
  }
  // Fake window timers so the hub's 15s retry cadence is observable, never waited on.
  let nextTimer = 1
  const timers = new Map()
  const harness = loadV121Client('en', {
    setTimeout(fn, delay) { const id = nextTimer++; timers.set(id, { fn, delay }); return id },
    clearTimeout(id) { const timer = timers.get(id); if (timer !== undefined) timer.cleared = true; timers.delete(id) },
  })
  const pollUrls = []
  const snapshot = {
    sessionId: 's-retry', active: true, revision: 'r2', live: { status: 'idle' }, seats: [], steps: [], calls: [], reviewHistory: [],
    derived: { calls: false, reviews: false, plan: false, gate: false }, updatedAt: 2,
  }
  globalThis.fetch = async (url) => {
    if (String(url).includes('/orchestration')) {
      pollUrls.push(String(url))
      if (pollUrls.length === 1) return { ok: false, status: 500, headers: { get: () => 'application/json' }, json: async () => ({}) }
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => snapshot }
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ active: true }) }
  }
  try {
    renderPanelV121(harness, { sessionId: 's-retry' })
    await flush()
    assert.equal(pollUrls.length, 1, 'the first poll failed once')
    assert.equal(ticks.length, 0, 'no countdown interval is armed before the error state')

    const errorTree = renderPanelV121(harness, { sessionId: 's-retry' })
    const errorStatus = statusRootV121(errorTree)
    assert.equal(errorStatus.props['data-state'], 'error')
    assert.equal(errorStatus.props['data-tone'], 'danger')
    const errorText = collectTexts(errorTree).join(' ')
    assert.ok(errorText.includes('Could not read orchestration state'))
    assert.match(errorText, /Retrying in 15s/)
    assert.ok(errorText.includes('Retry now'))
    assert.equal(ticks.length, 1, 'one countdown interval runs in the error state')
    assert.equal(ticks[0].ms, 1000)
    assert.equal(pollUrls.length, 1, 'rendering or the countdown never polls')

    clock += 3000
    ticks[0].fn()
    const tickedText = collectTexts(renderPanelV121(harness, { sessionId: 's-retry' })).join(' ')
    assert.match(tickedText, /Retrying in 12s/)
    assert.equal(pollUrls.length, 1, 'ticking the countdown issues no request')

    const retryButton = buttonsV121(errorTree).find(button => textOf(button).trim() === 'Retry now')
    assert.ok(retryButton, 'Retry now is a real button')
    assert.equal(retryButton.props.type, 'button')
    retryButton.props.onClick()
    assert.equal(pollUrls.length, 2, 'Retry now issues exactly one request')
    assert.equal(pollUrls[1].includes('sinceRev'), false, 'a failed poll dropped the revision, so retry asks for the full payload')
    assert.equal(timers.size, 0, 'the scheduled retry was cancelled and not duplicated')
    await flush()
    assert.equal(pollUrls.length, 2, 'the response does not trigger another request')

    const recovered = renderPanelV121(harness, { sessionId: 's-retry' })
    assert.equal(ticks[0].cleared, true, 'leaving the error state stops the countdown interval')
    assert.equal(recovered.type, harness.react.Fragment, 'the panel renders again once the poll recovers')
    assert.equal(recovered.children[0]?.props?.snapshot?.revision, 'r2')
    const cached = harness.bundle.internals.snapshotHub.peek('s-retry')
    assert.equal(cached?.error, undefined, 'a successful poll clears the error flag')
    assert.equal(cached?.retryAt, undefined, 'a successful poll clears retryAt')
    assert.equal(cached?.unavailable, false)
  } finally {
    harness.shim.unmountAll()
    Date.now = realNow
    globalThis.setInterval = realSetInterval
    globalThis.clearInterval = realClearInterval
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
  }
})

// --- UI-13: settings matrix, brand hero and tool-card status tones ----------

test('UI-15 settings: brand hero, overview tiles and one-row tier matrix with shared hints', async () => {
  const state = {
    planModel: 'm-plan', consultModel: 'm-consult', reviewModel: 'm-review',
    planEffort: 'high', consultEffort: 'low', reviewEffort: 'high',
    modelCatalog: 'm-plan\nm-consult\nm-review', modelCatalogAt: '2026-12-25',
  }
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, storage: allGroupsOpen() })
    try {
      const nodes = []
      const texts = []
      const walk = (n) => {
        if (n === null || n === undefined || n === false || n === true) return
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (typeof n === 'string' || typeof n === 'number') { texts.push(String(n)); return }
        if (typeof n !== 'object') return
        if (typeof n.type === 'function') { walk(n.type({ ...n.props })); return }
        nodes.push(n)
        walk(n.children)
      }
      walk(render())
      const withClass = name => nodes.filter(n =>
        typeof n.props?.className === 'string' && n.props.className.split(' ').includes(name))

      // Brand hero: existing title/description live inside one row with an icon tile.
      const hero = withClass('agy-hero')
      assert.equal(hero.length, 1, 'the settings card opens with a hero row')
      assert.ok(hero[0].props.className.includes('agy-head'))
      assert.equal(withClass('agy-hero-icon').length, 1)
      assert.ok(nodes.some(n => n.type === 'svg'), 'icons are inline SVG, not platform-dependent glyphs')

      // Overview: three tiles, each carrying its data hook and one icon.
      const tiles = withClass('agy-summary-item')
      assert.deepEqual(tiles.map(n => n.props['data-summary']), ['activation', 'doctor', 'usage'])
      assert.equal(withClass('agy-summary-label').length, 3)

      // Models: one matrix frame holding three compact rows, no more tier cards.
      assert.equal(withClass('agy-matrix').length, 1)
      assert.equal(withClass('agy-matrix-head').length, 1)
      assert.deepEqual(withClass('agy-tier-row').map(n => n.props['data-tier']), ['plan', 'consult', 'review'])
      assert.equal(withClass('agy-tier-head').length, 0, 'the three stacked tier cards are gone')
      assert.deepEqual(withClass('agy-tier-line').length, 3)
      const matrixText = texts.join(' ')
      assert.ok(matrixText.includes('matrixTier'), 'the matrix names its tier column')
      // Per-tier role hints stay discoverable as row tooltips (no extra vertical noise).
      assert.deepEqual(withClass('agy-tier-enable').map(n => n.props.title), ['tierPlanHint', 'tierConsultHint', 'tierReviewHint'])
      // The picker + model hints moved out of the rows and render once each.
      assert.equal(texts.filter(t => t === 'modelHint').length, 1, 'modelHint is rendered once, not three times')
      assert.equal(texts.filter(t => t === 'modelPickerHint').length, 1, 'modelPickerHint is rendered once, not three times')
      // Scene actions are pills rather than generic buttons.
      const presetChips = nodes.filter(n => n.type === 'button'
        && typeof n.props?.className === 'string' && n.props.className.includes('agy-preset-chip'))
      assert.equal(presetChips.length, 3)
    } finally {
      shim.unmountAll()
    }
  })
})

test('UI-15 tool cards: the verdict tone drives the header strip; review is not styled as a warning', () => {
  const harness = loadV121Client('en')
  const findHead = (node) => {
    let found
    const walk = (n) => {
      if (found !== undefined || n === null || n === undefined || typeof n !== 'object') return
      if (Array.isArray(n)) { n.forEach(walk); return }
      if (typeof n.type === 'function') { walk(n.type({ ...n.props })); return }
      if (typeof n.props?.className === 'string' && n.props.className.split(/\s+/).includes('agy-tool-head')) found = n
      walk(n.children)
    }
    walk(node)
    return found
  }
  const render = (key, block, expanded = false) => renderToolViewV121(harness, key, {
    block,
    useDisclosure: () => ({ expanded, toggle: () => {} }),
  })
  try {
    const finished = text => ({ kind: 'tool-result', isError: false, content: [{ type: 'text', text }] })
    assert.equal(findHead(render('agy_review', finished('agy review: PASS\nFine.'))).props['data-tone'], 'success')
    assert.equal(findHead(render('agy_review', finished('agy review: PASS with notes\nSmall remark.'))).props['data-tone'], 'warning')
    assert.equal(findHead(render('agy_review', finished('agy review: FAIL\nBad.'))).props['data-tone'], 'danger')
    assert.equal(findHead(render('agy_review', { kind: 'tool-result', isError: true, content: [{ type: 'text', text: 'boom' }] })).props['data-tone'], 'danger')
    const running = findHead(render('agy_consult', {
      args: { text: name => name === 'model' ? 'gemini-4-hydrogen' : name === 'effort' ? 'high' : 'plan a layout' },
    }))
    assert.equal(running.props['data-tone'], 'brand', 'a running call carries the brand strip, not a verdict colour')
  } finally {
    harness.shim.unmountAll()
  }
})

test('UX-17 settings: contents nav, autosave status, expand/collapse all and route-aware scene cards', async () => {
  const state = {
    planModel: 'gemini-4-hydrogen', consultModel: 'gemini-3.8-flash', reviewModel: 'gemini-4-hydrogen',
    planEffort: 'high', consultEffort: 'low', reviewEffort: 'high',
  }
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  const storage = makeMemoryStorage()
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, storage })
    try {
      let view = collectTree(render())
      const navItems = () => collectTree(render()).buttons.filter(b => String(b.props?.className ?? '').includes('agy-settings-nav-item'))
      const group = (tree, id) => tree.groups.find(g => g.props['data-group'] === id)
      assert.deepEqual(navItems().map(b => b.props['data-nav']), ['overview', 'models', 'behavior', 'review', 'diagnostics'])
      assert.equal(navItems()[0].props['aria-current'], 'step')
      const rich = []
      const walk = (n) => {
        if (n === null || n === undefined || typeof n !== 'object') return
        if (Array.isArray(n)) { n.forEach(walk); return }
        if (typeof n.type === 'function') { walk(n.type({ ...n.props })); return }
        rich.push(n)
        walk(n.children)
      }
      walk(render())
      const byClass = name => rich.filter(n => typeof n.props?.className === 'string' && n.props.className.split(' ').includes(name))
      assert.match(textOf(byClass('agy-settings-nav-status')[0]), /settingsSaved/)
      assert.equal(byClass('agy-overview-action').length, 2, 'overview offers run-check and refresh-usage actions')
      const cards = byClass('agy-preset-chip')
      assert.equal(cards.length, 3)
      assert.equal(byClass('agy-preset-card').length, 3, 'each scene has an outer layout card')
      assert.equal(rich.filter(n => n.type === 'article' && typeof n.props?.className === 'string' && n.props.className.includes('agy-preset-card')).length, 3, 'scene cards use article semantics')
      assert.equal(cards.some(card => String(card.props.className).includes('agy-btn')), false, 'scene triggers no longer borrow fixed-height button classes')
      assert.equal(byClass('agy-preset-routes').length, 3, 'route previews are card-level siblings')
      assert.equal(byClass('agy-preset-route').length, 9, 'each scene card previews all three routes')
      const balanced = cards.find(card => card.props['data-preset'] === 'balanced')
      assert.equal(balanced.props['data-active'], 'true', 'the saved routes light up their scene card')
      assert.equal(balanced.props['aria-pressed'], true)
      assert.equal(balanced.props['aria-describedby'], 'agy-preset-routes-balanced')
      assert.equal(
        balanced.children.some(child => child?.props?.className === 'agy-preset-routes'),
        false,
        'the route list must not live inside the button, so a host button height rule cannot clip it',
      )
      assert.equal(cards.find(card => card.props['data-preset'] === 'strict').props['data-active'], 'false')

      // Clicking a heading opens its closed group and marks the rail entry active.
      navItems().find(b => b.props['data-nav'] === 'diagnostics').props.onClick()
      view = collectTree(render())
      assert.equal(group(view, 'diagnostics').props['data-open'], 'true')
      assert.equal(JSON.parse(storage.getItem('dsh-agy-mode:settings-fold:v1')).diagnostics, true)
      assert.equal(navItems().find(b => b.props['data-nav'] === 'diagnostics').props['aria-current'], 'step')

      // Not every group is open yet → the meta action expands all; a second click collapses all.
      const navToggle = () => {
        const list = []
        const collectButtons = (n) => {
          if (n === null || n === undefined || typeof n !== 'object') return
          if (Array.isArray(n)) { n.forEach(collectButtons); return }
          if (typeof n.type === 'function') { collectButtons(n.type({ ...n.props })); return }
          if (n.type === 'button' && String(n.props?.className ?? '').includes('agy-settings-nav-toggle')) list.push(n)
          collectButtons(n.children)
        }
        collectButtons(render())
        return list[0]
      }
      assert.equal(textOf(navToggle()), 'settingsExpandAll')
      navToggle().props.onClick()
      view = collectTree(render())
      for (const id of ['overview', 'models', 'behavior', 'review', 'diagnostics']) assert.equal(group(view, id).props['data-open'], 'true')
      assert.equal(textOf(navToggle()), 'settingsCollapseAll')
      assert.ok(navItems().some(b => b.props['aria-current'] === 'step'), 'collapsing all keeps a rail selection')
      navToggle().props.onClick()
      view = collectTree(render())
      for (const id of ['overview', 'models', 'behavior', 'review', 'diagnostics']) assert.equal(group(view, id).props['data-open'], 'false')
      const folded = JSON.parse(storage.getItem('dsh-agy-mode:settings-fold:v1'))
      assert.ok(Object.values(folded).every(value => value === false), 'expand/collapse all persists its fold state')
    } finally {
      shim.unmountAll()
    }
  })
})

test('UX-17 settings: a rail tab scrolls to its group below the measured sticky rail', async () => {
  const state = {
    planModel: 'p', consultModel: 'c', reviewModel: 'r',
    planEffort: 'high', consultEffort: 'low', reviewEffort: 'high',
  }
  const form = {
    getSnapshot: () => ({ value: state, writable: true }),
    subscribe: () => () => {},
    set: async () => {},
  }
  const storage = makeMemoryStorage()
  const scrollCalls = []
  const container = {
    nodeType: 1,
    overflowY: 'auto',
    scrollTop: 500,
    getBoundingClientRect: () => ({ top: 100, bottom: 900, height: 800 }),
    scrollTo: (options) => { scrollCalls.push(options) },
  }
  const targets = {}
  for (const id of ['overview', 'models', 'behavior', 'review', 'diagnostics']) {
    targets[id] = {
      nodeType: 1,
      parentElement: container,
      getBoundingClientRect: () => ({ top: 360, bottom: 1200, height: 840 }),
    }
  }
  const nav = {
    nodeType: 1,
    getBoundingClientRect: () => ({ top: 100, bottom: 178, height: 78 }),
  }
  let reduceMotion = false
  const frames = []
  const extraWindow = {
    getComputedStyle: (node) => {
      if (node === nav) return { position: 'sticky', top: '0px', overflowY: 'visible' }
      if (node === container) return { overflowY: 'auto' }
      return {}
    },
    matchMedia: () => ({ matches: reduceMotion }),
    requestAnimationFrame: (callback) => { frames.push(callback); return frames.length },
    cancelAnimationFrame: (id) => { frames[id - 1] = undefined },
  }
  const documentExtras = {
    querySelector: (selector) => {
      const match = /^\.agy-group\[data-group="([^"]+)"\]$/.exec(selector)
      if (match) return targets[match[1]]
      if (selector === '.agy-settings-nav') return nav
      return null
    },
  }
  const flushFrames = () => {
    while (frames.length > 0) {
      const frame = frames.shift()
      if (typeof frame === 'function') frame(0)
    }
  }
  await withFetchStub(jsonFetch({}), async () => {
    const { shim, render } = mountSettings({ form, storage, windowExtras: extraWindow, documentExtras })
    try {
      const navItems = () => collectTree(render()).buttons.filter(b => String(b.props?.className ?? '').includes('agy-settings-nav-item'))
      const group = (tree, id) => tree.groups.find(g => g.props['data-group'] === id)
      // Review starts folded: clicking its tab opens it, then scrolls after layout.
      navItems().find(b => b.props['data-nav'] === 'review').props.onClick()
      let view = collectTree(render())
      assert.equal(group(view, 'review').props['data-open'], 'true')
      assert.equal(navItems().find(b => b.props['data-nav'] === 'review').props['aria-current'], 'step')
      assert.equal(scrollCalls.length, 0, 'scrolling waits for two post-commit frames')
      flushFrames()
      assert.equal(scrollCalls.length, 1)
      assert.equal(scrollCalls[0].top, 670, '500 + (360 - 100) - 78 sticky rail - 12 gap')
      assert.equal(scrollCalls[0].behavior, 'smooth')

      // Reduced motion switches to auto; the measured offset stays identical.
      reduceMotion = true
      navItems().find(b => b.props['data-nav'] === 'diagnostics').props.onClick()
      flushFrames()
      assert.equal(scrollCalls.length, 2)
      assert.equal(scrollCalls[1].top, 670)
      assert.equal(scrollCalls[1].behavior, 'auto')
      assert.equal(navItems().find(b => b.props['data-nav'] === 'diagnostics').props['aria-current'], 'step')
    } finally {
      shim.unmountAll()
    }
  })
})
