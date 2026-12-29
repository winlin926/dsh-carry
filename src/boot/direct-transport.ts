import { installEventSource } from './event-source.js'
import { DeferredSocket } from './deferred-socket.js'
import { createEntryTransport } from './entry-transport.js'
import { createOfflineCache } from './offline-cache.js'
import { installRouteProbe, pingRoute } from './route-probe.js'
import { remoteDirect } from '../boot-direct.js'
import { PREVIEW_WORKER_PATH, PWA_WORKER_PATH, SHELL_CACHE } from '../pwa-paths.js'
import { ASSET_REV, BOOT_VERSION_PATTERN } from '../shared/asset-patterns.js'
import versionedAsset from '../shared/versioned-asset.js'
import { browserMode } from '../shared/connection-mode.js'
import { MANAGE_PATH } from '../shared/manage-contract.js'
import {
  getNativeBridge,
  getNativeNetworkState,
  getNativeRoutePreference,
  isNativeShell,
} from '../shared/native-bridge.js'
import type { LaunchTimingMark } from './launch-timing.js'
import { createLocalRouteMemory, networkFingerprint, type NetworkHint } from './route-cache.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import type { BootContext } from './types.js'

export const INVENTORY_PATH = '/api/pluginInventory/list'

function isUnsentDirectError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'directUnsent' in error && error.directUnsent === true
}

// Background requests may use POST. They never block a switch and retain POST's no-replay rule.
function isBackgroundManagement(body: RequestInit['body']) {
  if (typeof body !== 'string') return false
  try {
    const action = JSON.parse(body)?.action
    return action === 'status' || action === 'androidAppInfo' || action === 'pushHeartbeat'
  } catch {
    return false
  }
}

export function createRoutedFetch(
  link: ReturnType<typeof remoteDirect> | undefined,
  originalFetch: typeof fetch,
  page: Pick<Location, 'href' | 'origin'>,
  networkHint?: () => NetworkHint,
  timing?: LaunchTimingMark,
) {
  let firstWriteTimed = false
  let writes = 0
  let slowReads = 0
  let lastWarning = -Infinity
  /** Every same-origin call the app makes: uploads, streaming and previews take the live line. */
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
    let target: URL
    try {
      target = new URL(url, page.href)
    } catch {
      return originalFetch(input, init)
    }
    if (target.origin !== page.origin) return originalFetch(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const safeRead = method === 'GET' || method === 'HEAD'
    const background =
      method === 'POST' &&
      (target.pathname === INVENTORY_PATH || (target.pathname === MANAGE_PATH && isBackgroundManagement(init?.body)))
    const write = !safeRead && !background
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    const useDirect = !!link?.ready && (link.line === 'direct' || (write && (await link.preferDirectForWrite())))
    if (timing && write && !firstWriteTimed) {
      firstWriteTimed = true
      timing('first_write_route', {
        direct: useDirect,
        line: link?.line ?? 'upstream',
        ready: link?.ready ?? false,
        network: networkHint?.().type,
      })
    }
    const measured = async (line: 'direct' | 'upstream') => {
      const start = performance.now()
      if (write && ++writes === 1 && typeof document !== 'undefined') {
        document.documentElement?.setAttribute?.('data-dsh-rc-writing', '')
      }
      let failed = true
      try {
        const response = await (line === 'direct' ? link!.fetch(input, init) : originalFetch(input, init))
        failed = [502, 503, 504].includes(response.status)
        return response
      } finally {
        if (write && --writes === 0 && typeof document !== 'undefined') {
          document.documentElement?.removeAttribute?.('data-dsh-rc-writing')
        }
        if (safeRead && !signal?.aborted) {
          const now = performance.now()
          const ms = now - start
          link?.sample?.(line, ms, failed)
          slowReads = failed || ms >= 1000 ? slowReads + 1 : 0
          if (slowReads >= 2 && now - lastWarning > 10_000) {
            lastWarning = now
            timing?.('route_degraded')
          }
        }
      }
    }
    if (useDirect) {
      try {
        return await measured('direct')
      } catch (error) {
        const bodyReusable = !(init?.body instanceof ReadableStream) && !(input instanceof Request && input.bodyUsed)
        const canReroute = safeRead || (isUnsentDirectError(error) && bodyReusable)
        if (!canReroute || signal?.aborted) throw error
      }
    }
    // Only a read can try the other line after an ambiguous failure. A write may already have reached the Host.
    let response: Response
    try {
      response = await measured('upstream')
    } catch (error) {
      if (signal?.aborted) throw error
      link?.invalidateUpstream()
      if (safeRead && !useDirect && link?.ready) return measured('direct')
      throw error
    }
    if ([502, 503, 504].includes(response.status)) {
      link?.invalidateUpstream()
      if (safeRead && !useDirect && link?.ready && !signal?.aborted) {
        void response.body?.cancel().catch(() => {})
        return measured('direct')
      }
    }
    return response
  }
}

