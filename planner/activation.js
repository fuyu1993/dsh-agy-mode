/*
 * Antigravity planner — cross-mode activation, guidance, prompt contexts and tool visibility.
 *
 * Pure guidance text and the legacy preset bridge are exported; the runtime
 * factory reads Host services through ctx.get() and tolerates missing optional services.
 */
import { readActivationDefaults, resolveSessionActivation } from '../config-model.js'
import { AGY_TOOLS, DELEGATION_TOOLS } from './tools.js'

const COLLABORATION_OPENING = "An external Antigravity planning and quality-gate layer (`agy`) is active for this session, layered on top of the current Agent mode. The host mode's own persona, tool set, and workflow remain in charge; use the tools your current mode provides, and treat this layer as an addition rather than a replacement."
const COLLABORATION_SPLIT = 'Work is split in two. The local Antigravity CLI (`agy`) owns judgement — inspecting the repository, writing the implementation plan, deciding between approaches, and signing off on quality. You own execution — every edit, command, test run, and commit is your work, done with your own tools. Do not plan by yourself and do not ask agy to change files; it runs read-only.'
const COLLABORATION_ROUTES_WITH_DELEGATION = 'Routes (`plan`, `consult`, `review`) and the subagent delegation budget are configured and persisted by the layer, and the user can change them before or during a conversation through the quick config control, `/agy`, or the Plugins page. Do NOT block the start of a task by asking the user about agy models, your own model, or delegation limits unless startup confirmation is explicitly enabled or the user asks to change them. Use `ask_user_question` only for genuine task ambiguities or user-owned decisions that inspecting the workspace cannot answer. If the user does ask to change routes or delegation limits in chat, call `agy_routes` or `agy_delegation_budget` so they apply across subsequent root-agent turns and delegated subagents. Only the root agent may call `agy_*` tools; subagents must never call them, and instead complete their assigned execution work for the root agent to plan and review.'
const COLLABORATION_ROUTES_SOLO = 'Routes (`plan`, `consult`, `review`) are configured and persisted by the layer, and the user can change them before or during a conversation through the quick config control, `/agy`, or the Plugins page. This host mode exposes no subagent tools, so carry the work out directly rather than delegating it, and do not wait on a delegation budget. Do NOT block the start of a task by asking the user about agy models or your own model unless startup confirmation is explicitly enabled or the user asks to change them. Use `ask_user_question` only for genuine task ambiguities or user-owned decisions that inspecting the workspace cannot answer. If the user does ask to change routes in chat, call `agy_routes` so they are enforced across turns.'
const COLLABORATION_TASK = 'For every task: gather the facts you need by inspection, hand agy a self-contained brief through `agy_consult` (goal, relevant paths, constraints, success criteria), and make its plan the basis of your work. Where the plan is ambiguous, ask agy a follow-up rather than guessing. Implement it with your own tools and verify it the way the project expects.'
const COLLABORATION_COST = 'Spend agy thoughtfully, because the user is paying for it. `agy_consult` has three modes: the default `plan` runs at the planning tier, `quick` runs at the cheap consult tier for a lookup or small decision, and `review` runs at the review tier for prose critique. Use `quick` for anything that is one question with a short answer — do not spend a planning-tier call asking which file defines a function. Follow-ups in one task resume the same agy conversation, so a short question stays short; do not restate context it already has.'
const COLLABORATION_QUALITY = "Quality is agy's call, not yours. Before you report completion, call `agy_review`. By default it collects the working-tree diff (or a non-Git workspace snapshot) itself and sends it, so pass `evidence` with the real test or check output — do not paraphrase it, and never claim a check you did not run. For visual or frontend deliverables, capture rendered screenshots and pass their paths via `screenshots` (and generated files via `artifacts`) so agy inspects the real rendering. Use `scope: \"repo\"` only when agy must follow callers across files, since that costs a cold start."
const COLLABORATION_GATE = 'Treat a blocker or major finding as unfinished work: fix it and review again. The gate stays shut on a failing review, so a turn will not close while agy still fails the work — that is deliberate. A minor finding or nit you may leave, but say so and why. If the review keeps failing after the round cap, stop looping and tell the user what agy objects to, what you changed each round, and what you would do with their guidance. Never report a task as done on your own authority when agy fails it.'
const COLLABORATION_LOOP = "Keep the user in the loop whenever task requirements are ambiguous or when agy's review rejects your work in a way that changes the plan."
const COLLABORATION_PLAN_MODE = "When the current mode is in plan mode, use `agy_consult` to produce the implementation plan: gather facts with the mode's non-mutating reads and searches, give agy a self-contained brief of the goal, constraints and success criteria, and turn its plan into the plan you submit. Do not ask agy to edit files, and follow the host mode's plan-mode rules for presenting the plan."

