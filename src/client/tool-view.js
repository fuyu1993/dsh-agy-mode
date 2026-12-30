    import { AgyIcon, h, useEffect, useRef, useState } from './ui.js'
    import { applyFindingDraft, classifyToolError, duration, fillTemplate, findingDraftText, formatActivity, formatCount, insertDraftAvailable, parseReviewText, parseToolResultText, severityLabel, toolResultMetrics, toolSeverityCounts } from './formatters.js'
    import { MarkdownDocument } from './markdown.js'
    import { buildReviewReport, formatReviewReportJson, formatReviewReportMarkdown, triggerJsonDownload } from './report-export.js'
    import { postOrchestrationAction } from './api.js'
    import { configStore, useCopyFeedback } from './store.js'
    import { useOrchestrationSnapshot } from './snapshot-hub.js'

    /** Inline chat tool card for `agy_consult` and `agy_review` (elapsed time + collapsible verdict). */
    function AgyToolView({ toolName, block, useDisclosure, sessionId, t, openFile, inputActions }) {
      const disclosure = typeof useDisclosure === 'function' ? useDisclosure() : { expanded: false, toggle: () => {} }
      const done = block !== undefined && block !== null && 'kind' in block
      const running = !done
      const startedAtRef = useRef(Date.now())
      const [now, setNow] = useState(() => Date.now())
      // The manual interrupt lives on the running card (V1-UX-02): waiting
      // out a six-minute high-effort review must not require typing a new
      // message, which would also discard the call's answer.
      const [abortState, setAbortState] = useState('idle')
      const [draftState, setDraftState] = useState({})
      const drafts = draftState ?? {}
      // The live phase of the running call, read from the same snapshot the
      // panel polls. Only while the card is running: a finished card must not
      // keep a poll alive, and the request goes through the Host's revision
      // cache when the panel is polling too.
      const live = useOrchestrationSnapshot(running ? sessionId : undefined, running)
      // OBS-01: a passive read of the cached snapshot lets a finished review
      // card reuse the richer runtime review record (preflight evidence, cost,
      // chunks, actual model/effort) without starting a poll of its own.
      const reviewSnapshot = useOrchestrationSnapshot(!running && toolName === 'agy_review' ? sessionId : undefined, false)
      const { copied: outputCopied, markCopied: markOutputCopied, reset: resetOutputCopied } = useCopyFeedback()
      const { copied: reportCopied, markCopied: markReportCopied, reset: resetReportCopied } = useCopyFeedback()
      const rawOut = parseToolResultText(block)
      useEffect(() => { resetOutputCopied(); resetReportCopied(); setDraftState({}) }, [rawOut, block?.kind, block?.isError])

      const parsedArgs = (() => {
        if (!done) {
          const readArg = name => (typeof block?.args?.text === 'function' ? block.args.text(name) : undefined)
          return {
            mode: readArg('mode'),
            prompt: readArg('prompt') ?? readArg('work') ?? readArg('requirements') ?? '',
            model: readArg('model'),
            effort: readArg('effort'),
          }
        }
        try {
          const obj = JSON.parse(block?.call?.argsRaw ?? '{}')
          return {
            mode: typeof obj.mode === 'string' ? obj.mode : undefined,
            prompt: obj.prompt ?? obj.work ?? obj.requirements ?? '',
            model: typeof obj.model === 'string' ? obj.model : undefined,
            effort: typeof obj.effort === 'string' ? obj.effort : undefined,
          }
        } catch {
          return { mode: undefined, prompt: '', model: undefined, effort: undefined }
        }
      })()

      const tier = toolName === 'agy_review'
        ? 'review'
        : (parsedArgs.mode === 'quick' ? 'quick' : (parsedArgs.mode === 'review' ? 'review' : 'plan'))
      const tierLabel = tier === 'quick' ? t('tierQuickBadge') : (tier === 'review' ? t('tierReviewBadge') : t('tierPlanBadge'))

      useEffect(() => {
        if (!running) return
        const tick = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(tick)
      }, [running])

      const abortCall = async () => {
        if (abortState !== 'idle') return
        if (typeof sessionId !== 'string' || sessionId.length === 0) return
        setAbortState('busy')
        try {
          await postOrchestrationAction(sessionId, 'interrupt')
          setAbortState('sent')
        } catch {
          setAbortState('idle')
        }
      }

      if (running) {
        const elapsedMs = Math.max(0, now - startedAtRef.current)
        const secs = Math.floor(elapsedMs / 1000)
        const modelText = [parsedArgs.model, parsedArgs.effort].filter(Boolean).join(' / ')
        const metaParts = [modelText, t('toolRunning')]
        if (secs >= 15 && abortState === 'idle') metaParts.push(t('toolInterruptHint'))
        const metaText = metaParts.filter(Boolean).join(' · ')
        const activityText = formatActivity(live?.snapshot?.live?.activity, key => t(key))
        const canAbort = typeof sessionId === 'string' && sessionId.length > 0
        const canOpenPanel = configStore.sidebarReady() === true
        return h('div', { className: 'agy-tool agy-tool-running', 'data-running': 'true' },
          h('div', { className: 'agy-tool-head agy-tool-head-static agy-tool-head-stack', 'data-tone': 'brand' },
            h('span', { className: 'agy-tool-live-dot', 'aria-hidden': true }),
            h('span', { className: `agy-tool-badge agy-tool-badge-${tier}` }, tierLabel),
            h('span', { className: 'agy-tool-title' }, toolName),
            metaText.length === 0
              ? null
              : h('span', { className: 'agy-tool-meta', key: 'meta', title: metaText, role: 'status' }, metaText),
            h('span', { className: 'agy-tool-timer' }, duration(Math.max(1000, elapsedMs))),
            canOpenPanel || canAbort
              ? h('span', { className: 'agy-tool-head-actions', key: 'actions' }, [
                  canOpenPanel
                    ? h('button', {
                        type: 'button',
                        className: 'agy-tool-open-panel',
                        key: 'panel',
                        title: t('toolOpenPanel'),
                        onClick: () => { configStore.openPanel(sessionId) },
                      }, t('toolOpenPanel'))
                    : null,
                  canAbort
                    ? h('button', {
                        type: 'button',
                        className: 'agy-tool-abort',
                        key: 'abort',
                        disabled: abortState !== 'idle',
                        onClick: () => { void abortCall() },
                      }, abortState === 'idle' ? t('toolAbort') : t('toolAborting'))
                    : null,
                ])
              : null,
          ),
          activityText.length === 0
            ? null
            // UI-08: clamp the live activity to two lines below the card so
            // the running state never covers the step count.
            : h('div', {
                className: 'agy-tool-activity agy-tool-activity-cap',
                title: `${t('orchActivity')}: ${activityText}`,
              }, `${t('orchActivity')}: ${activityText}`),
        )
      }

      const isError = block?.isError === true || block?.kind === 'error'
      const isReview = toolName === 'agy_review' && !isError
      const parsedReview = isReview ? parseReviewText(rawOut) : undefined
      const metrics = toolResultMetrics(block)
      const errorInfo = isError ? classifyToolError(rawOut, key => t(key)) : undefined

      let verdictBadge = null
      if (isError) {
        verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-fail' }, t('toolError'))
      } else if (parsedReview !== undefined) {
        if (parsedReview.verdictKind === 'pass') {
          verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-pass' }, t('toolPass'))
        } else if (parsedReview.verdictKind === 'notes') {
          verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-notes' }, t('toolPassNotes'))
        } else if (parsedReview.verdictKind === 'fail') {
          verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-fail' }, t('toolFail'))
        } else if (parsedReview.verdictKind === 'stale') {
          verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-stale' }, t('toolStale'))
        } else if (parsedReview.verdictKind === 'partial') {
          // A clipped review is never a green PASS (V1.1.1-FIX-05).
          verdictBadge = h('span', { className: 'agy-tool-verdict agy-tool-verdict-stale' }, t('orchReviewPartial'))
        }
      }

      // Common header facts: severity counts for a review, plus duration
      // and tokens only when the settled block actually carries them.
      const facts = []
      if (parsedReview !== undefined) {
        for (const row of toolSeverityCounts(parsedReview.findings)) {
          facts.push(`${row.count} ${severityLabel(row.severity, key => t(key))}`)
        }
      }
      if (metrics.durationMs !== undefined) facts.push(duration(metrics.durationMs))
      if (metrics.tokens !== undefined) {
        facts.push(fillTemplate(t('toolTokensShort'), { tokens: formatCount(metrics.tokens).replace(/\.0([kM])$/, '$1') }))
      }
      const metaSummary = (() => {
        if (isError) return errorInfo?.label ?? t('toolError')
        if (parsedReview !== undefined) {
          const factsText = facts.join(' · ')
          if (factsText.length > 0) return factsText
          return [parsedReview.summary || parsedReview.head].filter(Boolean).join(' · ')
        }
        const firstPrompt = String(parsedArgs.prompt ?? '').replace(/\s+/g, ' ').trim()
        // Put the compact metrics before the prompt so the single-line
        // ellipsis clips the prompt, never the duration / token facts.
        return [parsedArgs.model, ...facts, firstPrompt].filter(Boolean).join(' · ')
      })()

      const copyOutput = () => {
        const clipboard = typeof navigator !== 'undefined' ? navigator?.clipboard : undefined
        if (clipboard === undefined || typeof clipboard.writeText !== 'function' || rawOut.length === 0) return
        void Promise.resolve(clipboard.writeText(rawOut)).then(() => markOutputCopied(), () => {})
      }

      const insertFindingDraft = (item, idx) => {
        if (!insertDraftAvailable(inputActions)) return
        const fail = (error) => setDraftState(prev => ({
          ...prev,
          [idx]: { inserted: false, error: String(error?.message ?? error) },
        }))
        try {
          const result = applyFindingDraft(inputActions, findingDraftText(item, key => t(key)))
          if (result !== null && result !== undefined && typeof result.then === 'function') result.catch(fail)
          setDraftState(prev => ({ ...prev, [idx]: { inserted: true, error: undefined } }))
        } catch (error) {
          fail(error)
        }
      }

      // OBS-01: export the same review the card shows; enrich it from the
      // cached snapshot record only when that record clearly matches this card.
      const latestReviewRecord = reviewSnapshot?.current === true ? reviewSnapshot.snapshot?.review : undefined
      const headRoundMatch = /\(round (\d+)\)/.exec(parsedReview?.head ?? '')
      const headRound = headRoundMatch === null ? undefined : Number(headRoundMatch[1])
      const latestSummary = typeof latestReviewRecord?.summary === 'string' ? latestReviewRecord.summary.trim() : ''
      const parsedSummary = typeof parsedReview?.summary === 'string' ? parsedReview.summary.trim() : ''
      const recordMatches = latestReviewRecord !== undefined && latestReviewRecord !== null
        && ((headRound !== undefined && latestReviewRecord.round === headRound)
          || (latestSummary.length > 0 && parsedSummary.startsWith(latestSummary)))
      const reportMeta = {
        ...(recordMatches ? latestReviewRecord : {}),
        ...(typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {}),
        ...(metrics.tokens !== undefined && (!recordMatches || latestReviewRecord?.tokens === undefined)
          ? { tokens: metrics.tokens } : {}),
        ...(metrics.durationMs !== undefined && (!recordMatches || latestReviewRecord?.ms === undefined)
          ? { ms: metrics.durationMs } : {}),
      }
      const copyReviewMarkdown = () => {
        if (parsedReview === undefined) return
        const clipboard = typeof navigator !== 'undefined' ? navigator?.clipboard : undefined
        if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
        const markdown = formatReviewReportMarkdown(buildReviewReport(parsedReview, reportMeta), t)
        void Promise.resolve(clipboard.writeText(markdown)).then(() => markReportCopied(), () => {})
      }
      const exportReviewJson = () => {
        if (parsedReview === undefined) return
        const report = buildReviewReport(parsedReview, reportMeta)
        const suffix = report.round === undefined ? '' : `-round-${report.round}`
        triggerJsonDownload(`agy-review-${typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : 'report'}${suffix}.json`, formatReviewReportJson(report))
      }

      const headTone = isError
        ? 'danger'
        : parsedReview === undefined
          ? 'brand'
          : parsedReview.verdictKind === 'pass'
            ? 'success'
            : parsedReview.verdictKind === 'fail'
              ? 'danger'
              : parsedReview.verdictKind === 'notes' || parsedReview.verdictKind === 'stale' || parsedReview.verdictKind === 'partial'
                ? 'warning'
                : 'brand'

      return h('div', { className: 'agy-tool' },
        h('button', {
          type: 'button',
          className: 'agy-tool-head',
          'data-tone': headTone,
          'aria-expanded': disclosure.expanded === true,
          onClick: () => disclosure.toggle?.(),
        },
          h('span', { className: `agy-tool-badge agy-tool-badge-${tier}` }, tierLabel),
          h('span', { className: 'agy-tool-title' }, toolName),
          verdictBadge,
          h('span', { className: 'agy-tool-meta agy-tool-summary', title: metaSummary }, metaSummary),
          h('span', {
            className: 'agy-tool-chev',
            style: { transform: disclosure.expanded ? 'rotate(90deg)' : 'none' },
          }, h(AgyIcon, { name: 'chevron', size: 14 })),
        ),
        disclosure.expanded
          ? h('div', { className: 'agy-tool-body' },
            isError
              ? h('div', {
                className: 'agy-tool-error',
                'data-category': errorInfo?.category ?? 'generic',
              },
                h('div', { className: 'agy-tool-error-hint' }, errorInfo?.hint ?? ''),
                errorInfo?.advice ? h('div', { className: 'agy-tool-error-advice' }, errorInfo.advice) : null,
              )
              : null,
            parsedReview !== undefined && parsedReview.findings.length > 0
              ? h('div', null,
                h('div', { className: 'agy-tool-sec' }, `${t('toolFindingsLabel')} (${parsedReview.findings.length})`),
                h('div', { className: 'agy-tool-findings' }, ...parsedReview.findings.map((item, idx) => h('div', { key: idx, className: 'agy-tool-finding' }, [
                  h('div', { className: 'agy-tool-finding-head', key: 'head' },
                    h('span', { className: `agy-tool-sev agy-tool-sev-${item.severity}` }, severityLabel(item.severity, key => t(key))),
                    h('span', null, item.problem),
                  ),
                  item.fix ? h('div', { className: 'agy-tool-fix', key: 'fix' }, `${t('toolFixLabel')}${item.fix}`) : null,
                  insertDraftAvailable(inputActions)
                    ? h('div', { className: 'agy-tool-finding-actions', key: 'actions' }, [
                        h('button', {
                          type: 'button',
                          className: 'agy-orch-copy agy-tool-insert-draft',
                          key: 'insert',
                          title: t('orchInsertDraft'),
                          onClick: () => insertFindingDraft(item, idx),
                        }, drafts[idx]?.inserted === true ? t('orchInserted') : t('orchInsertDraft')),
                        drafts[idx]?.error === undefined
                          ? null
                          : h('span', { className: 'agy-orch-action-error', role: 'alert', key: 'error' }, drafts[idx].error),
                      ])
                    : null,
                ]))),
              )
              : null,
            parsedArgs.prompt
              ? h('div', null,
                h('div', { className: 'agy-tool-sec' }, t('toolPromptLabel')),
                h('pre', { className: 'agy-tool-pre' }, String(parsedArgs.prompt)),
              )
              : null,
            rawOut.length === 0
              ? null
              : h('div', { className: 'agy-tool-actions', key: 'actions' }, [
                  parsedReview === undefined
                    ? null
                    : h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-tool-export agy-tool-export-md',
                        key: 'export-md',
                        title: t('toolExportMarkdown'),
                        onClick: copyReviewMarkdown,
                      }, reportCopied === true ? t('orchCopied') : t('toolExportMarkdown')),
                  parsedReview === undefined
                    ? null
                    : h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-tool-export agy-tool-export-json',
                        key: 'export-json',
                        title: t('toolExportJson'),
                        onClick: exportReviewJson,
                      }, t('toolExportJson')),
                  h('button', {
                    type: 'button',
                    className: 'agy-orch-copy agy-tool-copy',
                    key: 'copy',
                    title: t('toolCopyOutput'),
                    onClick: copyOutput,
                  }, outputCopied === true ? t('orchCopied') : t('toolCopyOutput')),
                ]),
            isError || (parsedReview !== undefined && parsedReview.findings.length > 0)
              // UI-08 / UI-26: raw stderr/output and a structured review's
              // full output stay available for copy and inspection, folded
              // behind a native details toggle. A review's raw output can
              // still switch between Markdown source and rendered preview.
              ? (rawOut
                ? h('details', { className: 'agy-tool-raw', key: 'raw' }, [
                    h('summary', { className: 'agy-tool-raw-toggle', key: 'summary' }, t('toolRawOutput')),
                    isError
                      ? h('pre', { className: 'agy-tool-pre', key: 'raw-pre' }, rawOut)
                      : h(MarkdownDocument, {
                          key: 'raw-md',
                          text: rawOut,
                          t,
                          contentClassName: 'agy-tool-pre',
                          defaultMode: 'source',
                          openFile,
                          openTitle: t('orchOpenFile'),
                        }),
                  ])
                : null)
              : (rawOut
                ? h(MarkdownDocument, {
                    key: 'answer',
                    text: rawOut,
                    t,
                    label: t('toolOutputLabel'),
                    contentClassName: 'agy-tool-pre',
                    openFile,
                    openTitle: t('orchOpenFile'),
                  })
                : null),
          )
          : null,
      )
    }

    export { AgyToolView }
