// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { isRemotePanelMounted, useRemotePanel } from '../src/client/useRemotePanel.js'
import { useMobileAndroidApp } from '../src/client/components/useMobileAndroidApp.js'
import { useMobilePush } from '../src/client/components/useMobilePush.js'
import { PUSH_ENABLED_KEY, ANDROID_UPDATE_DISMISSED_PREFIX } from '../src/client/components/mobile-control-helpers.js'
import { panelStatus } from './fixtures/panel-status.js'
import type { DshCarryNativeBridge } from '../src/shared/native-bridge.js'

const manager = () => null
const text = (_zh: string, en: string) => en
function transport(fetch: typeof globalThis.fetch) {
  vi.stubGlobal('__DSH_TRANSPORT__', { fetch })
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('keeps a completed command ahead of an older poll, rejects duplicate actions and stops polling on unmount', async () => {
  vi.useFakeTimers()
  const initial = Promise.withResolvers<Response>()
  const action = Promise.withResolvers<Response>()
  const network = vi.fn<typeof fetch>().mockReturnValueOnce(initial.promise).mockReturnValueOnce(action.promise)
  transport(network)
  const { result, unmount } = renderHook(() => useRemotePanel(manager))
  expect(isRemotePanelMounted()).toBe(true)
  expect(network).toHaveBeenCalledTimes(1)
  const newer = { ...panelStatus(), requests: [], expiresAt: undefined, hostAlias: 'newer' }
  await act(async () => {
    const first = result.current.act('start')
    expect(await result.current.act('start')).toBe(false)
    action.resolve(Response.json(newer))
    expect(await first).toBe(true)
    initial.resolve(Response.json(panelStatus()))
  })
  expect(network).toHaveBeenCalledTimes(2)
  expect(result.current.state?.hostAlias).toBe('newer')
  expect(result.current.workingAction).toBe('')
  unmount()
  expect(isRemotePanelMounted()).toBe(false)
  await vi.advanceTimersByTimeAsync(31000)
  expect(network).toHaveBeenCalledTimes(2)
})

it('leaves no periodic work while off and resumes polling when remote control starts', async () => {
  vi.useFakeTimers()
  const active = { ...panelStatus(), requests: [], expiresAt: undefined, phase: 'ready' }
  const inactive = { ...active, enabled: false, phase: 'off', links: [] }
  const network = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(inactive))
    .mockResolvedValueOnce(Response.json(active))
    .mockResolvedValueOnce(Response.json(active))
    .mockResolvedValueOnce(Response.json({ stopped: true }))
    .mockResolvedValueOnce(Response.json(inactive))
  transport(network)
  const lookup = vi.fn(manager)
  const { result } = renderHook(() => useRemotePanel(lookup))
  const elapse = async (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms))
  await elapse(0)
  lookup.mockClear()
  await elapse(3_600_000)
  expect(lookup).not.toHaveBeenCalled()
  expect(network).toHaveBeenCalledOnce()
  await act(async () => {
    await result.current.act('start')
  })
  await elapse(5000)
  expect(network).toHaveBeenCalledTimes(3)
  await act(async () => {
    await result.current.act('stop')
  })
  await elapse(3_600_000)
  expect(result.current.state?.enabled).toBe(false)
  expect(network.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).action)).toEqual([
    'status',
    'start',
    'status',
    'stop',
    'status',
  ])
})

it('finishes an in-flight command when the host replaces its locale service', async () => {
  const action = Promise.withResolvers<Response>()
  const state = { ...panelStatus(), expiresAt: undefined }
  const snapshot = { revision: 1 }
  const locale = { resolveText: () => 'en', subscribe: () => () => {}, getSnapshot: () => snapshot }
  transport(vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(state)).mockReturnValueOnce(action.promise))
  const { result, rerender } = renderHook((language) => useRemotePanel(manager, language), { initialProps: locale })
  await waitFor(() => expect(result.current.state).toBeTruthy())
  let pending: Promise<boolean>
  act(() => {
    pending = result.current.act('start')
  })
  rerender({ ...locale })
  await act(async () => {
    action.resolve(Response.json(state))
    expect(await pending).toBe(true)
  })
  expect(result.current.workingAction).toBe('')
})

it('pauses hidden polling, recovers a failed read and renews an expired idle ticket once', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  const expired = { ...panelStatus(), expiresAt: 1, requests: [] }
  const network = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json(expired))
    .mockResolvedValueOnce(Response.json({ ...expired, expiresAt: Date.now() + 60000 }))
  transport(network)
  const { result } = renderHook(() => useRemotePanel(manager))
  expect(network).not.toHaveBeenCalled()
  hidden.mockReturnValue(false)
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(result.current.statusError).toContain('offline')
  await act(async () => {
    await result.current.refresh()
  })
  await waitFor(() => expect(result.current.expired).toBe(false))
  expect(result.current.statusError).toBe('')
  expect(network.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).action)).toEqual([
    'status',
    'status',
    'refresh',
  ])
})

it('retains push on a failed unsubscribe, then synchronizes local flags on acceptance', async () => {
  const command = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const push = {
    supported: true,
    secureContextRequired: false,
    subscription: { enabled: true, approvals: true, taskComplete: true },
  }
  const { result } = renderHook(() => useMobilePush({ push, disabled: false, secureContext: true, act: command, text }))
  expect(localStorage.getItem(PUSH_ENABLED_KEY)).toBe('1')
  await act(() => result.current.handleTogglePush(false))
  // Host errors are rendered once by the panel. This hook reports browser failures.
  expect(result.current.pushError).toBe('')
  expect(localStorage.getItem(PUSH_ENABLED_KEY)).toBe('1')
  await act(() => result.current.handleTogglePush(false))
  expect(command).toHaveBeenCalledWith('pushUnsubscribe')
  expect(localStorage.getItem(PUSH_ENABLED_KEY)).toBe('0')
  expect(result.current.pushError).toBe('')
})

it('refreshes native permission on focus, dismisses only the offered version and detaches the listener', async () => {
  const notify = vi.fn(() => JSON.stringify({ enabled: false, permissionGranted: false }))
  const bridge: DshCarryNativeBridge = {
    getBridgeVersion: () => 1,
    getPlatform: () => 'android',
    getAppVersion: () => '1.0.0',
    setKeepScreenOn: () => true,
    getBackgroundNotifyState: notify,
    setBackgroundNotifyEnabled: () => true,
  }
  transport(async () => Response.json({ ok: true, status: 'available', manifest: { versionName: '1.2.0' } }))
  const { result, unmount } = renderHook(() => useMobileAndroidApp({ nativeBridge: bridge, entry: 'lan', text }))
  await waitFor(() => expect(result.current.androidAppUpdateAvailable).toBe(true))
  notify.mockReturnValue(JSON.stringify({ enabled: true, permissionGranted: true, targetName: 'Home' }))
  act(() => {
    window.dispatchEvent(new Event('focus'))
  })
  expect(result.current.backgroundNotify).toMatchObject({ enabled: true, targetName: 'Home' })
  act(() => result.current.handleDismissAndroidApp())
  expect(localStorage.getItem(ANDROID_UPDATE_DISMISSED_PREFIX + '1.2.0')).toBe('1')
  expect(result.current.androidAppInfo).toBeNull()
  unmount()
  notify.mockClear()
  window.dispatchEvent(new Event('focus'))
  expect(notify).not.toHaveBeenCalled()
})
