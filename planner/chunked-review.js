/*
 * Antigravity planner — chunked (map-reduce) review helpers (REV-01).
 *
 * Pure building blocks for reviewing a large diff in slices: partition chunks
 * under a per-call budget with a coverage manifest, estimate cost before
 * spending, build the per-chunk and reduce prompts, merge results under the
 * unchanged gate rule (any blocker/major or failed chunk fails), and run
 * chunk workers through a bounded concurrency pool. The runtime wiring lives
 * in `planner/review.js`; nothing here touches DSH or the CLI.
 *
 * @module dsh-agy-mode/planner/chunked-review
 */
import { promptUnits } from '../agy-git.js'
import { clipToMeasure } from './prompt-budget.js'

const ROOT_LABEL = '(root)'
const UNKNOWN_LABEL = '(unknown path)'
const BLOCKING_SEVERITIES = new Set(['blocker', 'major'])
const REVIEW_SEVERITIES = new Set(['blocker', 'major', 'minor', 'nit'])

/** Shared context (requirement/evidence/rubric) cap inside one chunk prompt. */
export const MAX_CHUNK_SHARED_CONTEXT_UNITS = 16_000
/** Diff cap inside one chunk prompt; `partitionDiffChunks` should stay below it. */
export const MAX_CHUNK_DIFF_UNITS = 96_000
/** Shared context cap inside the reduce prompt. */
export const MAX_REDUCE_CONTEXT_UNITS = 16_000
/** Chunk-result transcript cap inside the reduce prompt. */
export const MAX_REDUCE_RESULTS_UNITS = 64_000

/** Directory/module prefix used to group chunks; root files share `(root)`. */
function directoryPrefix(file) {
  if (typeof file !== 'string' || file.length === 0) return UNKNOWN_LABEL
  const normalized = file.replace(/\\/g, '/')
  const cut = normalized.lastIndexOf('/')
  if (cut === -1) return ROOT_LABEL
  return cut === 0 ? '/' : normalized.slice(0, cut)
}

/** First hunk (`@@`) index in one diff chunk, or -1 when the chunk has none. */
function firstHunkIndex(text) {
  const match = /^@@/m.exec(text)
  return match === null ? -1 : match.index
}

/** Split the hunk region of a diff into per-hunk strings (each starts `@@`). */
function splitHunks(text) {
  const starts = []
  const re = /^@@/gm
  let match
  while ((match = re.exec(text)) !== null) starts.push(match.index)
  if (starts.length === 0) return []
  return starts.map((start, index) => text.slice(start, index + 1 < starts.length ? starts[index + 1] : text.length))
}

/**
 * Split one oversized chunk into budget-sized parts.
 *
 * Hunks are added whole while header + hunks fit `budget`. A single hunk that
 * cannot fit is clipped (never splitting a character) and its part is marked
 * `partial: true`; subsequent hunks still get their own parts. `maxParts`
 * folds the remaining hunks into the last allowed part (clipped, partial) so
 * `maxChunks` remains a hard cap. When the chunk has no hunks, or its header
 * alone fills the budget, the whole chunk is clipped to `budget`.
 */
function splitOversizedChunk(item, budget, measure, maxParts) {
  const text = item.chunk
  if (!(budget > 0)) return [{ diff: '', units: 0, partial: true }]
  const clippedWhole = () => {
    const diff = clipToMeasure(text, budget, '\n…[chunk truncated at budget]', measure)
    return [{ diff, units: measure(diff), partial: true }]
  }
  const headerEnd = firstHunkIndex(text)
  if (headerEnd === -1) return clippedWhole()
  const header = text.slice(0, headerEnd)
  const headerUnits = measure(header)
  if (headerUnits >= budget) return clippedWhole()
  const hunks = splitHunks(text.slice(headerEnd))
  if (hunks.length === 0) return clippedWhole()

  const parts = []
  const emit = (hunkTexts, partial) => {
    const diff = header + hunkTexts.join('')
    parts.push({ diff, units: measure(diff), partial })
  }
  let currentHunks = []
  let currentUnits = 0
  const remainingBudget = budget - headerUnits
  for (const hunk of hunks) {
    const hunkUnits = measure(hunk)
    if (currentUnits + hunkUnits <= remainingBudget) {
      currentHunks.push(hunk)
      currentUnits += hunkUnits
      continue
    }
    if (currentHunks.length > 0) {
      emit(currentHunks, false)
      currentHunks = []
      currentUnits = 0
      if (hunkUnits <= remainingBudget) {
        currentHunks.push(hunk)
        currentUnits = hunkUnits
        continue
      }
    }
    // A single hunk larger than the whole remaining budget: clip just the hunk
    // so the file header stays intact, and keep later hunks in later parts.
    emit([clipToMeasure(hunk, remainingBudget, '\n…[hunk truncated at budget]', measure)], true)
  }
  if (currentHunks.length > 0) emit(currentHunks, false)
  if (parts.length === 0) return clippedWhole()

  if (parts.length > maxParts) {
    const kept = parts.slice(0, Math.max(0, maxParts - 1))
    // Reassemble the remaining hunks from the parts' bodies (each part is
    // `header + hunks`), then clip them into the final allowed slot.
    const remainder = parts.slice(Math.max(0, maxParts - 1)).map(part => part.diff.slice(header.length)).join('')
    const lastDiff = header + clipToMeasure(remainder, remainingBudget, '\n…[remaining hunks truncated at budget]', measure)
    return [...kept, { diff: lastDiff, units: measure(lastDiff), partial: true }]
  }
  return parts
}

