import { describe, expect, it } from 'vitest'
import {
  loopbackOrigin,
  REMOTE_MARK,
  upstreamRequestHeaders,
  rewriteLocation,
  upstreamWebSocket,
  webServerOrigin,
} from '../src/upstream-http.js'

describe('upstreamRequestHeaders', () => {
  it('keeps ordinary headers and arrays, then injects the loopback envelope', () => {
    const headers = upstreamRequestHeaders(
      {
        headers: {
          host: 'desktop.example.com',
          cookie: 'remote-device=1',
          authorization: 'Bearer device',
          origin: 'https://desktop.example.com',
          referer: 'https://desktop.example.com/',
          connection: 'keep-alive',
          upgrade: 'websocket',
          'accept-encoding': 'gzip, br',
          forwarded: 'for=10.0.0.1',
          'sec-fetch-site': 'cross-site',
          'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'sec-websocket-version': '13',
          'sec-websocket-extensions': 'permessage-deflate',
          'sec-websocket-protocol': 'dsh',
          'x-forwarded-host': 'desktop.example.com',
          'x-forwarded-for': '10.0.0.1',
          'x-dsh-rc-remote': '1',
          'x-dsh-something': 'value',
          accept: 'text/html',
          'content-type': 'application/json',
          'user-agent': 'test-agent',
          'set-cookie': ['a=1; Path=/', 'b=2; HttpOnly'],
          'x-undefined': undefined,
        },
      },
      { upstreamOrigin: loopbackOrigin(53421), cookie: 'dsh_rc=host' },
    )

    expect(headers).toEqual({
      accept: 'text/html',
      'content-type': 'application/json',
      'user-agent': 'test-agent',
      'set-cookie': ['a=1; Path=/', 'b=2; HttpOnly'],
      host: '127.0.0.1:53421',
      cookie: 'dsh_rc=host',
      [REMOTE_MARK]: '1',
      origin: 'http://127.0.0.1:53421',
      'sec-fetch-site': 'same-origin',
      'accept-encoding': 'identity',
    })
    expect(Object.keys(headers)).not.toContain('x-undefined')
    expect(REMOTE_MARK).toBe('x-dsh-rc-remote')
  })

  it('injects only the envelope when the remote request has no headers', () => {
    expect(
      upstreamRequestHeaders({ headers: {} }, { upstreamOrigin: loopbackOrigin(43128), cookie: 'dsh_rc=abc' }),
    ).toEqual({
      host: '127.0.0.1:43128',
      cookie: 'dsh_rc=abc',
      [REMOTE_MARK]: '1',
      origin: 'http://127.0.0.1:43128',
      'sec-fetch-site': 'same-origin',
      'accept-encoding': 'identity',
    })
  })

  it('lets the caller override the remote marker', () => {
    const headers = upstreamRequestHeaders(
      { headers: { accept: '*/*' } },
      { upstreamOrigin: loopbackOrigin(1), cookie: 'c', mark: 'x-other-mark' },
    )
    expect(headers).toEqual({
      accept: '*/*',
      host: '127.0.0.1:1',
      cookie: 'c',
      'x-other-mark': '1',
      origin: 'http://127.0.0.1:1',
      'sec-fetch-site': 'same-origin',
      'accept-encoding': 'identity',
    })
    expect(headers).not.toHaveProperty(REMOTE_MARK)
  })

  it('strips blocked, x-forwarded*, and x-dsh* headers case-insensitively', () => {
    const headers = upstreamRequestHeaders(
      {
        headers: {
          Host: 'spoofed.example',
          COOKIE: 'forged=1',
          'X-DSH-RC-REMOTE': '0',
          'X-Dsh-Internal': 'secret',
          'X-Forwarded-For': '1.2.3.4',
          'Content-Type': 'application/json',
        },
      },
      { upstreamOrigin: loopbackOrigin(43128), cookie: 'dsh_rc=host' },
    )
    expect(headers).toEqual({
      'content-type': 'application/json',
      host: '127.0.0.1:43128',
      cookie: 'dsh_rc=host',
      [REMOTE_MARK]: '1',
      origin: 'http://127.0.0.1:43128',
      'sec-fetch-site': 'same-origin',
      'accept-encoding': 'identity',
    })
  })
})

it.each([
  ['http://127.0.0.1:8123', 'ws://127.0.0.1:8123'],
  ['http://[::1]:8123', 'ws://[::1]:8123'],
  ['https://[::1]:8123', 'wss://[::1]:8123'],
  ['https://localhost', 'wss://localhost'],
])('uses the actual WebServer authority, protocol and redirects for %s', (base, socket) => {
  const upstreamOrigin = webServerOrigin({ port: 1, getOrigin: () => base })
  expect(upstreamRequestHeaders({ headers: {} }, { upstreamOrigin, cookie: 'c' })).toMatchObject({
    host: new URL(base).host,
    origin: base,
  })
  expect(upstreamWebSocket(upstreamOrigin, '/api/remote.mux?x=1')).toBe(`${socket}/api/remote.mux?x=1`)
  const headers = { location: `${base}/plugins/list?a=1#pane` }
  rewriteLocation(headers, upstreamOrigin)
  expect(headers.location).toBe('/plugins/list?a=1#pane')
})

it('uses IPv4 loopback only for a port-only WebServer', () => {
  expect(webServerOrigin({ port: 8123 }).origin).toBe('http://127.0.0.1:8123')
  expect(() => webServerOrigin({})).toThrow('WebServer')
})
