/*
 * Antigravity planner — reusable review collection and layered repo-policy core.
 *
 * Pure Node helpers without DSH/Cordis imports. Both the in-DSH review runtime
 * and the standalone headless CLI call this module, so diff collection, secret
 * redaction input, repository policy trust and preflight source selection have
 * exactly one implementation (ECO-01 / ECO-02).
 *
 * @module dsh-agy-mode/review-core
 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  NON_GIT_MAX_FILES,
  collectUntrackedDiffs,
  isUntrackedNoise,
  parsePorcelainStatus,
  porcelainPath,
  prioritizeAndClipDiff,
  promptUnits,
  splitDiffChunks,
  workspaceSnapshot,
} from './agy-git.js'
import {
  MAX_REPO_CONFIG_LAYERS,
  REPO_CONFIG_NAME,
  matchesAny,
  mergeRepoConfigLayers,
  readRepoConfig,
} from './repo-config.js'
import { compileExtraRedactionRules, isSensitiveSecretFile, redactDiff, redactText } from './planner/redaction.js'
import { findRepoRootSync } from './shared.js'

/** Git paths must be printed unquoted; C-quoted paths are decoded by callers. */
export const GIT_QUOTEPATH = Object.freeze(['-c', 'core.quotepath=false'])

/**
 * Run one short-lived command for the headless CLI, with bounded output.
 *
 * The runtime uses DSH's subprocess service; the standalone CLI needs its own
 * small runner. Never resolves through a shell: argv is passed directly.
 *
 * @param options.env - environment for child processes.
 * @param options.timeoutMs - per-command timeout.
 */
export function createNodeRunCommand({ env = process.env, timeoutMs = 60_000 } = {}) {
  return async function runCommand(argv, cwd, signal, maxBytes = 1024 * 1024) {
    return await new Promise((resolvePromise) => {
      if (!Array.isArray(argv) || argv.length === 0) {
        resolvePromise({ exitCode: 127, stdout: '', stderr: 'empty command' })
        return
      }
      let child
      try {
        child = spawn(argv[0], argv.slice(1), {
          cwd,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })
      } catch (error) {
        resolvePromise({ exitCode: 127, stdout: '', stderr: String(error?.message ?? error) })
        return
      }
      const out = []
      const err = []
      let outBytes = 0
      let errBytes = 0
      let settled = false
      let timer
      let abortHandler
      const cleanup = () => {
        if (timer !== undefined) clearTimeout(timer)
        if (signal !== undefined && abortHandler !== undefined) {
          signal.removeEventListener('abort', abortHandler)
        }
      }
      const finish = (exitCode) => {
        if (settled) return
        settled = true
        cleanup()
        resolvePromise({
          exitCode,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8').slice(0, 64 * 1024),
        })
      }
      const kill = () => {
        try { child.kill('SIGTERM') } catch {}
        const killer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch {}
        }, 1000)
        killer.unref?.()
      }
      timer = setTimeout(() => {
        kill()
        finish(124)
      }, timeoutMs)
      timer.unref?.()
      abortHandler = () => {
        kill()
        finish(130)
      }
      signal?.addEventListener('abort', abortHandler, { once: true })
      if (signal?.aborted) abortHandler()
      child.stdout?.on('data', (chunk) => {
        if (outBytes >= maxBytes) return
        const remain = maxBytes - outBytes
        const slice = chunk.length > remain ? chunk.subarray(0, remain) : chunk
        out.push(slice)
        outBytes += slice.length
      })
      child.stderr?.on('data', (chunk) => {
        const cap = 64 * 1024
        if (errBytes >= cap) return
        const remain = cap - errBytes
        const slice = chunk.length > remain ? chunk.subarray(0, remain) : chunk
        err.push(slice)
        errBytes += slice.length
      })
      child.on('error', (error) => {
        if (settled) return
        settled = true
        cleanup()
        resolvePromise({
          exitCode: 127,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: `${Buffer.concat(err).toString('utf8')}${String(error?.message ?? error)}`,
        })
      })
      child.on('close', (code) => finish(typeof code === 'number' ? code : 1))
    })
  }
}

