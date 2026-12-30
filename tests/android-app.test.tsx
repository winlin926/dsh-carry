// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { it, vi, expect } from 'vitest'
import { appUpgradeRequiredPage } from '../src/pages.js'
import { AndroidAppDialog, requestAndroidManage } from '../src/client/components/AndroidAppDialog.js'
import {
  isAndroidBrowser,
  isWeChatBrowser,
  resolveSameOriginAndroidDownload,
} from '../src/client/components/mobile-control-helpers.js'
import { action, button, en, transport } from './fixtures/panel.js'
import { makeMobileStatus } from './fixtures/panel-status.js'
import { mobile, native } from './fixtures/mobile-panel.js'

const androidUa =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
const wechatUa = `${androidUa} MicroMessenger/8.0.50`
const iosUa =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const desktopUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
const manifest = {
  schemaVersion: 1 as const,
  packageId: 'com.winlin926.dshcarry' as const,
  versionCode: 10203,
  versionName: '1.2.3',
  minSdk: 26,
  apkUrl: 'https://github.com/winlin926/dsh-carry/releases/download/v1.2.3/dsh-carry-v1.2.3.apk',
  size: 12 * 1024 * 1024,
  sha256: 'a'.repeat(64),
  signerSha256: 'b'.repeat(64),
  publishedAt: '2026-12-19T00:00:00Z',
  notes: { zh: '测试版本', en: 'Test release' },
}
const availableInfo = {
  ok: true,
  status: 'available',
  manifest,
  releasesUrl: 'https://github.com/winlin926/dsh-carry/releases',
  lan: { available: true },
  checkedAt: 1_800_000_000_000,
}
const releases = availableInfo.releasesUrl
const unpublished = { ok: true, status: 'not-published', releasesUrl: releases, lan: { available: false } }
const lan = { ok: true, url: `${location.origin}/rc/app-download/test`, expiresAt: Date.now() + 600000 }
function network() {
  const request = vi.fn<typeof fetch>(async () => Response.json(availableInfo))
  transport(request)
  return request
}
function openDialog() {
  render(<AndroidAppDialog locale={en} version="1.3.0" />)
  fireEvent.click(button('Get the App'))
  return screen.getByRole('dialog')
}
const lanTab = () => screen.findByRole<HTMLButtonElement>('tab', { name: 'LAN' })

it('loads the GitHub QR on demand and restores focus on Escape', async () => {
  const pending = Promise.withResolvers<Response>()
  const request = network().mockReturnValueOnce(pending.promise)
  render(<AndroidAppDialog locale={en} />)
  expect(request).not.toHaveBeenCalled()
  const entry = button('Get the App')
  entry.focus()
  fireEvent.click(entry)
  expect(screen.getByRole('status').textContent).toMatch(/Loading/)
  expect(document.activeElement).toBe(button('Close'))
  pending.resolve(Response.json(availableInfo))
  const image = await screen.findByRole('img', { name: /GitHub/ })
  expect(image.getAttribute('src')).toMatch(/^data:image\/png/)
  expect(screen.getByRole('tab', { selected: true }).textContent).toBe('GitHub')
  expect(screen.getByRole('link', { name: 'Direct APK' }).getAttribute('href')).toBe(manifest.apkUrl)
  const dialog = screen.getByRole('dialog')
  expect(dialog.textContent).not.toContain(manifest.sha256)
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(entry)
})

it('prepares once, reuses the LAN QR across tabs and refreshes on demand', async () => {
  const pending = Promise.withResolvers<Response>()
  const request = network()
    .mockResolvedValueOnce(Response.json(availableInfo))
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(Response.json({ ...lan, url: `${lan.url}2` }))
  openDialog()
  const tab = await lanTab()
  expect(request).toHaveBeenCalledOnce()
  fireEvent.click(tab)
  fireEvent.click(tab)
  expect(screen.getByText(/Downloading and verifying/)).toBeTruthy()
  pending.resolve(Response.json(lan))
  await screen.findByText(/Valid until/)
  const initial = (await screen.findByRole('img', { name: /LAN/ })).getAttribute('src')
  fireEvent.click(action('select-github'))
  fireEvent.click(tab)
  expect(request).toHaveBeenCalledTimes(2)
  fireEvent.click(action('refresh-lan-download'))
  await waitFor(() => expect(screen.getByRole('img', { name: /LAN/ }).getAttribute('src')).not.toBe(initial))
  expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
    { action: 'androidAppInfo' },
    { action: 'androidAppPrepareLan' },
    { action: 'androidAppPrepareLan' },
  ])
})

