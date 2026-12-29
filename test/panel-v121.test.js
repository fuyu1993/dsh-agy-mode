import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// --- minimal bundle loader (stateful hooks shim) ---------------------------
// A trimmed copy of the harness in client-bundle.test.js, kept separate so the
// v1.2.1 panel tests do not collide with the tool-card/status tests appended
// there by the parallel workstream.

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
    createElement: (type, props, ...children) => {
      const node = { type, props, children }
      const ref = props?.ref
      // Only the panel root uses a ref; a tiny fake scroller lets tests drive
      // scrollTop save/restore without a browser.
      if (ref !== undefined && ref !== null && typeof ref === 'object' && (ref.current === undefined || ref.current === null)) {
        ref.current = { scrollTop: 0 }
      }
      return node
    },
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
    document: { createElement: () => ({ setAttribute() {}, appendChild() {}, remove() {}, style: {}, textContent: '' }), head: { appendChild() {}, removeChild() {} } },
    console,
  }
  const run = new Function('window', 'document', 'require', 'console', `${source}\n`)
  run(sandbox.window, sandbox.document, seedRequire, console)
  return { definition, shim, react, seedRequire }
}

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)) },
    removeItem: key => { map.delete(key) },
  }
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

function panelHarness({ snapshot, options = {}, services = {}, storage, dicts, locale = 'zh' }) {
  const registered = []
  const tabs = []
  const extraWindow = {}
  if (storage !== undefined) extraWindow.localStorage = storage
  const loaded = loadBundleWithHooks(extraWindow)
  const ctx = makeCtxWithSidebar({ registered, tabs, services, dicts, locale })
  // The real loader require: react + react-dom only.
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
  return { bundle, ctx, registered, tabs, shim: loaded.shim, body, render }
}

/** Expand a stubbed element tree, collecting texts, classes and raw nodes. */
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
const textOf = (node) => {
  const out = collect(node)
  return out.texts.join(' ')
}
const nodesWithClass = (view, name) => view.nodes.filter(n => hasClass(n, name))
const buttonWithText = (view, needle) => view.buttons.find(b => textOf(b).includes(needle))

