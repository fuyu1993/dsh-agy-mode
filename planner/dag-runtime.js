/*
 * Antigravity planner — plan-driven DAG orchestration runtime (ORC-01).
 *
 * Schedules ready plan steps to DSH subagents within the task's delegation
 * budget, runs a scoped segmented review after each completed step, and ends
 * with one integration review that settles the normal quality gate. The DAG
 * state lives on the shared orchestration record so the panel can render
 * step → subagent → review status while the run progresses.
 */
import { randomUUID } from 'node:crypto'

import {
  buildPlanDag,
  dagBlockedNodes,
  dagCostSummary,
  dagReadyNodes,
  normalizeDagRecord,
  summarizeDag,
} from './dag.js'

const DAG_PROVIDER_CANDIDATES = ['spawn', 'fork']
const NODE_OUTPUT_LIMIT = 2000

function clip(value, limit) {
  const text = typeof value === 'string' ? value.trim() : String(value ?? '').trim()
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function textFromOutput(output) {
  if (!Array.isArray(output)) return ''
  const parts = []
  for (const block of output) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0) {
      parts.push(block.text.trim())
    }
  }
  return parts.join('\n')
}

function tokenCount(usage) {
  if (usage === null || typeof usage !== 'object') return 0
  const number = (value) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)
  // TokenUsage uses *Tokens names; consult's tokenSummary uses short names.
  return number(usage.inputTokens ?? usage.input)
    + number(usage.outputTokens ?? usage.output)
    + number(usage.reasoningTokens ?? usage.thinking)
}

function spendTokens(spend) {
  return tokenCount(spend)
}

function sessionTokens(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return 0
  try {
    const sessions = ctx?.get?.('sessions')
    const session = sessions?.get?.(sessionId)
    const events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
    let total = 0
    for (const event of events) {
      if (event?.type !== 'assistant/message') continue
      total += tokenCount(event.data?.usage ?? event.data?.message?.usage)
    }
    return total
  } catch {
    return 0
  }
}

function nodeNameFor(runId, index) {
  const short = String(runId ?? '').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8) || 'run'
  return `dag-${short}-${index + 1}`
}

function planAcceptanceLines(plan) {
  const items = Array.isArray(plan?.acceptance) ? plan.acceptance : []
  return items
    .filter(item => item !== null && typeof item === 'object' && typeof item.criterion === 'string' && item.criterion.trim().length > 0)
    .map(item => `  - [${typeof item.id === 'string' && item.id.length > 0 ? item.id : 'AC'}] ${item.criterion.trim()}`)
}

function buildNodePrompt(plan, dag, node, allNodes) {
  const byId = new Map(allNodes.map(item => [item.id, item]))
  const deps = node.dependsOn.map(dep => byId.get(dep)).filter(Boolean)
  const lines = [
    'You are executing one step of a structured plan inside a DSH subagent. Implement ONLY this step in the shared working tree.',
    '',
    `Plan step: ${node.id} — ${node.title}`,
    node.detail === undefined ? undefined : `Detail: ${node.detail}`,
    node.files.length === 0 ? undefined : `Declared file scope: ${node.files.join(', ')}`,
    deps.length === 0 ? undefined : `Completed prerequisites: ${deps.map(dep => `${dep.id} (${dep.title})`).join('; ')}`,
    plan?.summary === undefined ? undefined : `Plan summary: ${plan.summary}`,
    planAcceptanceLines(plan).length === 0 ? undefined : `Overall acceptance criteria (context):\n${planAcceptanceLines(plan).join('\n')}`,
    '',
    'Rules:',
    '- Read the relevant files, implement the step, and run targeted tests/checks.',
    '- Other steps may run concurrently in the same working tree. Keep edits within your declared scope and avoid rewriting unrelated files.',
    '- Do not call agy_* tools; they are root-only and hidden from subagents.',
    '- Do not commit, push, reset, or discard other work. Leave integration to the parent.',
    '- Finish with a concise summary of: files changed, tests run and their results, and any blocker or follow-up needed.',
  ].filter(line => line !== undefined)
  return clip(lines.join('\n'), 12000)
}

