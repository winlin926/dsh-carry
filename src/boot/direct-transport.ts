import { installEventSource } from './event-source.js'
import { DeferredSocket } from './deferred-socket.js'
import { installRouteProbe } from './route-probe.js'
import { remoteDirect } from '../boot-direct.js'
import { PREVIEW_WORKER_PATH } from '../preview-worker.js'
import { PWA_WORKER_PATH } from '../pwa-paths.js'
import {
  ASSET_REV,
  BOOT_VERSION_PATTERN,
  HASHED_ASSET_PATH,
  PACKAGE_HASHED_ASSET_PATH,
} from '../shared/asset-patterns.js'
import { getNativeNetworkState, getNativeRoutePreference } from '../shared/native-bridge.js'
import type { LaunchTimingMark } from './launch-timing.js'
import { createLocalRouteMemory, networkFingerprint, type NetworkHint } from './route-cache.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import type { BootContext } from './types.js'

function isUnsentDirectError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'directUnsent' in error && error.directUnsent === true
}

function isAllowedDirectAsset(url: URL, origin: string): boolean {
  if (url.origin !== origin) return false
  let pathname = url.pathname
  for (let i = 0; i < 3; i++) {
    let next: string
    try {
      next = decodeURIComponent(pathname)
    } catch {
      return false
    }
    if (next === pathname) break
    pathname = next
  }
  if (/[\\\x00-\x1f]/.test(pathname) || pathname.startsWith('//')) return false
  if (pathname.split('/').some((part) => part === '.' || part === '..')) return false
  const lower = pathname.toLowerCase()
  if (/^\/(?:api|v1|\.well-known|pair)(?:\/|$)/.test(lower)) return false
  if (/^\/rc(?:\/|$)/.test(lower)) {
    if (lower !== '/rc/boot.js') return false
    const v = url.searchParams.get('v')
    return !!v && BOOT_VERSION_PATTERN.test(v)
  }
  const rev = url.searchParams.get('rev')
  if (rev && ASSET_REV.test(rev)) return true
  return HASHED_ASSET_PATH.test(pathname) || PACKAGE_HASHED_ASSET_PATH.test(pathname)
}

