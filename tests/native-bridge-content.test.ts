import { bridgeScript } from '../scripts/build-bridge.mjs'
import { expect, it, vi } from 'vitest'

const source = bridgeScript()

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

function loadContentScript(env?: { document?: unknown; MutationObserver?: unknown }) {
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
    location: { origin: 'https://rc.example', pathname: '/' },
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
  new Function(
    'window',
    'browser',
    'exportFunction',
    'cloneInto',
    'Event',
    'KeyboardEvent',
    'document',
    'MutationObserver',
    source,
  )(window, browser, exportFunction, cloneInto, FakeEvent, FakeEvent, env?.document, env?.MutationObserver)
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

it.each([
  [502, null, 'proxy'],
  [504, null, 'proxy'],
  [403, 'revoked', 'revoked'],
  [403, 'denied', 'denied'],
  [503, 'unavailable', 'unavailable'],
  [200, null, null],
  [0, null, null],
] as const)('classifies the main document HTTP %s with marker %s', (responseStatus, marker, page) => {
  const content = loadContentScript({
    document: {
      getElementById: () => ({}),
      querySelector: () => null,
      documentElement: { getAttribute: () => marker },
      addEventListener: () => {},
    },
  })
  content.window.performance = { getEntriesByType: () => [{ responseStatus }] }
  content.init()
  expect(content.posted).toEqual(page ? [{ type: 'entryError', page }] : [])
})

it('accepts an explicit revocation only for the active native origin', () => {
  const content = loadContentScript()
  content.init()
  const bridge = content.pageWindow.dshCarryNative
  expect(bridge.reportAccessRevoked()).toBe(true)
  expect(content.posted).toEqual([{ type: 'accessRevoked' }])
  content.window.location.origin = 'https://other.example'
  expect(bridge.reportAccessRevoked()).toBe(false)
  expect(content.posted).toHaveLength(1)
})

it('only forwards positive entry measurements for the current transport generation and authorized page', () => {
  const content = loadContentScript()
  content.init({ lanEntry: true })
  const bridge = content.pageWindow.dshCarryNative
  bridge.reportEntryLatency(35, 0)
  bridge.reportEntryLatency(194, 1)
  bridge.reportEntryLatency(-1, 0)
  bridge.reportEntryLatency('1', 0)
  content.window.location.origin = 'https://other.example'
  bridge.reportEntryLatency(4, 0)
  expect(content.posted).toEqual([{ type: 'entryLatency', ms: 35, lan: true }])
})

it('separates choosing a computer from leaving the session and only measures the authorized direct link', async () => {
  const content = loadContentScript()
  content.init()
  const bridge = content.pageWindow.dshCarryNative
  bridge.openHostList('pick')
  bridge.openHostList()
  expect(content.posted).toEqual([
    { type: 'openHostList', pick: true },
    { type: 'openHostList', pick: false },
  ])
  const measureRoute = vi.fn(async () => 13)
  content.pageWindow.__DSH_RC_CONNECTION__ = { measureRoute }
  content.message({ type: 'probeDirect', id: 1 })
  await vi.waitFor(() => expect(content.posted.at(-1)).toEqual({ type: 'directSample', id: 1, ms: 13 }))
  expect(measureRoute).toHaveBeenCalledWith('direct')
  delete content.pageWindow.__DSH_RC_CONNECTION__.measureRoute
  content.message({ type: 'probeDirect', id: 2 })
  await vi.waitFor(() => expect(content.posted.at(-1)).toEqual({ type: 'directSample', id: 2, ms: null }))
  content.window.location.origin = 'https://other.example'
  bridge.openHostList('pick')
  content.message({ type: 'probeDirect', id: 3 })
  await Promise.resolve()
  expect(content.posted).toHaveLength(4)
})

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
  expect(bridge.getAvailableAppVersion()).toBe('')
  content.message({ type: 'state', availableAppVersion: '1.4.1' })
  expect(bridge.getAvailableAppVersion()).toBe('1.4.1')
  expect(bridge.getDeviceName()).toBe('Pixel 9 Pro')
  expect(content.events).not.toContain('focus')
  expect(content.events).toContain('dsh-rc-native-ready')

  const payload = '{"stage":"updating","progress":0.5,"label":"正在更新界面组件…"}'
  expect(bridge.reportBootState(payload)).toBe(true)
  expect(content.posted.at(-1)).toEqual({ type: 'reportBootState', payload })
  expect(bridge.reportBootState(42)).toBe(false)
  expect(content.posted).toHaveLength(1)

  expect(bridge.openAppSettings()).toBe(true)
  expect(content.posted.at(-1)).toEqual({ type: 'openAppSettings', routes: false })
  expect(bridge.openAppSettings('routes')).toBe(true)
  expect(content.posted.at(-1)).toEqual({ type: 'openAppSettings', routes: true })
  content.window.location.origin = 'https://evil.example'
  expect(bridge.getAvailableAppVersion()).toBe('')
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

it('pauses each entry once when its network is unavailable and keeps public access on cellular', () => {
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
  for (const networkType of ['none', 'none', 'cellular', 'wifi'])
    remote.message({ type: 'networkChanged', networkType })
  expect(remote.events.filter((type) => type === 'online' || type === 'offline')).toEqual(['offline', 'online'])
})

it('keeps the last confirmed background alert setting until Android replies', () => {
  const content = loadContentScript()
  const initial = JSON.stringify({ enabled: false, permissionGranted: true })
  content.init({ bgNotifyState: initial })
  const bridge = content.pageWindow.dshCarryNative
  expect(bridge.setBackgroundNotifyEnabled(true)).toBe(true)
  expect(content.posted.at(-1)).toEqual({ type: 'setBackgroundNotifyEnabled', enabled: true })
  expect(bridge.getBackgroundNotifyState()).toBe(initial)
  const updated = JSON.stringify({ enabled: true, permissionGranted: true })
  content.message({ type: 'state', bgNotifyState: updated })
  expect(content.events.at(-1)).toBe('dsh-rc-native-state')
  expect(bridge.getBackgroundNotifyState()).toBe(updated)
})

it('offers a public switch only for entries with a paired fallback', () => {
  const content = loadContentScript()
  content.init({ lanEntry: true, canReturnToPublic: true })
  expect(content.pageWindow.dshCarryNative.requestPublicEntry()).toBe(true)
  expect(content.posted).toEqual([{ type: 'publicEntry' }])
  const oldButton = content.pageWindow.dshCarryNative.requestPublicEntry
  content.message({ type: 'state', canReturnToPublic: false })
  expect(content.events.at(-1)).toBe('dsh-rc-native-state')
  expect(content.pageWindow.dshCarryNative.requestPublicEntry).toBeUndefined()
  expect(oldButton()).toBe(false)
  expect(content.posted).toHaveLength(1)
  content.message({ type: 'state', canReturnToPublic: true })
  content.window.location.origin = 'https://other.example'
  expect(content.pageWindow.dshCarryNative.requestPublicEntry()).toBe(false)
  expect(content.posted).toHaveLength(1)
})

function createBootDomStub() {
  let phase = 'settling'
  let sessionId: string | null = null
  let hasChatRow = false

  const frame = {
    getAttribute: (name: string) => (name === 'data-phase' ? phase : null),
  }
  const row = {
    closest: (selector: string) => (selector === '[data-conversation-content]' ? main : null),
  }
  const flow = {
    closest: (selector: string) => (selector === '[data-conversation-content]' ? main : null),
    getClientRects: () => [{}],
    querySelector: () => (hasChatRow ? row : null),
  }
  const main = {
    hasAttribute: (name: string) => (name === 'data-conversation-session' ? sessionId !== null : false),
    getAttribute: (name: string) => {
      if (name === 'data-conversation-session') return sessionId
      if (name === 'data-content-phase') return phase
      return null
    },
    closest: (selector: string) => (selector === '[data-phase]' ? frame : null),
    querySelector: (selector: string) => (selector === '[data-chat-flow]' ? flow : null),
    querySelectorAll: (selector: string) => (selector === '[data-chat-flow]' ? [flow] : []),
  }

  const observers: Array<{
    callback: () => void
    observedTarget: unknown
    observedOptions: unknown
    disconnected: boolean
  }> = []

  class FakeMutationObserver {
    record: (typeof observers)[number]
    constructor(callback: () => void) {
      this.record = { callback, observedTarget: null, observedOptions: null, disconnected: false }
      observers.push(this.record)
    }
    observe(target: unknown, options: unknown): void {
      this.record.observedTarget = target
      this.record.observedOptions = options
    }
    disconnect(): void {
      this.record.disconnected = true
    }
  }

  const doc = {
    body: { nodeName: 'BODY' },
    head: { appendChild: () => {} },
    documentElement: { nodeName: 'HTML' },
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '' }),
    addEventListener: () => {},
    querySelector: (selector: string) => {
      if (selector.includes('[data-conversation-content]')) return main
      return null
    },
  }

  return {
    doc,
    FakeMutationObserver,
    observers,
    markReady: () => {
      phase = 'active'
      sessionId = 'session-1'
      hasChatRow = true
    },
  }
}