/** Build one packed (multi-file/multi-group) chunk entry. */
function buildPackedChunk(state, index, measure) {
  const diff = state.items.map(item => item.chunk).join('')
  const files = []
  const keys = []
  for (const item of state.items) {
    if (!files.includes(item.displayName)) files.push(item.displayName)
    if (!keys.includes(item.groupKey)) keys.push(item.groupKey)
  }
  const label = keys.length === 1 ? keys[0] : keys.join(' + ')
  return {
    id: `chunk-${index + 1}`,
    label: label.length > 0 ? label : `chunk-${index + 1}`,
    files,
    diff,
    units: measure(diff),
  }
}

/**
 * Partition per-file diff chunks into budgeted review slices with coverage.
 *
 * Chunks are grouped by directory/module prefix (first appearance order) so
 * related files stay adjacent, then adjacent small groups are packed together
 * while their combined diff stays within `chunkBudgetUnits`. A chunk that is
 * larger than the budget on its own is split on `@@` hunk boundaries; a single
 * hunk that still exceeds the budget is clipped with an explicit note and the
 * resulting part is marked `partial: true`. Every input chunk is covered by
 * at least one output chunk, or — only when `maxChunks` leaves no slot — is
 * listed in `coverageManifest.omittedFiles`. Unknown-path chunks from
 * `splitDiffChunks` are covered under a stable `(unknown path #N)` name.
 *
 * @param chunks - `splitDiffChunks()` output (arrays of `{ file?, chunk, ... }`).
 * @param chunkBudgetUnits - per-chunk diff budget in `measure` units.
 * @param options.maxChunks - hard output cap (default 12; always >= 1).
 * @param options.measure - unit counter; defaults to `promptUnits`.
 * @returns `{ chunks: [{ id, label, files, diff, units, partial? }], coverageManifest: { totalFiles, coveredFiles, omittedFiles, chunkCount } }`.
 */
