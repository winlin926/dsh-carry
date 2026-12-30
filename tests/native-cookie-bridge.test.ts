import { expect, it, vi } from 'vitest'
import { installScopedCookie, loadCookieBridge } from './fixtures/cookie-bridge.js'

it('sends the same single credential to Gecko and native callers and scopes older gateways on receipt', async () => {
  const origin = 'http://192.168.1.10:43128'
  const jar = 'dsh_rc_http_43129=b; dsh_rc=old; dsh_rc_https_43128=tls; theme=light; dsh_rc_http_43128=a'
  const remove = vi.fn()
  let stored = jar
  let command!: (message: unknown) => void
  const postMessage = vi.fn()
  const { send, receive } = loadCookieBridge({
    runtime: {
      connectNative: () => ({
        postMessage,
        onMessage: {
          addListener: (fn: typeof command) => {
            command = fn
          },
        },
        onDisconnect: { addListener: vi.fn() },
      }),
    },
    cookies: {
      remove,
      getAll: async () =>
        stored.split('; ').map((item) => {
          const [name, value] = item.split('=')
          return { name, value }
        }),
      onChanged: { addListener: vi.fn() },
    },
  })
  command({ type: 'getCookies', origin, id: 'a' })
  await vi.waitFor(() =>
    expect(postMessage).toHaveBeenCalledWith({
      type: 'cookies',
      origin,
      id: 'a',
      cookie: 'theme=light; dsh_rc=a',
    }),
  )
  expect(remove).not.toHaveBeenCalled()
  stored = jar.replace('dsh_rc=old', 'dsh_rc=a')
  command({ type: 'getCookies', origin, id: 'migrated' })
  await vi.waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith({ url: `${origin}/`, name: 'dsh_rc' }))
  const outgoing = (url: string, value = jar) =>
    send({ url, requestHeaders: [{ name: 'Cookie', value }] }).requestHeaders
  expect(outgoing(origin)).toEqual([{ name: 'Cookie', value: 'theme=light; dsh_rc=a' }])
  expect(outgoing('ws://192.168.1.10:43129/api')).toEqual([{ name: 'Cookie', value: 'theme=light; dsh_rc=b' }])
  expect(outgoing('wss://192.168.1.10:43128/api')).toEqual([{ name: 'Cookie', value: 'theme=light; dsh_rc=tls' }])
  expect(outgoing(origin, 'dsh_rc_http_43129=b')).toEqual([])
  expect(outgoing(origin, 'dsh_rc_http_43129=b; dsh_rc=old')).toEqual([{ name: 'Cookie', value: 'dsh_rc=old' }])
  const incoming = receive({
    url: origin,
    responseHeaders: [{ name: 'Set-Cookie', value: 'dsh_rc=a; HttpOnly; Path=/' }],
  })
  expect(incoming.responseHeaders[0]!.value).toBe('dsh_rc_http_43128=a; HttpOnly; Path=/')
})

it('installs a scoped relay-device credential without reading any other origin', async () => {
  const credential = `relay-${'a'.repeat(64)}.${'b'.repeat(43)}`
  const result = await installScopedCookie('http://192.168.1.10', credential)
  expect(result.ok).toBe(true)
  expect(result.getAll).not.toHaveBeenCalled()
  expect(result.set).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      name: 'dsh_rc_http_80',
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
    const remove = vi.fn()
    loadCookieBridge({
      runtime: { connectNative: () => port },
      cookies: {
        remove,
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
    for (const domain of domains) changed({ cookie: { domain, name: 'dsh_rc_https_443' } })
    command({ type: 'forgetOrigin', origin: 'https://deleted.example' })
    expect(remove).toHaveBeenCalledExactlyOnceWith({ url: 'https://deleted.example/', name: 'dsh_rc_https_443' })
    await vi.advanceTimersByTimeAsync(81)
    expect(postMessage.mock.calls.map(([msg]) => msg.origin)).toEqual(['https://one.example', 'https://two.example'])
  } finally {
    vi.useRealTimers()
  }
})