it('delays ready boot state with opening and flushes immediately via MutationObserver', async () => {
  const stub = createBootDomStub()
  const content = loadContentScript({
    document: stub.doc,
    MutationObserver: stub.FakeMutationObserver,
  })
  content.window.getComputedStyle = () => ({ visibility: 'visible' })
  content.init()
  const bridge = content.pageWindow.dshCarryNative

  const readyPayload = '{"stage":"ready"}'
  expect(bridge.reportBootState(readyPayload)).toBe(true)
  expect(content.posted).toEqual([{ type: 'reportBootState', payload: '{"stage":"opening","progress":0.95}' }])
  expect(stub.observers).toHaveLength(1)
  expect(stub.observers[0]!.observedTarget).toBe(stub.doc.body)
  expect(stub.observers[0]!.disconnected).toBe(false)

  stub.markReady()
  stub.observers[0]!.callback()
  await Promise.resolve()

  expect(content.posted).toEqual([
    { type: 'reportBootState', payload: '{"stage":"opening","progress":0.95}' },
    { type: 'reportBootState', payload: readyPayload },
  ])
  expect(stub.observers[0]!.disconnected).toBe(true)
})

it('cleans up reveal observer and timer on port disconnect', async () => {
  const stub = createBootDomStub()
  const content = loadContentScript({
    document: stub.doc,
    MutationObserver: stub.FakeMutationObserver,
  })
  content.window.getComputedStyle = () => ({ visibility: 'visible' })
  content.init()
  const bridge = content.pageWindow.dshCarryNative

  expect(bridge.reportBootState('{"stage":"ready"}')).toBe(true)
  expect(stub.observers).toHaveLength(1)
  expect(stub.observers[0]!.disconnected).toBe(false)

  content.disconnect()
  expect(stub.observers[0]!.disconnected).toBe(true)

  stub.markReady()
  stub.observers[0]!.callback()
  await Promise.resolve()
  expect(content.posted).toEqual([{ type: 'reportBootState', payload: '{"stage":"opening","progress":0.95}' }])
})