function buildSegmentArgs(plan, node) {
  const scope = node.files.length === 0 ? 'the files touched by this step' : node.files.join(', ')
  return {
    work: `Subagent ${node.childName ?? node.id} implemented plan step ${node.id}: ${node.title}.`,
    requirements: [
      `Review only the work for plan step ${node.id}: ${node.title}.`,
      node.detail === undefined ? undefined : `Step detail: ${node.detail}`,
      `Declared file scope: ${scope}.`,
      'Check correctness, tests, error handling, and whether this step is complete. Do not re-review unrelated steps.',
    ].filter(Boolean).join('\n'),
    evidence: node.resultSummary === undefined || node.resultSummary.length === 0
      ? 'The subagent finished without a written summary; inspect the scoped diff.'
      : `Subagent summary: ${node.resultSummary}`,
    focus: ['correctness', 'tests', 'error handling', 'step scope'],
  }
}

function buildIntegrationArgs(plan, dag) {
  const acceptance = planAcceptanceLines(plan)
  const stepLines = dag.nodes.map(node => {
    const review = node.review === undefined || node.review === null
      ? 'no segment review'
      : `segment review ${node.review.verdict}${node.review.summary ? ` — ${clip(node.review.summary, 240)}` : ''}`
    return `  - ${node.id} ${node.title}: ${review}`
  })
  return {
    work: [
      `Final integration review for the completed DAG (${dag.nodes.length} steps).`,
      ...stepLines,
      'Each step already passed its scoped segmented review. Focus this review on cross-step integration, interfaces, conflicts, and the overall acceptance criteria; do not repeat step-local nitpicking unless it affects integration.',
    ].join('\n'),
    requirements: [
      plan?.summary === undefined ? undefined : `Plan summary: ${plan.summary}`,
      acceptance.length === 0 ? 'Check the completed plan as a whole.' : `Final acceptance criteria:\n${acceptance.join('\n')}`,
      'Verify the integrated result as one change, including cross-step call sites and tests.',
    ].filter(Boolean).join('\n'),
    evidence: dag.nodes.map(node => {
      const summary = node.resultSummary === undefined || node.resultSummary.length === 0 ? '(no summary)' : clip(node.resultSummary, 400)
      return `- ${node.id}: ${summary}`
    }).join('\n'),
    focus: ['integration', 'cross-step interfaces', 'conflicts', 'acceptance criteria', 'tests'],
  }
}

function compactReview(value, meta = {}, fallbackAt = Date.now()) {
  const findings = Array.isArray(value?.findings)
    ? value.findings.slice(0, 12).map(finding => ({
        severity: ['blocker', 'major', 'minor', 'nit'].includes(finding?.severity) ? finding.severity : 'major',
        problem: clip(finding?.problem ?? '', 400),
        ...typeof finding?.file === 'string' && finding.file.length > 0 ? { file: clip(finding.file, 300) } : {},
        ...Number.isInteger(finding?.line) && finding.line > 0 ? { line: finding.line } : {},
        ...typeof finding?.fix === 'string' && finding.fix.length > 0 ? { fix: clip(finding.fix, 300) } : {},
      })).filter(finding => finding.problem.length > 0)
    : []
  return {
    verdict: value?.verdict === 'pass' ? 'pass' : 'fail',
    summary: clip(value?.summary ?? '', 800),
    findings,
    ...typeof value?.profile === 'string' && value.profile.length > 0 ? { profile: value.profile } : {},
    ...typeof meta?.model === 'string' && meta.model.length > 0 ? { model: clip(meta.model, 120) } : {},
    ...typeof meta?.effort === 'string' && meta.effort.length > 0 ? { effort: meta.effort } : {},
    ...typeof meta?.ms === 'number' && Number.isFinite(meta.ms) && meta.ms >= 0 ? { ms: Math.round(meta.ms) } : {},
    ...value?.partial === true ? { partial: true } : {},
    at: typeof fallbackAt === 'number' ? fallbackAt : Date.now(),
  }
}

/**
 * Create the plan-driven DAG runtime.
 * @param deps - planner runtime ports; `gate` must expose `reviewContext` and `settleReview`.
 */
