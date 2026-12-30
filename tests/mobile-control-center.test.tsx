// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import {
  arrayBufferToBase64Url,
  parseNativeBackgroundNotifyState,
  urlBase64ToUint8Array,
  waitForPushRegistration,
} from '../src/client/components/mobile-control-helpers.js'
import { SidebarEntry } from '../src/client/components/SidebarEntry.js'
import { RemoteControlPanel } from '../src/client/RemoteControlPanel.js'
import { action, button, en, zh, transport } from './fixtures/panel.js'
import { makeMobileStatus, panelStatus } from './fixtures/panel-status.js'
import { mobile, native } from './fixtures/mobile-panel.js'
import type { RemoteSnapshot, Status } from '../src/client/model.js'

function panel(state: Status, locale = en) {
  const request = vi.fn<typeof fetch>(async () => Response.json(state))
  transport(request)
  render(<RemoteControlPanel manager={() => null} locale={locale} />)
  return request
}
const usage = { origin: 'https://stats.example.org', browser: false, app: false }

function phoneRuntime(ensureEntryLatency?: () => void) {
  const listeners = new Set<() => void>()
  let snapshot: RemoteSnapshot = {
    phase: 'connected',
    route: 'public',
    entry: 'public',
    upstreamLatencyMs: 1085,
  }
  vi.stubGlobal('__DSH_REMOTE_CONTROL__', true)
  vi.stubGlobal('__DSH_RC_CONNECTION__', {
    fingerprint: makeMobileStatus().node.fingerprint,
    ensureEntryLatency,
    getSnapshot: () => snapshot,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  })
  return (next: Partial<typeof snapshot>) => {
    snapshot = { ...snapshot, ...next }
    act(() => {
      for (const fn of listeners) fn()
    })
  }
}

it('opens immediately, shares an old host read across remounts and drops it on revocation', async () => {
  const ensureEntryLatency = vi.fn()
  const change = phoneRuntime(ensureEntryLatency)
  const first = Promise.withResolvers<Response>()
  const request = vi.fn<typeof fetch>().mockReturnValue(first.promise)
  transport(request)
  localStorage.setItem('dsh-rc-push-enabled', '1')
  const open = () => render(<RemoteControlPanel manager={() => null} locale={en} />)
  const initial = open()
  expect(screen.getByText('1085')).toBeTruthy()
  expect(action('choose-browser-route').disabled).toBe(false)
  expect(document.querySelector('.dsrc-desktop, [data-action="toggle-keep-awake"]')).toBeNull()
  expect(localStorage.getItem('dsh-rc-push-enabled')).toBe('1')
  initial.unmount()
  const second = open()
  await act(async () => first.resolve(Response.json(makeMobileStatus({ keepAwake: true }))))
  second.unmount()
  const third = open()
  expect((action('toggle-keep-awake') as HTMLInputElement).checked).toBe(true)
  change({ upstreamLatencyMs: 19 })
  expect(screen.getByText('19')).toBeTruthy()
  third.unmount()
  change({ phase: 'blocked', reason: 'unpaired' })
  open()
  expect(screen.getByText('Access blocked')).toBeTruthy()
  expect(document.querySelector('[data-action="toggle-keep-awake"]')).toBeNull()
  expect(request).toHaveBeenCalledOnce()
  expect(ensureEntryLatency).toHaveBeenCalledOnce()
})

it('lets the user retry an incomplete phone response without ending the session', async () => {
  phoneRuntime()
  const state = makeMobileStatus()
  transport(
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...state, devices: null }))
      .mockResolvedValueOnce(Response.json(state)),
  )
  render(<RemoteControlPanel manager={() => null} locale={en} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  await screen.findByText(state.hostAlias!)
  expect(action('toggle-keep-awake').disabled).toBe(false)
})

it('rejects status from a different computer without disabling phone controls', async () => {
  phoneRuntime()
  const state = makeMobileStatus()
  panel({ ...state, node: { ...state.node, fingerprint: 'different' } })
  await screen.findByText(/Connection identity changed/)
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(document.querySelector('[data-action="toggle-keep-awake"]')).toBeNull()
  expect(action('choose-browser-route').disabled).toBe(false)
})

