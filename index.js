/*
 * Antigravity collaboration — Host-level planner runtime (cross-mode, v1.1.0).
 *
 * This entry composes the planner modules and exposes only the Cordis plugin
 * contract (`name`, `inject`, `apply`). Judgement belongs to the local
 * Antigravity CLI (`agy`); DSH owns execution. The five Tools are registered as
 * plain definitions. Helpers live in their owning modules, not behind this
 * historical re-export surface.
 *
 * @module dsh-agy-mode/planner
 */
import { liveDescendants } from './shared.js'
import { snapshotGate } from './orchestration-store.js'
import { createSettings } from './planner/settings.js'
import { createCommandRunner, createWorkspaceRuntime } from './planner/workspace.js'
import { createConsultRuntime } from './planner/consult.js'
import { createReviewRuntime } from './planner/review.js'
import { createGateRuntime } from './planner/gate.js'
import { createDagRuntime } from './planner/dag-runtime.js'
import { createDelegationRuntime, evaluateDelegationGuard } from './planner/delegation.js'
import {
  createActivationRuntime,
  INACTIVE_SESSION_MESSAGE,
  SUBAGENT_AGY_DENIED_MESSAGE,
} from './planner/activation.js'
import { AGY_TOOL_NAMES, DELEGATION_TOOLS, registerTools } from './planner/tools.js'

export const name = 'agy-planner'
// Required services only; everything else is read through ctx.get() so the
// plugin still loads on a Host that lacks the optional ones.
export const inject = ['tools', 'subprocess', 'agyRuntimeState']

export function apply(ctx, config = {}) {
  const sharedRuntimeState = ctx.get('agyRuntimeState')
  const orchestrationReady = typeof sharedRuntimeState?.beginCall === 'function'
    && typeof sharedRuntimeState?.syncRoot === 'function'

  // Keep the patch-row config keys literal here for scripts/check-patch.mjs.
  const normalizedConfig = {
    ...config,
    reuseConversations: config.reuseConversations,
    maxConversationTurns: config.maxConversationTurns,
    maxReviewRounds: config.maxReviewRounds,
  }
  const settings = createSettings(ctx, normalizedConfig, sharedRuntimeState)

  let delegation
  let gate
  let dagRuntime
  let syncOrchestration = () => {}
  const activation = createActivationRuntime({
    ctx,
    config: normalizedConfig,
    settings,
    sharedRuntimeState,
    effectiveDelegationBudget: rootId => delegation?.effectiveDelegationBudget(rootId),
  })
  const { runCommand } = createCommandRunner(ctx)
  const persistedState = sharedRuntimeState?.persistedState?.()
  const workspace = createWorkspaceRuntime({
    ctx, config: normalizedConfig, settings, sharedRuntimeState, persistedState, runCommand,
  })
  delegation = createDelegationRuntime({
    ctx,
    sharedRuntimeState,
    rootIdOf: activation.rootIdOf,
    assertSessionActive: activation.assertSessionActive,
    syncOrchestration: rootId => syncOrchestration(rootId),
  })
  const consult = createConsultRuntime({
    ctx,
    config: normalizedConfig,
    settings,
    sharedRuntimeState,
    persistedState,
    orchestrationReady,
    rootIdOf: activation.rootIdOf,
    assertSessionActive: activation.assertSessionActive,
    workspace,
    runCommand,
    syncOrchestration: rootId => syncOrchestration(rootId),
  })
  const review = createReviewRuntime({
    ctx,
    config: normalizedConfig,
    settings,
    sharedRuntimeState,
    workspace,
    consult,
    getGate: () => gate,
    rootIdOf: activation.rootIdOf,
    assertSessionActive: activation.assertSessionActive,
    syncOrchestration: rootId => syncOrchestration(rootId),
    delegation,
  })
  gate = createGateRuntime({
    ctx,
    config: normalizedConfig,
    settings,
    sharedRuntimeState,
    orchestrationReady,
    persistedState,
    workspace,
    consult,
    review,
    delegation,
    activation,
    dag: {
      startDag: (...args) => dagRuntime.startDag(...args),
      cancelDag: (...args) => dagRuntime.cancelDag(...args),
    },
    syncOrchestration: rootId => syncOrchestration(rootId),
  })

  syncOrchestration = (rootId) => {
    if (!orchestrationReady || rootId === undefined) return
    const spend = consult.getSpend(rootId)
    const known = consult.getConversation(rootId)
    // Review switched off: the closing gate is inert for this task, and the
    // panel must say so rather than show a live "require review" fact.
    const effectiveRequireReview = settings.requireReview && settings.isTierEnabled(rootId, 'review')
    sharedRuntimeState.syncRoot(rootId, {
      gate: snapshotGate(gate.gateOf(rootId), { maxRounds: settings.maxReviewRounds, requireReview: effectiveRequireReview }),
      ...spend === undefined ? {} : { usage: { ...spend } },
      budget: delegation.effectiveDelegationBudget(rootId),
      maxRounds: settings.maxReviewRounds,
      requireReview: effectiveRequireReview,
      conversation: known === undefined ? null : { turns: known.turns, maxTurns: settings.maxConversationTurns },
      repoPolicy: review.getRepoPolicy(rootId) ?? null,
      pendingPreflight: review.getPendingPreflight(rootId) ?? null,
      redaction: review.getLastRedaction(rootId) ?? null,
    })
  }

  dagRuntime = createDagRuntime({
    ctx,
    config: normalizedConfig,
    settings,
    sharedRuntimeState,
    workspace,
    consult,
    review,
    gate,
    delegation,
    activation,
    syncOrchestration,
  })
  ctx.effect(() => () => { dagRuntime?.dispose?.() }, 'agy-mode.dag-runtime')

  activation.registerLifecycle()
  gate.syncHydratedGates()
  gate.publishControls()

  // Enforce the delegation budget on every delegated start. A guard is monotonic:
  // once it denies a call, no later listener can turn that call back on.
  ctx.effect(() => ctx.tools.guard((execution) => {
    if (execution.agent === undefined) return undefined
    const rootId = activation.rootIdOf(execution.agent)
    // ARCH-05: zero intrusion for inactive sessions, and the last line of
    // defence for an agy tool that slipped past the catalog restriction.
    const active = activation.sessionIsActive(rootId, execution.agent)
    if (!active) {
      return AGY_TOOL_NAMES.has(execution.name) ? INACTIVE_SESSION_MESSAGE : undefined
    }
    if (AGY_TOOL_NAMES.has(execution.name) && activation.isSubagent(execution.agent)) {
      return SUBAGENT_AGY_DENIED_MESSAGE
    }
    if (!DELEGATION_TOOLS.has(execution.name)) return undefined
    const budget = delegation.effectiveDelegationBudget(rootId)
    return evaluateDelegationGuard(budget, activation.depthOf(execution.agent), liveDescendants(ctx, rootId) ?? 0)
  }), 'agy-mode.delegation-guard')

  activation.registerPromptContext()
  activation.registerUserInterrupt({
    interruptActiveCalls: consult.interruptActiveCalls,
    hasActiveCalls: consult.hasActiveCalls,
  })
  gate.registerToolMiddleware()
  gate.registerTurnStopping()

  registerTools(ctx, {
    consult: consult.executeConsult,
    review: review.executeReview,
    models: consult.executeModels,
    routes: consult.executeRoutes,
    delegationBudget: delegation.executeBudget,
  })
}