export function createDirectControl(options: {
  globals: Record<string, any>
  context: BootContext | null
  originalFetch: typeof fetch
  runtime: ReturnType<typeof createRemoteRuntime>
  onMuxLost: () => void
  timing?: LaunchTimingMark
  skipOfflineLoad?: boolean
}): {
  link: ReturnType<typeof remoteDirect> | undefined
  entryFetch: typeof fetch
  unavailable: () => boolean
  usingDocument: () => boolean
  routedFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  reprobe: (line?: 'lan' | 'public') => Promise<number | undefined>
} {
  const { globals, context, originalFetch, runtime, onMuxLost, timing, skipOfflineLoad } = options
  const direct = context?.direct
  let entry = context?.entry
  let offlineCache: ReturnType<typeof createOfflineCache> | undefined
  const transport = createEntryTransport(context?.fingerprint, (next, resume, generation) => {
    entry = next
    offlineCache?.discardPending()
    link?.reconcileNetworkPolicy?.()
    runtime.changeEntry(next, resume, generation)
    if (allowDirect()) link?.checkLines(true)
  })
  const entryFetch: typeof fetch = (input, init) => {
    if (transport?.active) {
      const target = new URL(input instanceof Request ? input.url : String(input), location.href)
      if (target.origin === location.origin && /^\/(?:api|rc)\//.test(target.pathname))
        return transport.fetch(input, init)
    }
    return originalFetch(input, init)
  }
  let currentRoute: 'direct' | 'upstream' = 'upstream'
  let hadMux = false
  let lastDirectTiming = ''
  const directReadyWaiters = new Set<() => void>()

  const networkHint = (): NetworkHint => {
    const nativeState = getNativeNetworkState()
    const { connection, onLine } = navigator as Navigator & { connection?: { type?: string; effectiveType?: string } }
    const common = { entry, effectiveType: connection?.effectiveType }
    if (!nativeState) return { ...common, type: onLine === false ? 'none' : connection?.type || 'unknown' }
    const { physical, vpn } = nativeState
    return { ...common, physical, vpn, type: physical === 'unknown' && vpn ? 'vpn' : physical }
  }

  const directOverride = globals.__DSH_TEST_DIRECT__ as ReturnType<typeof remoteDirect> | undefined
  const routeMemory = createLocalRouteMemory()
  const native = isNativeShell()
  const mode = (bridge = getNativeBridge()) =>
    getNativeRoutePreference(bridge) ?? (native ? 'auto' : browserMode(context?.fingerprint))
  // Native initialization is asynchronous. Never start ICE speculatively before policy is known.
  const allowDirect = () => {
    if (transport?.active) return false
    const bridge = getNativeBridge()
    if (native && !bridge) return false
    const selected = mode(bridge)
    return selected !== 'public-only' && selected !== 'lan-only'
  }
  const localPreference = () => (mode() === 'public' ? ('public' as const) : ('lan' as const))
  const link = direct
    ? (directOverride ??
      remoteDirect({
        signalPath: direct.signal,
        fetch: (url: RequestInfo | URL, init?: RequestInit) => originalFetch(url, init),
        // Bound: the browser's timer functions throw "Illegal invocation" when called off the window.
        setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
        clearTimeout: (handle: number) => clearTimeout(handle),
        setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
        clearInterval: (handle: number) => clearInterval(handle),
        baseUrl: () => location.href,
        visible: () => !document.hidden,
        preference: () => direct.preference,
        localPreference,
        allowDirect,
        network: networkHint,
        routeMemory,
        onState: (state) => {
          runtime.reportLatency({
            directLatencyMs: state.directLatencyMs,
            upstreamLatencyMs: state.upstreamLatencyMs,
          })
          if (state.ready) {
            for (const wake of directReadyWaiters) wake()
          }
          if (state.ready && state.line === 'direct') offlineCache?.wakeLiveDial()
          if (timing) {
            // Native entry comparisons also need the live RTT of the in-page direct channel.
            const activeRtt = state.line === 'direct' ? state.directLatencyMs : undefined
            const key = `${state.ready}|${state.line}|${state.reason ?? ''}|${activeRtt ?? ''}`
            if (key !== lastDirectTiming) {
              lastDirectTiming = key
              const hint = networkHint()
              const fingerprint = networkFingerprint(hint)
              const remembered = routeMemory.read(fingerprint)?.line
              timing('direct_state', {
                ready: state.ready,
                line: state.line,
                network: hint.type ?? 'unknown',
                fingerprint,
                ...(remembered ? { remembered } : {}),
                ...(state.reason ? { reason: state.reason } : {}),
                ...(state.directLatencyMs !== undefined ? { directLatencyMs: state.directLatencyMs } : {}),
                ...(state.upstreamLatencyMs !== undefined ? { upstreamLatencyMs: state.upstreamLatencyMs } : {}),
              })
            }
          }
          if (state.line === currentRoute) return
          currentRoute = state.line
          runtime.moveCarrier(currentRoute === 'direct')
        },
        log: (line) => console.debug('[rc-direct] ' + line),
      }))
    : undefined

  const baseRoutedFetch = createRoutedFetch(link, entryFetch, location, networkHint, timing)

  const { reprobe, unavailable } = installRouteProbe(link, networkHint, baseRoutedFetch, runtime, timing, allowDirect)

  const watchMux = (
    socket: Pick<WebSocket, 'addEventListener' | 'close'>,
    route: 'lan' | 'public' | 'direct' | undefined,
  ) => {
    const redial = hadMux && route === 'lan'
    if (redial) timing?.('lan_dial')
    runtime.observeMux(socket, route, () => {
      if (hadMux) onMuxLost()
    })
    socket.addEventListener('open', () => {
      if (redial) timing?.('lan_open')
      hadMux = true
    })
    socket.addEventListener('close', () => {
      if (hadMux && route === 'lan') timing?.('lan_close')
    })
  }

  const OriginalSocket = window.WebSocket
  const openRawMux = (url: string | URL, protocols?: string | string[]) => {
    const target = new URL(String(url), location.href)
    if (link?.line === 'direct') {
      return { socket: link.socket(target.href, protocols) as unknown as WebSocket, route: 'direct' as const }
    }
    const socket = transport?.active ? transport.socket(target, protocols) : new OriginalSocket(url, protocols)
    return { socket, route: entry }
  }
  const cache = createOfflineCache({
    globals,
    fingerprint: context?.fingerprint,
    unavailable,
    liveFetch: baseRoutedFetch,
    openLiveMux: () => openRawMux(new URL('/api/remote.mux', location.href)),
    onObserveLiveMux: watchMux,
    setVirtualHydration: runtime.setVirtualHydration,
    onCutover: runtime.cutoverVirtual,
    onRevoked: onMuxLost,
    skipInitialLoad: skipOfflineLoad,
  })
  offlineCache = cache

  const routedFetch: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
    let target: URL | undefined
    try {
      target = new URL(url, location.href)
    } catch {}
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (target?.origin === location.origin) {
      const intercepted = cache.interceptFetch(target.pathname, method, input, init)
      if (intercepted) return intercepted
    }
    const pending = baseRoutedFetch(input, init)
    if (target?.origin === location.origin && method === 'POST') {
      void pending.then((response) => cache.observeFetchResponse(target.pathname, method, response)).catch(() => {})
    }
    return pending
  }
  // A comparison must never credit a fallback response to the line that failed.
  runtime.api.measureRoute = (line) => {
    if (line === 'direct' && (!link || !allowDirect() || (!link.ready && (native || !globalThis.RTCPeerConnection))))
      return
    return measure(line)
  }
  async function measure(line: 'entry' | 'direct') {
    if (unavailable()) return
    let fetchLine = entryFetch
    if (line === 'direct') {
      if (!link) return
      if (!link.ready) {
        link.resetIceBackoff(true)
        void link.start()
        if (!(await waitDirectReady(false)) || !allowDirect()) return
      }
      fetchLine = link.fetch
    }
    const result = await pingRoute(fetchLine, line === 'direct' || entry === 'lan')
    if (!result || (line === 'direct' && (!link?.ready || !allowDirect()))) return
    const key = line === 'direct' ? 'directLatencyMs' : 'upstreamLatencyMs'
    runtime.reportLatency({ ...runtime.api.getSnapshot(), [key]: result.ms })
    return result.ms
  }
  function waitDirectReady(selected = true): Promise<boolean> {
    const ready = () => Boolean(link?.ready && (!selected || link.line === 'direct'))
    if (ready()) return Promise.resolve(true)
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        clearTimeout(timer)
        directReadyWaiters.delete(wake)
        resolve(ok)
      }
      const wake = () => {
        if (ready()) finish(true)
      }
      directReadyWaiters.add(wake)
      const timer = setTimeout(() => finish(false), 5000)
    })
  }
  // Read-only diagnostics: a phone that cannot reach its own line is otherwise undebuggable.
  if (link) {
    // Browser resource timings measure completed transfers without cloning or consuming response bodies.
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('resource')) {
      const observer = new PerformanceObserver((list) => {
        for (const item of list.getEntries() as PerformanceResourceTiming[]) {
          if (item.transferSize < 65536 || item.workerStart || !item.name.startsWith(location.origin + '/')) continue
          link.sample?.('upstream', item.responseEnd - item.responseStart, false, item.transferSize)
        }
      })
      observer.observe({ type: 'resource', buffered: true })
    }
    globals.__DSH_DIRECT__ = { state: () => link.state(), ready: () => link.ready, reprobe }
    let previous = mode()
    const syncPreference = () => {
      const next = mode()
      if (next === previous) return
      previous = next
      if (allowDirect()) link.reprobe?.(next === 'auto' ? undefined : localPreference())
      else link.reconcileNetworkPolicy?.()
    }
    window.addEventListener('dsh-rc-route-preference', syncPreference)
    window.addEventListener('storage', syncPreference)
    if (native && !getNativeBridge()) {
      window.addEventListener(
        'dsh-rc-native-ready',
        () => {
          if (mode() !== previous) {
            syncPreference()
            return
          }
          previous = mode()
          if (allowDirect()) void link.start?.()
          else link.reconcileNetworkPolicy?.()
        },
        { once: true },
      )
    } else if (allowDirect()) void link.start?.()
    const checkNetwork = (wakeIce = false) => {
      if (!allowDirect()) return
      link.invalidateUpstream()
      if (wakeIce) link.resetIceBackoff?.(true)
      if (!document.hidden) link.checkLines(wakeIce)
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) checkNetwork(false)
    })
    window.addEventListener('offline', link.invalidateUpstream)
    window.addEventListener('online', () => checkNetwork(true))
    window.addEventListener('dsh-rc-network-changed', () => checkNetwork(true))

    const network = (navigator as Navigator & { connection?: EventTarget }).connection
    network?.addEventListener('change', () => checkNetwork(true))
    if (window.isSecureContext && navigator.serviceWorker) {
      const previewWorkerUrl = new URL(PREVIEW_WORKER_PATH, location.href).href
      const pwaWorkerUrl = new URL(PWA_WORKER_PATH, location.href).href
      navigator.serviceWorker.addEventListener('message', async (event) => {
        const port = event.ports[0]
        const source = event.source as ServiceWorker | null
        if (!port || (source?.scriptURL !== pwaWorkerUrl && source?.scriptURL !== previewWorkerUrl)) return
        const type = event.data?.type
        if (type !== 'dsh-direct-asset' && type !== 'dsh-preview') return
        let response: Response | undefined
        try {
          const target = new URL(event.data.url, location.href)
          if (!allowDirect()) return port.postMessage(null)
          if (type === 'dsh-direct-asset') {
            if (
              target.origin !== location.origin ||
              !versionedAsset(target, ASSET_REV, BOOT_VERSION_PATTERN) ||
              !(await waitDirectReady())
            )
              return port.postMessage(null)
          } else if (
            target.origin !== location.origin ||
            !/^\/rc\/workspace-preview\/[A-Za-z0-9_-]{43}\//.test(target.pathname)
          ) {
            return port.postMessage(null)
          }
          if (link.line !== 'direct') return port.postMessage(null)
          response = await link.fetch(target)
          if (type === 'dsh-direct-asset' && response.status !== 200) {
            void response.body?.cancel().catch(() => {})
            return port.postMessage(null)
          }
          const headerList = [...response.headers]
          const { status, body } = response
          try {
            port.postMessage({ status, headers: headerList, body }, body ? [body] : [])
          } catch (error) {
            if (!body || (error as { name?: string } | null)?.name !== 'DataCloneError') throw error
            const buffer = await response.arrayBuffer()
            port.postMessage({ status, headers: headerList, body: buffer }, [buffer])
          }
        } catch {
          void response?.body?.cancel().catch(() => {})
          port.postMessage(null)
        }
      })
    }
  }
  if (window.isSecureContext && navigator.serviceWorker) {
    let shellCached = false
    const notifyShellCached = () => {
      shellCached = true
      window.dispatchEvent(new Event('dsh-rc-shell-cached'))
    }
    const checkShellCache = () => {
      const store = typeof caches !== 'undefined' ? caches : undefined
      if (!store?.open) return
      void store
        .open(SHELL_CACHE)
        .then((bucket) => bucket.match(`${location.origin}/`, { ignoreVary: true }))
        .then((hit) => {
          if (hit) notifyShellCached()
        })
        .catch(() => {})
    }
    navigator.serviceWorker.addEventListener?.('message', (event) => {
      if ((event as MessageEvent<{ type?: string } | null>).data?.type === 'dsh-shell-cached') notifyShellCached()
    })
    navigator.serviceWorker.addEventListener?.('controllerchange', checkShellCache)
    window.addEventListener('dsh-rc-native-ready', () => {
      if (shellCached) window.dispatchEvent(new Event('dsh-rc-shell-cached'))
    })
    if (navigator.serviceWorker.controller) checkShellCache()
    void navigator.serviceWorker.register(PWA_WORKER_PATH, { scope: '/' }).catch(() => {})
  }

  // Android can report internet access on cellular while the LAN is offline.
  // A failed auxiliary handshake can otherwise hold Gecko's per-address queue.
  const waitForLan = (start: () => void, primary = false) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const cancel = () => {
      clearTimeout(timer)
      off()
      window.removeEventListener('online', resume)
      window.removeEventListener('dsh-rc-network-changed', resume)
      window.removeEventListener('dsh-rc-entry-changed', resume)
    }
    const run = () => {
      if (unavailable()) {
        timer = undefined
        return
      }
      cancel()
      start()
    }
    const resume = () => {
      if (unavailable()) return
      if (primary) timer ??= setTimeout(run, 0)
      else if (runtime.api.getSnapshot().phase === 'connected') run()
      else timer ??= setTimeout(run, 2800)
    }
    const off = runtime.api.subscribe(resume)
    if (!unavailable()) timer = setTimeout(run, primary ? 0 : 2800)
    window.addEventListener('online', resume)
    window.addEventListener('dsh-rc-network-changed', resume)
    window.addEventListener('dsh-rc-entry-changed', resume)
    return cancel
  }

  globals.WebSocket = new Proxy(OriginalSocket, {
    construct(Target, args: [string | URL, (string | string[])?]) {
      const [url, protocols] = args
      const target = new URL(String(url), location.href)
      const localSocket =
        target.host === location.host &&
        (target.protocol === 'wss:'
          ? location.protocol === 'https:'
          : target.protocol === 'ws:'
            ? location.protocol === 'http:'
            : target.origin === location.origin)
      const mux = localSocket && target.pathname === '/api/remote.mux'
      const workspace = localSocket && (target.pathname.startsWith('/api/') || target.pathname === '/rc/sse')
      if (mux) {
        const adopted = cache.takeAdoptedMux()
        if (adopted) {
          watchMux(adopted.socket, adopted.route)
          return adopted.socket
        }
        if (cache.canServeVirtualGen1()) {
          return cache.openVirtualMux(target.href)
        }
      }
      if (link?.line === 'direct' && localSocket) {
        const socket = link.socket(String(url), protocols) as unknown as WebSocket
        if (mux) {
          const tapped = cache.attachLiveTap(socket)
          watchMux(tapped, 'direct')
          return tapped
        }
        return socket
      }
      const open = () => {
        const raw = workspace && transport?.active ? transport.socket(target, protocols) : new Target(url, protocols)
        if (localSocket && !mux && entry === 'lan' && hadMux) {
          timing?.('aux_dial')
          raw.addEventListener('open', () => timing?.('aux_open'), { once: true })
        }
        if (mux) {
          const tapped = cache.attachLiveTap(raw)
          watchMux(tapped, entry)
          return tapped
        }
        return raw
      }
      // Recheck the network at dial time. The session gets the first turn after a loss.
      const recovering = native && hadMux && runtime.api.getSnapshot().phase === 'reconnecting'
      if (localSocket && entry === 'lan' && (!mux || hadMux) && (unavailable() || recovering)) {
        timing?.(mux ? 'lan_deferred' : 'aux_deferred')
        return new DeferredSocket(target.href, (start) => waitForLan(start, mux), open) as unknown as WebSocket
      }
      return open()
    },
  })

  installEventSource({
    globals,
    unavailable,
    waitForLan,
    yieldToSession: () => entry === 'lan' && hadMux && runtime.api.getSnapshot().phase === 'reconnecting',
    probe: () => {
      void link?.probe()
    },
  })

  return {
    link,
    routedFetch,
    entryFetch,
    reprobe,
    unavailable,
    usingDocument: () => !transport?.active && link?.line !== 'direct',
  }
}