it('rebinds the phone only after an authenticated entry change and keeps the same panel open', async () => {
  const change = phoneRuntime()
  const first = makeMobileStatus()
  const next = makeMobileStatus({ currentDeviceId: first.devices[1]!.id })
  const unpair = Promise.withResolvers<Response>()
  const status = Promise.withResolvers<Response>()
  transport(
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(first))
      .mockReturnValueOnce(unpair.promise)
      .mockReturnValueOnce(status.promise)
      .mockResolvedValueOnce(Response.json(first)),
  )
  render(<RemoteControlPanel manager={() => null} locale={en} />)
  await screen.findByText(first.devices[0]!.name)
  const control = action('toggle-keep-awake')
  fireEvent.click(action('unpair-self'))
  fireEvent.click(button('Unpair'))
  change({ entryGeneration: 1, phase: 'reconnecting' })
  change({ phase: 'connected' })
  await act(async () => unpair.resolve(Response.json({ revoked: true })))
  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(control.disabled).toBe(true)
  await act(async () => status.resolve(Response.json(next)))
  expect(screen.getByText(next.devices[1]!.name)).toBeTruthy()
  expect(action('toggle-keep-awake')).toBe(control)
  expect(control.disabled).toBe(false)
  expect(screen.queryByRole('dialog')).toBeNull()
  change({ phase: 'reconnecting' })
  change({ phase: 'connected' })
  await screen.findByText(/Connection identity changed/)
})

it('cancels change waits on write and close, ignores late reads and never repeats a write', async () => {
  vi.useFakeTimers()
  phoneRuntime()
  const read = Promise.withResolvers<Response>()
  const write = Promise.withResolvers<Response>()
  const state = { ...makeMobileStatus(), panelRevision: 1 }
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(state))
    .mockReturnValueOnce(read.promise)
    .mockReturnValueOnce(write.promise)
    .mockReturnValueOnce(Promise.withResolvers<Response>().promise)
  transport(request)
  const open = () => render(<RemoteControlPanel manager={() => null} locale={en} />)
  const first = open()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(JSON.parse(String(request.mock.calls[1]![1]!.body)).since).toBe(1)
  fireEvent.click(action('toggle-keep-awake'))
  expect(request.mock.calls[1]![1]!.signal!.aborted).toBe(true)
  first.unmount()
  const next = open()
  expect(action('toggle-keep-awake').disabled).toBe(true)
  expect(action('toggle-keep-awake').getAttribute('aria-busy')).toBe('true')
  expect((action('toggle-keep-awake') as HTMLInputElement).checked).toBe(true)
  await act(async () => {
    write.resolve(Response.json({ ...state, keepAwake: true, panelRevision: 2 }))
    read.resolve(Response.json(state))
  })
  expect((action('toggle-keep-awake') as HTMLInputElement).checked).toBe(true)
  expect(document.querySelector('.dsrc-toast')).toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(1000))
  next.unmount()
  expect(request.mock.calls[3]![1]!.signal!.aborted).toBe(true)
  await vi.advanceTimersByTimeAsync(31000)
  expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).action)).toEqual([
    'status',
    'status',
    'keepAwake',
    'status',
  ])
})

it('rolls back a rejected write and explains it in the reopened panel', async () => {
  phoneRuntime()
  const write = Promise.withResolvers<Response>()
  const state = makeMobileStatus({ keepAwake: false })
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(state)).mockReturnValueOnce(write.promise)
  transport(request)
  const open = () => render(<RemoteControlPanel manager={() => null} locale={en} />)
  const first = open()
  await screen.findByText(state.hostAlias!)
  fireEvent.click(action('toggle-keep-awake'))
  first.unmount()
  open()
  const toggle = action('toggle-keep-awake') as HTMLInputElement
  expect(toggle.checked).toBe(true)
  expect(toggle.disabled).toBe(true)
  await act(async () => {
    write.resolve(Response.json({ localized: { zh: '未保存', en: 'Could not save' } }, { status: 503 }))
  })
  expect(toggle.checked).toBe(false)
  expect(toggle.disabled).toBe(false)
  expect(screen.getByRole('alert').textContent).toContain('Could not save')
  expect(request).toHaveBeenCalledTimes(2)
})

