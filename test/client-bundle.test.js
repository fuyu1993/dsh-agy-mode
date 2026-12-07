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
  assert.ok(names.includes('sidebar.footer.action'), names.join(','))
  assert.ok(names.includes('conversation.hero.options'), names.join(','))
  assert.ok(names.includes('conversation.session.header.actions'), names.join(','))
  const toolViews = registered.filter(entry => entry.name === 'tool.call.toolview').map(entry => entry.key)
  assert.deepEqual(toolViews.sort(), ['agy_consult', 'agy_review'])
  assert.equal(commands.length, 1)
  assert.equal(commands[0].name, 'agy')
})

test('the dashboard stylesheet is injected globally, not only on the Plugins page', () => {
  // The trigger and modal live outside the settings card, so their rules must be
  // in the globally injected sheet or they render unstyled.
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
  for (const rule of ['.agy-dash-trigger{', '.agy-dash-overlay{', '.agy-dash-modal{', '.agy-dash-close{', '.agy-pill{', '.agy-tool{', '.agy-quick-modal{']) {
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

test('the registered sidebar component renders without a ReferenceError', () => {
  // The previous revision defined DashboardTrigger in the factory's outer scope
  // while `t` and `DashboardPanel` were declared inside apply(ctx), so the very
  // first render threw ReferenceError. Rendering it is the only way to know.
  const loaded = loadBundle()
  const { definition, seedRequire } = loaded
  const registered = []
  const ctx = {
    effect(fn) { fn(); return () => {} },
    locale: { register: () => {}, bind: () => (key => key) },
    configForms: { get: () => ({ getSnapshot: () => ({}), subscribe: () => () => {} }) },
    slots: { inject: (_n, fn) => fn(), register: (config, component) => { registered.push({ ...config, component }); return () => {} } },
  }
  const exportsObject = definition.factory(seedRequire, ctx)
  exportsObject.apply(ctx)
  const entry = registered.find(item => item.name === 'sidebar.footer.action')
  assert.ok(entry !== undefined, 'the sidebar slot must be registered')
  assert.equal(typeof entry.component, 'function', 'the slot needs a component')

  // React hooks need a dispatcher; stub the minimum the trigger uses so a render
  // either produces an element tree or throws the ReferenceError we are hunting.
  const React = seedRequire('react')
  const originalUseState = React.useState
  React.useState = () => [false, () => {}]
  try {
    const tree = entry.component({ wide: true })
    assert.ok(tree !== undefined && tree !== null, 'the trigger rendered nothing')
  } finally {
    React.useState = originalUseState
  }
})