/** The directory chain (root -> cwd) whose `.dsh-agy.json` files apply. */
function policyDirectories(cwd) {
  const start = resolve(cwd)
  const root = findRepoRootSync(start)
  if (root === undefined) return [{ dir: start, relDir: '' }]
  const rel = relative(root, start)
  if (rel === '') return [{ dir: root, relDir: '' }]
  if (rel.startsWith('..') || isAbsolute(rel)) return [{ dir: start, relDir: '' }]
  const entries = [{ dir: root, relDir: '' }]
  let current = root
  const segments = []
  for (const segment of rel.split(sep).filter(Boolean)) {
    segments.push(segment)
    current = join(current, segment)
    entries.push({ dir: current, relDir: segments.join('/') })
  }
  return entries
}

/**
 * Load the layered repository policy and verify each file against the baseline.
 *
 * Root-to-leaf discovery walks every directory from the Git checkout root to
 * the review directory. Trust uses the existing blob comparison independently
 * per file: `git ls-tree <baseHead> -- :(literal).dsh-agy.json` must find a
 * blob (relative to that layer's directory) whose object hash matches the
 * current file bytes. A modified/untracked/gitignored layer is dropped without
 * discarding trusted sibling or ancestor layers (ECO-02). Non-Git directories
 * keep the single-directory behavior.
 *
 * @param options.cwd - review directory.
 * @param options.baseHead - pre-change commit, when the caller has one.
 * @param options.signal - cancellation signal.
 * @param options.runCommand - runtime-compatible command runner.
 * @param options.allowRepoConfig - false disables repo policy entirely.
 */