it.each([en, zh])('shows only the current phone and omits desktop actions', async (language) => {
  const state = makeMobileStatus({ usage, version: language === en ? undefined : '1.2.2' })
  panel(state, language)
  const more = (await screen.findByText(language === en ? 'More' : '更多')).closest('summary')!
  expect(screen.queryByText(state.devices[1]!.name)).toBeNull()
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(
    screen.queryByRole('button', { name: /Turn off|关闭远程|撤销全部|Revoke all|Get the App|获取 App/ }),
  ).toBeNull()
  expect(more.parentElement?.hasAttribute('open')).toBe(false)
  expect(more.parentElement?.contains(action('rename-self'))).toBe(true)
  expect(more.parentElement?.contains(action('unpair-self'))).toBe(true)
  fireEvent.click(more)
  expect(screen.getByText(state.devices[0]!.name)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'DSH Carry · GitHub' }).getAttribute('href')).toBe(
    'https://github.com/winlin926/dsh-carry',
  )
  expect(Boolean(screen.queryByText('v1.2.2'))).toBe(Boolean(state.version))
  expect(action('rename-self')).toBeTruthy()
  expect(action('unpair-self')).toBeTruthy()
})

it('separates latency from connectivity and never carries over a reading from another route', () => {
  const { update } = mobile({ remote: { phase: 'connected', route: 'public', upstreamLatencyMs: 1040 } })
  expect(screen.getByText('1040').closest('[data-tone]')?.getAttribute('data-tone')).toBe('poor')
  expect(screen.getByText('1040').parentElement?.textContent).toBe('1040 ms')
  update({ remote: { phase: 'connected', route: 'lan' } })
  expect(document.querySelector('.dsrc-m-latency')).toBeNull()
  update({ remote: { phase: 'reconnecting', route: 'direct', directLatencyMs: 18 } })
  expect(screen.getByText('Reconnecting…')).toBeTruthy()
  expect(document.querySelector('.dsrc-m-latency')).toBeNull()
  const warning = screen.getByRole('region', { name: 'Connection diagnostics' })
  expect(within(warning).getByRole('button', { name: 'Copy diagnostics' })).toBeTruthy()
})

it.each(['usage-allow', 'usage-decline', 'Escape'])('submits desktop consent once via %s', async (choice) => {
  const request = panel(
    { ...panelStatus(), usage: choice === 'Escape' ? { ...usage, choice: false, prompt: true } : usage },
    choice === 'usage-allow' ? zh : en,
  )
  const dialog = await screen.findByRole('dialog')
  expect(dialog.dataset.section).toBe('usage-consent')
  expect(document.activeElement).toBe(action('usage-allow'))
  if (choice === 'Escape') fireEvent.keyDown(dialog, { key: 'Escape' })
  else fireEvent.click(action(choice))
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() =>
    expect(
      request.mock.calls.map(([, init]) => JSON.parse(String(init?.body))).filter((body) => body.action === 'usage'),
    ).toEqual([{ action: 'usage', enabled: choice === 'usage-allow' }]),
  )
})

it.each([
  { ...usage, choice: true, prompt: false },
  { ...usage, choice: false, prompt: false },
  { ...usage, origin: '' },
])('omits consent for settled or unavailable sharing', async (settings) => {
  panel({ ...panelStatus(), usage: settings })
  await screen.findByRole('tablist')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(button('Get the App')).toBeTruthy()
})

