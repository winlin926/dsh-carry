import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const source = readFileSync(
  fileURLToPath(new URL('../android/app/src/main/assets/extensions/dsh-carry-bridge/content.js', import.meta.url)),
  'utf8',
)

class FakeEvent {
  type: string
  constructor(type: string) {
    this.type = type
  }
}

function loadContentScript() {
  const events: string[] = []
  const posted: unknown[] = []
  let onMessage: ((message: unknown) => void) | undefined
  let onDisconnect: (() => void) | undefined
  const pageWindow = {
    Object,
    Event: FakeEvent,
    dispatchEvent: (event: FakeEvent) => {
      events.push(event.type)
      return true
    },
  } as Record<string, any>
  const window = {
    wrappedJSObject: pageWindow,
    location: { origin: 'https://rc.example' },
    dispatchEvent: (event: FakeEvent) => {
      events.push(event.type)
      return true
    },
  } as Record<string, any>
  const port = {
    postMessage: (message: unknown) => posted.push(message),
    onMessage: { addListener: (listener: (message: unknown) => void) => (onMessage = listener) },
    onDisconnect: { addListener: (listener: () => void) => (onDisconnect = listener) },
  }
  const browser = { runtime: { connectNative: () => port } }
  const exportFunction = (
    fn: (...args: unknown[]) => unknown,
    target: Record<string, unknown>,
    options: { defineAs: string },
  ) => {
    target[options.defineAs] = fn
  }
  new Function('window', 'browser', 'exportFunction', 'Event', source)(window, browser, exportFunction, FakeEvent)
  return {
    window,
    pageWindow,
    events,
    posted,
    init: (overrides: Record<string, unknown> = {}) =>
      onMessage?.({
        type: 'init',
        expectedOrigin: 'https://rc.example',
        bridgeVersion: 1,
        platform: 'android',
        appVersion: '1.2.2',
        bgNotifyState: '{"enabled":false,"permissionGranted":false}',
        deviceName: 'Pixel 9 Pro',
        ...overrides,
      }),
    message: (message: unknown) => onMessage?.(message),
    disconnect: () => onDisconnect?.(),
  }
}

it('exposes device name and boot reporting, and forwards native network events to the page', () => {
  const content = loadContentScript()
  content.message({ type: 'init', expectedOrigin: 'https://other.example', deviceName: 'Wrong' })
  expect(content.pageWindow.dshCarryNative).toBeUndefined()
  expect(content.events).toEqual([])

  content.init()
  const bridge = content.pageWindow.dshCarryNative
  expect(bridge).toBeDefined()
  expect(bridge.getBridgeVersion()).toBe(1)
  expect(bridge.getPlatform()).toBe('android')
  expect(bridge.getAppVersion()).toBe('1.2.2')
  expect(bridge.getDeviceName()).toBe('Pixel 9 Pro')
  expect(content.events).toContain('focus')
  expect(content.events).toContain('dsh-rc-native-ready')

  const payload = '{"stage":"updating","progress":0.5,"label":"正在更新界面组件…"}'
  expect(bridge.reportBootState(payload)).toBe(true)
  expect(content.posted.at(-1)).toEqual({ type: 'reportBootState', payload })
  expect(bridge.reportBootState(42)).toBe(false)
  expect(content.posted).toHaveLength(1)

  content.message({ type: 'networkChanged' })
  expect(content.events.at(-1)).toBe('dsh-rc-network-changed')
  content.window.location.origin = 'https://evil.example'
  expect(bridge.getDeviceName()).toBe('')
  expect(bridge.reportBootState(payload)).toBe(false)
  const before = content.events.length
  content.message({ type: 'networkChanged' })
  expect(content.events).toHaveLength(before)
})