/**
 * The cross-mode collaboration guidance injected as a dynamic system-prompt
 * context only while the session has agy active (ARCH-04).
 *
 * It deliberately does not claim a persona or a preset: the host preset's own
 * persona, tool set and workflow stay in charge, and this layer only adds the
 * planning/review split, the three cost tiers and the quality gate.
 *
 * The historical full text is kept as an exported constant for callers that
 * reference it directly. The runtime context uses {@link buildCollaborationGuidance}
 * so it can adapt to the current host mode without changing this contract.
 */
export const COLLABORATION_GUIDANCE = [
  COLLABORATION_OPENING,
  '',
  COLLABORATION_SPLIT,
  '',
  COLLABORATION_ROUTES_WITH_DELEGATION,
  '',
  COLLABORATION_TASK,
  '',
  COLLABORATION_COST,
  '',
  COLLABORATION_QUALITY,
  '',
  COLLABORATION_GATE,
  '',
  COLLABORATION_LOOP,
  '',
  COLLABORATION_PLAN_MODE,
].join('\n')

/**
 * Build the collaboration guidance for one assembly.
 *
 * The host mode owns the persona and tools; this layer only adds what applies
 * to that mode. Plan-mode instructions are included only while the host's
 * plan mode is active, and a mode without subagent tools gets direct-execution
 * wording instead of delegation-budget instructions.
 *
 * @param input - host capabilities relevant to this assembly.
 * @param input.planModeActive - whether the host's plan mode is active for this session.
 * @param input.delegationAvailable - whether the host exposes subagent tools (or PTC programs).
 * @returns the guidance text for the dynamic system-prompt context.
 */
export function buildCollaborationGuidance(input = {}) {
  const planModeActive = input?.planModeActive === true
  const delegationAvailable = input?.delegationAvailable !== false
  const parts = [
    COLLABORATION_OPENING,
    '',
    COLLABORATION_SPLIT,
    '',
    delegationAvailable ? COLLABORATION_ROUTES_WITH_DELEGATION : COLLABORATION_ROUTES_SOLO,
    '',
    COLLABORATION_TASK,
    '',
    COLLABORATION_COST,
    '',
    COLLABORATION_QUALITY,
    '',
    COLLABORATION_GATE,
    '',
    COLLABORATION_LOOP,
  ]
  if (planModeActive) parts.push('', COLLABORATION_PLAN_MODE)
  return parts.join('\n')
}

export const INACTIVE_SESSION_MESSAGE = 'Antigravity collaboration is off for this session. Enable it from the `agy` capsule in the header or home screen, or with `/agy`, and try again. The host mode itself is unchanged.'

/**
 * Refusal shown when a subagent tries to call any `agy_*` tool.
 *
 * Planning and quality review belong to the root agent; a subagent only
 * carries out its assigned execution work and hands the result back.
 */
export const SUBAGENT_AGY_DENIED_MESSAGE = 'Subagents may not call any agy_* tool (agy_consult, agy_review, agy_models, agy_routes, agy_delegation_budget); only the root agent may plan and request agy reviews. Complete the assigned execution task directly and hand the result back to the root agent for unified planning and review.'

/**
 * Whether an Agent (or a bare Session) belongs to a delegated subagent.
 *
 * Accepts either `{ session }` / an agent-like object or a Session itself so
 * callers holding only the session header can share the same rule. A root
 * session has neither a parent nor a positive delegation depth.
 */
export function isSubagent(agentOrSession) {
  if (agentOrSession === undefined || agentOrSession === null || typeof agentOrSession !== 'object') return false
  const session = agentOrSession.session !== undefined && agentOrSession.session !== null && typeof agentOrSession.session === 'object'
    ? agentOrSession.session
    : agentOrSession
  const header = session.header
  if (header === undefined || header === null || typeof header !== 'object') return false
  return header.parentSession !== undefined || (header.delegationDepth ?? 0) > 0
}