it('renames only this phone and keeps a failed unpair open for retry', async () => {
  const clear = vi.fn()
  const { command, update } = mobile({ onClearError: clear })
  fireEvent.click(screen.getByText('More'))
  fireEvent.click(action('rename-self'))
  const name = screen.getByRole<HTMLInputElement>('textbox', { name: 'Device name' })
  expect(name.maxLength).toBe(40)
  fireEvent.change(name, { target: { value: ' New phone ' } })
  fireEvent.keyDown(name, { key: 'Enter' })
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
  expect(command).toHaveBeenCalledWith('renameSelf', { name: 'New phone' })
  fireEvent.click(action('unpair-self'))
  expect(screen.queryByRole('alert')).toBeNull()
  command.mockResolvedValueOnce(false)
  await act(async () => {
    fireEvent.click(button('Unpair'))
  })
  update({ error: 'disconnected' })
  expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('disconnected')
  fireEvent.click(button('Unpair'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(command).toHaveBeenLastCalledWith('unpairSelf')
  expect(clear).toHaveBeenCalled()
})

it('stores a browser restriction locally and exposes diagnostics for degraded connections', async () => {
  const reprobe = vi.fn(async () => 180)
  vi.stubGlobal('__DSH_RC_CONNECTION__', { reprobe })
  const { command, update } = mobile()
  const diagnostic = () => screen.queryByRole('region', { name: 'Connection diagnostics' })
  expect(diagnostic()).toBeNull()
  fireEvent.click(action('choose-browser-route'))
  fireEvent.click(button('Public only'))
  expect(button('Public only').getAttribute('aria-pressed')).toBe('true')
  expect(command).not.toHaveBeenCalled()
  fireEvent.click(button('Automatic'))
  fireEvent.click(action('reprobe-route'))
  expect((await screen.findByText('180')).closest('[data-tone]')?.getAttribute('data-tone')).toBe('fair')
  for (const phase of ['reconnecting', 'blocked'] as const) {
    update({ remote: { phase, reason: 'network' } })
    expect(diagnostic()).toBeTruthy()
    expect(action('toggle-keep-awake').disabled).toBe(true)
  }
})

it('shows each new route measurement immediately, without keeping a stale result on failure', async () => {
  const remote = { phase: 'connected', route: 'direct', entry: 'public' } as const
  const slow = Promise.withResolvers<number>()
  const measureRoute = vi.fn((line: string) => (line === 'direct' ? Promise.resolve(12) : slow.promise))
  vi.stubGlobal('__DSH_RC_CONNECTION__', { measureRoute })
  mobile({ remote })
  fireEvent.click(action('choose-browser-route'))
  expect((await screen.findByText('12')).closest('[data-tone]')?.getAttribute('data-tone')).toBe('good')
  expect(screen.getByText('Direct · Active')).toBeTruthy()
  expect(action('reprobe-route').disabled).toBe(true)
  expect(measureRoute.mock.calls).toEqual([['entry'], ['direct']])
  await act(async () => slow.resolve(1085))
  expect(screen.getByText('1085').closest('[data-tone]')?.getAttribute('data-tone')).toBe('poor')
  measureRoute.mockRejectedValueOnce(new Error('offline'))
  fireEvent.click(action('reprobe-route'))
  await screen.findByText('No response')
  expect(screen.queryByText('1085')).toBeNull()
  expect(screen.getByText('12').parentElement?.textContent).toBe('12 ms')
})

it('uses relay switching until the native host list and route picker become available', () => {
  const state = makeMobileStatus({ serviceNode: { origin: location.origin, connected: true, pendingPairings: [] } })
  const { update } = mobile({ state, remote: { phase: 'connected', route: 'public' } })
  expect(action('switch-host').getAttribute('href')).toBe('/hosts')
  expect(screen.queryByRole('button', { name: 'Back to devices' })).toBeNull()
  expect(sessionStorage.getItem('dsh-rc-has-hosts')).toBe('1')
  expect(action('toggle-wakelock').disabled).toBe(true)
  const openHostList = vi.fn(),
    openAppSettings = vi.fn(() => true)
  native({ openHostList, openAppSettings, getRoutePreference: () => 'auto' })
  fireEvent(window, new Event('dsh-rc-native-ready'))
  expect(action('toggle-wakelock').disabled).toBe(false)
  expect(document.querySelector('[data-action="toggle-push"]')).toBeNull()
  expect(screen.getByText(/Update the app to enable/)).toBeTruthy()
  expect(action('switch-host').getAttribute('aria-label')).toContain('Switch device')
  fireEvent.click(action('switch-host'))
  expect(openHostList).toHaveBeenCalledExactlyOnceWith('pick')
  fireEvent.click(button('Back to devices'))
  expect(openHostList.mock.calls).toEqual([['pick'], []])
  fireEvent.click(screen.getByText('More'))
  fireEvent.click(action('open-app-settings'))
  expect(openAppSettings).toHaveBeenCalledOnce()
  fireEvent.click(action('choose-native-route'))
  expect(openAppSettings).toHaveBeenLastCalledWith('routes')
  expect(screen.queryByRole('group', { name: 'Route preference' })).toBeNull()
  vi.stubGlobal('dshCarryNative', undefined)
  update({ state })
  expect(action('switch-host').getAttribute('href')).toBe('/hosts')
})

it('can return to devices while reconnecting and leaves the retained session with its panel closed', () => {
  phoneRuntime()({ phase: 'reconnecting', reason: 'network' })
  const openHostList = vi.fn()
  native({ openHostList })
  render(<SidebarEntry manager={() => null} locale={zh} />)
  fireEvent.click(button('远程控制'))
  const panel = screen.getByRole<HTMLDialogElement>('dialog', { name: '远程控制' })
  fireEvent.click(button('返回设备列表'))
  expect(openHostList).toHaveBeenCalledExactlyOnceWith()
  expect(panel.open).toBe(false)
})

it.each(['choose-native-route', 'open-app-settings'])('shows a single error and lets %s retry', (target) => {
  const openAppSettings = vi.fn(() => true).mockReturnValueOnce(false)
  native({ openAppSettings, getRoutePreference: () => 'auto' })
  const { command } = mobile()
  if (target === 'open-app-settings') fireEvent.click(screen.getByText('More'))
  fireEvent.click(action(target))
  expect(screen.getByRole('alert').textContent).toContain('device list')
  fireEvent.click(action(target))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(openAppSettings).toHaveBeenCalledTimes(2)
  expect(command).not.toHaveBeenCalled()
})

it('previews a keep-awake change once and restores the confirmed value when the computer rejects it', async () => {
  const { command } = mobile({ state: makeMobileStatus({ keepAwake: false }) })
  const pending = Promise.withResolvers<boolean>()
  command.mockReturnValueOnce(pending.promise)
  const toggle = action('toggle-keep-awake') as HTMLInputElement
  fireEvent.click(toggle)
  expect(toggle.checked).toBe(true)
  expect(toggle.getAttribute('aria-busy')).toBe('true')
  expect(toggle.disabled).toBe(true)
  expect(command).toHaveBeenCalledExactlyOnceWith('keepAwake', { enabled: true })
  await act(async () => pending.resolve(false))
  expect(toggle.checked).toBe(false)
  expect(toggle.disabled).toBe(false)
})

it('disables host keep-awake when offline or unsupported and localizes the reason', () => {
  const { update, command } = mobile({ state: makeMobileStatus({ keepAwake: true }) })
  fireEvent.click(action('toggle-keep-awake'))
  expect(command).toHaveBeenCalledWith('keepAwake', { enabled: false })
  update({ statusError: 'offline' })
  expect(action('toggle-keep-awake').disabled).toBe(true)
  update({
    state: makeMobileStatus({
      keepAwakeState: {
        supported: false,
        active: false,
        error: '不支持',
        errorLocalized: { zh: '不支持', en: 'Keep-awake unavailable' },
      },
    }),
  })
  expect(action('toggle-keep-awake').disabled).toBe(true)
  expect(screen.getByText('Keep-awake unavailable')).toBeTruthy()
  expect(screen.queryByText('不支持')).toBeNull()
})

it('writes the wake-lock preference and rolls it back after a runtime failure', () => {
  vi.stubGlobal('navigator', { wakeLock: { request: vi.fn() }, userAgent: 'Firefox' })
  vi.stubGlobal('__DSH_RC_INSTALL_PROMPT__', {})
  mobile()
  expect(screen.queryByText(/Install app/i)).toBeNull()
  const change = vi.fn()
  window.addEventListener('dsh-rc-wakelock-change', change, { once: true })
  fireEvent.click(action('toggle-wakelock'))
  expect(change).toHaveBeenCalledOnce()
  expect(localStorage.getItem('dsh-rc-wakelock')).toBe('1')
  fireEvent(window, new CustomEvent('dsh-rc-wakelock-state', { detail: { error: 'failed' } }))
  expect(action('toggle-wakelock').getAttribute('aria-checked')).toBe('false')
  expect(localStorage.getItem('dsh-rc-wakelock')).toBe('0')
  expect(screen.getByRole('alert').textContent).toMatch(/wake lock/)
})

it('uses tab alerts over HTTP and the Home Screen guide on iOS', () => {
  vi.stubGlobal('isSecureContext', false)
  const { update } = mobile()
  const change = vi.fn()
  window.addEventListener('dsh-rc-http-alerts-change', change, { once: true })
  fireEvent.click(screen.getByRole('switch', { name: /Tab alerts/ }))
  expect(localStorage.getItem('dsh-rc-http-alerts')).toBe('1')
  expect(change).toHaveBeenCalledOnce()
  vi.stubGlobal('isSecureContext', true)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone Safari')
  update({})
  expect(document.querySelector('[data-banner="ios-push-guide"]')).toBeTruthy()
  expect(document.querySelector('[data-action="toggle-push"]')).toBeNull()
})

it('encodes and decodes base64url push key helpers accurately', () => {
  const sample = 'SGVsbG8td29ybGRfMTIz'
  const decoded = urlBase64ToUint8Array(sample)
  expect(arrayBufferToBase64Url(decoded.buffer)).toBe(sample)
})

it('bounds service-worker activation and rejects a stuck worker', async () => {
  const ready = Promise.withResolvers<typeof registration>()
  vi.stubGlobal('navigator', { serviceWorker: { ready: ready.promise } })
  const registration = { active: null as null | object }
  const activating = waitForPushRegistration(registration, 100, 'Push worker timed out')
  registration.active = {}
  ready.resolve(registration)
  await expect(activating).resolves.toBe(registration)

  vi.stubGlobal('navigator', { serviceWorker: { ready: new Promise(() => {}) } })
  await expect(waitForPushRegistration({ active: null }, 10, 'Push worker timed out')).rejects.toThrow(
    'Push worker timed out',
  )
})

function pushBrowser(permission: NotificationPermission = 'default') {
  const requestPermission = vi.fn(async () => 'granted')
  const unsubscribe = vi.fn()
  const sub = { endpoint: 'https://push.example.test', getKey: () => new Uint8Array([1, 2, 3]).buffer, unsubscribe }
  const subscribe = vi.fn(async () => sub)
  const showNotification = vi.fn(async () => {})
  const register = vi.fn(async () => ({
    active: {},
    pushManager: { getSubscription: async () => null, subscribe },
    showNotification,
  }))
  vi.stubGlobal('navigator', {
    userAgent: 'Firefox',
    serviceWorker: { register, getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) },
  })
  vi.stubGlobal('Notification', { permission, requestPermission })
  vi.stubGlobal('PushManager', class {})
  return { requestPermission, register, subscribe, showNotification, unsubscribe }
}

it('requests browser permission once directly from the switch before registering', async () => {
  const { requestPermission, register } = pushBrowser()
  const { command } = mobile()
  fireEvent.click(action('toggle-push'))
  expect(requestPermission).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('pushSubscribe', {
      subscription: {
        endpoint: 'https://push.example.test',
        keys: { p256dh: 'AQID', auth: 'AQID' },
        approvals: true,
        taskComplete: true,
      },
    }),
  )
  expect(requestPermission).toHaveBeenCalledBefore(register)
  expect(localStorage.getItem('dsh-rc-push-enabled')).toBe('1')
})

