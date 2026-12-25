/*
 * Antigravity planner mode — one parser for `agy_review`'s rendered text.
 *
 * The renderer is the only shape two of this plugin's surfaces ever see: the
 * panel rebuilds a verdict from the persisted event log, and the chat tool card
 * rebuilds one from the result block. Both used to carry their own copy of this
 * parser, and they had already drifted (the card kept the location in the
 * problem, the panel stripped it into `file`/`line`) — which is why this module
 * exists (CHORE-01).
 *
 * The server imports it normally. The browser bundle cannot `require` a relative
 * path, so `scripts/sync-client-shared.mjs` copies the marked block below into
 * `client.js` verbatim, and `test/client-bundle.test.js` fails if the copy and
 * this source disagree. That is why the block may use nothing but plain
 * JavaScript: no imports, no module constants, no helper defined below it.
 *
 * @module dsh-agy-mode/review-parser
 */

// @client-shared:start
/**
 * Parse `agy_review`'s rendered text into verdict, summary, findings and footer.
 *
 * A configured preflight prefixes the rendered text with its own summary line,
 * so the verdict header is not necessarily line 0; the header is found wherever
 * it sits and everything before it is ignored. A soft-budget warning is appended
 * below the verdict but is not part of the review prose, so it is skipped rather
 * than folded into the summary.
 *
 * @param rawText - the tool result text.
 * @param options.extractLocation - true (server) strips a trailing
 *   `(file:line)` into `file`/`line`; false (client card) keeps it inside the
 *   problem, because the card shows the text as the renderer wrote it.
 */
function parseReviewTextCore(rawText, options) {
  const settings = options === undefined || options === null ? {} : options
  const lines = String(rawText ?? '').split(/\r?\n/)
  const headIndex = lines.findIndex(function (line) {
    return /^agy review:\s*(?:PASS|FAIL|STALE)\b/i.test(line)
  })
  const head = lines[headIndex === -1 ? 0 : headIndex] ?? ''
  let verdict
  if (/^agy review:\s*PASS with notes/i.test(head)) verdict = 'pass_with_notes'
  else if (/^agy review:\s*PASS\b/i.test(head)) verdict = 'pass'
  else if (/^agy review:\s*FAIL\b/i.test(head)) verdict = 'fail'
  else if (/^agy review:\s*STALE\b/i.test(head)) verdict = 'stale'
  const roundMatch = /\(round (\d+)\)/.exec(head)
  const round = roundMatch === null ? undefined : Number(roundMatch[1])
  // V1.1.1-FIX-05: a clipped review prints the PASS/FAIL header agy returned and
  // then the plugin's own PARTIAL REVIEW notice. The marker must survive the
  // text round-trip, or the card badge and the event-log fallback would read the
  // unsigned result as an ordinary pass.
  const partial = lines.some(function (line) { return /^PARTIAL REVIEW\b/.test(line) })

  const findings = []
  const summaryLines = []
  let current
  let seenFinding = false
  let foot = ''
  for (let index = (headIndex === -1 ? 0 : headIndex) + 1; index < lines.length; index += 1) {
    const line = lines[index]
    const findingMatch = /^- \[(blocker|major|minor|nit)\]\s+(.+)$/i.exec(line)
    if (findingMatch !== null) {
      seenFinding = true
      current = { severity: findingMatch[1].toLowerCase(), problem: findingMatch[2].trim() }
      findings.push(current)
      continue
    }
    const fixMatch = /^\s+fix:\s+(.+)$/i.exec(line)
    if (fixMatch !== null) {
      if (current !== undefined) current.fix = fixMatch[1].trim()
      continue
    }
    if (/^scope:\s+/i.test(line)) {
      foot = line.trim()
      continue
    }
    if (/^Fix every blocker and major/i.test(line)) continue
    if (/^PARTIAL REVIEW\b/i.test(line)) continue
    if (/^The quality gate stays closed\b/i.test(line)) continue
    if (/^Call agy_review again on the current state\./i.test(line)) continue
    // A soft-budget warning is appended below the verdict, not part of the
    // review prose: folding it into the summary would show it as agy's words.
    if (/^⚠\s*agy budget warning:/i.test(line)) continue
    if (!seenFinding && line.trim().length > 0) summaryLines.push(line.trim())
  }
  if (settings.extractLocation !== false) {
    // `renderReview` appends the location as `- [major] problem (file:12)`;
    // a finding whose location carries no line still parses as
    // `- [minor] problem (file.js)`. A trailing parenthetical only counts as a
    // location when it looks like a path and (for the line form) ends in
    // `:digits` — otherwise it is prose such as `- [minor] Missing check (edge
    // case)` and stays in the problem.
    const looksLikePath = function (token) {
      return /^\S+$/.test(token) && (token.includes('/') || token.includes('\\') || /\.[A-Za-z0-9]{1,10}(?::\d+)?$/.test(token))
    }
    for (const finding of findings) {
      const located = /^(.*)\s\(([^()]+?)(?::(\d+))?\)$/.exec(finding.problem)
      if (located === null) continue
      if (located[3] === undefined && !looksLikePath(located[2])) continue
      finding.problem = located[1]
      finding.file = located[2]
      if (located[3] !== undefined) finding.line = Number(located[3])
    }
  }
  const parsed = { head, summary: summaryLines.join(' '), findings }
  if (verdict !== undefined) parsed.verdict = verdict
  if (foot.length > 0) parsed.foot = foot
  if (round !== undefined) parsed.round = round
  if (partial) parsed.partial = true
  return parsed
}
// @client-shared:end

export { parseReviewTextCore }