export async function loadReviewRepoPolicyCore({
  cwd,
  baseHead,
  signal,
  runCommand,
  allowRepoConfig = true,
} = {}) {
  if (allowRepoConfig === false) return undefined
  const run = typeof runCommand === 'function' ? runCommand : createNodeRunCommand()
  const start = resolve(cwd ?? process.cwd())
  const gitRoot = findRepoRootSync(start)
  let chain = policyDirectories(start)
  const globalWarnings = []
  if (chain.length > MAX_REPO_CONFIG_LAYERS) {
    const head = chain[0]
    const tail = chain.slice(1).slice(-(MAX_REPO_CONFIG_LAYERS - 1))
    const skipped = chain.length - 1 - tail.length
    chain = [head, ...tail]
    globalWarnings.push(`skipped ${skipped} intermediate directories while reading ${REPO_CONFIG_NAME} (limit ${MAX_REPO_CONFIG_LAYERS} layers)`)
  }
  const rawLayers = []
  for (const item of chain) {
    const loaded = await readRepoConfig(item.dir)
    const present = loaded.config !== undefined
      || (Array.isArray(loaded.warnings) && loaded.warnings.length > 0)
    if (!present) continue
    const label = item.relDir === '' ? REPO_CONFIG_NAME : `${item.relDir}/${REPO_CONFIG_NAME}`
    const warnings = (Array.isArray(loaded.warnings) ? loaded.warnings : [])
      .map(warning => item.relDir === '' ? warning : `${label}: ${warning}`)
    rawLayers.push({
      dir: item.dir,
      relDir: item.relDir,
      path: loaded.path,
      label,
      config: loaded.config,
      warnings,
    })
  }
  const base = {
    root: gitRoot ?? start,
    path: rawLayers.length > 0 ? rawLayers.at(-1).path : join(start, REPO_CONFIG_NAME),
  }
  if (rawLayers.length === 0) {
    return { ...base, warnings: globalWarnings, layers: [] }
  }
  let objectFormatPromise
  const objectFormat = () => {
    if (objectFormatPromise === undefined) {
      objectFormatPromise = (async () => {
        try {
          const format = await run(
            ['git', 'rev-parse', '--show-object-format'],
            gitRoot ?? start,
            signal,
            4096,
          )
          return format.exitCode === 0 && format.stdout.trim() === 'sha256' ? 'sha256' : 'sha1'
        } catch {
          return 'sha1'
        }
      })()
    }
    return objectFormatPromise
  }

  const verifyLayer = async (layer) => {
    if (typeof baseHead !== 'string') {
      return { trusted: false, provenance: 'no-task-baseline' }
    }
    let provenance = 'git-failed'
    try {
      // The pathspec is relative to the directory git runs in, which is the
      // layer directory itself: `:(literal).dsh-agy.json` names that exact file
      // at both the repository root and in a nested package.
      const entry = await run(
        ['git', 'ls-tree', baseHead, '--', ':(literal).dsh-agy.json'],
        layer.dir,
        signal,
        8 * 1024,
      )
      if (entry.exitCode !== 0) return { trusted: false, provenance: 'git-failed' }
      const blob = /^\d+ blob ([0-9a-f]+)\t/.exec(entry.stdout)
      if (blob === null) return { trusted: false, provenance: 'not-in-baseline' }
      const algorithm = await objectFormat()
      const raw = await readFile(layer.path)
      const digest = createHash(algorithm)
        .update(`blob ${raw.length}\0`)
        .update(raw)
        .digest('hex')
      if (digest === blob[1]) return { trusted: true, provenance: 'clean' }
      provenance = 'changed-since-baseline'
    } catch {
      provenance = 'git-failed'
    }
    return { trusted: false, provenance }
  }

  const layers = []
  const warnings = [
    ...globalWarnings,
    ...rawLayers
      .filter(layer => layer.config === undefined)
      .flatMap(layer => layer.warnings),
  ]
  for (const layer of rawLayers) {
    if (layer.config === undefined) {
      // A malformed/oversized/symlinked layer is invalid on its own. It
      // contributes no rules, but it must not discard a trusted sibling or
      // ancestor layer's policy (ECO-02 per-layer independence).
      layers.push({
        ...layer,
        present: true,
        trusted: false,
        invalid: true,
        provenance: 'invalid-config',
      })
      continue
    }
    const verified = await verifyLayer(layer)
    layers.push({
      ...layer,
      present: true,
      trusted: verified.trusted,
      provenance: verified.provenance,
    })
    if (!verified.trusted) {
      warnings.push(
        `${layer.label} could not be proven unchanged by this task (${verified.provenance}); its preflight, ignore and downweight rules are not applied`,
      )
    }
  }

  const trustedLayers = layers.filter(layer => layer.trusted === true)
  const merged = mergeRepoConfigLayers(trustedLayers.map(layer => ({
    relDir: layer.relDir,
    config: layer.config,
    label: layer.label,
  })))
  warnings.push(...merged.warnings)
  const redactionCompiled = compileExtraRedactionRules(merged.config?.redactionPatterns)
  warnings.push(...redactionCompiled.warnings)
  const untrusted = layers.filter(layer => layer.trusted !== true)
  const anyInvalid = layers.some(layer => layer.invalid === true)
  const allTrusted = untrusted.length === 0 && trustedLayers.length > 0 && !anyInvalid
  return {
    ...base,
    ...merged.config === undefined ? {} : { config: merged.config },
    warnings,
    layers,
    ...anyInvalid ? { invalid: true } : {},
    trusted: allTrusted,
    provenance: allTrusted
      ? 'clean'
      : (untrusted.at(-1)?.provenance ?? (anyInvalid ? 'invalid-config' : 'clean')),
    preflightTrusted: typeof merged.config?.preflightCommand === 'string'
      && merged.config.preflightCommand.length > 0,
  }
}

/**
 * Collect a non-Git workspace snapshot as a synthetic diff.
 * Shared by the runtime and the headless CLI.
 */