it('leaves a dismissed permission off and shows blocked permission help beside the switch', async () => {
  const { requestPermission, register } = pushBrowser()
  requestPermission.mockResolvedValueOnce('default')
  mobile()
  await act(async () => fireEvent.click(action('toggle-push')))
  expect((action('toggle-push') as HTMLInputElement).checked).toBe(false)
  expect(screen.queryByRole('alert')).toBeNull()
  vi.stubGlobal('Notification', { permission: 'denied', requestPermission })
  fireEvent.click(action('toggle-push'))
  expect((await screen.findByRole('alert')).textContent).toContain('site settings')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(requestPermission).toHaveBeenCalledOnce()
  expect(register).not.toHaveBeenCalled()
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission })
  fireEvent.click(action('toggle-push'))
  await waitFor(() => expect(register).toHaveBeenCalledOnce())
  expect(screen.queryByRole('alert')).toBeNull()
})

it('falls back to local notifications when the push service is unavailable', async () => {
  const { subscribe, showNotification } = pushBrowser('granted')
  subscribe.mockRejectedValueOnce(new Error('Registration failed - push service error'))
  const { command } = mobile()
  fireEvent.click(action('toggle-push'))
  await screen.findByText('Keep this browser open to receive alerts')
  expect(showNotification).not.toHaveBeenCalled()
  expect(localStorage.getItem('dsh-rc-local-notify')).toBe('1')
  expect(command).not.toHaveBeenCalled()
})