it.each([true, false])('disables unavailable LAN with a reason or default hint (%s)', async (supplied) => {
  const reason = supplied ? { zh: '离线', en: 'Offline' } : undefined
  const request = network().mockResolvedValueOnce(
    Response.json({ ...availableInfo, lan: { available: false, reason } }),
  )
  openDialog()
  const tab = await lanTab()
  expect(tab.disabled).toBe(true)
  expect(tab.title).toBe(supplied ? 'Offline' : 'Available when Remote Control is on')
  fireEvent.click(tab)
  expect(request).toHaveBeenCalledOnce()
})

it.each(['expired', 'failed'])('keeps the dialog open for a new QR after a %s LAN request', async (failure) => {
  const payload =
    failure === 'expired'
      ? { ...lan, expiresAt: 1 }
      : { ok: false, error: 'SHA-256 mismatch', localized: { zh: '不可用', en: 'Unavailable' } }
  const request = network()
    .mockResolvedValueOnce(Response.json(availableInfo))
    .mockResolvedValueOnce(Response.json(payload))
    .mockResolvedValueOnce(Response.json(lan))
  const dialog = openDialog()
  fireEvent.click(await lanTab())
  const retry = await screen.findByRole('button', { name: failure === 'expired' ? 'Regenerate' : 'Retry' })
  expect(dialog.textContent).not.toContain('SHA-256')
  expect(dialog.textContent).toMatch(failure === 'expired' ? /expired/ : /unavailable/i)
  fireEvent.click(retry)
  await screen.findByText(/Valid until/)
  expect(request).toHaveBeenCalledTimes(3)
})

it('uses the Releases page and installed version before publication', async () => {
  network().mockResolvedValueOnce(Response.json(unpublished))
  const dialog = openDialog()
  expect((await lanTab()).disabled).toBe(true)
  await screen.findByRole('img', { name: /GitHub/ })
  expect(dialog.textContent).toContain('v1.3.0')
  expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([releases, releases])
})

it('offers retry and the release link on a localized update failure', async () => {
  network().mockResolvedValueOnce(
    Response.json(
      { code: 'ANDROID_DOWNLOAD_FAILED', localized: { zh: '网络异常', en: 'Server unavailable' } },
      { status: 502 },
    ),
  )
  openDialog()
  expect((await screen.findByRole('alert')).textContent).toContain('Server unavailable')
  expect(screen.getByRole('link').getAttribute('href')).toBe(releases)
  fireEvent.click(action('retry-info'))
  await lanTab()
})

it('bounds response body reads after headers arrive', async () => {
  network().mockResolvedValueOnce(new Response(new ReadableStream()))
  await expect(requestAndroidManage('androidAppInfo', en, 15)).rejects.toThrow(/timed out/)
})

it('detects Android/WeChat user agents and accepts only same-origin download capability URLs', () => {
  expect(isAndroidBrowser(androidUa)).toBe(true)
  expect(isAndroidBrowser(iosUa)).toBe(false)
  expect(isAndroidBrowser(desktopUa)).toBe(false)
  expect(isWeChatBrowser(wechatUa)).toBe(true)
  expect(isWeChatBrowser(androidUa)).toBe(false)
  expect(resolveSameOriginAndroidDownload('/rc/app-download/abc', 'http://192.168.1.5:43128')).toBe(
    'http://192.168.1.5:43128/rc/app-download/abc',
  )
  expect(
    resolveSameOriginAndroidDownload('https://evil.example/rc/app-download/abc', 'http://192.168.1.5:43128'),
  ).toBeNull()
  expect(resolveSameOriginAndroidDownload('http://192.168.1.5:43128/other', 'http://192.168.1.5:43128')).toBeNull()
})

function browser(userAgent = androidUa) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  const downloads: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.href)
  })
  return downloads
}
const download = () => screen.findByRole<HTMLButtonElement>('button', { name: 'Download' })
const lanState = makeMobileStatus({ entry: 'lan' })

it('downloads directly on public access and via the same origin on LAN', async () => {
  const downloads = browser()
  const request = network()
  const { update } = mobile()
  fireEvent.click(await download())
  expect(downloads).toEqual([manifest.apkUrl])
  expect(request).toHaveBeenCalledOnce()
  request.mockResolvedValueOnce(Response.json(lan))
  update({ state: lanState })
  fireEvent.click(await download())
  await waitFor(() => expect(downloads).toEqual([manifest.apkUrl, lan.url]))
})