export function createRoutedFetch(
  link: ReturnType<typeof remoteDirect> | undefined,
  originalFetch: typeof fetch,
  page: Pick<Location, 'href' | 'origin'>,
  networkHint?: () => NetworkHint,
  timing?: LaunchTimingMark,
) {
  let firstWriteTimed = false
  /** Every same-origin call the app makes: uploads, streaming and previews take the live line. */
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
    let sameOrigin = false
    try {
      sameOrigin = new URL(url, page.href).origin === page.origin
    } catch {
      return originalFetch(input, init)
    }
    if (!sameOrigin || !link) return originalFetch(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const safeRead = method === 'GET' || method === 'HEAD'
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    const useDirect = link.ready && (link.line === 'direct' || (!safeRead && (await link.preferDirectForWrite())))
    if (timing && !safeRead && !firstWriteTimed) {
      firstWriteTimed = true
      timing('first_write_route', {
        direct: useDirect,
        line: link.line,
        ready: link.ready,
        network: networkHint?.().type,
      })
    }
    if (useDirect) {
      try {
        return await link.fetch(input, init)
      } catch (error) {
        const bodyReusable = !(init?.body instanceof ReadableStream) && !(input instanceof Request && input.bodyUsed)
        const canReroute = safeRead || (isUnsentDirectError(error) && bodyReusable)
        if (!canReroute || signal?.aborted) throw error
      }
    }
    // Only a read can try the other line after an ambiguous failure. A write may already have reached the Host.
    let response: Response
    try {
      response = await originalFetch(input, init)
    } catch (error) {
      if (signal?.aborted) throw error
      link.invalidateUpstream()
      if (safeRead && !useDirect && link.ready) return link.fetch(input, init)
      throw error
    }
    if ([502, 503, 504].includes(response.status)) {
      link.invalidateUpstream()
      if (safeRead && !useDirect && link.ready && !signal?.aborted) {
        void response.body?.cancel().catch(() => {})
        return link.fetch(input, init)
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
}): {
  link: ReturnType<typeof remoteDirect> | undefined
  routedFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  reprobe: (line?: 'lan' | 'public') => Promise<number | undefined>
} {
  const { globals, context, originalFetch, runtime, onMuxLost, timing } = options
  const direct = context?.direct
  let currentRoute: 'direct' | 'upstream' = 'upstream'
  const upstream = new Set<WebSocket>()
  let hadMux = false
  let lastDirectTiming = ''
  const directReadyWaiters = new Set<(ready: boolean) => void>()

  const networkHint = (): NetworkHint => {
    const nativeState = getNativeNetworkState()
    const nav =
      typeof navigator === 'undefined'
        ? undefined
        : (navigator as Navigator & {
            connection?: { type?: string; effectiveType?: string }
          })
    const connection = nav?.connection
    const effectiveType = typeof connection?.effectiveType === 'string' ? connection.effectiveType : undefined
    if (nativeState) {
      const type = nativeState.physical === 'unknown' && nativeState.vpn ? 'vpn' : nativeState.physical
      return {
        type,
        physical: nativeState.physical,
        vpn: nativeState.vpn,
        entry: context?.entry,
        ...(effectiveType ? { effectiveType } : {}),
      }
    }
    const type =
      nav?.onLine === false
        ? 'none'
        : typeof connection?.type === 'string' && connection.type
          ? connection.type
          : 'unknown'
    return { type, entry: context?.entry, ...(effectiveType ? { effectiveType } : {}) }
  }

  const directOverride = globals.__DSH_TEST_DIRECT__ as ReturnType<typeof remoteDirect> | undefined
  const routeMemory = createLocalRouteMemory()
  const localPreference = () => {
    const pref = getNativeRoutePreference()
    return pref === 'auto' ? 'lan' : pref
  }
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
        network: networkHint,
        routeMemory,
        onState: (state) => {
          runtime.reportLatency({
            directLatencyMs: state.directLatencyMs,
            upstreamLatencyMs: state.upstreamLatencyMs,
          })
          if (state.line === 'direct') {
            for (const wake of directReadyWaiters) wake(true)
            directReadyWaiters.clear()
          }
          if (timing) {
            const key = `${state.ready}|${state.line}|${state.reason ?? ''}`
            if (key !== lastDirectTiming) {
              lastDirectTiming = key
              const hint = networkHint()
              const fingerprint = networkFingerprint(hint)
              timing('direct_state', {
                ready: state.ready,
                line: state.line,
                network: hint.type ?? 'unknown',
                fingerprint,
                ...(routeMemory.read(fingerprint)?.line ? { remembered: routeMemory.read(fingerprint)!.line } : {}),
                ...(state.reason ? { reason: state.reason } : {}),
                ...(state.directLatencyMs !== undefined ? { directLatencyMs: state.directLatencyMs } : {}),
                ...(state.upstreamLatencyMs !== undefined ? { upstreamLatencyMs: state.upstreamLatencyMs } : {}),
              })
            }
          }
          if (state.line === currentRoute) return
          currentRoute = state.line
          setTimeout(moveSockets, 0)
        },
        log: (line: string) => {
          try {
            console.debug('[rc-direct] ' + line)
          } catch {
            /* a missing console is not a failure */
          }
        },
      }))
    : undefined

  // Sockets that opened before the direct line was usable: when it becomes usable they are closed
  // so the app's own reconnect logic opens them again on the direct channel. Without this the
  // stream carrier stays on the entry the page arrived through, and dies with it.
  const moveSockets = (): void => {
    if (link?.line !== 'direct') {
      link?.reconnectSockets()
      return
    }
    for (const socket of upstream) socket.close()
    upstream.clear()
  }

  const routedFetch = createRoutedFetch(link, originalFetch, location, networkHint, timing)

  const { reprobe, unavailable } = installRouteProbe(context?.entry, link, networkHint, routedFetch, runtime, timing)
  // Read-only diagnostics: a phone that cannot reach its own line is otherwise undebuggable.
  if (link) {
    globals.__DSH_DIRECT__ = { state: () => link.state(), ready: () => link.ready, reprobe }
    // Start the LAN handshake immediately so it overlaps module loading instead of waiting for page load.
    // In the native shell wait briefly for the injected bridge's transport label: starting blind on
    // cellular would create a doomed WebRTC attempt before we know Wi-Fi is unavailable.
    const startDirect = (): void => {
      if (typeof link.start !== 'function') return
      try {
        void Promise.resolve(link.start()).catch(() => {})
      } catch {
        /* start() reports its own failures */
      }
    }
    const waitDirectReady = (timeoutMs = 5000): Promise<boolean> =>
      new Promise((resolve) => {
        if (link.line === 'direct' && link.ready) {
          resolve(true)
          return
        }
        let done = false
        const finish = (ready: boolean) => {
          if (done) return
          done = true
          clearTimeout(timer)
          directReadyWaiters.delete(finish)
          resolve(ready)
        }
        directReadyWaiters.add(finish)
        const timer = setTimeout(() => finish(link.line === 'direct' && link.ready), timeoutMs)
      })
    let previous = localPreference() ?? direct?.preference
    const syncPreference = () => {
      const next = localPreference() ?? direct?.preference
      if (next === previous) return
      previous = next
      link.reprobe?.(next)
    }
    window.addEventListener('dsh-rc-route-preference', syncPreference)
    window.addEventListener('dsh-rc-native-ready', syncPreference, { once: true })
    const nativeShell = typeof navigator !== 'undefined' && /\bDshCarry\//.test(navigator.userAgent ?? '')
    const nativeNetworkReady = getNativeNetworkState() !== null
    if (!nativeShell || nativeNetworkReady) {
      startDirect()
    } else {
      let started = false
      let fallbackTimer: ReturnType<typeof setTimeout> | undefined
      const onNativeReady = (): void => {
        clearTimeout(fallbackTimer)
        fallbackTimer = undefined
        if (!started) {
          started = true
          startDirect()
          return
        }
        // Native bridge arrived after the fallback started blind negotiation:
        // re-evaluate network policy now and abort doomed ICE on cellular/offline.
        if (typeof link.reconcileNetworkPolicy === 'function') {
          link.reconcileNetworkPolicy()
        } else {
          link.checkLines?.()
        }
      }
      window.addEventListener('dsh-rc-native-ready', onNativeReady, { once: true })
      fallbackTimer = setTimeout(() => {
        fallbackTimer = undefined
        if (started) return
        started = true
        startDirect()
      }, 0)
    }
    const checkNetwork = (wakeIce = false) => {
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
      navigator.serviceWorker.addEventListener('message', (event) => {
        const port = event.ports[0]
        const source = event.source as ServiceWorker | null
        if (!port || (source?.scriptURL !== pwaWorkerUrl && source?.scriptURL !== previewWorkerUrl)) return
        if (event.data?.type === 'dsh-direct-asset') {
          void (async () => {
            const target = new URL(String(event.data.url), location.href)
            if (!isAllowedDirectAsset(target, location.origin)) return null
            const ready = link.line === 'direct' && link.ready ? true : await waitDirectReady(5000)
            if (!ready || link.line !== 'direct') return null
            const response = await link.fetch(target)
            if (response.status !== 200) return null
            return { status: response.status, headers: [...response.headers], body: response.body }
          })().then(
            (result) => {
              try {
                port.postMessage(result, result?.body ? [result.body] : [])
              } catch {
                port.postMessage(null)
              }
            },
            () => port.postMessage(null),
          )
          return
        }
        if (
          !port ||
          (source?.scriptURL !== pwaWorkerUrl && source?.scriptURL !== previewWorkerUrl) ||
          event.data?.type !== 'dsh-preview'
        )
          return
        if (link.line !== 'direct') {
          port.postMessage(null)
          return
        }
        void (async () => {
          const target = new URL(String(event.data.url), location.href)
          if (
            target.origin !== location.origin ||
            !/^\/rc\/workspace-preview\/[A-Za-z0-9_-]{43}\//.test(target.pathname)
          )
            return null
          const response = await link.fetch(target)
          return { status: response.status, headers: [...response.headers], body: response.body }
        })().then(
          (result) => {
            try {
              port.postMessage(result, result?.body ? [result.body] : [])
            } catch {
              port.postMessage(null)
            }
          },
          () => port.postMessage(null),
        )
      })
      void navigator.serviceWorker.register(PWA_WORKER_PATH, { scope: '/' }).catch(() => {})
    }
  } else if (window.isSecureContext && navigator.serviceWorker) {
    void navigator.serviceWorker.register(PWA_WORKER_PATH, { scope: '/' }).catch(() => {})
  }

  let lanSettlingUntil = 0
  const watchMux = (socket: Pick<WebSocket, 'addEventListener'>, route: 'lan' | 'public' | 'direct' | undefined) => {
    const redial = hadMux && route === 'lan'
    let opened = false
    if (redial) timing?.('lan_dial')
    runtime.observeMux(socket, route)
    socket.addEventListener('open', () => {
      if (redial) timing?.('lan_open')
      opened = true
      hadMux = true
    })
    socket.addEventListener('close', () => {
      if (hadMux && route === 'lan') {
        if (opened && /\bDshCarry\//.test(navigator.userAgent ?? '')) lanSettlingUntil = performance.now() + 1200
        timing?.('lan_close')
      }
      if (hadMux) onMuxLost()
    })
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
    if (!unavailable()) timer = setTimeout(run, primary ? Math.max(0, lanSettlingUntil - performance.now()) : 2800)
    window.addEventListener('online', resume)
    window.addEventListener('dsh-rc-network-changed', resume)
    return cancel
  }

  const OriginalSocket = window.WebSocket
  globals.WebSocket = new Proxy(OriginalSocket, {
    construct(Target, args: [string | URL, (string | string[])?]) {
      const [url, protocols] = args
      // A same-origin socket rides the direct line while it is up; anything else is a plain socket.
      const target = new URL(String(url), location.href)
      const localSocket =
        target.host === location.host &&
        (target.protocol === 'wss:'
          ? location.protocol === 'https:'
          : target.protocol === 'ws:'
            ? location.protocol === 'http:'
            : target.origin === location.origin)
      const mux = localSocket && target.pathname === '/api/remote.mux'
      if (link?.line === 'direct' && localSocket) {
        const socket = link.socket(String(url), protocols)
        if (mux) watchMux(socket, 'direct')
        return socket as unknown as WebSocket
      }
      const open = () => {
        const socket = new Target(url, protocols)
        if (localSocket && !mux && context?.entry === 'lan' && hadMux) {
          timing?.('aux_dial')
          socket.addEventListener('open', () => timing?.('aux_open'), { once: true })
        }
        if (localSocket) upstream.add(socket)
        socket.addEventListener('close', () => {
          upstream.delete(socket)
        })
        if (mux) watchMux(socket, context?.entry)
        return socket
      }
      // A socket can fail before Android reports that Wi-Fi disappeared.
      // Do not race the transport notification with a dial over cellular.
      if (
        localSocket &&
        context?.entry === 'lan' &&
        (!mux || hadMux) &&
        (unavailable() || performance.now() < lanSettlingUntil)
      ) {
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
    yieldToSession: () => context?.entry === 'lan' && hadMux && runtime.api.getSnapshot().phase === 'reconnecting',
    probe: () => {
      void link?.probe()
    },
  })

  return { link, routedFetch, reprobe }
}
