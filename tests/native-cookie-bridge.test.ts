import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

const source = readFileSync(
  new URL('../android/app/src/main/assets/extensions/dsh-carry-bridge/background.js', import.meta.url),
  'utf8',
)

async function mirror(target: string, existing: boolean | 'unavailable' = false) {
  const origin = 'https://gateway.example'
  const set = vi.fn()
  const getAll = vi.fn(async ({ url }: { url: string }) =>
    url.startsWith(origin)
      ? [
          { name: 'dsh_rc', secure: true, httpOnly: true, value: 'fixture' },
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

it('refuses plaintext mirroring before reading any credential', async () => {
  const result = await mirror('http://192.168.1.10')
  expect(result.ok).toBe(false)
  expect(result.getAll).not.toHaveBeenCalled()
  expect(result.set).not.toHaveBeenCalled()
})

it('keeps HTTPS cookies secure without copying relay access or overwriting a separate pairing', async () => {
  const result = await mirror('https://lan.example')
  expect(result.ok).toBe(true)
  expect(result.set).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      name: 'dsh_rc',
      secure: true,
      httpOnly: true,
    }),
  )
  expect((await mirror('https://lan.example', true)).set).not.toHaveBeenCalled()
  const unavailable = await mirror('https://lan.example', 'unavailable')
  expect(unavailable.ok).toBe(false)
  expect(unavailable.set).not.toHaveBeenCalled()
})