it('shows the host failure once and only unsubscribes locally after the host accepts', async () => {
  const { unsubscribe } = pushBrowser('granted')
  phoneRuntime()
  const state = makeMobileStatus()
  state.push!.subscription!.enabled = true
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(state))
    .mockResolvedValueOnce(Response.json(state))
    .mockResolvedValueOnce(
      Response.json({ localized: { zh: '关闭失败', en: 'Could not turn off alerts' } }, { status: 503 }),
    )
    .mockResolvedValueOnce(Response.json(makeMobileStatus()))
  transport(request)
  render(<RemoteControlPanel manager={() => null} locale={en} />)
  await screen.findByText(state.hostAlias!)
  await act(async () => fireEvent.click(action('toggle-push-approvals')))
  expect(JSON.parse(String(request.mock.calls[1]![1]!.body))).toMatchObject({
    action: 'pushPreferences',
    approvals: false,
    taskComplete: true,
  })
  fireEvent.click(action('toggle-push'))
  expect((await screen.findByRole('alert')).textContent).toContain('Could not turn off alerts')
  // The session publishes the error before the switch finishes its pending action.
  await waitFor(() => expect(action('toggle-push').disabled).toBe(false))
  expect(unsubscribe).not.toHaveBeenCalled()
  fireEvent.click(action('toggle-push'))
  await waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce())
  expect(screen.queryByRole('alert')).toBeNull()
  expect(JSON.parse(String(request.mock.calls[3]![1]!.body)).action).toBe('pushUnsubscribe')
  expect(localStorage.getItem('dsh-rc-push-enabled')).toBe('0')
})