export function createDagRuntime({
  ctx, config, settings, sharedRuntimeState, workspace, consult, review, gate, delegation, activation, syncOrchestration,
}) {
  /** rootId -> live run { controller, promise, runId, ... } */
  const activeRuns = new Map()

  function recordOf(rootId) {
    return rootId === undefined ? undefined : sharedRuntimeState?.getRecord?.(rootId)
  }

  function persist(run, dag) {
    dag.summary = summarizeDag(dag)
    sharedRuntimeState?.recordDag?.(run.rootId, normalizeDagRecord(dag) ?? dag)
    syncOrchestration(run.rootId)
  }

  function resolveProvider(subagents) {
    if (subagents === undefined || subagents === null || typeof subagents.startActivation !== 'function') {
      throw new Error('DAG orchestration requires the DSH subagents service (startActivation)')
    }
    if (typeof subagents.getProvider !== 'function') return 'spawn'
    for (const name of DAG_PROVIDER_CANDIDATES) {
      try {
        if (subagents.getProvider(name) !== undefined) return name
      } catch {}
    }
    throw new Error('DAG orchestration requires an in-process spawn or fork subagent provider')
  }

  function notifyRoot(run, dag) {
    const agent = run.rootAgent
    if (agent === undefined || agent === null || typeof agent.steer !== 'function') return
    const summary = dag.status === 'completed'
      ? `DAG orchestration completed: ${dag.nodes.length} step(s), integration review passed.`
      : `DAG orchestration ${dag.status}: ${dag.error ?? 'one or more steps did not complete'}`
    const text = [
      summary,
      ...dag.nodes.map(node => `- ${node.id} ${node.title}: ${node.status}${node.review ? ` (${node.review.verdict})` : ''}`),
      dag.integrationReview === null || dag.integrationReview === undefined
        ? undefined
        : `Integration review: ${dag.integrationReview.verdict} — ${dag.integrationReview.summary}`,
      dag.error === null || dag.error === undefined ? undefined : `Error: ${dag.error}`,
      'The orchestration panel shows the full DAG, segmented reviews, and integration result.',
    ].filter(line => line !== undefined).join('\n')
    try {
      agent.steer({
        id: randomUUID(),
        role: 'user',
        source: { kind: 'plugin:agy-mode', form: 'notice', summary },
        content: [{ type: 'text', text: clip(text, 4000) }],
      })
    } catch {}
  }

  async function executeNode(run, node) {
    const { rootId, dag, plan, subagents, provider, controller, rootAgent } = run
    const index = dag.nodes.findIndex(item => item.id === node.id)
    const name = nodeNameFor(run.runId, Math.max(0, index))
    node.status = 'running'
    node.startedAt = Date.now()
    node.childName = name
    node.error = null
    persist(run, dag)

    let activation
    try {
      activation = await subagents.startActivation({
        provider,
        label: clip(`DAG ${node.id}: ${node.title}`, 120),
        name,
        prompt: [{ type: 'text', text: buildNodePrompt(plan, dag, node, dag.nodes) }],
        parent: rootAgent,
        signal: controller.signal,
        delivery: 'caller',
      })
    } catch (error) {
      if (controller.signal.aborted) {
        node.status = 'cancelled'
        node.error = 'DAG orchestration was cancelled'
      } else {
        node.status = 'failed'
        node.error = clip(String(error?.message ?? error), 1000)
      }
      node.finishedAt = Date.now()
      persist(run, dag)
      return
    }
    if (activation?.childId !== undefined && activation.childId !== null) node.childId = String(activation.childId)
    if (typeof activation?.name === 'string' && activation.name.length > 0) node.childName = activation.name
    node.tokens = sessionTokens(ctx, activation?.childId)
    persist(run, dag)

    let result
    try {
      result = await activation.result
    } catch (error) {
      node.finishedAt = Date.now()
      node.tokens = sessionTokens(ctx, activation?.childId)
      if (controller.signal.aborted) {
        node.status = 'cancelled'
        node.error = 'DAG orchestration was cancelled'
      } else {
        node.status = 'failed'
        node.error = clip(String(error?.message ?? error), 1000)
      }
      persist(run, dag)
      return
    }
    node.finishedAt = Date.now()
    node.tokens = sessionTokens(ctx, activation?.childId)
    const output = textFromOutput(result?.output)
    node.resultSummary = clip(output, NODE_OUTPUT_LIMIT)
    if (controller.signal.aborted) {
      node.status = 'cancelled'
      node.error = 'DAG orchestration was cancelled'
      persist(run, dag)
      return
    }
    if (result?.stopReason !== 'completed') {
      node.status = 'failed'
      const diagnostic = typeof result?.diagnostic === 'string' && result.diagnostic.length > 0 ? result.diagnostic : ''
      node.error = clip(`Subagent ended with ${String(result?.stopReason ?? 'unknown')}${diagnostic ? `: ${diagnostic}` : ''}`, 1000)
      persist(run, dag)
      return
    }

    node.status = 'reviewing'
    persist(run, dag)
    const spendBefore = spendTokens(consult.getSpend?.(rootId))
    try {
      const exec = { agent: rootAgent, signal: controller.signal }
      const value = await review.executeReview(buildSegmentArgs(plan, node), exec, {
        segment: true,
        skipPreflight: true,
        skipPlanAcceptance: true,
        files: node.files,
      })
      const meta = typeof review.getReviewMeta === 'function' ? (review.getReviewMeta(value) ?? {}) : {}
      if (typeof review.deleteReviewMeta === 'function') review.deleteReviewMeta(value)
      node.reviewTokens = Math.max(0, spendTokens(consult.getSpend?.(rootId)) - spendBefore)
      node.review = compactReview(value, meta)
      if (node.review.verdict === 'pass' && value?.partial !== true) {
        node.status = 'completed'
      } else {
        node.status = 'review_failed'
        node.error = clip(`Segmented review failed: ${node.review.summary || 'findings remain'}`, 1000)
      }
    } catch (error) {
      node.reviewTokens = Math.max(0, spendTokens(consult.getSpend?.(rootId)) - spendBefore)
      node.review = {
        verdict: 'fail',
        summary: clip(String(error?.message ?? error), 800),
        findings: [],
        at: Date.now(),
      }
      node.status = controller.signal.aborted ? 'cancelled' : 'review_failed'
      node.error = clip(`Segmented review could not run: ${String(error?.message ?? error)}`, 1000)
    }
    persist(run, dag)
  }

  async function executeRun(run) {
    const { rootId, dag, plan, controller, rootAgent } = run
    const maxChildren = Math.max(1, Math.trunc(run.budget.maxChildren))
    const running = new Map()
    const byId = () => new Map(dag.nodes.map(node => [node.id, node]))

    const loop = async () => {
      while (true) {
        if (controller.signal.aborted) {
          for (const node of dag.nodes) {
            if (node.status === 'pending') {
              node.status = 'cancelled'
              node.error = 'DAG orchestration was cancelled'
            }
          }
          persist(run, dag)
          if (running.size > 0) await Promise.allSettled([...running.values()])
          break
        }
        const blocked = dagBlockedNodes(dag)
        if (blocked.length > 0) {
          for (const node of blocked) {
            node.status = 'blocked'
            node.error = 'Blocked by a failed prerequisite'
          }
          persist(run, dag)
        }
        const slots = maxChildren - running.size
        const ready = dagReadyNodes(dag).slice(0, Math.max(0, slots))
        for (const node of ready) {
          const task = executeNode(run, node).finally(() => { running.delete(node.id) })
          running.set(node.id, task)
        }
        if (running.size === 0) break
        await Promise.race([...running.values()])
      }
    }
    await loop()

    if (controller.signal.aborted) {
      dag.status = 'cancelled'
      dag.error = 'DAG orchestration was cancelled'
    } else {
      const failed = dag.nodes.filter(node => node.status !== 'completed')
      if (failed.length > 0) {
        dag.status = 'failed'
        dag.error = `DAG stopped: ${failed.length} step(s) did not pass (${failed.map(node => `${node.id}:${node.status}`).join(', ')})`
      } else {
        dag.status = 'reviewing'
        persist(run, dag)
        const context = await gate.reviewContext(rootId, rootAgent)
        const spendBefore = spendTokens(consult.getSpend?.(rootId))
        try {
          const value = await review.executeReview(buildIntegrationArgs(plan, dag), { agent: rootAgent, signal: controller.signal })
          const meta = typeof review.getReviewMeta === 'function' ? (review.getReviewMeta(value) ?? {}) : {}
          if (meta !== null && typeof meta === 'object') meta.dag = { runId: run.runId, integration: true }
          await gate.settleReview(rootId, gate.gateOf(rootId), context.dirKey, context.reviewEpoch, value, controller.signal)
          run.integrationTokens = Math.max(0, spendTokens(consult.getSpend?.(rootId)) - spendBefore)
          dag.integrationReview = compactReview(value, meta)
          dag.status = value?.verdict === 'pass' ? 'completed' : 'failed'
          if (dag.status === 'failed') dag.error = clip(`Integration review failed: ${dag.integrationReview.summary || 'findings remain'}`, 1000)
        } catch (error) {
          run.integrationTokens = Math.max(0, spendTokens(consult.getSpend?.(rootId)) - spendBefore)
          dag.integrationReview = {
            verdict: 'fail',
            summary: clip(String(error?.message ?? error), 800),
            findings: [],
            at: Date.now(),
          }
          dag.status = controller.signal.aborted ? 'cancelled' : 'failed'
          dag.error = clip(`Integration review could not run: ${String(error?.message ?? error)}`, 1000)
        }
      }
    }

    const nodeTokens = dag.nodes.reduce((sum, node) => sum + (Number.isFinite(node.tokens) ? node.tokens : 0), 0)
    const segmentReviewTokens = dag.nodes.reduce((sum, node) => sum + (Number.isFinite(node.reviewTokens) ? node.reviewTokens : 0), 0)
    const integrationReviewTokens = Number.isFinite(run.integrationTokens) ? run.integrationTokens : 0
    dag.cost = dagCostSummary({ nodeTokens, segmentReviewTokens, integrationReviewTokens })
    if (dag.cost.withinBudget !== true) {
      dag.warnings = [...new Set([...(Array.isArray(dag.warnings) ? dag.warnings : []),
        `Orchestration cost ratio ${dag.cost.ratio}x exceeds the ${dag.cost.limit}x serial budget target.`])]
    }
    dag.finishedAt = Date.now()
    dag.summary = summarizeDag(dag)
    persist(run, dag)
    notifyRoot(run, dag)
  }

  async function startDag(rootId) {
    if (typeof rootId !== 'string' || rootId.length === 0) throw new Error('start-dag requires a task root')
    if (activeRuns.has(rootId)) throw new Error('DAG orchestration is already running for this task')
    const record = recordOf(rootId)
    const plan = record?.plan
    if (plan === undefined || plan === null || !Array.isArray(plan.steps) || plan.steps.length === 0) {
      throw new Error('DAG orchestration requires a structured plan from agy_consult (structured: true)')
    }
    const budget = delegation.effectiveDelegationBudget(rootId)
    if (budget === undefined || budget.allow !== true || !(budget.maxChildren > 0) || !(budget.maxDepth > 0)) {
      throw new Error('DAG orchestration requires an enabled delegation budget with maxChildren > 0 and maxDepth >= 1')
    }
    if (typeof settings?.isTierEnabled === 'function' && settings.isTierEnabled(rootId, 'review') === false) {
      throw new Error('DAG orchestration requires the review tier to be enabled for segmented and integration reviews')
    }
    let agents
    try { agents = ctx?.get?.('agents') } catch { agents = undefined }
    const rootAgent = agents?.get?.(rootId)
    if (rootAgent === undefined || rootAgent === null) throw new Error('DAG orchestration requires the live root agent for this task')
    if (typeof activation?.sessionIsActive === 'function' && !activation.sessionIsActive(rootId, rootAgent)) {
      throw new Error('DAG orchestration requires an active collaboration session')
    }
    let subagents
    try { subagents = ctx?.get?.('subagents') } catch { subagents = undefined }
    const provider = resolveProvider(subagents)
    const runId = randomUUID().slice(0, 8)
    const dag = buildPlanDag(plan, { id: runId, planVersion: plan.version, now: Date.now() })
    dag.status = 'running'
    dag.startedAt = Date.now()
    dag.provider = provider
    dag.maxChildren = budget.maxChildren
    dag.runId = runId
    dag.budget = { allow: true, maxChildren: budget.maxChildren, maxDepth: budget.maxDepth }
    dag.planVersion = plan.version
    const controller = new AbortController()
    const run = {
      rootId, runId, dag, plan, rootAgent, subagents, provider, budget, controller,
      integrationTokens: 0,
    }
    persist(run, dag)
    activeRuns.set(rootId, run)
    const promise = executeRun(run)
      .catch((error) => {
        dag.status = controller.signal.aborted ? 'cancelled' : 'failed'
        dag.error = clip(String(error?.message ?? error), 1000)
        dag.finishedAt = Date.now()
        dag.summary = summarizeDag(dag)
        persist(run, dag)
        notifyRoot(run, dag)
      })
      .finally(() => {
        if (activeRuns.get(rootId) === run) activeRuns.delete(rootId)
      })
    run.promise = promise
    void promise
    return { started: true, runId, nodes: dag.nodes.length, maxChildren: budget.maxChildren, provider }
  }

  function cancelDag(rootId) {
    const run = activeRuns.get(rootId)
    if (run === undefined) return { cancelled: false }
    run.controller.abort()
    return { cancelled: true, runId: run.runId }
  }

  function waitForDag(rootId) {
    return activeRuns.get(rootId)?.promise ?? Promise.resolve()
  }

  function dispose() {
    for (const run of activeRuns.values()) {
      try { run.controller.abort() } catch {}
    }
  }

  return {
    startDag,
    cancelDag,
    waitForDag,
    dispose,
    getDag: rootId => {
      const dag = recordOf(rootId)?.dag
      return dag === undefined ? undefined : normalizeDagRecord(dag)
    },
  }
}
