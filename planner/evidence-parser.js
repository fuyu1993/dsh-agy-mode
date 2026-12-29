/*
 * Antigravity planner — preflight evidence parser (REV-02).
 *
 * Turns raw test-runner output into structured counts so the review prompt,
 * tool result and panel can show `✓ pnpm test · 349 passed · 0 failed · 3.2s`
 * instead of a wall of text. Pure string parsing: no services, no DSH imports.
 * Unknown or empty output falls back to `{ parsed: false }`, letting the caller
 * keep its exit-code summary.
 *
 * @module dsh-agy-mode/planner/evidence-parser
 */

/** Bound on output scanned (keeps in the tail, where runner summaries live). */
const MAX_EVIDENCE_CHARS = 512 * 1024

const RUNNER_LABELS = Object.freeze({
  'node-test': 'node --test',
  jest: 'jest',
  vitest: 'vitest',
  pytest: 'pytest',
  'go-test': 'go test',
})

/** Strip ANSI colour/OSC sequences and normalise line endings. */
function normalizeOutput(output) {
  let text = typeof output === 'string'
    ? output
    : output === undefined || output === null
      ? ''
      : String(output)
  if (text.length > MAX_EVIDENCE_CHARS) text = text.slice(text.length - MAX_EVIDENCE_CHARS)
  return text
    // OSC sequences (hyperlinks, terminal titles) terminated by BEL or ST.
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
    // CSI sequences (SGR colours and cursor movement).
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    // Remaining two-byte escapes.
    .replace(/\u001b[@-_]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
}

/** Parse one numeric cell; returns undefined for `-`, blanks, or decorated text. */
function numericCell(cell) {
  return /^\d+(?:\.\d+)?$/.test(cell) ? Number.parseFloat(cell) : undefined
}

/**
 * Parse an Istanbul/Jest/Vitest/node coverage table's `All files` row.
 * Prefers the line-coverage column named by the header; falls back to the last
 * numeric column (which is `% Lines` in Istanbul-style tables).
 */
function parseCoverageTable(text) {
  let header
  let result
  for (const raw of text.split('\n')) {
    // Node's coverage report prefixes every line with `# `.
    const line = raw.replace(/^(?:#|ℹ)\s?/, '')
    if (/^\s*file\s*\|/i.test(line) && !/all files/i.test(line)) {
      header = line.replace(/^\s*file\s*\|/i, '').split('|').map(cell => cell.trim())
      continue
    }
    const row = /^\s*all files\s*\|(.+)$/i.exec(line)
    if (row === null) continue
    const cells = row[1].split('|').map(cell => cell.trim())
    if (header !== undefined) {
      let index = header.findIndex(cell => /^%?\s*lines?$/i.test(cell) || /^lines?\s*%$/i.test(cell))
      if (index === -1) index = header.findIndex(cell => /stmt/i.test(cell))
      if (index !== -1) {
        const value = numericCell(cells[index] ?? '')
        if (value !== undefined) {
          result = value
          continue
        }
      }
    }
    for (let index = cells.length - 1; index >= 0; index -= 1) {
      const value = numericCell(cells[index])
      if (value !== undefined) {
        result = value
        break
      }
    }
  }
  return result
}

/** Last coverage percentage on a `pytest-cov` TOTAL line or coverage summary. */
function parsePytestCoverage(text) {
  let coverage
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    const total = /^TOTAL\s+.*?(\d+(?:\.\d+)?)%\s*$/.exec(line)
    if (total !== null) coverage = Number.parseFloat(total[1])
    const summary = /Total coverage:\s*(\d+(?:\.\d+)?)%/i.exec(line)
    if (summary !== null) coverage = Number.parseFloat(summary[1])
  }
  return coverage
}

/** `node --test` TAP (or spec-reporter) footer counts and coverage. */
function parseNodeTest(text) {
  let tests
  let pass
  let fail
  let skipped
  let cancelled
  let todo
  let durationMs
  for (const line of text.split('\n')) {
    const match = /^(?:#|ℹ)\s*(tests|pass|fail|skipped|cancelled|todo)\s+(\d+)\s*$/.exec(line)
    if (match !== null) {
      const value = Number.parseInt(match[2], 10)
      if (match[1] === 'tests') tests = value
      else if (match[1] === 'pass') pass = value
      else if (match[1] === 'fail') fail = value
      else if (match[1] === 'skipped') skipped = value
      else if (match[1] === 'cancelled') cancelled = value
      else todo = value
      continue
    }
    const duration = /^(?:#|ℹ)\s*duration_ms\s+([\d.]+)\s*$/.exec(line)
    if (duration !== null) durationMs = Number.parseFloat(duration[1])
  }
  if (tests === undefined || (pass === undefined && fail === undefined)) return undefined
  const passed = pass ?? 0
  // A cancelled test did not pass; count it with failures so the summary never
  // reads "0 failed" for a run whose tests were cancelled.
  const failed = (fail ?? 0) + (cancelled ?? 0)
  const skippedCount = skipped ?? 0
  const coveragePct = parseCoverageTable(text)
  return {
    runner: 'node-test',
    passed,
    failed,
    skipped: skippedCount,
    total: tests ?? passed + failed + skippedCount + (todo ?? 0),
    ...coveragePct === undefined ? {} : { coveragePct },
    durationMs,
  }
}

/** pytest's `=== N passed, M failed, K skipped in Xs ===` summary. */
function parsePytest(text) {
  let summary
  let durationMs
  let noTests
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const match = /^=+\s*(.+?)\s+in\s+([\d.]+)s\s*=+$/.exec(line)
    if (match === null) continue
    summary = match[1]
    durationMs = Number.parseFloat(match[2]) * 1000
    noTests = /no tests ran/i.test(match[1])
  }
  if (summary === undefined) return undefined
  let passed = 0
  let failed = 0
  let skipped = 0
  let sawCount = false
  const token = /(\d+)\s+(passed|failed|errors?|skipped|xfailed|xpassed|deselected|warnings?)/g
  let match
  while ((match = token.exec(summary)) !== null) {
    const count = Number.parseInt(match[1], 10)
    const kind = match[2]
    if (kind === 'passed' || kind === 'xpassed') {
      passed += count
      sawCount = true
    } else if (kind === 'failed' || kind === 'error' || kind === 'errors') {
      failed += count
      sawCount = true
    } else if (kind === 'skipped' || kind === 'xfailed') {
      skipped += count
      sawCount = true
    }
  }
  if (!sawCount && !noTests) return undefined
  const coveragePct = parsePytestCoverage(text)
  return {
    runner: 'pytest',
    passed,
    failed,
    skipped,
    total: passed + failed + skipped,
    ...coveragePct === undefined ? {} : { coveragePct },
    durationMs,
  }
}

/** `go test` verbose test lines, package lines and statement coverage. */
function parseGoTest(text) {
  const lines = text.split('\n')
  let passLines = 0
  let failLines = 0
  let skipLines = 0
  let packagePassed = 0
  let packageFailed = 0
  let packageDurationMs = 0
  let sawPackageDuration = false
  let testDurationMs = 0
  let sawTestDuration = false
  let coveragePct
  for (const line of lines) {
    const status = /^--- (PASS|FAIL|SKIP): /.exec(line)
    if (status !== null) {
      if (status[1] === 'PASS') passLines += 1
      else if (status[1] === 'FAIL') failLines += 1
      else skipLines += 1
      const took = /\((\d+(?:\.\d+)?)s\)\s*$/.exec(line)
      if (took !== null) {
        testDurationMs += Number.parseFloat(took[1]) * 1000
        sawTestDuration = true
      }
    }
    if (line.startsWith('ok ') || line.startsWith('ok\t') || line.startsWith('FAIL')) {
      // `ok pkg 0.012s`, `ok pkg (cached)`, `FAIL pkg [build failed]`.
      const pkg = /^(ok|FAIL)\s+\S+(?:\s+([\d.]+)s|\s+\(cached\)|\s+\[(?:build|setup) failed\])/.exec(line)
      if (pkg !== null) {
        if (pkg[1] === 'ok') packagePassed += 1
        else packageFailed += 1
        if (pkg[2] !== undefined) {
          packageDurationMs += Number.parseFloat(pkg[2]) * 1000
          sawPackageDuration = true
        }
      }
    }
    const cov = /coverage:\s*(\d+(?:\.\d+)?)%\s+of statements/g
    let match
    while ((match = cov.exec(line)) !== null) coveragePct = Number.parseFloat(match[1])
  }
  const hasTestLines = passLines + failLines + skipLines > 0
  const hasPackageLines = packagePassed + packageFailed > 0
  if (!hasTestLines && !hasPackageLines) return undefined
  const passed = hasTestLines ? passLines : packagePassed
  const failed = hasTestLines ? failLines : packageFailed
  const skipped = hasTestLines ? skipLines : 0
  const durationMs = sawPackageDuration ? packageDurationMs : sawTestDuration ? testDurationMs : undefined
  return {
    runner: 'go-test',
    passed,
    failed,
    skipped,
    total: passed + failed + skipped,
    ...coveragePct === undefined ? {} : { coveragePct },
    durationMs,
  }
}

/** Jest (`Tests:`) and Vitest (`Tests  ... (N)`) summaries. */
function parseJestVitest(text) {
  // Jest: `Tests:       1 failed, 2 skipped, 2 passed, 5 total`
  let jestBody
  for (const line of text.split('\n')) {
    const match = /^\s*Tests:\s*(.+?)\s*$/.exec(line)
    if (match !== null) jestBody = match[1]
  }
  if (jestBody !== undefined) {
    let passed = 0
    let failed = 0
    let skipped = 0
    let total
    let saw = false
    const token = /(\d+)\s+(failed|passed|skipped|pending|todo|total)/g
    let match
    while ((match = token.exec(jestBody)) !== null) {
      const count = Number.parseInt(match[1], 10)
      if (match[2] === 'passed') passed = count
      else if (match[2] === 'failed') failed = count
      else if (match[2] === 'skipped' || match[2] === 'pending' || match[2] === 'todo') skipped += count
      else total = count
      saw = true
    }
    if (!saw) return undefined
    let durationMs
    const time = /^\s*Time:\s*([\d.]+)\s*s\s*$/m.exec(text)
    if (time !== null) durationMs = Number.parseFloat(time[1]) * 1000
    const coveragePct = parseCoverageTable(text)
    return {
      runner: 'jest',
      passed,
      failed,
      skipped,
      total: total ?? passed + failed + skipped,
      ...coveragePct === undefined ? {} : { coveragePct },
      durationMs,
    }
  }

  // Vitest: `Tests  1 failed | 2 passed | 1 skipped (4)`
  let body
  let total
  for (const line of text.split('\n')) {
    const match = /^\s*Tests\s+(.+?)\s*\((\d+)\)\s*$/.exec(line)
    if (match !== null) {
      body = match[1]
      total = Number.parseInt(match[2], 10)
    }
  }
  if (body === undefined) return undefined
  let passed = 0
  let failed = 0
  let skipped = 0
  let saw = false
  const token = /(\d+)\s+(failed|passed|skipped|todo)/g
  let match
  while ((match = token.exec(body)) !== null) {
    const count = Number.parseInt(match[1], 10)
    if (match[2] === 'passed') passed = count
    else if (match[2] === 'failed') failed = count
    else skipped += count
    saw = true
  }
  if (!saw) return undefined
  let durationMs
  const duration = /^\s*Duration\s+([\d.]+)\s*s\b/m.exec(text)
  if (duration !== null) durationMs = Number.parseFloat(duration[1]) * 1000
  const coveragePct = parseCoverageTable(text)
  return {
    runner: 'vitest',
    passed,
    failed,
    skipped,
    total: total ?? passed + failed + skipped,
    ...coveragePct === undefined ? {} : { coveragePct },
    durationMs,
  }
}

/** Format milliseconds the way the preflight line does: `600ms` / `3.2s`. */
function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return undefined
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`
}

/** Compact percentage formatting (`85.71`, `100`, `83.3`). */
function formatPercent(value) {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100)
}

/** Build the `✓ command · N passed · M failed · …` line. */
function buildSummary(parsed, { command, ms, exitCode }) {
  const label = typeof command === 'string' && command.trim().length > 0
    ? command.trim()
    : RUNNER_LABELS[parsed.runner]
  const failed = parsed.failed > 0 || (Number.isFinite(exitCode) && exitCode !== 0)
  const parts = [`${failed ? '✗' : '✓'} ${label}`, `${parsed.passed} passed`, `${parsed.failed} failed`]
  if (parsed.skipped > 0) parts.push(`${parsed.skipped} skipped`)
  if (parsed.coveragePct !== undefined) parts.push(`${formatPercent(parsed.coveragePct)}% coverage`)
  const took = formatDuration(Number.isFinite(ms) && ms >= 0 ? ms : parsed.durationMs)
  if (took !== undefined) parts.push(took)
  return parts.join(' · ')
}

/**
 * Parse preflight test output into structured evidence.
 *
 * Supports `node --test` TAP / spec footers, Jest and Vitest summaries, pytest
 * summaries, and `go test` output (optionally with coverage). ANSI colour and
 * OSC sequences are stripped; only the last 512 KiB of output is inspected, so
 * a noisy log cannot blow up parsing. Summary lines take precedence over raw
 * progress lines.
 *
 * @param output - combined stdout/stderr text.
 * @param options.command - preflight command, used as the summary label.
 * @param options.ms - measured wall-clock duration; preferred over the runner's
 *   self-reported time in the summary.
 * @param options.exitCode - non-zero (like any failed test count) turns the
 *   summary icon into `✗`.
 * @returns `{ parsed: false }` for empty/unknown output, otherwise
 *   `{ parsed: true, runner, passed, failed, skipped, total, coveragePct?, summary }`.
 */
export function parseTestEvidence(output, { command, ms, exitCode } = {}) {
  const text = normalizeOutput(output)
  if (text.trim().length === 0) return { parsed: false }
  const parsed = parseNodeTest(text)
    ?? parsePytest(text)
    ?? parseGoTest(text)
    ?? parseJestVitest(text)
  if (parsed === undefined) return { parsed: false }
  const { durationMs, ...evidence } = parsed
  return {
    parsed: true,
    ...evidence,
    summary: buildSummary(parsed, { command, ms, exitCode }),
  }
}