function baseSnapshot(overrides = {}) {
  return {
    sessionId: 'session-panel-v121',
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

// --- UI-05: sticky summary header, section order, counts, long-list limits --

test('UI-05: the panel shows a sticky summary header and orders sections conclusion → process → configuration', () => {
  const snapshot = baseSnapshot({
    calls: [{ id: 'c1', tier: 'review', state: 'done' }, { id: 'c2', tier: 'plan', state: 'done' }],
    steps: [{ id: 's1', tool: 'read', state: 'DONE', ms: 10 }],
    todos: [{ status: 'completed', content: 'a' }, { status: 'in_progress', content: 'b' }],
    plan: { version: 1, text: 'Plan v1' },
    planHistory: [{ version: 1, text: 'Plan v1' }],
    reviewHistory: [{ cycle: 1, round: 1, verdict: 'fail', summary: 'bad', findings: [{ severity: 'major', problem: 'p' }] }],
    gate: { state: 'fail', dirty: 1, cwds: ['/repo'], epoch: 2, rounds: 1, stalled: false, reviewing: 0, unresolved: [{ severity: 'major', problem: 'p1' }, { severity: 'major', problem: 'p2' }], requireReview: true },
    usage: { calls: 3, input: 1000, output: 100, cached: 500, thinking: 0 },
    costGuard: { exceeded: true, calls: { used: 3, limit: 2 } },
  })
  const { shim, render } = panelHarness({ snapshot })
  try {
    const view = collect(render())
    // Sticky summary header carries run state, gate one-liner, usage and cost warning.
    const summary = view.nodes.find(n => hasClass(n, 'agy-orch-summary'))
    assert.ok(summary, 'a summary header must render')
    const summaryText = textOf(summary)
    assert.match(summaryText, /orchIdle/)
    assert.match(summaryText, /orchGate: orchGateFail/)
    assert.match(summaryText, /2 orchGateUnresolved/)
    assert.match(summaryText, /orchUsage: 3 orchCallsUnit/)
    assert.match(summaryText, /costGuardWarn: 3\/2 calls/)
    assert.equal(hasClass(summary, 'agy-orch-summary'), true)
    // The footer keeps only the session meta (usage/cost moved up).
    const foot = view.nodes.find(n => hasClass(n, 'agy-orch-foot'))
    assert.ok(foot)
    assert.equal(/orchUsage|costGuardWarn/.test(textOf(foot)), false, 'usage and cost warning moved out of the footer')

    // Sections stay in conclusion → process → configuration order. Plan and
    // checklist share one "plan & progress" section in the conclusion tab.
    const sections = nodesWithClass(view, 'agy-orch-panel-sec')
    assert.deepEqual(sections.map(n => n.props['data-sec']), ['gate', 'review', 'plan', 'calls', 'steps', 'seats', 'budget'])
    assert.equal(sections.find(n => n.props['data-sec'] === 'steps').props['data-variant'], undefined, 'the steps section keeps the standard card frame')
    assert.equal(sections.every(n => !n.props.className.includes('agy-orch-panel-plain')), true)
    // Counts are part of the section headers.
    const sectionText = id => textOf(sections.find(n => n.props['data-sec'] === id))
    assert.match(sectionText('gate'), /orchGateUnresolved 2/)
    assert.match(sectionText('review'), /orchReview 1/)
    assert.match(sectionText('plan'), /orchPlanProgress/)
    assert.match(sectionText('plan'), /orchTodoProgress 1\/2/, 'the plan section carries checklist progress')
    assert.match(sectionText('calls'), /orchCalls 2/)
    assert.deepEqual(nodesWithClass(view, 'agy-orch-call-index').map(node => textOf(node).trim()), ['1', '2'], 'call rows show their sequence number')
    assert.match(sectionText('steps'), /orchSteps 1/)
    assert.match(sectionText('seats'), /orchSeats 3/)
  } finally {
    shim.unmountAll()
  }
})

test('UI-05: long call and step lists show the recent entries plus always-visible failures, and "show all" reveals the rest', () => {
  const calls = Array.from({ length: 40 }, (_, index) => ({
    id: `c${index}`,
    tier: 'plan',
    state: index === 0 ? 'error' : index === 1 ? 'running' : 'done',
    error: index === 0 ? 'boom' : undefined,
  }))
  const steps = Array.from({ length: 200 }, (_, index) => ({
    id: `s${index}`,
    tool: 'read',
    state: index === 0 ? 'ERROR' : index === 1 ? 'ACTIVE' : 'DONE',
    ms: 1,
  }))
  const snapshot = baseSnapshot({ calls, steps })
  const { shim, render } = panelHarness({ snapshot })
  try {
    let view = collect(render())
    // 8 recent calls + the old failed call + the old running call = 10.
    assert.equal(nodesWithClass(view, 'agy-orch-call').length, 10)
    // 12 recent steps + the old ERROR + the old ACTIVE = 14.
    assert.equal(nodesWithClass(view, 'agy-orch-step').length, 14)
    const callsSec = view.nodes.find(n => n.props['data-sec'] === 'calls')
    const showAllCalls = buttonWithText(collect(callsSec), 'orchShowAll')
    assert.ok(showAllCalls, 'a show-all button appears when calls are hidden')
    assert.match(textOf(showAllCalls), /orchShowAll \(30\)/)
    showAllCalls.props.onClick()
    view = collect(render())
    assert.equal(nodesWithClass(view, 'agy-orch-call').length, 40)
    assert.equal(nodesWithClass(view, 'agy-orch-step').length, 14, 'expanding calls must not expand steps')
    const stepsSec = view.nodes.find(n => n.props['data-sec'] === 'steps')
    const showAllSteps = buttonWithText(collect(stepsSec), 'orchShowAll')
    assert.match(textOf(showAllSteps), /orchShowAll \(186\)/)
    showAllSteps.props.onClick()
    view = collect(render())
    assert.equal(nodesWithClass(view, 'agy-orch-step').length, 200)
    assert.ok(buttonWithText(collect(view.nodes.find(n => n.props['data-sec'] === 'steps')), 'orchShowLess'), 'expanded lists offer a collapse control')

    // A new turn replaces the step list: no no-op "show less" control remains
    // and the expanded switches reset (review round 1).
    view = collect(render({ ...snapshot, turn: 2, steps: steps.slice(0, 3) }))
    view = collect(render())
    const nextSteps = view.nodes.find(n => n.props['data-sec'] === 'steps')
    assert.equal(nodesWithClass(view, 'agy-orch-step').length, 3)
    assert.equal(buttonWithText(collect(nextSteps), 'orchShowAll'), undefined)
    assert.equal(buttonWithText(collect(nextSteps), 'orchShowLess'), undefined)
    assert.equal(nodesWithClass(view, 'agy-orch-call').length, 10, 'the call list collapses back to its recent window on a new turn')
  } finally {
    shim.unmountAll()
  }
})

test('UI-05: a folded section stays folded after the panel is reopened (localStorage)', () => {
  const storage = makeMemoryStorage()
  const snapshot = baseSnapshot({ calls: [{ id: 'c1', tier: 'plan', state: 'done' }] })
  const first = panelHarness({ snapshot, storage })
  try {
    let view = collect(first.render())
    const callsSection = () => collect(first.render()).nodes.find(n => n.props['data-sec'] === 'calls')
    assert.equal(callsSection().props['data-open'], 'true')
    const toggle = buttonWithText(collect(first.render()), 'orchCalls')
    assert.ok(toggle)
    assert.equal(toggle.props['aria-expanded'], 'true')
    toggle.props.onClick()
    view = collect(first.render())
    const folded = view.nodes.find(n => n.props['data-sec'] === 'calls')
    assert.equal(folded.props['data-open'], 'false')
    assert.equal(nodesWithClass(view, 'agy-orch-call').length, 0, 'a folded section does not render its body')
    assert.deepEqual(JSON.parse(storage.getItem('dsh-agy-mode:orch-panel-fold:v1')), { calls: false })
  } finally {
    first.shim.unmountAll()
  }
  // A fresh mount (a reopened panel) restores the fold state.
  const second = panelHarness({ snapshot, storage })
  try {
    const view = collect(second.render())
    const calls = view.nodes.find(n => n.props['data-sec'] === 'calls')
    assert.equal(calls.props['data-open'], 'false')
    assert.equal(nodesWithClass(view, 'agy-orch-call').length, 0)
    // Folding another section leaves the first one's choice alone.
    const toggle = buttonWithText(view, 'orchReview') // review is absent in this snapshot; use seats
    assert.equal(toggle, undefined)
    buttonWithText(view, 'orchSeats').props.onClick()
    const after = collect(second.render())
    assert.equal(after.nodes.find(n => n.props['data-sec'] === 'seats').props['data-open'], 'false')
    assert.equal(after.nodes.find(n => n.props['data-sec'] === 'calls').props['data-open'], 'false')
  } finally {
    second.shim.unmountAll()
  }
})

// --- UI-06: gate next step, gate.dirs, accept confirmation ------------------

function snapshotWithGate(gate, reviewHistory = []) {
  return baseSnapshot({ gate, reviewHistory })
}

test('UI-06: every gate state has its own zh and en next-step title and advice', () => {
  const dicts = { value: undefined }
  const samples = [
    ['dirty', { state: 'dirty', dirty: 1, cwds: ['/r'], epoch: 1, rounds: 0, reviewing: 0, unresolved: [] }, [], 'orchGateNextDirtyTitle', 'orchGateNextDirtyAdvice'],
    ['fail', { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 1, reviewing: 0, unresolved: [{ severity: 'blocker', problem: 'a' }, { severity: 'major', problem: 'b' }] }, [], 'orchGateNextFailTitle', 'orchGateNextFailAdvice'],
    ['stalled', { state: 'stalled', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 3, stalled: true, reviewing: 0, unresolved: [{ severity: 'major', problem: 'a' }] }, [], 'orchGateNextStalledTitle', 'orchGateNextStalledAdvice'],
    ['stale', { state: 'stale', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 0, stale: true, reviewing: 0, unresolved: [] }, [], 'orchGateNextStaleTitle', 'orchGateNextStaleAdvice'],
    ['reviewing', { state: 'reviewing', dirty: 0, cwds: [], epoch: 1, rounds: 0, reviewing: 1, unresolved: [] }, [], 'orchGateNextReviewingTitle', 'orchGateNextReviewingAdvice'],
    ['accepted', { state: 'accepted', dirty: 0, cwds: [], epoch: 1, rounds: 0, reviewing: 0, unresolved: [], accepted: { at: 1, reason: 'later' } }, [], 'orchGateNextAcceptedTitle', 'orchGateNextAcceptedAdvice'],
    ['clean', { state: 'clean', dirty: 0, cwds: [], epoch: 1, rounds: 0, reviewing: 0, unresolved: [] }, [], 'orchGateNextCleanTitle', 'orchGateNextCleanAdvice'],
    ['partial', { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 1, reviewing: 0, unresolved: [{ severity: 'major', problem: 'only judged part' }] }, [{ cycle: 1, round: 1, verdict: 'fail', partial: true, omittedFiles: ['src/a.js', 'src/b.js'], findings: [] }], 'orchGateNextPartialTitle', 'orchGateNextPartialAdviceFiles'],
  ]
  for (const locale of ['zh', 'en']) {
    for (const [name, gate, history, titleKey, adviceKey] of samples) {
      const snapshot = snapshotWithGate(gate, history)
      const { shim, render } = panelHarness({ snapshot, dicts, locale })
      try {
        const view = collect(render())
        const next = view.nodes.find(n => hasClass(n, 'agy-orch-gate-next'))
        assert.ok(next, `${locale}/${name}: next-step block must render`)
        const nextText = textOf(next)
        const expectedTitle = dicts.value[locale][titleKey]
        const expectedAdviceRaw = dicts.value[locale][adviceKey]
        const expectedAdvice = name === 'partial'
          ? expectedAdviceRaw.replace('{count}', '2').replace('{files}', 'src/a.js, src/b.js')
          : expectedAdviceRaw
        const title = titleKey === 'orchGateNextFailTitle'
          ? expectedTitle.replace('{count}', String(gate.unresolved.length))
          : titleKey === 'orchGateNextPartialAdviceFiles'
            ? expectedTitle.replace('{count}', '2').replace('{files}', 'src/a.js, src/b.js')
            : expectedTitle
        assert.ok(nextText.includes(title), `${locale}/${name}: title ${JSON.stringify(title)} missing from ${JSON.stringify(nextText)}`)
        assert.ok(nextText.includes(expectedAdvice), `${locale}/${name}: advice missing`)
        if (name === 'partial') {
          assert.ok(nextText.includes('src/a.js') && nextText.includes('src/b.js'), 'omitted files are listed')
        }
      } finally {
        shim.unmountAll()
      }
    }
  }
})

test('UI-06: gate.dirs renders an expandable per-directory summary and old snapshots keep the aggregate view', () => {
  const gate = {
    state: 'fail', dirty: 2, cwds: ['/repo/b', '/repo/c'], epoch: 4, rounds: 2, reviewing: 0,
    unresolved: [{ severity: 'major', problem: 'x' }],
    dirs: [
      { dir: '/repo/a', state: 'clean', rounds: 0, unresolved: 0 },
      { dir: '/repo/b', state: 'dirty', rounds: 0, unresolved: 0 },
      { dir: '/repo/c', state: 'fail', rounds: 2, unresolved: 2 },
      { dir: '/repo/d', state: 'stale', rounds: 1, unresolved: 1 },
    ],
  }
  const first = panelHarness({ snapshot: snapshotWithGate(gate) })
  try {
    let view = collect(first.render())
    const toggle = buttonWithText(view, 'orchGateDirs')
    assert.ok(toggle, 'a per-directory toggle appears when gate.dirs is present')
    assert.match(textOf(toggle), /orchGateDirs \(4\)/)
    assert.equal(nodesWithClass(view, 'agy-orch-gate-dir').length, 0, 'the list starts folded')
    toggle.props.onClick()
    view = collect(first.render())
    const rows = nodesWithClass(view, 'agy-orch-gate-dir')
    assert.equal(rows.length, 4)
    assert.deepEqual(rows.map(r => r.props['data-state']), ['clean', 'dirty', 'fail', 'stale'])
    const failRow = rows.find(r => r.props['data-state'] === 'fail')
    assert.match(textOf(failRow), /\/repo\/c/)
    assert.match(textOf(failRow), /orchGateFail/)
    assert.match(textOf(failRow), /2 orchGateRounds/)
    assert.match(textOf(failRow), /2 orchGateUnresolved/)
    const cleanRow = rows.find(r => r.props['data-state'] === 'clean')
    assert.match(textOf(cleanRow), /\/repo\/a/)
    assert.equal(/orchGateUnresolved/.test(textOf(cleanRow)), false, 'clean dirs show no unresolved count')
  } finally {
    first.shim.unmountAll()
  }
  // Old snapshot: no gate.dirs → no toggle, aggregate gate still renders.
  const second = panelHarness({ snapshot: snapshotWithGate({ state: 'dirty', dirty: 1, cwds: ['/r'], epoch: 1, rounds: 0, reviewing: 0, unresolved: [] }) })
  try {
    const view = collect(second.render())
    assert.equal(buttonWithText(view, 'orchGateDirs'), undefined)
    assert.ok(view.nodes.find(n => hasClass(n, 'agy-orch-gate')), 'the aggregate gate card still renders')
  } finally {
    second.shim.unmountAll()
  }
})

test('UI-06: accepting a stalled gate uses the danger variant, needs a reason and a second confirmation', () => {
  const actions = []
  const gate = {
    state: 'stalled', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 3, stalled: true, reviewing: 0,
    unresolved: [{ severity: 'major', problem: 'x' }],
  }
  const snapshot = snapshotWithGate(gate)
  const { shim, render } = panelHarness({ snapshot, options: { onAction: (action, extra) => actions.push([action, extra]) } })
  try {
    let view = collect(render())
    const acceptButton = () => view.buttons.find(b => hasClass(b, 'agy-orch-control-danger'))
    assert.ok(acceptButton(), 'the accept control uses the danger variant')
    assert.equal(acceptButton().props.disabled, true, 'accept is disabled without a reason')
    assert.ok(view.texts.some(t => t.includes('orchAcceptReasonRequired')), 'the reason requirement is shown in place')
    const reason = () => view.inputs.find(n => hasClass(n, 'agy-orch-reason'))
    reason().props.onChange({ target: { value: '   ' } })
    view = collect(render())
    assert.equal(acceptButton().props.disabled, true, 'a blank reason is not enough')
    reason().props.onChange({ target: { value: '  ship the rest later  ' } })
    view = collect(render())
    assert.equal(acceptButton().props.disabled, false)
    acceptButton().props.onClick()
    view = collect(render())
    assert.equal(actions.length, 0, 'the first click only arms the confirmation')
    assert.ok(textOf(acceptButton()).includes('orchAcceptConfirm'))
    assert.ok(buttonWithText(view, 'orchCancel'), 'a cancel control appears while confirming')
    assert.ok(view.texts.some(t => t.includes('orchAcceptConfirmHint')))
    // Editing the reason disarms the confirmation.
    reason().props.onChange({ target: { value: 'ship it' } })
    view = collect(render())
    assert.ok(textOf(acceptButton()).includes('orchAcceptStalled'))
    acceptButton().props.onClick()
    view = collect(render())
    assert.ok(textOf(acceptButton()).includes('orchAcceptConfirm'))
    acceptButton().props.onClick()
    assert.deepEqual(actions, [['accept-stalled', { reason: 'ship it' }]])
  } finally {
    shim.unmountAll()
  }
  // Switching to another stalled session must not carry the old reason or an
  // armed confirmation into the new task (review round 1 minor).
  const switched = []
  const carried = panelHarness({
    snapshot,
    options: { onAction: (action, extra) => switched.push([action, extra]) },
  })
  try {
    let view = collect(carried.render())
    const reason = () => view.inputs.find(n => hasClass(n, 'agy-orch-reason'))
    const accept = () => view.buttons.find(b => hasClass(b, 'agy-orch-control-danger'))
    reason().props.onChange({ target: { value: 'ship it' } })
    view = collect(carried.render())
    accept().props.onClick()
    view = collect(carried.render())
    assert.match(textOf(accept()), /orchAcceptConfirm/)
    // Same shape, a different session id.
    view = collect(carried.render({ ...snapshot, sessionId: 'session-other' }))
    view = collect(carried.render())
    assert.equal(reason().props.value, '', 'the reason does not carry into another session')
    assert.equal(accept().props.disabled, true, 'the new session starts without an armed confirmation')
    assert.match(textOf(accept()), /orchAcceptStalled/)
    assert.equal(switched.length, 0)
  } finally {
    carried.shim.unmountAll()
  }
  // Busy and failure feedback stays next to the controls.
  const busy = panelHarness({ snapshot, options: { onAction: () => {}, actionBusy: true, actionError: 'network down' } })
  try {
    const view = collect(busy.render())
    const controls = view.nodes.find(n => hasClass(n, 'agy-orch-controls'))
    assert.match(textOf(controls), /orchBusy/)
    assert.match(textOf(controls), /orchControlFailed: network down/)
  } finally {
    busy.shim.unmountAll()
  }
})

// --- UI-07: finding groups, evolution filter, timeline, clamp, file opener --

function reviewSnapshot() {
  // 24 findings (20+) across the four severities; 11 new / 13 persisted.
  const findings = [
    ...Array.from({ length: 3 }, (_, i) => ({ severity: 'blocker', problem: `b${i}`, evolution: i === 0 ? 'new' : 'persisted' })),
    ...Array.from({ length: 7 }, (_, i) => ({ severity: 'major', problem: `m${i}`, evolution: i < 4 ? 'new' : 'persisted' })),
    ...Array.from({ length: 10 }, (_, i) => ({ severity: 'minor', problem: `n${i}`, evolution: i < 5 ? 'new' : 'persisted' })),
    ...Array.from({ length: 4 }, (_, i) => ({ severity: 'nit', problem: `t${i}`, evolution: i === 0 ? 'new' : 'persisted' })),
  ]
  const history = [
    { cycle: 1, round: 1, verdict: 'fail', summary: 'first failure', findings: [{ severity: 'major', problem: 'old one', file: 'src/a.js' }] },
    { cycle: 1, round: 2, verdict: 'fail', summary: 'still broken', findings, resolvedFindings: [{ severity: 'minor', problem: 'fixed' }] },
    { cycle: 1, round: 3, verdict: 'pass', notes: true, summary: 'all good', findings: [] },
  ]
  return baseSnapshot({
    reviewHistory: history,
    gate: { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 2, reviewing: 0, unresolved: [{ severity: 'blocker', problem: 'b1' }] },
  })
}

test('UI-07: findings are grouped by severity with counts, and the evolution filter is local only', () => {
  const snapshot = reviewSnapshot()
  const { shim, render } = panelHarness({ snapshot })
  let fetches = 0
  const prevFetch = globalThis.fetch
  globalThis.fetch = async () => { fetches += 1; throw new Error('no request expected') }
  try {
    let view = collect(render())
    // Select the 24-finding round (round 2) via its timeline chip.
    view.buttons.find(b => hasClass(b, 'agy-orch-timeline-chip') && String(b.props.title ?? '').includes('still broken')).props.onClick()
    view = collect(render())
    const reviewView = () => collect(render()).nodes.find(n => hasClass(n, 'agy-orch-review'))
    // Active findings only: the resolved block below the groups also uses FindingRow.
    const reviewFindings = () => nodesWithClass(collect(reviewView()), 'agy-orch-finding-group')
      .reduce((sum, group) => sum + nodesWithClass(collect(group), 'agy-orch-finding').length, 0)
    const groups = () => collect(reviewView()).nodes.filter(n => hasClass(n, 'agy-orch-finding-group'))
    assert.deepEqual(groups().map(g => g.props['data-sev']), ['blocker', 'major', 'minor', 'nit'])
    assert.match(textOf(groups()[0]), /sevBlocker 3/)
    assert.match(textOf(groups()[1]), /sevMajor 7/)
    assert.match(textOf(groups()[2]), /sevMinor 10/)
    assert.match(textOf(groups()[3]), /sevNit 4/)
    assert.equal(reviewFindings(), 24, 'all 24 findings render by default')

    const chip = id => view.buttons.find(b => hasClass(b, 'agy-orch-filter-chip') && b.props['data-filter'] === id)
    assert.match(textOf(chip('all')), /orchFilterAll 24/)
    assert.match(textOf(chip('new')), /orchFindingNew 11/)
    assert.match(textOf(chip('persisted')), /orchFindingPersisted 13/)
    assert.equal(chip('all').props['aria-pressed'], 'true')

    chip('new').props.onClick()
    view = collect(render())
    assert.equal(chip('new').props['aria-pressed'], 'true')
    assert.equal(chip('all').props['aria-pressed'], 'false')
    assert.equal(reviewFindings(), 11, 'only the new findings render')
    assert.deepEqual(groups().map(g => g.props['data-sev']), ['blocker', 'major', 'minor', 'nit'])

    chip('persisted').props.onClick()
    view = collect(render())
    assert.equal(reviewFindings(), 13)
    assert.deepEqual(groups().map(g => g.props['data-sev']), ['blocker', 'major', 'minor', 'nit'])

    chip('all').props.onClick()
    view = collect(render())
    assert.equal(reviewFindings(), 24)
    assert.equal(fetches, 0, 'filtering never issues a request')
    // Switching rounds keeps the same local rendering path (no requests are made).
    assert.match(textOf(view.nodes.find(n => hasClass(n, 'agy-orch-review'))), /orchResolved \(1\)/)

    // Review round 1: filter round 2 by "new", then jump to round 1 which has no
    // evolution tags. The filter must not hide round 1's findings behind a
    // filter bar that is not rendered (review round 1 major).
    chip('new').props.onClick()
    view = collect(render())
    assert.equal(reviewFindings(), 11)
    const roundOneChip = () => collect(render()).buttons.find(b => hasClass(b, 'agy-orch-timeline-chip') && b.props['data-verdict'] === 'fail')
    roundOneChip().props.onClick()
    view = collect(render())
    view = collect(render())
    const roundOne = view.nodes.find(n => hasClass(n, 'agy-orch-review'))
    const roundOneText = textOf(roundOne)
    assert.match(roundOneText, /old one/, 'round 1 findings stay visible after switching from a filtered round 2')
    assert.equal(roundOneText.includes('orchNoMatchingFindings'), false, 'no empty-filter trap')
    assert.equal(collect(roundOne).buttons.some(b => hasClass(b, 'agy-orch-filter-chip')), false, 'round 1 has no evolution filter bar')
    assert.equal(fetches, 0, 'switching rounds issues no request')
  } finally {
    if (prevFetch === undefined) delete globalThis.fetch
    else globalThis.fetch = prevFetch
    shim.unmountAll()
  }
})

test('UI-07: a long problem clamps to two lines with a toggle, and file:line opens only when the host offers an opener', () => {
  const longProblem = `This is a very long finding problem ${'x'.repeat(220)}`
  const snapshot = baseSnapshot({
    reviewHistory: [{
      cycle: 1, round: 1, verdict: 'fail', summary: 'long',
      findings: [{ severity: 'major', problem: longProblem, file: 'src/a.js', line: 42 }],
    }],
  })
  // Without an opener: location stays a span, copy remains, clamp toggle works.
  const first = panelHarness({ snapshot })
  try {
    let view = collect(first.render())
    const row = view.nodes.find(n => hasClass(n, 'agy-orch-finding'))
    const loc = view.nodes.find(n => hasClass(n, 'agy-orch-finding-loc'))
    assert.ok(loc && loc.type === 'span', 'without a host opener the location stays plain text')
    assert.ok(view.nodes.some(n => hasClass(n, 'agy-orch-copy')), 'the copy action is unchanged')
    const body = () => collect(first.render()).nodes.find(n => hasClass(n, 'agy-orch-finding-text'))
    assert.ok(hasClass(body(), 'agy-orch-finding-text-clamped'), 'long problems clamp to two lines by default')
    const toggle = () => collect(first.render()).buttons.find(b => hasClass(b, 'agy-orch-finding-toggle'))
    assert.match(textOf(toggle()), /orchExpand/)
    assert.equal(toggle().props['aria-expanded'], 'false')
    toggle().props.onClick()
    view = collect(first.render())
    assert.equal(hasClass(body(), 'agy-orch-finding-text-clamped'), false, 'expanding removes the clamp')
    assert.match(textOf(toggle()), /orchCollapse/)
    assert.equal(toggle().props['aria-expanded'], 'true')
    assert.ok(row)
  } finally {
    first.shim.unmountAll()
  }
  // With an opener service: the location becomes a button and calls the host.
  const opened = []
  const second = panelHarness({
    snapshot,
    services: { fileViewer: { openFile: (file, line) => opened.push([file, line]) } },
  })
  try {
    const view = collect(second.render())
    const locButton = view.nodes.find(n => hasClass(n, 'agy-orch-finding-loc-link'))
    assert.ok(locButton && locButton.type === 'button', 'with a host opener the location becomes a button')
    assert.match(textOf(locButton), /src\/a\.js:42/)
    locButton.props.onClick()
    assert.deepEqual(opened, [['src/a.js', 42]])
  } finally {
    second.shim.unmountAll()
  }
  // Short problems get no clamp toggle.
  const third = panelHarness({
    snapshot: baseSnapshot({
      reviewHistory: [{ cycle: 1, round: 1, verdict: 'fail', findings: [{ severity: 'major', problem: 'short', file: 'a.js' }] }],
    }),
  })
  try {
    const view = collect(third.render())
    assert.equal(view.buttons.some(b => hasClass(b, 'agy-orch-finding-toggle')), false)
    assert.equal(hasClass(view.nodes.find(n => hasClass(n, 'agy-orch-finding-text')), 'agy-orch-finding-text-clamped'), false)
  } finally {
    third.shim.unmountAll()
  }
})

test('UI-07: review rounds render as a verdict-coloured timeline and switching rounds is local', () => {
  const snapshot = reviewSnapshot()
  const { shim, render } = panelHarness({ snapshot })
  try {
    let view = collect(render())
    const chips = () => collect(render()).nodes.filter(n => hasClass(n, 'agy-orch-timeline-chip'))
    assert.equal(chips().length, 3)
    assert.deepEqual(chips().map(c => c.props['data-verdict']), ['fail', 'fail', 'notes'])
    assert.deepEqual(chips().map(c => c.props['data-active']), ['false', 'false', 'true'], 'the newest round is selected by default')
    assert.ok(chips().every(c => collect(c).nodes.some(n => hasClass(n, 'agy-orch-timeline-dot'))))
    assert.deepEqual(chips().map(c => c.props['aria-pressed']), ['false', 'false', 'true'], 'the selected round is exposed to assistive tech')
    assert.match(textOf(chips()[2]), /orchReviewNotes/)
    // Click the first round: the displayed summary changes, no fetch is issued.
    let fetches = 0
    const prevFetch = globalThis.fetch
    globalThis.fetch = async () => { fetches += 1; throw new Error('no request expected') }
    try {
      chips()[0].props.onClick()
      view = collect(render())
      assert.equal(chips()[0].props['data-active'], 'true')
      assert.equal(chips()[2].props['data-active'], 'false')
      const review = view.nodes.find(n => hasClass(n, 'agy-orch-review'))
      assert.match(textOf(review), /first failure/)
      assert.equal(fetches, 0, 'switching rounds must not issue a request')
    } finally {
      if (prevFetch === undefined) delete globalThis.fetch
      else globalThis.fetch = prevFetch
    }
  } finally {
    shim.unmountAll()
  }
})

test('UI-15: the review summary paragraph has its own class and is not the sticky panel header', () => {
  const snapshot = baseSnapshot({
    reviewHistory: [{ cycle: 1, round: 1, verdict: 'pass', summary: 'REVIEW_SUMMARY_MARKER', findings: [] }],
  })
  const { shim, render } = panelHarness({ snapshot })
  try {
    const view = collect(render())
    const review = view.nodes.find(n => hasClass(n, 'agy-orch-review'))
    assert.ok(review, 'the review section renders')
    const inner = collect(review)
    const summary = inner.nodes.find(n => hasClass(n, 'agy-orch-review-summary'))
    assert.ok(summary, 'the review paragraph gets its dedicated class')
    assert.ok(textOf(summary).includes('REVIEW_SUMMARY_MARKER'))
    assert.equal(
      inner.nodes.some(n => hasClass(n, 'agy-orch-summary')),
      false,
      'the review paragraph must not reuse the sticky panel-header class',
    )
  } finally {
    shim.unmountAll()
  }
})

test('UI-16: conclusion/process/config tabs switch with ARIA and keyboard, and keep their tab across polls', () => {
  const snapshot = baseSnapshot({
    live: { status: 'running', activity: { index: 2, type: 'tool', state: 'ACTIVE', text: 'working' } },
    calls: [{ id: 'c1', tier: 'plan', state: 'done' }],
    steps: [{ id: 's1', tool: 'read', state: 'DONE', ms: 10 }],
    reviewHistory: [{ cycle: 1, round: 1, verdict: 'fail', summary: 'bad', findings: [{ severity: 'major', problem: 'p' }] }],
    gate: { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 1, rounds: 1, reviewing: 0, unresolved: [{ severity: 'major', problem: 'p' }] },
    todos: [{ status: 'completed', content: 'a' }],
  })
  const { shim, render } = panelHarness({ snapshot })
  const tabs = () => nodesWithClass(collect(render()), 'agy-orch-tab')
  try {
    let view = collect(render())
    assert.deepEqual(tabs().map(tab => tab.props['data-tab']), ['conclusion', 'process', 'config'])
    assert.equal(tabs().length, 3)
    for (const tab of tabs()) {
      assert.equal(tab.props.role, 'tab')
      assert.equal(tab.props.id, `agy-orch-tab-${tab.props['data-tab']}`)
      assert.equal(tab.props['aria-controls'], `agy-orch-panel-${tab.props['data-tab']}`)
      assert.equal(typeof tab.props['aria-selected'], 'string')
    }
    assert.equal(tabs()[0].props['aria-selected'], 'true')
    assert.equal(tabs()[0].props.tabIndex, 0)
    assert.equal(tabs()[1].props.tabIndex, -1)
    assert.match(textOf(tabs()[0]), /orchTabConclusion/)
    assert.match(textOf(tabs()[0]), /1/, 'the conclusion tab carries the unresolved count badge')
    assert.ok(nodesWithClass(collect(tabs()[1]), 'agy-orch-tab-live').length === 1, 'the process tab shows a live dot')
    const announce = view.nodes.find(n => n.props?.role === 'status' && n.props?.['aria-live'] === 'polite')
    assert.ok(announce, 'state changes get a polite live region')
    assert.match(textOf(announce), /orchLive/)
    assert.match(textOf(announce), /orchGateFail/)
    const panels = () => nodesWithClass(view, 'agy-orch-tabpanel')
    view = collect(render())
    assert.deepEqual(panels().map(p => [p.props.id, p.props.hidden]), [
      ['agy-orch-panel-conclusion', false],
      ['agy-orch-panel-process', true],
      ['agy-orch-panel-config', true],
    ])
    assert.equal(panels()[0].props.role, 'tabpanel')
    assert.equal(panels()[0].props['aria-labelledby'], 'agy-orch-tab-conclusion')

    // Clicking 过程 reveals only that panel.
    tabs()[1].props.onClick()
    view = collect(render())
    assert.equal(tabs()[1].props['aria-selected'], 'true')
    assert.equal(tabs()[0].props['aria-selected'], 'false')
    assert.equal(panels().find(p => p.props.id === 'agy-orch-panel-process').props.hidden, false)
    assert.equal(panels().find(p => p.props.id === 'agy-orch-panel-conclusion').props.hidden, true)
    // A poll result for the same session must not snap the reader back.
    view = collect(render({ ...snapshot, usage: { calls: 9, input: 10, output: 1, cached: 0 } }))
    assert.equal(tabs()[1].props['aria-selected'], 'true')

    // Each tab remembers its own scrollTop; a new session resets it.
    const scroller = view.nodes.find(n => hasClass(n, 'agy-orch')).props.ref.current
    assert.ok(scroller && typeof scroller.scrollTop === 'number', 'the panel root ref is attached')
    scroller.scrollTop = 90
    tabs()[0].props.onClick()
    view = collect(render())
    assert.equal(scroller.scrollTop, 0, 'conclusion starts at its own saved offset')
    scroller.scrollTop = 150
    tabs()[1].props.onClick()
    view = collect(render())
    assert.equal(scroller.scrollTop, 90, 'process restores the offset it had when leaving')
    scroller.scrollTop = 60

    // Roving tab: ArrowRight moves 过程 → 配置; Home/End jump to the ends.
    let prevented = 0
    tabs()[1].props.onKeyDown({ key: 'ArrowRight', preventDefault: () => { prevented += 1 } })
    assert.equal(prevented, 1)
    view = collect(render())
    assert.equal(tabs()[2].props['aria-selected'], 'true')
    tabs()[2].props.onKeyDown({ key: 'Home', preventDefault() {} })
    view = collect(render())
    assert.equal(tabs()[0].props['aria-selected'], 'true')
    tabs()[0].props.onKeyDown({ key: 'End', preventDefault() {} })
    view = collect(render())
    assert.equal(tabs()[2].props['aria-selected'], 'true')
    // A different session starts on the conclusion tab again, at the top.
    view = collect(render({ ...snapshot, sessionId: 'session-another' }))
    assert.equal(tabs()[0].props['aria-selected'], 'true')
    assert.equal(scroller.scrollTop, 0, 'a session switch clears the saved scroll offset')
  } finally {
    shim.unmountAll()
  }
})

test('UI-18: the gate links to the single findings list, plan progress folds the plan, and empty state offers a CTA', () => {
  const snapshot = baseSnapshot({
    calls: [{ id: 'c1', tier: 'plan', state: 'done' }],
    steps: [{ id: 's1', tool: 'read', state: 'DONE', ms: 10 }],
    reviewHistory: [{ cycle: 1, round: 1, verdict: 'fail', summary: 'bad', findings: [{ severity: 'major', problem: 'p1' }, { severity: 'minor', problem: 'p2' }] }],
    gate: { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 1, rounds: 1, reviewing: 0, unresolved: [{ severity: 'major', problem: 'p1' }, { severity: 'minor', problem: 'p2' }] },
    todos: [{ status: 'completed', content: 'a' }, { status: 'pending', content: 'b' }],
    plan: { version: 1, text: 'Plan v1' },
    planHistory: [{ version: 1, text: 'Plan v1' }],
  })
  const { shim, render } = panelHarness({ snapshot })
  try {
    let view = collect(render())
    const gateNode = view.nodes.find(n => hasClass(n, 'agy-orch-gate'))
    assert.ok(gateNode)
    assert.equal(nodesWithClass(collect(gateNode), 'agy-orch-finding').length, 0, 'gate no longer repeats finding rows')
    assert.match(textOf(gateNode), /orchGateUnresolved \(2\)/)
    const gateView = collect(gateNode)
    const link = gateView.buttons.find(b => hasClass(b, 'agy-orch-gate-review-link'))
    assert.ok(link, 'the gate card links to the review list')
    assert.equal(textOf(link), 'orchGateViewReview')
    assert.equal(nodesWithClass(view, 'agy-orch-finding').length, 2, 'the review section is the single source of finding rows')
    assert.equal(view.nodes.find(n => hasClass(n, 'agy-orch-conclusion-grid')).props['data-cols'], '2')
    link.props.onClick() // no DOM in this harness: must stay a safe no-op

    // Folding the review section and using the gate link unfolds it again.
    const reviewToggle = () => collect(render()).buttons.find(b => hasClass(b, 'agy-orch-sec-toggle') && textOf(b).includes('orchReview'))
    reviewToggle().props.onClick()
    view = collect(render())
    assert.equal(view.nodes.find(n => n.props['data-sec'] === 'review').props['data-open'], 'false')
    const foldedLink = collect(view.nodes.find(n => hasClass(n, 'agy-orch-gate'))).buttons.find(b => hasClass(b, 'agy-orch-gate-review-link'))
    foldedLink.props.onClick()
    view = collect(render())
    assert.equal(view.nodes.find(n => n.props['data-sec'] === 'review').props['data-open'], 'true', 'the gate link unfolds the review section')

    const planSec = view.nodes.find(n => n.props['data-sec'] === 'plan')
    assert.ok(planSec, 'plan and checklist share one plan-progress section')
    assert.match(textOf(planSec), /orchPlanProgress/)
    assert.match(textOf(planSec), /orchTodoProgress 1\/2/)
    const planView = collect(planSec)
    const bar = planView.nodes.find(n => hasClass(n, 'agy-orch-progressbar'))
    assert.ok(bar)
    assert.equal(bar.props['aria-valuenow'], 50)
    assert.ok(planView.nodes.some(n => n.type === 'details' && hasClass(n, 'agy-orch-plan-details')), 'the full plan is folded')
    assert.equal(planView.nodes.some(n => n.props['data-sec'] === 'todos'), false, 'todos no longer render as their own accordion')
  } finally {
    shim.unmountAll()
  }

  // A durable gate can outlive its review history: without a review section,
  // the gate must fall back to showing its unresolved findings (no dead link).
  const noHistory = panelHarness({
    snapshot: baseSnapshot({
      gate: { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 1, reviewing: 0, unresolved: [{ severity: 'major', problem: 'durable blocker' }] },
      reviewHistory: [],
    }),
  })
  try {
    const view = collect(noHistory.render())
    const gate = view.nodes.find(n => hasClass(n, 'agy-orch-gate'))
    assert.equal(nodesWithClass(collect(gate), 'agy-orch-finding').length, 1, 'the gate shows findings when there is no review section')
    assert.ok(textOf(gate).includes('durable blocker'))
    assert.equal(collect(gate).buttons.some(b => hasClass(b, 'agy-orch-gate-review-link')), false, 'no dead review link without review history')
  } finally {
    noHistory.shim.unmountAll()
  }

  // Jumping from the gate to review always shows the newest round.
  const twoRounds = panelHarness({
    snapshot: baseSnapshot({
      gate: { state: 'fail', dirty: 1, cwds: ['/r'], epoch: 2, rounds: 2, reviewing: 0, unresolved: [{ severity: 'major', problem: 'p' }] },
      reviewHistory: [
        { cycle: 1, round: 1, verdict: 'fail', summary: 'OLDER_SUMMARY', findings: [{ severity: 'major', problem: 'old' }] },
        { cycle: 1, round: 2, verdict: 'pass', summary: 'LATEST_SUMMARY', findings: [] },
      ],
    }),
  })
  try {
    let rv = collect(twoRounds.render())
    const chips = rv.buttons.filter(b => hasClass(b, 'agy-orch-timeline-chip'))
    assert.equal(chips.length, 2)
    chips[0].props.onClick()
    rv = collect(twoRounds.render())
    assert.ok(textOf(rv.nodes.find(n => hasClass(n, 'agy-orch-review'))).includes('OLDER_SUMMARY'))
    const link = collect(rv.nodes.find(n => hasClass(n, 'agy-orch-gate'))).buttons.find(b => hasClass(b, 'agy-orch-gate-review-link'))
    link.props.onClick()
    rv = collect(twoRounds.render())
    assert.ok(textOf(rv.nodes.find(n => hasClass(n, 'agy-orch-review'))).includes('LATEST_SUMMARY'), 'the gate jump resets to the latest round')
  } finally {
    twoRounds.shim.unmountAll()
  }

  let clicks = 0
  const emptySnapshot = baseSnapshot({ gate: undefined, calls: [], steps: [], reviewHistory: [], plan: undefined, todos: [] })
  const second = panelHarness({ snapshot: emptySnapshot, options: { onOpenSettings: () => { clicks += 1 } } })
  try {
    const view = collect(second.render())
    const empty = nodesWithClass(view, 'agy-orch-empty')[0]
    assert.ok(empty, 'an empty task keeps the empty state')
    assert.ok(textOf(empty).includes('orchEmpty'))
    assert.ok(textOf(empty).includes('orchEmptyHint'))
    // UI-26: the config tab keeps the single main edit CTA; the empty state no
    // longer repeats a second generic "open quick config" button.
    const emptyButtons = collect(empty).buttons.filter(b => hasClass(b, 'agy-btn'))
    assert.equal(emptyButtons.length, 0, 'the empty state keeps only its guidance, not a duplicate CTA')
    assert.equal(clicks, 0)
  } finally {
    second.shim.unmountAll()
  }
})

test('UX-17 review tools: search, severity filter, clear and copy-visible compose with evolution chips', async () => {
  const copied = []
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText: async (text) => { copied.push(text) } } },
  })
  const { shim, render } = panelHarness({ snapshot: reviewSnapshot() })
  const tick = () => new Promise(resolve => setImmediate(resolve))
  try {
    let view = collect(render())
    view.buttons.find(b => hasClass(b, 'agy-orch-timeline-chip') && String(b.props.title ?? '').includes('still broken')).props.onClick()
    view = collect(render())
    const reviewOf = () => collect(render()).nodes.find(n => hasClass(n, 'agy-orch-review'))
    const findingCount = () => nodesWithClass(collect(reviewOf()), 'agy-orch-finding-group')
      .reduce((sum, group) => sum + nodesWithClass(collect(group), 'agy-orch-finding').length, 0)
    const search = () => collect(render()).inputs.find(n => hasClass(n, 'agy-orch-review-search'))
    assert.ok(search(), 'the review renders a search field')
    assert.equal(findingCount(), 24)
    search().props.onChange({ target: { value: 'b1' } })
    view = collect(render())
    assert.equal(findingCount(), 1, 'search narrows the active findings')
    assert.match(textOf(reviewOf()), /orchReviewShowing/, 'the result count is announced')
    search().props.onChange({ target: { value: '' } })
    view = collect(render())
    const severityChip = id => collect(render()).buttons.find(b => hasClass(b, 'agy-orch-sev-filter') && b.props['data-severity'] === id)
    assert.ok(severityChip('major'))
    severityChip('major').props.onClick()
    view = collect(render())
    assert.equal(findingCount(), 7, 'severity chips narrow by severity')
    assert.deepEqual(nodesWithClass(collect(reviewOf()), 'agy-orch-finding-group').map(g => g.props['data-sev']), ['major'])
    assert.equal(collect(render()).buttons.some(b => hasClass(b, 'agy-orch-filter-chip') && b.props['aria-pressed'] === 'true'), true, 'evolution chips stay usable beside the severity filter')
    nodesWithClass(collect(reviewOf()), 'agy-orch-review-copyall')[0].props.onClick()
    await tick()
    assert.equal(copied.length, 1)
    assert.match(copied[0], /m0/)
    assert.equal(copied[0].includes('b0'), false, 'copy-all copies only the visible findings')
    const clear = collect(render()).buttons.find(b => hasClass(b, 'agy-orch-review-clear'))
    assert.ok(clear, 'active filters can be cleared in one click')
    clear.props.onClick()
    view = collect(render())
    assert.equal(findingCount(), 24, 'clearing restores all findings')
  } finally {
    shim.unmountAll()
    if (previousNavigator === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', previousNavigator)
  }
})

