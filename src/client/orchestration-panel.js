    import { AgyIcon, Eyebrow, React, h, useEffect, useRef, useState } from './ui.js'
    import { ORCH_TAB_ID, ORCH_TAB_KIND, ORCH_TAB_MAX_RETRIES, ORCH_TAB_RETRY_MS } from './constants.js'
    import { applyFindingDraft, duration, fillTemplate, findingClipboardText, findingDraftText, fixPromptMarkdown, formatActivity, formatCount, formatReviewCycleLabel, formatTokenBits, gateSummaryLine, hostModeLabel, insertDraftAvailable, middleEllipsis, repoPolicyLine, scopeLabel, severityLabel, snapshotHasHistory, toggleOnKey } from './formatters.js'
    import { postOrchestrationAction } from './api.js'
    import { cancelLater, clampReviewIndex, configStore, findHostFileOpener, later, openHostFile, serviceOf, useConfigState, useCopyFeedback, useStoreVersion } from './store.js'
    import { MarkdownDocument } from './markdown.js'
    import { buildReviewReport, formatReviewReportJson, formatReviewReportMarkdown, triggerJsonDownload } from './report-export.js'
    import { useOrchestrationSnapshot } from './snapshot-hub.js'
    import { UsageBars } from './settings.js'
    import { QuickConfigDialogHost } from './quick-dialog.js'

    function createOrchestrationPanel({ t, ctx }) {
        // -------------------------------------------------------------------------
        // Right-sidebar orchestration panel: seats, gate, plan, reviews, calls, steps
        // -------------------------------------------------------------------------

        /** Where the panel remembers folded sections (client-only, UI-05). */
        const ORCH_FOLD_STORAGE_KEY = 'dsh-agy-mode:orch-panel-fold:v1'
        /** Top-level panel tabs, in keyboard order (v1.2.3). */
        const ORCH_TAB_IDS = ['conclusion', 'process', 'config']
        /** Calls / steps shown before "show all"; running and failed entries stay visible. */
        const ORCH_RECENT_CALLS = 8
        const ORCH_RECENT_STEPS = 12

        /** Read the panel's fold state, tolerating a missing or broken localStorage. */
        function readOrchFold() {
          try {
            if (typeof window === 'undefined' || window === null || window.localStorage === undefined || window.localStorage === null) return {}
            const raw = window.localStorage.getItem(ORCH_FOLD_STORAGE_KEY)
            if (typeof raw !== 'string' || raw.length === 0) return {}
            const parsed = JSON.parse(raw)
            return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
          } catch {
            return {}
          }
        }

        /** Persist the panel's fold state; storage failures must never break the panel. */
        function writeOrchFold(state) {
          try {
            if (typeof window === 'undefined' || window === null || window.localStorage === undefined || window.localStorage === null) return
            window.localStorage.setItem(ORCH_FOLD_STORAGE_KEY, JSON.stringify(state))
          } catch {}
        }

        /**
         * One collapsible panel section with an optional count in its title (UI-05).
         *
         * `children` arrives as a prop (not a third argument) so the stubbed test
         * renderer — which only forwards props to function components — sees it too.
         */
        function PanelSection({ id, title, count, hint, open, onToggle, children }) {
          return h('section', {
            className: 'agy-orch-sec agy-orch-panel-sec',
            'data-sec': id,
            'data-open': open === true ? 'true' : 'false',
          },
            h('div', { className: 'agy-orch-sec-head', key: 'head' },
              h('button', {
                type: 'button',
                className: 'agy-orch-sec-toggle',
                'aria-expanded': open === true ? 'true' : 'false',
                'aria-controls': `agy-orch-sec-${id}`,
                onClick: () => onToggle?.(id),
              },
                h('span', { className: 'agy-orch-sec-chev', 'aria-hidden': 'true' },
                  h(AgyIcon, { name: 'chevron', size: 14, className: open === true ? 'agy-chev-open' : undefined })),
                h('span', { className: 'agy-orch-sec-title', key: 'title' }, title),
                count === undefined || count === null || count === '' ? null : h('span', { className: 'agy-orch-sec-count', key: 'count' }, String(count)),
                hint === undefined || hint === null || hint === '' ? null : h('span', { className: 'agy-orch-sec-hint', key: 'hint' }, hint),
              ),
            ),
            open === true
              ? h('div', {
                  className: 'agy-orch-sec-body agy-accordion-body',
                  id: `agy-orch-sec-${id}`,
                }, h('div', { className: 'agy-accordion-inner' }, children))
              : null,
          )
        }

        /** Whether this host can open a finding's file:line. */
        function canOpenFindingFile(finding) {
          return typeof finding?.file === 'string' && finding.file.length > 0 && findHostFileOpener(ctx) !== undefined
        }

        /** Ask the host to open a finding's location; a failing opener never throws into the UI. */
        function openFindingFile(finding) {
          return openHostFile(ctx, finding?.file, typeof finding?.line === 'number' ? finding.line : undefined)
        }

        /**
         * The one-sentence "what to do next" for a gate state (UI-06).
         *
         * A partial review is a fail gate whose newest review carries
         * `partial: true`; it gets its own hint listing the omitted files.
         * @returns `{ state, title, advice, omitted? }` with localized strings.
         */
        function gateNextStep(gate, latestReview, dict) {
          const lookup = key => (typeof dict === 'function' ? dict(key) : key)
          if (gate === undefined || gate === null) return undefined
          const state = typeof gate.state === 'string' ? gate.state : 'dirty'
          const unresolved = Array.isArray(gate.unresolved) ? gate.unresolved : []
          if (state === 'fail' && latestReview?.partial === true) {
            const omitted = Array.isArray(latestReview.omittedFiles)
              ? latestReview.omittedFiles.filter(file => typeof file === 'string' && file.length > 0)
              : []
            return {
              state: 'partial',
              title: lookup('orchGateNextPartialTitle'),
              advice: omitted.length > 0
                ? fillTemplate(lookup('orchGateNextPartialAdviceFiles'), {
                    count: omitted.length,
                    files: omitted.slice(0, 5).join(', ') + (omitted.length > 5 ? '…' : ''),
                  })
                : lookup('orchGateNextPartialAdvice'),
              omitted,
            }
          }
          if (state === 'fail') {
            return {
              state,
              title: fillTemplate(lookup('orchGateNextFailTitle'), { count: unresolved.length }),
              advice: lookup('orchGateNextFailAdvice'),
            }
          }
          if (state === 'dirty') return { state, title: lookup('orchGateNextDirtyTitle'), advice: lookup('orchGateNextDirtyAdvice') }
          if (state === 'stalled') return { state, title: lookup('orchGateNextStalledTitle'), advice: lookup('orchGateNextStalledAdvice') }
          if (state === 'stale') return { state, title: lookup('orchGateNextStaleTitle'), advice: lookup('orchGateNextStaleAdvice') }
          if (state === 'reviewing') return { state, title: lookup('orchGateNextReviewingTitle'), advice: lookup('orchGateNextReviewingAdvice') }
          if (state === 'accepted') return { state, title: lookup('orchGateNextAcceptedTitle'), advice: lookup('orchGateNextAcceptedAdvice') }
          if (state === 'clean') return { state, title: lookup('orchGateNextCleanTitle'), advice: lookup('orchGateNextCleanAdvice') }
          return { state, title: gateStateLabel(state), advice: undefined }
        }

        /** Group findings by severity, strongest first; unknown severities follow in stable order. */
        function groupFindingsBySeverity(findings) {
          const order = ['blocker', 'major', 'minor', 'nit']
          const map = new Map()
          for (const finding of Array.isArray(findings) ? findings : []) {
            const severity = typeof finding?.severity === 'string' && finding.severity.length > 0 ? finding.severity : 'major'
            if (!map.has(severity)) map.set(severity, [])
            map.get(severity).push(finding)
          }
          const extras = [...map.keys()].filter(key => !order.includes(key)).sort()
          return [...order, ...extras].filter(key => map.has(key)).map(severity => ({ severity, items: map.get(severity) }))
        }

        /** Human label for where a seat's route came from. */
        function seatSourceLabel(source) {
          if (source === 'session') return t('orchSourceSession')
          if (source === 'default') return t('orchSourceDefault')
          return t('orchSourceCli')
        }

        /** Localized label for a review profile (REV-06). */
        function reviewProfileLabel(profile) {
          if (profile === 'security') return t('profileSecurity')
          if (profile === 'performance') return t('profilePerformance')
          if (profile === 'accessibility') return t('profileAccessibility')
          if (profile === 'api-compatibility') return t('profileApiCompatibility')
          return typeof profile === 'string' ? profile : ''
        }

        /** Human label for one gate state. */
        function gateStateLabel(state) {
          if (state === 'clean') return t('orchGateClean')
          if (state === 'dirty') return t('orchGateDirty')
          if (state === 'reviewing') return t('orchGateReviewing')
          if (state === 'stalled') return t('orchGateStalled')
          if (state === 'accepted') return t('orchGateAccepted')
          if (state === 'fail') return t('orchGateFail')
          if (state === 'stale') return t('orchGateStale')
          return t('orchGateDirty')
        }

        /** The chip one review's verdict is shown with. */
        function verdictChip(review) {
          // V1.1.1-FIX-06: an expired pass reads as stale in the trail, and a
          // clipped review (V1.1.1-FIX-05) never looks like a clean pass.
          if (review?.verdict === 'stale') {
            return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'stale' }, t('orchReviewStale'))
          }
          if (review?.verdict === 'fail') {
            return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'fail' }, t('orchReviewFail'))
          }
          if (review?.partial === true) {
            return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'partial' }, t('orchReviewPartial'))
          }
          if (review?.notes === true) {
            return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'notes' }, t('orchReviewNotes'))
          }
          return h('span', { className: 'agy-orch-verdict', 'data-verdict': 'pass' }, t('orchReviewPass'))
        }

        /**
         * UI-29: a compact stack of metadata tags. Wide containers lay the tags
         * out flat; narrow containers overlap them and reveal the full row on
         * hover, focus, click/tap or Enter, with Escape collapsing it again.
         */
        function MetaStack({ className, label, children }) {
          const [open, setOpen] = useState(false)
          const toggle = (event) => {
            event?.stopPropagation?.()
            setOpen(value => value !== true)
          }
          const onKeyDown = (event) => {
            if (event?.key === 'Escape') {
              event.preventDefault?.()
              event.stopPropagation?.()
              setOpen(false)
              return
            }
            if (event?.key === 'Enter' || event?.key === ' ') {
              event.preventDefault?.()
              event.stopPropagation?.()
              setOpen(value => value !== true)
            }
          }
          return h('span', {
            className: `agy-meta-stack${className === undefined || className === '' ? '' : ` ${className}`}`,
            'data-open': open ? 'true' : 'false',
            role: 'group',
            tabIndex: 0,
            'aria-label': label,
            onClick: toggle,
            onKeyDown,
          }, children)
        }

        /**
         * One finding row: severity, optional location, problem text, and a copy action.
         *
         * UI-07: long problem text is clamped to two lines with an expand/collapse
         * toggle; a file:line becomes a button only when the host exposes an
         * opener, otherwise it stays plain text and the copy action is unchanged.
         */
        function FindingRow({ finding, resolved, inputActions, onAction }) {
          const { copied, markCopied, reset: resetCopied } = useCopyFeedback()
          const [expanded, setExpanded] = useState(false)
          const [insertState, setInsertState] = useState({ inserted: false, error: undefined })
          // The same row index can be reused for a different finding (another
          // review round), and a stale "copied"/"expanded" there would claim the
          // new text was copied or opened when it never was.
          useEffect(() => {
            resetCopied()
            setExpanded(false)
            setInsertState({ inserted: false, error: undefined })
          }, [finding?.problem, finding?.file, finding?.line, finding?.fix, finding?.severity, resolved])
          const severity = typeof finding?.severity === 'string' && finding.severity.length > 0
            ? finding.severity
            : 'major'
          const location = typeof finding?.file === 'string' && finding.file.length > 0
            ? `${finding.file}${typeof finding.line === 'number' ? `:${finding.line}` : ''}`
            : undefined
          const problem = typeof finding?.problem === 'string' ? finding.problem : ''
          const fix = typeof finding?.fix === 'string' ? finding.fix : ''
          const long = problem.length > 140 || problem.includes('\n') || fix.length > 140 || fix.includes('\n')
          const openable = location !== undefined && canOpenFindingFile(finding)
          const copy = () => {
            // A host without the async clipboard API (an old webview, a test
            // double) must not throw on a click that cannot work.
            const clipboard = typeof navigator !== 'undefined' ? navigator?.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
            const payload = findingClipboardText(finding)
            if (payload.length === 0) return
            void Promise.resolve(clipboard.writeText(payload)).then(
              () => markCopied(),
              () => {},
            )
          }
          const failAction = (error) => {
            setInsertState({ inserted: false, error: String(error?.message ?? error) })
          }
          const insertDraft = () => {
            if (!insertDraftAvailable(inputActions)) return
            try {
              const result = applyFindingDraft(inputActions, findingDraftText(finding, key => t(key)))
              if (result !== null && result !== undefined && typeof result.then === 'function') {
                result.catch(failAction)
              }
              setInsertState({ inserted: true, error: undefined })
            } catch (error) {
              failAction(error)
            }
          }
          const markFalsePositive = () => {
            if (typeof onAction !== 'function') return
            try {
              const result = onAction('mark-false-positive', {
                findingId: finding?.findingId,
                problem,
                file: finding?.file,
                line: finding?.line,
                severity,
              })
              if (result !== null && result !== undefined && typeof result.then === 'function') {
                result.catch(failAction)
              }
            } catch (error) {
              failAction(error)
            }
          }
          const metaTags = [
            h('span', { className: 'agy-orch-sev', key: 'sev', 'data-sev': severity }, severityLabel(severity, key => t(key))),
            resolved === true
              ? h('span', { className: 'agy-orch-resolved-mark', key: 'resolved', title: t('orchResolved'), 'aria-hidden': 'true' }, h(AgyIcon, { name: 'check', size: 11 }))
              : null,
            finding?.evolution === 'new' || finding?.evolution === 'persisted'
              ? h('span', {
                  className: 'agy-orch-evolution',
                  key: 'evolution',
                  'data-evolution': finding.evolution,
                }, finding.evolution === 'new' ? t('orchFindingNew') : t('orchFindingPersisted'))
              : null,
            typeof finding?.disputeStatus === 'string' && finding.disputeStatus.length > 0
              ? h('span', {
                  className: 'agy-orch-dispute',
                  key: 'dispute',
                  'data-status': finding.disputeStatus,
                }, finding.disputeStatus === 'withdrawn' ? t('orchDisputeWithdrawn') : t('orchDisputeUpheld'))
              : null,
            typeof finding?.originalSeverity === 'string' && finding.originalSeverity.length > 0
              ? h('span', {
                  className: 'agy-orch-downgraded',
                  key: 'downgraded',
                }, `${t('orchOriginally')} ${severityLabel(finding.originalSeverity, key => t(key))}`)
              : null,
          ].filter(Boolean)
          const insert = insertState ?? { inserted: false, error: undefined }
          return h('div', {
            className: resolved === true ? 'agy-orch-finding agy-orch-finding-resolved' : 'agy-orch-finding',
            'data-sev': severity,
            ...(resolved === true ? { 'data-resolved': 'true' } : {}),
          }, [
            h(MetaStack, {
              key: 'meta',
              className: 'agy-orch-finding-meta',
              label: t('metaStackLabel'),
              children: metaTags,
            }),
            h('div', { className: 'agy-orch-finding-main', key: 'text' }, [
              h('div', { className: `agy-orch-finding-text${long && expanded !== true ? ' agy-orch-finding-text-clamped' : ''}`, key: 'body' }, [
                location === undefined
                  ? null
                  : openable
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-finding-loc agy-orch-finding-loc-link',
                        key: 'loc',
                        title: t('orchOpenFile'),
                        onClick: () => openFindingFile(finding),
                      }, `${location} `)
                    : h('span', { className: 'agy-orch-finding-loc', key: 'loc' }, `${location} `),
                h('span', { key: 'p' }, problem),
              ]),
              fix.length === 0
                ? null
                : h('div', { className: 'agy-orch-finding-fix', key: 'fix' }, [
                    h('span', { className: 'agy-orch-finding-fix-label', key: 'label' }, t('toolFixLabel')),
                    h('span', {
                      className: `agy-orch-finding-fix-text${long && expanded !== true ? ' agy-orch-finding-fix-clamped' : ''}`,
                      key: 'text',
                    }, fix),
                  ]),
              long
                ? h('button', {
                    type: 'button',
                    className: 'agy-orch-link agy-orch-finding-toggle',
                    key: 'toggle',
                    'aria-expanded': expanded === true ? 'true' : 'false',
                    onClick: () => setExpanded(value => value !== true),
                  }, expanded === true ? t('orchCollapse') : t('orchExpand'))
                : null,
              insert.error === undefined
                ? null
                : h('div', { className: 'agy-orch-action-error', role: 'alert', key: 'action-error' }, insert.error),
            ]),
            insertDraftAvailable(inputActions) || (typeof onAction === 'function' && resolved !== true)
              ? h('div', { className: 'agy-orch-finding-actions', key: 'actions' }, [
                  insertDraftAvailable(inputActions)
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-orch-insert-draft',
                        key: 'insert',
                        title: t('orchInsertDraft'),
                        onClick: insertDraft,
                      }, insert.inserted === true ? t('orchInserted') : t('orchInsertDraft'))
                    : null,
                  typeof onAction === 'function' && resolved !== true
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-orch-false-positive',
                        key: 'false-positive',
                        onClick: markFalsePositive,
                      }, t('orchFalsePositive'))
                    : null,
                ])
              : null,
            h('button', {
              type: 'button',
              className: 'agy-orch-copy',
              key: 'copy',
              title: t('orchCopyFinding'),
              onClick: copy,
            }, copied === true ? t('orchCopied') : t('orchCopy')),
          ])
        }

        /**
         * One seat: the tier's effective route and where it came from.
         *
         * A seat is a button, not a row of text: every field it shows is editable
         * in the quick-config dialog, and clicking it is the shortest path there.
         */
        function SeatRow({ seat, onOpen }) {
          const [metaOpen, setMetaOpen] = useState(false)
          const tier = seat?.tier
          const label = tier === 'plan' ? t('tierPlanBadge') : (tier === 'consult' ? t('tierQuickBadge') : t('tierReviewBadge'))
          const model = typeof seat?.model === 'string' && seat.model.length > 0 ? seat.model : t('orchNoModel')
          const modelText = middleEllipsis(model, 28)
          const effort = typeof seat?.effort === 'string' ? seat.effort : undefined
          const enabled = seat?.enabled !== false
          const last = seat?.lastUsed
          const lastText = last === undefined
            ? undefined
            : [last.model, last.effort].filter(Boolean).join(' · ')
          return h('button', {
            type: 'button',
            className: 'agy-orch-seat',
            'data-tier': tier ?? 'consult',
            'data-live': seat?.live === true,
            'data-enabled': enabled,
            title: [enabled ? undefined : t('orchSeatDisabled'), model, effort, lastText === undefined ? undefined : `${t('orchLastUsed')} ${lastText}`]
              .filter(Boolean).join(' · '),
            onClick: (event) => {
              const target = event?.target
              const inMeta = target !== undefined && target !== null && typeof target.closest === 'function'
                && target.closest('.agy-orch-seat-meta') !== null
              if (inMeta) {
                const button = event?.currentTarget
                const root = button !== undefined && button !== null && typeof button.closest === 'function'
                  ? button.closest('.agy-orch')
                  : undefined
                const width = root !== undefined && root !== null && typeof root.clientWidth === 'number'
                  ? root.clientWidth
                  : undefined
                // Wide panels already show the tags flat; let that click open
                // quick config as before. Narrow panels toggle the stack.
                if (width === undefined || width <= 384) {
                  event.stopPropagation?.()
                  setMetaOpen(value => value !== true)
                  return
                }
              }
              onOpen?.(tier)
            },
            onKeyDown: (event) => {
              if (event?.key !== 'Escape' || metaOpen !== true) return
              event.preventDefault?.()
              event.stopPropagation?.()
              setMetaOpen(false)
            },
          }, [
            h('span', { className: 'agy-orch-seat-label', key: 'label' }, label),
            h('span', { className: 'agy-orch-seat-model', key: 'model', title: model }, modelText),
            h('span', {
              className: 'agy-meta-stack agy-orch-seat-meta',
              key: 'meta',
              'data-open': metaOpen ? 'true' : 'false',
            }, [
              enabled && effort === undefined ? null : h('span', { className: 'agy-orch-effort', key: 'effort' }, enabled ? effort : t('orchSeatDisabled')),
              h('span', {
                className: 'agy-orch-src',
                key: 'src',
                'data-src': seat?.modelSource ?? 'cli',
              }, seatSourceLabel(seat?.modelSource)),
            ]),
          ])
        }

        /**
         * Group unresolved blockers by their finding file path.
         *
         * Findings without a file share one "unspecified" bucket at the end.
         * Real files come first, ordered by issue count (descending) then path.
         */
        function groupUnresolvedByFile(unresolved) {
          const groups = new Map()
          for (const finding of unresolved) {
            const file = typeof finding?.file === 'string' ? finding.file.trim() : ''
            let group = groups.get(file)
            if (group === undefined) {
              group = { file, count: 0, line: undefined }
              groups.set(file, group)
            }
            group.count += 1
            if (group.line === undefined && typeof finding?.line === 'number' && Number.isFinite(finding.line)) {
              group.line = finding.line
            }
          }
          return [...groups.values()].sort((a, b) => {
            if ((a.file === '') !== (b.file === '')) return a.file === '' ? 1 : -1
            if (b.count !== a.count) return b.count - a.count
            return a.file < b.file ? -1 : a.file > b.file ? 1 : 0
          })
        }

        /**
         * The quality gate: current state, the next step (UI-06), per-directory
         * or per-file summary (additive `gate.dirs`, absent on old snapshots),
         * facts and the unresolved findings.
         */
        function GateSection({ gate, repoPolicy, latestReview, onReview, inputActions, onAction }) {
          // Keep view and fold state in one slot: the test hooks shim positions
          // updates by hook order, so the component must not grow a new slot.
          const [storedSummary, setSummaryState] = useState({ view: 'dirs', open: false })
          const summary = storedSummary ?? { view: 'dirs', open: false }
          // A different gate state or epoch starts with the summary folded.
          useEffect(() => {
            setSummaryState(previous => previous?.open ? { ...previous, open: false } : previous)
          }, [gate?.epoch, gate?.state])
          if (gate === undefined || gate === null) return null
          const view = summary.view === 'file' ? 'file' : 'dirs'
          const summaryOpen = summary.open === true
          const switchView = (nextView) => {
            setSummaryState(previous => previous.view === nextView && previous.open
              ? previous
              : { view: nextView, open: true })
          }
          const policyLine = repoPolicyLine(repoPolicy, t)
          const state = typeof gate.state === 'string' ? gate.state : 'dirty'
          const unresolved = Array.isArray(gate.unresolved) ? gate.unresolved : []
          const acceptedReason = state === 'accepted' && typeof gate.accepted?.reason === 'string'
            && gate.accepted.reason.length > 0
            ? gate.accepted.reason
            : undefined
          const facts = []
          if (typeof gate.rounds === 'number' && gate.rounds > 0) {
            facts.push(`${gate.rounds}/${typeof gate.maxRounds === 'number' ? gate.maxRounds : '?'} ${t('orchGateRounds')}`)
          }
          if (typeof gate.reviewing === 'number' && gate.reviewing > 0) facts.push(t('orchGateReviewing'))
          if (typeof gate.dirty === 'number' && gate.dirty > 0) facts.push(`${gate.dirty} ${t('orchGateDirtyDirs')}`)
          if (gate.requireReview === true) facts.push(t('orchGateRequire'))
          if (gate.requireReview === false) facts.push(t('orchGateNoRequire'))
          const next = gateNextStep(gate, latestReview, key => t(key))
          const dirs = Array.isArray(gate.dirs) ? gate.dirs : []
          const fileGroups = groupUnresolvedByFile(unresolved)
          // Old snapshots without gate.dirs still get file grouping from their
          // unresolved findings instead of an empty directory list.
          const activeView = view === 'dirs' && dirs.length === 0 && fileGroups.length > 0 ? 'file' : view
          const showSummary = dirs.length > 0 || fileGroups.length > 0
          const summaryCount = activeView === 'file' ? fileGroups.length : dirs.length
          const summaryLabel = activeView === 'file' ? t('orchGateFiles') : t('orchGateDirs')
          const summaryList = activeView === 'file'
            ? h('div', { className: 'agy-orch-gate-file-list', key: 'list' }, fileGroups.length === 0
                ? h('div', { className: 'agy-orch-sub', key: 'empty' }, t('orchGateFilesEmpty'))
                : fileGroups.map((group, index) => {
                    const fileless = group.file.length === 0
                    const openable = !fileless && canOpenFindingFile(group)
                    const fileLabel = fileless ? t('orchGateNoFile') : middleEllipsis(group.file, 36)
                    return h('div', {
                      className: 'agy-orch-gate-file',
                      'data-fileless': fileless ? 'true' : undefined,
                      key: `${fileless ? 'nofile' : group.file}-${index}`,
                    }, [
                      openable
                        ? h('button', {
                            type: 'button',
                            className: 'agy-orch-link agy-orch-gate-file-path agy-orch-gate-file-open',
                            key: 'path',
                            title: `${t('orchOpenFile')} · ${group.file}`,
                            onClick: () => openFindingFile(group),
                          }, fileLabel)
                        : h('span', { className: 'agy-orch-gate-file-path', key: 'path', title: fileless ? undefined : group.file }, fileLabel),
                      h('span', { className: 'agy-orch-gate-file-meta', key: 'meta' }, `${group.count} ${t('orchGateFileIssues')}`),
                    ])
                  }))
            : h('div', { className: 'agy-orch-gate-dir-list', key: 'list' }, dirs.map((entry, index) => {
                const dirState = typeof entry?.state === 'string' ? entry.state : 'clean'
                const dirRounds = typeof entry?.rounds === 'number' && entry.rounds > 0
                  ? `${entry.rounds} ${t('orchGateRounds')}`
                  : undefined
                const dirUnresolved = typeof entry?.unresolved === 'number' && entry.unresolved > 0
                  ? `${entry.unresolved} ${t('orchGateUnresolved')}`
                  : undefined
                const dirPath = String(entry?.dir ?? '')
                return h('div', {
                  className: 'agy-orch-gate-dir',
                  'data-state': dirState,
                  key: `${entry?.dir ?? 'dir'}-${index}`,
                }, [
                  h('span', { className: 'agy-orch-gate-dir-state', key: 'state' }, gateStateLabel(dirState)),
                  h('span', { className: 'agy-orch-gate-dir-path', key: 'path', title: dirPath }, middleEllipsis(dirPath, 36)),
                  dirRounds === undefined && dirUnresolved === undefined
                    ? null
                    : h('span', { className: 'agy-orch-gate-dir-meta', key: 'meta' }, [dirRounds, dirUnresolved].filter(Boolean).join(' · ')),
                ])
              }))
          return h('div', { className: 'agy-orch-gate', 'data-state': state }, [
            h('div', { className: 'agy-orch-gate-head', key: 'head' }, [
              h('span', { className: 'agy-orch-gate-state', key: 'state' }, gateStateLabel(state)),
              ...facts.map((fact, index) => h('span', { className: 'agy-orch-fact', key: `f${index}` }, fact)),
              gate.derived === true ? h('span', { className: 'agy-orch-derived', key: 'derived' }, t('orchDerived')) : null,
            ]),
            next === undefined
              ? null
              : h('div', { className: 'agy-orch-gate-next', key: 'next' }, [
                  h('span', { className: 'agy-orch-gate-next-title', key: 'title' }, `${t('orchGateNextTitle')}: ${next.title}`),
                  next.advice === undefined
                    ? null
                    : h('span', { className: 'agy-orch-gate-next-advice', key: 'advice' }, next.advice),
                ]),
            showSummary
              ? h('div', { className: 'agy-orch-gate-dirs', key: 'dirs' }, [
                  h('div', { className: 'agy-orch-gate-viewrow', key: 'viewrow' }, [
                    h('div', {
                      className: 'agy-orch-gate-viewtabs',
                      key: 'tabs',
                      role: 'group',
                      'aria-label': t('orchGateViewLabel'),
                    }, [
                      h('button', {
                        type: 'button',
                        className: 'agy-orch-gate-viewtab',
                        key: 'by-dir',
                        'data-view': 'dirs',
                        'aria-pressed': activeView === 'dirs' ? 'true' : 'false',
                        disabled: dirs.length === 0,
                        onClick: () => switchView('dirs'),
                      }, `${t('orchGateByDir')} (${dirs.length})`),
                      h('button', {
                        type: 'button',
                        className: 'agy-orch-gate-viewtab',
                        key: 'by-file',
                        'data-view': 'file',
                        'aria-pressed': activeView === 'file' ? 'true' : 'false',
                        onClick: () => switchView('file'),
                      }, `${t('orchGateByFile')} (${fileGroups.length})`),
                    ]),
                    h('button', {
                      type: 'button',
                      className: 'agy-orch-link agy-orch-gate-dirs-toggle',
                      key: 'toggle',
                      'aria-expanded': summaryOpen === true ? 'true' : 'false',
                      onClick: () => setSummaryState(previous => ({ ...previous, open: !previous.open })),
                    }, h('span', { key: 'label' }, `${summaryLabel} (${summaryCount})`),
                      h(AgyIcon, { name: 'chevron', size: 12, className: summaryOpen === true ? 'agy-chev-open' : undefined })),
                  ]),
                  summaryOpen === true ? summaryList : null,
                ])
              : null,
            // Where the gate's rules came from. A downgraded policy is a gate
            // fact: the review ran without the project's own red lines.
            policyLine === undefined
              ? null
              : h('div', { className: 'agy-orch-repo-policy', 'data-status': policyLine.status, key: 'repo-policy' }, [
                  h('span', { className: 'agy-orch-repo-policy-text', key: 'text' }, policyLine.text),
                  policyLine.warning === undefined
                    ? null
                    : h('span', { className: 'agy-orch-repo-policy-warn', key: 'warn' }, policyLine.warning),
                ]),
            acceptedReason === undefined
              ? null
              : h('div', { className: 'agy-orch-sub', key: 'accepted' }, `${t('orchGateAccepted')}: ${acceptedReason}`),
            unresolved.length === 0
              ? h('div', { className: 'agy-orch-sub', key: 'settled' }, t('orchGateSettled'))
              : typeof onReview === 'function'
                // With a review section in the same panel, the gate links to it
                // instead of rendering the same findings twice.
                ? h('div', { className: 'agy-orch-gate-unresolved', key: 'unresolved' }, [
                    h('span', { className: 'agy-orch-sub', key: 'count' }, `${t('orchGateUnresolved')} (${unresolved.length})`),
                    h('button', {
                      type: 'button',
                      className: 'agy-orch-link agy-orch-gate-review-link',
                      key: 'review-link',
                      onClick: onReview,
                    }, t('orchGateViewReview')),
                  ])
                // A durable gate can survive a restart with no review history;
                // without a review section the gate must still show its blockers.
                : h('div', { key: 'unresolved' }, [
                    h('div', { className: 'agy-orch-sub', key: 'title' }, `${t('orchGateUnresolved')} (${unresolved.length})`),
                    ...unresolved.map((finding, index) => h(FindingRow, { key: `u${index}`, finding, inputActions, onAction })),
                  ]),
          ])
        }

        /**
         * The panel's manual controls.
         *
         * Deliberately not a tool: interrupting a run, dropping the agy
         * conversation and ruling on a stalled gate are user decisions, and DSH
         * must never be able to make them on the user's behalf. Every button here
         * posts one action; the Host route calls the planner runtime directly.
         */
        function GateControls({ gate, live, conversation, pendingPreflight, onAction, busy, error, sessionId }) {
          const [reason, setReason] = useState('')
          const [confirming, setConfirming] = useState(false)
          const [confirmResetAction, setConfirmResetAction] = useState(undefined)
          // Leaving the stalled state must never leave a stale confirmation armed.
          useEffect(() => {
            if (gate?.state !== 'stalled') {
              setConfirming(false)
              setConfirmResetAction(current => (current === 'reset-rounds' ? undefined : current))
            }
          }, [gate?.state])
          // A reason and an armed confirmation belong to the task and the gate
          // epoch they were typed for; never carry them into another session or
          // a later change that reopened the gate (review round 1).
          useEffect(() => {
            setReason('')
            setConfirming(false)
            setConfirmResetAction(undefined)
          }, [sessionId, gate?.epoch])
          // A conversation reset confirmation belongs to a visible conversation.
          useEffect(() => {
            if (conversation?.turns === undefined) {
              setConfirmResetAction(current => (current === 'reset-conversation' ? undefined : current))
            }
          }, [conversation?.turns])
          if (typeof onAction !== 'function') return null
          const fire = (action, extra) => {
            const pending = onAction(action, extra)
            if (pending !== null && pending !== undefined && typeof pending.catch === 'function') pending.catch(() => {})
          }
          const running = live?.status === 'running'
          const stalled = gate?.state === 'stalled'
          const turns = typeof conversation?.turns === 'number' ? conversation.turns : undefined
          const maxTurns = typeof conversation?.maxTurns === 'number' ? conversation.maxTurns : undefined
          const hasConversation = turns !== undefined
          const hasPendingPreflight = typeof pendingPreflight?.command === 'string' && pendingPreflight.command.length > 0
          if (!running && !stalled && !hasConversation && !hasPendingPreflight) return null
          const disabled = busy === true
          const reasonText = typeof reason === 'string' ? reason.trim() : ''
          const canAccept = !disabled && reasonText.length > 0
          const control = (key, label, action, extra) => h('button', {
            type: 'button',
            className: 'agy-orch-control',
            key,
            disabled,
            onClick: () => fire(action, extra),
          }, label)
          const confirmableControl = (key, label, action) => h('button', {
            type: 'button',
            className: 'agy-orch-control',
            key,
            disabled,
            'aria-expanded': confirmResetAction === action ? 'true' : 'false',
            onClick: () => {
              if (disabled) return
              // First click only arms the inline confirmation; a second path
              // through the confirmation bar actually posts the action.
              if (confirmResetAction !== action) {
                setConfirming(false)
                setConfirmResetAction(action)
              }
            },
          }, label)
          const resetConfirmText = confirmResetAction === 'reset-conversation'
            ? t('orchResetConversationConfirm')
            : confirmResetAction === 'reset-rounds'
              ? t('orchResetRoundsConfirm')
              : undefined
          return h('div', { className: 'agy-orch-controls' }, [
            hasPendingPreflight
              ? h('div', { className: 'agy-orch-preflight-pending', key: 'pending-preflight' }, [
                  h('span', { className: 'agy-orch-sub agy-orch-preflight-title', key: 'title' }, t('orchPreflightPending')),
                  h('code', { className: 'agy-orch-preflight-command', key: 'command' }, pendingPreflight.command),
                  h('span', { className: 'agy-orch-sub', key: 'hint' }, t('orchPreflightPendingHint')),
                  control('confirm-preflight', t('orchPreflightConfirm'), 'confirm-preflight'),
                ])
              : null,
            hasConversation
              ? h('span', { className: 'agy-orch-fact', key: 'conv' },
                  `${t('orchConversation')} ${formatCount(turns)}/${formatCount(maxTurns)}`)
              : null,
            hasConversation ? confirmableControl('reset-conv', t('orchResetConversation'), 'reset-conversation') : null,
            running ? control('interrupt', t('orchInterrupt'), 'interrupt') : null,
            stalled
              ? h('input', {
                  className: 'agy-orch-reason',
                  key: 'reason',
                  value: typeof reason === 'string' ? reason : '',
                  maxLength: 300,
                  placeholder: t('orchAcceptReason'),
                  'aria-label': t('orchAcceptReason'),
                  onChange: (event) => {
                    setReason(String(event?.target?.value ?? ''))
                    setConfirming(false)
                  },
                })
              : null,
            stalled && reasonText.length === 0
              ? h('span', { className: 'agy-orch-sub', key: 'reason-hint' }, t('orchAcceptReasonRequired'))
              : null,
            stalled
              ? h('button', {
                  type: 'button',
                  // UI-06: accepting is the dangerous control — danger variant,
                  // a required reason and a second confirmation click.
                  className: 'agy-orch-control agy-orch-control-danger',
                  key: 'accept',
                  disabled: !canAccept,
                  title: reasonText.length === 0 ? t('orchAcceptReasonRequired') : undefined,
                  onClick: () => {
                    if (!canAccept) return
                    if (confirming !== true) {
                      setConfirmResetAction(undefined)
                      setConfirming(true)
                      return
                    }
                    setConfirming(false)
                    fire('accept-stalled', { reason: reasonText })
                  },
                }, confirming === true ? t('orchAcceptConfirm') : t('orchAcceptStalled'))
              : null,
            stalled && confirming === true
              ? h('button', {
                  type: 'button',
                  className: 'agy-orch-control',
                  key: 'cancel-accept',
                  disabled,
                  onClick: () => setConfirming(false),
                }, t('orchCancel'))
              : null,
            stalled && confirming === true
              ? h('span', { className: 'agy-orch-sub', key: 'confirm-hint' }, t('orchAcceptConfirmHint'))
              : null,
            stalled ? confirmableControl('reset-rounds', t('orchResetRounds'), 'reset-rounds') : null,
            resetConfirmText === undefined
              ? null
              : h('div', { className: 'agy-orch-confirm', role: 'group', 'aria-label': t('orchConfirmReset'), key: 'reset-confirm' }, [
                  h('span', { className: 'agy-orch-sub agy-orch-confirm-text', key: 'text', role: 'alert' }, resetConfirmText),
                  h('button', {
                    type: 'button',
                    className: 'agy-orch-control agy-orch-control-danger',
                    key: 'confirm',
                    disabled,
                    'data-confirm-action': confirmResetAction,
                    onClick: () => {
                      if (disabled) return
                      const action = confirmResetAction
                      setConfirmResetAction(undefined)
                      if (action === 'reset-conversation' || action === 'reset-rounds') fire(action)
                    },
                  }, t('orchConfirmReset')),
                  h('button', {
                    type: 'button',
                    className: 'agy-orch-control',
                    key: 'cancel',
                    disabled,
                    onClick: () => setConfirmResetAction(undefined),
                  }, t('orchCancel')),
                ]),
            busy === true ? h('span', { className: 'agy-orch-sub', key: 'busy', role: 'status' }, t('orchBusy')) : null,
            typeof error === 'string' && error.length > 0
              ? h('span', { className: 'agy-orch-control-error', key: 'error', role: 'alert' }, `${t('orchControlFailed')}: ${error}`)
              : null,
          ])
        }

        /**
         * The newest review, with findings grouped by severity, an evolution
         * filter and a verdict-coloured timeline of earlier rounds (UI-07).
         * Filtering and switching rounds are local state only — no requests.
         */
        function ReviewSection({ history, selected, onSelect, sessionId, plan, inputActions, onAction }) {
          const [filter, setFilter] = useState('all')
          const [severity, setSeverity] = useState('all')
          const [query, setQuery] = useState('')
          const { copied: copiedAll, markCopied: markAllCopied, reset: resetCopiedAll } = useCopyFeedback()
          const { copied: copiedFixPrompt, markCopied: markFixPromptCopied, reset: resetFixPromptCopied } = useCopyFeedback()
          const { copied: reportCopied, markCopied: markReportCopied, reset: resetReportCopied } = useCopyFeedback()
          const list = Array.isArray(history) ? history : []
          const index = typeof selected === 'number' ? selected : list.length - 1
          // A filter belongs to the round it was chosen in: switching rounds or
          // sessions resets it, so an earlier round without evolution tags can
          // never be hidden behind a filter bar that is not rendered (review round 1).
          useEffect(() => {
            setFilter('all')
            setSeverity('all')
            setQuery('')
            resetCopiedAll()
            resetFixPromptCopied()
            resetReportCopied()
          }, [index, sessionId])
          const active = list[index]
          const findings = Array.isArray(active?.findings) ? active.findings : []
          const resolvedList = Array.isArray(active?.resolvedFindings) ? active.resolvedFindings : []
          const withdrawnList = Array.isArray(active?.withdrawnFindings) ? active.withdrawnFindings : []
          const acceptanceList = Array.isArray(active?.acceptance) ? active.acceptance : []
          const planAcceptance = Array.isArray(plan?.acceptance) ? plan.acceptance : []
          const sourceKey = active === undefined || active === null
            ? ''
            : findings.map(finding => findingClipboardText(finding)).join('\n') + '|' + resolvedList.length
          // UI-24: a copied state belongs to the exact filter/source it was
          // copied from; any change clears it immediately instead of showing a
          // stale "copied" label for different results.
          useEffect(() => {
            resetCopiedAll()
            resetFixPromptCopied()
            resetReportCopied()
          }, [filter, severity, query, index, sessionId, sourceKey])
          if (active === undefined || active === null) return null
          const severityOrder = ['blocker', 'major', 'minor', 'nit']
          const severityOf = (finding) => (
            typeof finding?.severity === 'string' && severityOrder.includes(finding.severity)
              ? finding.severity
              : 'major'
          )
          const meta = [
            formatReviewCycleLabel(active, key => t(key)),
            typeof active.adaptive?.reason === 'string'
              ? `${t('reviewAdaptive')} · ${active.adaptive.reason}`
              : undefined,
            typeof active.model === 'string' ? active.model : undefined,
            typeof active.ms === 'number' ? duration(active.ms) : undefined,
            typeof active.scope === 'string' ? scopeLabel(active.scope, key => t(key)) : undefined,
          ].filter(Boolean)
          const newCount = findings.filter(finding => finding?.evolution === 'new').length
          const persistedCount = findings.filter(finding => finding?.evolution === 'persisted').length
          const hasEvolution = newCount + persistedCount > 0
          // Without evolution tags there is no filter bar to clear a stale
          // selection, so the guard falls back to "all" as well.
          const activeFilter = hasEvolution && (filter === 'new' || filter === 'persisted') ? filter : 'all'
          const evolutionVisible = activeFilter === 'all' ? findings : findings.filter(finding => finding?.evolution === activeFilter)
          // Severity and free-text search compose with the evolution filter.
          // Keeping them separate from `agy-orch-filter-chip` leaves the
          // evolution bar's existing keyboard/ARIA contract untouched.
          const severityCounts = {}
          for (const finding of evolutionVisible) {
            const sev = severityOf(finding)
            severityCounts[sev] = (severityCounts[sev] ?? 0) + 1
          }
          const presentSeverities = severityOrder.filter(sev => (severityCounts[sev] ?? 0) > 0)
          const activeSeverity = severity === 'all' || presentSeverities.includes(severity) ? severity : 'all'
          const queryText = typeof query === 'string' ? query.trim().toLowerCase() : ''
          const visible = evolutionVisible
            .filter(finding => activeSeverity === 'all' || severityOf(finding) === activeSeverity)
            .filter(finding => {
              if (queryText.length === 0) return true
              const haystack = [finding?.problem, finding?.file, finding?.line, finding?.fix, finding?.severity]
                .filter(value => value !== undefined && value !== null)
                .join(' ')
                .toLowerCase()
              return haystack.includes(queryText)
            })
          const filtering = activeFilter !== 'all' || activeSeverity !== 'all' || queryText.length > 0
          const groups = groupFindingsBySeverity(visible)
          const filters = [
            { id: 'all', label: t('orchFilterAll'), count: findings.length },
            { id: 'new', label: t('orchFindingNew'), count: newCount },
            { id: 'persisted', label: t('orchFindingPersisted'), count: persistedCount },
          ]
          const clearFindingFilters = () => {
            setFilter('all')
            setSeverity('all')
            setQuery('')
          }
          const copyVisibleFindings = () => {
            const clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function' || visible.length === 0) return
            const payload = visible.map(finding => findingClipboardText(finding)).filter(Boolean).join('\n\n')
            if (payload.length === 0) return
            void Promise.resolve(clipboard.writeText(payload)).then(
              () => markAllCopied(),
              () => {},
            )
          }
          const copyFixPrompt = () => {
            const clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function' || visible.length === 0) return
            const payload = fixPromptMarkdown(visible, key => t(key))
            if (payload.length === 0) return
            void Promise.resolve(clipboard.writeText(payload)).then(
              () => markFixPromptCopied(),
              () => {},
            )
          }
          const reviewRecordMeta = typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {}
          const copyReportMarkdown = () => {
            const clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
            const payload = formatReviewReportMarkdown(buildReviewReport(active, reviewRecordMeta), t)
            void Promise.resolve(clipboard.writeText(payload)).then(
              () => markReportCopied(),
              () => {},
            )
          }
          const exportReportJson = () => {
            const report = buildReviewReport(active, reviewRecordMeta)
            const suffix = report.round === undefined ? '' : `-round-${report.round}`
            triggerJsonDownload(`agy-review-${typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : 'report'}${suffix}.json`, formatReviewReportJson(report))
          }
          const preflightText = typeof active.preflight?.summary === 'string' && active.preflight.summary.length > 0
            ? active.preflight.summary
            : (typeof active.preflight?.command === 'string' && active.preflight.command.length > 0
                ? `✓ ${active.preflight.command}${typeof active.preflight.ms === 'number' ? ` · ${duration(active.preflight.ms)}` : ''}`
                : undefined)
          return h('div', { className: 'agy-orch-review' }, [
            h('div', { className: 'agy-orch-review-head', key: 'head' }, [
              typeof active.profile === 'string' && active.profile.length > 0
                ? h('span', {
                    className: 'agy-orch-profile-badge',
                    key: 'profile',
                    'data-profile': active.profile,
                  }, reviewProfileLabel(active.profile))
                : null,
              verdictChip(active),
              ...meta.map((part, metaIndex) => h('span', { className: 'agy-orch-meta', key: `m${metaIndex}` }, part)),
              active.derived === true ? h('span', { className: 'agy-orch-derived', key: 'derived' }, t('orchDerived')) : null,
            ]),
            h('div', { className: 'agy-orch-review-reportrow', key: 'report' }, [
              h('button', {
                type: 'button',
                className: 'agy-orch-copy agy-orch-review-export agy-orch-review-export-md',
                key: 'export-md',
                title: t('orchExportMarkdown'),
                onClick: copyReportMarkdown,
              }, reportCopied === true ? t('orchCopied') : t('orchExportMarkdown')),
              h('button', {
                type: 'button',
                className: 'agy-orch-copy agy-orch-review-export agy-orch-review-export-json',
                key: 'export-json',
                title: t('orchExportJson'),
                onClick: exportReportJson,
              }, t('orchExportJson')),
            ]),
            typeof active.summary === 'string' && active.summary.length > 0
              ? h('div', { className: 'agy-orch-review-summary', key: 'summary' }, active.summary)
              : null,
            preflightText === undefined
              ? null
              : h('div', { className: 'agy-orch-sub agy-orch-preflight', key: 'preflight' }, preflightText),
            typeof active.redactedCount === 'number' && active.redactedCount > 0
              ? h('div', { className: 'agy-orch-sub agy-orch-redaction', key: 'redaction' },
                  fillTemplate(t('orchRedactedNotice'), { count: formatCount(active.redactedCount) }))
              : null,
            acceptanceList.length === 0
              ? null
              : h('div', { className: 'agy-orch-acceptance', key: 'acceptance' }, [
                  h('div', { className: 'agy-orch-acceptance-head', key: 'head' },
                    fillTemplate(t('orchAcceptanceSummary'), {
                      met: acceptanceList.filter(item => item?.status === 'met').length,
                      total: acceptanceList.length,
                    })),
                  ...acceptanceList.map((item, itemIndex) => {
                    const status = item?.status === 'met' || item?.status === 'unmet' || item?.status === 'uncovered'
                      ? item.status
                      : 'uncovered'
                    const labelKey = status === 'met'
                      ? 'orchAcceptanceMet'
                      : status === 'unmet' ? 'orchAcceptanceUnmet' : 'orchAcceptanceUncovered'
                    const snapshotCriterion = planAcceptance.find(entry => entry?.id !== undefined && entry.id === item?.id)
                    const criterion = typeof item?.criterion === 'string' && item.criterion.length > 0
                      ? item.criterion
                      : (typeof snapshotCriterion?.criterion === 'string' ? snapshotCriterion.criterion : undefined)
                    return h('div', {
                      className: 'agy-orch-acceptance-item',
                      key: `acceptance-${typeof item?.id === 'string' ? item.id : itemIndex}`,
                      'data-status': status,
                    }, [
                      h('span', { className: 'agy-orch-acceptance-status', key: 'status' }, t(labelKey)),
                      item?.id === undefined || item?.id === null
                        ? null
                        : h('span', { className: 'agy-orch-acceptance-id', key: 'id' }, String(item.id)),
                      criterion === undefined || criterion.length === 0
                        ? null
                        : h('span', { className: 'agy-orch-acceptance-text', key: 'text' }, criterion),
                    ])
                  }),
                ]),
            withdrawnList.length === 0
              ? null
              : h('div', { className: 'agy-orch-withdrawn', key: 'withdrawn' }, [
                  h('div', { className: 'agy-orch-withdrawn-head', key: 'head' },
                    `${t('orchWithdrawn')} (${withdrawnList.length})`),
                  ...withdrawnList.map((withdrawn, withdrawnIndex) => {
                    const location = typeof withdrawn?.file === 'string' && withdrawn.file.length > 0
                      ? `${withdrawn.file}${typeof withdrawn.line === 'number' ? `:${withdrawn.line}` : ''}`
                      : undefined
                    return h('div', {
                      className: 'agy-orch-withdrawn-item',
                      key: `withdrawn-${typeof withdrawn?.findingId === 'string' ? withdrawn.findingId : withdrawnIndex}`,
                    }, [
                      location === undefined
                        ? null
                        : h('span', { className: 'agy-orch-withdrawn-loc', key: 'loc' }, location),
                      h('span', { className: 'agy-orch-withdrawn-problem', key: 'problem' },
                        typeof withdrawn?.problem === 'string' ? withdrawn.problem : ''),
                      typeof withdrawn?.reason === 'string' && withdrawn.reason.length > 0
                        ? h('span', { className: 'agy-orch-withdrawn-reason', key: 'reason' },
                            fillTemplate(t('orchWithdrawnReason'), { reason: withdrawn.reason }))
                        : null,
                    ])
                  }),
                ]),
            findings.length === 0
              ? null
              : h('div', { key: 'findings' }, [
                  h('div', { className: 'agy-orch-review-tools', key: 'tools' }, [
                    h('div', { className: 'agy-orch-review-searchrow', key: 'search' }, [
                      h('span', { className: 'agy-orch-review-searchwrap', key: 'searchwrap' }, [
                        h('span', { className: 'agy-orch-review-search-icon', key: 'icon', 'aria-hidden': 'true' },
                          h(AgyIcon, { name: 'search', size: 13 })),
                        h('input', {
                          key: 'input',
                          type: 'search',
                          className: 'agy-orch-review-search',
                          value: query,
                          placeholder: t('orchSearchFindings'),
                          'aria-label': t('orchSearchFindings'),
                          onChange: (event) => setQuery(String(event?.target?.value ?? '')),
                        }),
                        typeof query === 'string' && query.length > 0
                          ? h('button', {
                              key: 'clear',
                              type: 'button',
                              className: 'agy-orch-review-search-clear',
                              'aria-label': t('orchSearchClear'),
                              title: t('orchSearchClear'),
                              onClick: () => setQuery(''),
                            }, h(AgyIcon, { name: 'close', size: 12 }))
                          : null,
                      ]),
                      h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-orch-review-copyall',
                        disabled: visible.length === 0,
                        title: t('orchCopyAllFindings'),
                        onClick: copyVisibleFindings,
                      }, copiedAll === true ? t('orchAllCopied') : t('orchCopyAllFindings')),
                      h('button', {
                        type: 'button',
                        className: 'agy-orch-copy agy-orch-review-copyfix',
                        disabled: visible.length === 0,
                        title: t('orchCopyFixPrompt'),
                        onClick: copyFixPrompt,
                      }, copiedFixPrompt === true ? t('orchFixPromptCopied') : t('orchCopyFixPrompt')),
                    ]),
                    hasEvolution || presentSeverities.length > 1
                      ? h('div', { className: 'agy-orch-filterbar', key: 'filterbar' }, [
                          hasEvolution
                            ? h('div', { className: 'agy-orch-filters', key: 'filters' }, filters.map(chip => h('button', {
                                key: chip.id,
                                type: 'button',
                                className: 'agy-orch-filter-chip',
                                'data-filter': chip.id,
                                'aria-pressed': activeFilter === chip.id ? 'true' : 'false',
                                onClick: () => setFilter(chip.id),
                              }, `${chip.label} ${chip.count}`)))
                            : null,
                          presentSeverities.length > 1
                            ? h('div', { className: 'agy-orch-sev-filters', key: 'severity', role: 'group', 'aria-label': t('orchAllSeverities') }, [
                                h('button', {
                                  key: 'all',
                                  type: 'button',
                                  className: 'agy-orch-sev-filter',
                                  'data-severity': 'all',
                                  'aria-pressed': activeSeverity === 'all' ? 'true' : 'false',
                                  onClick: () => setSeverity('all'),
                                }, `${t('orchAllSeverities')} ${evolutionVisible.length}`),
                                ...presentSeverities.map(sev => h('button', {
                                  key: sev,
                                  type: 'button',
                                  className: 'agy-orch-sev-filter',
                                  'data-severity': sev,
                                  'aria-pressed': activeSeverity === sev ? 'true' : 'false',
                                  onClick: () => setSeverity(sev),
                                }, `${severityLabel(sev, key => t(key))} ${severityCounts[sev]}`)),
                              ])
                            : null,
                        ])
                      : null,
                    filtering
                      ? h('div', { className: 'agy-orch-review-resultrow', key: 'result' }, [
                          h('span', { className: 'agy-orch-review-result' },
                            fillTemplate(t('orchReviewShowing'), { visible: visible.length, total: findings.length })),
                          h('button', {
                            type: 'button',
                            className: 'agy-orch-link agy-orch-review-clear',
                            onClick: clearFindingFilters,
                          }, t('orchSearchClear')),
                        ])
                      : null,
                  ]),
                  visible.length === 0
                    ? h('div', { className: 'agy-orch-sub', key: 'no-match' }, t('orchNoMatchingFindings'))
                    : h('div', { className: 'agy-orch-findings', key: 'groups' }, groups.map(group => h('div', {
                        key: group.severity,
                        className: 'agy-orch-finding-group',
                        'data-sev': group.severity,
                      }, [
                        h('div', { className: 'agy-orch-finding-group-title', key: 'title' },
                          `${severityLabel(group.severity, key => t(key))} ${group.items.length}`),
                        ...group.items.map((finding, findingIndex) => h(FindingRow, {
                          key: `f-${group.severity}-${findingIndex}`,
                          finding,
                          inputActions,
                          onAction,
                        })),
                      ]))),
                ]),
            resolvedList.length > 0
              ? h('details', { className: 'agy-orch-resolved', key: 'resolved' }, [
                  h('summary', { className: 'agy-orch-resolved-summary', key: 'summary' }, [
                    h('span', { className: 'agy-orch-resolved-chev', key: 'chev', 'aria-hidden': 'true' },
                      h(AgyIcon, { name: 'chevron', size: 12 })),
                    h('span', { className: 'agy-orch-resolved-check', key: 'check', 'aria-hidden': 'true' },
                      h(AgyIcon, { name: 'check', size: 12 })),
                    h('span', { className: 'agy-orch-resolved-title', key: 'title' },
                      `${t('orchResolved')} (${resolvedList.length})`),
                  ]),
                  h('div', { className: 'agy-orch-resolved-body', key: 'body' },
                    ...resolvedList.map((finding, resolvedIndex) => h(FindingRow, {
                      key: `r${resolvedIndex}`,
                      finding,
                      resolved: true,
                      inputActions,
                      onAction,
                    }))),
                ])
              : null,
            list.length > 1
              ? h('div', { className: 'agy-orch-trail agy-orch-timeline', key: 'trail', role: 'group', 'aria-label': t('orchTimelineLabel') },
                  list.map((entry, trailIndex) => {
                    const verdict = entry?.verdict === 'stale'
                      ? 'stale'
                      : entry?.verdict === 'fail'
                        ? 'fail'
                        : entry?.partial === true
                          ? 'partial'
                          : (entry?.notes === true ? 'notes' : 'pass')
                    const verdictText = verdict === 'fail'
                      ? t('orchReviewFail')
                      : verdict === 'stale'
                        ? t('orchReviewStale')
                        : verdict === 'partial'
                          ? t('orchReviewPartial')
                          : (verdict === 'notes' ? t('orchReviewNotes') : t('orchReviewPass'))
                    return h('button', {
                      key: `t${trailIndex}`,
                      type: 'button',
                      className: 'agy-orch-timeline-chip',
                      'data-active': trailIndex === index ? 'true' : 'false',
                      'data-verdict': verdict,
                      'aria-pressed': trailIndex === index ? 'true' : 'false',
                      title: [formatReviewCycleLabel(entry, key => t(key)), entry?.summary].filter(Boolean).join(' '),
                      onClick: () => onSelect(trailIndex),
                    }, [
                      h('span', { className: 'agy-orch-timeline-dot', key: 'dot', 'aria-hidden': true }),
                      h('span', { className: 'agy-orch-timeline-label', key: 'label' }, formatReviewCycleLabel(entry, key => t(key), true)),
                      h('span', { className: 'agy-orch-timeline-verdict', key: 'verdict' }, verdictText),
                    ])
                  }))
              : null,
          ])
        }

        /**
         * Local false-positive ledger (REV-03): totals, repeat suggestions and
         * an inline-confirmed adopt action that writes a repo rubric rule.
         */
        function FalsePositivesSection({ falsePositives, sessionId, onAction }) {
          const [state, setState] = useState({ armed: undefined, busy: false, result: undefined, error: undefined })
          useEffect(() => {
            setState({ armed: undefined, busy: false, result: undefined, error: undefined })
          }, [sessionId])
          const current = state ?? { armed: undefined, busy: false, result: undefined, error: undefined }
          if (falsePositives === undefined || falsePositives === null || typeof falsePositives !== 'object') return null
          const total = typeof falsePositives.total === 'number' && Number.isFinite(falsePositives.total)
            ? falsePositives.total
            : 0
          const items = Array.isArray(falsePositives.items) ? falsePositives.items : []
          const suggestions = Array.isArray(falsePositives.suggestions)
            ? falsePositives.suggestions.filter(item => item !== null && typeof item === 'object' && typeof item.count === 'number' && item.count >= 2)
            : []
          if (total <= 0 && items.length === 0 && suggestions.length === 0) return null
          const adopt = async (suggestion) => {
            if (current.busy || typeof onAction !== 'function') return
            setState(prev => ({ ...prev, busy: true, result: undefined, error: undefined }))
            try {
              await onAction('adopt-rubric', { key: suggestion?.key, confirm: true })
              setState({ armed: undefined, busy: false, result: t('orchFpWritten'), error: undefined })
            } catch (error) {
              setState(prev => ({
                ...prev,
                armed: undefined,
                busy: false,
                error: `${t('orchFpWriteFailed')}: ${String(error?.message ?? error)}`,
              }))
            }
          }
          return h('div', { className: 'agy-orch-false-positives', 'data-total': total }, [
            h('div', { className: 'agy-orch-fp-head', key: 'head' },
              fillTemplate(t('orchFalsePositiveTotal'), { count: total })),
            suggestions.length === 0
              ? null
              : h('div', { className: 'agy-orch-fp-suggestions', key: 'suggestions' }, suggestions.map((suggestion, suggestionIndex) => {
                  const key = typeof suggestion.key === 'string' && suggestion.key.length > 0
                    ? suggestion.key
                    : `suggestion-${suggestionIndex}`
                  const armed = current.armed === key
                  const rubric = typeof suggestion.rubric === 'string' && suggestion.rubric.length > 0
                    ? suggestion.rubric
                    : (typeof suggestion.problem === 'string' ? suggestion.problem : '')
                  return h('div', {
                    className: 'agy-orch-fp-suggestion',
                    key,
                    'data-key': suggestion.key,
                  }, [
                    typeof suggestion.problem === 'string' && suggestion.problem.length > 0
                      ? h('div', { className: 'agy-orch-fp-problem', key: 'problem' }, suggestion.problem)
                      : null,
                    h('div', { className: 'agy-orch-fp-rubric', key: 'rubric' }, rubric),
                    typeof onAction !== 'function'
                      ? null
                      : armed
                        ? h('div', { className: 'agy-orch-fp-confirm', key: 'confirm' }, [
                            h('span', { className: 'agy-orch-fp-confirm-text', key: 'text' }, t('orchFpConfirm')),
                            h('div', { className: 'agy-orch-fp-confirm-actions', key: 'actions' }, [
                              h('button', {
                                type: 'button',
                                className: 'agy-orch-copy agy-orch-fp-cancel',
                                key: 'cancel',
                                disabled: current.busy === true,
                                onClick: () => setState(prev => ({ ...prev, armed: undefined })),
                              }, t('orchCancel')),
                              h('button', {
                                type: 'button',
                                className: 'agy-orch-copy agy-orch-fp-confirm-action',
                                key: 'confirm',
                                disabled: current.busy === true,
                                onClick: () => { void adopt(suggestion) },
                              }, t('orchFpConfirmAction')),
                            ]),
                          ])
                        : h('button', {
                            type: 'button',
                            className: 'agy-orch-copy agy-orch-fp-adopt',
                            key: 'adopt',
                            disabled: current.busy === true,
                            onClick: () => setState(prev => ({ ...prev, armed: key, result: undefined, error: undefined })),
                          }, t('orchFpAdopt')),
                  ])
                })),
            current.result === undefined
              ? null
              : h('div', { className: 'agy-orch-fp-result', key: 'result', role: 'status' }, current.result),
            current.error === undefined
              ? null
              : h('div', { className: 'agy-orch-control-error', key: 'error', role: 'alert' }, current.error),
          ])
        }

        /** One checklist entry the executor is working through. */
        function TodoRow({ todo }) {
          const state = todo?.status === 'completed'
            ? 'completed'
            : todo?.status === 'in_progress'
              ? 'in_progress'
              : 'pending'
          const title = state === 'completed' ? t('orchTodoDone') : state === 'in_progress' ? t('orchTodoActive') : t('orchTodoPending')
          return h('div', { className: 'agy-orch-todo', 'data-state': state }, [
            h('span', { className: 'agy-orch-todo-glyph', key: 'glyph', title }, state === 'completed' ? '✓' : state === 'in_progress' ? '◐' : '○'),
            h('span', { className: 'agy-orch-todo-text', key: 'text' }, String(todo?.content ?? '')),
          ])
        }

        /** agy's plan, with the decision trail when there is more than one version. */
        function PlanBlock({ plan, history, sessionId, onAction }) {
          const [open, setOpen] = useState(false)
          const [selected, setSelected] = useState(undefined)
          const [syncState, setSyncState] = useState({ busy: false, done: false, error: undefined })
          const sync = syncState ?? { busy: false, done: false, error: undefined }
          const list = Array.isArray(history) && history.length > 0 ? history : (plan === undefined ? [] : [plan])
          // A reused panel must not keep the previous task's selected plan version.
          useEffect(() => { setSelected(undefined) }, [sessionId])
          const planHistoryKey = `${typeof plan?.version === 'number' ? plan.version : ''}:${Array.isArray(history) ? history.length : 0}`
          useEffect(() => {
            setSyncState({ busy: false, done: false, error: undefined })
          }, [sessionId, planHistoryKey])
          if (list.length === 0) return null
          const index = Math.min(
            Math.max(0, typeof selected === 'number' ? selected : list.length - 1),
            list.length - 1,
          )
          const active = list[index] ?? plan
          const text = typeof active?.text === 'string' ? active.text : ''
          const steps = Array.isArray(active?.steps) ? active.steps : []
          const acceptance = Array.isArray(active?.acceptance) ? active.acceptance : []
          const risks = Array.isArray(active?.risks) ? active.risks : []
          if (text.length === 0 && steps.length === 0 && acceptance.length === 0 && risks.length === 0) return null
          const lines = text.split(/\r?\n/)
          const expandable = lines.length > 8 || text.length > 600
          const meta = [
            typeof active?.version === 'number' ? `v${active.version}` : undefined,
            typeof active?.model === 'string' ? active.model : undefined,
            active?.derived === true ? t('orchDerived') : undefined,
          ].filter(Boolean)
          const syncPlanTodos = async () => {
            if (sync.busy || typeof onAction !== 'function') return
            setSyncState(prev => ({ ...prev, busy: true, error: undefined }))
            try {
              await onAction('sync-plan-todos')
              setSyncState({ busy: false, done: true, error: undefined })
            } catch (error) {
              setSyncState({ busy: false, done: false, error: `${t('orchControlFailed')}: ${String(error?.message ?? error)}` })
            }
          }
          return h('div', { className: 'agy-orch-plan', 'data-open': open }, [
            list.length > 1
              ? h('div', { className: 'agy-orch-plan-trail', key: 'trail' }, list.map((entry, trailIndex) => h('button', {
                  key: `v${trailIndex}`,
                  type: 'button',
                  className: 'agy-orch-trail-chip',
                  'data-active': trailIndex === index,
                  title: typeof entry?.version === 'number' ? `v${entry.version}` : undefined,
                  onClick: () => setSelected(trailIndex),
                }, `v${typeof entry?.version === 'number' ? entry.version : trailIndex + 1}`)))
              : null,
            meta.length === 0 ? null : h('div', { className: 'agy-orch-plan-meta', key: 'meta' }, meta.join(' · ')),
            text.length === 0
              ? null
              : h(MarkdownDocument, {
                  key: 'text',
                  text,
                  t,
                  contentClassName: 'agy-orch-plan-text',
                  openFile: findHostFileOpener(ctx) === undefined ? undefined : (file, line) => openFindingFile({ file, line }),
                  openTitle: t('orchOpenFile'),
                }),
            steps.length === 0
              ? null
              : h('div', { className: 'agy-orch-plan-steps', key: 'steps' }, [
                  h('div', { className: 'agy-orch-plan-block-title', key: 'title' }, t('orchPlanSteps')),
                  ...steps.map((step, stepIndex) => h('div', {
                    className: 'agy-orch-plan-step',
                    key: `step-${typeof step?.id === 'string' ? step.id : stepIndex}`,
                  }, [
                    step?.id === undefined || step?.id === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-step-id', key: 'id' }, String(step.id)),
                    step?.title === undefined || step?.title === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-step-title', key: 'step-title' }, String(step.title)),
                    typeof step?.detail === 'string' && step.detail.length > 0
                      ? h('span', { className: 'agy-orch-plan-step-detail', key: 'detail' }, step.detail)
                      : null,
                  ])),
                ]),
            acceptance.length === 0
              ? null
              : h('div', { className: 'agy-orch-plan-acceptance', key: 'acceptance' }, [
                  h('div', { className: 'agy-orch-plan-block-title', key: 'title' }, t('orchPlanAcceptance')),
                  ...acceptance.map((item, itemIndex) => h('div', {
                    className: 'agy-orch-plan-acceptance-item',
                    key: `plan-acceptance-${typeof item?.id === 'string' ? item.id : itemIndex}`,
                  }, [
                    item?.id === undefined || item?.id === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-acceptance-id', key: 'id' }, String(item.id)),
                    item?.criterion === undefined || item?.criterion === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-acceptance-text', key: 'criterion' }, String(item.criterion)),
                  ])),
                ]),
            risks.length === 0
              ? null
              : h('div', { className: 'agy-orch-plan-risks', key: 'risks' }, [
                  h('div', { className: 'agy-orch-plan-block-title', key: 'title' }, t('orchPlanRisks')),
                  ...risks.map((risk, riskIndex) => h('div', {
                    className: 'agy-orch-plan-risk',
                    key: `risk-${riskIndex}`,
                  }, [
                    risk?.text === undefined || risk?.text === null
                      ? null
                      : h('span', { className: 'agy-orch-plan-risk-text', key: 'text' }, String(risk.text)),
                    typeof risk?.mitigation === 'string' && risk.mitigation.length > 0
                      ? h('span', { className: 'agy-orch-plan-risk-mitigation', key: 'mitigation' }, risk.mitigation)
                      : null,
                  ])),
                ]),
            steps.length > 0 && typeof onAction === 'function'
              ? h('button', {
                  type: 'button',
                  className: 'agy-orch-copy agy-orch-sync-todos',
                  key: 'sync-todos',
                  disabled: sync.busy === true,
                  onClick: () => { void syncPlanTodos() },
                }, sync.done === true ? t('orchSyncedTodos') : t('orchSyncTodos'))
              : null,
            sync.error === undefined
              ? null
              : h('div', { className: 'agy-orch-control-error', key: 'sync-error', role: 'alert' }, sync.error),
            expandable
              ? h('button', {
                  type: 'button',
                  className: 'agy-orch-link',
                  key: 'toggle',
                  onClick: () => setOpen(value => !value),
                }, open ? t('orchPlanCollapse') : t('orchPlanExpand'))
              : null,
          ])
        }

        /**
         * Checklist progress plus the agy plan, with the full plan and its
         * version trail folded into a native details block (v1.2.3). The
         * conclusion tab stays about the current outcome; the evidence remains
         * one click away and is still in the DOM for the existing tests.
         */
        const DAG_NODE_GLYPHS = {
          pending: '○',
          running: '◌',
          reviewing: '◐',
          completed: '✓',
          review_failed: '✗',
          failed: '✗',
          blocked: '⊘',
          cancelled: '–',
        }

        /** Wrapper without hooks so existing panels keep their hook order when no DAG exists. */
        function DagView({ dag, onAction }) {
          if (dag === undefined || dag === null || !Array.isArray(dag.nodes) || dag.nodes.length === 0) return null
          return h(DagViewBody, { dag, onAction })
        }

        /** Plan-driven DAG view: step → subagent → segmented review, plus integration review. */
        function DagViewBody({ dag, onAction }) {
          const [rawState, setState] = useState({ busy: false, error: undefined })
          const state = rawState ?? { busy: false, error: undefined }
          const status = typeof dag.status === 'string' ? dag.status : 'ready'
          const running = status === 'running' || status === 'reviewing'
          const summary = dag.summary !== null && typeof dag.summary === 'object' ? dag.summary : {}
          const nodesById = new Map(dag.nodes.map(node => [node.id, node]))
          const layers = Array.isArray(dag.layers) && dag.layers.length > 0
            ? dag.layers.map(layer => (Array.isArray(layer) ? layer : []).map(id => nodesById.get(id)).filter(Boolean))
            : dag.nodes.reduce((rows, node) => {
                const layer = Number.isInteger(node.layer) && node.layer >= 0 ? node.layer : 0
                while (rows.length <= layer) rows.push([])
                rows[layer].push(node)
                return rows
              }, [])
          const statusKey = status === 'running' ? 'orchDagRunning' : status === 'reviewing' ? 'orchDagReviewing' : status === 'completed' ? 'orchDagCompleted' : status === 'failed' ? 'orchDagFailed' : status === 'cancelled' ? 'orchDagCancelled' : 'orchDagReady'
          const nodeStatusKey = (value) => ({
            pending: 'orchDagNodePending', running: 'orchDagNodeRunning', reviewing: 'orchDagNodeReviewing',
            completed: 'orchDagNodeCompleted', review_failed: 'orchDagNodeReviewFailed', failed: 'orchDagNodeFailed',
            blocked: 'orchDagNodeBlocked', cancelled: 'orchDagNodeCancelled',
          }[value] ?? 'orchDagNodePending')
          const start = async () => {
            if (state.busy || running || typeof onAction !== 'function') return
            setState({ busy: true, error: undefined })
            try {
              await onAction('start-dag')
            } catch (error) {
              setState({ busy: false, error: String(error?.message ?? error) })
              return
            }
            setState({ busy: false, error: undefined })
          }
          const cost = dag.cost !== null && typeof dag.cost === 'object' ? dag.cost : undefined
          const reviewLine = (review, labelKey) => {
            if (review === undefined || review === null || typeof review !== 'object') return null
            const verdict = review.verdict === 'pass' ? t('orchDagPass') : t('orchDagFail')
            return h('div', { className: 'agy-orch-dag-review', 'data-verdict': review.verdict === 'pass' ? 'pass' : 'fail' }, [
              h('span', { className: 'agy-orch-dag-review-label', key: 'label' }, t(labelKey)),
              h('span', { className: 'agy-orch-dag-review-verdict', key: 'verdict' }, verdict),
              typeof review.summary === 'string' && review.summary.length > 0
                ? h('span', { className: 'agy-orch-dag-review-summary', key: 'summary' }, review.summary)
                : null,
            ])
          }
          return h('div', { className: 'agy-orch-dag', 'data-status': status }, [
            h('div', { className: 'agy-orch-dag-head', key: 'head' }, [
              h('div', { className: 'agy-orch-dag-title-row', key: 'title-row' }, [
                h('span', { className: 'agy-orch-dag-title', key: 'title' }, t('orchDagTitle')),
                h('span', { className: 'agy-orch-dag-status', key: 'status', 'data-status': status }, t(statusKey)),
                h('span', { className: 'agy-orch-dag-meta', key: 'meta' }, [
                  `${Number.isFinite(summary.completed) ? summary.completed : 0}/${Number.isFinite(summary.total) ? summary.total : dag.nodes.length}`,
                  Number.isFinite(dag.maxParallel) && dag.maxParallel > 1 ? ` · ${t('orchDagParallel')} ${dag.maxParallel}` : '',
                ].join('')),
              ]),
              h('div', { className: 'agy-orch-dag-actions', key: 'actions' }, [
                h('button', {
                  type: 'button',
                  className: 'agy-btn agy-btn-sm agy-orch-dag-start',
                  key: 'start',
                  disabled: running || state.busy || typeof onAction !== 'function',
                  onClick: () => { void start() },
                }, state.busy ? t('orchDagStarting') : (status === 'ready' ? t('orchDagStart') : t('orchDagRerun'))),
              ]),
            ]),
            h('div', { className: 'agy-orch-dag-hint', key: 'hint' }, t('orchDagHint')),
            cost === undefined
              ? null
              : h('div', { className: 'agy-orch-dag-cost', key: 'cost', 'data-budget': cost.withinBudget === true ? 'ok' : 'warn' }, [
                  h('span', { key: 'label' }, `${t('orchDagCost')}: ${Number.isFinite(cost.totalTokens) ? cost.totalTokens : 0} tok · ${Number.isFinite(cost.ratio) ? cost.ratio : 0}x`),
                  h('span', { key: 'limit' }, cost.withinBudget === true ? t('orchDagCostOk') : t('orchDagCostWarn')),
                ]),
            dag.error !== undefined && dag.error !== null
              ? h('div', { className: 'agy-orch-dag-error', key: 'error', role: 'alert' }, String(dag.error))
              : null,
            Array.isArray(dag.warnings) && dag.warnings.length > 0
              ? h('div', { className: 'agy-orch-dag-warnings', key: 'warnings' }, dag.warnings.map((warning, index) => h('div', { key: `w${index}` }, String(warning))))
              : null,
            h('div', { className: 'agy-orch-dag-layers', key: 'layers' }, layers.map((layer, layerIndex) => h('div', {
              className: 'agy-orch-dag-layer',
              key: `layer-${layerIndex}`,
            }, [
              h('div', { className: 'agy-orch-dag-layer-label', key: 'label' }, `${t('orchDagLayer')} ${layerIndex + 1}`),
              h('div', { className: 'agy-orch-dag-nodes', key: 'nodes' }, layer.map(node => h('div', {
                className: 'agy-orch-dag-node',
                key: node.id,
                'data-status': node.status,
              }, [
                h('div', { className: 'agy-orch-dag-node-head', key: 'head' }, [
                  h('span', { className: 'agy-orch-dag-node-glyph', key: 'glyph', 'aria-hidden': 'true' }, DAG_NODE_GLYPHS[node.status] ?? '○'),
                  h('span', { className: 'agy-orch-dag-node-id', key: 'id' }, String(node.id)),
                  h('span', { className: 'agy-orch-dag-node-title', key: 'title' }, String(node.title ?? '')),
                  h('span', { className: 'agy-orch-dag-node-status', key: 'status' }, t(nodeStatusKey(node.status))),
                ]),
                Array.isArray(node.dependsOn) && node.dependsOn.length > 0
                  ? h('div', { className: 'agy-orch-dag-node-meta', key: 'deps' }, `${t('orchDagDepends')}: ${node.dependsOn.join(', ')}`)
                  : null,
                Array.isArray(node.files) && node.files.length > 0
                  ? h('div', { className: 'agy-orch-dag-node-meta', key: 'files', title: node.files.join('\n') }, `${t('orchDagFiles')}: ${node.files.join(', ')}`)
                  : null,
                h('div', { className: 'agy-orch-dag-node-agent', key: 'agent' }, `${t('orchDagAgent')}: ${node.childName ?? node.childId ?? t('orchDagNoAgent')}`),
                reviewLine(node.review, 'orchDagSegmentReview'),
                typeof node.resultSummary === 'string' && node.resultSummary.length > 0
                  ? h('div', { className: 'agy-orch-dag-node-summary', key: 'summary' }, node.resultSummary)
                  : null,
                typeof node.error === 'string' && node.error.length > 0
                  ? h('div', { className: 'agy-orch-dag-node-error', key: 'error', role: 'alert' }, node.error)
                  : null,
              ]))),
            ]))),
            dag.integrationReview !== undefined && dag.integrationReview !== null
              ? h('div', { className: 'agy-orch-dag-integration', key: 'integration' }, [
                  h('div', { className: 'agy-orch-dag-block-title', key: 'title' }, t('orchDagIntegrationReview')),
                  reviewLine(dag.integrationReview, 'orchDagIntegrationReview'),
                ])
              : null,
            state.error === undefined
              ? null
              : h('div', { className: 'agy-orch-dag-error', key: 'action-error', role: 'alert' }, state.error),
          ])
        }

        function PlanProgress({ plan, history, todos, sessionId, planVisible, onAction, dag }) {
          const list = Array.isArray(todos) ? todos : []
          const done = list.filter(todo => todo?.status === 'completed').length
          const pct = list.length === 0 ? 0 : Math.round((done / list.length) * 100)
          const versions = Array.isArray(history) && history.length > 0 ? history : (plan === undefined || plan === null ? [] : [plan])
          const current = versions[versions.length - 1] ?? plan
          const versionText = typeof current?.version === 'number' ? ` v${current.version}` : ''
          return h('div', { className: 'agy-orch-plan-progress' }, [
            h(DagView, { key: 'dag', dag, onAction }),
            list.length === 0
              ? null
              : h('div', { className: 'agy-orch-todo-progress', key: 'progress' }, [
                  h('div', { className: 'agy-orch-todo-progress-head', key: 'head' }, [
                    h('span', { className: 'agy-orch-sub', key: 'label' }, `${t('orchTodoProgress')} ${done}/${list.length}`),
                    h('span', { className: 'agy-orch-plan-meta', key: 'pct' }, `${pct}%`),
                  ]),
                  h('div', {
                    className: 'agy-orch-progressbar',
                    key: 'bar',
                    role: 'progressbar',
                    'aria-label': t('orchTodoProgress'),
                    'aria-valuemin': 0,
                    'aria-valuemax': 100,
                    'aria-valuenow': pct,
                  }, h('span', { className: 'agy-orch-progressbar-fill', key: 'fill', style: { width: `${pct}%` } })),
                ]),
            list.length === 0
              ? null
              : h('div', { className: 'agy-orch-todos', key: 'todos' },
                  list.map((todo, todoIndex) => h(TodoRow, { key: `todo${todoIndex}`, todo }))),
            planVisible
              ? h('details', { className: 'agy-orch-plan-details', key: 'plan' }, [
                  h('summary', { className: 'agy-orch-plan-summary', key: 'summary' }, [
                    h('span', { className: 'agy-orch-plan-summary-chev', key: 'chev', 'aria-hidden': 'true' },
                      h(AgyIcon, { name: 'chevron', size: 12 })),
                    h('span', { className: 'agy-orch-plan-summary-title', key: 'title' }, `${t('orchPlan')}${versionText}`),
                  ]),
                  h('div', { className: 'agy-orch-plan-details-body', key: 'body' },
                    h(PlanBlock, { plan, history, sessionId, onAction })),
                ])
              : null,
          ])
        }

        /**
         * One agy call. Like StepRow, the summary stays on a single line with
         * an ellipsis and inline token usage. Only a failed call is interactive:
         * clicking or pressing Enter / Space reveals the CLI error underneath.
         */
        function CallRow({ call, ordinal }) {
          const [open, setOpen] = useState(false)
          const tier = call?.tier === 'plan' ? t('tierPlanBadge') : (call?.tier === 'consult' ? t('tierQuickBadge') : t('tierReviewBadge'))
          const modelFull = [call?.model, call?.effort].filter(Boolean).join(' · ')
          const model = middleEllipsis(modelFull, 32)
          const tokens = call?.tokens
          const tokenBits = formatTokenBits(tokens, key => t(key))
          const error = typeof call?.error === 'string' && call.error.length > 0 ? call.error : undefined
          const state = call?.state === 'error'
            ? 'error'
            : call?.state === 'running'
              ? 'running'
              : call?.state === 'canceled'
                ? 'canceled'
                : 'done'
          const indexLabel = Number.isFinite(ordinal) ? String(ordinal) : ''
          const stateGlyph = state === 'error' ? '✗' : state === 'running' ? '◌' : state === 'canceled' ? '–' : '✓'
          const clickable = error !== undefined
          const toggle = () => setOpen(value => !value)
          const metricsText = tokenBits.map(bit => bit.text).join(' · ')
          return h('div', { className: 'agy-orch-call', 'data-state': state, 'data-open': open === true ? 'true' : 'false', 'data-mode': call?.mode }, [
            h('div', {
              className: 'agy-orch-call-head',
              key: 'head',
              ...(clickable
                ? {
                    role: 'button',
                    tabIndex: 0,
                    'aria-expanded': open === true,
                    title: t('orchCallViewDetail'),
                    onClick: toggle,
                    onKeyDown: (event) => toggleOnKey(event, toggle),
                  }
                : {}),
            }, [
              indexLabel === '' ? null : h('span', { className: 'agy-orch-call-index', key: 'index' }, indexLabel),
              h('span', { className: 'agy-orch-call-tier', key: 'tier', 'data-tier': call?.tier ?? 'consult' }, tier),
              call?.downgraded === true
                ? h('span', { className: 'agy-orch-fact', key: 'downgraded', title: t('reviewAdaptive') }, `↓${call.route ?? 'consult'}`)
                : null,
              model.length === 0 ? null : h('span', { className: 'agy-orch-call-model', key: 'model', title: modelFull }, model),
              tokenBits.length === 0
                ? null
                : h('span', { className: 'agy-orch-call-metrics', key: 'metrics', title: metricsText },
                    tokenBits.map((bit, tokenIndex) => h('span', {
                      className: 'agy-orch-call-metric',
                      key: `k${tokenIndex}`,
                      ...(bit.cache === true ? { 'data-hit': bit.hit === true } : {}),
                    }, `${tokenIndex > 0 ? ' · ' : ''}${bit.text}`))),
              typeof call?.ms === 'number' ? h('span', { className: 'agy-orch-call-ms', key: 'ms' }, duration(call.ms)) : null,
              h('span', {
                className: 'agy-orch-call-state',
                key: 'state',
                'data-state': state,
                title: state === 'error' ? t('orchCallError') : state === 'running' ? t('orchLive') : state === 'canceled' ? t('orchStepCanceled') : t('orchStepDone'),
              }, stateGlyph),
            ]),
            clickable && open
              ? h('div', { className: 'agy-orch-call-detail', key: 'detail' },
                  h('pre', { className: 'agy-orch-call-error', key: 'error' }, error))
              : null,
          ])
        }

        /** The deliberate delegation budget, plus how many children run right now. */
        function BudgetSection({ budget }) {
          if (budget === undefined || budget === null) return null
          const facts = [
            budget.allow === false ? t('orchBudgetDeny') : t('orchBudgetAllow'),
            `${t('orchBudgetChildren')} ${formatCount(budget.maxChildren)}`,
            `${t('orchBudgetDepth')} ${formatCount(budget.maxDepth)}`,
          ]
          return h('div', { className: 'agy-orch-budget' }, [
            ...facts.map((fact, index) => h('span', { className: 'agy-orch-fact', key: `f${index}` }, fact)),
            typeof budget.liveChildren === 'number'
              ? h('span', { className: 'agy-orch-fact', key: 'live' }, `${t('orchBudgetLive')} ${budget.liveChildren}`)
              : null,
            h('span', {
              className: 'agy-orch-src',
              key: 'src',
              'data-src': budget.source ?? 'default',
            }, seatSourceLabel(budget.source)),
          ])
        }

        /**
         * One tool step of the newest turn. The row stays on a single line with
         * an ellipsis summary; clicking or pressing Enter / Space reveals the
         * full brief and error detail underneath.
         */
        function StepRow({ step, ordinal, now }) {
          const [open, setOpen] = useState(false)
          const state = step?.state === 'ACTIVE' || step?.state === 'ERROR' || step?.state === 'CANCELED'
            ? step.state
            : 'DONE'
          const endedAt = typeof step?.endedAt === 'number'
            ? step.endedAt
            : state === 'ACTIVE'
              ? now
              : undefined
          const ms = typeof step?.startedAt === 'number' && typeof endedAt === 'number'
            ? Math.max(0, endedAt - step.startedAt)
            : undefined
          const detail = typeof step?.detail === 'string' && step.detail.length > 0 ? step.detail : undefined
          const stateLabel = state === 'ACTIVE'
            ? t('orchStepActive')
            : state === 'ERROR'
              ? t('orchStepError')
              : state === 'CANCELED'
                ? t('orchStepCanceled')
                : t('orchStepDone')
          const seat = step?.seat === 'planner' ? 'planner' : 'executor'
          const toolLabel = String(step?.tool ?? '')
          const briefLabel = String(step?.brief ?? '')
          const indexLabel = Number.isFinite(ordinal) ? String(ordinal) : ''
          const summary = `${briefLabel}${detail === undefined ? '' : `${briefLabel ? ' · ' : ''}${detail}`}`
          const stateKey = state === 'ERROR' ? 'error' : state === 'ACTIVE' ? 'running' : state === 'CANCELED' ? 'canceled' : 'done'
          const stateGlyph = stateKey === 'error' ? '✗' : stateKey === 'running' ? '◌' : stateKey === 'canceled' ? '–' : '✓'
          const toggle = () => setOpen(value => !value)
          const detailChildren = []
          if (toolLabel.length > 0) detailChildren.push(h('div', { className: 'agy-orch-step-detail-tool', key: 'tool' }, toolLabel))
          if (briefLabel.length > 0) detailChildren.push(h('div', { className: 'agy-orch-step-detail-brief', key: 'brief' }, briefLabel))
          if (detail !== undefined) detailChildren.push(h('div', { className: 'agy-orch-step-detail-error', key: 'error' }, detail))
          return h('div', {
            className: 'agy-orch-step-item',
            'data-seat': seat,
            'data-state': state,
            'data-open': open === true ? 'true' : 'false',
          }, [
            h('div', {
              className: 'agy-orch-step',
              key: 'row',
              role: 'button',
              tabIndex: 0,
              'aria-expanded': open === true,
              title: t('orchStepViewDetail'),
              'data-seat': seat,
              'data-state': state,
              onClick: toggle,
              onKeyDown: (event) => toggleOnKey(event, toggle),
            }, [
              indexLabel === '' ? null : h('span', { className: 'agy-orch-step-index', key: 'index' }, indexLabel),
              h('span', { className: 'agy-sr-only', key: 'state' }, stateLabel),
              h('span', {
                className: 'agy-orch-step-role',
                key: 'role',
                'data-role': seat,
              }, seat === 'planner' ? t('orchRolePlanner') : t('orchRoleExecutor')),
              h('span', { className: 'agy-orch-step-tool', key: 'tool', title: toolLabel }, toolLabel),
              h('span', { className: 'agy-orch-step-brief', key: 'brief', title: summary }, [
                briefLabel,
                detail === undefined
                  ? null
                  : h('span', { className: 'agy-orch-step-detail-inline', key: 'detail-inline' }, `${briefLabel ? ' · ' : ''}${detail}`),
              ]),
              ms === undefined
                ? null
                : h('span', { className: 'agy-orch-step-ms', key: 'ms', 'data-live': state === 'ACTIVE' }, duration(Math.max(1000, ms))),
              h('span', {
                className: 'agy-orch-step-state',
                key: 'glyph',
                'data-state': stateKey,
                'aria-hidden': 'true',
                title: stateLabel,
              }, stateGlyph),
            ]),
            open
              ? h('div', { className: 'agy-orch-step-detail', key: 'detail' }, detailChildren)
              : null,
          ])
        }

        /**
         * The panel body.
         *
         * Pure over one snapshot: no fetching, no session lookups. That keeps the
         * whole rendering testable from a fixture and keeps the polling hook the
         * only stateful part.
         */
        function OrchestrationPanelView({ snapshot, now, onOpenSettings, limits, reviewIndex, onAction, actionBusy, actionError, inputActions }) {
          const seats = Array.isArray(snapshot?.seats) ? snapshot.seats : []
          const steps = Array.isArray(snapshot?.steps) ? snapshot.steps : []
          const calls = Array.isArray(snapshot?.calls) ? snapshot.calls : []
          const history = Array.isArray(snapshot?.reviewHistory) && snapshot.reviewHistory.length > 0
            ? snapshot.reviewHistory
            : (snapshot?.review === undefined || snapshot?.review === null ? [] : [snapshot.review])
          const [activeTab, setActiveTab] = useState('conclusion')
          const [selectedRound, setSelectedRound] = useState(undefined)
          // UI-05: folded sections and the "show all" switches are local state;
          // the fold state persists client-side across panel re-opens.
          const [foldState, setFoldState] = useState(readOrchFold)
          const [showAllCalls, setShowAllCalls] = useState(false)
          const [showAllSteps, setShowAllSteps] = useState(false)
          const [processIssuesOnly, setProcessIssuesOnly] = useState(false)
          const [compactTop, setCompactTop] = useState(false)
          const { copied: summaryCopied, markCopied: markSummaryCopied, reset: resetSummaryCopied } = useCopyFeedback()
          const rootRef = useRef(undefined)
          const tabScrollRef = useRef(undefined)
          if (tabScrollRef.current === undefined) tabScrollRef.current = {}
          // A reused panel must not keep the previous task's tab, round selection
          // or expanded lists: they all belong to the task that was open.
          useEffect(() => {
            setActiveTab('conclusion')
            setSelectedRound(undefined)
            setShowAllCalls(false)
            setShowAllSteps(false)
            setProcessIssuesOnly(false)
            setCompactTop(false)
            resetSummaryCopied()
            tabScrollRef.current = {}
            if (rootRef.current !== undefined && rootRef.current !== null) rootRef.current.scrollTop = 0
          }, [snapshot?.sessionId])
          // A new turn replaces the step list: drop an expanded view from the
          // previous turn so no no-op "show less" control remains (review round 1).
          useEffect(() => {
            setShowAllCalls(false)
            setShowAllSteps(false)
          }, [snapshot?.turn])
          // Each top-level tab keeps its own scroll offset; polling re-renders
          // never touch it, and switching tabs restores where the reader was.
          useEffect(() => {
            const scroller = rootRef.current
            if (scroller === undefined || scroller === null) return
            scroller.scrollTop = tabScrollRef.current[activeTab] ?? 0
            setCompactTop((previous) => {
              const top = scroller.scrollTop ?? 0
              const next = previous ? top > 16 : top > 36
              return previous === next ? previous : next
            })
          }, [activeTab])
          const selectTab = (next) => {
            if (next === activeTab) return
            const scroller = rootRef.current
            if (scroller !== undefined && scroller !== null) tabScrollRef.current[activeTab] = scroller.scrollTop ?? 0
            setActiveTab(next)
          }
          const onTabKeyDown = (event, id) => {
            const key = event?.key
            if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return
            event.preventDefault?.()
            const at = ORCH_TAB_IDS.indexOf(id)
            const next = key === 'Home'
              ? ORCH_TAB_IDS[0]
              : key === 'End'
                ? ORCH_TAB_IDS[ORCH_TAB_IDS.length - 1]
                : ORCH_TAB_IDS[(at + (key === 'ArrowRight' ? 1 : -1) + ORCH_TAB_IDS.length) % ORCH_TAB_IDS.length]
            selectTab(next)
            if (typeof document !== 'undefined' && document !== null && typeof document.getElementById === 'function') {
              document.getElementById(`agy-orch-tab-${next}`)?.focus?.()
            }
          }
          const index = clampReviewIndex(
            typeof reviewIndex === 'number' ? reviewIndex : selectedRound,
            history.length,
          )
          const fold = foldState ?? {}
          const isOpen = id => fold[id] ?? true
          const toggleSection = (id) => {
            const next = { ...fold, [id]: !isOpen(id) }
            setFoldState(next)
            writeOrchFold(next)
          }
          const usage = snapshot?.usage
          const live = snapshot?.live?.status === 'running'
          const activityText = live ? formatActivity(snapshot?.live?.activity, key => t(key)) : ''
          const derived = snapshot?.derived
          const derivedAny = derived !== undefined && derived !== null
            && (derived.calls === true || derived.reviews === true || derived.plan === true || derived.gate === true)
          const empty = calls.length === 0 && history.length === 0
            && (snapshot?.plan === undefined || snapshot?.plan === null)
            && steps.length === 0
          const usageBits = usage === undefined || usage === null
            ? []
            : [
                `${formatCount(usage.calls)} ${t('orchCallsUnit')}`,
                ...formatTokenBits(usage, key => t(key)).map(bit => bit.text),
              ]
          const usageShort = usage === undefined || usage === null
            ? undefined
            : `${t('orchUsage')}: ${formatCount(usage.calls ?? 0)} ${t('orchCallsUnit')} · ${formatCount((usage.input ?? 0) + (usage.output ?? 0) + (usage.thinking ?? 0))} tokens`
          const inactiveHistory = snapshot?.active === false && snapshotHasHistory(snapshot)
          const latestReview = history.length > 0 ? history[history.length - 1] : undefined
          const gate = snapshot?.gate
          const gateState = typeof gate?.state === 'string' ? gate.state : undefined
          const gateUnresolved = Array.isArray(gate?.unresolved) ? gate.unresolved.length : 0
          const gateLine = gateSummaryLine(gate, key => t(key))
          // A single live-region string derived from the same snapshot: React only
          // mutates the text node when the state actually changes, so polling the
          // same answer does not make a screen reader repeat itself.
          const statusAnnouncement = [live ? t('orchLive') : t('orchIdle'), gateLine].filter(Boolean).join(' · ')
          // UI-05: long call / step lists show only the newest N by default;
          // running and failed entries always stay visible.
          const callItems = calls.map((call, callIndex) => ({
            call,
            index: callIndex,
            recent: callIndex >= calls.length - ORCH_RECENT_CALLS,
            always: call?.state === 'running' || call?.state === 'error',
          }))
          const stepItems = steps.map((step, stepIndex) => ({
            step,
            index: stepIndex,
            recent: stepIndex >= steps.length - ORCH_RECENT_STEPS,
            always: step?.state === 'ACTIVE' || step?.state === 'ERROR',
          }))
          const issueCallCount = callItems.filter(item => item.always).length
          const issueStepCount = stepItems.filter(item => item.always).length
          // The issues-only filter runs before the recent-N window, so "show
          // all" only counts entries the current filter can actually reveal.
          const callPool = processIssuesOnly === true ? callItems.filter(item => item.always) : callItems
          const visibleCalls = showAllCalls === true ? callPool : callPool.filter(item => item.recent || item.always)
          const hiddenCalls = callPool.length - visibleCalls.length
          const collapsibleCalls = callPool.some(item => !item.recent && !item.always)
          const stepPool = processIssuesOnly === true ? stepItems.filter(item => item.always) : stepItems
          const visibleSteps = showAllSteps === true ? stepPool : stepPool.filter(item => item.recent || item.always)
          const hiddenSteps = stepPool.length - visibleSteps.length
          const collapsibleSteps = stepPool.some(item => !item.recent && !item.always)
          const costGuardLine = snapshot?.costGuard?.exceeded === true
            ? `${t('costGuardWarn')}: ${[
                snapshot.costGuard.calls === undefined ? undefined : `${snapshot.costGuard.calls.used}/${snapshot.costGuard.calls.limit} calls`,
                snapshot.costGuard.tokens === undefined ? undefined : `${snapshot.costGuard.tokens.used}/${snapshot.costGuard.tokens.limit} tokens`,
              ].filter(Boolean).join(' · ')}`
            : undefined
          const planVisible = snapshot?.plan !== undefined && snapshot?.plan !== null
            && typeof snapshot?.plan?.text === 'string' && snapshot.plan.text.length > 0
          const dag = snapshot?.dag
          const dagVisible = dag !== undefined && dag !== null
          const todos = Array.isArray(snapshot?.todos) ? snapshot.todos : []
          const completedTodos = todos.filter(todo => todo?.status === 'completed').length
          const copySummary = () => {
            const clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : undefined
            if (clipboard === undefined || typeof clipboard.writeText !== 'function') return
            const summaryLines = [
              `${t('orchTab')} · ${hostModeLabel(snapshot?.preset)}${typeof snapshot?.turn === 'number' ? ` #${snapshot.turn}` : ''}`,
              [live ? t('orchLive') : t('orchIdle'), gateLine].filter(Boolean).join(' · '),
              ...(usageBits.length > 0 ? [`${t('orchUsage')}: ${usageBits.join(' · ')}`] : []),
              ...(todos.length > 0 ? [`${t('orchTodoProgress')} ${completedTodos}/${todos.length}`] : []),
              ...(latestReview === undefined ? [] : [
                `${t('orchReview')}: ${typeof latestReview.verdict === 'string' ? latestReview.verdict : '—'}`
                  + (typeof latestReview.summary === 'string' && latestReview.summary.length > 0 ? ` — ${latestReview.summary}` : ''),
              ]),
            ]
            void Promise.resolve(clipboard.writeText(summaryLines.join('\n'))).then(
              () => markSummaryCopied(),
              () => {},
            )
          }
          const summaryKey = JSON.stringify([
            snapshot?.sessionId,
            snapshot?.turn,
            live,
            gateLine,
            usageBits,
            completedTodos,
            todos.length,
            latestReview?.verdict,
            latestReview?.summary,
          ])
          // UI-24: a summary copy belongs to the snapshot it was copied from.
          useEffect(() => { resetSummaryCopied() }, [summaryKey])
          const focusReview = () => {
            if (!isOpen('review')) {
              const nextFold = { ...fold, review: true }
              setFoldState(nextFold)
              writeOrchFold(nextFold)
            }
            setSelectedRound(undefined)
            setActiveTab('conclusion')
            const jump = () => {
              const scroller = rootRef.current
              if (scroller === undefined || scroller === null || typeof scroller.querySelector !== 'function') return
              const target = scroller.querySelector('[data-sec="review"]')
              if (target === null || target === undefined) return
              const top = scroller.querySelector('.agy-orch-top')
              const stickyHeight = top !== null && top !== undefined && typeof top.getBoundingClientRect === 'function'
                ? top.getBoundingClientRect().height
                : 0
              const targetTop = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - stickyHeight
              scroller.scrollTop = Math.max(0, targetTop)
              setCompactTop((previous) => {
                const next = previous ? scroller.scrollTop > 16 : scroller.scrollTop > 36
                return previous === next ? previous : next
              })
            }
            jump()
            // If the review section was folded, wait one commit for its body
            // to exist before scrolling to the section header.
            if (typeof window !== 'undefined' && window !== null && typeof window.setTimeout === 'function') window.setTimeout(jump, 0)
          }

          const gateSection = gate === undefined || gate === null
            ? null
            : h(PanelSection, {
                key: 'gate',
                id: 'gate',
                title: t('orchGate'),
                count: gateUnresolved > 0 ? `${t('orchGateUnresolved')} ${gateUnresolved}` : undefined,
                open: isOpen('gate'),
                onToggle: toggleSection,
                children: [
                  h(GateSection, {
                    key: 'body',
                    gate,
                    repoPolicy: snapshot.repoPolicy,
                    latestReview,
                    onReview: history.length > 0 ? focusReview : undefined,
                    inputActions,
                    onAction,
                  }),
                  h(GateControls, {
                    key: 'controls',
                    gate,
                    live: snapshot.live,
                    conversation: snapshot.conversation,
                    pendingPreflight: snapshot.pendingPreflight,
                    onAction,
                    busy: actionBusy,
                    error: actionError,
                    sessionId: snapshot.sessionId,
                  }),
                ],
              })

          const reviewSection = history.length === 0
            ? null
            : h(PanelSection, {
                key: 'review',
                id: 'review',
                title: t('orchReview'),
                count: history.length,
                open: isOpen('review'),
                onToggle: toggleSection,
                children: [
                  h(ReviewSection, {
                    key: 'body',
                    history,
                    selected: index,
                    onSelect: setSelectedRound,
                    sessionId: snapshot.sessionId,
                    plan: snapshot.plan,
                    inputActions,
                    onAction,
                  }),
                ],
              })

          const planSection = !planVisible && todos.length === 0 && !dagVisible
            ? null
            : h(PanelSection, {
                key: 'plan',
                id: 'plan',
                title: t('orchPlanProgress'),
                count: todos.length > 0 ? `${completedTodos}/${todos.length}` : undefined,
                open: isOpen('plan'),
                onToggle: toggleSection,
                children: [
                  h(PlanProgress, {
                    key: 'body',
                    plan: snapshot.plan,
                    history: snapshot.planHistory,
                    todos,
                    sessionId: snapshot.sessionId,
                    planVisible,
                    dag,
                    onAction,
                  }),
                ],
              })

          const callsSection = empty
            ? null
            : h(PanelSection, {
                key: 'calls',
                id: 'calls',
                title: t('orchCalls'),
                count: calls.length,
                open: isOpen('calls'),
                onToggle: toggleSection,
                children: [
                  calls.length === 0
                    ? h('div', { className: 'agy-orch-sub', key: 'empty' }, t('orchNoCalls'))
                    : callPool.length === 0
                      ? h('div', { className: 'agy-orch-sub', key: 'no-issues' }, t('orchNoIssues'))
                      : h('div', { className: 'agy-orch-calls', key: 'rows' }, visibleCalls.map(item => h(CallRow, {
                          key: item.call?.id ?? `call${item.index}`,
                          call: item.call,
                          ordinal: item.index + 1,
                        }))),
                  collapsibleCalls
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-showall',
                        key: 'showall',
                        'aria-expanded': showAllCalls === true ? 'true' : 'false',
                        onClick: () => setShowAllCalls(value => value !== true),
                      }, showAllCalls === true ? t('orchShowLess') : `${t('orchShowAll')} (${hiddenCalls})`)
                    : null,
                ],
              })

          const stepsSection = empty
            ? null
            : h(PanelSection, {
                key: 'steps',
                id: 'steps',
                title: t('orchSteps'),
                count: steps.length,
                open: isOpen('steps'),
                onToggle: toggleSection,
                children: [
                  steps.length === 0
                    ? h('div', { className: 'agy-orch-sub', key: 'empty' }, t('orchNoSteps'))
                    : stepPool.length === 0
                      ? h('div', { className: 'agy-orch-sub', key: 'no-issues' }, t('orchNoIssues'))
                      : h('div', { className: 'agy-orch-steps', key: 'rows' }, visibleSteps.map(item => h(StepRow, {
                          key: item.step?.id ?? `step${item.index}`,
                          step: item.step,
                          ordinal: item.index + 1,
                          now,
                        }))),
                  collapsibleSteps
                    ? h('button', {
                        type: 'button',
                        className: 'agy-orch-showall',
                        key: 'showall',
                        'aria-expanded': showAllSteps === true ? 'true' : 'false',
                        onClick: () => setShowAllSteps(value => value !== true),
                      }, showAllSteps === true ? t('orchShowLess') : `${t('orchShowAll')} (${hiddenSteps})`)
                    : null,
                ],
              })

          const seatsSection = h(PanelSection, {
            key: 'seats',
            id: 'seats',
            title: t('orchSeats'),
            count: seats.length,
            hint: t('orchSeatsHint'),
            open: isOpen('seats'),
            onToggle: toggleSection,
            children: [
              h('div', { className: 'agy-orch-seats', key: 'rows' }, seats.map(seat => h(SeatRow, {
                key: seat?.tier ?? 'seat',
                seat,
                onOpen: (focusTier) => { if (typeof onOpenSettings === 'function') onOpenSettings(focusTier) },
              }))),
            ],
          })

          const budgetSection = h(PanelSection, {
            key: 'budget',
            id: 'budget',
            title: t('orchBudget'),
            open: isOpen('budget'),
            onToggle: toggleSection,
            children: [
              h(BudgetSection, { key: 'body', budget: snapshot?.budget }),
            ],
          })

          const tabDefs = [
            {
              id: 'conclusion',
              label: t('orchTabConclusion'),
              badge: gateUnresolved > 0 ? String(gateUnresolved) : undefined,
              badgeTone: gateState === 'fail' ? 'danger' : 'warning',
            },
            { id: 'process', label: t('orchTabProcess'), live },
            { id: 'config', label: t('orchTabConfig') },
          ]
          const tabPanelProps = id => ({
            key: `panel-${id}`,
            className: 'agy-orch-tabpanel',
            role: 'tabpanel',
            id: `agy-orch-panel-${id}`,
            'aria-labelledby': `agy-orch-tab-${id}`,
            hidden: activeTab !== id,
          })
          const emptyBlock = empty
            ? h('div', { className: 'agy-orch-empty', key: 'empty' }, [
                h('span', { className: 'agy-orch-empty-icon', key: 'icon', 'aria-hidden': 'true' },
                  h(AgyIcon, { name: 'spark', size: 20 })),
                h('div', { className: 'agy-orch-empty-copy', key: 'copy' }, [
                  h('div', { className: 'agy-orch-empty-title', key: 'title' }, t('orchEmpty')),
                  h('div', { className: 'agy-orch-sub', key: 'hint' }, t('orchEmptyHint')),
                ]),
              ])
            : null
          const falsePositivesSection = h(FalsePositivesSection, {
            key: 'false-positives',
            falsePositives: snapshot?.falsePositives,
            sessionId: snapshot?.sessionId,
            onAction,
          })
          const hasFalsePositives = snapshot?.falsePositives !== undefined && snapshot?.falsePositives !== null
          const conclusionHasMain = gateSection !== null || reviewSection !== null || hasFalsePositives
          const conclusionHasSide = planSection !== null
          const conclusionHasSections = conclusionHasMain || conclusionHasSide
          const processToolbar = calls.length === 0 && steps.length === 0
            ? null
            : h('div', { className: 'agy-orch-process-bar', role: 'group', 'aria-label': t('orchProcessFilter'), key: 'process-toolbar' }, [
                h('span', { className: 'agy-orch-process-label', key: 'label' }, t('orchProcessFilter')),
                h('div', { className: 'agy-orch-process-chips', key: 'chips' }, [
                  h('button', {
                    key: 'all',
                    type: 'button',
                    className: 'agy-orch-process-chip',
                    'data-filter': 'all',
                    'aria-pressed': processIssuesOnly !== true ? 'true' : 'false',
                    onClick: () => setProcessIssuesOnly(false),
                  }, t('orchProcessAll')),
                  h('button', {
                    key: 'issues',
                    type: 'button',
                    className: 'agy-orch-process-chip',
                    'data-filter': 'issues',
                    'aria-pressed': processIssuesOnly === true ? 'true' : 'false',
                    onClick: () => setProcessIssuesOnly(true),
                  }, `${t('orchProcessIssues')} ${issueCallCount + issueStepCount}`),
                ]),
              ])
          const configHero = typeof onOpenSettings === 'function'
            ? h('div', { className: 'agy-orch-config-hero', key: 'config-hero' }, [
                h('div', { className: 'agy-orch-config-hero-copy', key: 'copy' }, [
                  h('span', { className: 'agy-orch-config-hero-title', key: 'title' }, t('orchConfigHeroTitle')),
                  h('span', { className: 'agy-orch-config-hero-hint', key: 'hint' }, t('orchConfigHeroHint')),
                ]),
                h('button', {
                  type: 'button',
                  className: 'agy-btn agy-btn-sm agy-btn-primary agy-orch-config-edit',
                  key: 'edit',
                  onClick: () => onOpenSettings(),
                }, t('orchConfigEdit')),
              ])
            : null

          return h('div', {
            className: 'agy-orch',
            ref: rootRef,
            onScroll: (event) => {
              const top = event?.currentTarget?.scrollTop ?? event?.target?.scrollTop ?? rootRef.current?.scrollTop ?? 0
              setCompactTop((previous) => {
                const next = previous ? top > 16 : top > 36
                return previous === next ? previous : next
              })
            },
          }, [
            // Compact sticky top block (v1.2.3): title/run/gate in two lines,
            // then the three top-level tabs. Usage detail lives in 过程; the
            // short usage summary hides on narrow containers via CSS.
            h('div', {
              className: 'agy-orch-top',
              key: 'top',
              'data-compact': compactTop ? 'true' : 'false',
            }, [
              h('div', { className: 'agy-orch-summary', key: 'summary' }, [
                h(Eyebrow, { key: 'eyebrow', text: t('orchEyebrow') }),
                h('div', { className: 'agy-orch-head', key: 'head' }, [
                  h('span', { className: 'agy-orch-live', key: 'live', 'data-live': live, 'aria-hidden': true }),
                  h('span', { className: 'agy-orch-title', key: 'title' }, t('orchTab')),
                  h('span', { className: 'agy-orch-mode', key: 'mode' }, hostModeLabel(snapshot?.preset)),
                  typeof snapshot?.turn === 'number'
                    ? h('span', { className: 'agy-orch-meta', key: 'turn' }, `#${snapshot.turn}`)
                    : null,
                  derivedAny ? h('span', { className: 'agy-orch-derived', key: 'derived' }, t('orchDerived')) : null,
                ]),
                h('div', { className: 'agy-orch-summary-row', key: 'row' }, [
                  h('span', { className: 'agy-orch-summary-run', key: 'run', 'data-live': live }, live ? t('orchLive') : t('orchIdle')),
                  gateLine === undefined
                    ? null
                    : h('span', {
                        className: 'agy-orch-summary-gate',
                        key: 'gate',
                        'data-state': gateState ?? 'dirty',
                      }, gateLine),
                  usageShort === undefined
                    ? null
                    : h('span', { className: 'agy-orch-summary-usage', key: 'usage', title: usageBits.join(' · ') }, usageShort),
                ]),
                costGuardLine === undefined
                  ? null
                  : h('div', { className: 'agy-orch-control-error agy-orch-summary-cost', key: 'cost' }, costGuardLine),
              ]),
              h('div', {
                className: 'agy-orch-compactstatus',
                key: 'compact',
                'aria-hidden': compactTop ? undefined : 'true',
              }, [
                h('span', { className: 'agy-orch-live', key: 'live', 'data-live': live, 'aria-hidden': true }),
                h('span', {
                  className: 'agy-orch-summary-gate',
                  key: 'gate',
                  'data-state': gate === undefined || gate === null ? undefined : (gateState ?? 'dirty'),
                  title: gateLine,
                }, gate === undefined || gate === null ? t('pillGateNone') : gateStateLabel(gateState ?? 'dirty')),
              ]),
              h('div', { className: 'agy-orch-tabs', role: 'tablist', 'aria-label': t('orchTab'), key: 'tabs' },
                tabDefs.map(tab => h('button', {
                  key: tab.id,
                  type: 'button',
                  role: 'tab',
                  id: `agy-orch-tab-${tab.id}`,
                  className: 'agy-orch-tab',
                  'data-tab': tab.id,
                  'aria-selected': activeTab === tab.id ? 'true' : 'false',
                  'aria-controls': `agy-orch-panel-${tab.id}`,
                  tabIndex: activeTab === tab.id ? 0 : -1,
                  onClick: () => selectTab(tab.id),
                  onKeyDown: event => onTabKeyDown(event, tab.id),
                }, [
                  tab.live === true
                    ? h('span', { className: 'agy-orch-tab-live', key: 'live', 'aria-hidden': true })
                    : null,
                  h('span', { className: 'agy-orch-tab-label', key: 'label' }, tab.label),
                  tab.badge === undefined
                    ? null
                    : h('span', { className: 'agy-orch-tab-badge', key: 'badge', 'data-tone': tab.badgeTone ?? 'warning' }, tab.badge),
                ])),
              ),
            ]),
            h('span', { className: 'agy-sr-only', role: 'status', 'aria-live': 'polite', key: 'announce' }, statusAnnouncement),
            inactiveHistory
              ? h('div', { className: 'agy-orch-inactive-note', key: 'inactive' }, [
                  h('span', { key: 'text' }, t('orchInactiveHistory')),
                  typeof onOpenSettings === 'function'
                    ? h('button', {
                        type: 'button',
                        className: 'agy-btn agy-btn-sm agy-orch-inactive-open',
                        key: 'open',
                        onClick: () => onOpenSettings(),
                      }, t('orchInactiveEnable'))
                    : null,
                ])
              : null,
            h('div', tabPanelProps('conclusion'), [
              conclusionHasSections
                ? h('div', {
                    className: 'agy-orch-conclusion-grid',
                    'data-cols': conclusionHasMain && conclusionHasSide ? '2' : '1',
                    key: 'grid',
                  }, [
                    conclusionHasMain
                      ? h('div', { className: 'agy-orch-col-main', key: 'main' }, [gateSection, reviewSection, falsePositivesSection])
                      : null,
                    conclusionHasSide
                      ? h('div', { className: 'agy-orch-col-side', key: 'side' }, [planSection])
                      : null,
                  ])
                : null,
              emptyBlock,
            ]),
            h('div', tabPanelProps('process'), [
              usage === undefined || usage === null
                ? null
                : h('div', { className: 'agy-orch-usage-card', key: 'usage' }, [
                    h('span', { className: 'agy-orch-usage-title', key: 'title' }, t('orchUsage')),
                    ...usageBits.map((bit, bitIndex) => h('span', { className: 'agy-orch-usage-bit', key: `b${bitIndex}` }, bit)),
                    h(UsageBars, {
                      key: 'bars',
                      className: 'agy-orch-usage-bars',
                      context: 'process',
                      calls: typeof usage.calls === 'number' ? usage.calls : 0,
                      tokens: (typeof usage.input === 'number' ? usage.input : 0)
                        + (typeof usage.output === 'number' ? usage.output : 0)
                        + (typeof usage.thinking === 'number' ? usage.thinking : 0),
                      cachePct: (() => {
                        if (typeof usage.cacheHitPct === 'number' && Number.isFinite(usage.cacheHitPct)) return usage.cacheHitPct
                        const cached = typeof usage.cached === 'number' ? usage.cached : 0
                        const input = typeof usage.input === 'number' ? usage.input : 0
                        return input + cached > 0 ? Math.round((cached / (input + cached)) * 100) : 0
                      })(),
                      limits,
                      t,
                      tokenLabel: t('orchTokens'),
                    }),
                  ]),
              activityText.length === 0
                ? null
                : h('div', { className: 'agy-orch-activity', key: 'activity', 'data-live': 'true' }, [
                    h('span', { className: 'agy-orch-activity-dot', key: 'dot', 'aria-hidden': true }),
                    h('span', { className: 'agy-orch-activity-label', key: 'label' }, `${t('orchActivity')}:`),
                    h('span', { className: 'agy-orch-activity-text', key: 'text' }, activityText),
                  ]),
              processToolbar,
              callsSection,
              stepsSection,
              empty
                ? h('div', { className: 'agy-orch-empty agy-orch-empty-compact', key: 'empty' }, [
                    h('div', { className: 'agy-orch-empty-title', key: 'title' }, t('orchEmpty')),
                    h('div', { className: 'agy-orch-sub', key: 'hint' }, t('orchNoProcess')),
                  ])
                : null,
            ]),
            h('div', tabPanelProps('config'), [
              configHero,
              h('div', { className: 'agy-orch-config-grid', key: 'grid' }, [seatsSection, budgetSection]),
            ]),
            h('div', { className: 'agy-orch-foot', key: 'foot' }, [
              h('div', { className: 'agy-orch-foot-meta', key: 'session' },
                `${t('orchSession')} ${String(snapshot?.sessionId ?? '').replace(/^session-/, '').slice(0, 8)}`),
              h('button', {
                type: 'button',
                className: 'agy-btn agy-btn-sm agy-btn-ghost agy-orch-copy-summary',
                key: 'copy-summary',
                title: t('orchCopySummary'),
                onClick: copySummary,
              }, h(AgyIcon, { name: 'copy', size: 12 }), summaryCopied === true ? t('orchSummaryCopied') : t('orchCopySummary')),
            ]),
          ])
        }

        /**
         * One shared status view for the panel's empty / loading / error /
         * inactive / no-session / unavailable states (UI-09): icon, title, one
         * sentence of description, an optional action, and a stable
         * `data-state` hook. The loading variant renders skeleton bars instead
         * of a bare text line.
         */
        function StatusView({ state, icon, title, description, action, tone, loading }) {
          const skeleton = loading === true || state === 'loading'
          return h('div', {
            className: 'agy-orch-status agy-status',
            'data-state': state,
            'data-tone': tone ?? 'muted',
            role: state === 'error' ? 'alert' : 'status',
            'aria-busy': skeleton ? 'true' : undefined,
          },
            h('div', { className: 'agy-status-view' },
              h('span', { className: 'agy-status-icon', 'aria-hidden': true }, icon ?? '◇'),
              h('div', { className: 'agy-status-copy' },
                title ? h('div', { className: 'agy-status-title' }, title) : null,
                skeleton
                  ? h('div', { className: 'agy-skeleton', 'aria-hidden': true },
                    h('span', { className: 'agy-skeleton-bar' }),
                    h('span', { className: 'agy-skeleton-bar', 'data-span': '2' }),
                    h('span', { className: 'agy-skeleton-bar', 'data-span': '3' }),
                  )
                  : (description ? h('div', { className: 'agy-status-desc' }, description) : null),
                action ? h('div', { className: 'agy-status-actions' }, action) : null,
              ),
            ),
          )
        }

        /**
         * The tab body.
         *
         * The panel is an Antigravity collaboration surface: a session with
         * collaboration off and no history never polls, and a tab left behind
         * by such a switch closes itself instead of showing an empty task.
         * Activation is orthogonal to the host preset.
         */
        function OrchestrationPage({ store, sessionId, visible, tab, inputActions }) {
          // The config route is the cheapest way to know whether collaboration
          // is active; the snapshot carries the same answer after a round trip.
          const configState = useConfigState(sessionId, store)
          const [stopPolling, setStopPolling] = useState(false)
          // Activation is orthogonal to the host preset; the snapshot now
          // carries both `active` and whether any history exists. Only a
          // session with collaboration off AND no history is "not enabled".
          const data = useOrchestrationSnapshot(sessionId, visible && !stopPolling)
          const snapshot = data.current ? data.snapshot : undefined
          const snapshotInactive = data.loaded === true && data.current === true
            && snapshot !== null && snapshot !== undefined && snapshot.active === false
          // A stale cached snapshot may still say active:false while the
          // config store already knows collaboration was turned on. Never
          // auto-close against a known-active config state.
          const inactive = snapshotInactive && !snapshotHasHistory(snapshot) && configState?.active !== true
          const live = snapshot?.live?.status === 'running'
          const activeSteps = Array.isArray(snapshot?.steps) && snapshot.steps.some(step => step?.state === 'ACTIVE')
          const pollingFailed = data.loaded === true && data.current === true
            && data.unavailable === true && data.error === true
          const [now, setNow] = useState(() => Date.now())
          const [actionState, setActionState] = useState({ busy: false, error: undefined })
          const closedRef = useRef(false)

          const runAction = async (action, extra) => {
            if (typeof sessionId !== 'string' || sessionId.length === 0) return
            setActionState({ busy: true, error: undefined })
            try {
              await postOrchestrationAction(sessionId, action, extra ?? {})
              // Pull the fresh snapshot now instead of waiting out the poll: the
              // whole point of these buttons is immediate feedback.
              data.retry()
            } catch (error) {
              setActionState(prev => ({ ...prev, error: String(error?.message ?? error) }))
              // Callers that show their own inline result (adopt-rubric, sync-plan-todos)
              // must observe the rejection rather than reporting a false success.
              throw error
            } finally {
              setActionState(prev => ({ ...prev, busy: false }))
            }
          }

          useEffect(() => {
            // This component instance is reused when the sidebar switches to
            // another session. Without the reset, closing the panel once for a
            // non-agy session would suppress the automatic close for every
            // later one.
            closedRef.current = false
            // A control error belongs to the task it happened in; carrying it
            // into the next session reads as a fresh failure.
            setActionState({ busy: false, error: undefined })
            setStopPolling(false)
          }, [sessionId])

          // A tab that cannot close itself (or a delayed close) should stop
          // polling while the session has collaboration off and no history.
          useEffect(() => { setStopPolling(inactive) }, [inactive])
          // Turning collaboration back on updates the config store first;
          // resume the snapshot channel immediately instead of waiting.
          useEffect(() => {
            if (configState?.active === true) setStopPolling(false)
          }, [configState?.active])

          useEffect(() => {
            if (!live && !activeSteps) return () => {}
            if (typeof setInterval !== 'function') return () => {}
            const timer = setInterval(() => setNow(Date.now()), 1000)
            return () => clearInterval(timer)
          }, [live, activeSteps])

          // UI-09: tick the retry countdown only while the poll is in its error
          // state. The hub keeps its own backoff cadence; this interval only
          // re-renders the number and never issues a request.
          useEffect(() => {
            if (!pollingFailed) return () => {}
            if (typeof setInterval !== 'function') return () => {}
            setNow(Date.now())
            const timer = setInterval(() => setNow(Date.now()), 1000)
            return () => clearInterval(timer)
          }, [pollingFailed])

          useEffect(() => {
            if (!inactive) {
              closedRef.current = false
              return () => {}
            }
            if (closedRef.current) return () => {}
            closedRef.current = true
            const close = tab?.actions?.close
            if (typeof close === 'function') close()
            return () => {}
          }, [inactive, tab, sessionId])

          const retryAt = typeof data.retryAt === 'number' ? data.retryAt : undefined
          // `now` is only refreshed by effects; compare against the real clock
          // too so entering the error state (or a consecutive failed retry)
          // never paints a stale, inflated countdown for one frame.
          const retrySeconds = retryAt === undefined
            ? undefined
            : Math.max(0, Math.ceil((retryAt - Math.max(now, Date.now())) / 1000))
          const retryNow = (label) => h('button', {
            type: 'button',
            className: 'agy-btn',
            onClick: () => data.retry(),
          }, label)

          if (inactive) {
            return h(StatusView, {
              state: 'inactive',
              tone: 'muted',
              icon: '○',
              title: t('stateInactive'),
              description: t('orchInactiveMode'),
            })
          }
          if (typeof sessionId !== 'string' || sessionId.length === 0) {
            return h(StatusView, {
              state: 'no-session',
              tone: 'muted',
              icon: '◇',
              title: t('stateSessionMissing'),
              description: t('orchNoSession'),
            })
          }
          if (!data.loaded || !data.current) {
            return h(StatusView, {
              state: 'loading',
              tone: 'muted',
              icon: '◌',
              title: t('stateLoading'),
              loading: true,
            })
          }
          if (data.unavailable) {
            if (pollingFailed) {
              return h(StatusView, {
                state: 'error',
                tone: 'danger',
                icon: '⚠',
                title: t('stateError'),
                description: t('stateErrorHint'),
                action: [
                  retrySeconds === undefined
                    ? null
                    : h('span', { key: 'count', className: 'agy-status-count', 'aria-live': 'off' },
                      fillTemplate(t('stateRetryingIn'), { seconds: retrySeconds })),
                  h('span', { key: 'retry' }, retryNow(t('stateRetryNow'))),
                ],
              })
            }
            return h(StatusView, {
              state: 'unavailable',
              tone: 'warn',
              icon: '⚠',
              title: t('stateUnavailable'),
              description: t('orchUnavailable'),
              action: retryNow(t('orchRetry')),
            })
          }
          if (snapshot === null || snapshot === undefined) {
            return h(StatusView, {
              state: 'empty',
              tone: 'muted',
              icon: '◇',
              title: t('stateEmpty'),
              description: t('orchEmptyHint'),
            })
          }
          const hostId = `orchestration:${sessionId}`
          return h(React.Fragment, null,
            h(OrchestrationPanelView, {
              snapshot,
              now,
              onOpenSettings: (focusTier) => store.openDialog(sessionId, hostId, focusTier),
              limits: configState?.defaults?.guardrails,
              onAction: runAction,
              actionBusy: actionState?.busy === true,
              actionError: typeof actionState?.error === 'string' ? actionState.error : undefined,
              inputActions,
            }),
            h(QuickConfigDialogHost, { hostId, t }),
          )
        }

        /** The tab chip: a glyph plus the panel's name, matching the other agy surfaces. */
        function OrchestrationTabTitle() {
          return h('span', { className: 'agy-orch-tab-chip' },
            h('span', { className: 'agy-orch-glyph', key: 'glyph', 'aria-hidden': true }, '◈'),
            h('span', { key: 'label' }, t('orchTab')),
          )
        }

        /** The header entry that opens the panel; only in an agy task with a sidebar. */
        function OrchestrationEntryButton({ store, sessionId }) {
          const state = useConfigState(sessionId, store)
          const active = state?.active === true
          // UI-10: passive reuse of the shared snapshot channel — no extra poll.
          const snapshotState = useOrchestrationSnapshot(active ? sessionId : undefined, false)
          if (state?.active !== true || !store.sidebarReady()) return null
          const snapshot = snapshotState.current ? snapshotState.snapshot : undefined
          const gate = snapshot?.gate
          const unresolved = Array.isArray(gate?.unresolved) ? gate.unresolved.length : 0
          const gatePending = unresolved > 0 || (typeof gate?.state === 'string'
            && gate.state !== 'clean' && gate.state !== 'accepted')
          const title = unresolved > 0
            ? `${t('orchOpenTitle')} · ${fillTemplate(t('orchEntryUnresolved'), { count: unresolved })}`
            : t('orchOpenTitle')
          return h('button', {
            type: 'button',
            className: 'agy-orch-pill',
            title,
            'aria-label': title,
            'data-gate': gatePending ? 'pending' : 'none',
            onClick: () => store.openPanel(sessionId),
          }, [
            h('span', { className: 'agy-orch-glyph', key: 'glyph', 'aria-hidden': true }, '◈'),
            h('span', { key: 'label' }, t('orchOpen')),
            unresolved > 0
              ? h('span', { className: 'agy-orch-entry-count', key: 'count', 'data-count': unresolved }, String(unresolved))
              : null,
          ])
        }

        /**
         * Register the orchestration page in the right Sidebar.
         *
         * The sidebar's services may not exist yet when this bundle loads (and may
         * not exist at all in a host without the right sidebar), so registration
         * retries briefly and degrades to a no-op: the pill, the settings footer
         * and `/agy` all keep working without the panel.
         */
        function installOrchestrationTab(store) {
          let disposed = false
          let timer
          let retries = 0
          let teardown = []

          function install() {
            if (disposed) return
            const tabs = serviceOf(ctx, 'sidebarRightTabs')
            if (tabs === undefined || typeof tabs.register !== 'function') {
              if (retries >= ORCH_TAB_MAX_RETRIES) return
              retries += 1
              timer = later(install, ORCH_TAB_RETRY_MS)
              return
            }
            try {
              teardown = []
              teardown.push(tabs.register({
                id: ORCH_TAB_ID,
                kind: ORCH_TAB_KIND,
                title: () => t('orchTab'),
                // No guide entry: the right-sidebar guide is global, so listing
                // the panel there would advertise it in every mode. The header
                // pill, the settings footer and `/agy` open it instead.
              }))
              const Body = (props) => h(OrchestrationPage, {
                store,
                sessionId: props?.sessionId,
                visible: props?.tab?.visible !== false,
                tab: props?.tab,
                inputActions: props?.inputActions,
              })
              // A deterministic render for tests and debugging without a live host.
              Body.preview = (snapshot, options) => h(OrchestrationPanelView, {
                snapshot,
                now: Date.now(),
                onOpenSettings: options?.onOpenSettings,
                limits: options?.limits,
                reviewIndex: options?.reviewIndex,
                onAction: options?.onAction,
                actionBusy: options?.actionBusy,
                actionError: options?.actionError,
                inputActions: options?.inputActions,
              })
              const offBody = ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
                name: 'sidebar.right.pane.tab',
                key: ORCH_TAB_ID,
                inject: sessionId => ({ sessionId }),
              }, Body))
              if (typeof offBody === 'function') teardown.push(offBody)
              const offTitle = ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
                name: 'sidebar.right.pane.tab.title',
                key: ORCH_TAB_ID,
              }, OrchestrationTabTitle))
              if (typeof offTitle === 'function') teardown.push(offTitle)
              store.markSidebarReady(true)
            } catch {
              for (const dispose of teardown) {
                try { dispose() } catch {}
              }
              teardown = []
            }
          }

          install()
          return () => {
            disposed = true
            cancelLater(timer)
            timer = undefined
            for (const dispose of teardown) {
              try { dispose() } catch {}
            }
            teardown = []
            store.markSidebarReady(false)
          }
        }

        /** Plugins-page footer that opens the panel when this host has a sidebar. */
        function OrchestrationSettingsFooter() {
          const [hint, setHint] = useState(false)
          useStoreVersion(configStore)
          if (!configStore.sidebarReady()) return null
          return h('div', { className: 'agy-orch-settings' }, [
            h('div', { className: 'agy-orch-settings-text', key: 'text' }, [
              h('div', { className: 'agy-title', key: 'title' }, t('orchSettingsTitle')),
              h('div', { className: 'agy-desc', key: 'desc' }, hint ? t('orchOpenFailedHint') : t('orchSettingsHint')),
            ]),
            h('button', {
              type: 'button',
              key: 'button',
              className: 'agy-btn agy-btn-primary',
              onClick: () => {
                // No session here (plugin page): `openPanel()` with no
                // sessionId opens the panel for whatever session the
                // sidebar shows. A false return means no sidebar answered.
                setHint(configStore.openPanel() !== true)
              },
            }, t('cmdOpenPanel')),
          ])
        }
      return {
        OrchestrationPanelView,
        OrchestrationPage,
        OrchestrationTabTitle,
        OrchestrationEntryButton,
        installOrchestrationTab,
        OrchestrationSettingsFooter,
      }
    }

    export { createOrchestrationPanel }
