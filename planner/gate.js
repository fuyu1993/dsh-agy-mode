/*
 * Antigravity planner — review gate state machine, dirty tracking, settlement and controls.
 *
 * Pure state transitions are exported for Cordis-free tests. The runtime factory
 * owns the gate map and registers the tools/execute and turn-stopping hooks.
 */
import { randomUUID } from 'node:crypto'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { aggregateGateDirs, reviveGate, serializeGate } from '../orchestration-store.js'
import { FILE_MUTATING_TOOLS, MUTATING_TOOLS, SHELL_TOOLS, boundedSet, falsePositiveRubric, findRepoRootSync } from '../shared.js'
import { MAX_REPO_CONFIG_BYTES, REPO_CONFIG_NAME, REPO_CONFIG_SPEC } from '../repo-config.js'
import { BLOCKING, renderReview } from './review.js'

/** Initial per-task gate shape. */
export function createGateState() {
  return {
    dirtyCwds: new Map(),
    dirs: new Map(),
    stale: false,
    epoch: 0,
    unresolved: undefined,
    rounds: 0,
    cycle: 1,
    nudgedTurn: undefined,
    stalled: false,
    accepted: undefined,
    findings: undefined,
    reviews: 0,
  }
}

  /**
   * One directory's review state (V1.1.1-FIX-06).
   *
   * A task can span several checkouts and subdirectories. Its blockers, round
   * count, cycle and epoch belong to the directory they were found in: a pass
   * in A must not clear B's blockers, reset B's round cap, or make a concurrent
   * edit of B invalidate A's pass.
   * @param gate - the task gate.
   * @param key - the normalized directory key.
   */
  function dirStateOf(gate, key) {
    let state = gate.dirs.get(key)
    if (state === undefined) {
      state = { epoch: 0, unresolved: undefined, findings: undefined, rounds: 0, cycle: 1, stale: false }
      gate.dirs.set(key, state)
    }
    return state
  }

  /** Recompute the task-level gate view from the per-directory states. */
  function refreshGateView(gate) {
    const aggregate = aggregateGateDirs(gate.dirs)
    gate.unresolved = aggregate.unresolved
    gate.findings = aggregate.findings
    gate.rounds = aggregate.rounds
    gate.cycle = aggregate.cycle
    gate.stale = aggregate.stale
  }

export function markDirtyState(gate, cwd, reason) {
    gate.epoch += 1
    boundedSet(gate.dirtyCwds, cwd, { epoch: gate.epoch, reason })
    const state = dirStateOf(gate, cwd)
    state.epoch = gate.epoch
    // Once real work happens after hitting the round cap, re-arm the task and
    // start a new acceptance cycle (the stall is task-level: the whole loop
    // stopped, so the whole task re-arms).
    if (gate.stalled) {
      gate.stalled = false
      for (const each of gate.dirs.values()) {
        each.rounds = 0
        each.cycle = (typeof each.cycle === 'number' && each.cycle >= 1 ? each.cycle : 1) + 1
      }
    }
    gate.nudgedTurn = undefined
    gate.accepted = undefined
    refreshGateView(gate)
  }

export function nudgeText(gate, maxReviewRounds) {
    if (gate.unresolved !== undefined) {
      const list = gate.unresolved
        .map((finding) => `[${finding.severity}] ${finding.problem}`)
        .join('; ')
      if (gate.rounds >= maxReviewRounds) {
        return `agy has rejected this work ${gate.rounds} times and the findings are still: ${list}. Stop looping: report the disagreement to the user — what agy objects to, what you changed each round, and what you would do with their guidance. Do not mark the task complete on your own authority.`
      }
      return `agy still rejects this work: ${list}. Fix every blocker and major, then call \`agy_review\` again with the new diff. Do not report the task as done while agy fails it; if you believe a finding is wrong, say why and let the user decide.`
    }
    if (gate.rounds >= maxReviewRounds) return undefined
    return 'Before you report this task as done: the work changed since it was last reviewed, and quality is agy\'s call. Call `agy_review` now (default `scope: diff` sends the working-tree diff for you), include how you verified it, and address every blocker and major finding. If the user asked you not to review, say so and finish.'
  }