it('exposes unified getNetworkState JSON, dispatches on physical or vpn changes, and respects cellular+vpn reachability', () => {
  const content = loadContentScript()
  content.init({
    lanEntry: true,
    networkType: 'wifi',
    networkState: '{"physical":"wifi","vpn":false}',
  })
  const bridge = content.pageWindow.dshCarryNative
  expect(bridge.getNetworkType()).toBe('wifi')
  expect(bridge.getNetworkState()).toBe('{"physical":"wifi","vpn":false}')

  // VPN toggled on while on Wi-Fi dispatches dsh-rc-network-changed and keeps LAN active.
  content.message({
    type: 'networkChanged',
    networkType: 'wifi',
    networkState: '{"physical":"wifi","vpn":true}',
  })
  expect(bridge.getNetworkState()).toBe('{"physical":"wifi","vpn":true}')
  expect(content.events.at(-1)).toBe('dsh-rc-network-changed')
  expect(content.events).not.toContain('offline')

  // Cellular + VPN with LAN reachable (WireGuard/Tailscale) keeps LAN active.
  content.message({
    type: 'networkChanged',
    networkType: 'cellular',
    networkState: '{"physical":"cellular","vpn":true}',
    lanReachable: true,
  })
  expect(bridge.getNetworkState()).toBe('{"physical":"cellular","vpn":true}')
  expect(content.events).not.toContain('offline')

  // Cellular + VPN with LAN unreachable (Clash/AdGuard) pauses LAN promptly.
  content.message({
    type: 'networkChanged',
    networkType: 'cellular',
    networkState: '{"physical":"cellular","vpn":true}',
    lanReachable: false,
  })
  expect(content.events).toContain('offline')

  // Origin drift blocks getNetworkState.
  content.window.location.origin = 'https://evil.example'
  expect(bridge.getNetworkState()).toBe('')
})

