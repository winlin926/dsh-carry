import { request } from 'node:http'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createCarryServer, listen } from '../src/server.js'
import { Store } from '../src/store.js'
import { startDevServer } from './fixtures/dev-server.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface Reply {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
}

function call(port: number, path: string, options: { host?: string; method?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path, method: options.method ?? 'GET', headers: { host: options.host ?? '127.0.0.1:' + port } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

const dev = startDevServer(0)
const logs: string[] = []
let upstreamPort = 0
let port = 0
let server: ReturnType<typeof createCarryServer>

beforeAll(async () => {
  const ready = (await dev.ready) as { port: number }
  upstreamPort = ready.port
  server = createCarryServer({
    upstreamPort,
    listenPort: 0,
    token: 'test-token',
    store: new Store(mkdtempSync(join(tmpdir(), 'carry-'))),
    overlayScript: 'window.__carryTest = 1',
    version: '0.0.0-test',
    localHosts: new Set(['127.0.0.1', 'localhost']),
    log: (message: string) => logs.push(message),
  })
  port = await listen(server, 0)
})

afterAll(async () => {
  server.close()
  await dev.close()
})

it('injects the annotation script and a cover viewport into an HTML document', async () => {
  const reply = await call(port, '/')
  const body = reply.body.toString('utf8')
  expect(reply.status).toBe(200)
  expect(body).toContain('/_carry_/overlay.js')
  expect(body).toContain('viewport-fit=cover')
  expect(reply.headers['content-encoding']).toBeUndefined()
})

it('rewrites Host to the upstream authority', async () => {
  await call(port, '/')
  const last = dev.requests.filter((item: { url: string }) => item.url === '/').at(-1) as { host: string }
  expect(last.host).toBe('127.0.0.1:' + upstreamPort)
})

it('injects after decompressing a gzip document', async () => {
  const reply = await call(port, '/gzip')
  const body = reply.body.toString('utf8')
  expect(reply.headers['content-encoding']).toBeUndefined()
  expect(body).toContain('/_carry_/overlay.js')
})

it('passes binary bodies through untouched', async () => {
  const reply = await call(port, '/binary')
  expect([...reply.body]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03])
})

it('passes upstream errors through', async () => {
  const reply = await call(port, '/api/missing')
  expect(reply.status).toBe(500)
  expect(reply.body.toString('utf8')).toContain('fixture failure')
})

it('serves the overlay script', async () => {
  const reply = await call(port, '/_carry_/overlay.js')
  expect(reply.status).toBe(200)
  expect(reply.body.toString('utf8')).toContain('__carryTest')
})

it('refuses a tunnel host without the token', async () => {
  const reply = await call(port, '/', { host: 'demo.trycloudflare.com' })
  expect(reply.status).toBe(401)
})

it('accepts a tunnel host once the token is presented, then sets the cookie', async () => {
  const reply = await call(port, '/?k=test-token', { host: 'demo.trycloudflare.com' })
  expect(reply.status).toBe(302)
  expect(String(reply.headers['set-cookie'])).toContain('carry=test-token')
})

it('proxies a WebSocket upgrade', async () => {
  const socket = new WebSocket('ws://127.0.0.1:' + port + '/hmr')
  const message = await new Promise<string>((resolve, reject) => {
    socket.onopen = () => socket.send('ping')
    socket.onmessage = (event) => resolve(String(event.data))
    socket.onerror = () => reject(new Error('ws failed'))
    setTimeout(() => reject(new Error('ws timeout')), 5000)
  })
  socket.close()
  expect(message).toBe('echo:ping')
})

it('only asks upstream for encodings it can decode', async () => {
  await call(port, '/')
  const last = dev.requests.filter((item) => item.url === '/').at(-1)
  expect(last?.encoding).toBe('gzip, deflate, br')
  expect(String(last?.encoding)).not.toContain('zstd')
})

it('strips a strict CSP from the injected document and says so', async () => {
  logs.length = 0
  const reply = await call(port, '/csp')
  expect(reply.status).toBe(200)
  expect(reply.headers['content-security-policy']).toBeUndefined()
  expect(reply.body.toString('utf8')).toContain('/_carry_/overlay.js')
  expect(logs.some((line) => line.includes('CSP'))).toBe(true)
})

it('rewrites a loopback redirect into a relative location', async () => {
  const reply = await call(port, '/redirect')
  expect(reply.status).toBe(302)
  expect(reply.headers.location).toBe('/next?x=1')
})
