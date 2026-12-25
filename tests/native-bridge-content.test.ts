import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const source = readFileSync(
  fileURLToPath(new URL('../android/app/src/main/assets/extensions/dsh-carry-bridge/content.js', import.meta.url)),
  'utf8',
)

class FakeEvent {
  type: string
  detail?: unknown
  cancelable: boolean
  defaultPrevented = false
  constructor(type: string, init?: { detail?: unknown; cancelable?: boolean }) {
    this.type = type
    this.detail = init?.detail
    this.cancelable = Boolean(init?.cancelable)
  }
  preventDefault(): void {
    if (this.cancelable) this.defaultPrevented = true
  }
}

function loadContentScript() {
  const events: string[] = []
  const posted: unknown[] = []
  let onMessage: ((message: unknown) => void) | undefined
  let onDisconnect: (() => void) | undefined
  const listeners = new Map<string, Array<(event: FakeEvent) => void>>()
  const pageWindow = {
    Object,
    Event: FakeEvent,
    CustomEvent: FakeEvent,
    addEventListener: (type: string, fn: (event: FakeEvent) => void) => {
      const list = listeners.get(type) ?? []
      list.push(fn)
      listeners.set(type, list)
    },
    dispatchEvent: (event: FakeEvent) => {
      events.push(event.type)
      for (const fn of listeners.get(event.type) ?? []) fn(event)
      return !event.defaultPrevented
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
  const cloneInto = (value: unknown, _target: unknown) => {
    if (value && typeof value === 'object') return structuredClone(value)
    return value
  }
  new Function('window', 'browser', 'exportFunction', 'cloneInto', 'Event', source)(
    window,
    browser,
    exportFunction,
    cloneInto,
    FakeEvent,
  )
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

  expect(bridge.openAppSettings()).toBe(true)
  expect(content.posted.at(-1)).toEqual({ type: 'openAppSettings' })
  content.window.location.origin = 'https://evil.example'
  expect(bridge.openAppSettings()).toBe(false)
  content.window.location.origin = 'https://rc.example'

  expect(bridge.openAppUpdate()).toBe(true)
  expect(content.posted.at(-1)).toEqual({ type: 'openAppUpdate' })
  content.window.location.origin = 'https://evil.example'
  expect(bridge.openAppUpdate()).toBe(false)
  content.window.location.origin = 'https://rc.example'

  content.message({ type: 'networkChanged' })
  expect(content.events.at(-1)).toBe('dsh-rc-network-changed')
  content.window.location.origin = 'https://evil.example'
  expect(bridge.getDeviceName()).toBe('')
  expect(bridge.reportBootState(payload)).toBe(false)
  const before = content.events.length
  content.message({ type: 'networkChanged' })
  expect(content.events).toHaveLength(before)
})

it('forwards replyBack and backPress messages while enforcing origin checks', () => {
  const content = loadContentScript()
  content.init()
  const bridge = content.pageWindow.dshCarryNative

  bridge.replyBack('back-1', true)
  expect(content.posted).toHaveLength(0)

  // Unhandled backPress immediately replies consumed=false so Android does not wait for timeout.
  content.message({ type: 'backPress', id: 'back-2' })
  expect(content.posted.at(-1)).toEqual({ type: 'backResult', id: 'back-2', consumed: false })

  // Handled backPress via preventDefault() suppresses the immediate fallback reply even with structured cloneInto.
  content.pageWindow.addEventListener('dsh-rc-native-back', (event: FakeEvent) => {
    event.preventDefault()
  })
  const countBefore = content.posted.length
  content.message({ type: 'backPress', id: 'back-3' })
  expect(content.posted).toHaveLength(countBefore)
  bridge.replyBack('back-3', true)
  expect(content.posted.at(-1)).toEqual({ type: 'backResult', id: 'back-3', consumed: true })

  // Origin drift blocks replyBack and prevents backPress from dispatching to the page.
  content.window.location.origin = 'https://evil.example'
  const countAfterEvil = content.posted.length
  const eventsAfterEvil = content.events.length
  bridge.replyBack('back-3', true)
  content.message({ type: 'backPress', id: 'back-4' })
  expect(content.posted).toHaveLength(countAfterEvil)
  expect(content.events).toHaveLength(eventsAfterEvil)
})

it('pauses LAN retries once on cellular and resumes only when a network is back', () => {
  const content = loadContentScript()
  content.init({ lanEntry: true, networkType: 'wifi' })
  content.message({ type: 'lanUnavailable' })
  expect(content.events.at(-1)).toBe('offline')
  for (const networkType of ['cellular', 'cellular', 'none', 'wifi', 'wifi'])
    content.message({ type: 'networkChanged', networkType })
  expect(content.events.filter((type) => type === 'online' || type === 'offline')).toEqual(['offline', 'online'])
  expect(content.pageWindow.dshCarryNative.requestPublicEntry).toBeUndefined()

  const remote = loadContentScript()
  remote.init({ lanEntry: false })
  remote.message({ type: 'networkChanged', networkType: 'cellular' })
  expect(remote.events).not.toContain('offline')
})

it('offers a public switch only for entries with a paired fallback', () => {
  const content = loadContentScript()
  content.init({ lanEntry: true, canReturnToPublic: true })
  expect(content.pageWindow.dshCarryNative.requestPublicEntry()).toBe(true)
  expect(content.posted).toEqual([{ type: 'publicEntry' }])
  content.window.location.origin = 'https://other.example'
  expect(content.pageWindow.dshCarryNative.requestPublicEntry()).toBe(false)
  expect(content.posted).toHaveLength(1)
})

it('clears only dsh-rc-assets caches on clearAssetCaches and checks origin', async () => {
  const deleted: string[] = []
  const content = loadContentScript()
  content.pageWindow.caches = {
    keys: async () => ['dsh-rc-assets-v1', 'dsh-rc-assets-old', 'other-app-cache'],
    delete: async (name: string) => {
      deleted.push(name)
      return true
    },
  }
  content.init()
  content.message({ type: 'clearAssetCaches', id: 'clear-1' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(deleted).toEqual(['dsh-rc-assets-v1', 'dsh-rc-assets-old'])
  expect(content.posted.at(-1)).toEqual({ type: 'clearAssetCachesResult', id: 'clear-1', ok: true, cleared: 2 })

  // Origin drift refuses cache clearing.
  content.window.location.origin = 'https://evil.example'
  content.message({ type: 'clearAssetCaches', id: 'clear-2' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(deleted).toHaveLength(2)
})