test('UX-17 panel actions: issues-only process filter, config CTA, inactive-history CTA and summary copy', async () => {
  const copied = []
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText: async (text) => { copied.push(text) } } },
  })
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const clicks = []
  const snapshot = baseSnapshot({
    calls: [
      { id: 'c-done', tier: 'plan', state: 'done', ms: 100 },
      { id: 'c-error', tier: 'review', state: 'error', error: 'boom' },
      { id: 'c-running', tier: 'consult', state: 'running' },
    ],
    steps: [
      { id: 's-done', tool: 'read', state: 'DONE' },
      { id: 's-active', tool: 'grep', state: 'ACTIVE' },
      { id: 's-error', tool: 'bash', state: 'ERROR' },
    ],
    reviewHistory: [{ cycle: 1, round: 1, verdict: 'fail', summary: 'bad', findings: [{ severity: 'major', problem: 'p' }] }],
    usage: { calls: 3, input: 1000, output: 100, cached: 500, thinking: 0 },
    gate: { state: 'fail', dirty: 1, cwds: ['/repo'], epoch: 2, rounds: 1, stalled: false, reviewing: 0, unresolved: [{ severity: 'major', problem: 'p' }], requireReview: true },
  })
  const first = panelHarness({ snapshot, options: { onOpenSettings: () => clicks.push('config') } })
  try {
    let view = collect(first.render())
    const chip = id => collect(first.render()).buttons.find(b => hasClass(b, 'agy-orch-process-chip') && b.props['data-filter'] === id)
    assert.ok(chip('all') && chip('issues'))
    chip('issues').props.onClick()
    view = collect(first.render())
    assert.equal(nodesWithClass(view, 'agy-orch-call').length, 2, 'only running / failed calls stay visible')
    assert.equal(nodesWithClass(view, 'agy-orch-step').length, 2, 'only active / failed steps stay visible')
    chip('all').props.onClick()
    view = collect(first.render())
    assert.equal(nodesWithClass(view, 'agy-orch-call').length, 3)
    assert.deepEqual(nodesWithClass(view, 'agy-orch-step-state').map(node => textOf(node).trim()), ['✓', '◌', '✗'], 'done ticks, active shows a running glyph and failed steps cross')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-step-state').map(node => node.props['data-state']), ['done', 'running', 'error'])
    assert.deepEqual(nodesWithClass(view, 'agy-orch-call-head').map(node => node.props.role), [undefined, 'button', undefined], 'only failed calls are clickable')
    const failedCallHead = () => nodesWithClass(collect(nodesWithClass(view, 'agy-orch-call').find(node => node.props['data-state'] === 'error')), 'agy-orch-call-head')[0]
    assert.equal(failedCallHead().props['aria-expanded'], false)
    failedCallHead().props.onClick()
    view = collect(first.render())
    const callDetails = nodesWithClass(view, 'agy-orch-call-detail')
    assert.equal(callDetails.length, 1)
    assert.equal(textOf(callDetails[0]).trim(), 'boom', 'clicking a failed call shows only its failure message')
    assert.equal(nodesWithClass(collect(callDetails[0]), 'agy-orch-call-metrics').length, 0)
    assert.equal(failedCallHead().props['aria-expanded'], true)
    failedCallHead().props.onKeyDown({ key: 'Enter', preventDefault() {} })
    view = collect(first.render())
    assert.equal(nodesWithClass(view, 'agy-orch-call-detail').length, 0, 'Enter collapses the failure detail again')
    const edit = collect(first.render()).buttons.find(b => hasClass(b, 'agy-orch-config-edit'))
    assert.ok(edit, 'the config tab offers a direct quick-config CTA')
    edit.props.onClick()
    assert.deepEqual(clicks, ['config'])
    const copyButton = collect(first.render()).buttons.find(b => hasClass(b, 'agy-orch-copy-summary'))
    assert.ok(copyButton)
    copyButton.props.onClick()
    await tick()
    assert.equal(copied.length, 1)
    assert.match(copied[0], /orchTab/)
    assert.match(copied[0], /orchUsage:/)
    assert.match(copied[0], /bad/)
    view = collect(first.render())
    assert.match(textOf(view.buttons.find(b => hasClass(b, 'agy-orch-copy-summary'))), /orchSummaryCopied/)
  } finally {
    first.shim.unmountAll()
  }
  const second = panelHarness({
    snapshot: baseSnapshot({ active: false, calls: [{ id: 'c-old', tier: 'plan', state: 'done' }] }),
    options: { onOpenSettings: () => clicks.push('inactive') },
  })
  try {
    const view = collect(second.render())
    const open = view.buttons.find(b => hasClass(b, 'agy-orch-inactive-open'))
    assert.ok(open, 'the inactive-history banner leads back to quick config')
    open.props.onClick()
    assert.deepEqual(clicks, ['config', 'inactive'])
  } finally {
    second.shim.unmountAll()
    if (previousNavigator === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', previousNavigator)
  }
})