export function createGateRuntime({ ctx, config, settings, sharedRuntimeState, orchestrationReady, persistedState, workspace, consult, review, delegation, activation, dag, syncOrchestration }) {
  const { requireReview, maxReviewRounds, isTierEnabled } = settings
  const {
    canonicalCwd, resolveCwd, workspaceFor, resolveFileTargetCwds, dirtyKeyFor,
    ensureBaseHead, repoFingerprint, advanceBase,
  } = workspace
  const { rootIdOf, sessionIsActive, isSubagent } = activation

  /** Per-task-root review gate state. */
  const gates = new Map()
  for (const entry of Array.isArray(persistedState?.gates) ? persistedState.gates : []) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    const gate = reviveGate(entry[1])
    if (gate !== undefined) boundedSet(gates, entry[0], gate)
  }

  /** Write one gate's durable half. Debounced by the store; called on transitions only. */
  function persistGate(rootId, gate) {
    if (rootId === undefined || gate === undefined) return
    sharedRuntimeState?.setGate?.(rootId, serializeGate(gate))
  }

  function gateOf(rootId) {
    let gate = gates.get(rootId)
    if (gate === undefined) {
      gate = createGateState()
      boundedSet(gates, rootId, gate)
    }
    return gate
  }

  function markDirty(gate, cwd, reason) {
    markDirtyState(gate, cwd, reason)
  }

  function acceptStalledGate(rootId, reason) {
    const gate = gates.get(rootId)
    if (gate === undefined) return false
    // Only a gate with something outstanding can be accepted; a clean gate has
    // nothing to rule on, and accepting one would only record noise.
    if (gate.dirtyCwds.size === 0 && gate.unresolved === undefined && gate.stalled !== true) return false
    const text = typeof reason === 'string' && reason.trim().length > 0
      ? reason.trim().slice(0, 300)
      : 'accepted by the user from the orchestration panel'
    gate.accepted = { at: Date.now(), reason: text }
    gate.stalled = false
    gate.rounds = 0
    // The next review belongs to a new acceptance cycle: without this the trail
    // reuses `(cycle, round 1)` from the cycle that was just accepted.
    gate.cycle = (typeof gate.cycle === 'number' && gate.cycle >= 1 ? gate.cycle : 1) + 1
    gate.unresolved = undefined
    gate.findings = undefined
    gate.nudgedTurn = undefined
    gate.stale = false
    // Every directory's open state is accepted as-is (V1.1.1-FIX-06).
    for (const state of gate.dirs.values()) {
      state.unresolved = undefined
      state.findings = undefined
      state.rounds = 0
      state.stale = false
      state.cycle = (typeof state.cycle === 'number' && state.cycle >= 1 ? state.cycle : 1) + 1
    }
    gate.dirtyCwds.clear()
    // The accepted state is the baseline now: a later review must not claim
    // "nothing changed since last time" against a round nobody will continue.
    review.clearReviewedDiffs(rootId)
    persistGate(rootId, gate)
    sharedRuntimeState?.recordGateMetric?.(rootId, 'accepted')
    syncOrchestration(rootId)
    return true
  }

  function resetStalledRounds(rootId) {
    const gate = gates.get(rootId)
    if (gate === undefined) return false
    gate.stalled = false
    for (const state of gate.dirs.values()) {
      state.rounds = 0
      state.cycle = (typeof state.cycle === 'number' && state.cycle >= 1 ? state.cycle : 1) + 1
    }
    gate.nudgedTurn = undefined
    gate.accepted = undefined
    refreshGateView(gate)
    persistGate(rootId, gate)
    syncOrchestration(rootId)
    return true
  }

  const orchestrationControls = {
    interrupt(rootId) {
      const dagResult = dag?.cancelDag?.(rootId)
      return {
        interrupted: consult.interruptActiveCalls(
          rootId,
          'agy call was interrupted by the user from the orchestration panel. Wait for their next instruction before calling agy again.',
        ),
        ...dagResult?.cancelled === true ? { dagCancelled: true } : {},
      }
    },
    resetConversation(rootId) {
      const known = rootId === undefined ? undefined : consult.getConversation(rootId)
      consult.forgetConversation(rootId)
      syncOrchestration(rootId)
      return { hadConversation: known !== undefined, turns: known?.turns }
    },
    acceptStalled(rootId, reason) {
      const accepted = acceptStalledGate(rootId, reason)
      if (!accepted) throw new Error('this task has no review gate to accept')
      return { accepted: true }
    },
    resetRounds(rootId) {
      const reset = resetStalledRounds(rootId)
      if (!reset) throw new Error('this task has no review gate to reset')
      return { reset: true }
    },
    confirmPreflight(rootId) {
      return review.confirmPreflight(rootId)
    },
    markFalsePositive(rootId, payload = {}) {
      if (typeof sharedRuntimeState?.recordFalsePositive !== 'function') {
        throw new Error('false-positive statistics are unavailable on this runtime')
      }
      const entry = sharedRuntimeState.recordFalsePositive(rootId, payload)
      if (entry === undefined) throw new Error('could not record the false positive')
      syncOrchestration(rootId)
      return entry
    },
    async adoptRubric(rootId, payload = {}) {
      if (payload?.confirm !== true) {
        throw new Error('adopting a rubric rule requires explicit confirmation (confirm: true)')
      }
      const key = typeof payload?.key === 'string' ? payload.key : ''
      if (key.length === 0) throw new Error('adopting a rubric rule requires the false-positive key')
      const entries = typeof sharedRuntimeState?.getFalsePositives === 'function'
        ? sharedRuntimeState.getFalsePositives(rootId)
        : []
      const entry = Array.isArray(entries) ? entries.find(item => item?.key === key) : undefined
      if (entry === undefined) throw new Error(`no false-positive entry with key ${key}`)
      let sessions
      try { sessions = ctx.get?.('sessions') } catch { sessions = undefined }
      const session = sessions?.get?.(rootId)
      const cwd = session?.header?.cwd ?? session?.cwd ?? session?.agent?.session?.header?.cwd
      if (typeof cwd !== 'string' || cwd.length === 0) {
        throw new Error('cannot adopt a rubric without the root session working directory')
      }
      const rule = (typeof entry.rubric === 'string' && entry.rubric.trim().length > 0
        ? entry.rubric.trim()
        : falsePositiveRubric(entry)).slice(0, REPO_CONFIG_SPEC.rubric.maxLength)
      // Match loadReviewRepoPolicy: prefer an existing config in this directory,
      // otherwise the git checkout root, otherwise the session cwd.
      const directPath = join(cwd, REPO_CONFIG_NAME)
      let targetDir = cwd
      try {
        await lstat(directPath)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
        const repoRoot = findRepoRootSync(cwd)
        if (typeof repoRoot === 'string' && repoRoot.length > 0) targetDir = repoRoot
      }
      const path = join(targetDir, REPO_CONFIG_NAME)
      let rawConfig = {}
      // The repo config may be agent-writable: never follow a symlink or read an
      // oversized file into the writer path.
      try {
        const stat = await lstat(path)
        if (stat.isSymbolicLink() || !stat.isFile()) {
          throw new Error(`${REPO_CONFIG_NAME} must be a regular file; symlinks and directories are refused`)
        }
        if (stat.size > MAX_REPO_CONFIG_BYTES) {
          throw new Error(`${REPO_CONFIG_NAME} is larger than ${MAX_REPO_CONFIG_BYTES} bytes`)
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      try {
        const text = await readFile(path, 'utf8')
        const parsed = JSON.parse(text)
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error(`${REPO_CONFIG_NAME} is not a JSON object`)
        }
        rawConfig = parsed
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      const rubric = Array.isArray(rawConfig.rubric)
        ? rawConfig.rubric.filter(item => typeof item === 'string')
        : []
      if (!rubric.includes(rule)) rubric.push(rule)
      rawConfig.rubric = rubric.slice(-REPO_CONFIG_SPEC.rubric.maxItems)
      await writeFile(path, `${JSON.stringify(rawConfig, null, 2)}\n`, 'utf8')
      sharedRuntimeState?.markFalsePositiveAdopted?.(rootId, key)
      return { adopted: true, key, rule, path }
    },
    syncPlanTodos(rootId) {
      const record = rootId === undefined ? undefined : sharedRuntimeState?.getRecord?.(rootId)
      const steps = Array.isArray(record?.plan?.steps)
        ? record.plan.steps.filter(step => step !== null && typeof step === 'object'
          && typeof step.title === 'string' && step.title.trim().length > 0)
        : []
      if (steps.length === 0) throw new Error('this task has no structured plan steps to sync')
      let sessions
      try { sessions = ctx.get?.('sessions') } catch { sessions = undefined }
      const session = sessions?.get?.(rootId)
      if (session === undefined || session === null || typeof session.append !== 'function') {
        throw new Error('the root session cannot accept todo events')
      }
      const todos = steps.map(step => ({
        content: step.title.trim(),
        status: 'pending',
      }))
      session.append('todo/write', { todos })
      return { synced: true, count: todos.length }
    },
    startDag(rootId) {
      if (dag === undefined || typeof dag.startDag !== 'function') throw new Error('DAG orchestration is unavailable on this runtime')
      return dag.startDag(rootId)
    },
    cancelDag(rootId) {
      if (dag === undefined || typeof dag.cancelDag !== 'function') throw new Error('DAG orchestration is unavailable on this runtime')
      return dag.cancelDag(rootId)
    },
  }

  function publishControls() {
  ctx.effect(() => {
    if (sharedRuntimeState !== undefined && sharedRuntimeState !== null) {
      sharedRuntimeState.controls = orchestrationControls
    }
    return () => {
      if (sharedRuntimeState !== undefined && sharedRuntimeState !== null
        && sharedRuntimeState.controls === orchestrationControls) {
        sharedRuntimeState.controls = undefined
      }
    }
  }, 'agy-mode.orchestration-controls')
  }

  function registerToolMiddleware() {
  ctx.effect(() => ctx.on('tools/execute', async (execution, next) => {
    const agent = execution.agent
    if (agent === undefined || agent === null) return next()
    const rootId = rootIdOf(agent)
    // ARCH-05: an inactive session is completely untouched — no cwd
    // canonicalization, baseline capture or git/fs fingerprint sampling.
    if (rootId === undefined || !sessionIsActive(rootId, agent)) return next()
    const isMutating = MUTATING_TOOLS.has(execution.name)
    // `agy_review` is not itself a mutation, but it needs the same key to clear
    // the directory its verdict covers, so it resolves one too.
    const needsCwd = isMutating || execution.name === 'agy_review'
    // One canonical directory for this call, used as the key for `baseHeads`
    // and `dirtyCwds`. A symlinked checkout must land on one entry, whoever
    // reopened it.
    // DSH 0.3 dispatches tool executions with `arguments`; older callers and
    // unit fixtures use `args`. Accept both without dropping either shape.
    const executionArgs = execution.args ?? execution.arguments
    const callCwd = needsCwd ? await canonicalCwd(resolveCwd(executionArgs, { agent })) : undefined
    const isShell = SHELL_TOOLS.has(execution.name)
    // V1.1.1-FIX-04: every directory this call can leave dirty. A shell call
    // affects its workdir (`cwd` / `workdir`, resolved by `resolveCwd`); a file
    // tool affects the directory holding each target file, which can belong to
    // another checkout than the session workspace. Keys are normalized exactly
    // like `baseHeads` (repository root inside Git, canonical directory
    // otherwise), so a review at the root clears an edit made from a
    // subdirectory and a review from the subdirectory clears a root edit.
    let targetKeys = []
    const workspace = workspaceFor({ agent })
    if (isMutating) {
      const rawTargets = isShell
        ? [callCwd]
        : resolveFileTargetCwds(executionArgs, callCwd, workspace)
      const keys = []
      for (const dir of rawTargets) {
        if (typeof dir !== 'string' || dir.length === 0) continue
        const canonical = await canonicalCwd(dir)
        const key = await dirtyKeyFor(canonical, workspace)
        if (typeof key === 'string' && key.length > 0) keys.push(key)
      }
      targetKeys = [...new Set(keys.length === 0 ? [await dirtyKeyFor(callCwd, workspace)] : keys)]
      for (const key of targetKeys) {
        await ensureBaseHead(rootId, key, execution.signal)
      }
    }

    // Sample the repository before a shell call so its effect can be measured
    // rather than assumed. Only read when the gate believes it is clean: an
    // already-dirty task does not need the answer, and the check costs three
    // git invocations.
    const reviewCwd = callCwd
    // The normalized key the review's verdict covers (V1.1.1-FIX-04): the same
    // repository-root key the dirty entries are written under.
    const reviewKey = execution.name === 'agy_review' && callCwd !== undefined ? await dirtyKeyFor(callCwd, workspace) : undefined
    // The epoch of THAT directory at the moment agy_review was entered
    // (V1.1.1-FIX-06). The diff is collected inside the tool, after this point,
    // so any later bump of this directory is a change the review cannot have
    // judged; a change in another directory is not this review's concern.
    const reviewEpoch = execution.name === 'agy_review' && rootId !== undefined
      ? (gateOf(rootId).dirs.get(reviewKey)?.epoch ?? 0)
      : undefined
    // Sample the repository before a shell call when the answer can matter: on a
    // clean task (to learn whether this call is what dirtied it) and during an
    // in-flight review (where a read-only command must not appear to change
    // anything, and a mutating one must not be credited to that review).
    const entryGate = rootId === undefined ? undefined : gateOf(rootId)
    const reviewing = entryGate !== undefined && entryGate.reviews > 0
    const alreadyDirty = entryGate !== undefined && targetKeys.some(key => entryGate.dirtyCwds.has(key))
    let before
    if (isShell && agent !== undefined && rootId !== undefined && (!alreadyDirty || reviewing)) {
      before = await repoFingerprint(reviewCwd, execution.signal)
    }

    // Count this review as in flight for the whole of its own execution, so
    // concurrent shell calls are measured rather than assumed. The snapshot is
    // published at once: a review that runs for a while must show up as
    // "reviewing" in the panel rather than only after it finishes.
    let reviewInFlight = false
    // A tier switched off never starts: do not flash a "reviewing" gate for
    // a call the tool itself is about to refuse.
    if (entryGate !== undefined && execution.name === 'agy_review' && isTierEnabled(rootId, 'review')) {
      entryGate.reviews += 1
      reviewInFlight = true
      syncOrchestration(rootId)
    }

    let result
    let reviewThrew = false
    try {
      result = await next()
    } catch (error) {
      reviewThrew = true
      throw error
    } finally {
      // Always release, including on a thrown or rejected review: a leak here
      // would keep sampling fingerprints for the rest of the task.
      if (reviewInFlight) {
        entryGate.reviews = Math.max(0, entryGate.reviews - 1)
        // A review that answered publishes its own verdict below; one that threw
        // or returned an error has to restore the pre-review gate from here.
        if (reviewThrew || result?.isError === true) syncOrchestration(rootId)
      }
    }
    if (agent === undefined || rootId === undefined) return result
    const gate = gateOf(rootId)

    if (execution.name === 'agy_review' && result.isError === false) {
      await settleReview(rootId, gate, reviewKey, reviewEpoch, result.value ?? {}, execution.signal)
      return result
    }

    // V1.1.1-FIX-03: a call that reports an error may still have changed the disk.
    // A formatter, generator or snapshot writer can write files and then exit
    // non-zero; a file tool can fail halfway through. So a shell is measured by
    // its fingerprint whether it reported success or failure, and a failed file
    // tool is marked dirty conservatively.
    if (isMutating) {
      if (isShell) {
        // Only a sampled call can be judged by its effect. `before` is absent
        // when the directory was already dirty and no review was in flight at
        // entry, when there is no agent (a subagent has its own root), or when
        // cwd could not be resolved. Those are the calls whose edit a concurrent
        // review cannot be watching, so recording a successful one unconditionally
        // is safe.
        if (before !== undefined) {
          const after = await repoFingerprint(reviewCwd, execution.signal)
          // Unchanged repository: a read-only command — even one that failed
          // (`grep` exit 1, a missing file). An unavailable reading (not a git
          // repository, git missing) is not evidence of a change either, and
          // treating it as one would demand a review of work that never happened.
          if (after !== undefined && after === before) return result
        } else if (result.isError === true) {
          // No reading to compare against and the call failed: no evidence of a
          // change, so keep the read-only-failure protection.
          return result
        }
      }
      // Attribute the change to every directory the call could touch (a
      // multi-file patch may span several), each under its normalized key.
      for (const key of targetKeys) {
        markDirty(gate, key, FILE_MUTATING_TOOLS.has(execution.name) ? 'edit' : 'shell')
      }
      // Re-arming after the round cap happens in `markDirty`: the stall is
      // task-level, so when it was stalled every directory's round count is
      // reset and the acceptance cycle advances (V1.1.1-FIX-06).
      // An unreviewed change is exactly what a restart must not forget: without
      // this write, closing DSH right after an edit reopened the gate (V1-REL-01).
      persistGate(rootId, gate)
      syncOrchestration(rootId)
    }
    return result
  }), 'agy-mode.review-gate')
  }

  async function settleReview(rootId, gate, dirKey, reviewEpoch, value, signal) {
    const state = dirStateOf(gate, dirKey)
    const meta = review.getReviewMeta(value) ?? {}
    const findings = Array.isArray(value.findings) ? value.findings : []
    const blocking = findings.filter((finding) => BLOCKING.has(finding.severity))
    const partial = value.partial === true
    const rawVerdict = value.verdict === 'pass' ? 'pass' : 'fail'
    let finalVerdict = rawVerdict

    gate.nudgedTurn = undefined

    if (rawVerdict === 'pass') {
      if (partial) {
        // V1.1.1-FIX-05: a partial review (a clipped diff, omitted source or
        // config files) cannot sign the work off. Leave the gate dirty and the
        // baseline where it is, and tell the caller how to get a complete one.
        // It also replaces any earlier stale marker: the gate now shows a fail.
        state.stale = false
        const omitted = Array.isArray(value.omittedFiles) ? value.omittedFiles.slice(0, 20) : []
        state.unresolved = [{
          severity: 'major',
          problem: `agy_review only judged part of the change${omitted.length > 0 ? ` (omitted: ${omitted.join(', ')})` : ''}. Call agy_review with scope: "repo", exclude paths that do not belong in this change, or ask the user to accept the incomplete review manually.`,
        }]
      } else if (state.epoch !== reviewEpoch) {
        // A pass only covers the state the review ran against. This directory
        // changed while the review was in flight, so the pass is stale: it
        // neither opens the gate nor counts as a review round, and history says
        // `stale` exactly as the gate does.
        finalVerdict = 'stale'
        state.stale = true
        state.unresolved = [{
          severity: 'major',
          problem: 'the workspace changed while the review was running, so the pass does not cover that change',
        }]
      } else {
        state.unresolved = undefined
        state.findings = undefined
        state.rounds = 0
        state.stale = false
        state.cycle = (typeof state.cycle === 'number' && state.cycle >= 1 ? state.cycle : 1) + 1
        gate.accepted = undefined
        gate.stalled = false
        gate.dirtyCwds.delete(dirKey)
        // The reviewed state is the new baseline: a later review in this task
        // must judge only what lands after it.
        if (typeof dirKey === 'string') review.deleteReviewedDiff(rootId, dirKey)
        await advanceBase(rootId, dirKey, signal)
      }
    } else {
      // Keep the gate shut: a fail only clears once a later review passes.
      // This directory's dirty entry is cleared only when nothing else landed
      // during the review; otherwise the in-flight edit is still unseen.
      if (state.epoch === reviewEpoch) gate.dirtyCwds.delete(dirKey)
      state.unresolved = blocking.length > 0 ? blocking : [{ severity: 'major', problem: 'agy reported a failure without naming a finding' }]
      state.rounds += 1
      state.findings = findings
      state.stale = false
    }

    refreshGateView(gate)

    // The panel's review trail is written here, after the epoch check, so an
    // expired pass can never enter the history as an ordinary pass.
    sharedRuntimeState?.recordReview?.(rootId, {
      verdict: finalVerdict,
      notes: findings.length > 0,
      summary: meta.summary ?? value.summary,
      findings,
      round: meta.round ?? value.round,
      cycle: meta.cycle ?? value.cycle,
      scope: meta.scope ?? value.scope,
      model: meta.model,
      effort: meta.effort,
      ms: meta.ms,
      tokens: meta.tokens,
      cost: meta.cost,
      preflight: meta.preflight,
      adaptive: meta.adaptive,
      redactedCount: meta.redactedCount,
      autoSwitch: meta.autoSwitch ?? value.autoSwitch,
      profile: meta.profile ?? value.profile,
      acceptance: meta.acceptance ?? value.acceptance,
      withdrawnFindings: meta.withdrawnFindings ?? value.withdrawnFindings,
      disputes: meta.disputes ?? value.disputes,
      disputedFindingIds: meta.disputedFindingIds,
      partial: partial ? true : undefined,
      omittedFiles: partial ? (meta.omittedFiles ?? value.omittedFiles) : undefined,
    })
    // OBS-02: additive 30-day quality counters, independent of the review trail
    // record and merged across processes by the state store.
    sharedRuntimeState?.recordReviewMetric?.(rootId, {
      verdict: finalVerdict,
      round: meta.round ?? value.round,
      findings,
    })
    review.deleteReviewMeta(value)

    if (finalVerdict === 'stale') {
      // Runtime and history tell the same story: the caller sees the stale
      // verdict, not the pass agy emitted before the concurrent change.
      value.verdict = 'stale'
      value.stale = true
      value.review = renderReview(
        {
          verdict: 'stale',
          summary: value.summary ?? '',
          findings,
          ...typeof value.profile === 'string' ? { profile: value.profile } : {},
          ...Array.isArray(value.acceptance) ? { acceptance: value.acceptance } : {},
          ...Array.isArray(value.withdrawnFindings) ? { withdrawnFindings: value.withdrawnFindings } : {},
          ...value.autoSwitch !== undefined && value.autoSwitch !== null ? { autoSwitch: value.autoSwitch } : {},
        },
        {
          round: value.round,
          cost: value.cost,
          scope: value.scope,
          adaptive: value.adaptive,
          ...value.autoSwitch !== undefined && value.autoSwitch !== null ? { autoSwitch: value.autoSwitch } : {},
        },
      )
    }

    // The panel's gate row is this middleware's verdict, not a recomputation:
    // a client that re-derived it from the diff would disagree the moment a
    // subagent edited another checkout.
    persistGate(rootId, gate)
    syncOrchestration(rootId)
  }

  function registerTurnStopping() {
    if (!requireReview) return
    ctx.effect(() => ctx.on('agent/turn-stopping', async ({ agent, turn }) => {
      // Subagents must never be nudged to call agy_review: only the root agent
      // plans and requests reviews. Use the same predicate as tool denial so a
      // header carrying only parentSession or only delegationDepth agrees.
      if (isSubagent(agent)) return
      const rootId = rootIdOf(agent)
      // ARCH-05: inactive sessions are never nudged, and no gate is created.
      if (!sessionIsActive(rootId, agent)) return
      // Review tier switched off: demanding a review that will be refused
      // would loop. Dirty tracking above still runs, so re-enabling the
      // tier later finds the unreviewed work waiting.
      if (!isTierEnabled(rootId, 'review')) return
      const gate = gateOf(rootId)
      if (gate.dirtyCwds.size === 0 && gate.unresolved === undefined) return
      if (gate.nudgedTurn === turn) return
      if (gate.stalled) return

      const body = nudgeText(gate, maxReviewRounds)
      if (body === undefined) return
      gate.nudgedTurn = turn
      if (gate.unresolved !== undefined && gate.rounds >= maxReviewRounds) {
        const wasStalled = gate.stalled === true
        gate.stalled = true
        if (!wasStalled) sharedRuntimeState?.recordGateMetric?.(rootId, 'stalled')
        // Only the stall is durable here; `nudgedTurn` stays in memory, so the
        // write happens only when the gate actually changed state.
        persistGate(rootId, gate)
      }
      syncOrchestration(rootId)
      const summary = gate.unresolved !== undefined
        ? (gate.rounds >= maxReviewRounds
          ? `质量闸门提醒：agy_review 已连续 ${gate.rounds} 轮未通过，请向用户汇报分歧`
          : `质量闸门提醒：agy_review 仍有 ${gate.unresolved.length} 项阻塞问题未修复`)
        : '质量闸门提醒：工作区变更尚未通过 agy_review 验收'
      agent.steer({
        id: randomUUID(),
        role: 'user',
        source: {
          kind: 'plugin:agy-mode',
          form: 'notice',
          summary,
        },
        content: [{ type: 'text', text: body }],
      })
    }), 'agy-mode.review-reminder')
  }

  function syncHydratedGates() {
    for (const [rootId, gate] of gates) {
      if (gate.dirtyCwds.size === 0 && gate.unresolved === undefined && gate.stalled !== true && gate.accepted === undefined) continue
      syncOrchestration(rootId)
    }
  }

  return {
    gateOf,
    dirStateOf,
    persistGate,
    acceptStalledGate,
    resetStalledRounds,
    publishControls,
    registerToolMiddleware,
    registerTurnStopping,
    settleReview,
    /** Capture the directory key/epoch before a DAG integration review starts. */
    async reviewContext(rootId, agent) {
      if (rootId === undefined || rootId === null || agent === undefined || agent === null) {
        throw new Error('DAG integration review requires a task root and live agent')
      }
      const callCwd = await canonicalCwd(resolveCwd({}, { agent }))
      const dirKey = await dirtyKeyFor(callCwd, workspaceFor({ agent }))
      const reviewEpoch = gateOf(rootId).dirs.get(dirKey)?.epoch ?? 0
      return { dirKey, reviewEpoch }
    },
    syncHydratedGates,
  }
}
