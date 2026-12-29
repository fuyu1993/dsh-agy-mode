/*
 * Antigravity planner — per-task delegation budget state and guard evaluation.
 */
import { boundedSet } from '../shared.js'

/** Normalize the user's agy_delegation_budget answer. */
export function normalizeDelegationBudget(args) {
  const maxChildren = Math.max(0, Math.trunc(args.maxChildren))
  const maxDepth = Math.max(0, Math.trunc(args.maxDepth))
  const allow = Boolean(args.allow) && maxChildren > 0 && maxDepth > 0
  return { allow, maxChildren, maxDepth }
}

/** Return the denial message for a delegated start, or undefined when allowed. */
export function evaluateDelegationGuard(budget, depth, live) {
  if (budget === undefined) {
    return 'No delegation budget has been set for this task. Ask the user (subagents allowed? how many at once? how deep?), then call `agy_delegation_budget`.'
  }
  if (!budget.allow) {
    return 'The task allows no subagents. Carry the work out directly (or enable subagents via `/agy` or `agy_delegation_budget`).'
  }
  if (depth + 1 > budget.maxDepth) {
    return `Only ${budget.maxDepth} delegation level(s) are allowed; this agent is already at depth ${depth}. Carry the work out directly.`
  }
  if (live >= budget.maxChildren) {
    return `Only ${budget.maxChildren} running subagent(s) are allowed and ${live} are running. Wait for one to finish, or carry the work out directly.`
  }
  return undefined
}

export function createDelegationRuntime({ ctx, sharedRuntimeState, rootIdOf, assertSessionActive, syncOrchestration }) {
  const budgets = sharedRuntimeState?.budgets ?? new Map()

  /** Read the effective delegation budget for a task root (per-task override, else persisted default). */
  function effectiveDelegationBudget(rootId) {
    const override = rootId === undefined ? undefined : (sharedRuntimeState?.getBudget?.(rootId) ?? budgets.get(rootId))
    if (override !== undefined) return override
    const hosted = ctx.get('agyModeDefaults')?.delegation?.()
    if (hosted !== undefined) return hosted
    return undefined
  }

  async function executeBudget(args, exec) {
    assertSessionActive(exec)
    if (exec.agent === undefined) throw new Error('agy_delegation_budget needs a calling agent')
    const budget = normalizeDelegationBudget(args)
    const rootId = rootIdOf(exec.agent)
    if (typeof sharedRuntimeState?.setBudget === 'function') sharedRuntimeState.setBudget(rootId, budget)
    else boundedSet(budgets, rootId, budget)
    syncOrchestration(rootId)
    return budget
  }

  return { budgets, effectiveDelegationBudget, executeBudget }
}