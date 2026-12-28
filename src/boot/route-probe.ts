import type { remoteDirect } from '../boot-direct.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import type { LaunchTimingMark } from './launch-timing.js'
import { resolveNetworkState, type NetworkHint } from './route-cache.js'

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
  link: ReturnType<typeof remoteDirect> | undefined,
  network: () => NetworkHint,
  routedFetch: typeof fetch,
  runtime: ReturnType<typeof createRemoteRuntime>,
  timing?: LaunchTimingMark,
  allowDirect: () => boolean = () => true,
) {
  const entry = () => runtime.api.getSnapshot().entry
  const unavailable = () => {
    if (navigator.onLine === false) return true
    const { physical, vpn } = resolveNetworkState(network())
    return physical === 'none' || (entry() === 'lan' && physical === 'cellular' && !vpn)
  }
  let cancelHandshake: (() => void) | undefined
  runtime.api.subscribe(() => {
    if (cancelHandshake && runtime.api.getSnapshot().phase !== 'reconnecting') {
      cancelHandshake()
      cancelHandshake = undefined
    }
  })
  let pendingProbe: AbortController | undefined
  const reprobe = async (nextLine?: 'lan' | 'public', onCarrierLost?: () => void): Promise<number | undefined> => {
    if (unavailable()) return
    if (!onCarrierLost && link && allowDirect()) link.reprobe(nextLine)
    pendingProbe?.abort()
    const controller = new AbortController()
    pendingProbe = controller
    const result = await pingRoute(routedFetch, entry() === 'lan', controller, !!onCarrierLost)
    if (pendingProbe !== controller) return
    pendingProbe = undefined
    if (!result) return
    const { ms, lost } = result
    if (!onCarrierLost && (!link || !allowDirect())) runtime.reportLatency({ upstreamLatencyMs: ms })
    if (runtime.api.getSnapshot().phase === 'reconnecting' && !document.hidden) {
      timing?.('network_reachable', { ms })
      cancelHandshake?.()
      cancelHandshake = runtime.wakeCarrier(() => !unavailable(), timing)
      if (entry() === 'lan') window.dispatchEvent(new Event('dsh-rc-lan-reachable'))
    } else if (lost && !unavailable()) {
      onCarrierLost?.()
    }
    return ms
  }

  // A network change may leave an old socket open. Only its browser-facing endpoint can check it.
  {
    let generation = 0
    let wakeTimer: ReturnType<typeof setTimeout> | undefined
    const wake = (event: Event) => {
      const id = ++generation
      clearTimeout(wakeTimer)
      cancelHandshake?.()
      cancelHandshake = undefined
      pendingProbe?.abort()
      if (document.hidden || event.type === 'offline' || unavailable()) return
      const networkTransition = event.type === 'dsh-rc-network-changed' || event.type === 'online'
      const check = async (retries: number) => {
        if (id !== generation || document.hidden || unavailable()) return
        const phase = runtime.api.getSnapshot().phase
        const onCarrierLost = networkTransition ? runtime.checkCarrier(timing) : undefined
        if (!onCarrierLost && (phase !== 'reconnecting' || (link && allowDirect()))) return
        const latency = await reprobe(undefined, onCarrierLost)
        if (id !== generation) return
        if (latency === undefined && retries > 0 && !pendingProbe) {
          wakeTimer = setTimeout(() => void check(retries - 1), 600)
        } else if (latency === undefined && retries === 0 && onCarrierLost) timing?.('route_degraded')
      }
      // Android already coalesces transport changes. A short delay merges its online event.
      wakeTimer = setTimeout(() => void check(2), event.type === 'dsh-rc-network-changed' ? 40 : 180)
    }
    window.addEventListener('dsh-rc-network-changed', wake)
    window.addEventListener('dsh-rc-entry-changed', wake)
    window.addEventListener('online', wake)
    window.addEventListener('offline', wake)
    document.addEventListener('visibilitychange', (event) => {
      if (document.hidden || entry() === 'lan') wake(event)
    })
    window.addEventListener('pageshow', (event) => {
      if (entry() === 'lan' && event.persisted) wake(event)
    })
  }

  window.addEventListener('dsh-rc-reprobe', (event) => {
    const detail = (event as CustomEvent<{ line?: 'lan' | 'public' }>).detail
    void reprobe(detail?.line)
  })
  return { reprobe, unavailable }
}
