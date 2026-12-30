import type { remoteDirect } from '../boot-direct.js'
import type { createRemoteRuntime } from '../remote-runtime.js'
import { getNativeBridge } from '../shared/native-bridge.js'
import type { LaunchTimingMark } from './launch-timing.js'
import { resolveNetworkState, type NetworkHint } from './route-cache.js'

const LAN_REPROBE_TIMEOUT_MS = 2500
const PUBLIC_REPROBE_TIMEOUT_MS = 10_000
const WARM_RTT_MIN_MS = 50
const WARM_RTT_MAX_MS = 1000

async function pingOnce(fetchLine: typeof fetch, signal: AbortSignal, checkMux: boolean) {
  const started = performance.now()
  const response = await fetchLine('/rc/ping', {
    cache: 'no-store',
    ...(checkMux ? { headers: { 'x-dsh-check-mux': '1' } } : {}),
    signal,
    redirect: 'error',
  })
  if (response.status !== 204 || signal.aborted) return
  return {
    ms: Math.max(1, Math.round(performance.now() - started)),
    lost: checkMux && response.headers.get('x-dsh-mux') === 'lost',
  }
}

export async function pingRoute(
  fetchLine: typeof fetch,
  local: boolean,
  controller = new AbortController(),
  checkMux = false,
) {
  const timeout = setTimeout(() => controller.abort(), local ? LAN_REPROBE_TIMEOUT_MS : PUBLIC_REPROBE_TIMEOUT_MS)
  try {
    const first = await pingOnce(fetchLine, controller.signal, checkMux)
    if (!first) return
    if (!checkMux && first.ms >= WARM_RTT_MIN_MS && first.ms <= WARM_RTT_MAX_MS) {
      const warm = await pingOnce(fetchLine, controller.signal, false).catch(() => undefined)
      if (controller.signal.aborted) return
      if (warm) return { ms: Math.min(first.ms, warm.ms), lost: false }
    }
    return first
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
  entryFetch: typeof fetch,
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
  // Only successful HTTP samples can be shared with Devices. Neither a WebRTC pong nor
  // re-rendering a saved status changes when this entry was measured.
  let freshUntil = 0
  let measuring: { job: Promise<number | undefined>; controller: AbortController } | undefined
  function publishEntry(ms: number) {
    const bridge = getNativeBridge()
    if (!bridge?.reportEntryLatency) return
    freshUntil = performance.now() + 10_000
    bridge.reportEntryLatency(ms, runtime.api.getSnapshot().entryGeneration ?? 0)
  }
  function measureEntry(force = false) {
    if (force) {
      measuring?.controller.abort()
      measuring = undefined
    } else if (measuring) {
      return measuring.job
    }
    if (unavailable()) return Promise.resolve(undefined)
    const sampleAt = freshUntil
    const controller = new AbortController()
    const job = pingRoute(entryFetch, entry() === 'lan', controller).then((result) => {
      if (measuring?.controller !== controller) return
      measuring = undefined
      if (!result && freshUntil > sampleAt) return
      if (!result) freshUntil = 0
      runtime.reportLatency({ ...runtime.api.getSnapshot(), upstreamLatencyMs: result?.ms })
      if (!result) return
      publishEntry(result.ms)
      return result.ms
    })
    measuring = { job, controller }
    return job
  }
  runtime.api.ensureEntryLatency = () => {
    // The line selector already publishes its HTTP sample when the pending request succeeds.
    if (performance.now() < freshUntil || link?.probingUpstream || !getNativeBridge()?.reportEntryLatency) return
    void measureEntry()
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
    const compare = link && allowDirect()
    if (!onCarrierLost && compare) link.reprobe(nextLine)
    pendingProbe?.abort()
    const controller = new AbortController()
    pendingProbe = controller
    const result =
      onCarrierLost || compare
        ? await pingRoute(routedFetch, entry() === 'lan', controller, !!onCarrierLost)
        : { ms: await measureEntry(true), lost: false }
    if (pendingProbe !== controller) return
    pendingProbe = undefined
    if (result?.ms === undefined || controller.signal.aborted) return
    const { ms, lost } = result
    if (onCarrierLost && !compare) {
      runtime.reportLatency({ ...runtime.api.getSnapshot(), upstreamLatencyMs: ms })
      publishEntry(ms)
    }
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
      const changed = event.type !== 'visibilitychange' && event.type !== 'pageshow'
      if (document.hidden || changed) {
        measuring?.controller.abort()
        measuring = undefined
      }
      if (changed) {
        freshUntil = 0
        runtime.reportLatency({ ...runtime.api.getSnapshot(), upstreamLatencyMs: undefined })
      }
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
  return { reprobe, unavailable, measureEntry, publishEntry }
}
