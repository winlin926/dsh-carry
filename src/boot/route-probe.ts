import type { remoteDirect } from '../boot-direct.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import type { LaunchTimingMark } from './launch-timing.js'
import type { NetworkHint } from './route-cache.js'
import type { BootContext } from './types.js'

/** Own the single in-flight route sample and wake a lost carrier without reloading the page. */
export function installRouteProbe(
  entry: BootContext['entry'],
  link: ReturnType<typeof remoteDirect> | undefined,
  network: () => NetworkHint,
  routedFetch: typeof fetch,
  runtime: ReturnType<typeof createRemoteRuntime>,
  timing?: LaunchTimingMark,
) {
  const unavailable = () => {
    if (navigator.onLine === false) return true
    if (entry !== 'lan') return false
    const type = network().type
    return type === 'cellular' || type === 'none'
  }
  let cancelHandshake: (() => void) | undefined
  runtime.api.subscribe(() => {
    if (cancelHandshake && runtime.api.getSnapshot().phase !== 'reconnecting') {
      cancelHandshake()
      cancelHandshake = undefined
    }
  })
  let pendingProbe: AbortController | undefined
  const reprobe = async (nextLine?: 'lan' | 'public'): Promise<number | undefined> => {
    if (unavailable()) return
    if (link) {
      if (typeof link.reprobe === 'function') link.reprobe(nextLine)
      else {
        link.invalidateUpstream()
        if (!document.hidden) link.checkLines()
      }
    }
    pendingProbe?.abort()
    const controller = new AbortController()
    pendingProbe = controller
    const timeout = setTimeout(() => controller.abort(), 2500)
    const started = performance.now()
    try {
      const response = await routedFetch('/rc/ping', {
        cache: 'no-store',
        signal: controller.signal,
        redirect: 'error',
      })
      if (controller.signal.aborted || response.status !== 204) return
      const ms = Math.max(1, Math.round(performance.now() - started))
      if (!link) runtime.reportLatency({ upstreamLatencyMs: ms })
      const phase = runtime.api.getSnapshot().phase
      if (phase === 'reconnecting' && !document.hidden) {
        timing?.('network_reachable', { ms })
        cancelHandshake?.()
        cancelHandshake = runtime.wakeCarrier(() => !unavailable(), timing)
        if (entry === 'lan') window.dispatchEvent(new Event('dsh-rc-lan-reachable'))
      }
      return ms
    } catch {
      return
    } finally {
      clearTimeout(timeout)
      if (pendingProbe === controller) pendingProbe = undefined
    }
  }

  // A LAN page has no WebRTC controller. Wake the DSH carrier as soon as the entry answers.
  if (!link) {
    let generation = 0
    let wakeTimer: ReturnType<typeof setTimeout> | undefined
    const wake = (event: Event) => {
      const id = ++generation
      clearTimeout(wakeTimer)
      cancelHandshake?.()
      pendingProbe?.abort()
      if (document.hidden || event.type === 'offline' || unavailable()) return
      const check = async (retries: number) => {
        if (id !== generation || document.hidden || unavailable() || runtime.api.getSnapshot().phase !== 'reconnecting')
          return
        const latency = await reprobe()
        if (id === generation && latency === undefined && retries > 0 && !pendingProbe) {
          wakeTimer = setTimeout(() => void check(retries - 1), 600)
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