export function partitionDiffChunks(chunks, chunkBudgetUnits, { maxChunks = 12, measure = promptUnits } = {}) {
  const list = Array.isArray(chunks) ? chunks : []
  const budget = typeof chunkBudgetUnits === 'number' && Number.isFinite(chunkBudgetUnits)
    ? Math.max(0, chunkBudgetUnits)
    : Infinity
  const max = Number.isFinite(maxChunks) ? Math.max(1, Math.trunc(maxChunks)) : Number.MAX_SAFE_INTEGER

  const allFiles = []
  const seenFiles = new Set()
  const items = []
  for (let index = 0; index < list.length; index += 1) {
    const raw = list[index]
    const file = typeof raw?.file === 'string' && raw.file.length > 0 ? raw.file : undefined
    const chunk = typeof raw === 'string'
      ? raw
      : typeof raw?.chunk === 'string' ? raw.chunk : ''
    const displayName = file ?? `(unknown path #${index + 1})`
    if (!seenFiles.has(displayName)) {
      seenFiles.add(displayName)
      allFiles.push(displayName)
    }
    const units = measure(chunk)
    items.push({
      index,
      file,
      displayName,
      groupKey: directoryPrefix(file),
      chunk,
      units,
      oversized: units > budget,
    })
  }

  // Group by directory prefix, keeping adapters of the same directory adjacent
  // while preserving the diff's deterministic order across directories.
  const groups = []
  const byKey = new Map()
  for (const item of items) {
    let group = byKey.get(item.groupKey)
    if (group === undefined) {
      group = { key: item.groupKey, items: [] }
      byKey.set(item.groupKey, group)
      groups.push(group)
    }
    group.items.push(item)
  }
  const ordered = groups.flatMap(group => group.items)

  const out = []
  const covered = new Set()
  let current
  const flush = () => {
    if (current === undefined || current.items.length === 0) {
      current = undefined
      return
    }
    out.push(buildPackedChunk(current, out.length, measure))
    for (const item of current.items) covered.add(item.displayName)
    current = undefined
  }

  for (const item of ordered) {
    if (item.oversized) {
      flush()
      const slots = max - out.length
      if (slots <= 0) continue
      const parts = splitOversizedChunk(item, budget, measure, slots)
      for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
        const part = parts[partIndex]
        out.push({
          id: `chunk-${out.length + 1}`,
          label: parts.length > 1 ? `${item.displayName} (part ${partIndex + 1}/${parts.length})` : item.displayName,
          files: [item.displayName],
          diff: part.diff,
          units: part.units,
          ...(part.partial ? { partial: true } : {}),
        })
        covered.add(item.displayName)
      }
      continue
    }
    if (current === undefined) {
      if (out.length >= max) continue
      current = { items: [item], units: item.units }
      continue
    }
    if (current.units + item.units <= budget) {
      current.items.push(item)
      current.units += item.units
      continue
    }
    flush()
    if (out.length >= max) continue
    current = { items: [item], units: item.units }
  }
  flush()

  const coveredFiles = allFiles.filter(file => covered.has(file))
  const omittedFiles = allFiles.filter(file => !covered.has(file))
  return {
    chunks: out,
    coverageManifest: {
      totalFiles: allFiles.length,
      coveredFiles,
      omittedFiles,
      chunkCount: out.length,
    },
  }
}

/** Non-negative finite number or fallback. */
function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

/**
 * Estimate what a chunked review will cost before a single call is made.
 *
 * One review call per chunk plus one reduce call (`chunkCount + 1`), and
 * roughly `ceil(totalUnits / 3.5)` input tokens for the chunk diffs. When
 * `spend` and `limits` (`softCallLimit`/`softTokenLimit`, as read from the
 * guardrails config) are supplied, the projection is compared against the
 * current task spend. Soft limits never block: crossing one sets
 * `wouldExceedSoftLimit` and adds a `warning` string for the tool result.
 *
 * @param chunks - chunk array or a `partitionDiffChunks()` result.
 * @param options.spend - `{ calls?, input?, output?, thinking?, tokens? }`.
 * @param options.limits - `{ softCallLimit?, softTokenLimit? }`.
 * @returns `{ chunkCount, estimatedCalls, estimatedInputTokens, wouldExceedSoftLimit, warning? }`.
 */
export function estimateChunkedReviewCost(chunks, { spend, limits } = {}) {
  const list = Array.isArray(chunks)
    ? chunks
    : Array.isArray(chunks?.chunks) ? chunks.chunks : []
  const chunkCount = list.length
  const estimatedCalls = chunkCount + 1
  let totalUnits = 0
  for (const chunk of list) {
    totalUnits += typeof chunk?.units === 'number' && Number.isFinite(chunk.units)
      ? Math.max(0, chunk.units)
      : promptUnits(typeof chunk?.diff === 'string' ? chunk.diff : '')
  }
  const estimatedInputTokens = Math.ceil(totalUnits / 3.5)

  const usedCalls = finiteOr(spend?.calls, 0)
  const usedTokens = typeof spend?.tokens === 'number' && Number.isFinite(spend.tokens)
    ? Math.max(0, spend.tokens)
    : finiteOr(spend?.input, 0) + finiteOr(spend?.output, 0) + finiteOr(spend?.thinking, 0)
  const callLimit = finiteOr(limits?.softCallLimit ?? limits?.maxCalls ?? limits?.callLimit, 0)
  const tokenLimit = finiteOr(limits?.softTokenLimit ?? limits?.maxTokens ?? limits?.tokenLimit, 0)
  const projectedCalls = usedCalls + estimatedCalls
  const projectedTokens = usedTokens + estimatedInputTokens
  const overCalls = callLimit > 0 && projectedCalls > callLimit
  const overTokens = tokenLimit > 0 && projectedTokens > tokenLimit
  const wouldExceedSoftLimit = overCalls || overTokens
  const exceeded = []
  if (overCalls) exceeded.push(`${projectedCalls}/${callLimit} calls`)
  if (overTokens) exceeded.push(`~${projectedTokens}/${tokenLimit} tokens`)
  return {
    chunkCount,
    estimatedCalls,
    estimatedInputTokens,
    wouldExceedSoftLimit,
    ...(wouldExceedSoftLimit
      ? { warning: `⚠ chunked review would need ~${estimatedCalls} call(s) and ~${estimatedInputTokens} input tokens, exceeding the soft limit (${exceeded.join(', ')}). Soft limits only warn; the review will still run.` }
      : {}),
  }
}