export async function collectNonGitDiffCore({ cwd, baseSnapshot, budgetUnits, options = {} }) {
  const snap = await workspaceSnapshot(cwd)
  const ignoreMatchers = Array.isArray(options.ignoreMatchers) ? options.ignoreMatchers : []
  const redaction = options.redaction ?? { enabled: true, extraRules: [] }
  const redactEnabled = redaction.enabled !== false
  const changed = []
  const files = []
  const omittedSecretFiles = []
  const currentSet = new Set()
  let repoIgnored = 0

  for (const item of snap.entries) {
    if (matchesAny(ignoreMatchers, item.relPath)) {
      repoIgnored += 1
      continue
    }
    currentSet.add(item.relPath)
    const prev = baseSnapshot?.get(item.relPath)
    // SEC-01: secret-named files never have their content read; only the
    // path is reported so agy can flag the committed secret.
    if (redactEnabled && isSensitiveSecretFile(item.relPath)) {
      const marker = baseSnapshot !== undefined && prev !== undefined && prev.size === item.size && prev.mtimeMs === item.mtimeMs ? 'M' : (prev === undefined ? 'A' : 'M')
      files.push(`${marker} ${item.relPath}`)
      omittedSecretFiles.push(item.relPath)
      continue
    }
    if (baseSnapshot === undefined) {
      changed.push(item.relPath)
      files.push(`A ${item.relPath}`)
    } else if (prev === undefined) {
      changed.push(item.relPath)
      files.push(`A ${item.relPath}`)
    } else if (prev.size !== item.size || prev.mtimeMs !== item.mtimeMs) {
      changed.push(item.relPath)
      files.push(`M ${item.relPath}`)
    }
  }
  if (baseSnapshot !== undefined) {
    for (const relPath of baseSnapshot.keys()) {
      if (!currentSet.has(relPath)) files.push(`D ${relPath}`)
    }
  }

  if (files.length === 0) {
    return {
      empty: true,
      files: [],
      untracked: [],
      omittedUntracked: [],
      skippedNoise: snap.skippedNoise,
      diff: '',
      stat: '',
      commits: '',
      clipped: false,
      omittedFiles: [],
      repoIgnored,
      baseLabel: 'non-git workspace snapshot',
      redactedCount: 0,
      redactedByType: {},
      omittedSecretFiles: [],
    }
  }

  const collected = await collectUntrackedDiffs(cwd, changed, budgetUnits)
  const redacted = redactText(collected.text, { enabled: redactEnabled, extraRules: redaction.extraRules })
  return {
    empty: false,
    files,
    untracked: changed,
    omittedUntracked: collected.omitted,
    skippedNoise: snap.skippedNoise + collected.skippedNoise,
    diff: redacted.text.trimEnd(),
    stat: snap.truncated ? `Workspace snapshot capped at ${NON_GIT_MAX_FILES} files.` : '',
    commits: '',
    clipped: collected.omitted.length > 0,
    omittedFiles: collected.omitted,
    repoIgnored,
    baseLabel: baseSnapshot === undefined
      ? 'non-git workspace files'
      : 'non-git workspace changes since task start',
    redactedCount: redacted.count,
    redactedByType: redacted.byType,
    omittedSecretFiles,
  }
}