// --- v1.2.5 UI-24 / UI-26: fix suggestions, resolved fold, copy reset, focus tier and tool actions ---

test('UI-24: findings render fix suggestions, resolved items fold by default, and copy feedback resets', async () => {
  const copied = []
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { clipboard: { writeText: async (text) => { copied.push(text) } } },
  })
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const snapshot = baseSnapshot({
    reviewHistory: [{
      cycle: 1,
      round: 1,
      verdict: 'fail',
      summary: 'needs fixes',
      findings: [
        { severity: 'major', problem: 'Missing guard', file: 'src/a.js', line: 12, fix: 'Add an explicit null check before reading the value.' },
        { severity: 'minor', problem: 'Typo in label', file: 'src/b.js', fix: 'Rename teh to the.' },
      ],
      resolvedFindings: [{ severity: 'minor', problem: 'Old typo', file: 'src/c.js', fix: 'Use the corrected name.' }],
    }],
  })
  const harness = panelHarness({ snapshot })
  try {
    let view = collect(harness.render())
    const finding = view.nodes.find(n => hasClass(n, 'agy-orch-finding') && textOf(n).includes('Missing guard'))
    assert.ok(finding, 'the finding row renders')
    assert.match(textOf(finding), /Add an explicit null check before reading the value\./)
    assert.ok(nodesWithClass(collect(finding), 'agy-orch-finding-fix').length === 1, 'the fix block sits inside the finding row')

    // Search hits a word that only exists in the fix text and keeps the fix visible.
    const search = () => collect(harness.render()).inputs.find(n => hasClass(n, 'agy-orch-review-search'))
    search().props.onChange({ target: { value: 'explicit null check' } })
    view = collect(harness.render())
    const review = view.nodes.find(n => hasClass(n, 'agy-orch-review'))
    assert.match(textOf(review), /Missing guard/)
    assert.match(textOf(review), /Add an explicit null check/)
    assert.equal(textOf(review).includes('Typo in label'), false, 'the other finding is filtered out')

    // Copying a finding flips the label, then resets automatically after 1800ms.
    const findingCopy = () => collect(harness.render()).nodes.find(n => hasClass(n, 'agy-orch-finding') && textOf(n).includes('Missing guard'))
    const copyBtn = collect(findingCopy()).buttons.find(b => hasClass(b, 'agy-orch-copy'))
    copyBtn.props.onClick()
    await tick()
    assert.equal(copied.length, 1)
    assert.match(copied[0], /src\/a\.js:12/)
    assert.match(copied[0], /Add an explicit null check/)
    view = collect(harness.render())
    assert.match(textOf(view.nodes.find(n => hasClass(n, 'agy-orch-finding'))), /orchCopied/)
    await wait(1900)
    view = collect(harness.render())
    assert.equal(textOf(view.nodes.find(n => hasClass(n, 'agy-orch-finding'))).includes('orchCopied'), false, 'the copied label resets after 1800ms')

    // Copy-all and fix-prompt both use the shared feedback hook and reset on filter change.
    search().props.onChange({ target: { value: '' } })
    view = collect(harness.render())
    const copyAll = () => collect(harness.render()).buttons.find(b => hasClass(b, 'agy-orch-review-copyall'))
    copyAll().props.onClick()
    await tick()
    assert.equal(copied.length, 2)
    view = collect(harness.render())
    assert.match(textOf(copyAll()), /orchAllCopied/)
    const severity = collect(harness.render()).buttons.find(b => hasClass(b, 'agy-orch-sev-filter') && b.props['data-severity'] === 'major')
    severity.props.onClick()
    view = collect(harness.render())
    assert.match(textOf(copyAll()), /orchCopyAllFindings/, 'changing a filter resets the copied label immediately')

    const fixPrompt = () => collect(harness.render()).buttons.find(b => hasClass(b, 'agy-orch-review-copyfix'))
    assert.ok(fixPrompt(), 'the review toolbar offers copy as fix instructions')
    fixPrompt().props.onClick()
    await tick()
    assert.equal(copied.length, 3)
    assert.match(copied[2], /# orchFixPromptTitle/)
    assert.match(copied[2], /src\/a\.js:12/)
    assert.match(copied[2], /Missing guard/)
    assert.match(copied[2], /orchFixPromptFix: Add an explicit null check before reading the value\./)
    view = collect(harness.render())
    assert.match(textOf(fixPrompt()), /orchFixPromptCopied/)

    // Resolved findings live inside a default-collapsed success card.
    const resolved = view.nodes.find(n => hasClass(n, 'agy-orch-resolved'))
    assert.ok(resolved && resolved.type === 'details', 'resolved findings fold in a native details card')
    assert.equal(resolved.props.open, undefined, 'the resolved card starts collapsed')
    assert.match(textOf(resolved), /orchResolved \(1\)/)
    const resolvedRow = collect(resolved).nodes.find(n => hasClass(n, 'agy-orch-finding-resolved'))
    assert.ok(resolvedRow, 'resolved rows carry the completion state')
    assert.equal(resolvedRow.props['data-resolved'], 'true')
    assert.ok(nodesWithClass(collect(resolvedRow), 'agy-orch-resolved-mark').length === 1)
  } finally {
    harness.shim.unmountAll()
    if (previousNavigator === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', previousNavigator)
  }
})

