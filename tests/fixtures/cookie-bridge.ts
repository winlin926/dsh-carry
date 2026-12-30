import { readFileSync } from 'node:fs'
import { vi } from 'vitest'
const assets = new URL('../../android/app/src/main/assets/extensions/dsh-carry-bridge/', import.meta.url)
const source = ['origin-cookies.js', 'background.js']
  .map((name) => readFileSync(new URL(name, assets), 'utf8'))
  .join('\n')

export function loadCookieBridge(browser: object) {
  type Header = { name: string; value: string }
  const onBeforeSendHeaders =
    vi.fn<(fn: (event: { url: string; requestHeaders: Header[] }) => { requestHeaders: Header[] }) => void>()
  const onHeadersReceived =
    vi.fn<(fn: (event: { url: string; responseHeaders: Header[] }) => { responseHeaders: Header[] }) => void>()
  new Function('browser', source)({
    ...browser,
    webRequest: {
      onBeforeSendHeaders: { addListener: onBeforeSendHeaders },
      onHeadersReceived: { addListener: onHeadersReceived },
    },
  })
  return { send: onBeforeSendHeaders.mock.calls[0]![0], receive: onHeadersReceived.mock.calls[0]![0] }
}

export async function installScopedCookie(target: string, credential: string) {
  const set = vi.fn<(cookie: { name: string; value: string; url: string }) => Promise<void>>()
  const getAll = vi.fn()
  let receive!: (message: unknown) => void
  const reply = new Promise<{ ok: boolean }>((resolve) => {
    const port = {
      postMessage: resolve,
      onMessage: {
        addListener: (fn: typeof receive) => {
          receive = fn
        },
      },
      onDisconnect: { addListener: vi.fn() },
    }
    loadCookieBridge({
      runtime: { connectNative: () => port },
      cookies: { getAll, set, onChanged: { addListener: vi.fn() } },
    })
  })
  receive({ type: 'setOriginCookie', origin: target, credential, id: 'test' })
  return { set, getAll, ok: (await reply).ok }
}