/** Shared context accepted as a prompt-ready string, or `{ text }` / `{ tail }`. */
function contextText(sharedContext) {
  if (typeof sharedContext === 'string') return sharedContext
  if (Array.isArray(sharedContext)) return sharedContext.filter(part => typeof part === 'string').join('\n')
  if (sharedContext !== null && typeof sharedContext === 'object') {
    if (typeof sharedContext.text === 'string') return sharedContext.text
    if (typeof sharedContext.tail === 'string') return sharedContext.tail
  }
  return ''
}

/** The grading-rules footer shared by chunk and reduce prompts; never clipped. */
function gradingRules() {
  return [
    'Findings and grading rules:',
    '- Report only defects you can point at: wrong behaviour, missed cases, broken callers, unclear error handling, missing or inadequate tests, and anything that does not meet the requirement. Do not restate the work back.',
    '- Every finding needs a severity (blocker, major, minor, or nit), a concrete problem, the file and line when known, and a fix when possible. Return the structured object required by the review schema: verdict, summary, findings.',
    '- Blockers and major findings must be things that make the delivered work wrong, unsafe, or incomplete for what was asked.',
    '- The verdict is "pass" only when nothing at blocker or major severity remains; minor notes and nits may accompany a pass.',
    '- ANY blocker or major finding in this chunk or in any other chunk, and ANY failed or invalid chunk, FAILS the whole review. Never pass a slice that contains, or could hide, a blocker or major.',
  ].join('\n')
}

/** Normalize a manifest for prompt rendering; tolerates a missing manifest. */
function normalizeManifest(manifest, fallbackChunk) {
  const coveredFiles = Array.isArray(manifest?.coveredFiles)
    ? manifest.coveredFiles.filter(file => typeof file === 'string')
    : (Array.isArray(fallbackChunk?.files) ? fallbackChunk.files.filter(file => typeof file === 'string') : [])
  const omittedFiles = Array.isArray(manifest?.omittedFiles)
    ? manifest.omittedFiles.filter(file => typeof file === 'string')
    : []
  const totalFiles = Number.isInteger(manifest?.totalFiles)
    ? manifest.totalFiles
    : coveredFiles.length + omittedFiles.length
  const chunkCount = Number.isInteger(manifest?.chunkCount) && manifest.chunkCount > 0
    ? manifest.chunkCount
    : 1
  return { totalFiles, coveredFiles, omittedFiles, chunkCount }
}

/**
 * Build the prompt for one diff slice in a chunked review.
 *
 * Includes the coverage manifest (so the model knows other slices exist and
 * what was omitted), the chunk's files and diff, the caller's shared context
 * (work/requirements/evidence/rubric tail, bounded), and the grading rules
 * that any blocker/major fails the whole review. Root supplies the schema and
 * CLI options to the review call itself.
 *
 * @param chunk - one entry from `partitionDiffChunks().chunks`.
 * @param manifest - `coverageManifest` from the same partition call.
 * @param sharedContext - prompt-ready string or `{ text }` / `{ tail }`.
 * @returns prompt string, bounded to the exported `MAX_*` caps + fixed wrapper.
 */
