import { readFileSync } from 'node:fs'
import { vi } from 'vitest'
export const source = readFileSync(
  new URL('../../android/app/src/main/assets/extensions/dsh-carry-bridge/background.js', import.meta.url),
  'utf8',
)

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
    new Function('browser', source)({
      runtime: { connectNative: () => port },
      cookies: { getAll, set, onChanged: { addListener: vi.fn() } },
    })
  })
  receive({ type: 'setOriginCookie', origin: target, credential, id: 'test' })
  return { set, getAll, ok: (await reply).ok }
}