/**
 * Bridge a v1.0.x session that records the retired `agy` preset on the
 * runtime path.
 *
 * Those sessions still carry `agentPreset: 'agy'` in their header/events. The
 * preset roster intentionally no longer contains an `agy` entry, so DSH's
 * `resolve('agy')` / `retain('agy')` would reject before the session could be
 * resumed. This wrapper maps only the exact legacy id to the host's current
 * default preset; every other id passes through untouched. It never registers
 * a preset, so the host mode picker stays free of `agy`, and it never edits
 * session files: the recorded preset remains `'agy'` for the activation model.
 *
 * @param ctx - Host context, used to look up `agentPresets` when not supplied.
 * @param options - optional `{ presets }` service override for tests.
 * @returns a disposer restoring the exact own/prototype method shape.
 */
export function installLegacyPresetBridge(ctx, options = {}) {
  const presets = options?.presets
    ?? (typeof ctx?.get === 'function' ? ctx.get('agentPresets') : undefined)
    ?? ctx?.agentPresets
  if (presets === undefined || presets === null) return () => {}

  const originalResolve = presets.resolve
  const originalRetain = presets.retain
  const canResolve = typeof originalResolve === 'function'
  const canRetain = typeof originalRetain === 'function'
  if (!canResolve && !canRetain) return () => {}

  const keys = ['resolve', 'retain']
  const hadOwn = {}
  const ownDescriptors = {}
  for (const key of keys) {
    hadOwn[key] = Object.prototype.hasOwnProperty.call(presets, key)
    ownDescriptors[key] = hadOwn[key] ? Object.getOwnPropertyDescriptor(presets, key) : undefined
  }

  const fallbackPreset = () => {
    let raw
    try { raw = presets.defaultId } catch { raw = undefined }
    const id = typeof raw === 'string' ? raw.trim() : ''
    // A stale `agy` default (or no default at all) cannot resolve either:
    // fall back to the built-in standard preset.
    return id.length === 0 || id === 'agy' ? 'standard' : id
  }

  const wrap = (original) => function bridgedLegacyPreset(id, ...rest) {
    return original.call(this, id === 'agy' ? fallbackPreset() : id, ...rest)
  }
  const wrappedResolve = canResolve ? wrap(originalResolve) : undefined
  const wrappedRetain = canRetain ? wrap(originalRetain) : undefined
  const restore = (key, wrapper) => {
    if (wrapper === undefined || presets[key] !== wrapper) return
    if (hadOwn[key] && ownDescriptors[key] !== undefined) {
      Object.defineProperty(presets, key, ownDescriptors[key])
    } else {
      delete presets[key]
    }
  }
  try {
    if (wrappedResolve !== undefined) presets.resolve = wrappedResolve
    if (wrappedRetain !== undefined) presets.retain = wrappedRetain
  } catch {
    // A frozen or read-only service is not something this bridge can patch;
    // leave it untouched and let the caller keep its original methods.
    try { restore('resolve', wrappedResolve) } catch {}
    try { restore('retain', wrappedRetain) } catch {}
    return () => {}
  }

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    restore('resolve', wrappedResolve)
    restore('retain', wrappedRetain)
  }
}

