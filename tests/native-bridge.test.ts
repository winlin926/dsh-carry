import { afterEach, expect, it, vi } from 'vitest'
import { getNativeBridge, getNativeNetworkState, type DshCarryNativeBridge } from '../src/shared/native-bridge.js'
import { source as backgroundSource } from './fixtures/cookie-bridge.js'

function bridge(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    getBridgeVersion: () => 1,
    getPlatform: () => 'android',
    getAppVersion: () => '1.2.2',
    setKeepScreenOn: () => true,
    ...overrides,
  }
}

function withWindow(value: unknown): void {
  vi.stubGlobal('window', value)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('returns null when window or the native bridge is absent', () => {
  withWindow(undefined)
  expect(getNativeBridge()).toBeNull()
  withWindow({})
  expect(getNativeBridge()).toBeNull()
  withWindow({ dshCarryNative: null })
  expect(getNativeBridge()).toBeNull()
  withWindow({ dshCarryNative: 'bridge' })
  expect(getNativeBridge()).toBeNull()
})

it.each(['getBridgeVersion', 'getPlatform', 'getAppVersion', 'setKeepScreenOn'] as const)(
  'returns null when %s is missing or not a function',
  (method) => {
    withWindow({ dshCarryNative: bridge({ [method]: undefined }) })
    expect(getNativeBridge()).toBeNull()
    withWindow({ dshCarryNative: bridge({ [method]: 'not-a-function' }) })
    expect(getNativeBridge()).toBeNull()
  },
)

it('returns null when the bridge version is not 1', () => {
  withWindow({ dshCarryNative: bridge({ getBridgeVersion: () => 2 }) })
  expect(getNativeBridge()).toBeNull()
  withWindow({ dshCarryNative: bridge({ getBridgeVersion: () => '1' }) })
  expect(getNativeBridge()).toBeNull()
})

it('returns null when the platform is not supported', () => {
  withWindow({ dshCarryNative: bridge({ getPlatform: () => 'windows' }) })
  expect(getNativeBridge()).toBeNull()
  withWindow({ dshCarryNative: bridge({ getPlatform: () => '' }) })
  expect(getNativeBridge()).toBeNull()
})

it('returns null when the bridge throws', () => {
  const thrower = () => {
    throw new Error('bridge unavailable')
  }
  withWindow({ dshCarryNative: bridge({ getBridgeVersion: thrower }) })
  expect(getNativeBridge()).toBeNull()
  withWindow({ dshCarryNative: bridge({ getPlatform: thrower }) })
  expect(getNativeBridge()).toBeNull()
  withWindow({
    get dshCarryNative() {
      throw new Error('bridge unavailable')
    },
  })
  expect(getNativeBridge()).toBeNull()
})

it.each(['android', 'ios', 'harmony'] as const)('returns the bridge on %s', (platform) => {
  const openPreview = vi.fn(() => true)
  const openHostList = vi.fn()
  const native: DshCarryNativeBridge & Record<string, unknown> = {
    getBridgeVersion: () => 1,
    getPlatform: () => platform,
    getAppVersion: () => '1.2.2',
    setKeepScreenOn: () => true,
    openPreview,
    openHostList,
  }
  withWindow({ dshCarryNative: native })
  const resolved = getNativeBridge()
  expect(resolved).toBe(native)
  expect(resolved?.getPlatform()).toBe(platform)
  expect(resolved?.getAppVersion()).toBe('1.2.2')
  expect(resolved?.openPreview?.('https://rc.example/preview')).toBe(true)
  resolved?.openHostList?.()
  expect(openPreview).toHaveBeenCalledWith('https://rc.example/preview')
  expect(openHostList).toHaveBeenCalledOnce()
})

it('keeps v1 bridges without optional background-alert methods valid', () => {
  const legacy = bridge()
  withWindow({ dshCarryNative: legacy })
  const resolved = getNativeBridge()
  expect(resolved).toBe(legacy)
  expect(resolved?.getBackgroundNotifyState).toBeUndefined()
  expect(resolved?.setBackgroundNotifyEnabled).toBeUndefined()
})

it('passes optional v1 background-alert methods through unchanged', () => {
  const getBackgroundNotifyState = vi.fn(() => '{"enabled":true,"permissionGranted":false}')
  const setBackgroundNotifyEnabled = vi.fn((enabled: boolean) => enabled)
  const native = bridge({ getBackgroundNotifyState, setBackgroundNotifyEnabled })
  withWindow({ dshCarryNative: native })
  const resolved = getNativeBridge()
  expect(resolved).toBe(native)
  expect(resolved?.getBackgroundNotifyState?.()).toBe('{"enabled":true,"permissionGranted":false}')
  expect(resolved?.setBackgroundNotifyEnabled?.(true)).toBe(true)
  expect(resolved?.setBackgroundNotifyEnabled?.(false)).toBe(false)
  expect(getBackgroundNotifyState).toHaveBeenCalledOnce()
  expect(setBackgroundNotifyEnabled.mock.calls).toEqual([[true], [false]])
})

it('passes optional v1 device-name, app-settings and boot-state extensions through unchanged', () => {
  const getDeviceName = vi.fn(() => 'Pixel 9 Pro')
  const openAppSettings = vi.fn(() => true)
  const reportBootState = vi.fn()
  const native = bridge({ getDeviceName, openAppSettings, reportBootState })
  withWindow({ dshCarryNative: native })
  const resolved = getNativeBridge()
  expect(resolved).toBe(native)
  expect(resolved?.getDeviceName?.()).toBe('Pixel 9 Pro')
  expect(resolved?.openAppSettings?.()).toBe(true)
  expect(openAppSettings).toHaveBeenCalledOnce()
  resolved?.reportBootState?.('{"stage":"connecting","progress":null,"label":"x"}')
  expect(reportBootState).toHaveBeenCalledWith('{"stage":"connecting","progress":null,"label":"x"}')
})

it('parses getNetworkState JSON and falls back cleanly to legacy getNetworkType', () => {
  withWindow({
    dshCarryNative: bridge({
      getNetworkState: () => '{"physical":"cellular","vpn":true}',
      getNetworkType: () => 'vpn',
    }),
  })
  expect(getNativeNetworkState()).toEqual({ physical: 'cellular', vpn: true })

  // Malformed getNetworkState falls back to getNetworkType.
  withWindow({
    dshCarryNative: bridge({
      getNetworkState: () => '{bad-json',
      getNetworkType: () => 'wifi',
    }),
  })
  expect(getNativeNetworkState()).toEqual({ physical: 'wifi', vpn: false })

  // Legacy client exposing only getNetworkType('vpn') maps to unknown + vpn:true.
  withWindow({
    dshCarryNative: bridge({
      getNetworkType: () => 'vpn',
    }),
  })
  expect(getNativeNetworkState()).toEqual({ physical: 'unknown', vpn: true })

  // Client with neither method returns null.
  withWindow({ dshCarryNative: bridge() })
  expect(getNativeNetworkState()).toBeNull()
})

function loadBackground() {
  let receive!: (message: unknown) => void
  const postMessage = vi.fn()
  const cookies = {
    getAll: vi.fn(async () => []),
    set: vi.fn(async () => undefined),
    onChanged: { addListener: vi.fn() },
  }
  const webRequest = { onBeforeRequest: { addListener: vi.fn() } }
  new Function('browser', backgroundSource)({
    runtime: {
      connectNative: () => ({
        postMessage,
        onMessage: {
          addListener: (fn: typeof receive) => {
            receive = fn
          },
        },
        onDisconnect: { addListener: vi.fn() },
      }),
    },
    cookies,
    webRequest,
  })
  return { receive, postMessage, cookies, webRequest }
}

const credential = '11111111-2222-3333-4444-555555555555.abcdefghijklmnopqrstuvwxyz0123456789'

it('writes an independent scoped dsh_rc cookie for http and https origins', async () => {
  for (const [origin, secure] of [
    ['http://192.168.8.176:43128', false],
    ['https://dsh.example.com', true],
  ] as const) {
    const bg = loadBackground()
    bg.receive({ type: 'setOriginCookie', origin, credential, id: 'set-1' })
    await vi.waitFor(() =>
      expect(bg.postMessage).toHaveBeenCalledWith({ type: 'setOriginCookieResult', id: 'set-1', ok: true }),
    )
    expect(bg.cookies.set).toHaveBeenCalledExactlyOnceWith({
      url: origin + '/',
      name: 'dsh_rc',
      value: credential,
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure,
    })
  }
})

it.each([
  ['http://192.168.1.10/path', credential],
  ['https://user@192.168.1.10', credential],
  ['javascript:alert(1)', credential],
  ['http://192.168.1.10', 'short.secret'],
  ['http://192.168.1.10', 'bad id.with space secret 12345678'],
  ['http://192.168.1.10', ''],
])('refuses setOriginCookie for invalid origin or credential %s %s', async (origin, value) => {
  const bg = loadBackground()
  bg.receive({ type: 'setOriginCookie', origin, credential: value, id: 'set-bad' })
  await vi.waitFor(() =>
    expect(bg.postMessage).toHaveBeenCalledWith({ type: 'setOriginCookieResult', id: 'set-bad', ok: false }),
  )
  expect(bg.cookies.set).not.toHaveBeenCalled()
})

it('keeps mirrorCookie strictly HTTPS-to-HTTPS', async () => {
  const bg = loadBackground()
  bg.receive({ type: 'mirrorCookie', origin: 'https://dsh.example.com', toOrigin: 'http://192.168.1.10', id: 'm-1' })
  await vi.waitFor(() =>
    expect(bg.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'cookieMirrorResult', id: 'm-1', ok: false }),
    ),
  )
  expect(bg.cookies.getAll).not.toHaveBeenCalled()
  expect(bg.cookies.set).not.toHaveBeenCalled()
})

