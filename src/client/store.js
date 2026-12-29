    import { useCallback, useEffect, useRef, useState } from './ui.js'
    import { ORCH_TAB_KIND } from './constants.js'
    import { duration } from './formatters.js'
    import { fetchConfig, postConfig, postDoctor } from './api.js'

    /** Live handles shared across the browser bundle (bound in apply). */
    let snapshotHub
    let configStore
    function bindStores(nextConfigStore, nextSnapshotHub) {
      configStore = nextConfigStore
      snapshotHub = nextSnapshotHub
    }

    /** How long a copied button reports success before it resets itself. */
    const COPY_FEEDBACK_MS = 1800

    /**
     * Shared clipboard feedback (UI-24): mark copied, then reset after 1800ms.
     * Every copy control uses this hook so none of them sticks on "copied"
     * forever, and callers reset it immediately when their source changes.
     */
    function useCopyFeedback(duration = COPY_FEEDBACK_MS) {
      const [copied, setCopied] = useState(false)
      const timerRef = useRef(undefined)
      const cancel = () => {
        if (timerRef.current !== undefined) {
          cancelLater(timerRef.current)
          timerRef.current = undefined
        }
      }
      useEffect(() => () => cancel(), [])
      const markCopied = useCallback(() => {
        setCopied(true)
        cancel()
        timerRef.current = later(() => {
          timerRef.current = undefined
          setCopied(false)
        }, duration)
      }, [duration])
      const reset = useCallback(() => {
        cancel()
        setCopied(false)
      }, [])
      return { copied, markCopied, reset }
    }

    /** Read a Cordis service without letting an absent registry throw during load. */
    function serviceOf(target, name) {
      try {
        return target?.get?.(name)
      } catch {
        return undefined
      }
    }

    /**
     * The host's "open this file" capability, when one is exposed (UI-07).
     *
     * DSH does not expose a file-opening service in every version, so this is
     * feature detection over the client services a host may provide. When no
     * opener exists callers keep plain text instead of a dead control.
     */
    function findHostFileOpener(target) {
      const services = ['fileViewer', 'fileOpener', 'documentPreview', 'workspaceFiles', 'editor', 'workspaceController']
      for (const name of services) {
        const service = serviceOf(target, name)
        if (service === undefined || service === null) continue
        for (const method of ['openFile', 'openDocument', 'open']) {
          if (typeof service[method] === 'function') {
            return (file, line) => service[method](file, line)
          }
        }
      }
      return undefined
    }

    /** Ask the host to open a file location; a failing opener never throws into the UI. */
    function openHostFile(target, file, line) {
      if (typeof file !== 'string' || file.length === 0) return false
      const opener = findHostFileOpener(target)
      if (opener === undefined) return false
      try {
        const result = opener(file, typeof line === 'number' ? line : undefined)
        if (result !== undefined && typeof result.catch === 'function') result.catch(() => {})
        return true
      } catch {
        return false
      }
    }

    /** Browser timers when present, so one helper serves the bundle and the vm tests. */
    function later(callback, delay) {
      const handle = (typeof window !== 'undefined' && typeof window.setTimeout === 'function')
        ? window.setTimeout(callback, delay)
        : setTimeout(callback, delay)
      // A Node timer must not hold the process open; a browser handle is a number.
      try { handle?.unref?.() } catch {}
      return handle
    }

    function cancelLater(handle) {
      if (handle === undefined) return
      try {
        if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
          window.clearTimeout(handle)
          return
        }
      } catch {}
      clearTimeout(handle)
    }

    /**
     * Which mounted quick-config host should render the dialog for a session.
     *
     * The dialog used to be handed to a host id picked from the command's own
     * idea of where it runs (`header:<sid>`), which is not mounted on a home /
     * blank session — the dialog opened into nothing. The hosts register
     * themselves instead, and the pick prefers the surface that is actually
     * there for this session.
     * @param mounted - Set of mounted host ids.
     * @param sessionId - the session the dialog was opened for.
     */
    function pickDialogHost(mounted, sessionId) {
      const hosts = mounted instanceof Set ? mounted : new Set(Array.isArray(mounted) ? mounted : [])
      const sid = typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : undefined
      const candidates = []
      if (sid !== undefined) {
        candidates.push(`header:${sid}`, `hero:${sid}`, `orchestration:${sid}`, `sidebar:${sid}`)
        for (const hostId of hosts) {
          if (typeof hostId === 'string' && hostId.endsWith(`:${sid}`)) candidates.push(hostId)
        }
      }
      candidates.push('sidebar-global')
      for (const hostId of hosts) candidates.push(hostId)
      for (const candidate of candidates) {
        if (hosts.has(candidate)) return candidate
      }
      return undefined
    }

    /**
     * Clamp the selected review round into the list actually rendered.
     *
     * A task can hold more rounds than the next task the reused panel shows, so
     * a remembered index would point past the end and the review section would
     * disappear. `-1` means "no review to show".
     */
    function clampReviewIndex(raw, length) {
      if (typeof length !== 'number' || !Number.isFinite(length) || length <= 0) return -1
      const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : length - 1
      return Math.min(Math.max(0, Math.trunc(value)), length - 1)
    }

    /** Shared client store for agy config, session preset state, and modal hosts. */
    function createConfigStore(ctx) {
      /** Upper bound of cached session configs (V1.1.1-FIX-08). */
      const MAX_CONFIG_CACHE = 200
      const cache = new Map()
      const inflight = new Map()
      /** Abort handles for loads in flight, one per key. */
      const loadControllers = new Map()
      /** Monotonic per-key load sequence: a stale response must not overwrite a newer one. */
      const loadSeq = new Map()
      const listeners = new Set()

      /**
       * Write one cache entry and enforce the LRU bound.
       *
       * A long-lived page can load a config for every session it ever shows;
       * the cache used to grow without limit. The entry just written (the
       * session being viewed) is never the one evicted.
       */
      const remember = (key, data) => {
        if (cache.has(key)) cache.delete(key)
        cache.set(key, data)
        while (cache.size > MAX_CONFIG_CACHE) {
          const oldest = cache.keys().next().value
          if (oldest === undefined || oldest === key) break
          cache.delete(oldest)
        }
      }
      let dialogState = { open: false, sessionId: undefined, hostId: undefined, focusTier: undefined }
      /** Host ids currently mounted, so the dialog can be handed to one that is. */
      const mountedHosts = new Set()
      let sidebarReady = false
      let version = 0
      let doctorState = { loading: false, report: undefined, error: undefined }

      const notify = () => {
        version += 1
        for (const fn of listeners) {
          try { fn() } catch {}
        }
      }

      const keyOf = sid => (typeof sid === 'string' && sid.length > 0 ? sid : '__global__')

      const load = async (sessionId, force = false) => {
        const key = keyOf(sessionId)
        if (!force && cache.has(key)) return cache.get(key)
        if (!force && inflight.has(key)) return inflight.get(key)
        // A forced reload supersedes whatever is in flight for this key: abort
        // the old request so its late answer cannot compete with the new one
        // (V1.1.1-FIX-08). The sequence guard below is the second line of defence
        // for hosts whose fetch ignores `signal`.
        try { loadControllers.get(key)?.abort?.() } catch {}
        const controller = typeof AbortController === 'function' ? new AbortController() : undefined
        if (controller !== undefined) loadControllers.set(key, controller)
        const seq = (loadSeq.get(key) ?? 0) + 1
        loadSeq.set(key, seq)
        const pending = fetchConfig(sessionId, controller === undefined ? undefined : { signal: controller.signal }).then((data) => {
          if (loadSeq.get(key) !== seq) return cache.get(key)
          remember(key, data)
          notify()
          return data
        }).catch(() => cache.get(key)).finally(() => {
          // Only the request that still owns the slot may clear it. A newer
          // forced load has already replaced `inflight` (and its own `.finally`
          // will do the cleaning); deleting by sequence number could orphan it.
          if (inflight.get(key) === pending) inflight.delete(key)
          if (controller !== undefined && loadControllers.get(key) === controller) loadControllers.delete(key)
        })
        inflight.set(key, pending)
        return pending
      }

      const save = async (payload) => {
        const data = await postConfig(payload)
        const key = keyOf(payload?.sessionId)
        remember(key, data)
        if (payload?.scope === 'global' || payload?.alsoSaveDefault === true || payload?.refreshModels === true) {
          // A global write changes every other session's effective routes, and
          // patching just `defaults` in place would leave their `effective` tiers
          // stale. Dropping the entry makes the next read refetch the truth.
          for (const k of [...cache.keys()]) {
            if (k === key) continue
            cache.delete(k)
          }
        }
        // An activation change alters the orchestration snapshot immediately.
        // Refresh an already-open panel instead of waiting for the next poll.
        const activationChanged = typeof payload?.active === 'boolean'
          || typeof payload?.sessionActive === 'boolean'
          || payload?.clearActive === true
          || payload?.active === null
          || payload?.activation !== undefined
          || typeof payload?.enabledByDefault === 'boolean'
          || payload?.defaultPresets !== undefined
        if (activationChanged) {
          const globalActivationChanged = payload?.scope === 'global'
            || payload?.alsoSaveDefault === true
            || payload?.activation !== undefined
            || typeof payload?.enabledByDefault === 'boolean'
            || payload?.defaultPresets !== undefined
          if (globalActivationChanged) {
            snapshotHub?.refreshAll?.()
          } else if (typeof payload?.sessionId === 'string' && payload.sessionId.length > 0) {
            snapshotHub?.refresh?.(payload.sessionId)
          }
        }
        notify()
        return data
      }

      return {
        subscribe(fn) {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        getVersion: () => version,
        peek: (sessionId) => {
          const key = keyOf(sessionId)
          const value = cache.get(key)
          if (value !== undefined) {
            // Touch: reading a session makes it the most recent entry, so the
            // bound evicts the least recently *viewed* config.
            cache.delete(key)
            cache.set(key, value)
          }
          return value
        },
        isActive: (sessionId) => cache.get(keyOf(sessionId))?.active === true,
        /** Number of cached session configs; exposed so the bound is testable. */
        cacheSize: () => cache.size,
        load,
        save,
        /** Refetch every cached session after a global default changes. */
        refreshAll() {
          for (const key of [...cache.keys()]) {
            const sid = key === '__global__' ? undefined : key
            void load(sid, true)
          }
        },
        /** One-click session (or global, without a session) activation toggle. */
        setActive(sessionId, next) {
          const payload = typeof sessionId === 'string' && sessionId.length > 0
            ? { sessionId, scope: 'session', active: next === true }
            : { scope: 'global', active: next === true }
          return save(payload)
        },
        /** Manual environment check from `/agy`; the dialog renders its result. */
        async runDoctor(sessionId) {
          doctorState = { loading: true, report: undefined, error: undefined }
          notify()
          try {
            const report = await postDoctor(sessionId)
            doctorState = { loading: false, report, error: undefined }
          } catch (error) {
            doctorState = { loading: false, report: undefined, error: String(error?.message ?? error) }
          }
          notify()
          return doctorState.report
        },
        getDoctor: () => doctorState,
        registerHost(hostId) {
          if (typeof hostId !== 'string' || hostId.length === 0) return () => {}
          mountedHosts.add(hostId)
          // An open dialog with no owner yet claims the first host that mounts.
          if (dialogState.open && dialogState.hostId === undefined) {
            dialogState = { ...dialogState, hostId }
            notify()
          }
          return () => { mountedHosts.delete(hostId) }
        },
        openDialog(sessionId, hostId, focusTier) {
          dialogState = {
            open: true,
            sessionId,
            hostId: hostId ?? pickDialogHost(mountedHosts, sessionId),
            focusTier: typeof focusTier === 'string' && focusTier.length > 0 ? focusTier : undefined,
          }
          void load(sessionId, true)
          notify()
        },
        closeDialog() {
          if (!dialogState.open) return
          dialogState = { open: false, sessionId: undefined, hostId: undefined, focusTier: undefined }
          // A doctor result belongs to the visit that produced it; the next
          // quick-config open must not show a stale diagnosis.
          doctorState = { loading: false, report: undefined, error: undefined }
          notify()
        },
        getDialog: () => dialogState,
        /** Whether the right-sidebar tab could be registered on this host. */
        sidebarReady: () => sidebarReady,
        markSidebarReady(value) {
          const next = value === true
          if (next === sidebarReady) return
          sidebarReady = next
          notify()
        },
        /**
         * Open the orchestration panel for one session.
         *
         * `openTab` targets the session the sidebar is showing; when that is not
         * this session (the panel is per-session, so this matters), the explicitly
         * scoped opener is used instead. Returns whether anything was asked of the
         * sidebar, so a control can stay quiet rather than look broken.
         */
        openPanel(sessionId) {
          const sidebar = serviceOf(ctx, 'sidebarRight')
          if (sidebar === undefined) return false
          // Scoped first: `openTab` targets whatever session the sidebar is
          // already showing, which is wrong when the caller means another
          // session (the panel is per-session). Only fall back to the
          // unscoped opener when no scoped one is available.
          if (typeof sessionId === 'string' && sessionId.length > 0 && typeof sidebar.openTabIn === 'function') {
            try {
              sidebar.openTabIn(sessionId, ORCH_TAB_KIND)
              return true
            } catch {
              // Fall through to the unscoped opener.
            }
          }
          try {
            if (typeof sidebar.openTab === 'function') {
              sidebar.openTab(ORCH_TAB_KIND)
              return true
            }
          } catch {
            // Fall through to the scoped opener.
          }
          try {
            if (typeof sidebar.openTabIn === 'function' && typeof sessionId === 'string' && sessionId.length > 0) {
              sidebar.openTabIn(sessionId, ORCH_TAB_KIND)
              return true
            }
          } catch {}
          return false
        },
      }
    }

    function useStoreVersion(store) {
      const [ver, setVer] = useState(() => store.getVersion())
      useEffect(() => store.subscribe(() => setVer(store.getVersion())), [store])
      return ver
    }

    function useConfigState(sessionId, store = configStore) {
      useStoreVersion(store)
      const state = store.peek(sessionId)
      useEffect(() => {
        // A global save (or a form-driven default change) can invalidate
        // this session's cache while the pill stays mounted. Refetch when
        // the entry is gone instead of rendering null forever.
        if (state === undefined) void store.load(sessionId, false)
      }, [sessionId, state, store])
      return state
    }

    export { COPY_FEEDBACK_MS, bindStores, cancelLater, clampReviewIndex, configStore, createConfigStore, findHostFileOpener, later, openHostFile, pickDialogHost, serviceOf, snapshotHub, useConfigState, useCopyFeedback, useStoreVersion }
