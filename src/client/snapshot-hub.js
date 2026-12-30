    import { useEffect, useState } from './ui.js'
    import { ORCH_POLL_ERROR_MS, ORCH_POLL_IDLE_MS, ORCH_POLL_LIVE_MS, ORCH_SSE_OPEN_TIMEOUT_MS } from './constants.js'
    import { isSessionMissing404 } from './formatters.js'
    import { cancelLater, later, snapshotHub } from './store.js'

    /** Whether the browser document says its window is not visible. */
    function desktopHidden(doc) {
      try {
        if (doc === undefined || doc === null) return false
        return doc.visibilityState === 'hidden' || doc.hidden === true
      } catch {
        return false
      }
    }

    /** Resolve the browser Notification constructor without touching it on load. */
    function notificationConstructor(view) {
      try {
        if (view !== undefined && view !== null && typeof view.Notification === 'function') return view.Notification
        if (typeof Notification === 'function') return Notification
      } catch {}
      return undefined
    }

    /** Read-only current browser notification permission, without ever prompting. */
    function currentDesktopNotificationPermission(options = {}) {
      const view = options.window ?? (typeof window !== 'undefined' ? window : undefined)
      const Ctor = options.Notification ?? notificationConstructor(view)
      if (typeof Ctor !== 'function') return 'unsupported'
      let permission
      try { permission = Ctor.permission } catch { return 'unsupported' }
      return permission === 'granted' || permission === 'denied' || permission === 'default'
        ? permission
        : 'unsupported'
    }

    /**
     * Ask for notification permission only from a user gesture (the settings
     * switch) or when it is already granted. Never called by snapshot updates.
     * A refusal or unsupported host resolves quietly to its current state.
     */
    function requestDesktopNotificationPermission(options = {}) {
      const view = options.window ?? (typeof window !== 'undefined' ? window : undefined)
      const Ctor = options.Notification ?? notificationConstructor(view)
      if (typeof Ctor !== 'function') return Promise.resolve('unsupported')
      if (Ctor.permission === 'granted') return Promise.resolve('granted')
      if (Ctor.permission !== 'default' || typeof Ctor.requestPermission !== 'function') {
        return Promise.resolve(typeof Ctor.permission === 'string' ? Ctor.permission : 'denied')
      }
      try {
        return Promise.resolve(Ctor.requestPermission()).then(result => result, () => 'denied')
      } catch {
        return Promise.resolve('denied')
      }
    }

    /**
     * Pure desktop notifier (UX-04). It receives already-current snapshots and
     * emits only generic, non-sensitive titles/bodies. Permissions are checked
     * at send time; default/denied means silence. Host notification capability
     * is preferred when supplied and browser Notification is the fallback.
     */
    function createDesktopNotifier(options = {}) {
      const now = typeof options.now === 'function' ? options.now : () => Date.now()
      const getDocument = typeof options.getDocument === 'function'
        ? options.getDocument
        : () => (typeof document !== 'undefined' ? document : undefined)
      const getWindow = typeof options.getWindow === 'function'
        ? options.getWindow
        : () => (typeof window !== 'undefined' ? window : undefined)
      const getNotification = typeof options.getNotification === 'function'
        ? options.getNotification
        : () => notificationConstructor(getWindow())
      const MAX_TRACKED_SESSIONS = 64
      const MAX_TRACKED_CALLS = 512
      const trackedCalls = new Map()
      const trackedGates = new Map()
      let disposed = false
      let config = {
        enabled: options.enabled !== false,
        thresholdSeconds: typeof options.thresholdSeconds === 'number' && Number.isFinite(options.thresholdSeconds)
          ? Math.max(1, Math.min(3600, Math.trunc(options.thresholdSeconds)))
          : 30,
        t: typeof options.t === 'function' ? options.t : undefined,
        hostNotify: typeof options.hostNotify === 'function' ? options.hostNotify : undefined,
      }
      const lookup = key => (typeof config.t === 'function' ? config.t(key) : key)
      const isHidden = () => desktopHidden(getDocument())
      const send = (kind) => {
        if (disposed || config.enabled !== true || !isHidden()) return false
        const title = lookup(kind === 'gate' ? 'notifyGateTitle' : 'notifyCallTitle')
        const body = lookup(kind === 'gate' ? 'notifyGateBody' : 'notifyCallBody')
        if (typeof config.hostNotify === 'function') {
          try {
            const result = config.hostNotify({ kind, title, body })
            if (result !== undefined && result !== null && typeof result.then === 'function') result.catch(() => {})
            return true
          } catch {}
        }
        const Ctor = getNotification()
        if (typeof Ctor !== 'function' || Ctor.permission !== 'granted') return false
        try {
          new Ctor(title, { body })
          return true
        } catch {
          return false
        }
      }
      const remember = (map, key, value, limit) => {
        map.set(key, value)
        while (map.size > limit) {
          const oldest = map.keys().next().value
          if (oldest === undefined) break
          map.delete(oldest)
        }
      }
      const observe = (snapshot) => {
        if (disposed || snapshot === null || typeof snapshot !== 'object') return
        const sid = typeof snapshot.sessionId === 'string' && snapshot.sessionId.length > 0 ? snapshot.sessionId : '__global__'
        const at = now()
        const calls = Array.isArray(snapshot.calls) ? snapshot.calls : []
        const present = new Set()
        for (const call of calls) {
          const id = typeof call?.id === 'string' ? call.id : (typeof call?.callId === 'string' ? call.callId : undefined)
          if (id === undefined) continue
          const key = `${sid}:${id}`
          present.add(key)
          const stateName = typeof call.state === 'string' ? call.state.toLowerCase() : ''
          const startedAt = typeof call.startedAt === 'number' && Number.isFinite(call.startedAt) ? call.startedAt : undefined
          let record = trackedCalls.get(key)
          if (record === undefined) {
            record = {
              firstSeenAt: at,
              startedAt: startedAt ?? (stateName === 'running' ? at : undefined),
              seenRunning: stateName === 'running',
              handled: false,
            }
            remember(trackedCalls, key, record, MAX_TRACKED_CALLS)
          }
          if (stateName === 'running') {
            record.seenRunning = true
            if (record.startedAt === undefined) record.startedAt = startedAt ?? at
            continue
          }
          if (record.handled) continue
          if (stateName === 'canceled' || stateName === 'cancelled') {
            record.handled = true
            continue
          }
          if (stateName !== 'done' && stateName !== 'error' && stateName !== 'failed') continue
          record.handled = true
          if (!record.seenRunning) continue
          const endedAt = typeof call.endedAt === 'number' && Number.isFinite(call.endedAt) ? call.endedAt : at
          const explicit = typeof call.ms === 'number' && Number.isFinite(call.ms) ? call.ms
            : (typeof call.durationMs === 'number' && Number.isFinite(call.durationMs) ? call.durationMs : undefined)
          const duration = explicit ?? Math.max(0, endedAt - (startedAt ?? record.startedAt ?? record.firstSeenAt))
          if (duration > config.thresholdSeconds * 1000) send('call')
        }
        // Drop completed entries that fell out of the snapshot tail so a long
        // lived page does not retain every historical call forever.
        if (trackedCalls.size > MAX_TRACKED_CALLS) {
          for (const key of [...trackedCalls.keys()]) {
            if (!present.has(key) && trackedCalls.size > MAX_TRACKED_CALLS) trackedCalls.delete(key)
          }
        }
        const gate = snapshot.gate !== null && typeof snapshot.gate === 'object' ? snapshot.gate : undefined
        const gateState = typeof gate?.state === 'string' ? gate.state.toLowerCase() : ''
        const stopped = gateState === 'stalled' || gateState === 'stopped'
        let gateRecord = trackedGates.get(sid)
        if (gateRecord === undefined) {
          gateRecord = { lastState: undefined, notifiedKey: undefined }
          remember(trackedGates, sid, gateRecord, MAX_TRACKED_SESSIONS)
        }
        if (!stopped) {
          gateRecord.lastState = gateState
          gateRecord.notifiedKey = undefined
          return
        }
        const key = `${gate?.epoch ?? ''}:${gate?.rounds ?? 0}:${gate?.cycle ?? ''}:${gateState}:${Array.isArray(gate?.unresolved) ? gate.unresolved.length : 0}`
        const entered = gateRecord.lastState !== 'stalled' && gateRecord.lastState !== 'stopped'
        if (entered && gateRecord.notifiedKey !== key) {
          gateRecord.notifiedKey = key
          send('gate')
        }
        gateRecord.lastState = gateState
      }
      const forgetSession = (sessionId) => {
        if (typeof sessionId !== 'string') return
        trackedGates.delete(sessionId)
        const prefix = `${sessionId}:`
        for (const key of [...trackedCalls.keys()]) {
          if (key.startsWith(prefix)) trackedCalls.delete(key)
        }
      }
      const configure = (next = {}) => {
        if (next === false) config.enabled = false
        else if (next === true) config.enabled = true
        else if (next !== null && typeof next === 'object') {
          if (typeof next.enabled === 'boolean') config.enabled = next.enabled
          else if (typeof next.desktopNotifications === 'boolean') config.enabled = next.desktopNotifications
          if (typeof next.thresholdSeconds === 'number' && Number.isFinite(next.thresholdSeconds)) {
            config.thresholdSeconds = Math.max(1, Math.min(3600, Math.trunc(next.thresholdSeconds)))
          } else if (typeof next.notificationThresholdSeconds === 'number' && Number.isFinite(next.notificationThresholdSeconds)) {
            config.thresholdSeconds = Math.max(1, Math.min(3600, Math.trunc(next.notificationThresholdSeconds)))
          }
          if (typeof next.t === 'function') config.t = next.t
          if ('hostNotify' in next) config.hostNotify = typeof next.hostNotify === 'function' ? next.hostNotify : undefined
        }
      }
      return {
        configure,
        observe,
        forgetSession,
        reset() { trackedCalls.clear(); trackedGates.clear() },
        dispose() { disposed = true; trackedCalls.clear(); trackedGates.clear() },
        tracked() { return { calls: trackedCalls.size, gates: trackedGates.size } },
      }
    }

    /**
     * One poll channel per session, shared by every surface showing it.
     *
     * The orchestration panel and a running `AgyToolView` used to keep a
     * `useOrchestrationSnapshot` each, so the same session was polled twice
     * every two seconds and each copy kept its own `revision`, defeating the
     * Host's 304 answer (V1-UX-02). A channel owns the timer, the in-flight
     * request, the revision and the last snapshot; subscribers only read it
     * and count as references, so the channel stops the moment the last one
     * goes away. When EventSource is available it is preferred and polling
     * stops; any stream error closes it and immediately resumes the existing
     * polling path, without a second timer or duplicate subscribers.
     */
    function createSnapshotHub() {
      /** Keep the map bounded: a long-lived page must not retain every session. */
      const MAX_CHANNELS = 8
      const channels = new Map()
      const notificationSettings = { enabled: false, thresholdSeconds: 30, t: undefined, hostNotify: undefined }
      const notifier = createDesktopNotifier({
        enabled: false,
        getDocument: () => (typeof document !== 'undefined' ? document : undefined),
        getWindow: () => (typeof window !== 'undefined' ? window : undefined),
      })

      const hidden = () => desktopHidden(typeof document !== 'undefined' ? document : undefined)
      const notificationsActive = () => notificationSettings.enabled === true

      const anyVisible = (channel) => {
        for (const entry of channel.subscribers) {
          if (entry.visible) return true
        }
        return false
      }

      /** Hidden windows keep receiving only when notifications need the stream. */
      const shouldRun = (channel) => {
        if (channel.subscribers.size === 0 || !anyVisible(channel)) return false
        return !hidden() || notificationsActive()
      }

      const notify = (channel) => {
        for (const entry of channel.subscribers) {
          try { entry.listener(channel.data) } catch {}
        }
      }

      const abortInFlight = (channel) => {
        try { channel.controller?.abort() } catch {}
        channel.controller = undefined
      }

      const stopTimer = (channel) => {
        if (channel.timer === undefined) return
        cancelLater(channel.timer)
        channel.timer = undefined
      }

      const eventSourceCtor = () => {
        try {
          if (typeof window !== 'undefined' && typeof window.EventSource === 'function') return window.EventSource
          if (typeof EventSource === 'function') return EventSource
        } catch {}
        return undefined
      }

      const closeStream = (channel) => {
        const source = channel.stream
        if (source === undefined) return
        channel.stream = undefined
        channel.streamConnected = false
        channel.streamReady = false
        if (channel.streamOpenTimer !== undefined) {
          cancelLater(channel.streamOpenTimer)
          channel.streamOpenTimer = undefined
        }
        const handlers = channel.streamHandlers ?? []
        channel.streamHandlers = []
        for (const [name, handler] of handlers) {
          try { source.removeEventListener?.(name, handler) } catch {}
        }
        try { source.onopen = null; source.onerror = null } catch {}
        try { source.close?.() } catch {}
      }

      const applySnapshot = (channel, snapshot) => {
        const live = snapshot?.live?.status === 'running' || snapshot?.turnOpen === true
        if (typeof snapshot?.revision === 'string' && snapshot.revision.length > 0) channel.revision = snapshot.revision
        channel.lastLive = live
        channel.data = { loaded: true, forSession: channel.sessionId, snapshot, unavailable: false }
        notifier.observe(snapshot)
        notify(channel)
      }

      const schedule = (channel, delay) => {
        if (channel.subscribers.size === 0 || channel.stream !== undefined) return
        stopTimer(channel)
        channel.timer = later(() => {
          channel.timer = undefined
          void load(channel)
        }, delay)
      }

      const failStream = (channel, source) => {
        if (channel.stream !== source) return
        closeStream(channel)
        channel.sseFailed = true
        if (shouldRun(channel)) {
          stopTimer(channel)
          void load(channel)
        }
      }

      const connectStream = (channel) => {
        if (!shouldRun(channel) || channel.stream !== undefined || channel.sseFailed) return false
        const Ctor = eventSourceCtor()
        if (typeof Ctor !== 'function') return false
        stopTimer(channel)
        abortInFlight(channel)
        const since = channel.revision !== undefined && channel.data?.snapshot !== null && channel.data?.snapshot !== undefined
          ? `&sinceRev=${encodeURIComponent(channel.revision)}`
          : ''
        const url = `/api/agy-mode/orchestration?sessionId=${encodeURIComponent(channel.sessionId)}&stream=1${since}`
        let source
        try {
          source = new Ctor(url)
        } catch {
          channel.sseFailed = true
          return false
        }
        if (source === undefined || source === null) { channel.sseFailed = true; return false }
        channel.stream = source
        channel.streamConnected = false
        channel.streamReady = false
        const live = () => channel.cancelled !== true && channel.stream === source
        const ready = () => {
          channel.streamReady = true
          if (channel.streamOpenTimer !== undefined) {
            cancelLater(channel.streamOpenTimer)
            channel.streamOpenTimer = undefined
          }
        }
        const onOpen = () => { if (live()) channel.streamConnected = true }
        const onReady = () => { if (live()) ready() }
        const onSnapshot = (event) => {
          if (!live()) return
          let snapshot
          try { snapshot = JSON.parse(event?.data) } catch { failStream(channel, source); return }
          if (snapshot === null || typeof snapshot !== 'object') { failStream(channel, source); return }
          ready()
          applySnapshot(channel, snapshot)
        }
        const onError = () => { if (live()) failStream(channel, source) }
        channel.streamHandlers = [
          ['snapshot', onSnapshot],
          ['ready', onReady],
        ]
        for (const [name, handler] of channel.streamHandlers) {
          try { source.addEventListener?.(name, handler) } catch {}
        }
        try { source.onopen = onOpen; source.onerror = onError } catch {}
        channel.streamOpenTimer = later(() => {
          channel.streamOpenTimer = undefined
          if (live() && channel.streamReady !== true) failStream(channel, source)
        }, ORCH_SSE_OPEN_TIMEOUT_MS)
        return true
      }

      const startChannel = (channel) => {
        if (!shouldRun(channel)) return
        if (channel.stream !== undefined || channel.controller !== undefined || channel.timer !== undefined) return
        if (!channel.sseFailed && typeof eventSourceCtor() === 'function') {
          if (connectStream(channel)) return
        }
        void load(channel)
      }

      const load = async (channel) => {
        const { sessionId } = channel
        if (channel.subscribers.size === 0) return
        if (!shouldRun(channel)) return
        if (channel.stream !== undefined) return
        if (typeof fetch !== 'function') {
          channel.data = { loaded: true, forSession: sessionId, snapshot: null, unavailable: true, error: false }
          notify(channel)
          return
        }
        // Supersede any request still settling: abort it first so its late
        // result cannot overwrite this one's, and keep the slot identity so
        // its `finally` cannot clear our controller.
        abortInFlight(channel)
        channel.controller = typeof AbortController === 'function' ? new AbortController() : undefined
        const mine = channel.controller
        // Every `await` below re-checks this. A response that was superseded
        // by `refresh()` (a panel control), aborted because the window hid, or
        // replaced by an SSE stream must not write state or re-arm the timer.
        const current = () => channel.cancelled !== true && (mine === undefined || channel.controller === mine) && channel.stream === undefined
        try {
          const since = typeof channel.revision === 'string' && channel.revision.length > 0
            ? `&sinceRev=${encodeURIComponent(channel.revision)}`
            : ''
          const response = await fetch(`/api/agy-mode/orchestration?sessionId=${encodeURIComponent(sessionId)}${since}`, {
            cache: 'no-store',
            credentials: 'same-origin',
            ...(channel.controller === undefined ? {} : { signal: channel.controller.signal }),
          })
          if (!current()) return
          if (response.status === 304) {
            // Nothing changed: keep the snapshot on screen and reschedule on
            // the cadence its last answer earned. Unless the surface has no
            // snapshot to show (an error state that cleared it): then a
            // silent 304 would leave the UI stuck unavailable forever, so
            // drop the conditional and ask for the full payload now
            // (V1.1.1-FIX-08).
            if (channel.data?.unavailable === true || channel.data?.snapshot === null || channel.data?.snapshot === undefined) {
              channel.revision = undefined
              schedule(channel, 0)
              return
            }
            schedule(channel, channel.lastLive ? ORCH_POLL_LIVE_MS : ORCH_POLL_IDLE_MS)
            return
          }
          if (response.status === 404) {
            // Two different 404s share this status: a JSON "session not"
            // found is a quietly-empty panel; anything else is an older
            // host that never registered the route, which must surface the
            // restart hint instead.
            let body
            try { body = await response.json() } catch { body = undefined }
            if (!current()) return
            if (isSessionMissing404(response, body)) {
              channel.data = { loaded: true, forSession: sessionId, snapshot: null, unavailable: false }
              notify(channel)
              schedule(channel, ORCH_POLL_IDLE_MS)
              return
            }
            // UI-09: an older host that never registered the route still
            // belongs to the "unavailable" state (restart DSH hint), not
            // the transient polling-error state with a retry countdown.
            channel.revision = undefined
            channel.data = { loaded: true, forSession: sessionId, snapshot: null, unavailable: true, error: false }
            notify(channel)
            schedule(channel, ORCH_POLL_ERROR_MS)
            return
          }
          if (response.status === 503) {
            // UI-09: the orchestration bridge is unavailable (route not
            // served yet / older host) — its own state, not a transient
            // polling error. Reuse the existing error cadence to check
            // again, without clearing the channel's subscribers.
            channel.revision = undefined
            channel.data = { loaded: true, forSession: sessionId, snapshot: null, unavailable: true, error: false }
            notify(channel)
            schedule(channel, ORCH_POLL_ERROR_MS)
            return
          }
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const snapshot = await response.json()
          if (!current()) return
          applySnapshot(channel, snapshot)
          schedule(channel, channel.lastLive ? ORCH_POLL_LIVE_MS : ORCH_POLL_IDLE_MS)
        } catch (error) {
          if (!current()) return
          // Aborted because the window hid (or the channel tore down): not
          // an error — becoming visible again reloads.
          if (error?.name === 'AbortError') return
          // V1.1.1-FIX-08: an error clears the snapshot, so the revision
          // that described it must go too. Keeping it made the next poll a
          // conditional request the server answered with 304 — and a 304
          // has no body, so the panel stayed unavailable for good.
          channel.revision = undefined
          // UI-09: additive error/retryAt tell the panel that this is a
          // retrying poll failure (countdown + Retry now) rather than an
          // unavailable bridge. `unavailable` stays true so existing
          // readers and tests keep their meaning; the next success (or any
          // non-error data) clears both fields by omission.
          channel.data = {
            loaded: true,
            forSession: sessionId,
            snapshot: null,
            unavailable: true,
            error: true,
            retryAt: Date.now() + ORCH_POLL_ERROR_MS,
          }
          notify(channel)
          schedule(channel, ORCH_POLL_ERROR_MS)
        } finally {
          if (channel.controller === mine) channel.controller = undefined
        }
      }

      /** Start or stop the channel's work to match its subscribers. */
      const rebalance = (channel) => {
        if (!shouldRun(channel)) {
          stopTimer(channel)
          abortInFlight(channel)
          closeStream(channel)
          return
        }
        if (channel.stream !== undefined || channel.controller !== undefined || channel.timer !== undefined) return
        startChannel(channel)
      }

      const onVisibility = (channel) => () => rebalance(channel)

      const channelFor = (sessionId) => {
        const existing = channels.get(sessionId)
        if (existing !== undefined) {
          // Refresh LRU order so the active session is never the one dropped.
          channels.delete(sessionId)
          channels.set(sessionId, existing)
          return existing
        }
        const channel = {
          sessionId,
          subscribers: new Set(),
          timer: undefined,
          controller: undefined,
          stream: undefined,
          streamConnected: false,
          streamReady: false,
          streamOpenTimer: undefined,
          streamHandlers: [],
          sseFailed: false,
          revision: undefined,
          lastLive: false,
          // Set only when this channel is evicted from the map: an idle
          // channel keeps its cache and is reused by the next attach.
          cancelled: false,
          data: { loaded: false, forSession: sessionId, snapshot: undefined, unavailable: false },
          visibilityListener: undefined,
        }
        // Make room BEFORE inserting: the new channel has no subscribers
        // yet, so a scan after insertion would match it as an idle candidate
        // and evict the very channel this call is about to hand out.
        while (channels.size >= MAX_CHANNELS) {
          // A channel with a live surface is never dropped: it is the one
          // the user is looking at. Scan for the oldest *idle* one rather
          // than only the head — a long-lived subscribed session at the
          // front must not pin every idle channel behind it.
          let evicted = false
          for (const [key, candidate] of channels) {
            if (candidate.subscribers.size > 0) continue
            channels.delete(key)
            candidate.cancelled = true
            stopTimer(candidate)
            abortInFlight(candidate)
            closeStream(candidate)
            notifier.forgetSession(key)
            evicted = true
            break
          }
          // Every channel is in use: the map may exceed the cap, which is
          // what "as many as the user actually has open" means.
          if (!evicted) break
        }
        channels.set(sessionId, channel)
        return channel
      }

      return {
        /** The last snapshot known for a session, without subscribing. */
        peek(sessionId) {
          return typeof sessionId === 'string' ? channels.get(sessionId)?.data : undefined
        },
        /**
         * Attach one surface.
         * @param sessionId - the session to watch.
         * @param visible - false leaves the channel idle unless another
         *   subscriber is showing it.
         * @param listener - called with the channel's data on every change.
         * @returns a function that detaches this surface.
         */
        attach(sessionId, visible, listener) {
          if (typeof sessionId !== 'string' || sessionId.length === 0) return () => {}
          const channel = channelFor(sessionId)
          const wasIdle = channel.subscribers.size === 0
          const entry = { visible: visible !== false, listener }
          channel.subscribers.add(entry)
          if (wasIdle) channel.sseFailed = false
          if (channel.visibilityListener === undefined && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            channel.visibilityListener = onVisibility(channel)
            document.addEventListener('visibilitychange', channel.visibilityListener)
          }
          // Hand over whatever the channel already knows: a second surface
          // must not open in its loading state while the first has data.
          listener(channel.data)
          if (channel.stream === undefined && channel.controller === undefined && channel.timer === undefined) {
            if (entry.visible && shouldRun(channel)) startChannel(channel)
          }
          return () => {
            channel.subscribers.delete(entry)
            if (channel.subscribers.size > 0) {
              rebalance(channel)
              return
            }
            // The last surface left: stop the timer, stream and the in-flight
            // request. The channel itself stays in the map (bounded by
            // `MAX_CHANNELS`) so its snapshot and `revision` survive a
            // sidebar tab switch or a quick re-mount instead of blinking
            // back to "loading" and losing the 304 reuse.
            stopTimer(channel)
            abortInFlight(channel)
            closeStream(channel)
            if (channel.visibilityListener !== undefined) {
              if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', channel.visibilityListener)
              channel.visibilityListener = undefined
            }
          }
        },
        /** Force an immediate, full reload (a manual control just ran). */
        refresh(sessionId) {
          const channel = typeof sessionId === 'string' ? channels.get(sessionId) : undefined
          if (channel === undefined) return
          if (channel.subscribers.size === 0) {
            // An idle channel keeps a stale snapshot. Drop it so the next
            // open starts from a fresh load instead of auto-closing on
            // yesterday's `active: false`.
            abortInFlight(channel)
            closeStream(channel)
            channels.delete(sessionId)
            notifier.forgetSession(sessionId)
            return
          }
          // A manual control changed the task, so the cached revision is
          // stale by definition: ask for a full payload.
          channel.revision = undefined
          stopTimer(channel)
          abortInFlight(channel)
          closeStream(channel)
          if (shouldRun(channel)) {
            if (!channel.sseFailed && typeof eventSourceCtor() === 'function' && connectStream(channel)) return
            void load(channel)
          }
        },
        /** Force every live channel to reload (a global activation change). */
        refreshAll() {
          for (const [sessionId, channel] of [...channels.entries()]) {
            if (channel.subscribers.size === 0) {
              abortInFlight(channel)
              closeStream(channel)
              channels.delete(sessionId)
              notifier.forgetSession(sessionId)
              continue
            }
            channel.revision = undefined
            stopTimer(channel)
            abortInFlight(channel)
            closeStream(channel)
            if (shouldRun(channel)) {
              if (!channel.sseFailed && typeof eventSourceCtor() === 'function' && connectStream(channel)) continue
              void load(channel)
            }
          }
        },
        /** UX-04: configure hidden-window notifications and keep SSE alive for them. */
        configureNotifications(options = {}) {
          if (options === true || options === false) options = { enabled: options }
          if (options === null || typeof options !== 'object') return
          const enabled = typeof options.enabled === 'boolean' ? options.enabled
            : (typeof options.desktopNotifications === 'boolean' ? options.desktopNotifications : notificationSettings.enabled)
          const thresholdSeconds = typeof options.thresholdSeconds === 'number' && Number.isFinite(options.thresholdSeconds)
            ? Math.max(1, Math.min(3600, Math.trunc(options.thresholdSeconds)))
            : (typeof options.notificationThresholdSeconds === 'number' && Number.isFinite(options.notificationThresholdSeconds)
              ? Math.max(1, Math.min(3600, Math.trunc(options.notificationThresholdSeconds))) : notificationSettings.thresholdSeconds)
          notificationSettings.enabled = enabled
          notificationSettings.thresholdSeconds = thresholdSeconds
          if (typeof options.t === 'function') notificationSettings.t = options.t
          if ('hostNotify' in options) notificationSettings.hostNotify = options.hostNotify
          notifier.configure({
            enabled,
            thresholdSeconds,
            ...typeof notificationSettings.t === 'function' ? { t: notificationSettings.t } : {},
            hostNotify: notificationSettings.hostNotify,
          })
          for (const channel of channels.values()) rebalance(channel)
        },
        /** The Hub's own lifecycle cleanup (detach timers, streams and dedupe state). */
        dispose() {
          for (const [sessionId, channel] of [...channels.entries()]) {
            channel.cancelled = true
            stopTimer(channel)
            abortInFlight(channel)
            closeStream(channel)
            if (channel.visibilityListener !== undefined) {
              if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', channel.visibilityListener)
              channel.visibilityListener = undefined
            }
            channels.delete(sessionId)
          }
          notifier.dispose()
        },
        /** Pure notifier exposed for focused tests and host adapters. */
        notifier,
      }
    }

    /** Poll one session's snapshot through the shared hub; pause while hidden. */
    function useOrchestrationSnapshot(sessionId, visible) {
      const [data, setData] = useState(() => snapshotHub.peek(sessionId))

      useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId.length === 0) {
          setData({ loaded: true, forSession: undefined, snapshot: null, unavailable: false })
          return () => {}
        }
        return snapshotHub.attach(sessionId, visible !== false, (next) => setData(next))
      }, [sessionId, visible])

      const state = data ?? {}
      return {
        loaded: state.loaded === true,
        forSession: state.forSession,
        snapshot: state.snapshot,
        unavailable: state.unavailable === true,
        // UI-09: a polling failure (not the same thing as an unavailable
        // bridge) exposes when the hub's next automatic retry is due.
        error: state.error === true,
        retryAt: typeof state.retryAt === 'number' && Number.isFinite(state.retryAt) ? state.retryAt : undefined,
        current: state.forSession === sessionId,
        retry: () => snapshotHub.refresh(sessionId),
      }
    }

    export { createDesktopNotifier, createSnapshotHub, currentDesktopNotificationPermission, requestDesktopNotificationPermission, useOrchestrationSnapshot }