export function buildChunkPrompt(chunk, manifest, sharedContext) {
  const current = chunk ?? {}
  const coverage = normalizeManifest(manifest, current)
  const files = Array.isArray(current.files) ? current.files.filter(file => typeof file === 'string') : []
  const context = clipToMeasure(contextText(sharedContext), MAX_CHUNK_SHARED_CONTEXT_UNITS, '\n…[shared context truncated: {n} units omitted]')
  const diff = clipToMeasure(typeof current.diff === 'string' ? current.diff : '', MAX_CHUNK_DIFF_UNITS, '\n…[chunk diff truncated: {n} units omitted]')
  const lines = [
    'You are the quality gate for one slice of a larger change another engineer just finished. Judge the code, not the description.',
    '',
    `Chunk ${typeof current.id === 'string' ? current.id : 'chunk-1'} of ${coverage.chunkCount}: ${typeof current.label === 'string' && current.label.length > 0 ? current.label : '(unlabelled)'}`,
    `Files in this chunk: ${files.length > 0 ? files.join(', ') : '(unknown)'}`,
    `Coverage: ${coverage.coveredFiles.length} of ${coverage.totalFiles} file(s) are covered across ${coverage.chunkCount} chunk(s). Other chunks are reviewed separately; judge this slice on what you can see here.`,
    ...(coverage.omittedFiles.length > 0
      ? [`Files not covered by any chunk (explicitly omitted): ${coverage.omittedFiles.join(', ')}. A partial review cannot be signed off; do not treat omitted files as verified.`]
      : []),
    ...(current.partial === true
      ? ['This chunk is PARTIAL: some diff content was clipped to fit the budget. Treat missing code as unverified and do not pass it without qualification.']
      : []),
    '',
  ]
  if (context.trim().length > 0) lines.push(context, '')
  lines.push('This is the diff slice under review:', '```diff', diff, '```', '', gradingRules())
  return lines.join('\n')
}

/** Compact finding line for the reduce transcript. */
function formatFindingLine(finding) {
  const where = typeof finding?.file === 'string'
    ? ` (${finding.file}${Number.isInteger(finding?.line) ? `:${finding.line}` : ''})`
    : Number.isInteger(finding?.line) ? ` (line ${finding.line})` : ''
  const fix = typeof finding?.fix === 'string' && finding.fix.length > 0 ? `\n    fix: ${finding.fix}` : ''
  return `  - [${String(finding?.severity ?? 'unknown')}] ${String(finding?.problem ?? '')}${where}${fix}`
}

/** One chunk result rendered for the reduce prompt. */
function formatChunkResult(result, index) {
  const id = typeof result?.id === 'string' && result.id.length > 0 ? result.id : `chunk-${index + 1}`
  const label = typeof result?.label === 'string' && result.label.length > 0 ? result.label : '(unlabelled)'
  const files = Array.isArray(result?.files) ? result.files.filter(file => typeof file === 'string') : []
  const structured = result?.structured !== null && typeof result?.structured === 'object' ? result.structured : undefined
  const verdict = result?.verdict ?? structured?.verdict ?? 'invalid'
  const summary = typeof result?.summary === 'string'
    ? result.summary
    : typeof structured?.summary === 'string' ? structured.summary : ''
  const findings = Array.isArray(result?.findings)
    ? result.findings
    : Array.isArray(structured?.findings) ? structured.findings : []
  const ms = typeof result?.ms === 'number' && Number.isFinite(result.ms) ? ` · ${Math.round(result.ms)}ms` : ''
  const lines = [`[${id}] ${label} (${files.length > 0 ? files.join(', ') : 'unknown files'}) — verdict: ${String(verdict)}${ms}`]
  if (typeof result?.error === 'string' && result.error.length > 0) lines.push(`  ERROR: ${result.error}`)
  if (result?.invalid === true) lines.push('  INVALID: this chunk returned no trustworthy structured review; the whole review must fail.')
  if (result?.partial === true) lines.push('  PARTIAL: this chunk diff was clipped; coverage is incomplete.')
  if (summary.length > 0) lines.push(`  summary: ${summary}`)
  for (const finding of findings) lines.push(formatFindingLine(finding))
  return lines.join('\n')
}

/**
 * Build the lightweight reduce prompt over all per-chunk results.
 *
 * Gives the reducer the coverage manifest, the caller's shared context, every
 * chunk's verdict/summary/findings (errors and partial flags included), and
 * the dedupe/merge instructions plus the same grading rules: any blocker or
 * major finding, or any failed/invalid chunk, fails the final verdict.
 *
 * @param chunkResults - per-chunk results (see `mergeChunkResults()`).
 * @param manifest - `coverageManifest` from `partitionDiffChunks()`.
 * @param sharedContext - prompt-ready string or `{ text }` / `{ tail }`.
 * @returns prompt string, bounded to `MAX_REDUCE_*` caps + fixed wrapper.
 */