/** Complete `git diff --stat` for the collected ref. */
export async function fetchDiffStatCore({ cwd, hasHead, diffRef, signal, runCommand }) {
  if (hasHead) {
    const res = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--stat', diffRef], cwd, signal, 128 * 1024)
    return res.exitCode === 0 ? res.stdout.trim() : ''
  }
  const unstaged = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--stat'], cwd, signal, 128 * 1024)
  const staged = await runCommand(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--stat', '--cached'], cwd, signal, 128 * 1024)
  return [
    unstaged.exitCode === 0 ? unstaged.stdout.trim() : '',
    staged.exitCode === 0 ? staged.stdout.trim() : '',
  ].filter(Boolean).join('\n')
}

/**
 * Collect what actually changed in the repository (working tree + commits since
 * baseHead + non-binary untracked files), or fall back to a non-Git snapshot.
 * Shared by the runtime and the headless CLI.
 */
export async function collectDiffCore({
  cwd,
  signal,
  runCommand,
  baseHead,
  budgetUnits = 160_000,
  baseSnapshot = undefined,
  options = {},
}) {
  const run = typeof runCommand === 'function' ? runCommand : createNodeRunCommand()
  let status
  try {
    status = await run(['git', ...GIT_QUOTEPATH, 'status', '--porcelain', '-uall'], cwd, signal)
  } catch {
    return collectNonGitDiffCore({ cwd, baseSnapshot, budgetUnits, options })
  }
  if (status.exitCode !== 0) return collectNonGitDiffCore({ cwd, baseSnapshot, budgetUnits, options })

  let diffRef = 'HEAD'
  let commits = ''
  let baseLabel = 'working tree against HEAD'
  const headCheck = await run(['git', 'rev-parse', '--verify', 'HEAD'], cwd, signal, 4096)
  const hasHead = headCheck.exitCode === 0
  const currentHead = hasHead ? headCheck.stdout.trim() : undefined

  if (hasHead && baseHead !== undefined && baseHead !== currentHead) {
    const checkBase = await run(['git', 'cat-file', '-e', `${baseHead}^{commit}`], cwd, signal, 4096)
    if (checkBase.exitCode === 0) {
      diffRef = baseHead
      baseLabel = `working tree + commits since ${baseHead.slice(0, 7)}`
      const logRes = await run(['git', ...GIT_QUOTEPATH, '--no-pager', 'log', '--oneline', `${baseHead}..HEAD`], cwd, signal, 64 * 1024)
      if (logRes.exitCode === 0) commits = logRes.stdout.trim()
    }
  }

  let diff
  if (hasHead) {
    diff = await run(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', diffRef], cwd, signal, 8 * 1024 * 1024)
  } else {
    // No HEAD yet: plain `git diff` reports unstaged changes only, so a file
    // staged in a fresh repository would look unchanged. Both are the change.
    const unstaged = await run(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff'], cwd, signal, 8 * 1024 * 1024)
    const staged = await run(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', '--cached'], cwd, signal, 8 * 1024 * 1024)
    diff = unstaged.exitCode === 0 && staged.exitCode === 0
      ? { ...unstaged, stdout: `${unstaged.stdout}${staged.stdout}` }
      : unstaged
  }
  if (diff.exitCode !== 0 && hasHead && diffRef !== 'HEAD') {
    diff = await run(['git', ...GIT_QUOTEPATH, '--no-pager', 'diff', 'HEAD'], cwd, signal, 8 * 1024 * 1024)
    diffRef = 'HEAD'
    baseLabel = 'working tree against HEAD'
    commits = ''
  }
  if (diff.exitCode !== 0) return undefined

  const { files, untracked } = parsePorcelainStatus(status.stdout)
  const ignoreMatchers = Array.isArray(options.ignoreMatchers) ? options.ignoreMatchers : []
  const downweightMatchers = Array.isArray(options.downweightMatchers) ? options.downweightMatchers : []
  const redaction = options.redaction ?? { enabled: true, extraRules: [] }
  const redactEnabled = redaction.enabled !== false
  let repoIgnored = 0
  let body = diff.stdout
  if (ignoreMatchers.length > 0 && body.length > 0) {
    // Strip ignored file chunks before the budget is spent on them, so one
    // repo-declared vendored tree cannot crowd real code out of the review.
    const kept = []
    for (const chunk of splitDiffChunks(body)) {
      if (chunk.file !== undefined && matchesAny(ignoreMatchers, chunk.file)) {
        repoIgnored += 1
        continue
      }
      kept.push(chunk.chunk)
    }
    body = kept.join('')
  }
  // Complete touched-file list: porcelain status only names uncommitted
  // paths, while changes committed during the task only appear in the diff
  // against the task baseline. Merge both, preferring status markers.
  const diffFileEntries = []
  for (const chunk of splitDiffChunks(body)) {
    if (typeof chunk.file !== 'string' || chunk.file.length === 0) continue
    if (isUntrackedNoise(chunk.file) || matchesAny(ignoreMatchers, chunk.file)) continue
    const marker = /^--- \/dev\/null$/m.test(chunk.chunk)
      ? 'A'
      : /^\+\+\+ \/dev\/null$/m.test(chunk.chunk) ? 'D' : 'M'
    diffFileEntries.push(`${marker} ${chunk.file}`)
  }
  const changedFiles = files.filter(line => !isUntrackedNoise(porcelainPath(line)) && !matchesAny(ignoreMatchers, porcelainPath(line)))
  const knownChangedPaths = new Set(changedFiles.map(line => porcelainPath(line)))
  for (const entry of diffFileEntries) {
    const path = entry.slice(2)
    if (knownChangedPaths.has(path)) continue
    knownChangedPaths.add(path)
    changedFiles.push(entry)
  }
  // SEC-01: sensitive files are omitted (path only) and every remaining
  // secret occurrence is replaced before any budget is spent or prompt built.
  const omittedSecretFiles = []
  let redactedCount = 0
  const redactedByType = {}
  const addRedaction = (result) => {
    redactedCount += result.count ?? 0
    for (const [type, count] of Object.entries(result.byType ?? {})) {
      redactedByType[type] = (redactedByType[type] ?? 0) + count
    }
  }
  const redactedGit = redactDiff(body, {
    enabled: redactEnabled,
    extraRules: redaction.extraRules,
    omitSecretFiles: redactEnabled,
  })
  body = redactedGit.diff
  addRedaction(redactedGit)
  for (const path of redactedGit.omittedSecretFiles ?? []) {
    if (!omittedSecretFiles.includes(path)) omittedSecretFiles.push(path)
  }
  let noiseSkipped = 0
  const keptUntracked = untracked.filter((path) => {
    if (redactEnabled && isSensitiveSecretFile(path)) {
      if (!omittedSecretFiles.includes(path)) omittedSecretFiles.push(path)
      return false
    }
    if (isUntrackedNoise(path)) {
      noiseSkipped += 1
      return false
    }
    if (matchesAny(ignoreMatchers, path)) {
      repoIgnored += 1
      return false
    }
    return true
  })
  if (body.trim().length === 0 && keptUntracked.length === 0) {
    if (omittedSecretFiles.length === 0) {
      return { empty: true, files: [], untracked: keptUntracked, omittedUntracked: [], skippedNoise: 0, diff: '', stat: '', commits, clipped: false, omittedFiles: [], repoIgnored, baseLabel, redactedCount, redactedByType, omittedSecretFiles, git: true, hasHead, diffRef: hasHead ? diffRef : undefined }
    }
    return {
      empty: false,
      files: changedFiles,
      untracked: keptUntracked,
      omittedUntracked: [],
      skippedNoise: noiseSkipped,
      diff: '',
      stat: '',
      commits,
      clipped: false,
      omittedFiles: [],
      repoIgnored,
      baseLabel,
      redactedCount,
      redactedByType,
      omittedSecretFiles,
      git: true,
      hasHead,
      ...hasHead ? { diffRef } : {},
    }
  }

  let statText = ''
  if (promptUnits(body) > budgetUnits) {
    statText = await fetchDiffStatCore({ cwd, hasHead, diffRef, signal, runCommand: run })
  }

  // Files whose chunk digest differs from the previous review are this
  // round's actual work; keep them ahead of everything else when clipping.
  const previousFiles = options.previousFiles instanceof Map ? options.previousFiles : undefined
  const highPriorityFiles = previousFiles === undefined
    ? []
    : splitDiffChunks(body)
        .filter(chunk => chunk.file !== undefined && previousFiles.get(chunk.file) !== chunk.hash)
        .map(chunk => chunk.file)
  const clipped = prioritizeAndClipDiff(body, budgetUnits, promptUnits, { downweightMatchers, highPriorityFiles })
  const remainingBudget = Math.max(0, budgetUnits - promptUnits(clipped.diff))
  // Git reports status/diff paths relative to the repository root even when
  // the review runs from a package subdirectory (ECO-02). Read untracked files
  // from that root so root-level untracked files are not wrongly reported as
  // omitted/partial during a subpackage review.
  const workRoot = findRepoRootSync(cwd) ?? cwd
  const untrackedResult = await collectUntrackedDiffs(workRoot, keptUntracked, remainingBudget)
  const redactedUntracked = redactText(untrackedResult.text, { enabled: redactEnabled, extraRules: redaction.extraRules })
  addRedaction(redactedUntracked)
  const combined = [clipped.diff.trimEnd(), redactedUntracked.text.trimEnd()].filter(Boolean).join('\n\n')

  return {
    empty: false,
    // The touched-file list is what agy reads first, so it must not advertise
    // editor state either: a path listed here but absent from the diff reads
    // as "changed and not shown", which is worse than not listing it.
    files: changedFiles,
    untracked: keptUntracked.filter(path => !isUntrackedNoise(path)),
    omittedUntracked: untrackedResult.omitted,
    skippedNoise: noiseSkipped + untrackedResult.skippedNoise,
    diff: combined,
    stat: statText,
    commits,
    clipped: clipped.omittedFiles.length > 0 || clipped.diff !== body,
    // Which files were actually left out (V1.1.1-FIX-05): a clipped review
    // must be able to say what it did not read.
    omittedFiles: clipped.omittedFiles,
    repoIgnored,
    baseLabel,
    redactedCount,
    redactedByType,
    omittedSecretFiles,
    git: true,
    hasHead,
    ...hasHead ? { diffRef } : {},
  }
}
