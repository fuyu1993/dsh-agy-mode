    /*
     * Review report export (OBS-01): build a versioned plain-JSON report from a
     * review object / parsed review text and render it as PR-ready Markdown or
     * pretty JSON. Pure helpers, zero imports, safe to concatenate into the
     * browser bundle; DOM access only happens inside `triggerJsonDownload`.
     */
    const REVIEW_REPORT_SCHEMA_VERSION = 1

    const REVIEW_REPORT_SEVERITIES = ['blocker', 'major', 'minor', 'nit']
    const REVIEW_REPORT_VERDICTS = ['pass', 'pass_with_notes', 'fail', 'stale', 'partial']

    function reviewReportIsRecord(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value)
    }

    function reviewReportTrim(value) {
      return typeof value === 'string' ? value.trim() : ''
    }

    function reviewReportNonNegative(value) {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
    }

    function reviewReportJsonSafe(value) {
      if (value === undefined) return undefined
      try {
        const text = JSON.stringify(value)
        return text === undefined ? undefined : JSON.parse(text)
      } catch {
        return undefined
      }
    }

    function reviewReportExportedAt(value) {
      if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString()
      if (typeof value === 'number' && Number.isFinite(value)) {
        const date = new Date(value)
        if (!Number.isNaN(date.getTime())) return date.toISOString()
      }
      if (typeof value === 'string' && value.trim().length > 0) {
        const text = value.trim()
        // A fixed ISO string is the deterministic test hook; return it verbatim.
        if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return text
        const date = new Date(text)
        return Number.isNaN(date.getTime()) ? text : date.toISOString()
      }
      return new Date().toISOString()
    }

    function reviewReportVerdictToken(value) {
      const token = reviewReportTrim(value).toLowerCase().replace(/[\s-]+/g, '_')
      if (token === 'pass_with_notes' || token === 'notes' || token === 'pass_notes') return 'pass_with_notes'
      if (token === 'pass' || token === 'passed' || token === 'ok') return 'pass'
      if (token === 'fail' || token === 'failed') return 'fail'
      if (token === 'stale') return 'stale'
      if (token === 'partial') return 'partial'
      return undefined
    }

    function reviewReportHeaderVerdict(text) {
      if (typeof text !== 'string' || text.length === 0) return undefined
      if (/PARTIAL REVIEW\b/.test(text)) return 'partial'
      const lines = text.split(/\r?\n/)
      const head = lines.find(line => /^agy review:\s*(?:PASS|FAIL|STALE)\b/i.test(line)) ?? ''
      if (/^agy review:\s*STALE\b/i.test(head)) return 'stale'
      if (/^agy review:\s*FAIL\b/i.test(head)) return 'fail'
      if (/^agy review:\s*PASS with notes/i.test(head)) return 'pass_with_notes'
      if (/^agy review:\s*PASS\b/i.test(head)) return 'pass'
      return undefined
    }

    function reviewReportNormalizeVerdict(review, findings) {
      const record = reviewReportIsRecord(review) ? review : {}
      const kind = reviewReportVerdictToken(record.verdictKind)
      const verdict = reviewReportVerdictToken(record.verdict)
      const hasNotes = record.notes === true
      const partial = record.partial === true
      const stale = record.stale === true
      if (stale || verdict === 'stale' || kind === 'stale') return 'stale'
      if (verdict === 'fail' || kind === 'fail') return 'fail'
      if (partial || kind === 'partial') return 'partial'
      if (hasNotes || verdict === 'pass_with_notes' || kind === 'pass_with_notes') return 'pass_with_notes'
      if (verdict === 'pass' || kind === 'pass') return 'pass'
      const text = reviewReportTrim(record.head).length > 0
        ? record.head
        : (typeof record.review === 'string' ? record.review : '')
      const fromText = reviewReportHeaderVerdict(text)
      if (fromText !== undefined) return fromText
      if (Array.isArray(findings) && findings.length > 0) {
        return findings.some(item => item.severity === 'blocker' || item.severity === 'major')
          ? 'fail'
          : 'pass_with_notes'
      }
      return 'unknown'
    }

    function reviewReportLooksLikePath(token) {
      return /^\S+$/.test(token)
        && (token.includes('/') || token.includes('\\') || /\.[A-Za-z0-9]{1,10}(?::\d+)?$/.test(token))
    }

    function reviewReportNormalizeFinding(finding) {
      if (!reviewReportIsRecord(finding)) return undefined
      const rawSeverity = reviewReportTrim(finding.severity).toLowerCase()
      const severity = REVIEW_REPORT_SEVERITIES.includes(rawSeverity) ? rawSeverity : 'major'
      let problem = reviewReportTrim(finding.problem)
      if (problem.length === 0) return undefined
      let file = reviewReportTrim(finding.file)
      if (file.length === 0) file = undefined
      let line = typeof finding.line === 'number' && Number.isFinite(finding.line)
        ? Math.trunc(finding.line)
        : undefined
      if (file === undefined && line === undefined) {
        // Client `parseReviewText` keeps `(file:line)` inside the problem text;
        // split it the same way the server parser does so reports carry
        // structured file/line fields.
        const located = /^(.*)\s\(([^()]+?)(?::(\d+))?\)$/.exec(problem)
        if (located !== null) {
          const candidate = located[2]
          if (located[3] !== undefined || reviewReportLooksLikePath(candidate)) {
            problem = located[1].trim()
            file = candidate
            if (located[3] !== undefined) line = Number(located[3])
          }
        }
      }
      const fix = reviewReportTrim(finding.fix)
      const evolution = reviewReportTrim(finding.evolution)
      return {
        severity,
        ...file === undefined ? {} : { file },
        ...line === undefined ? {} : { line },
        problem,
        ...fix.length === 0 ? {} : { fix },
        ...evolution.length === 0 ? {} : { evolution },
      }
    }

    function reviewReportNormalizeFindings(value) {
      const out = []
      for (const finding of Array.isArray(value) ? value : []) {
        const normalized = reviewReportNormalizeFinding(finding)
        if (normalized !== undefined) out.push(normalized)
      }
      return out
    }

    function reviewReportNormalizePreflight(raw) {
      if (raw === undefined || raw === null || typeof raw === 'boolean') return undefined
      if (typeof raw === 'string') {
        let text = raw.trim().replace(/^[✓✔]\s*/, '')
        if (text.length === 0) return undefined
        const out = {}
        const suffix = /\s+in\s+([\d.]+)\s*(ms|s)\s*$/i.exec(text)
        if (suffix !== null) {
          const amount = Number(suffix[1])
          if (Number.isFinite(amount) && amount >= 0) {
            out.ms = Math.round(amount * (suffix[2].toLowerCase() === 's' ? 1000 : 1))
            text = text.slice(0, suffix.index).trim()
          }
        }
        if (text.length > 0) out.command = text
        return Object.keys(out).length > 0 ? out : undefined
      }
      if (!reviewReportIsRecord(raw)) return undefined
      const out = {}
      const command = reviewReportTrim(raw.command)
      if (command.length > 0) out.command = command
      const ms = reviewReportNonNegative(raw.ms)
      if (ms !== undefined) out.ms = ms
      const summary = reviewReportTrim(raw.summary)
      if (summary.length > 0) out.summary = summary
      const rawEvidence = raw.evidence ?? raw.tail
      if (rawEvidence !== undefined && rawEvidence !== null) {
        if (typeof rawEvidence === 'string') {
          const evidence = reviewReportTrim(rawEvidence)
          if (evidence.length > 0) out.evidence = evidence
        } else {
          const evidence = reviewReportJsonSafe(rawEvidence)
          if (evidence !== undefined) out.evidence = evidence
        }
      }
      return Object.keys(out).length > 0 ? out : undefined
    }

    function reviewReportNormalizeTokens(raw) {
      if (raw === undefined || raw === null) return undefined
      if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? { total: raw } : undefined
      if (!reviewReportIsRecord(raw)) return undefined
      const pick = (names) => {
        for (const name of names) {
          const value = raw[name]
          if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
        }
        return undefined
      }
      const out = {}
      const input = pick(['input', 'input_tokens', 'inputTokens'])
      const output = pick(['output', 'output_tokens', 'outputTokens'])
      const cached = pick(['cached', 'cached_tokens', 'cache_read_tokens', 'cache_read_input_tokens'])
      const thinking = pick(['thinking', 'thinking_tokens', 'thinkingTokens'])
      const total = pick(['total', 'total_tokens', 'totalTokens'])
      if (input !== undefined) out.input = input
      if (output !== undefined) out.output = output
      if (cached !== undefined) out.cached = cached
      if (thinking !== undefined) out.thinking = thinking
      if (total !== undefined) out.total = total
      if (Object.keys(out).length > 0) return out
      const clone = reviewReportJsonSafe(raw)
      return reviewReportIsRecord(clone) && Object.keys(clone).length > 0 ? clone : undefined
    }

    function reviewReportNormalizeChunks(raw) {
      if (!Array.isArray(raw)) return undefined
      const out = []
      for (const chunk of raw) {
        if (!reviewReportIsRecord(chunk)) continue
        const entry = {}
        const id = chunk.id ?? chunk.chunkId ?? chunk.index
        if (typeof id === 'string' && id.trim().length > 0) entry.id = id.trim()
        else if (typeof id === 'number' && Number.isFinite(id)) entry.id = Math.trunc(id)
        const label = chunk.label ?? chunk.name ?? chunk.path ?? chunk.file
        if (typeof label === 'string' && label.trim().length > 0) entry.label = label.trim()
        const verdict = reviewReportNormalizeVerdict(chunk, [])
        if (verdict !== 'unknown') entry.verdict = verdict
        const ms = reviewReportNonNegative(chunk.ms ?? chunk.durationMs)
        if (ms !== undefined) entry.ms = ms
        let count = reviewReportNonNegative(chunk.findingsCount ?? chunk.findings_count)
        if (count === undefined && Array.isArray(chunk.findings)) count = chunk.findings.length
        if (count !== undefined) entry.findingsCount = Math.trunc(count)
        if (Object.keys(entry).length > 0) out.push(entry)
      }
      return out
    }

    function reviewReportParseText(rawText) {
      const lines = String(rawText ?? '').split(/\r?\n/)
      const headIndex = lines.findIndex(line => /^agy review:\s*(?:PASS|FAIL|STALE)\b/i.test(line))
      const start = headIndex === -1 ? 0 : headIndex
      const head = lines[start] ?? ''
      const findings = []
      const summaryLines = []
      let current
      let seenFinding = false
      let partial = false
      let scope
      let foot
      for (let index = start + 1; index < lines.length; index += 1) {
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
          scope = line.replace(/^scope:\s+/i, '').split(' · ')[0].trim()
          continue
        }
        if (/^PARTIAL REVIEW\b/.test(line)) {
          partial = true
          continue
        }
        if (/^Fix every blocker and major/i.test(line)) continue
        if (/^The quality gate stays closed\b/i.test(line)) continue
        if (/^Call agy_review again on the current state\./i.test(line)) continue
        if (/^⚠\s*agy budget warning:/i.test(line)) continue
        if (!seenFinding && line.trim().length > 0) summaryLines.push(line.trim())
      }
      const out = {
        head,
        summary: summaryLines.join(' '),
        findings,
      }
      const verdict = reviewReportHeaderVerdict(head)
      if (verdict !== undefined) out.verdict = verdict
      if (partial) out.partial = true
      if (scope !== undefined && scope.length > 0) out.scope = scope
      if (foot !== undefined) out.foot = foot
      return out
    }

    /**
     * Build the versioned plain-JSON review report (OBS-01).
     * @param review - a runtime review record, review tool value, parseReviewText
     *   result, or raw rendered review text.
     * @param meta - optional metadata (`sessionId`, `exportedAt`, `model`,
     *   `effort`, `ms`, `tokens`, `preflight`, `redactedCount`, `chunks`).
     */
    function buildReviewReport(review, meta = {}) {
      const metaRecord = reviewReportIsRecord(meta) ? meta : {}
      let source = typeof review === 'string'
        ? reviewReportParseText(review)
        : (reviewReportIsRecord(review) ? review : {})
      if (reviewReportTrim(source.summary).length === 0 && typeof source.review === 'string' && source.review.length > 0) {
        // A review value that only carries its rendered text still yields a
        // summary (and findings, when missing) without changing the panel copy.
        const rendered = reviewReportParseText(source.review)
        if (rendered.summary.length > 0) source = { ...source, summary: rendered.summary }
        if (!Array.isArray(source.findings) && rendered.findings.length > 0) source = { ...source, findings: rendered.findings }
      }
      const pick = (key) => (source[key] !== undefined ? source[key] : metaRecord[key])
      const findings = reviewReportNormalizeFindings(pick('findings'))
      const verdict = reviewReportNormalizeVerdict(source, findings)
      const report = {
        schemaVersion: REVIEW_REPORT_SCHEMA_VERSION,
        exportedAt: reviewReportExportedAt(metaRecord.exportedAt),
      }
      const sessionId = reviewReportTrim(pick('sessionId'))
      if (sessionId.length > 0) report.sessionId = sessionId
      report.verdict = verdict
      report.summary = reviewReportTrim(pick('summary'))
      let round = reviewReportNonNegative(pick('round'))
      if (round === undefined || round < 1) {
        const headText = reviewReportTrim(source.head).length > 0
          ? source.head
          : (typeof source.review === 'string' ? source.review : (typeof review === 'string' ? review : ''))
        const match = /\(round (\d+)\)/.exec(headText)
        if (match !== null) round = Number(match[1])
      }
      if (round !== undefined && round >= 1) report.round = Math.trunc(round)
      const cycle = reviewReportNonNegative(pick('cycle'))
      if (cycle !== undefined && cycle >= 1) report.cycle = Math.trunc(cycle)
      let scope = reviewReportTrim(pick('scope'))
      if (scope.length === 0) {
        const foot = reviewReportTrim(source.foot)
        if (/^scope:\s*/i.test(foot)) scope = foot.replace(/^scope:\s*/i, '').split(' · ')[0].trim()
      }
      if (scope.length > 0) report.scope = scope
      const model = reviewReportTrim(pick('model'))
      if (model.length > 0) report.model = model
      const effort = reviewReportTrim(pick('effort'))
      if (effort.length > 0) report.effort = effort
      const msRaw = pick('ms') ?? source.durationMs ?? metaRecord.durationMs
      const ms = reviewReportNonNegative(msRaw)
      if (ms !== undefined) report.ms = ms
      const tokens = reviewReportNormalizeTokens(pick('tokens'))
      if (tokens !== undefined) report.tokens = tokens
      const rawCost = pick('cost')
      if (typeof rawCost === 'string' && rawCost.trim().length > 0) report.cost = rawCost.trim()
      else if (typeof rawCost === 'number' && Number.isFinite(rawCost)) report.cost = rawCost
      const preflight = reviewReportNormalizePreflight(pick('preflight'))
      if (preflight !== undefined) report.preflight = preflight
      const redacted = reviewReportNonNegative(pick('redactedCount'))
      report.redactedCount = redacted === undefined ? 0 : Math.trunc(redacted)
      const rawChunks = pick('chunks')
      if (Array.isArray(rawChunks)) report.chunks = reviewReportNormalizeChunks(rawChunks) ?? []
      report.findings = findings
      return report
    }

    function reviewReportLabel(t, key, fallback) {
      let value
      try {
        value = typeof t === 'function' ? t(key) : (reviewReportIsRecord(t) ? t[key] : undefined)
      } catch {
        value = undefined
      }
      return typeof value === 'string' && value.length > 0 && value !== key ? value : fallback
    }

    function reviewReportVerdictText(verdict) {
      switch (verdict) {
        case 'pass': return 'PASS'
        case 'pass_with_notes': return 'PASS WITH NOTES'
        case 'fail': return 'FAIL'
        case 'stale': return 'STALE'
        case 'partial': return 'PARTIAL'
        default: return 'UNKNOWN'
      }
    }

    function reviewReportSeverityTitle(severity, t) {
      if (severity === 'blocker') return reviewReportLabel(t, 'reviewReportSeverityBlocker', 'Blocker')
      if (severity === 'major') return reviewReportLabel(t, 'reviewReportSeverityMajor', 'Major')
      if (severity === 'minor') return reviewReportLabel(t, 'reviewReportSeverityMinor', 'Minor')
      if (severity === 'nit') return reviewReportLabel(t, 'reviewReportSeverityNit', 'Nit')
      return reviewReportLabel(t, `reviewReportSeverity${String(severity ?? '').slice(0, 1).toUpperCase()}${String(severity ?? '').slice(1)}`, String(severity ?? 'Other'))
    }

    function reviewReportDurationText(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return undefined
      if (ms < 1000) return `${Math.round(ms)}ms`
      if (ms < 60_000) {
        const seconds = ms / 1000
        const rounded = Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1)
        return `${rounded}s (${Math.round(ms)} ms)`
      }
      const totalSeconds = Math.round(ms / 1000)
      const minutes = Math.floor(totalSeconds / 60)
      const seconds = totalSeconds % 60
      const clock = seconds === 0 ? `${minutes}m` : `${minutes}m ${String(seconds).padStart(2, '0')}s`
      return `${clock} (${Math.round(ms)} ms)`
    }

    function reviewReportTokensText(tokens, t) {
      if (typeof tokens === 'number' && Number.isFinite(tokens)) return `${tokens} total`
      if (!reviewReportIsRecord(tokens)) return undefined
      const parts = []
      const input = reviewReportNonNegative(tokens.input)
      const output = reviewReportNonNegative(tokens.output)
      const cached = reviewReportNonNegative(tokens.cached)
      const thinking = reviewReportNonNegative(tokens.thinking)
      const total = reviewReportNonNegative(tokens.total)
      if (input !== undefined) parts.push(`${Math.trunc(input)} ${reviewReportLabel(t, 'reviewReportTokensInput', 'input')}`)
      if (output !== undefined) parts.push(`${Math.trunc(output)} ${reviewReportLabel(t, 'reviewReportTokensOutput', 'output')}`)
      if (cached !== undefined) {
        let text = `${Math.trunc(cached)} ${reviewReportLabel(t, 'reviewReportTokensCached', 'cached')}`
        if (input !== undefined) {
          const denominator = input + cached
          if (denominator > 0) text += ` (${Math.round((cached / denominator) * 100)}%)`
        }
        parts.push(text)
      }
      if (thinking !== undefined) parts.push(`${Math.trunc(thinking)} ${reviewReportLabel(t, 'reviewReportTokensThinking', 'thinking')}`)
      if (total !== undefined) parts.push(`${Math.trunc(total)} total`)
      return parts.length > 0 ? parts.join(' · ') : undefined
    }

    function reviewReportEscapeText(value) {
      return String(value ?? '')
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
        .replace(/\s*\n+\s*/g, ' ')
        .trim()
        .replace(/([\\`*_\[\]<>])/g, '\\$1')
    }

    function reviewReportCodeSpan(value) {
      const tick = String.fromCharCode(96)
      const text = String(value ?? '').replace(/[\r\n]+/g, ' ').trim()
      if (text.length === 0) return ''
      if (!text.includes(tick)) return `${tick}${text}${tick}`
      return `${tick}${tick} ${text.split(tick).join(' ')} ${tick}${tick}`
    }

    function reviewReportFence(text) {
      const tick = String.fromCharCode(96)
      const runs = String(text ?? '').match(new RegExp(`${tick}+`, 'g')) ?? []
      let length = 3
      for (const run of runs) length = Math.max(length, run.length + 1)
      return tick.repeat(length)
    }

    function reviewReportFindingLocation(finding) {
      if (!reviewReportIsRecord(finding)) return ''
      const file = reviewReportTrim(finding.file)
      const line = typeof finding.line === 'number' && Number.isFinite(finding.line)
        ? Math.trunc(finding.line)
        : undefined
      if (file.length > 0) return line === undefined ? file : `${file}:${line}`
      if (line !== undefined) return `line ${line}`
      return ''
    }

    /**
     * Render a review report as PR-ready Markdown (OBS-01).
     * @param report - `buildReviewReport()` output (or an equivalent plain object).
     * @param t - optional locale lookup; missing keys fall back to English.
     */
    function formatReviewReportMarkdown(report, t) {
      const source = reviewReportIsRecord(report) ? report : {}
      const label = (key, fallback) => reviewReportLabel(t, key, fallback)
      const verdict = REVIEW_REPORT_VERDICTS.includes(source.verdict)
        ? source.verdict
        : reviewReportNormalizeVerdict(source, Array.isArray(source.findings) ? source.findings : [])
      const lines = []
      lines.push(`# ${label('reviewReportTitle', 'Review Report')}: ${reviewReportVerdictText(verdict)}`)
      lines.push('')
      const summary = reviewReportTrim(source.summary)
      if (summary.length > 0) {
        lines.push(reviewReportEscapeText(summary))
        lines.push('')
      }

      const meta = []
      const round = reviewReportNonNegative(source.round)
      if (round !== undefined) meta.push(`- **${label('reviewReportRound', 'Round')}:** ${Math.trunc(round)}`)
      const cycle = reviewReportNonNegative(source.cycle)
      if (cycle !== undefined) meta.push(`- **${label('reviewReportCycle', 'Cycle')}:** ${Math.trunc(cycle)}`)
      const scope = reviewReportTrim(source.scope)
      if (scope.length > 0) meta.push(`- **${label('reviewReportScope', 'Scope')}:** ${reviewReportEscapeText(scope)}`)
      const model = reviewReportTrim(source.model)
      if (model.length > 0) meta.push(`- **${label('reviewReportModel', 'Model')}:** ${reviewReportEscapeText(model)}`)
      const effort = reviewReportTrim(source.effort)
      if (effort.length > 0) meta.push(`- **${label('reviewReportEffort', 'Effort')}:** ${reviewReportEscapeText(effort)}`)
      const duration = reviewReportDurationText(source.ms)
      if (duration !== undefined) meta.push(`- **${label('reviewReportDuration', 'Duration')}:** ${duration}`)
      const tokensText = reviewReportTokensText(source.tokens, t)
      if (tokensText !== undefined) meta.push(`- **${label('reviewReportTokens', 'Tokens')}:** ${tokensText}`)
      if (typeof source.cost === 'string' && source.cost.trim().length > 0) {
        meta.push(`- **${label('reviewReportCost', 'Cost')}:** ${reviewReportEscapeText(source.cost)}`)
      } else if (typeof source.cost === 'number' && Number.isFinite(source.cost)) {
        meta.push(`- **${label('reviewReportCost', 'Cost')}:** ${source.cost}`)
      }
      const redacted = reviewReportNonNegative(source.redactedCount)
      if (redacted !== undefined && redacted > 0) {
        meta.push(`- **${label('reviewReportRedacted', 'Redacted')}:** ${Math.trunc(redacted)}`)
      }
      const sessionId = reviewReportTrim(source.sessionId)
      if (sessionId.length > 0) meta.push(`- **${label('reviewReportSession', 'Session')}:** ${reviewReportEscapeText(sessionId)}`)
      const exportedAt = reviewReportTrim(source.exportedAt)
      if (exportedAt.length > 0) meta.push(`- **${label('reviewReportExported', 'Exported')}:** ${reviewReportEscapeText(exportedAt)}`)
      if (meta.length > 0) {
        lines.push(`## ${label('reviewReportDetails', 'Details')}`)
        lines.push('')
        lines.push(...meta)
        lines.push('')
      }

      const preflight = reviewReportNormalizePreflight(source.preflight)
      if (preflight !== undefined) {
        lines.push(`## ${label('reviewReportPreflight', 'Preflight')}`)
        lines.push('')
        if (preflight.command !== undefined) {
          lines.push(`- **${label('reviewReportPreflightCommand', 'Command')}:** ${reviewReportCodeSpan(preflight.command)}`)
        }
        const preflightMs = reviewReportDurationText(preflight.ms)
        if (preflightMs !== undefined) {
          lines.push(`- **${label('reviewReportPreflightDuration', 'Duration')}:** ${preflightMs}`)
        }
        if (preflight.summary !== undefined) {
          lines.push(`- **${label('reviewReportPreflightSummary', 'Summary')}:** ${reviewReportEscapeText(preflight.summary)}`)
        }
        if (preflight.evidence !== undefined) {
          let evidenceText
          try {
            evidenceText = typeof preflight.evidence === 'string'
              ? preflight.evidence.replace(/\r\n?/g, '\n')
              : `${JSON.stringify(preflight.evidence, null, 2)}\n`
          } catch {
            evidenceText = undefined
          }
          if (evidenceText !== undefined) {
            lines.push(`- **${label('reviewReportPreflightEvidence', 'Evidence')}:**`)
            lines.push('')
            const fence = reviewReportFence(evidenceText)
            lines.push(`${fence}text`)
            lines.push(...evidenceText.replace(/\n+$/, '').split('\n'))
            lines.push(fence)
          }
        }
        lines.push('')
      }

      const chunks = reviewReportNormalizeChunks(source.chunks)
      if (Array.isArray(chunks) && chunks.length > 0) {
        lines.push(`## ${label('reviewReportChunks', 'Chunks')}`)
        lines.push('')
        for (const chunk of chunks) {
          const heading = []
          if (chunk.id !== undefined) heading.push(String(chunk.id))
          if (chunk.label !== undefined) heading.push(chunk.label)
          const title = heading.length > 0 ? heading.map(part => reviewReportEscapeText(part)).join(' — ') : 'chunk'
          const facts = []
          if (chunk.verdict !== undefined) facts.push(reviewReportVerdictText(chunk.verdict))
          const chunkMs = reviewReportDurationText(chunk.ms)
          if (chunkMs !== undefined) facts.push(chunkMs)
          if (chunk.findingsCount !== undefined) {
            facts.push(`${chunk.findingsCount} ${label('reviewReportFindingsCount', 'findings')}`)
          }
          lines.push(`- **${title}**${facts.length > 0 ? ` — ${facts.join(' · ')}` : ''}`)
        }
        lines.push('')
      }

      const findings = reviewReportNormalizeFindings(source.findings)
      lines.push(`## ${label('reviewReportFindings', 'Findings')}`)
      lines.push('')
      if (findings.length === 0) {
        lines.push(`_${label('reviewReportNoFindings', 'No findings.')}_`)
        lines.push('')
      } else {
        const groups = new Map()
        for (const finding of findings) {
          if (!groups.has(finding.severity)) groups.set(finding.severity, [])
          groups.get(finding.severity).push(finding)
        }
        const order = REVIEW_REPORT_SEVERITIES
        const extras = [...groups.keys()].filter(key => !order.includes(key)).sort()
        for (const severity of [...order, ...extras]) {
          const items = groups.get(severity)
          if (items === undefined) continue
          lines.push(`### ${reviewReportSeverityTitle(severity, t)} (${items.length})`)
          lines.push('')
          for (const finding of items) {
            const location = reviewReportFindingLocation(finding)
            const where = location.length > 0 ? ` ${reviewReportEscapeText(location)}` : ''
            lines.push(`- [${finding.severity}]${where} — ${reviewReportEscapeText(finding.problem)}`)
            if (finding.fix !== undefined) {
              lines.push(`  - ${label('reviewReportFix', 'Fix')}: ${reviewReportEscapeText(finding.fix)}`)
            }
            if (finding.evolution !== undefined) {
              lines.push(`  - ${label('reviewReportEvolution', 'Evolution')}: ${reviewReportEscapeText(finding.evolution)}`)
            }
          }
          lines.push('')
        }
      }
      const text = lines.join('\n').replace(/[ \t]+\n/g, '\n').trimEnd()
      return `${text}\n`
    }

    /** Pretty-print a report as JSON with a trailing newline. */
    function formatReviewReportJson(report) {
      const value = report === undefined ? {} : report
      try {
        const text = JSON.stringify(value, null, 2)
        return text === undefined ? '{}\n' : `${text}\n`
      } catch {
        return '{}\n'
      }
    }

    function reviewReportSafeFilename(filename) {
      let text = typeof filename === 'string' ? filename.trim() : ''
      if (text.length === 0) return 'review-report.json'
      text = text.replace(/\\/g, '/').split('/').pop() ?? ''
      text = text
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .replace(/[<>:"/\\|?*]+/g, '-')
        .replace(/\s+/g, ' ')
        .replace(/^[.\s-]+|[.\s]+$/g, '')
      if (text.length > 120) {
        const dot = text.lastIndexOf('.')
        const extension = dot > 0 && text.length - dot <= 12 ? text.slice(dot) : ''
        text = `${text.slice(0, 120 - extension.length)}${extension}`
      }
      return text.length > 0 ? text : 'review-report.json'
    }

    /**
     * Trigger a browser download of JSON text with a sanitized filename.
     * Safe no-op returning false when DOM/URL/Blob APIs are unavailable.
     */
    function triggerJsonDownload(filename, jsonText, env) {
      const root = typeof globalThis !== 'undefined' ? globalThis : undefined
      const scope = env !== null && typeof env === 'object' ? env : undefined
      const doc = scope?.document ?? scope?.window?.document ?? root?.document
      const urlApi = scope?.URL ?? scope?.window?.URL ?? root?.URL
      const BlobCtor = scope?.Blob ?? scope?.window?.Blob ?? root?.Blob
      if (doc === undefined || doc === null || typeof doc.createElement !== 'function') return false
      if (urlApi === undefined || urlApi === null || typeof urlApi.createObjectURL !== 'function') return false
      if (typeof BlobCtor !== 'function') return false
      let text
      try {
        if (typeof jsonText === 'string') text = jsonText
        else if (jsonText === undefined || jsonText === null) text = ''
        else text = `${JSON.stringify(jsonText, null, 2)}\n`
      } catch {
        return false
      }
      const safeName = reviewReportSafeFilename(filename)
      let href
      try {
        const blob = new BlobCtor([text], { type: 'application/json;charset=utf-8' })
        href = urlApi.createObjectURL(blob)
        if (typeof href !== 'string' || href.length === 0) return false
        const anchor = doc.createElement('a')
        if (anchor === undefined || anchor === null) return false
        anchor.href = href
        anchor.download = safeName
        if (anchor.style !== undefined && anchor.style !== null) anchor.style.display = 'none'
        if (anchor.rel !== undefined || 'rel' in anchor) anchor.rel = 'noopener'
        const body = doc.body
        let appended = false
        try {
          if (body !== undefined && body !== null && typeof body.appendChild === 'function') {
            body.appendChild(anchor)
            appended = true
          }
          if (typeof anchor.click === 'function') {
            anchor.click()
            return true
          }
          return false
        } finally {
          if (appended && body !== undefined && body !== null && typeof body.removeChild === 'function') {
            try { body.removeChild(anchor) } catch {}
          }
        }
      } catch {
        return false
      } finally {
        if (typeof href === 'string' && href.length > 0 && typeof urlApi.revokeObjectURL === 'function') {
          try { urlApi.revokeObjectURL(href) } catch {}
        }
      }
    }

    export { REVIEW_REPORT_SCHEMA_VERSION, buildReviewReport, formatReviewReportJson, formatReviewReportMarkdown, triggerJsonDownload }
