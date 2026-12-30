/*
 * Antigravity planner — plan-driven DAG orchestration helpers (ORC-01).
 *
 * Pure functions with no DSH/Cordis imports: build a validated task DAG from
 * a structured plan, derive parallel layers, and compute the cost ratio against
 * a serial baseline. The runtime module consumes these helpers; tests can
 * drive the full scheduling model without a Host.
 *
 * Dependency convention:
 *   - A step without `dependsOn` depends on the previous step, preserving the
 *     historical sequential plan shape.
 *   - `dependsOn: []` explicitly marks an independent (parallel) root.
 *   - `dependsOn: ['s1', ...]` declares explicit prerequisites.
 *   - `files` lists repository-relative paths owned by the step; segmented
 *     reviews use it to scope their diff.
 */

/** Maximum number of steps one DAG may contain. */
export const MAX_DAG_NODES = 40
/** Maximum number of file scope entries one step may carry. */
export const MAX_DAG_FILES = 32
/** Maximum number of explicit dependencies one step may carry. */
export const MAX_DAG_DEPENDENCIES = 16
/** Maximum displayed length for a DAG step title. */
export const MAX_DAG_TITLE_CHARS = 400
/** Maximum displayed length for a DAG step detail or scope entry. */
export const MAX_DAG_DETAIL_CHARS = 400
/** Acceptance ceiling: orchestrated cost must stay within 1.2x the serial baseline. */
export const DAG_COST_RATIO_LIMIT = 1.2
/** Node states shown in the panel and persisted in the orchestration record. */
export const DAG_NODE_STATUSES = Object.freeze([
  'pending', 'running', 'reviewing', 'completed', 'review_failed', 'failed', 'blocked', 'cancelled',
])
/** Run states. */
export const DAG_STATUSES = Object.freeze(['ready', 'running', 'reviewing', 'completed', 'failed', 'cancelled'])

const NODE_STATUS_SET = new Set(DAG_NODE_STATUSES)
const RUN_STATUS_SET = new Set(DAG_STATUSES)

function oneLine(value, limit) {
  if (typeof value !== 'string') return ''
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

function stringList(value, limit) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (text.length === 0 || seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= limit) break
  }
  return out
}

function normalizeFileScope(value) {
  const out = []
  const seen = new Set()
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item !== 'string') continue
    let text = item.trim().replace(/\\/g, '/')
    while (text.startsWith('./')) text = text.slice(2)
    text = text.replace(/\/+$/, '')
    if (text.length === 0 || /[\0\r\n]/.test(text)) continue
    if (text.length > 240) text = text.slice(0, 240)
    if (seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= MAX_DAG_FILES) break
  }
  return out
}

/** Normalize one plan step for DAG construction, preserving optional dependencies/files. */
export function normalizeDagStep(step, index = 0) {
  if (step === null || typeof step !== 'object' || Array.isArray(step)) {
    if (typeof step !== 'string') return undefined
    const title = oneLine(step, MAX_DAG_TITLE_CHARS)
    return title.length === 0 ? undefined : { id: `s${index + 1}`, title, files: [], dependsOn: undefined }
  }
  const rawTitle = step.title ?? step.text ?? step.description ?? step.content ?? step.step
  const title = oneLine(rawTitle, MAX_DAG_TITLE_CHARS)
  if (title.length === 0) return undefined
  const id = typeof step.id === 'string' && step.id.trim().length > 0
    ? oneLine(step.id, 80)
    : `s${index + 1}`
  const detail = oneLine(step.detail ?? (step.description !== rawTitle ? step.description : undefined), MAX_DAG_DETAIL_CHARS)
  const files = normalizeFileScope(step.files ?? step.paths ?? step.scopeFiles)
  const hasDependsOn = Array.isArray(step.dependsOn)
  const dependsOn = hasDependsOn ? stringList(step.dependsOn, MAX_DAG_DEPENDENCIES) : undefined
  return {
    id,
    title,
    ...detail.length === 0 ? {} : { detail },
    files,
    ...dependsOn === undefined ? {} : { dependsOn },
  }
}

/**
 * Build a validated DAG from a structured plan (or a raw step array).
 *
 * Throws a descriptive error for an empty plan, duplicate step ids, unknown
 * dependencies, self-dependencies or cycles. The input plan is never mutated.
 * @param planOrSteps - `{ steps: [...] }` or a step array.
 * @param options - optional `{ id, planVersion, now }` metadata.
 */
