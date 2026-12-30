    /** Route the Host row registers for the quick-configuration API. */
    const ROUTE = '/api/agy-mode'

    /** Fetch live configuration + session preset status. */
    async function fetchConfig(sessionId, options = {}) {
      const suffix = typeof sessionId === 'string' && sessionId.length > 0
        ? `?sessionId=${encodeURIComponent(sessionId)}`
        : ''
      const response = await fetch(`${ROUTE}/config${suffix}`, {
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
        ...options?.signal === undefined ? {} : { signal: options.signal },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Persist global defaults or update per-session overrides. */
    async function postConfig(payload) {
      const response = await fetch(`${ROUTE}/config`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /**
     * Run one manual orchestration control.
     *
     * Only the user can reach this: it is a click in the panel, never a tool the
     * model can call. The Host route answers with a fresh snapshot, which the
     * caller can apply immediately instead of waiting for the next poll.
     */
    async function postOrchestrationAction(sessionId, action, extra = {}) {
      const response = await fetch(`${ROUTE}/orchestration`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sessionId, action, ...extra }),
      })
      if (!response.ok) {
        let detail
        try {
          const body = await response.json()
          detail = typeof body?.message === 'string' ? body.message : undefined
        } catch {}
        throw new Error(detail ?? `HTTP ${response.status}`)
      }
      return response.json()
    }

    /** Run the Host-side, manual-only environment self-check. */
    async function postDoctor(sessionId) {
      const response = await fetch(`${ROUTE}/doctor`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {}),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** PERF-03: run the Host-side manual `agy usage --json` probe. */
    async function postUsage(sessionId) {
      const response = await fetch(`${ROUTE}/usage`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {}),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** PERF-04: manual conversation inventory or cleanup (`clean` / `compact`). */
    async function postConversations(sessionId, action, extra = {}) {
      const payload = {
        ...typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {},
        ...typeof action === 'string' && action.length > 0 ? { action } : {},
        ...extra,
      }
      const response = await fetch(`${ROUTE}/conversations`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** PERF-02: probe installed agents or export the read-only templates. */
    async function postAgents(sessionId, action = 'list') {
      const response = await fetch(`${ROUTE}/agents`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          ...typeof sessionId === 'string' && sessionId.length > 0 ? { sessionId } : {},
          action,
        }),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    export { ROUTE, fetchConfig, postAgents, postConfig, postConversations, postDoctor, postOrchestrationAction, postUsage }
