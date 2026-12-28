import type { remoteDirect } from '../boot-direct.js'
import type { RemoteSnapshot, createRemoteRuntime } from '../remote-runtime.js'
import type { LaunchTimingMark } from './launch-timing.js'
import { resolveNetworkState, type NetworkHint } from './route-cache.js'
import type { BootContext } from './types.js'

const LAN_REPROBE_TIMEOUT_MS = 2500
const PUBLIC_REPROBE_TIMEOUT_MS = 10_000

export async function pingRoute(
  fetchLine: typeof fetch,
  local: boolean,
  controller = new AbortController(),
  checkMux = false,
) {
  const timeout = setTimeout(() => controller.abort(), local ? LAN_REPROBE_TIMEOUT_MS : PUBLIC_REPROBE_TIMEOUT_MS)
  const started = performance.now()
  try {
    const response = await fetchLine('/rc/ping', {
      cache: 'no-store',
      ...(checkMux ? { headers: { 'x-dsh-check-mux': '1' } } : {}),
      signal: controller.signal,
      redirect: 'error',
    })
    if (response.status !== 204 || controller.signal.aborted) return
    return {
      ms: Math.max(1, Math.round(performance.now() - started)),
      lost: checkMux && response.headers.get('x-dsh-mux') === 'lost',
    }
  } catch {
    return
  } finally {
    clearTimeout(timeout)
  }
}

/** Own the single in-flight route sample and wake a lost carrier without reloading the page. */
export function installRouteProbe(
  entry: BootContext['entry'],
  link: ReturnType<typeof remoteDirect> | undefined,
  network: () => NetworkHint,
  routedFetch: typeof fetch,
  runtime: ReturnType<typeof createRemoteRuntime>,
  timing?: LaunchTimingMark,
  allowDirect: () => boolean = () => true,
) {
  const unavailable = () => {
    if (navigator.onLine === false) return true
    if (entry !== 'lan') return false
    const { physical, vpn } = resolveNetworkState(network())
    return physical === 'none' || (physical === 'cellular' && !vpn)
  }
  let cancelHandshake: (() => void) | undefined
  let cancelHandshakePhase: RemoteSnapshot['phase'] | undefined
  runtime.api.subscribe(() => {
    if (cancelHandshake && runtime.api.getSnapshot().phase !== cancelHandshakePhase) {
      cancelHandshake()
      cancelHandshake = undefined
      cancelHandshakePhase = undefined
    }
  })
  let pendingProbe: AbortController | undefined
  const reprobe = async (
    nextLine?: 'lan' | 'public',
    options?: { checkZombie?: boolean },
  ): Promise<number | undefined> => {
    if (unavailable()) return
    if (link && allowDirect()) {
      if (typeof link.reprobe === 'function') link.reprobe(nextLine)
      else {
        link.invalidateUpstream()
        if (!document.hidden) link.checkLines()
      }
    }
    pendingProbe?.abort()
    const controller = new AbortController()
    pendingProbe = controller
    const timeoutMs = entry === 'lan' ? LAN_REPROBE_TIMEOUT_MS : PUBLIC_REPROBE_TIMEOUT_MS
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    const started = performance.now()
    try {
      const response = await routedFetch('/rc/ping', {
        cache: 'no-store',
        signal: controller.signal,
        redirect: 'error',
      })
      if (controller.signal.aborted || response.status !== 204) return
      const ms = Math.max(1, Math.round(performance.now() - started))
      if (!link || !allowDirect()) runtime.reportLatency({ upstreamLatencyMs: ms })
      const phase = runtime.api.getSnapshot().phase
      if (phase === 'reconnecting' && !document.hidden) {
        timing?.('network_reachable', { ms })
        cancelHandshake?.()
        cancelHandshakePhase = 'reconnecting'
        cancelHandshake = runtime.wakeCarrier(() => !unavailable(), timing)
        if (entry === 'lan') window.dispatchEvent(new Event('dsh-rc-lan-reachable'))
      } else if (phase === 'connected' && options?.checkZombie && !document.hidden) {
        // After Wi-Fi roaming or a network switch, the existing WS may still report OPEN
        // while stuck half-open on the old IP/AP. Schedule a liveness replacement check.
        cancelHandshake?.()
        cancelHandshakePhase = 'connected'
        cancelHandshake = runtime.wakeCarrier(() => !unavailable(), timing, { checkZombie: true })
      }
      return ms
    } catch {
      return
    } finally {
      clearTimeout(timeout)
      if (pendingProbe === controller) pendingProbe = undefined
    }
  }

  // A page without an allowed WebRTC controller wakes the DSH carrier as soon as the entry answers.
  {
    let generation = 0
    let wakeTimer: ReturnType<typeof setTimeout> | undefined
    const wake = (event: Event) => {
      if (link && allowDirect()) return
      const id = ++generation
      clearTimeout(wakeTimer)
      cancelHandshake?.()
      cancelHandshake = undefined
      cancelHandshakePhase = undefined
      pendingProbe?.abort()
      if (document.hidden || event.type === 'offline' || unavailable()) return
      const networkTransition = event.type === 'dsh-rc-network-changed' || event.type === 'online'
      const check = async (retries: number) => {
        if (id !== generation || document.hidden || unavailable() || (link && allowDirect())) return
        const phase = runtime.api.getSnapshot().phase
        const checkZombie = networkTransition && phase === 'connected'
        if (phase !== 'reconnecting' && !checkZombie) return
        const latency = await reprobe(undefined, { checkZombie })
        if (id !== generation) return
        if (latency === undefined && retries > 0 && !pendingProbe) {
          wakeTimer = setTimeout(() => void check(retries - 1), 600)
        } else if (
          latency === undefined &&
          retries === 0 &&
          checkZombie &&
          runtime.api.getSnapshot().phase === 'connected'
        ) {
          runtime.report('network')
        }
      }
      // Android already coalesces transport changes. A short delay merges its online event.
      wakeTimer = setTimeout(() => void check(2), event.type === 'dsh-rc-network-changed' ? 40 : 180)
    }
    window.addEventListener('dsh-rc-network-changed', wake)
    window.addEventListener('online', wake)
    window.addEventListener('offline', wake)
    document.addEventListener('visibilitychange', (event) => {
      if (document.hidden || entry === 'lan') wake(event)
    })
    window.addEventListener('pageshow', (event) => {
      if (entry === 'lan' && event.persisted) wake(event)
    })
  }

  window.addEventListener('dsh-rc-reprobe', (event) => {
    const detail = (event as CustomEvent<{ line?: 'lan' | 'public' }>).detail
    void reprobe(detail?.line)
  })
  return { reprobe, unavailable }
}