it('dynamically enables requestPublicEntry when state later advertises a public fallback', () => {
  const content = loadContentScript()
  content.init({ lanEntry: true, canReturnToPublic: false })
  expect(content.pageWindow.dshCarryNative.requestPublicEntry).toBeUndefined()

  content.message({ type: 'state', canReturnToPublic: true })
  expect(typeof content.pageWindow.dshCarryNative.requestPublicEntry).toBe('function')
  expect(content.pageWindow.dshCarryNative.requestPublicEntry()).toBe(true)
  expect(content.posted).toEqual([{ type: 'publicEntry' }])
})

it('inspects and restores composer draft, attachments, uploads, and scroll position with origin checks', () => {
  const inputEvents: string[] = []
  const input = {
    tagName: 'TEXTAREA',
    value: 'half-written message',
    disabled: false,
    readOnly: false,
    dispatchEvent: (ev: FakeEvent) => inputEvents.push(ev.type),
  }
  const fileInput = { files: { length: 0 } }
  let hasUpload = false
  let visualAttachments = 0
  const flow = {
    scrollTop: 320,
    scrollHeight: 1600,
    clientHeight: 600,
    parentElement: null as unknown,
  }
  const composer = {
    querySelector: (selector: string) => {
      if (selector.includes('[data-composer-input]')) return input
      if (selector.includes('aria-busy') && hasUpload) return {}
      return null
    },
    querySelectorAll: (selector: string) => {
      if (selector === 'input[type="file"]') return [fileInput]
      if (selector.includes('data-attachment')) return Array.from({ length: visualAttachments }, () => ({}))
      return []
    },
  }
  const main = {
    getAttribute: (name: string) => {
      if (name === 'data-conversation-session') return 'sess-42'
      if (name === 'data-content-phase') return 'active'
      return null
    },
    querySelector: (selector: string) => {
      if (selector.includes('[data-composer-card]')) return composer
      if (selector.includes('[data-composer-input]')) return input
      if (selector.includes('[data-chat-flow]')) return flow
      return null
    },
  }
  const doc = {
    body: { nodeName: 'BODY' },
    head: { appendChild: () => {} },
    documentElement: { nodeName: 'HTML' },
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '' }),
    addEventListener: () => {},
    querySelector: (selector: string) => {
      if (selector.includes('[data-conversation-content]')) return main
      if (selector.includes('[data-composer-card]')) return composer
      if (selector.includes('[data-composer-input]')) return input
      if (selector.includes('[data-chat-flow]')) return flow
      return null
    },
    querySelectorAll: () => [],
  }

  const content = loadContentScript({ document: doc })
  content.window.location = { origin: 'https://rc.example', pathname: '/chat/sess-42', search: '', hash: '' }
  content.init()

  content.message({ type: 'inspectPageState', id: 'ps-1' })
  expect(content.posted.at(-1)).toMatchObject({
    type: 'pageStateResult',
    id: 'ps-1',
    recognized: true,
    path: '/chat/sess-42',
    sessionId: 'sess-42',
    draftText: 'half-written message',
    draftRestorable: true,
    attachmentCount: 0,
    attachmentsRestorable: true,
    uploading: false,
    scrollTop: 320,
    atBottom: false,
  })

  // Staged attachment and active upload are reported accurately so Android prompts instead of auto-reloading.
  visualAttachments = 2
  hasUpload = true
  content.message({ type: 'inspectPageState', id: 'ps-2' })
  expect(content.posted.at(-1)).toMatchObject({
    type: 'pageStateResult',
    id: 'ps-2',
    attachmentCount: 2,
    attachmentsRestorable: false,
    uploading: true,
  })

  // Restore writes draft and scrollTop into an empty composer/scroller on the new origin.
  input.value = ''
  flow.scrollTop = 0
  content.message({
    type: 'restorePageState',
    state: { sessionId: 'sess-42', draftText: 'restored text', scrollTop: 480, atBottom: false },
  })
  expect(input.value).toBe('restored text')
  expect(inputEvents).toContain('input')
  expect(flow.scrollTop).toBe(480)

  // Restore never overwrites a non-empty composer.
  input.value = 'already typing'
  content.message({
    type: 'restorePageState',
    state: { sessionId: 'sess-42', draftText: 'should not overwrite', scrollTop: 100, atBottom: true },
  })
  expect(input.value).toBe('already typing')
  content.message({ type: 'cancelPageStateRestore' })

  input.value = ''
  const sessionDraft = vi.fn(() => 'blocked')
  content.pageWindow.__DSH_RC_CONNECTION__ = { sessionDraft }
  const state = { sessionId: 'sess-42', draftText: 'saved draft' }
  content.message({ type: 'restorePageState', id: 'blocked', state })
  expect(sessionDraft).toHaveBeenCalledWith('sess-42', 'saved draft')
  expect(input.value).toBe('')
  expect(content.posted.at(-1)).not.toMatchObject({ id: 'blocked', ok: true })
  sessionDraft.mockReturnValue('restored')
  content.message({ type: 'restorePageState', id: 'accepted', state })
  expect(content.posted.at(-1)).toMatchObject({ id: 'accepted', ok: true, draftRestored: true })
  expect(input.value).toBe('')

  // A hidden sidebar has no row to click. Accept DSH's selection request but
  // wait for the matching composer before filling any text.
  input.value = ''
  content.pageWindow.addEventListener('dsh-rc-restore-session', (event: FakeEvent) => {
    expect(event.detail).toBe('hidden')
    event.preventDefault()
  })
  content.message({ type: 'restorePageState', id: 'hidden', state: { sessionId: 'hidden', draftText: 'private' } })
  expect(content.events.at(-1)).toBe('dsh-rc-restore-session')
  expect(input.value).toBe('')
  content.message({ type: 'cancelPageStateRestore', id: 'hidden' })

  // Origin drift blocks inspection without posting any page data.
  const postedBeforeDrift = content.posted.length
  content.window.location.origin = 'https://evil.example'
  content.message({ type: 'inspectPageState', id: 'ps-3' })
  expect(content.posted).toHaveLength(postedBeforeDrift)
})

