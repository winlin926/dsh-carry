import { DeferredSocket } from './deferred-socket.js'
import { installRouteProbe } from './route-probe.js'
import { remoteDirect } from '../boot-direct.js'
import { PREVIEW_WORKER_PATH } from '../preview-worker.js'
import { PWA_WORKER_PATH } from '../pwa-paths.js'
import { getNativeNetworkState, getNativeRoutePreference } from '../shared/native-bridge.js'
import type { LaunchTimingMark } from './launch-timing.js'
import { createLocalRouteMemory, networkFingerprint, type NetworkHint } from './route-cache.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import type { BootContext } from './types.js'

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
  let firstWriteTimed = false
  let lastDirectTiming = ''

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

  /** Every same-origin call the app makes: uploads, streaming and previews take the live line. */
  const routedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
    let sameOrigin = false
    try {
      sameOrigin = new URL(url, location.href).origin === location.origin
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
        network: networkHint().type,
      })
    }
    const isUnsentDirectError = (error: unknown): boolean =>
      Boolean(error && typeof error === 'object' && (error as { directUnsent?: unknown }).directUnsent === true)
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
        // Native bridge arrived after the 350ms fallback started blind negotiation:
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
      }, 350)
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

  // EventSource uses one authenticated WS carrier for both LAN and fixed-domain connections.
  const NativeSocket = window.WebSocket
  const NativeEventSource = globals.EventSource
  class RemoteEventSource extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSED = 2
    readonly CONNECTING = 0
    readonly OPEN = 1
    readonly CLOSED = 2
    readyState = 0
    url: string
    withCredentials: boolean
    onopen: ((event: Event) => void) | null = null
    onmessage: ((event: MessageEvent) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    private socket?: WebSocket
    private timer?: ReturnType<typeof setTimeout>
    private buffer = ''
    private lastId = ''
    private retry = 3000
    private backoff = 0
    private paused = false
    private readonly onResume = (): void => {
      if (this.readyState === 2 || document.hidden || unavailable() || (!this.paused && this.timer === undefined))
        return
      clearTimeout(this.timer)
      this.timer = undefined
      this.backoff = 0
      this.connect()
    }
    constructor(url: string | URL, init?: EventSourceInit) {
      super()
      this.url = new URL(String(url), location.href).href
      this.withCredentials = init?.withCredentials ?? false
      document.addEventListener('visibilitychange', this.onResume)
      window.addEventListener('online', this.onResume)
      window.addEventListener('dsh-rc-network-changed', this.onResume)
      this.connect()
    }
    private emit(type: string, event: Event): void {
      this.dispatchEvent(event)
      const callback =
        type === 'open'
          ? this.onopen
          : type === 'error'
            ? this.onerror
            : type === 'message'
              ? this.onmessage
              : undefined
      callback?.call(this, event as MessageEvent)
    }
    private offPriority?: () => void
    private connect(waitForSession = true): void {
      if (this.readyState === 2 || this.offPriority) return
      this.paused = unavailable()
      if (this.paused) return
      // Gecko serializes handshakes per address. Let the session go first after
      // Wi-Fi returns, with a deadline for hosts that never bind the session API.
      if (waitForSession && context?.entry === 'lan' && hadMux && runtime.api.getSnapshot().phase === 'reconnecting') {
        const start = () => {
          this.offPriority = undefined
          this.connect(false)
        }
        this.offPriority = waitForLan(start)
        return
      }
      const url = new URL('/rc/sse', location.href)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const source = new URL(this.url)
      url.searchParams.set('path', source.pathname + source.search)
      if (this.lastId) url.searchParams.set('lastEventId', this.lastId)
      const socket = new NativeSocket(url)
      this.socket = socket
      socket.onmessage = (event) => {
        let frame: { type?: string; data?: string; retryable?: boolean }
        try {
          frame = JSON.parse(event.data)
        } catch {
          return
        }
        if (frame.type === 'ready') {
          this.readyState = 1
          this.backoff = 0
          this.emit('open', new Event('open'))
          return
        }
        if (frame.type === 'error') {
          if (!frame.retryable) this.close()
          this.emit('error', new Event('error'))
          return
        }
        if (frame.type !== 'chunk' || typeof frame.data !== 'string') return
        this.buffer += frame.data
        for (;;) {
          const match = /\r\n\r\n|\n\n|\r\r/.exec(this.buffer)
          if (!match) break
          const text = this.buffer.slice(0, match.index)
          this.buffer = this.buffer.slice(match.index + match[0].length)
          let type = 'message'
          const data: string[] = []
          for (const line of text.split(/\r\n|\r|\n/)) {
            const colon = line.indexOf(':')
            const field = colon < 0 ? line : line.slice(0, colon)
            const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
            if (field === 'data') data.push(value)
            else if (field === 'event') type = value || 'message'
            else if (field === 'id' && !value.includes('\0')) this.lastId = value
            else if (field === 'retry' && /^\d+$/.test(value))
              this.retry = Math.min(30000, Math.max(500, Number(value)))
          }
          if (data.length)
            this.emit(
              type,
              new MessageEvent(type, { data: data.join('\n'), lastEventId: this.lastId, origin: location.origin }),
            )
        }
      }
      socket.onerror = () => this.emit('error', new Event('error'))
      // A sleeping computer or a restarting Host comes back in minutes, not in one fixed interval:
      // every failed attempt waits twice as long as the one before, up to 30s, and a live
      // connection resets the wait.
      socket.onclose = () => {
        if (this.readyState !== 2) {
          this.readyState = 0
          this.buffer = ''
          this.backoff = Math.min(30000, this.backoff ? this.backoff * 2 : this.retry)
          if (link) void link.probe()
          this.timer = setTimeout(() => {
            this.timer = undefined
            this.connect()
          }, this.backoff)
        }
      }
    }
    close(): void {
      this.readyState = 2
      this.offPriority?.()
      this.offPriority = undefined
      clearTimeout(this.timer)
      this.timer = undefined
      document.removeEventListener('visibilitychange', this.onResume)
      window.removeEventListener('online', this.onResume)
      window.removeEventListener('dsh-rc-network-changed', this.onResume)
      this.socket?.close()
    }
  }
  globals.EventSource = new Proxy(RemoteEventSource, {
    construct(_Target, args: [string | URL, EventSourceInit?]) {
      const [url, init] = args
      const resolved = new URL(String(url), location.href).href
      // The carrier only carries this origin. Anywhere else the browser's own EventSource owns the
      // cross-origin rules: it reports a refusal as an error event and honours CORS.
      if (new URL(resolved).origin !== location.origin) return new NativeEventSource(url, init)
      return new RemoteEventSource(url, init)
    },
  })

  return { link, routedFetch, reprobe }
}
