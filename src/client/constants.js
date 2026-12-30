    /** Profile entry id of the Host configuration row; also the settings namespace. */
    const ENTRY_ID = 'agy-planner-config'
    /** Locale namespace, matching what `ctx.locale.register` below declares. */
    const NS = 'agyMode'

    /** Reasoning efforts `agy` accepts, in the order the CLI documents them. */
    const EFFORTS = ['none', 'low', 'medium', 'high', 'xhigh', 'max']

    /** The three cost tiers this configuration sets, with their field prefixes. */
    const TIERS = [
      { id: 'plan', labelKey: 'tierPlan', hintKey: 'tierPlanHint' },
      { id: 'consult', labelKey: 'tierConsult', hintKey: 'tierConsultHint' },
      { id: 'review', labelKey: 'tierReview', hintKey: 'tierReviewHint' },
    ]

    /**
     * Scene presets, mirrored from `config-model.js` for the plugin page.
     *
     * The page used to render these buttons from the config response only, so a
     * failed first request removed them entirely. The bundle cannot `require` a
     * server module, so the list is duplicated here and `client-bundle.test.js`
     * asserts the two copies are identical — drift is caught by the suite, not
     * by a user noticing a stale scene.
     */
    const SCENE_PRESETS = [
      {
        id: 'frugal',
        tiers: {
          plan: { model: 'gemini-3.8-flash', effort: 'medium' },
          consult: { model: 'gemini-3.8-flash', effort: 'none' },
          review: { model: 'gemini-3.8-flash', effort: 'medium' },
        },
      },
      {
        id: 'balanced',
        tiers: {
          plan: { model: 'gemini-4-hydrogen', effort: 'high' },
          consult: { model: 'gemini-3.8-flash', effort: 'low' },
          review: { model: 'gemini-4-hydrogen', effort: 'high' },
        },
      },
      {
        id: 'strict',
        tiers: {
          plan: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
          consult: { model: 'gemini-4-hydrogen', effort: 'medium' },
          review: { model: 'gemini-4-hydrogen', effort: 'xhigh' },
        },
      },
    ]

    /** Right-sidebar page identity for the orchestration panel. */
    const ORCH_TAB_ID = 'dsh-agy-mode/orchestration'
    const ORCH_TAB_KIND = 'agy-mode/orchestration'
    /** The sidebar service may arrive after this bundle; retry briefly, then give up. */
    const ORCH_TAB_RETRY_MS = 250
    const ORCH_TAB_MAX_RETRIES = 120
    /** Poll cadence: fast while agy is working, slow when the task is idle. */
    const ORCH_POLL_LIVE_MS = 2_000
    const ORCH_POLL_IDLE_MS = 6_000
    const ORCH_POLL_ERROR_MS = 15_000
    /** If an EventSource never delivers its first ready/snapshot event, fall back to polling. */
    const ORCH_SSE_OPEN_TIMEOUT_MS = 8_000

    export { EFFORTS, ENTRY_ID, NS, ORCH_POLL_ERROR_MS, ORCH_POLL_IDLE_MS, ORCH_POLL_LIVE_MS, ORCH_SSE_OPEN_TIMEOUT_MS, ORCH_TAB_ID, ORCH_TAB_KIND, ORCH_TAB_MAX_RETRIES, ORCH_TAB_RETRY_MS, SCENE_PRESETS, TIERS }