export function buildReducePrompt(chunkResults, manifest, sharedContext, options = {}) {
  const list = Array.isArray(chunkResults) ? chunkResults : []
  const coverage = normalizeManifest({ chunkCount: list.length, ...manifest }, undefined)
  const rawTranscript = list.map((result, index) => formatChunkResult(result, index)).join('\n\n')
  const render = (context, transcript) => {
    const lines = [
      'You are the final reducer for a chunked quality-gate review. Merge the per-chunk results into one structured review; do not rubber-stamp them.',
      '',
      `Coverage: ${coverage.coveredFiles.length} of ${coverage.totalFiles} file(s) covered across ${coverage.chunkCount} chunk(s), ${list.length} result(s) received.`,
      ...(coverage.omittedFiles.length > 0
        ? [`Files not covered by any chunk (explicitly omitted): ${coverage.omittedFiles.join(', ')}. A partial review cannot be signed off.`]
        : []),
      '',
    ]
    if (context.trim().length > 0) lines.push(context, '')
    lines.push(
      'Per-chunk results:',
      transcript.length > 0 ? transcript : '(no chunk results)',
      '',
      'Reduce instructions:',
      '- Deduplicate findings that report the same severity, file, line and problem (ignoring whitespace/case/punctuation differences), but never drop a distinct finding.',
      '- Merge cross-chunk findings and keep every blocker and major finding reported by any chunk or discovered while merging.',
      '- If any chunk failed, was invalid, or reported a blocker or major finding, the final verdict MUST be "fail".',
      '- If any finding you keep is blocker or major, or the verdict is "fail" for an unexplained reason with no findings, the final verdict MUST be "fail".',
      '- Return the structured review object required by the review schema: verdict, summary, findings.',
      '',
      gradingRules(),
    )
    return lines.join('\n')
  }
  let context = clipToMeasure(contextText(sharedContext), MAX_REDUCE_CONTEXT_UNITS, '\n…[shared context truncated: {n} units omitted]')
  let transcript = clipToMeasure(rawTranscript, MAX_REDUCE_RESULTS_UNITS, '\n…[chunk results truncated: {n} units omitted]')
  let prompt = render(context, transcript)
  const maxUnits = typeof options?.maxUnits === 'number' && Number.isFinite(options.maxUnits) && options.maxUnits > 0
    ? Math.floor(options.maxUnits)
    : Infinity
  const measure = typeof options?.measure === 'function' ? options.measure : promptUnits
  if (maxUnits !== Infinity && measure(prompt) > maxUnits) {
    // Keep the grading-rules footer and reducer instructions intact while
    // fitting context and the per-chunk transcript into a tighter transport.
    const fixed = measure(render('', ''))
    const room = Math.max(0, maxUnits - fixed - 32)
    const contextCap = Math.min(MAX_REDUCE_CONTEXT_UNITS, Math.max(0, Math.floor(room * 0.25)))
    context = clipToMeasure(contextText(sharedContext), contextCap, '\n…[shared context truncated: {n} units omitted]')
    const transcriptCap = Math.min(MAX_REDUCE_RESULTS_UNITS, Math.max(0, room - measure(context)))
    transcript = clipToMeasure(rawTranscript, transcriptCap, '\n…[chunk results truncated: {n} units omitted]')
    prompt = render(context, transcript)
  }
  return prompt
}

/** Normalize one finding, returning undefined when it cannot be trusted. */
function normalizeFinding(finding) {
  if (finding === null || typeof finding !== 'object' || Array.isArray(finding)) return undefined
  if (!REVIEW_SEVERITIES.has(finding.severity)) return undefined
  if (typeof finding.problem !== 'string' || finding.problem.trim().length === 0) return undefined
  return {
    severity: finding.severity,
    ...(typeof finding.file === 'string' && finding.file.length > 0 ? { file: finding.file } : {}),
    ...(Number.isInteger(finding.line) ? { line: finding.line } : {}),
    problem: finding.problem,
    ...(typeof finding.fix === 'string' && finding.fix.length > 0 ? { fix: finding.fix } : {}),
  }
}

/** Dedupe key: same severity/file/line and normalized problem text. */
function findingKey(finding) {
  const file = typeof finding.file === 'string'
    ? finding.file.replace(/\\/g, '/').replace(/^\.\//, '').trim()
    : ''
  const problem = finding.problem
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/[.。]+$/, '')
  return `${finding.severity}\0${file}\0${finding.line ?? ''}\0${problem}`
}

