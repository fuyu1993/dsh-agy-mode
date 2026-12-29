    import { useEffect, useState } from './ui.js'
    import { ORCH_POLL_ERROR_MS, ORCH_POLL_IDLE_MS, ORCH_POLL_LIVE_MS } from './constants.js'
    import { isSessionMissing404 } from './formatters.js'
    import { cancelLater, later, snapshotHub } from './store.js'

    /**
     * One poll channel per session, shared by every surface showing it.
     *
     * The orchestration panel and a running `AgyToolView` used to keep a
     * `useOrchestrationSnapshot` each, so the same session was polled twice
     * every two seconds and each copy kept its own `revision`, defeating the
     * Host's 304 answer (V1-UX-02). A channel owns the timer, the in-flight
     * request, the revision and the last snapshot; subscribers only read it
     * and count as references, so the channel stops the moment the last one
     * goes away.
     */
    function createSnapshotHub() {
      /** Keep the map bounded: a long-lived page must not retain every session. */
      const MAX_CHANNELS = 8
      const channels = new Map()

      const hidden = () => {
        try {
          return typeof document !== 'undefined' && document.visibilityState === 'hidden'
        } catch {
          return false
        }
      }

      const anyVisible = (channel) => {
        for (const entry of channel.subscribers) {
          if (entry.visible) return true
        }
        return false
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

      const schedule = (channel, delay) => {
        if (channel.subscribers.size === 0) return
        stopTimer(channel)
        channel.timer = later(() => {
          channel.timer = undefined
          void load(channel)
        }, delay)
      }

      const load = async (channel) => {
        const { sessionId } = channel
        if (channel.subscribers.size === 0) return
        if (!anyVisible(channel) || hidden()) return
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
        // by `refresh()` (a panel control) or aborted because the window hid
        // must not write state or re-arm the timer, or a stale payload
        // overwrites a newer one and the poll keeps running while hidden.
        const current = () => channel.cancelled !== true && (mine === undefined || channel.controller === mine)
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
            // Two different 404s share this status: a JSON "session not
            // found" is a quietly-empty panel; anything else is an older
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
          const live = snapshot?.live?.status === 'running' || snapshot?.turnOpen === true
          if (typeof snapshot?.revision === 'string' && snapshot.revision.length > 0) channel.revision = snapshot.revision
          channel.lastLive = live
          channel.data = { loaded: true, forSession: sessionId, snapshot, unavailable: false }
          notify(channel)
          schedule(channel, live ? ORCH_POLL_LIVE_MS : ORCH_POLL_IDLE_MS)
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
        if (channel.subscribers.size === 0) {
          stopTimer(channel)
          abortInFlight(channel)
          return
        }
        if (!anyVisible(channel) || hidden()) {
          stopTimer(channel)
          abortInFlight(channel)
          return
        }
        // A surface that became visible polls immediately instead of
        // waiting out the cadence it missed.
        if (channel.controller === undefined && channel.timer === undefined) schedule(channel, 0)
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
          const entry = { visible: visible !== false, listener }
          channel.subscribers.add(entry)
          if (channel.visibilityListener === undefined && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            channel.visibilityListener = onVisibility(channel)
            document.addEventListener('visibilitychange', channel.visibilityListener)
          }
          // Hand over whatever the channel already knows: a second surface
          // must not open in its loading state while the first has data.
          listener(channel.data)
          if (channel.controller === undefined && channel.timer === undefined) {
            if (entry.visible && !hidden()) void load(channel)
          }
          return () => {
            channel.subscribers.delete(entry)
            if (channel.subscribers.size > 0) {
              rebalance(channel)
              return
            }
            // The last surface left: stop the timer and the in-flight
            // request. The channel itself stays in the map (bounded by
            // `MAX_CHANNELS`) so its snapshot and `revision` survive a
            // sidebar tab switch or a quick re-mount instead of blinking
            // back to "loading" and losing the 304 reuse.
            stopTimer(channel)
            abortInFlight(channel)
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
            channels.delete(sessionId)
            return
          }
          // A manual control changed the task, so the cached revision is
          // stale by definition: ask for a full payload.
          channel.revision = undefined
          stopTimer(channel)
          void load(channel)
        },
        /** Force every live channel to reload (a global activation change). */
        refreshAll() {
          for (const [sessionId, channel] of [...channels.entries()]) {
            if (channel.subscribers.size === 0) {
              abortInFlight(channel)
              channels.delete(sessionId)
              continue
            }
            channel.revision = undefined
            stopTimer(channel)
            void load(channel)
          }
        },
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

    export { createSnapshotHub, useOrchestrationSnapshot }