export function buildPlanDag(planOrSteps, options = {}) {
  const rawSteps = Array.isArray(planOrSteps) ? planOrSteps : planOrSteps?.steps
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error('DAG orchestration requires a structured plan with at least one step')
  }
  const steps = []
  const ids = new Set()
  for (let index = 0; index < rawSteps.length && steps.length < MAX_DAG_NODES; index += 1) {
    const normalized = normalizeDagStep(rawSteps[index], index)
    if (normalized === undefined) continue
    if (ids.has(normalized.id)) throw new Error(`DAG step id ${JSON.stringify(normalized.id)} is duplicated`)
    ids.add(normalized.id)
    steps.push(normalized)
  }
  if (steps.length === 0) throw new Error('DAG orchestration requires at least one non-empty plan step')

  const nodes = steps.map((step, index) => {
    const explicit = Array.isArray(step.dependsOn)
    const previous = index === 0 ? undefined : steps[index - 1].id
    const rawDeps = explicit ? step.dependsOn : (previous === undefined ? [] : [previous])
    const dependsOn = []
    for (const dep of rawDeps) {
      if (dep === step.id) throw new Error(`DAG step ${JSON.stringify(step.id)} cannot depend on itself`)
      if (!ids.has(dep)) throw new Error(`DAG step ${JSON.stringify(step.id)} depends on unknown step ${JSON.stringify(dep)}`)
      if (!dependsOn.includes(dep)) dependsOn.push(dep)
      if (dependsOn.length >= MAX_DAG_DEPENDENCIES) break
    }
    return {
      id: step.id,
      title: step.title,
      ...step.detail === undefined ? {} : { detail: step.detail },
      files: [...step.files],
      dependsOn,
      layer: 0,
      status: 'pending',
      childId: null,
      childName: null,
      startedAt: null,
      finishedAt: null,
      resultSummary: null,
      error: null,
      review: null,
      index,
    }
  })
  const byId = new Map(nodes.map(node => [node.id, node]))
  // Kahn topological sort with deterministic order (original plan order).
  const indegree = new Map(nodes.map(node => [node.id, node.dependsOn.length]))
  const dependents = new Map(nodes.map(node => [node.id, []]))
  for (const node of nodes) {
    for (const dep of node.dependsOn) dependents.get(dep).push(node.id)
  }
  const queue = nodes.filter(node => indegree.get(node.id) === 0).map(node => node.id)
  const order = []
  while (queue.length > 0) {
    queue.sort((a, b) => byId.get(a).index - byId.get(b).index)
    const id = queue.shift()
    order.push(id)
    for (const next of dependents.get(id)) {
      const remaining = indegree.get(next) - 1
      indegree.set(next, remaining)
      if (remaining === 0) queue.push(next)
    }
  }
  if (order.length !== nodes.length) {
    const cycleIds = nodes.filter(node => indegree.get(node.id) > 0).map(node => node.id)
    throw new Error(`DAG contains a dependency cycle among: ${cycleIds.join(', ')}`)
  }
  const layers = []
  for (const id of order) {
    const node = byId.get(id)
    const layer = node.dependsOn.length === 0
      ? 0
      : 1 + Math.max(...node.dependsOn.map(dep => byId.get(dep).layer))
    node.layer = layer
    if (layers[layer] === undefined) layers[layer] = []
    layers[layer].push(id)
  }
  const edges = []
  for (const node of nodes) {
    for (const dep of node.dependsOn) edges.push({ from: dep, to: node.id })
  }
  const createdAt = typeof options.now === 'number' && Number.isFinite(options.now) ? options.now : Date.now()
  return {
    version: 1,
    ...typeof options.id === 'string' && options.id.length > 0 ? { id: options.id } : {},
    ...typeof options.planVersion === 'number' ? { planVersion: options.planVersion } : {},
    status: 'ready',
    createdAt,
    startedAt: null,
    finishedAt: null,
    provider: null,
    maxChildren: null,
    runId: null,
    nodes: nodes.map(({ index: _index, ...node }) => node),
    edges,
    layers,
    parallel: layers.some(layer => layer.length > 1),
    maxParallel: layers.reduce((max, layer) => Math.max(max, layer.length), 0),
    integrationReview: null,
    cost: null,
    warnings: [],
    error: null,
  }
}

/** Nodes that are pending and whose dependencies have all completed. */
export function dagReadyNodes(dag) {
  const nodes = Array.isArray(dag?.nodes) ? dag.nodes : []
  const byId = new Map(nodes.map(node => [node.id, node]))
  return nodes.filter(node => node.status === 'pending'
    && node.dependsOn.every(dep => byId.get(dep)?.status === 'completed'))
}