/**
 * Merge per-chunk structured results and the reduce answer under the gate rule.
 *
 * Invariant (fail-closed): the final verdict is `fail` when any chunk or the
 * reduce result reports a blocker/major finding, when a chunk/reduce result is
 * invalid or failed (worker error, missing/invalid verdict, missing findings
 * array, malformed finding), when a `fail` verdict carries no findings, or
 * when there were no chunks at all. A `fail` with only minor/nit findings
 * resolves to `pass` (with notes), matching `resolveVerdict()` in
 * `planner/review.js`. Findings are merged in first-seen order (chunks, then
 * reduce-only findings) and deduplicated by severity/file/line/normalized
 * problem; distinct findings are never dropped.
 *
 * @param chunkResults - array of
 *   `{ id?, label?, files?, verdict?|structured?.verdict, summary?|structured?.summary,
 *      findings?|structured?.findings, ms?|durationMs?, error?, invalid?, failed?, ok?, status?, partial? }`.
 * @param reduceStructured - the reducer's `{ verdict, summary, findings }`, or
 *   null/undefined when no reduce call was made. A malformed object forces fail.
 * @returns `{ verdict, summary, findings, chunks }` where each chunk summary is
 *   `{ id, label, files, verdict, ms, findingsCount, summary?, partial?, error?, invalid? }`.
 */
export function mergeChunkResults(chunkResults, reduceStructured) {
  const list = Array.isArray(chunkResults) ? chunkResults : []
  const findings = []
  const indices = new Map()
  const addFinding = (raw) => {
    const finding = normalizeFinding(raw)
    if (finding === undefined) return false
    const key = findingKey(finding)
    if (!indices.has(key)) {
      indices.set(key, findings.length)
      findings.push(finding)
    } else {
      const existing = findings[indices.get(key)]
      if (existing.fix === undefined && finding.fix !== undefined) existing.fix = finding.fix
    }
    return true
  }

  const chunks = []
  let anyUnusable = false
  let anyBlocking = false
  let anyUnexplainedFail = false
  for (let index = 0; index < list.length; index += 1) {
    const raw = list[index] ?? {}
    const id = typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : `chunk-${index + 1}`
    const label = typeof raw.label === 'string' ? raw.label : ''
    const files = Array.isArray(raw.files) ? raw.files.filter(file => typeof file === 'string') : []
    const structured = raw.structured !== null && typeof raw.structured === 'object' ? raw.structured : undefined
    const rawFindings = Array.isArray(raw.findings)
      ? raw.findings
      : Array.isArray(structured?.findings) ? structured.findings : undefined
    const rawVerdict = raw.verdict ?? structured?.verdict
    const errorText = typeof raw.error === 'string' && raw.error.length > 0
      ? raw.error
      : raw.error instanceof Error ? raw.error.message : undefined
    const failedStatus = raw.failed === true || raw.ok === false
      || raw.status === 'failed' || raw.status === 'error' || raw.status === 'timeout' || raw.status === 'invalid'
    let chunkUnusable = raw.invalid === true || errorText !== undefined || failedStatus
    let chunkBlocking = false
    let chunkFindingsCount = 0
    if (rawFindings === undefined) {
      chunkUnusable = true
    } else {
      for (const item of rawFindings) {
        if (normalizeFinding(item) === undefined) {
          chunkUnusable = true
          continue
        }
        chunkFindingsCount += 1
        addFinding(item)
        if (BLOCKING_SEVERITIES.has(item.severity)) chunkBlocking = true
      }
    }
    if (rawVerdict !== 'pass' && rawVerdict !== 'fail') chunkUnusable = true
    const chunkUnexplainedFail = rawVerdict === 'fail' && Array.isArray(rawFindings) && rawFindings.length === 0
    if (chunkUnusable) anyUnusable = true
    if (chunkBlocking) anyBlocking = true
    if (chunkUnexplainedFail) anyUnexplainedFail = true
    const chunkSummary = typeof raw.summary === 'string'
      ? raw.summary
      : typeof structured?.summary === 'string' ? structured.summary : ''
    const ms = typeof raw.ms === 'number' && Number.isFinite(raw.ms)
      ? raw.ms
      : typeof raw.durationMs === 'number' && Number.isFinite(raw.durationMs) ? raw.durationMs : 0
    chunks.push({
      id,
      label,
      files,
      verdict: chunkUnusable || chunkBlocking || chunkUnexplainedFail ? 'fail' : 'pass',
      ms,
      findingsCount: chunkFindingsCount,
      ...(chunkSummary.length > 0 ? { summary: chunkSummary } : {}),
      ...(raw.partial === true ? { partial: true } : {}),
      ...(errorText !== undefined ? { error: errorText } : {}),
      ...(chunkUnusable ? { invalid: true } : {}),
    })
  }

  let reduceInvalid = false
  let reduceBlocking = false
  let reduceUnexplainedFail = false
  let reduceSummary
  let reduceVerdict
  const hasReduce = reduceStructured !== undefined && reduceStructured !== null
  if (hasReduce) {
    if (typeof reduceStructured !== 'object' || Array.isArray(reduceStructured)) {
      reduceInvalid = true
    } else {
      reduceVerdict = reduceStructured.verdict
      if (reduceVerdict !== 'pass' && reduceVerdict !== 'fail') reduceInvalid = true
      if (!Array.isArray(reduceStructured.findings)) {
        reduceInvalid = true
      } else {
        for (const item of reduceStructured.findings) {
          if (normalizeFinding(item) === undefined) {
            reduceInvalid = true
            continue
          }
          addFinding(item)
          if (BLOCKING_SEVERITIES.has(item.severity)) reduceBlocking = true
        }
        if (reduceVerdict === 'fail' && reduceStructured.findings.length === 0) reduceUnexplainedFail = true
      }
      if (typeof reduceStructured.summary === 'string') reduceSummary = reduceStructured.summary
    }
  }

  const failed = list.length === 0
    || anyUnusable || anyBlocking || anyUnexplainedFail
    || reduceInvalid || reduceBlocking || reduceUnexplainedFail
  const verdict = failed ? 'fail' : 'pass'

  let summary = typeof reduceSummary === 'string' ? reduceSummary.trim() : ''
  if (verdict === 'fail' && (!hasReduce || reduceInvalid || reduceVerdict === 'pass')) {
    // The reducer passed (or never answered) while a chunk failed or reported a
    // blocker/major: state the real reason instead of echoing a rosy summary.
    const failedChunks = chunks.filter(chunk => chunk.verdict === 'fail').length
    summary = chunks.length === 0
      ? 'Chunked review failed: no chunks were reviewed.'
      : `Chunked review failed: ${failedChunks > 0 ? failedChunks : 1} of ${chunks.length} chunk(s) failed or reported a blocker/major finding.`
  } else if (summary.length === 0) {
    if (verdict === 'fail') {
      const failedChunks = chunks.filter(chunk => chunk.verdict === 'fail').length
      summary = failedChunks > 0
        ? `Chunked review failed: ${failedChunks} of ${chunks.length} chunk(s) failed or reported a blocker/major finding.`
        : 'Chunked review failed: the reducer returned a fail verdict without a blocking finding.'
    } else {
      summary = `Chunked review passed across ${chunks.length} chunk(s) with no blocking findings.`
    }
  }
  return { verdict, summary, findings, chunks }
}

