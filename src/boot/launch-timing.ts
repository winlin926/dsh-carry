import { getNativeBridge } from '../shared/native-bridge.js'

export type LaunchTimingMark = (event: string, detail?: Record<string, unknown>) => void

/**
 * Sends small cold-start milestone JSON payloads to the native shell. When the page boot script
 * runs before the injected bridge is ready, marks are queued and flushed on the bridge-ready event.
 * Ordinary browsers get a no-op, so the web experience is unchanged.
 */
export function createLaunchTiming(): LaunchTimingMark {
  const pending: string[] = []
  const isNativeShell = (): boolean => {
    if (typeof navigator === 'undefined') return false
    return getNativeBridge() !== null || /\bDshCarry\//.test(navigator.userAgent ?? '')
  }
  const flush = (): void => {
    const bridge = getNativeBridge()
    if (!bridge) return
    if (typeof bridge.reportLaunchTiming !== 'function') {
      pending.length = 0
      return
    }
    while (pending.length) {
      try {
        if (bridge.reportLaunchTiming(pending[0]!) === false) return
      } catch {
        return
      }
      pending.shift()
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('dsh-rc-native-ready', flush)
    window.addEventListener('focus', flush)
  }
  return (event, detail = {}) => {
    if (!isNativeShell()) return
    let payload: string
    try {
      payload = JSON.stringify({ ...detail, event, pageMs: Math.round(performance.now()) })
    } catch {
      return
    }
    if (pending.length >= 48) pending.shift()
    pending.push(payload)
    flush()
  }
}