it('reports restore results under the native id, never confirms an error page, and honours cancel', async () => {
  vi.useFakeTimers()
  // The restore deadline uses performance.now(); tie it to the fake clock the timers advance.
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
  try {
    const observers: Array<{ disconnected: boolean }> = []
    class FakeMutationObserver {
      record = { disconnected: false }
      constructor() {
        observers.push(this.record)
      }
      observe(): void {}
      disconnect(): void {
        this.record.disconnected = true
      }
    }
    const input = { tagName: 'TEXTAREA', value: '', disabled: false, readOnly: false, dispatchEvent: () => true }
    const flow = { scrollTop: 0, scrollHeight: 1600, clientHeight: 600, parentElement: null as unknown }
    const composer = {
      querySelector: (selector: string) => (selector.includes('[data-composer-input]') ? input : null),
      querySelectorAll: () => [],
    }
    const main = {
      getAttribute: (name: string) => (name === 'data-conversation-session' ? 'sess-1' : null),
      querySelector: (selector: string) => {
        if (selector.includes('[data-composer-card]')) return composer
        if (selector.includes('[data-composer-input]')) return input
        if (selector.includes('[data-chat-flow]')) return flow
        return null
      },
    }
    let workspace = false
    const doc = {
      body: { nodeName: 'BODY' },
      head: { appendChild: () => {} },
      documentElement: { nodeName: 'HTML' },
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '' }),
      addEventListener: () => {},
      querySelector: (selector: string) => {
        if (selector.includes('[data-conversation-content]')) return workspace ? main : null
        return null
      },
      querySelectorAll: () => [],
    }
    const content = loadContentScript({ document: doc, MutationObserver: FakeMutationObserver })
    content.window.location = { origin: 'https://rc.example', pathname: '/chat/sess-1', search: '', hash: '' }
    content.init()
    const state = { sessionId: 'sess-1', draftText: 'keep me', scrollTop: 300, atBottom: false }

    // A same-origin denied/error page has no workspace shell: its result is a failure, never ok.
    content.message({ type: 'restorePageState', id: 'restore-error', state })
    // The attempt loop polls every 180ms, so the 6s deadline is observed on the next tick.
    await vi.advanceTimersByTimeAsync(6500)
    expect(content.posted.at(-1)).toEqual({
      type: 'restorePageStateResult',
      id: 'restore-error',
      ok: false,
      draftRestored: false,
      scrollRestored: false,
      workspace: false,
    })
    expect(input.value).toBe('')

    // The real workspace document confirms the restore under the id native sent.
    workspace = true
    content.message({ type: 'restorePageState', id: 'restore-ok', state })
    expect(content.posted.at(-1)).toEqual({
      type: 'restorePageStateResult',
      id: 'restore-ok',
      ok: true,
      draftRestored: true,
      scrollRestored: true,
      workspace: true,
    })
    expect(input.value).toBe('keep me')
    expect(flow.scrollTop).toBe(300)

    // A shorter layout clamps scrollTop. The original session and its draft are still intact.
    Object.defineProperty(flow, 'scrollTop', { get: () => 10, set: () => {} })
    content.message({ type: 'restorePageState', id: 'reflow', state })
    await vi.advanceTimersByTimeAsync(6500)
    expect(content.posted.at(-1)).toMatchObject({
      id: 'reflow',
      ok: true,
      draftRestored: true,
      scrollRestored: false,
    })

    // Cancelling stops an in-flight attempt without posting a result for that id.
    workspace = false
    input.value = ''
    const postedBeforeCancel = content.posted.length
    content.message({ type: 'restorePageState', id: 'restore-cancel', state })
    content.message({ type: 'cancelPageStateRestore', id: 'restore-other' })
    expect(observers.at(-1)?.disconnected).toBe(false)
    content.message({ type: 'cancelPageStateRestore', id: 'restore-cancel' })
    expect(observers.at(-1)?.disconnected).toBe(true)
    await vi.advanceTimersByTimeAsync(10000)
    expect(content.posted).toHaveLength(postedBeforeCancel)
    expect(input.value).toBe('')
  } finally {
    clock.mockRestore()
    vi.useRealTimers()
  }
})

