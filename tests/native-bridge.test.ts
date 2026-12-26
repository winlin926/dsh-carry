import { afterEach, expect, it, vi } from 'vitest'
import { getNativeBridge, getNativeNetworkState, type DshCarryNativeBridge } from '../src/shared/native-bridge.js'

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