/** Pending nodes whose dependency failed/blocked/cancelled and can never run. */
export function dagBlockedNodes(dag) {
  const nodes = Array.isArray(dag?.nodes) ? dag.nodes : []
  const byId = new Map(nodes.map(node => [node.id, node]))
  const terminalFailure = new Set(['failed', 'review_failed', 'blocked', 'cancelled'])
  return nodes.filter(node => node.status === 'pending'
    && node.dependsOn.some(dep => terminalFailure.has(byId.get(dep)?.status)))
}

/** Count nodes by status plus layers/parallel width. */
export function summarizeDag(dag) {
  const nodes = Array.isArray(dag?.nodes) ? dag.nodes : []
  const counts = Object.fromEntries(DAG_NODE_STATUSES.map(status => [status, 0]))
  for (const node of nodes) {
    const status = NODE_STATUS_SET.has(node?.status) ? node.status : 'pending'
    counts[status] += 1
  }
  const total = nodes.length
  const completed = counts.completed
  const finished = counts.completed + counts.review_failed + counts.failed + counts.blocked + counts.cancelled
  const active = counts.running + counts.reviewing
  return {
    total,
    ...counts,
    active,
    finished,
    pending: counts.pending,
    progress: total === 0 ? 0 : Math.round((finished / total) * 100),
    layers: Array.isArray(dag?.layers) ? dag.layers.length : 0,
    maxParallel: typeof dag?.maxParallel === 'number' ? dag.maxParallel : 0,
  }
}

/**
 * Compare the orchestrated cost with a serial baseline.
 *
 * Baseline = the same node execution tokens + the final integration review;
 * the segmented review tokens are the orchestration overhead. A ratio <= 1.2
 * satisfies the ORC-01 acceptance target. Token counts are non-negative integers.
 */
export function dagCostSummary(input = {}) {
  const number = (value) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
    return Math.round(value)
  }
  const nodeTokens = number(input.nodeTokens)
  const segmentReviewTokens = number(input.segmentReviewTokens)
  const integrationReviewTokens = number(input.integrationReviewTokens)
  const totalTokens = nodeTokens + segmentReviewTokens + integrationReviewTokens
  const serialBaselineTokens = nodeTokens + integrationReviewTokens
  const ratio = serialBaselineTokens > 0
    ? Math.round((totalTokens / serialBaselineTokens) * 10000) / 10000
    : (totalTokens > 0 ? 1 : 0)
  return {
    nodeTokens,
    segmentReviewTokens,
    integrationReviewTokens,
    totalTokens,
    serialBaselineTokens,
    ratio,
    limit: DAG_COST_RATIO_LIMIT,
    withinBudget: ratio <= DAG_COST_RATIO_LIMIT + 1e-9,
    overheadTokens: segmentReviewTokens,
    baselineKind: 'nodes+integration',
  }
}

function normalizeFinding(finding) {
  if (finding === null || typeof finding !== 'object') return undefined
  const problem = oneLine(finding.problem, 400)
  if (problem.length === 0) return undefined
  const severity = ['blocker', 'major', 'minor', 'nit'].includes(finding.severity) ? finding.severity : 'major'
  return {
    severity,
    problem,
    ...typeof finding.file === 'string' && finding.file.length > 0 ? { file: oneLine(finding.file, 300) } : {},
    ...Number.isInteger(finding.line) && finding.line > 0 ? { line: finding.line } : {},
    ...typeof finding.fix === 'string' && finding.fix.trim().length > 0 ? { fix: oneLine(finding.fix, 300) } : {},
  }
}

function normalizeReview(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const verdict = value.verdict === 'pass' ? 'pass' : value.verdict === 'fail' ? 'fail' : undefined
  if (verdict === undefined) return undefined
  const findings = []
  for (const raw of Array.isArray(value.findings) ? value.findings : []) {
    const finding = normalizeFinding(raw)
    if (finding === undefined) continue
    findings.push(finding)
    if (findings.length >= 12) break
  }
  return {
    verdict,
    summary: oneLine(value.summary, 800),
    findings,
    ...typeof value.profile === 'string' && value.profile.length > 0 ? { profile: oneLine(value.profile, 40) } : {},
    ...typeof value.model === 'string' && value.model.length > 0 ? { model: oneLine(value.model, 120) } : {},
    ...typeof value.effort === 'string' && value.effort.length > 0 ? { effort: oneLine(value.effort, 32) } : {},
    ...typeof value.ms === 'number' && Number.isFinite(value.ms) && value.ms >= 0 ? { ms: Math.round(value.ms) } : {},
    ...typeof value.at === 'number' && Number.isFinite(value.at) ? { at: Math.round(value.at) } : {},
    ...value.partial === true ? { partial: true } : {},
  }
}

