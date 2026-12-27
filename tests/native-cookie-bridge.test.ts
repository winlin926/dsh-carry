import { expect, it, vi } from 'vitest'
import { installScopedCookie, source } from './fixtures/cookie-bridge.js'
it('installs a scoped relay-device credential without reading any other origin', async () => {
  const credential = `relay-${'a'.repeat(64)}.${'b'.repeat(43)}`
  const result = await installScopedCookie('http://192.168.1.10', credential)
  expect(result.ok).toBe(true)
  expect(result.getAll).not.toHaveBeenCalled()
  expect(result.set).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      name: 'dsh_rc',
      value: credential,
      secure: false,
      httpOnly: true,
    }),
  )
})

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