it('restricts the native bootstrap key to the active pairing page', () => {
  const content = loadContentScript()
  content.window.location.pathname = '/pair'
  content.init({ pairingBootstrapKey: 'key' })
  const bridge = content.pageWindow.dshCarryNative
  expect(bridge.getPairingBootstrapKey()).toBe('key')
  content.window.location.pathname = '/'
  expect(bridge.getPairingBootstrapKey()).toBe('')
})

it('ignores non-blocking reconnect indicator in coveringLayer while keeping real overlays blocking on backPress', () => {
  const input = { matches: () => false, getClientRects: () => [{}], closest: () => null }
  const composer: Record<string, any> = {
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ left: 0, top: 700, width: 400, height: 60 }),
    closest: (sel: string) => (sel.includes('[data-conversation-content]') ? main : null),
    contains: (node: unknown) => node === composer || node === input,
    querySelectorAll: () => [input],
  }
  const row: Record<string, any> = {
    closest: (sel: string) => (sel.includes('[data-conversation-content]') ? main : null),
  }
  const flow: Record<string, any> = {
    getClientRects: () => [{}],
    closest: (sel: string) => (sel.includes('[data-conversation-content]') ? main : null),
    querySelector: () => row,
  }
  const frame: Record<string, any> = {
    getAttribute: (name: string) => (name === 'data-phase' ? 'active' : null),
    querySelector: (sel: string) => (sel.includes('header') || sel.includes('sidebar') ? {} : null),
    querySelectorAll: () => [],
  }
  const main: Record<string, any> = {
    getAttribute: (name: string) =>
      name === 'data-conversation-session' ? 'sess-1' : name === 'data-content-phase' ? 'active' : null,
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 800 }),
    closest: (sel: string) => (sel.includes('[data-phase]') ? frame : null),
    contains: (node: unknown) => node === main || node === composer || node === flow || node === input,
    querySelectorAll: (sel: string) => {
      if (sel.includes('[data-chat-flow]')) return [flow]
      if (sel.includes('[data-composer')) return [composer]
      return []
    },
  }
  const statusButton = {
    closest: (sel: string) =>
      sel.includes('#dsh-rc-connection-status') || sel.includes('[data-dsh-rc-nonblocking]') ? {} : null,
  }
  const modalBack = {
    closest: () => null,
    getClientRects: () => [{}],
    click: vi.fn(),
  }
  const blockingModal = {
    closest: () => null,
    querySelectorAll: (sel: string) => (sel.includes('data-back') ? [modalBack] : []),
  }
  const popoverDispatched: FakeEvent[] = []
  let popoverOpen = false
  const connectionPopover: Record<string, any> = {
    id: 'dsh-rc-connection-popover',
    matches: () => false,
    closest: (sel: string) =>
      sel.includes('#dsh-rc-connection-popover') ||
      sel.includes('#dsh-rc-connection-status') ||
      sel.includes('[data-dsh-rc-nonblocking]')
        ? connectionPopover
        : null,
    getClientRects: () => (popoverOpen ? [{}] : []),
    getRootNode: () => doc,
    contains: () => false,
    querySelectorAll: () => [],
    dispatchEvent: (event: FakeEvent) => {
      popoverDispatched.push(event)
      return true
    },
  }
  let topHit: unknown = statusButton
  const doc = {
    hidden: false,
    fullscreenElement: null,
    readyState: 'complete',
    activeElement: null,
    hasFocus: () => false,
    body: { nodeName: 'BODY', hasAttribute: () => false },
    head: { appendChild: () => {} },
    documentElement: { nodeName: 'HTML' },
    getElementById: (id: string) => (id === 'dsh-rc-connection-popover' && popoverOpen ? connectionPopover : null),
    createElement: () => ({ id: '', textContent: '' }),
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: (sel: string) => (sel.includes('[data-conversation-content]') ? [main] : []),
    elementFromPoint: (_x: number, y: number) => {
      if (y > 700) return composer
      if (y === 80) return topHit
      return main
    },
  }

  const content = loadContentScript({ document: doc })
  content.window.location = { origin: 'https://rc.example', pathname: '/', href: 'https://rc.example/' }
  content.window.getComputedStyle = () => ({ visibility: 'visible', position: 'static' })
  content.window.getSelection = () => ({ isCollapsed: true, rangeCount: 0 })
  content.init()

  // Reconnect status pill at (0.5, 0.1) is ignored by coveringLayer: backPress confirms chatHome.
  content.message({ type: 'backPress', id: 'back-nonblocking' })
  expect(content.posted.at(-1)).toMatchObject({
    type: 'backResult',
    id: 'back-nonblocking',
    consumed: false,
    chatHome: 1,
  })

  // An open connection popover is NOT ignored (even if under #dsh-rc-connection-status / nonblocking):
  // Back dismisses it with Escape instead of falling through to chatHome.
  popoverOpen = true
  topHit = connectionPopover
  content.message({ type: 'backPress', id: 'back-popover' })
  expect(content.posted.at(-1)).toEqual({ type: 'backResult', id: 'back-popover', consumed: true })
  expect(popoverDispatched).toHaveLength(1)
  expect(popoverDispatched[0]?.type).toBe('keydown')
  popoverOpen = false

  // Even when only hit-tested via coveringLayer, a #dsh-rc-connection-popover node is never skipped as nonblocking.
  topHit = connectionPopover
  content.message({ type: 'backPress', id: 'back-popover-hit' })
  expect(content.posted.at(-1)).toEqual({ type: 'backResult', id: 'back-popover-hit', consumed: true })
  expect(popoverDispatched).toHaveLength(2)

  // A genuine blocking overlay at (0.5, 0.1) still consumes Back via coveringLayer.
  topHit = blockingModal
  content.message({ type: 'backPress', id: 'back-blocking' })
  expect(content.posted.at(-1)).toEqual({ type: 'backResult', id: 'back-blocking', consumed: true })
  expect(modalBack.click).toHaveBeenCalledTimes(1)
})