/**
 * Run an async worker over items with bounded concurrency, preserving order.
 *
 * At most `concurrency` workers run at once (clamped to `[1, items.length]`;
 * non-finite/NaN/zero/negative values fall back to 1, Infinity becomes
 * `items.length`). `results[i]` is `worker(items[i], i)`. Workers that want
 * per-item failures should catch their own errors and return an outcome
 * object, so all items still run. If a worker *throws*, no new items are
 * started, already-started workers are awaited, and the pool rejects with
 * that first thrown error (deterministically: first failure stops the pool).
 *
 * @param items - array of work items.
 * @param concurrency - maximum simultaneous workers.
 * @param worker - `(item, index) => Promise<result> | result`.
 * @returns promise resolving to results in input order.
 */
export async function runBoundedPool(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : []
  if (typeof worker !== 'function') throw new TypeError('runBoundedPool requires a worker function')
  if (list.length === 0) return []
  const requested = typeof concurrency === 'number' ? concurrency : Number.NaN
  const limit = requested === Number.POSITIVE_INFINITY
    ? list.length
    : Number.isFinite(requested) ? Math.min(list.length, Math.max(1, Math.trunc(requested))) : 1
  const results = new Array(list.length)
  let next = 0
  let failure
  let failed = false
  const run = async () => {
    while (!failed) {
      const index = next
      next += 1
      if (index >= list.length) return
      try {
        results[index] = await worker(list[index], index)
      } catch (error) {
        if (!failed) {
          failed = true
          failure = error
        }
        return
      }
    }
  }
  await Promise.all(Array.from({ length: limit }, () => run()))
  if (failed) throw failure
  return results
}