test('UI-26: seats focus their tier, the config page keeps one main CTA, and the running tool card opens the panel', async () => {
  const opened = []
  const snapshot = baseSnapshot({
    reviewHistory: [{
      cycle: 1,
      round: 1,
      verdict: 'fail',
      findings: [{ severity: 'major', problem: 'Bad state', file: 'src/a.js', line: 4, fix: 'Reset the state.' }],
    }],
  })
  const calls = []
  const harness = panelHarness({
    snapshot,
    services: { sidebarRight: { openTab() { opened.push(['openTab']) }, openTabIn(sid, kind) { opened.push([sid, kind]) } } },
    options: { onOpenSettings: (tier) => calls.push(tier) },
  })
  try {
    let view = collect(harness.render())
    // Config tab: exactly one generic main edit CTA.
    const configTab = collect(view.nodes.find(n => n.props?.id === 'agy-orch-panel-config'))
    const editButtons = configTab.buttons.filter(b => hasClass(b, 'agy-orch-config-edit'))
    assert.equal(editButtons.length, 1, 'the config page keeps a single main edit entry')
    editButtons[0].props.onClick()
    assert.deepEqual(calls, [undefined], 'the main edit entry opens without a tier focus')
    // Seat rows hand their tier to openDialog (focusTier linkage).
    const seats = collect(view.nodes.find(n => n.props?.id === 'agy-orch-panel-config')).buttons.filter(b => hasClass(b, 'agy-orch-seat'))
    assert.equal(seats.length, 3)
    const reviewSeat = seats.find(b => b.props['data-tier'] === 'review')
    reviewSeat.props.onClick()
    assert.deepEqual(calls.slice(-1), ['review'], 'clicking the review seat forwards focusTier=review')

    // Running tool card: sidebarReady is true, so "看编排" renders beside abort and calls openPanel.
    const entry = harness.registered.find(item => item.name === 'tool.call.toolview' && item.key === 'agy_consult')
    assert.ok(entry, 'the consult tool view is registered')
    const renderTool = (key, props) => {
      const target = harness.registered.find(item => item.name === 'tool.call.toolview' && item.key === key)
      const element = target.component(props)
      harness.shim.begin()
      return element.type({ ...element.props })
    }
    const running = renderTool('agy_consult', {
      sessionId: 'session-panel-v121',
      block: { args: { text: () => undefined } },
      useDisclosure: () => ({ expanded: false, toggle: () => {} }),
    })
    const runningView = collect(running)
    const openPanelBtn = runningView.buttons.find(b => hasClass(b, 'agy-tool-open-panel'))
    assert.ok(openPanelBtn, 'the running card offers the open-panel action when a sidebar exists')
    openPanelBtn.props.onClick()
    assert.deepEqual(opened.at(-1), ['session-panel-v121', 'agy-mode/orchestration'])

    // Settled non-error review with structured findings folds raw output by default and copies it.
    const raw = [
      'agy review: FAIL — 1 finding remaining (round 1)',
      'Bad state.',
      '- [major] Bad state (src/a.js:4)',
      '  fix: Reset the state.',
      '',
      'scope: diff · agy so far: 1 call(s)',
    ].join('\n')
    const copied = []
    const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (text) => { copied.push(text) } } } })
    try {
      const settled = renderTool('agy_review', {
        sessionId: 'session-panel-v121',
        block: { kind: 'tool-result', isError: false, call: { name: 'agy_review', argsRaw: JSON.stringify({ requirements: 'check' }) }, content: [{ type: 'text', text: raw }] },
        useDisclosure: () => ({ expanded: true, toggle: () => {} }),
      })
      const settledView = collect(settled)
      const details = settledView.nodes.find(n => n.type === 'details' && hasClass(n, 'agy-tool-raw'))
      assert.ok(details, 'structured review raw output is folded in details')
      assert.equal(details.props.open, undefined, 'raw output is collapsed by default')
      assert.match(textOf(details), /scope: diff/)
      const copyOutput = settledView.buttons.find(b => hasClass(b, 'agy-tool-copy'))
      assert.ok(copyOutput, 'the tool card offers a copy output action')
      copyOutput.props.onClick()
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(copied.length, 1)
      assert.equal(copied[0], raw)
    } finally {
      if (previousNavigator === undefined) delete globalThis.navigator
      else Object.defineProperty(globalThis, 'navigator', previousNavigator)
    }
  } finally {
    harness.shim.unmountAll()
  }
})

