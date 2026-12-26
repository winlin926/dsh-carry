import { readFileSync } from 'node:fs'
import { vi } from 'vitest'
export const source = readFileSync(
  new URL('../../android/app/src/main/assets/extensions/dsh-carry-bridge/background.js', import.meta.url),
  'utf8',
)

export async function mirror(target: string, existing: boolean | 'unavailable' = false, credential = 'fixture') {
  const origin = 'https://gateway.example'
  const set = vi.fn<(cookie: { name: string; value: string; url: string }) => Promise<void>>()
  const getAll = vi.fn(async ({ url }: { url: string }) =>
    url.startsWith(origin)
      ? [
          { name: 'dsh_rc', secure: true, httpOnly: true, value: credential },
          { name: 'dsh_session', secure: true, value: 'other' },
        ]
      : existing === 'unavailable'
        ? Promise.reject(new Error('unavailable'))
        : existing
          ? [{ name: 'dsh_rc', value: 'independent' }]
          : [],
  )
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
    new Function('browser', source)({
      runtime: { connectNative: () => port },
      cookies: { getAll, set, onChanged: { addListener: vi.fn() } },
    })
  })
  receive({ type: 'mirrorCookie', origin, toOrigin: target, id: 'test' })
  return { set, getAll, ok: (await reply).ok }
}