it('parses the native JSON defensively', () => {
  expect(parseNativeBackgroundNotifyState('{"enabled":true,"permissionGranted":false}')).toEqual({
    enabled: true,
    permissionGranted: false,
  })
  for (const raw of [
    '',
    '{bad',
    'null',
    '[]',
    '{"enabled":"yes","permissionGranted":true}',
    '{"enabled":true}',
    undefined,
    null,
    123,
  ]) {
    expect(parseNativeBackgroundNotifyState(raw)).toBeNull()
  }
})

it('refreshes native alerts on foreground changes and detaches on unmount', () => {
  let enabled = false
  const getBackgroundNotifyState = vi.fn(() =>
    JSON.stringify({ enabled, permissionGranted: enabled, targetName: 'Studio' }),
  )
  const setBackgroundNotifyEnabled = vi.fn((next: boolean) => {
    enabled = next
    return true
  })
  native({ getBackgroundNotifyState, setBackgroundNotifyEnabled })
  const { unmount } = mobile()
  const toggle = action('toggle-background-notify')
  fireEvent.click(toggle)
  expect(setBackgroundNotifyEnabled).toHaveBeenCalledWith(true)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  expect(screen.getByText(/Receiving alerts from Studio/)).toBeTruthy()
  enabled = false
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  hidden.mockReturnValue(false)
  fireEvent(document, new Event('visibilitychange'))
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  enabled = true
  fireEvent(window, new Event('focus'))
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  unmount()
  getBackgroundNotifyState.mockClear()
  fireEvent(window, new Event('focus'))
  fireEvent(document, new Event('visibilitychange'))
  expect(getBackgroundNotifyState).not.toHaveBeenCalled()
})