test('UI-29/30: compact sticky top follows scroll, filter bar wraps, metadata stacks toggle and step roles render', () => {
  const opened = []
  const snapshot = baseSnapshot({
    live: { status: 'running', activity: { kind: 'step', index: 1 } },
    seats: [
      { tier: 'plan', model: 'gemini-4-hydrogen', effort: 'high', enabled: true, live: true, modelSource: 'session' },
      { tier: 'consult', model: 'gemini-3.8-flash', effort: 'low', enabled: true, modelSource: 'default' },
      { tier: 'review', model: 'gemini-4-neon-high', effort: 'high', enabled: true, modelSource: 'cli' },
    ],
    calls: [{
      id: 'call-1', tier: 'review', state: 'done', model: 'gemini-4-neon-high', effort: 'high', ms: 1200,
      tokens: { input: 100, output: 20, cached: 40, thinking: 12 },
    }],
    steps: [
      { id: 'step-1', seat: 'planner', tool: 'read_file', brief: 'src/a.js', state: 'DONE', startedAt: 1, endedAt: 2 },
      { id: 'step-2', tool: 'bash', brief: 'npm test', state: 'ERROR', startedAt: 1, endedAt: 2, detail: '1 failed' },
    ],
    reviewHistory: [{
      cycle: 1, round: 1, verdict: 'fail', summary: 'needs work',
      findings: [
        { severity: 'blocker', problem: 'Missing guard', file: 'src/a.js', line: 3, fix: 'Validate input', evolution: 'new' },
        { severity: 'major', problem: 'Slow path', file: 'src/b.js', line: 8, fix: 'Cache result', evolution: 'persisted' },
      ],
      resolvedFindings: [{ severity: 'nit', problem: 'Typo', evolution: 'new' }],
    }],
    gate: {
      state: 'fail', dirty: 1, cwds: ['/repo'], epoch: 2, rounds: 1, stalled: false, reviewing: 0,
      unresolved: [{ severity: 'blocker', problem: 'Missing guard' }], requireReview: true,
    },
  })
  const harness = panelHarness({ snapshot, options: { onOpenSettings: tier => opened.push(tier) } })
  try {
    let view = collect(harness.render())
    const root = () => view.nodes.find(node => hasClass(node, 'agy-orch'))
    const top = () => nodesWithClass(collect(harness.render()), 'agy-orch-top')[0]
    assert.ok(typeof root().props.onScroll === 'function', 'the panel root listens to its own scroll')
    assert.equal(top().props['data-compact'], 'false')
    root().props.onScroll({ currentTarget: { scrollTop: 80 } })
    view = collect(harness.render())
    assert.equal(top().props['data-compact'], 'true', 'scrolling past 36px compacts the sticky header')
    assert.equal(nodesWithClass(view, 'agy-orch-compactstatus').length, 1)
    root().props.onScroll({ currentTarget: { scrollTop: 4 } })
    view = collect(harness.render())
    assert.equal(top().props['data-compact'], 'false', 'scrolling back to the top restores the full summary')

    assert.equal(nodesWithClass(view, 'agy-orch-filterbar').length, 1, 'evolution and severity chips share one scrollable bar')
    const search = view.inputs.find(node => hasClass(node, 'agy-orch-review-search'))
    assert.ok(search)
    search.props.onChange({ target: { value: 'Missing' } })
    view = collect(harness.render())
    assert.equal(nodesWithClass(view, 'agy-orch-review-searchwrap').length, 1, 'search icon/input/clear share a wrapper')
    const clear = view.buttons.find(button => hasClass(button, 'agy-orch-review-search-clear'))
    assert.ok(clear, 'a non-empty search gets an inline clear button')
    clear.props.onClick()
    view = collect(harness.render())
    assert.equal(view.buttons.some(button => hasClass(button, 'agy-orch-review-search-clear')), false)
    assert.equal(view.inputs.find(node => hasClass(node, 'agy-orch-review-search')).props.value, '')

    const meta = nodesWithClass(view, 'agy-orch-finding-meta')[0]
    assert.ok(meta, 'finding tags are wrapped in a metadata stack')
    assert.equal(meta.props['data-open'], 'false')
    meta.props.onClick({ stopPropagation() {} })
    view = collect(harness.render())
    assert.equal(nodesWithClass(view, 'agy-orch-finding-meta')[0].props['data-open'], 'true', 'tap / click expands the stack')
    nodesWithClass(view, 'agy-orch-finding-meta')[0].props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
    view = collect(harness.render())
    assert.equal(nodesWithClass(view, 'agy-orch-finding-meta')[0].props['data-open'], 'false', 'Escape collapses the stack')

    const roles = nodesWithClass(view, 'agy-orch-step-role')
    assert.deepEqual(roles.map(node => node.props['data-role']), ['planner', 'executor'])
    assert.deepEqual(roles.map(node => textOf(node).trim()), ['orchRolePlanner', 'orchRoleExecutor'])
    assert.equal(nodesWithClass(view, 'agy-orch-step-dot').length, 0, 'step rows carry no leading colour badge')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-step-index').map(node => textOf(node).trim()), ['1', '2'], 'step rows show their sequence number')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-step-state').map(node => textOf(node).trim()), ['✓', '✗'], 'done steps tick and failed steps cross')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-step-state').map(node => node.props['data-state']), ['done', 'error'])
    assert.equal(nodesWithClass(view, 'agy-orch-step-detail').length, 0, 'details stay collapsed until a row is clicked')
    assert.ok(nodesWithClass(view, 'agy-orch-step').every(row => row.props.role === 'button' && row.props['aria-expanded'] === false))
    assert.match(textOf(nodesWithClass(view, 'agy-orch-step-detail-inline')[0]), /1 failed/, 'failure detail stays inline within the single-line summary')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-step').map((row) => {
      const state = nodesWithClass(collect(row), 'agy-sr-only')[0]
      return state === undefined ? undefined : textOf(state).trim()
    }), ['orchStepDone', 'orchStepError'], 'step state stays available to assistive tech without a visible badge')
    nodesWithClass(view, 'agy-orch-step')[1].props.onClick()
    view = collect(harness.render())
    let details = nodesWithClass(view, 'agy-orch-step-detail')
    assert.equal(details.length, 1)
    assert.match(textOf(details[0]), /bash/)
    assert.match(textOf(details[0]), /npm test/)
    assert.match(textOf(details[0]), /1 failed/)
    assert.equal(nodesWithClass(view, 'agy-orch-step')[1].props['aria-expanded'], true)
    nodesWithClass(view, 'agy-orch-step')[1].props.onKeyDown({ key: 'Enter', preventDefault() {} })
    view = collect(harness.render())
    assert.equal(nodesWithClass(view, 'agy-orch-step-detail').length, 0, 'Enter toggles the detail closed again')
    nodesWithClass(view, 'agy-orch-step')[0].props.onClick()
    view = collect(harness.render())
    details = nodesWithClass(view, 'agy-orch-step-detail')
    assert.equal(details.length, 1)
    assert.match(textOf(details[0]), /src\/a\.js/, 'every step row opens its full detail, not only failures')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-call-index').map(node => textOf(node).trim()), ['1'], 'call rows show their sequence number')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-call-state').map(node => textOf(node).trim()), ['✓'], 'call rows keep the CallRow status glyph')
    const callHead = nodesWithClass(view, 'agy-orch-call-head')[0]
    assert.equal(callHead.props.role, undefined, 'a successful call is not clickable')
    assert.equal(callHead.props.onClick, undefined)
    assert.equal(nodesWithClass(view, 'agy-orch-call-detail').length, 0)
    const inlineMetrics = nodesWithClass(view, 'agy-orch-call-metrics')
    assert.equal(inlineMetrics.length, 1, 'token metrics render inline on the call row, not in a second line')
    assert.ok(collect(callHead).nodes.some(node => hasClass(node, 'agy-orch-call-metrics')), 'the metrics live inside the call head')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-call-metric').map(node => textOf(node).trim()), [
      '100 orchTokIn',
      '· orchTokCached 29% (40)',
      '· 20 orchTokOut',
      '· 12 orchTokThinking',
    ], 'input, cache hit, output and thinking stay directly visible in one line')
    assert.deepEqual(nodesWithClass(view, 'agy-orch-call-metric').map(node => node.props['data-hit']), [undefined, true, undefined, undefined])
    assert.equal(nodesWithClass(view, 'agy-orch-seat-meta').length, 3, 'every seat carries a stacked tag group')
    const seat = nodesWithClass(view, 'agy-orch-seat')[0]
    seat.props.onClick({
      target: { closest: selector => (selector === '.agy-orch-seat-meta' ? {} : null) },
      currentTarget: { closest: () => null },
      stopPropagation() {},
    })
    view = collect(harness.render())
    assert.equal(nodesWithClass(view, 'agy-orch-seat-meta')[0].props['data-open'], 'true')
    assert.deepEqual(opened, [], 'expanding seat metadata does not open the quick-config dialog')
    assert.equal(nodesWithClass(view, 'agy-orch-activity')[0].props['data-live'], 'true')
    assert.ok(nodesWithClass(view, 'agy-accordion-inner').length > 0, 'panel sections render inside the grid-rows accordion wrapper')
  } finally {
    harness.shim.unmountAll()
  }
})