it('ignores late preparation after dismissal and remembers the choice on remount', async () => {
  const downloads = browser()
  const pending = Promise.withResolvers<Response>()
  const request = network().mockResolvedValueOnce(Response.json(availableInfo)).mockReturnValueOnce(pending.promise)
  const { unmount } = mobile({ state: lanState })
  const entry = await download()
  fireEvent.click(entry)
  expect(entry.disabled).toBe(true)
  fireEvent.click(action('dismiss-android-app'))
  await act(async () => pending.resolve(Response.json(lan)))
  expect(downloads).toEqual([])
  unmount()
  mobile()
  expect(request).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
})

it.each(['LAN_ONLY', 'cross-origin'])(
  'offers GitHub fallback after %s without following an unsafe URL',
  async (failure) => {
    const downloads = browser()
    network()
      .mockResolvedValueOnce(Response.json(availableInfo))
      .mockResolvedValueOnce(
        failure === 'LAN_ONLY'
          ? Response.json({ code: failure, error: 'LAN only' }, { status: 403 })
          : Response.json({ ...lan, url: 'https://other.example/rc/app-download/test' }),
      )
    mobile({ state: lanState })
    fireEvent.click(await download())
    await screen.findByRole('alert')
    expect(downloads).toEqual([])
    fireEvent.click(button('Download from GitHub'))
    expect(downloads).toEqual([manifest.apkUrl])
  },
)

it('explains the WeChat limitation without navigating', async () => {
  const downloads = browser(wechatUa)
  network()
  mobile()
  fireEvent.click(await download())
  expect(screen.getByText(/WeChat/)).toBeTruthy()
  expect(downloads).toEqual([])
})

it.each([iosUa, desktopUa])('skips APK discovery outside Android', (ua) => {
  browser(ua)
  const request = network()
  mobile()
  expect(request).not.toHaveBeenCalled()
})

it.each(['missing', 'offline'])('silently omits the Android offer for %s releases', async (failure) => {
  browser()
  const request = network()
  if (failure === 'missing') request.mockResolvedValueOnce(Response.json(unpublished))
  else request.mockRejectedValueOnce(new Error('offline'))
  await act(async () => {
    mobile()
  })
  expect(request).toHaveBeenCalledOnce()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull()
})

it('opens the required upgrade page with a late native bridge', ({ onTestFinished }) => {
  const container = document.body.appendChild(document.createElement('div'))
  onTestFinished(() => container.remove())
  container.innerHTML = appUpgradeRequiredPage('1.4.0', '1.5.0', 'en')
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  new Function(container.querySelector('script')!.textContent!)()
  const update = button('Update now')
  expect(screen.queryByRole('button', { name: 'Switch device' })).toBeNull()
  const stages: string[] = []
  const openAppUpdate = vi.fn(() => true)
  const openHostList = vi.fn()
  native({ reportBootState: (payload) => stages.push(JSON.parse(payload).stage), openAppUpdate, openHostList })
  window.dispatchEvent(new Event('dsh-rc-native-ready'))
  expect(stages).toContain('ready')
  update.click()
  expect(openAppUpdate).toHaveBeenCalledOnce()
  expect(open).not.toHaveBeenCalled()
  button('Switch device').click()
  expect(openHostList).toHaveBeenCalledOnce()

  openAppUpdate.mockReturnValue(false)
  update.click()
  expect(open).toHaveBeenCalledWith(releases, '_blank', 'noopener')
})

it('uses the native update result without a second release lookup', async () => {
  const openAppUpdate = vi.fn(() => true)
  const request = network()
  native({ getAppVersion: () => '1.0.0', getAvailableAppVersion: () => manifest.versionName, openAppUpdate })
  mobile()
  fireEvent.click(await screen.findByRole('button', { name: 'Update' }))
  expect(openAppUpdate).toHaveBeenCalledOnce()
  expect(request).not.toHaveBeenCalled()
})

it('hands off updates to the native app only when a newer release exists', async () => {
  const openAppUpdate = vi.fn(() => true)
  network()
  native({ getAppVersion: () => '1.0.0', openAppUpdate })
  const { update } = mobile()
  fireEvent.click(await screen.findByRole('button', { name: 'Update' }))
  expect(openAppUpdate).toHaveBeenCalledOnce()
  native({ getAppVersion: () => manifest.versionName, openAppUpdate })
  await act(async () => {
    update({})
  })
  expect(screen.queryByRole('button', { name: 'Update' })).toBeNull()
})