it('previews native alerts until the app replies and waits for permission before showing them as on', () => {
  let state = { enabled: true, permissionGranted: true }
  const send = vi.fn(() => true)
  native({ getBackgroundNotifyState: () => JSON.stringify(state), setBackgroundNotifyEnabled: send })
  mobile()
  const toggle = action('toggle-background-notify') as HTMLInputElement
  toggle.focus()
  fireEvent.click(toggle)
  expect(toggle.checked).toBe(false)
  expect(toggle.disabled).toBe(true)
  expect(toggle.getAttribute('aria-busy')).toBe('true')
  expect(send).toHaveBeenCalledExactlyOnceWith(false)
  fireEvent(window, new Event('dsh-rc-native-state'))
  expect(toggle.checked).toBe(true)
  expect(toggle.disabled).toBe(false)
  state = { enabled: false, permissionGranted: false }
  fireEvent(window, new Event('dsh-rc-native-state'))
  fireEvent.click(toggle)
  expect(toggle.checked).toBe(false)
  expect(toggle.disabled).toBe(true)
  state = { enabled: true, permissionGranted: true }
  fireEvent(window, new Event('dsh-rc-native-state'))
  expect(toggle.checked).toBe(true)
  expect(toggle.disabled).toBe(false)
})

it.each(['refused', 'malformed', 'throws'])('shows a recoverable native alert error when %s', (failure) => {
  const getBackgroundNotifyState = () => {
    if (failure === 'throws') throw new Error('bridge gone')
    return failure === 'refused' ? JSON.stringify({ enabled: false, permissionGranted: false }) : '{bad'
  }
  native({ getBackgroundNotifyState, setBackgroundNotifyEnabled: () => false })
  mobile()
  const toggle = action('toggle-background-notify')
  if (failure === 'refused') fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  expect(screen.getByRole('alert').textContent).toMatch(/background alert/)
})

it('clears only Carry asset caches in browsers and delegates cache clearing to Android Settings in the app', async () => {
  const { update } = mobile()
  const clear = () => document.querySelector('[data-action="clear-asset-cache"]')
  expect(clear()).toBeNull()
  const stored = new Set(['dsh-rc-assets', 'other', 'dsh-rc-assets-v2'])
  vi.stubGlobal('caches', { keys: async () => [...stored], delete: (key: string) => stored.delete(key) })
  const reload = vi.fn()
  vi.stubGlobal(
    'window',
    new Proxy(window, { get: (target, key) => (key === 'location' ? { reload } : Reflect.get(target, key)) }),
  )
  update({})
  fireEvent.click(screen.getByText('More'))
  fireEvent.click(action('clear-asset-cache'))
  const request = {} as IDBOpenDBRequest
  const deleteDatabase = vi.fn(() => request)
  vi.stubGlobal('indexedDB', { deleteDatabase })
  fireEvent.click(button('Cancel'))
  expect(deleteDatabase).not.toHaveBeenCalled()
  expect(stored.size).toBe(3)
  fireEvent.click(action('clear-asset-cache'))
  fireEvent.click(button('Clear & reload'))
  expect(deleteDatabase).toHaveBeenCalledExactlyOnceWith('dsh-rc-offline-v1')
  await act(async () => request.onerror?.(new Event('error')))
  expect(screen.getByText(/Failed to clear cached assets/)).toBeTruthy()
  expect(reload).not.toHaveBeenCalled()
  fireEvent.click(button('Clear & reload'))
  await act(async () => request.onsuccess?.(new Event('success')))
  expect([...stored]).toEqual(['other'])
  expect(reload).toHaveBeenCalledOnce()
  transport(async () => Response.json({ ok: true, status: 'not-published' }))
  native({ getAppVersion: () => '1.5.0' })
  await act(async () => {
    update({})
  })
  expect(clear()).toBeNull()
})

it('marks the collapsed browser route picker inert until expanded', () => {
  phoneRuntime()
  panel(makeMobileStatus())
  const toggle = action('choose-browser-route')
  const reveal = document.getElementById(toggle.getAttribute('aria-controls')!)!
  expect(reveal.getAttribute('aria-hidden')).toBe('true')
  expect(reveal.hasAttribute('inert')).toBe(true)
  fireEvent.click(toggle)
  expect(reveal.getAttribute('aria-hidden')).toBe('false')
  expect(reveal.hasAttribute('inert')).toBe(false)
})