export function createActivationRuntime({ ctx, config, settings, sharedRuntimeState, effectiveDelegationBudget }) {
  const { resolveTierRoute, shouldSkipStartupQuestions, shouldInterruptOnUserMessage } = settings

  const depthOf = agent => agent.session.header.delegationDepth ?? 0

  /**
   * Walk up `parentSession` links to the task root. The subagent service knows
   * the managed root, but a resumed or unmanaged child may not be registered
   * there, so the header chain keeps the budget shared when it is not.
   */
  function rootIdByHeaders(session) {
    let header = session.header
    const seen = new Set([header.id])
    while (header.parentSession !== undefined && !seen.has(header.parentSession)) {
      const parent = ctx.get('sessions')?.get(header.parentSession)
      if (parent === undefined) return header.parentSession
      seen.add(parent.header.id)
      header = parent.header
    }
    return header.id
  }

  /** Root Session id of the caller's task. */
  function rootIdOf(agent) {
    const subagents = ctx.get('subagents')
    if (subagents !== undefined) {
      try {
        return subagents.rootOf(agent).session.header.id
      } catch {
        // Fall through to the durable header chain.
      }
    }
    return rootIdByHeaders(agent.session)
  }

  /**
   * The host preset recorded for one Session (ARCH-03).
   *
   * Prefers the registry's projection-aware answer and falls back to the
   * header plus any recorded `agent-preset/selected` events, so the planner
   * also works on older hosts without the projection API and in unit tests.
   */
  function presetOfSession(session) {
    if (session === undefined || session === null) return undefined
    try {
      const recorded = ctx.get('agentPresets')?.presetForSession?.(session)
      if (typeof recorded === 'string' && recorded.length > 0) return recorded
    } catch {}
    let preset = session.header?.agentPreset
    try {
      const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
      for (const event of events) {
        if (event?.type !== 'agent-preset/selected') continue
        const value = event.data?.agentPreset
        if (typeof value === 'string' && value.length > 0) preset = value
      }
    } catch {}
    return typeof preset === 'string' && preset.length > 0 ? preset : undefined
  }

  /**
   * The preset a live Agent is composed under, with the Session log as fallback.
   *
   * A v1.0.x session records `agy` while the legacy-preset bridge composes it
   * under the host default (for example `standard`). The recorded identity is
   * what keeps that session on the `legacy-preset` activation branch, so it
   * wins over the fallback composition id.
   */
  function presetOfAgent(agent) {
    if (agent === undefined || agent === null) return undefined
    let composed
    try {
      composed = ctx.get('agentPresets')?.composedPreset?.(agent.ctx)
    } catch {}
    const recorded = presetOfSession(agent.session)
    if (recorded === 'agy') return recorded
    if (typeof composed === 'string' && composed.length > 0) return composed
    return recorded
  }

  /**
   * Resolve one task's activation state (ARCH-03/05).
   *
   * The Host configuration row owns the single source of truth
   * (`resolveSessionActivation`); the planner only reads it. The service is a
   * declared dependency (see `inject`), so a real Host always has the shared
   * state; standalone test fibers can still provide their own.
   */
  function activationFor(rootId, agent) {
    let preset = agent === undefined ? undefined : presetOfAgent(agent)
    if (rootId !== undefined) {
      const rootAgent = ctx.get('agents')?.get?.(rootId)
      if (rootAgent !== undefined && rootAgent !== agent) {
        preset = presetOfAgent(rootAgent) ?? preset
      } else if (rootAgent === undefined) {
        const rootSession = ctx.get('sessions')?.get?.(rootId)
        if (rootSession !== undefined) preset = presetOfSession(rootSession) ?? preset
      }
    }
    const defaults = ctx.get('agyModeDefaults')?.activation?.() ?? readActivationDefaults(config)
    const override = typeof sharedRuntimeState?.getActivation === 'function'
      ? sharedRuntimeState.getActivation(rootId)
      : undefined
    return resolveSessionActivation({
      override,
      preset,
      defaults,
    })
  }

  /** Boolean shorthand for the hook gates. Unknown failures fail closed. */
  function sessionIsActive(rootId, agent) {
    try {
      return activationFor(rootId, agent).active === true
    } catch {
      return false
    }
  }

  /** Agents the planner is watching, so an activation toggle can re-sync them. */
  const trackedAgents = new Map()
  /** Disposer of each inactive agent's tool-mask restriction. */
  const agentToolRestrictions = new Map()

  /**
   * Hide the five `agy_*` tools from inactive Agents and from every subagent
   * (ARCH-05).
   *
   * DSH's scoped tool registry lets a context restrict inherited tools. The
   * agent scope's own context is such a scope, so an inactive session's tool
   * catalog is exactly the host preset's catalog — no `agy_*` schemas and no
   * tool-guidance tokens. Subagents are always restricted too: they may never
   * plan or request agy reviews, even while the root session is active or
   * toggles its activation switch. The guard and tool-entry refusal stay in
   * place as the defence for hosts without this API (and for a stale step that
   * declared the tool before the session was switched off).
   */
  function syncAgentTools(agent) {
    if (agent === undefined || agent === null) return
    let rootId
    try { rootId = rootIdOf(agent) } catch { rootId = undefined }
    if (rootId === undefined) rootId = agent.session?.header?.id ?? agent.session?.id
    // Unknown identity fails closed: without a root we cannot prove the session
    // is active, so hiding the tools is the safe (zero-intrusion) default.
    const active = rootId === undefined ? false : sessionIsActive(rootId, agent)
    const hidden = !active || isSubagent(agent)
    const existing = agentToolRestrictions.get(agent)
    if (!hidden) {
      if (existing !== undefined) {
        agentToolRestrictions.delete(agent)
        try { existing.dispose?.() } catch {}
      }
      return
    }
    if (existing !== undefined) return
    let dispose
    try {
      // Property access binds the service to the agent's scoped context
      // (Cordis tracks the `ctx` property), which is what makes restrict()
      // apply to this Agent alone.
      const scopedTools = agent.ctx?.tools
        ?? (typeof agent.ctx?.get === 'function' ? agent.ctx.get('tools') : undefined)
      if (scopedTools !== undefined && typeof scopedTools.restrict === 'function') {
        dispose = scopedTools.restrict({ deny: [...AGY_TOOLS] })
      }
    } catch {
      // The guard and tool entry still refuse; only the catalog hiding failed.
    }
    // A transient failure must not lock this agent out of future sync attempts
    // (activation changes, preset switches, or a later lifecycle event retry).
    if (typeof dispose === 'function') agentToolRestrictions.set(agent, { dispose })
  }

  /** Watch one live Agent (and its task root) for catalog hiding. */
  function trackAgent(agent) {
    if (agent === undefined || agent === null || typeof agent !== 'object') return
    let rootId
    try { rootId = rootIdOf(agent) } catch { rootId = agent.session?.header?.id }
    trackedAgents.set(agent, rootId)
    syncAgentTools(agent)
  }

  /** Stop watching one disposed Agent and lift its restriction. */
  function untrackAgent(agent) {
    trackedAgents.delete(agent)
    const existing = agentToolRestrictions.get(agent)
    if (existing === undefined) return
    agentToolRestrictions.delete(agent)
    try { existing.dispose?.() } catch {}
  }

  /** Refuse an agy tool reached without the guard (direct call or stale step). */
  function assertSessionActive(exec) {
    const agent = exec?.agent
    if (agent === undefined) return
    if (isSubagent(agent)) throw new Error(SUBAGENT_AGY_DENIED_MESSAGE)
    const rootId = rootIdOf(agent)
    if (!sessionIsActive(rootId, agent)) throw new Error(INACTIVE_SESSION_MESSAGE)
  }

  function mountLegacyBridge() {
  const mountLegacyPresetBridge = (scopeCtx) => {
    const presets = scopeCtx?.get?.('agentPresets') ?? scopeCtx?.agentPresets
    if (presets === undefined || presets === null) return
    const dispose = installLegacyPresetBridge(scopeCtx, { presets })
    if (typeof dispose !== 'function') return
    const effectHost = typeof scopeCtx?.effect === 'function' ? scopeCtx : ctx
    if (typeof effectHost?.effect === 'function') {
      effectHost.effect(() => dispose, 'agy-mode.legacy-preset-bridge')
    }
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['agentPresets'], (presetCtx) => {
      mountLegacyPresetBridge(presetCtx)
    })
  } else {
    mountLegacyPresetBridge(ctx)
  }
  }

  function registerLifecycle() {
  ctx.effect(() => {
    const disposers = []
    if (typeof ctx.on === 'function') {
      disposers.push(ctx.on('agent/created', ({ agent }) => { trackAgent(agent) }))
      disposers.push(ctx.on('agent/disposed', ({ agent }) => { untrackAgent(agent) }))
      disposers.push(ctx.on('session/event', (session, event) => {
        if (event?.type !== 'agent-preset/selected') return
        const id = session?.id ?? session?.header?.id
        let rootId = id
        try { if (session?.header !== undefined) rootId = rootIdByHeaders(session) } catch {}
        for (const agent of [...trackedAgents.keys()]) {
          if (trackedAgents.get(agent) === rootId || (id !== undefined && agent.session?.id === id)) syncAgentTools(agent)
        }
      }))
    }
    let list = []
    try { list = ctx.get('agents')?.list?.() ?? [] } catch { list = [] }
    for (const agent of Array.isArray(list) ? list : []) trackAgent(agent)
    let unsubscribe = () => {}
    if (typeof sharedRuntimeState?.onActivationChange === 'function') {
      unsubscribe = sharedRuntimeState.onActivationChange((rootId) => {
        for (const agent of [...trackedAgents.keys()]) {
          if (rootId === undefined || trackedAgents.get(agent) === rootId) syncAgentTools(agent)
        }
      })
    }
    return () => {
      try { unsubscribe() } catch {}
      for (const dispose of disposers) {
        try { if (typeof dispose === 'function') dispose() } catch {}
      }
      for (const { dispose } of agentToolRestrictions.values()) {
        try { dispose?.() } catch {}
      }
      agentToolRestrictions.clear()
      trackedAgents.clear()
    }
  }, 'agy-mode.activation-state')
  }

  function registerPromptContext() {
  ctx.effect(() => {
    const systemPrompt = ctx.get('systemPrompt')
    if (systemPrompt === undefined || typeof systemPrompt.variable !== 'function' || typeof systemPrompt.context !== 'function') {
      return () => {}
    }
    // The provider receives the assembly context: `agent` is the task being
    // assembled for, so per-session `agy_routes` / `agy_delegation_budget`
    // overrides are honoured instead of silently showing the global defaults.
    // Older hosts call the provider with no argument; `rootIdOf` needs a
    // session-shaped agent, so anything unrecognised falls back to the
    // global defaults.
    const rootIdForAssembly = (assemblyContext) => {
      const agent = agentForAssembly(assemblyContext)
      if (agent !== undefined) {
        if (agent.session === undefined || typeof agent.session !== 'object') return undefined
        try {
          return rootIdOf(agent)
        } catch {
          return undefined
        }
      }
      const session = assemblyContext?.session
      if (session !== undefined && session !== null && typeof session === 'object') {
        try {
          return rootIdByHeaders(session)
        } catch {
          return undefined
        }
      }
      return undefined
    }
    const agentForAssembly = (assemblyContext) => {
      const agent = assemblyContext?.agent
      if (agent !== undefined && agent !== null && typeof agent === 'object') return agent
      const scoped = assemblyContext?.scope
      if (scoped !== undefined && scoped !== null && typeof scoped === 'object' && scoped.session !== undefined) return scoped
      return undefined
    }
    /**
     * Whether the host's plan mode is active for this Agent. Standard / PTC /
     * Creator expose `planMode` inside the preset's isolated realm, so the
     * Agent's own context and `agentPresets.serviceFor()` are checked before
     * the Host context. Minimal / Chat have no planMode service at all and
     * safely answer false.
     */
    const planModeActiveFor = (agent) => {
      if (agent === undefined || agent === null || typeof agent !== 'object') return false
      const candidates = []
      try {
        const scoped = agent.ctx?.get?.('planMode')
        if (scoped !== undefined && scoped !== null) candidates.push(scoped)
      } catch {}
      try {
        const serviceFor = ctx.get('agentPresets')?.serviceFor
        const mounted = typeof serviceFor === 'function' ? serviceFor.call(ctx.get('agentPresets'), agent, 'planMode') : undefined
        if (mounted !== undefined && mounted !== null) candidates.push(mounted)
      } catch {}
      try {
        const hosted = ctx.get('planMode')
        if (hosted !== undefined && hosted !== null) candidates.push(hosted)
      } catch {}
      for (const service of candidates) {
        if (service === undefined || service === null || typeof service.get !== 'function') continue
        try {
          const state = service.get(agent)
          if (state === undefined || state === null || typeof state !== 'object') continue
          // `pending` is the selection the next step will present; it wins
          // over the last committed state just as DSH's plan-mode section does.
          if (typeof state.pending === 'boolean') return state.pending === true
          if (typeof state.active === 'boolean') return state.active === true
        } catch {}
      }
      return false
    }
    /**
     * Whether this Agent can delegate work to subagents. PTC exposes only its
     * `run_code` program entry at the top level while programs can call
     * `subagent` bindings, so `run_code` counts as delegation support too.
     */
    const delegationAvailableFor = (agent) => {
      if (agent === undefined || agent === null || typeof agent !== 'object') return true
      let tools
      try { tools = ctx.get('tools') } catch { tools = undefined }
      if (tools === undefined || tools === null) {
        try { tools = agent.ctx?.get?.('tools') } catch { tools = undefined }
      }
      if (tools === undefined || tools === null || typeof tools.getAll !== 'function') return true
      try {
        const entries = tools.getAll(agent)
        if (!Array.isArray(entries)) return true
        return entries.some((entry) => {
          const toolName = entry?.name
          return toolName === 'run_code' || DELEGATION_TOOLS.has(toolName)
        })
      } catch {
        // An unavailable tool view must not silently hide delegation guidance
        // from a mode that may well support it.
        return true
      }
    }
    /**
     * ARCH-04: inactive sessions and all subagents receive no collaboration
     * guidance, startup policy or startup-policy variable. Pure registry
     * inspection (no argument at all) keeps the global view so the policy can
     * be rendered directly.
     */
    const isSubagentAssembly = (assemblyContext) => {
      if (assemblyContext === undefined || assemblyContext === null) return false
      const agent = agentForAssembly(assemblyContext)
      if (agent !== undefined) return isSubagent(agent)
      const session = assemblyContext?.session
      if (session !== undefined && session !== null && typeof session === 'object') return isSubagent(session)
      return false
    }
    const activeForAssembly = (assemblyContext) => {
      if (isSubagentAssembly(assemblyContext)) return false
      // Pure registry inspection (no argument at all) still renders the
      // global policy. Any supplied assembly context must prove the session
      // is active; missing identity fails closed.
      if (assemblyContext === undefined || assemblyContext === null) return true
      const agent = agentForAssembly(assemblyContext)
      if (agent !== undefined) {
        if (agent.session === undefined || typeof agent.session !== 'object') return false
        const rootId = rootIdForAssembly(assemblyContext)
        if (rootId === undefined) return false
        return sessionIsActive(rootId, agent)
      }
      const session = assemblyContext?.session
      if (session !== undefined && session !== null && typeof session === 'object') {
        try {
          const rootId = rootIdByHeaders(session)
          if (typeof rootId !== 'string' || rootId.length === 0) return false
          return sessionIsActive(rootId, { session })
        } catch {
          return false
        }
      }
      // Only a truly empty context (`{}`) is the same registry-only preview
      // as no argument. A context carrying any field but no usable identity
      // (for example `{ agent: undefined }` or `{ cwd: '/repo' }`) fails closed.
      if (typeof assemblyContext === 'object' && assemblyContext !== null
        && Object.keys(assemblyContext).length === 0) return true
      return false
    }
    const disposeVar = systemPrompt.variable('agy_startup_policy', (assemblyContext) => {
      if (!activeForAssembly(assemblyContext)) return ''
      const rootId = rootIdForAssembly(assemblyContext)
      const plan = resolveTierRoute(rootId, 'plan')
      const consult = resolveTierRoute(rootId, 'consult')
      const review = resolveTierRoute(rootId, 'review')
      const fmt = tier => tier.enabled === false
        ? 'DISABLED (do not call)'
        : `${tier.model ?? '(cli default)'} / ${tier.effort ?? '(model default)'}`
      const budget = effectiveDelegationBudget(rootId)
      const budgetLine = budget === undefined
        ? 'not configured yet'
        : (budget.allow ? `allowed (max ${budget.maxChildren} concurrent, depth ${budget.maxDepth})` : 'disabled')
      // Minimal and other solo host modes have no subagent tools. Do not tell
      // the model to confirm a delegation budget it cannot use, or to call
      // `agy_delegation_budget` for a mode that will refuse the tool.
      const delegationAvailable = delegationAvailableFor(agentForAssembly(assemblyContext))
      // Name the switched-off tiers explicitly: a route line alone is easy
      // to skim past, and the model must not call a refused tier.
      const offRules = []
      if (plan.enabled === false) offRules.push('planning is off: do not call `agy_consult` in plan mode; handle planning yourself or ask the user.')
      if (consult.enabled === false) offRules.push('quick consult is off: do not call `agy_consult` with mode: "quick".')
      if (review.enabled === false) offRules.push('review is off: do not call `agy_review` (or `agy_consult` with mode: "review"); the closing gate is inert, verify the work yourself.')
      // The opening instruction names agy_consult unqualified, so it may
      // only promise that call when the plan tier itself is runnable.
      const openVerb = plan.enabled !== false
        ? 'proceed directly to inspecting the workspace and calling `agy_consult`'
        : 'proceed directly to inspecting the workspace and working yourself'
      if (shouldSkipStartupQuestions() && budget !== undefined) {
        const confirmTargets = delegationAvailable
          ? 'models, reasoning efforts, or delegation budget'
          : 'models or reasoning efforts'
        const changeTargets = delegationAvailable ? 'models or budgets' : 'models'
        return [
          'Active Antigravity defaults are already configured and persisted:',
          `- agy routes: plan=${fmt(plan)}, consult=${fmt(consult)}, review=${fmt(review)}`,
          ...delegationAvailable ? [`- delegation budget: ${budgetLine}`] : [],
          ...offRules.map(rule => `- ${rule}`),
          `Do NOT ask the user to confirm ${confirmTargets} before starting work — ${openVerb}. Only call \`ask_user_question\` when the task itself has material ambiguity or user-owned product choices you cannot discover by inspection. The user can change ${changeTargets} at any time via the header/hero control, \`/agy\`, or by asking you.`,
        ].join('\n')
      }
      const confirmLines = [
        '1. agy model & reasoning effort,',
        ...delegationAvailable ? ['2. subagent delegation budget (allowed, max concurrent, max depth),'] : [],
      ]
      confirmLines.push(`${confirmLines.length + 1}. any task requirements or ambiguities you cannot discover by inspection.`)
      return [
        'Startup confirmation is enabled (or defaults are incomplete). Before the first piece of real work in a session, call `agy_models` and ask the user once with `ask_user_question` (putting active defaults as the first `(Recommended)` option) to confirm:',
        ...confirmLines,
        ...offRules.map(rule => `- ${rule}`),
        delegationAvailable
          ? 'Then call `agy_routes` (if changed) and `agy_delegation_budget` with their answers.'
          : 'Then call `agy_routes` (if changed) with their answers.',
      ].join('\n')
    })
    const disposeCollaboration = systemPrompt.context({
      name: 'agy-mode-collaboration',
      order: 120,
      required: true,
      text: (assemblyContext) => {
        if (!activeForAssembly(assemblyContext)) return ''
        const agent = agentForAssembly(assemblyContext)
        return buildCollaborationGuidance({
          planModeActive: planModeActiveFor(agent),
          delegationAvailable: delegationAvailableFor(agent),
        })
      },
    })
    const disposeCtx = systemPrompt.context({
      name: 'agy-mode-startup-policy',
      order: 125,
      required: true,
      text: (assemblyContext) => (activeForAssembly(assemblyContext) ? '{{agy_startup_policy}}' : ''),
    })
    return () => {
      disposeCtx?.()
      disposeCollaboration?.()
      disposeVar?.()
    }
  }, 'agy-mode.prompt-context')
  }

  function registerUserInterrupt({ interruptActiveCalls, hasActiveCalls }) {
    ctx.effect(() => ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      if (agent === undefined) return
      if (message?.role !== 'user' || message?.source?.kind !== 'user') return
      if (!shouldInterruptOnUserMessage()) return
      const rootId = rootIdOf(agent)
      // A call started before collaboration was switched off still belongs to
      // the user: a new message may interrupt it. For ordinary inactive sessions
      // with no in-flight call, keep the zero-intrusion short circuit.
      if (!hasActiveCalls(rootId) && !sessionIsActive(rootId, agent)) return
      interruptActiveCalls(rootId)
    }), 'agy-mode.user-interrupt')
  }

  return {
    rootIdOf,
    rootIdByHeaders,
    depthOf,
    isSubagent,
    activationFor,
    sessionIsActive,
    assertSessionActive,
    mountLegacyBridge,
    registerLifecycle,
    registerPromptContext,
    registerUserInterrupt,
    syncAgentTools,
  }
}