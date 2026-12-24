/**
 * QA-06 smoke probe — a throwaway Host row for the isolated smoke profile.
 *
 * It exists only so the smoke run can exercise cross-mode activation with
 * *real* DSH sessions: `/api/agy-mode/config` resolves `active` / `activeSource`
 * from `session.header.agentPreset` and the task root, so the API layer cannot
 * be checked without sessions that were actually created by DSH's Agent
 * runtime. This row creates them inside the same web process that serves the
 * routes, then writes their ids to `QA06_PROBE_OUT` for the smoke script.
 *
 * It never touches the plugin under test: it only calls `ctx.agents.create`
 * and `ctx.agentPresets.mount`, the two calls DSH's own `dsh-cua-mcp` uses
 * (`@deepseek-ai/dsh-cua-mcp/lib/index.js:255-267`).
 *
 * Its second job is the one that closes the review's M1 finding: the HTTP
 * routes the smoke exercises are registered by `agy-planner-config` alone, so
 * every route check would still pass with `agy-planner` (the ~3.9k-line plugin
 * body) completely dead. This row therefore reads the evidence only that row
 * can produce, through the real Host services `index.js` itself uses:
 *   - the five `agy_*` tools exist in an activated Session's tool catalog and
 *     are hidden from an inactive one (`tools.getAll`, `tools.register`,
 *     `tools.restrict` — ARCH-05);
 *   - `agyRuntimeState` carries the orchestration controls `agy-planner`
 *     publishes (`runtimeState.controls`);
 *   - the collaboration guidance and startup-policy contexts are registered on
 *     `systemPrompt` and render only for an activated Session (ARCH-04).
 * None of that is reachable when `index.js` fails to activate, which is what
 * makes the smoke fail instead of showing a false green.
 *
 * Two DSH behaviours shape this file:
 *   - `ctx.inject` re-runs whenever a dependency service is replaced, so the
 *     body is idempotent: an existing session is reused, not re-created.
 *   - `agentPresets.list()` is async on every supported release (`0.3.0-rc.4`
 *     already was), so the roster is awaited and shape-checked before it is read.
 */

import { mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

export const name = 'qa06-probe'

/** Host services this row needs before it can run. */
export const inject = ['agents']

/** Presets created when the environment does not narrow the list. */
const DEFAULT_PRESETS = ['standard', 'ptc', 'cordis', 'minimal']

/** The five tools `agy-planner` contributes at the Host layer (ARCH-01/05). */
const AGY_TOOLS = ['agy_consult', 'agy_review', 'agy_models', 'agy_routes', 'agy_delegation_budget']

/** Prompt contexts (and their variable) `agy-planner` registers while active (ARCH-04). */
const PROMPT_CONTEXTS = ['agy-mode-collaboration', 'agy-mode-startup-policy']
const PROMPT_VARIABLE = 'agy_startup_policy'

/** Controls `agy-planner` publishes on `agyRuntimeState` for the panel. */
const ORCHESTRATION_CONTROLS = ['interrupt', 'resetConversation', 'acceptStalled', 'resetRounds']

/**
 * Methods of the shared record `agy-planner` consumes from `agy-planner-config`
 * (ARCH-03/06): the route/budget overrides and the orchestration registry.
 */
const RUNTIME_METHODS = ['beginCall', 'syncRoot', 'getActivation', 'setActivation', 'onActivationChange']

/** The Session whose activation this probe toggles to compare both catalog states. */
const TOGGLE_SESSION = 'qa06-standard'

/** A preset that stays inactive for the whole run, used for the negative render. */
const INACTIVE_SESSION = 'qa06-cordis'

/**
 * Write the probe result atomically so the smoke script never reads a partial file.
 * @param path - destination JSON path.
 * @param value - serializable result.
 */
function writeResult(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(value, undefined, 2)}\n`)
  renameSync(temporary, path)
}

/**
 * Normalize an unknown thrown value into a one-line message.
 * @param error - the caught value.
 * @returns its message.
 */
function messageOf(error) {
  return String(error?.message ?? error)
}

/**
 * Wait until `predicate` returns a truthy value or the deadline passes.
 *
 * The planner lifts a Session's tool restriction from an activation listener,
 * so the new catalog can be observed one tick later; polling keeps the check
 * evidence-based instead of assuming synchronous delivery.
 * @param predicate - evaluated every `stepMs`; its truthy value is returned.
 * @param timeoutMs - deadline in milliseconds.
 * @param stepMs - polling interval.
 * @returns the last truthy value, or undefined.
 */
async function waitFor(predicate, timeoutMs, stepMs = 100) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value) return value
    await new Promise(done => setTimeout(done, stepMs))
  }
  return undefined
}

/**
 * Create one Agent (and therefore one real Session) under a given preset.
 *
 * A session that already exists is reported as `reused`: the second injection of
 * this row, and the boot after a restart, both find the sessions their earlier
 * run left behind, and that is the state under test rather than a failure.
 * @param scope - the injected context carrying `agents` / `agentPresets`.
 * @param input - session id, metadata and the preset to mount.
 * @returns a plain descriptor of what was created, or the error text.
 */
async function createSession(scope, input) {
  const agents = scope.get('agents')
  const presets = scope.get('agentPresets')
  try {
    const handle = await agents.create({
      sessionId: input.sessionId,
      meta: input.meta,
      setup: async (agentCtx) => {
        if (input.mountPreset !== undefined) await presets.mount(agentCtx, input.mountPreset)
      },
    })
    return { ok: true, sessionId: input.sessionId, agentId: handle?.agent?.id }
  } catch (error) {
    const message = String(error?.message ?? error)
    if (/already exists/i.test(message)) return { ok: true, reused: true, sessionId: input.sessionId }
    return { ok: false, sessionId: input.sessionId, error: message }
  }
}

/**
 * Read one Agent's tool catalog as the model would see it.
 *
 * `getAll` is the same call `index.js` itself makes to decide whether a mode can
 * delegate, so this is the production view rather than a probe-only shortcut.
 * The five `agy_*` names are reported individually: a catalog that hides them
 * (inactive Session) and one that shows them (activated Session) are the two
 * halves of the ARCH-05 evidence.
 * @param tools - the `tools` service.
 * @param agent - the live Agent whose catalog is read.
 * @param label - session id, used only in error text.
 * @returns catalog size, the agy_* verdict and the full name list.
 */
function readCatalog(tools, agent, label) {
  const catalog = { entries: undefined, names: undefined, agy: {}, error: undefined }
  if (tools === undefined || tools === null || typeof tools.getAll !== 'function') {
    catalog.error = `tools service unavailable while reading ${label}`
    return catalog
  }
  try {
    const list = tools.getAll(agent)
    const names = (Array.isArray(list) ? list : [])
      .map(entry => entry?.name)
      .filter(entryName => typeof entryName === 'string')
    catalog.entries = names.length
    catalog.names = names
    for (const toolName of AGY_TOOLS) catalog.agy[toolName] = names.includes(toolName)
  } catch (error) {
    catalog.error = `getAll(${label}): ${messageOf(error)}`
  }
  return catalog
}

/**
 * Read the names the Host layer registers, as a scope may restrict them.
 *
 * `names()` exists on both the 0.3 and 0.4 tool service, while the more precise
 * `getRegistration()` is 0.4-only, so this is the version-neutral proof that
 * `agy-planner` ran its `ctx.tools.register` calls. `restrictable` is what an
 * Agent inherits before its own restrictions, which is exactly the set the five
 * tools must appear in; an Agent's `getAll` catalog is used for the hiding half.
 * @param tools - the `tools` service.
 * @param agent - the Agent whose inherited names are read.
 * @returns the API in use and the per-name verdict.
 */
function readRegistrations(tools, agent) {
  const evidence = { api: undefined, agy: {}, known: undefined, error: undefined }
  const readNames = (scope, label) => {
    const names = tools.names(scope)
    const all = names?.restrictable instanceof Set ? [...names.restrictable] : []
    if (label === 'unscoped') evidence.known = all.length
    return all
  }
  const apis = []
  if (typeof tools?.names === 'function') apis.push('names')
  if (typeof tools?.getRegistration === 'function') apis.push('getRegistration')
  evidence.api = apis.join('+') || 'none'
  let inherited = []
  try {
    inherited = readNames(undefined, 'unscoped')
  } catch (error) {
    evidence.error = `names(unscoped): ${messageOf(error)}`
  }
  for (const toolName of AGY_TOOLS) {
    let registered = inherited.includes(toolName)
    // A 0.4 host answers the same question directly; either answer is proof.
    if (!registered && typeof tools.getRegistration === 'function') {
      try {
        registered = tools.getRegistration(toolName) !== undefined
      } catch {
        registered = false
      }
    }
    // The Agent's own inherited set is the fallback when the unscoped read saw
    // nothing (a host that scopes Host registrations under the preset root).
    if (!registered && agent !== undefined) {
      try {
        registered = readNames(agent, 'agent').includes(toolName)
      } catch (error) {
        evidence.error ??= `names(agent): ${messageOf(error)}`
      }
    }
    evidence.agy[toolName] = registered
  }
  return evidence
}

/**
 * Read the orchestration controls `agy-planner` publishes on the shared record.
 *
 * Two controls are called with an unknown task root: both are documented no-ops
 * in that case (`interrupt` finds no in-flight call, `resetConversation` finds
 * no conversation), so the probe proves the closures actually run without
 * touching the Sessions the smoke is about to assert on.
 * @param runtimeState - the `agyRuntimeState` service instance.
 * @returns presence of the runtime methods, the control names and live results.
 */
function readControls(runtimeState) {
  const evidence = {
    service: runtimeState !== undefined && runtimeState !== null,
    methods: {},
    controls: { published: false, names: undefined, functions: {}, live: {}, errors: [] },
  }
  for (const method of RUNTIME_METHODS) {
    evidence.methods[method] = typeof runtimeState?.[method] === 'function'
  }
  const controls = runtimeState?.controls
  if (controls === undefined || controls === null || typeof controls !== 'object') return evidence
  evidence.controls.published = true
  evidence.controls.names = Object.keys(controls).sort()
  for (const control of ORCHESTRATION_CONTROLS) {
    evidence.controls.functions[control] = typeof controls[control] === 'function'
  }
  try {
    evidence.controls.live.interrupt = controls.interrupt?.(undefined)
  } catch (error) {
    evidence.controls.errors.push(`interrupt: ${messageOf(error)}`)
  }
  try {
    evidence.controls.live.resetConversation = controls.resetConversation?.(undefined)
  } catch (error) {
    evidence.controls.errors.push(`resetConversation: ${messageOf(error)}`)
  }
  return evidence
}

/**
 * Read the prompt contexts and variable `agy-planner` registers.
 *
 * The registry is read through its own scope merge (the view
 * `systemPrompt.refreshContext` uses). Rendering is a separate step
 * ({@link renderPrompts}) so the same definitions can be evaluated for an
 * inactive Agent before the toggle below and an active one after it: that pair
 * is the ARCH-04 evidence that the guidance is injected per Session rather than
 * baked into the static prompt.
 * @param systemPrompt - the `systemPrompt` service.
 * @returns availability of the registry view and the registered definitions.
 */
function readPromptRegistry(systemPrompt) {
  const evidence = { available: false, contexts: {}, variable: undefined, error: undefined }
  const layers = systemPrompt?.layers
  if (systemPrompt === undefined || systemPrompt === null || typeof layers?.merge !== 'function') return evidence
  evidence.available = true
  let contexts
  let variables
  try {
    contexts = layers.merge(undefined, layer => layer.contexts)
    variables = layers.merge(undefined, layer => layer.variables)
  } catch (error) {
    evidence.available = false
    evidence.error = `merge: ${messageOf(error)}`
    return evidence
  }
  for (const contextName of PROMPT_CONTEXTS) {
    const definition = contexts?.get?.(contextName)
    evidence.contexts[contextName] = {
      registered: definition !== undefined,
      ...definition === undefined ? {} : { required: definition.required === true, order: definition.order },
      definition,
    }
  }
  const provider = variables?.get?.(PROMPT_VARIABLE)
  evidence.variable = { registered: typeof provider === 'function', provider }
  return evidence
}

/**
 * Render the registered prompt contributions for one Agent.
 *
 * Length only: the guidance text is long, and what the check needs is whether
 * anything rendered at all for this Session.
 * @param registry - value returned by {@link readPromptRegistry}.
 * @param agent - the Agent to render for, or undefined.
 * @returns character counts per context plus the variable.
 */
function renderPrompts(registry, agent) {
  const rendered = { contexts: {}, variable: undefined }
  for (const [contextName, entry] of Object.entries(registry?.contexts ?? {})) {
    if (entry.registered !== true) continue
    try {
      const text = entry.definition?.text
      rendered.contexts[contextName] = String((typeof text === 'function' ? text({ agent }) : text) ?? '').length
    } catch (error) {
      rendered.contexts[contextName] = `error: ${messageOf(error)}`
    }
  }
  const provider = registry?.variable?.provider
  if (typeof provider === 'function') {
    try {
      rendered.variable = String(provider({ agent }) ?? '').length
    } catch (error) {
      rendered.variable = `error: ${messageOf(error)}`
    }
  }
  return rendered
}

/**
 * Whether one catalog shows none of the five tools.
 * @param catalog - value returned by {@link readCatalog}.
 * @returns true when every agy_* name is absent.
 */
function hidesAgentsTools(catalog) {
  return AGY_TOOLS.every(toolName => catalog?.agy?.[toolName] === false)
}

/**
 * Collect the activation evidence `agy-planner` alone can produce.
 *
 * The comparison uses ONE Session on purpose: a Session found inactive from its
 * own catalog is read again after the activation flag is switched on through the
 * very runtime record the quick UI writes. Same Agent, same preset, only the
 * activation differs — so a catalog that gains the five tools cannot be
 * explained by the preset. The previous override is restored before this
 * returns, so a later generation (a restart) cannot have its state rewritten by
 * the probe.
 * @param scope - the injected context the Host services are read from.
 * @returns the planner evidence block written into the probe result.
 */
async function collectPlanner(scope) {
  /**
   * Resolve the Host services this evidence needs.
   *
   * Read on every attempt rather than once: the profile's rows load in one
   * pass, so a service can appear a moment after this injected body starts.
   * @returns the services, each possibly undefined.
   */
  const services = () => ({
    runtimeState: scope.get('agyRuntimeState'),
    agents: scope.get('agents'),
    tools: scope.get('tools'),
    systemPrompt: scope.get('systemPrompt'),
  })
  /**
   * Whether `agy-planner` has already published everything this probe reads.
   * @returns the resolved services once the five tools and the controls exist.
   */
  const ready = () => {
    const deps = services()
    if (deps.runtimeState?.controls === undefined) return undefined
    let agent
    try { agent = deps.agents?.get?.(TOGGLE_SESSION) } catch { agent = undefined }
    const registration = readRegistrations(deps.tools, agent)
    return AGY_TOOLS.every(toolName => registration.agy[toolName] === true) ? deps : undefined
  }
  // A half-mounted Host must not be reported as a missing planner: wait up to
  // 15 s for the row to finish applying, then read whatever is there.
  const { runtimeState, agents, tools, systemPrompt } = await waitFor(ready, 15000) ?? services()
  const planner = {
    tools: { registration: undefined, inactive: undefined, active: undefined, toggle: undefined },
    runtime: readControls(runtimeState),
    prompts: undefined,
    errors: [],
  }
  /**
   * Look up one live Agent.
   *
   * A restart generation reuses the persisted Sessions without resuming them,
   * so an absent Agent there is expected rather than a failure: the ids that
   * could not be read are listed, and the caller decides what that means.
   * @param sessionId - the session to resolve.
   * @returns the live Agent, or undefined.
   */
  const liveAgent = (sessionId) => {
    try {
      return agents?.get?.(sessionId)
    } catch (error) {
      planner.errors.push(`agents.get(${sessionId}): ${messageOf(error)}`)
      return undefined
    }
  }
  const registry = readPromptRegistry(systemPrompt)
  /**
   * Build the prompt evidence block from the registry and two renders.
   * @returns the block written into the planner evidence.
   */
  const promptEvidence = () => ({
    available: registry.available,
    ...registry.error === undefined ? {} : { error: registry.error },
    contexts: Object.fromEntries(PROMPT_CONTEXTS.map(contextName => {
      const entry = registry.contexts?.[contextName] ?? { registered: false }
      return [contextName, {
        registered: entry.registered === true,
        ...entry.required === undefined ? {} : { required: entry.required, order: entry.order },
      }]
    })),
    variable: registry.variable === undefined
      ? undefined
      : { registered: registry.variable.registered === true },
  })
  /**
   * Fold one render into the prompt evidence.
   * @param prompts - the block built by `promptEvidence`.
   * @param rendered - value returned by {@link renderPrompts}.
   * @param key - `'inactive'` or `'active'`.
   */
  const mergeRender = (prompts, rendered, key) => {
    for (const [contextName, value] of Object.entries(rendered?.contexts ?? {})) {
      if (prompts.contexts[contextName] !== undefined) prompts.contexts[contextName][key] = value
    }
    if (prompts.variable !== undefined && rendered?.variable !== undefined) prompts.variable[key] = rendered.variable
  }

  // The Session to toggle must be inactive *now*, and its own catalog is the
  // proof: a restart generation already carries the override the previous one
  // wrote, so assuming "the smoke's defaults are off" would compare two active
  // catalogs and prove nothing.
  const candidates = [TOGGLE_SESSION, 'qa06-ptc', INACTIVE_SESSION, 'qa06-minimal']
  let target
  let targetId
  let liveCount = 0
  for (const sessionId of candidates) {
    const agent = liveAgent(sessionId)
    if (agent === undefined) continue
    liveCount += 1
    const catalog = readCatalog(tools, agent, `${sessionId} (inactive)`)
    if (!hidesAgentsTools(catalog)) continue
    target = agent
    targetId = sessionId
    planner.tools.inactive = catalog
    break
  }
  planner.liveSessions = { candidates, live: liveCount }
  // The creating boot is the only one that holds live Agents, so that is where
  // the comparison is made; a restart generation says so instead of looking
  // like a planner that failed to publish its tools.
  if (liveCount === 0) {
    planner.note = 'no live Session in this generation: activation evidence is collected on the boot that creates them'
    return planner
  }
  planner.tools.registration = readRegistrations(tools, target)
  planner.prompts = promptEvidence()
  // The negative render happens while the target is still inactive; the same
  // agent is rendered again after the switch, so only activation differs.
  if (target === undefined) {
    planner.tools.note = 'no inactive Session was available to compare against'
  } else {
    mergeRender(planner.prompts, renderPrompts(registry, target), 'inactive')
  }
  if (typeof runtimeState?.setActivation !== 'function') {
    planner.errors.push('agyRuntimeState.setActivation is unavailable: cannot prove the activation path')
  } else if (target !== undefined) {
    let previous
    try { previous = runtimeState.getActivation?.(targetId) } catch { previous = undefined }
    let switched = false
    try {
      runtimeState.setActivation(targetId, true)
      switched = runtimeState.getActivation?.(targetId) === true
    } catch (error) {
      planner.errors.push(`setActivation(${targetId}, true): ${messageOf(error)}`)
    }
    if (switched) {
      const expected = () => {
        const catalog = readCatalog(tools, target, `${targetId} (active)`)
        return AGY_TOOLS.every(toolName => catalog.agy[toolName] === true) ? catalog : undefined
      }
      planner.tools.active = await waitFor(expected, 3000)
        ?? readCatalog(tools, target, `${targetId} (active)`)
      mergeRender(planner.prompts, renderPrompts(registry, target), 'active')
    }
    // Put back exactly what was there: on a restart generation the previous
    // value is the persisted override the smoke is about to assert on.
    let restored
    try {
      runtimeState.setActivation(targetId, previous)
      restored = runtimeState.getActivation?.(targetId)
    } catch (error) {
      planner.errors.push(`setActivation(${targetId}, ${String(previous)}): ${messageOf(error)}`)
      restored = undefined
    }
    planner.tools.toggle = {
      sessionId: targetId,
      previous: previous === undefined ? null : previous,
      restoredTo: restored === undefined ? null : restored,
      restored: restored === previous,
    }
    if (!planner.tools.toggle.restored) {
      planner.errors.push(`activation override for ${targetId} was not restored (${String(previous)} -> ${String(restored)})`)
    }
  }
  return planner
}

/**
 * Probe entry point: create the preset sessions, then publish their ids and the
 * `agy-planner` activation evidence.
 * @param ctx - the profile context the row is mounted on.
 */
export function apply(ctx) {
  const out = process.env.QA06_PROBE_OUT
  if (typeof out !== 'string' || out.length === 0) return
  const generation = process.env.QA06_PROBE_GENERATION ?? '1'
  const cwd = process.env.QA06_PROBE_CWD
  const presets = (process.env.QA06_PROBE_PRESETS ?? DEFAULT_PRESETS.join(','))
    .split(',')
    .map(value => value.trim())
    .filter(value => value.length > 0)

  ctx.inject(['agents', 'agentPresets'], async (scope) => {
    const result = {
      ok: true,
      generation,
      startedAt: new Date().toISOString(),
      roster: undefined,
      planner: undefined,
      sessions: {},
      errors: [],
    }
    try {
      // The roster proves no `agy` preset is registered any more while the
      // legacy bridge still resolves the old id (ARCH-07 / DSH 0.4).
      const presetsService = scope.get('agentPresets')
      try {
        // `agentPresets.list()` is async on every supported release (`0.3.0-rc.4`
        // already was, it never returned a bare array), so the roster read is
        // awaited and shape-checked rather than assumed.
        const rows = await presetsService.list?.()
        result.roster = {
          listType: rows === undefined ? 'undefined' : Array.isArray(rows) ? 'array' : typeof rows,
          list: Array.isArray(rows) ? rows.map(entry => entry.id) : undefined,
          resolveAgy: await presetsService.resolve?.('agy'),
        }
      } catch (error) {
        result.errors.push(`roster: ${String(error?.message ?? error)}`)
      }

      for (const preset of presets) {
        const created = await createSession(scope, {
          sessionId: `qa06-${preset}`,
          meta: { ...cwd === undefined ? {} : { cwd }, agentPreset: preset },
          mountPreset: preset,
        })
        result.sessions[preset] = created
        if (!created.ok) result.errors.push(`${preset}: ${created.error}`)
      }

      // A legacy session: its immutable header still says `agy`, while the
      // preset actually mounted is whatever the legacy bridge resolves `agy` to
      // — the shape DSH 0.3 left behind. A failed resolution is recorded as a
      // failure: mounting Standard anyway would hide a broken bridge behind a
      // session that happens to activate.
      const resolvedAgy = result.roster?.resolveAgy?.id
      const legacyMount = typeof resolvedAgy === 'string' && resolvedAgy.length > 0 ? resolvedAgy : undefined
      if (legacyMount === undefined) {
        result.errors.push(`roster: resolve("agy") returned no preset id (got ${JSON.stringify(result.roster?.resolveAgy)})`)
      }
      const legacy = await createSession(scope, {
        sessionId: 'qa06-legacy-agy',
        meta: { ...cwd === undefined ? {} : { cwd }, agentPreset: 'agy' },
        mountPreset: legacyMount,
      })
      result.sessions['legacy-agy'] = { ...legacy, mounted: legacyMount }
      if (!legacy.ok) result.errors.push(`legacy-agy: ${legacy.error}`)

      // A child session: `parentSession` is what `rootSessionIdOf` walks, so
      // this is how a delegated child inherits its task root's activation.
      const rootId = 'qa06-standard'
      const child = await createSession(scope, {
        sessionId: 'qa06-child',
        meta: {
          ...cwd === undefined ? {} : { cwd },
          agentPreset: 'standard',
          parentSession: rootId,
          origin: 'subagent',
          delegationDepth: 1,
        },
        mountPreset: 'standard',
      })
      result.sessions.child = { ...child, parentSession: rootId }
      if (!child.ok) result.errors.push(`child: ${child.error}`)

      // The evidence for `agy-planner` itself (M1). Kept in its own block so a
      // missing Host service is reported as "planner evidence missing" rather
      // than as a session-creation failure.
      result.planner = await collectPlanner(scope)

      result.ok = result.errors.length === 0
    } catch (error) {
      result.ok = false
      result.errors.push(String(error?.stack ?? error))
    } finally {
      result.finishedAt = new Date().toISOString()
      writeResult(out, result)
    }
  })
}