it('forwards dsh-rc-shell-cached for authorized HTTPS origins before or after init and rejects HTTP or drift', () => {
  const afterInit = loadContentScript()
  afterInit.init()
  afterInit.pageWindow.dispatchEvent(new FakeEvent('dsh-rc-shell-cached'))
  afterInit.pageWindow.dispatchEvent(new FakeEvent('dsh-rc-shell-cached'))
  expect(afterInit.posted).toEqual([{ type: 'shellCached', origin: 'https://rc.example' }])

  // Event fired before native init arrives is buffered and flushed immediately on init.
  const beforeInit = loadContentScript()
  beforeInit.pageWindow.dispatchEvent(new FakeEvent('dsh-rc-shell-cached'))
  expect(beforeInit.posted).toEqual([])
  beforeInit.init()
  expect(beforeInit.posted).toEqual([{ type: 'shellCached', origin: 'https://rc.example' }])

  // Plain HTTP LAN origin never reports shellCached.
  const httpLan = loadContentScript()
  httpLan.window.location.origin = 'http://192.168.1.10:43128'
  httpLan.init({ expectedOrigin: 'http://192.168.1.10:43128' })
  httpLan.pageWindow.dispatchEvent(new FakeEvent('dsh-rc-shell-cached'))
  expect(httpLan.posted).toEqual([])

  // Origin drift blocks shellCached forwarding.
  const drifted = loadContentScript()
  drifted.init()
  drifted.window.location.origin = 'https://evil.example'
  drifted.pageWindow.dispatchEvent(new FakeEvent('dsh-rc-shell-cached'))
  expect(drifted.posted).toEqual([])
})

it('promotes ready boot state immediately with zero hold when hydrated turns are already in chat flow', () => {
  const stub = createBootDomStub()
  stub.markReady()
  const content = loadContentScript({
    document: stub.doc,
    MutationObserver: stub.FakeMutationObserver,
  })
  content.window.getComputedStyle = () => ({ visibility: 'visible' })
  content.init()
  const bridge = content.pageWindow.dshCarryNative

  const readyPayload = '{"stage":"ready"}'
  expect(bridge.reportBootState(readyPayload)).toBe(true)
  expect(content.posted).toEqual([{ type: 'reportBootState', payload: readyPayload }])
  expect(stub.observers).toHaveLength(0)
})