it('injects the one-time bootstrap public key only into plain HTTP LAN pairing requests', async () => {
  const bg = loadBackground()
  const listener = bg.webRequest.onBeforeRequest.addListener.mock.calls[0]?.[0] as (details: unknown) => unknown
  expect(typeof listener).toBe('function')
  expect(
    listener({
      method: 'POST',
      url: 'http://192.168.1.10/rc/pair/request',
      requestBody: { raw: [{ bytes: new TextEncoder().encode('{"token":"abc"}') }] },
    }),
  ).toBeUndefined()

  bg.receive({ type: 'setPairingBootstrapKey', origin: 'https://dsh.example.com', key: 'A'.repeat(128) })
  const modified = listener({
    method: 'POST',
    url: 'http://192.168.1.10/rc/pair/request',
    requestBody: { raw: [{ bytes: new TextEncoder().encode('{"token":"abc"}') }] },
  }) as { requestBody: { raw: Array<{ bytes: Uint8Array }> } }
  expect(JSON.parse(new TextDecoder().decode(modified.requestBody.raw[0]!.bytes))).toEqual({
    token: 'abc',
    publicBootstrapKey: 'A'.repeat(128),
  })
  expect(
    listener({
      method: 'POST',
      url: 'https://dsh.example.com/rc/pair/request',
      requestBody: { raw: [{ bytes: new TextEncoder().encode('{"token":"abc"}') }] },
    }),
  ).toBeUndefined()
})
