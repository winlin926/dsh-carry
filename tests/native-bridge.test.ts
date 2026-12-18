import { afterEach, expect, it, vi } from 'vitest'
import { getNativeBridge, type DshCarryNativeBridge } from '../src/shared/native-bridge.js'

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
