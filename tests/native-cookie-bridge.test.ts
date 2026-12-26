import { expect, it, vi } from 'vitest'
import { mirror, source } from './fixtures/cookie-bridge.js'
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

it.each(['https://other.example/path', 'https://user@other.example', 'https://gateway.example'])(
  'rejects a non-canonical or same-origin target %s before reading cookies',
  async (target) => {
    const result = await mirror(target)
    expect(result.ok).toBe(false)
    expect(result.getAll).not.toHaveBeenCalled()
  },
)

it('batches updates from different hosts without forgetting revocation or reviving a removed host', async () => {
  vi.useFakeTimers()
  try {
    let command!: (message: unknown) => void
    let changed!: (event: unknown) => void
    const postMessage = vi.fn()
    const port = {
      postMessage,
      onMessage: {
        addListener: (fn: typeof command) => {
          command = fn
        },
      },
      onDisconnect: { addListener: vi.fn() },
    }
    new Function('browser', source)({
      runtime: { connectNative: () => port },
      cookies: {
        getAll: async () => [],
        onChanged: {
          addListener: (fn: typeof changed) => {
            changed = fn
          },
        },
      },
    })
    const domains = ['one.example', 'two.example', 'deleted.example']
    for (const domain of domains) command({ type: 'trackOrigin', origin: `https://${domain}` })
    await vi.advanceTimersByTimeAsync(0)
    postMessage.mockClear()
    for (const domain of domains) changed({ cookie: { domain } })
    command({ type: 'forgetOrigin', origin: 'https://deleted.example' })
    await vi.advanceTimersByTimeAsync(81)
    expect(postMessage.mock.calls.map(([msg]) => msg.origin)).toEqual(['https://one.example', 'https://two.example'])
  } finally {
    vi.useRealTimers()
  }
})