/**
 * Normalize a persisted/snapshot DAG so the panel never receives unbounded data.
 * Keeps the node order and bounded text; invalid statuses fall back to pending.
 */
export function normalizeDagRecord(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : []
  if (rawNodes.length === 0) return undefined
  const nodes = []
  for (let index = 0; index < rawNodes.length && nodes.length < MAX_DAG_NODES; index += 1) {
    const node = rawNodes[index]
    if (node === null || typeof node !== 'object') continue
    const id = oneLine(node.id, 80)
    const title = oneLine(node.title, MAX_DAG_TITLE_CHARS)
    if (id.length === 0 || title.length === 0) continue
    const status = NODE_STATUS_SET.has(node.status) ? node.status : 'pending'
    nodes.push({
      id,
      title,
      ...typeof node.detail === 'string' && node.detail.trim().length > 0 ? { detail: oneLine(node.detail, MAX_DAG_DETAIL_CHARS) } : {},
      files: normalizeFileScope(node.files),
      dependsOn: stringList(node.dependsOn, MAX_DAG_DEPENDENCIES),
      layer: Number.isInteger(node.layer) && node.layer >= 0 ? node.layer : 0,
      status,
      ...typeof node.childId === 'string' && node.childId.length > 0 ? { childId: oneLine(node.childId, 120) } : {},
      ...typeof node.childName === 'string' && node.childName.length > 0 ? { childName: oneLine(node.childName, 120) } : {},
      ...typeof node.startedAt === 'number' && Number.isFinite(node.startedAt) ? { startedAt: Math.round(node.startedAt) } : {},
      ...typeof node.finishedAt === 'number' && Number.isFinite(node.finishedAt) ? { finishedAt: Math.round(node.finishedAt) } : {},
      ...typeof node.resultSummary === 'string' && node.resultSummary.length > 0 ? { resultSummary: oneLine(node.resultSummary, 2000) } : {},
      ...typeof node.error === 'string' && node.error.length > 0 ? { error: oneLine(node.error, 1000) } : {},
      ...normalizeReview(node.review) === undefined ? {} : { review: normalizeReview(node.review) },
    })
  }
  if (nodes.length === 0) return undefined
  const status = RUN_STATUS_SET.has(raw.status) ? raw.status : 'ready'
  const layers = Array.isArray(raw.layers)
    ? raw.layers.slice(0, MAX_DAG_NODES).map(layer => stringList(layer, MAX_DAG_NODES))
    : []
  return {
    version: 1,
    ...typeof raw.id === 'string' && raw.id.length > 0 ? { id: oneLine(raw.id, 80) } : {},
    ...Number.isInteger(raw.planVersion) ? { planVersion: raw.planVersion } : {},
    status,
    ...typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? { createdAt: Math.round(raw.createdAt) } : {},
    ...typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt) ? { startedAt: Math.round(raw.startedAt) } : {},
    ...typeof raw.finishedAt === 'number' && Number.isFinite(raw.finishedAt) ? { finishedAt: Math.round(raw.finishedAt) } : {},
    ...typeof raw.provider === 'string' && raw.provider.length > 0 ? { provider: oneLine(raw.provider, 40) } : {},
    ...Number.isInteger(raw.maxChildren) && raw.maxChildren >= 0 ? { maxChildren: raw.maxChildren } : {},
    ...typeof raw.runId === 'string' && raw.runId.length > 0 ? { runId: oneLine(raw.runId, 80) } : {},
    nodes,
    edges: Array.isArray(raw.edges) ? raw.edges.slice(0, MAX_DAG_NODES * MAX_DAG_DEPENDENCIES) : [],
    layers,
    parallel: raw.parallel === true,
    maxParallel: Number.isInteger(raw.maxParallel) && raw.maxParallel >= 0 ? raw.maxParallel : 0,
    ...normalizeReview(raw.integrationReview) === undefined ? {} : { integrationReview: normalizeReview(raw.integrationReview) },
    ...raw.cost !== null && typeof raw.cost === 'object' && !Array.isArray(raw.cost) ? { cost: raw.cost } : {},
    warnings: stringList(raw.warnings, 20),
    ...typeof raw.error === 'string' && raw.error.length > 0 ? { error: oneLine(raw.error, 1000) } : {},
    ...raw.derived === true ? { derived: true } : {},
    ...summaryOrUndefined(raw) === undefined ? {} : { summary: summaryOrUndefined(raw) },
  }
}

function summaryOrUndefined(raw) {
  if (raw.summary !== null && typeof raw.summary === 'object' && !Array.isArray(raw.summary)) return raw.summary
  if (!Array.isArray(raw.nodes)) return undefined
  return summarizeDag(raw)
}
