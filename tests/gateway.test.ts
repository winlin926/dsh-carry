import { tempDir, listenLoopback } from './fixtures/resources.js'
import { TEST_DISCOVERY } from './fixtures/gateway.js'
import { loopbackOrigin } from '../src/upstream-http.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto'
import {
  closeSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { createServer, request } from 'node:http'
import { createServer as createNetServer, type Socket } from 'node:net'
import { once } from 'node:events'
import { WebSocket, WebSocketServer } from 'ws'
import { Gateway, type GatewayOptions, MANAGE_PATH, closeCode, safePath } from '../src/gateway.js'
import { PairingService } from '../src/pairing.js'
import { unifiedWorkerScript } from '../src/pwa-paths.js'
import { DIRECT_MARK, RELAY_MARK } from '../src/direct/protocol.js'
import type { PublicAccess } from '../src/public-access.js'
import type { PublicNodeDiscovery } from '../src/public-node.js'
const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
const TEST_FINGERPRINT = TEST_DISCOVERY.fingerprint

async function fixture(
  options: {
    publicDomain?: string
    index?: () => Promise<string>
    manage?: GatewayOptions['manage']
    ephemeral?: boolean
    discovery?: PublicNodeDiscovery
    addresses?: string[]
    directResolve?: (mark: string) => string | undefined
    relayDevice?: (mark: string) => string | undefined
  } = {},
) {
  const folder = tempDir('dsh-rc-gateway-')
  let gateway: Gateway
  let calls = 0
  const reports: Array<{ report: Record<string, unknown>; device?: { id: string; name: string } }> = []
  const seenCallers: Array<{ action: unknown; local: boolean; callerDeviceId?: string }> = []
  const upstreamCompression: Array<string> = []
  const pairing = new PairingService({ file: join(folder, 'devices.json'), onRevoke: (id) => gateway.revoke(id) })
  const upstream = createServer((req, res) => {
    calls++
    if (req.url?.startsWith('/api/sse')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('id: 1\ndata: 第一条\n\n')
      const timer = setInterval(() => res.write('event: tick\ndata: second\n\n'), 50)
      res.once('close', () => clearInterval(timer))
      return
    }
    if (req.url === '/api/hold') {
      res.writeHead(200)
      res.write('start')
      return
    }
    if (req.url === '/api/interrupted-asset') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'content-length': 1024 * 1024 })
      res.write('window.partial = true;')
      setImmediate(() => res.destroy())
      return
    }
    if (req.url === '/api/upload') {
      let size = 0
      req.on('data', (chunk) => (size += chunk.length))
      req.on('end', () => res.end(JSON.stringify({ size })))
      return
    }
    // A cached asset: the Host now offers an ETag and answers 304 for a phone that already has it.
    if (req.url === '/api/asset') {
      const etag = '"asset-1"'
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { etag })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag })
      res.end('<p>one</p>')
      return
    }
    res.setHeader('set-cookie', 'host-secret=should-never-reach-client')
    res.end(JSON.stringify({ cookie: req.headers.cookie, origin: req.headers.origin }))
  })
  const wss = new WebSocketServer({
    server: upstream,
    perMessageDeflate: true,
    handleProtocols: (protocols) => (protocols.has('second') ? 'second' : false),
  })
  wss.on('connection', (ws) => {
    upstreamCompression.push(String(ws.extensions))
    ws.on('message', (data, binary) => {
      if (String(data) === 'close-without-code') {
        ws.close()
        return
      }
      ws.send(data, { binary })
    })
  })
  const port = await listenLoopback(upstream)
  cleanup.push(() => {
    for (const client of wss.clients) client.terminate()
    wss.close()
  })
  gateway = new Gateway({
    pairing,
    upstreamOrigin: loopbackOrigin(port),
    upstreamCookie: () => 'host-private=secret',
    manage:
      options.manage ??
      (async (input, local, callerDeviceId) => {
        seenCallers.push({ action: input.action, local, callerDeviceId })
        if (input.action === 'approve' && !local) throw new Error('本机确认')
        return { local }
      }),
    index:
      options.index ??
      (async () =>
        '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Host</title></head><body><div id="root"></div></body></html>'),
    nodeVersion: '0.7.1',
    onBootReport: (report, device) => {
      reports.push({ report, device })
    },
    ephemeral: () => options.ephemeral === true,
    ...(options.publicDomain ? { public: () => ({ domain: options.publicDomain }) as unknown as PublicAccess } : {}),
    discovery: options.discovery,
    ...(options.addresses ? { addresses: () => options.addresses! } : {}),
    ...(options.directResolve
      ? { direct: { resolve: options.directResolve, offer: async () => ({ sessionId: '', sdp: '' }) } }
      : {}),
    ...(options.relayDevice ? { relayDevice: options.relayDevice } : {}),
  })
  await gateway.listen('127.0.0.1')
  cleanup.push(() => gateway.close())
  const base = `http://127.0.0.1:${gateway.port}`
  const claim = pairing.request(pairing.issue().token, 'Android')
  pairing.approve(claim.id)
  const credential = pairing.claim(claim.id, claim.key).credential!
  return {
    base,
    pairing,
    gateway,
    rate: gateway['rate'].bind(gateway),
    post: (path: string, body: Record<string, unknown>, cookie?: string) =>
      fetch(base + path, {
        method: 'POST',
        headers: { origin: base, 'content-type': 'application/json', ...(cookie && { cookie }) },
        body: JSON.stringify(body),
      }),
    seenCallers,
    credential,
    folder,
    calls: () => calls,
    cookie: `dsh_rc=${credential}`,
    reports,
    upstreamCompression,
  }
}
describe('gateway admission and transport', () => {
  it('migrates a legacy browser and keeps two ports independent across renewal, sockets and revocation', async () => {
    const a = await fixture()
    const b = await fixture()
    const get = (base: string, cookie: string) => fetch(base + '/', { headers: { cookie } })
    const migrate = async (f: typeof a) => {
      const response = await get(f.base, f.cookie)
      expect(response.status).toBe(200)
      const pair = response.headers.get('set-cookie')!.split(';')[0]!
      expect(pair).toBe(`dsh_rc_http_${f.gateway.port}=${f.credential}`)
      return pair
    }
    const first = await migrate(a)
    const second = await migrate(b)
    const jar = [second, first, a.cookie].join('; ')
    expect((await get(a.base, second)).status).toBe(403)
    expect((await get(b.base, jar)).headers.getSetCookie()).toEqual([expect.stringContaining(second)])
    expect((await get(a.base, jar)).headers.getSetCookie()).toEqual([
      expect.stringContaining(first),
      expect.stringMatching(/^dsh_rc=; .*Max-Age=0$/),
    ])
    const socket = new WebSocket(a.base.replace('http:', 'ws:') + '/api/remote.mux', {
      headers: { origin: a.base, cookie: jar },
    })
    await once(socket, 'open')
    const closed = once(socket, 'close')
    a.pairing.revoke(a.pairing.list()[0]!.id)
    await closed
    const denied = await get(a.base, jar)
    expect(denied.status).toBe(403)
    expect(denied.headers.get('x-dsh-access')).toBe('revoked')
    expect((await get(b.base, jar)).status).toBe(200)
    expect((await get(b.base, `dsh_rc_http_${b.gateway.port}=invalid; ${b.cookie}`)).status).toBe(403)
  })

  it('refuses unauthenticated requests without reaching the Host', async () => {
    const f = await fixture()
    const response = await fetch(`${f.base}/api/secrets`)
    expect(response.status).toBe(403)
    expect(f.calls()).toBe(0)
  })
  it('rejects Host spoofing and cross-origin requests', async () => {
    const f = await fixture()
    const spoofed = await new Promise<number | undefined>((resolve) => {
      const req = request(`${f.base}/api/x`, { headers: { cookie: f.cookie, host: 'evil.example' } }, (response) => {
        response.resume()
        resolve(response.statusCode)
      })
      req.end()
    })
    expect(spoofed).toBe(403)
    expect(
      (await fetch(`${f.base}/api/x`, { headers: { cookie: f.cookie, origin: 'https://evil.example' } })).status,
    ).toBe(403)
    expect(f.calls()).toBe(0)
  })
  it('rejects forwarded requests whose Host was rewritten while preserving the public Host path', async () => {
    const f = await fixture({ publicDomain: 'https://dsh.example' })
    const host = `127.0.0.1:${f.gateway.port}`
    const raw = (path: string, headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const req = request({ hostname: '127.0.0.1', port: f.gateway.port, path, headers }, (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        })
        req.on('error', reject)
        req.end()
      })
    const forwarded = { 'x-forwarded-for': '203.0.113.9' }
    expect(await raw('/rc/health', { host: 'dsh.example', ...forwarded })).toBe(200)
    expect(await raw('/rc/health', { host, ...forwarded })).toBe(403)
    expect(await raw('/pair', { host, ...forwarded })).toBe(403)
    // Direct LAN traffic without proxy headers still works as the LAN fallback entry.
    expect(await raw('/pair', { host })).toBe(200)

    const url = f.base.replace('http:', 'ws:') + '/api/echo'
    const proxied = new WebSocket(url, {
      headers: { host: 'dsh.example', origin: 'https://dsh.example', cookie: f.cookie, ...forwarded },
    })
    await once(proxied, 'open')
    proxied.close()
    const rewritten = new WebSocket(url, {
      headers: { host, origin: f.base, cookie: f.cookie, ...forwarded },
    })
    const [failure] = await once(rewritten, 'error')
    expect(String(failure.message)).toContain('403')
  })
  it('accepts a Host header without :80 when the plain-HTTP gateway listens on port 80', async () => {
    const f = await fixture()
    const actualPort = f.gateway.port
    ;(f.gateway as unknown as { port: number }).port = 80
    f.gateway.allowAuthority('127.0.0.1:80')
    f.gateway.allowAuthority('localhost:80')
    const statusFor = (host: string) =>
      new Promise<number | undefined>((resolve) => {
        const req = request(
          { hostname: '127.0.0.1', port: actualPort, path: '/api/data', headers: { host, cookie: f.cookie } },
          (response) => {
            response.resume()
            resolve(response.statusCode)
          },
        )
        req.end()
      })
    expect(await statusFor('127.0.0.1')).toBe(200)
    expect(await statusFor('127.0.0.1:80')).toBe(200)
    expect(await statusFor('localhost')).toBe(200)
    expect(f.calls()).toBe(3)
    expect(await statusFor('evil.example')).toBe(403)
    expect(await statusFor('127.0.0.1:81')).toBe(403)
    expect(f.calls()).toBe(3)
  })
  it('never forwards device cookies or returns Host cookies', async () => {
    const f = await fixture()
    const response = await fetch(`${f.base}/api/data`, {
      headers: { cookie: f.cookie, 'x-forwarded-host': 'evil.example' },
    })
    const data = await response.json()
    expect(data.cookie).toBe('host-private=secret')
    expect(data.cookie).not.toContain(f.credential)
    expect(response.headers.get('set-cookie')).not.toContain('host-secret')
  })
  it('serves a gated official shell whose boot hooks load before the Host scripts', async () => {
    const f = await fixture(),
      response = await fetch(f.base, { headers: { cookie: f.cookie } }),
      html = await response.text()
    expect(html).toContain('<div id="root"></div>')
    const match = html.match(/<script src="(\/rc\/boot\.js\?v=[A-Za-z0-9_-]{22})"><\/script>/)
    expect(match).not.toBeNull()
    expect(html).not.toContain(f.credential)
    const boot = await (await fetch(`${f.base}${match![1]}`, { headers: { cookie: f.cookie } })).text()
    expect(boot).toContain('__DSH_TRANSPORT__')
    expect(boot).toContain('__DSH_REMOTE_CONTROL__')
  })
  it('keeps same-named previews and their relative assets separate across workspace directories', async () => {
    const f = await fixture()
    const previews = []
    for (const name of ['frontend', '第二目录']) {
      const root = join(f.folder, name)
      mkdirSync(root)
      const page = join(root, 'index.html')
      writeFileSync(page, `<link rel="stylesheet" href="site.css"><p>${name}</p>`)
      writeFileSync(join(root, 'site.css'), `/* ${name} */`)
      const response = await fetch(`${f.base}/rc/workspace-file?p=${encodeURIComponent(page)}`, {
        headers: { cookie: f.cookie },
        redirect: 'manual',
      })
      expect(response.status).toBe(303)
      previews.push({ name, url: new URL(response.headers.get('location')!, f.base) })
    }
    for (const { name, url } of previews) {
      expect(await (await fetch(url)).text()).toContain(`<p>${name}</p>`)
      expect(await (await fetch(new URL('site.css', url))).text()).toBe(`/* ${name} */`)
    }
  })
  it('opens a complete local HTML site in an isolated temporary preview', async () => {
    const f = await fixture(),
      site = join(f.folder, 'site')
    mkdirSync(join(site, 'assets'), { recursive: true })
    writeFileSync(
      join(site, 'index.html'),
      '<link rel="stylesheet" href="assets/site.css"><script type="module" src="assets/site.js"></script>',
    )
    writeFileSync(join(site, 'assets', 'site.css'), 'body { color: rgb(1, 2, 3) }')
    writeFileSync(join(site, 'assets', 'site.js'), 'export const loaded = true')
    writeFileSync(join(f.folder, 'outside.txt'), 'outside')
    const opened = await fetch(`${f.base}/rc/workspace-file?p=${encodeURIComponent(join(site, 'index.html'))}`, {
      headers: { cookie: f.cookie },
      redirect: 'manual',
    })
    expect(opened.status).toBe(303)
    const location = opened.headers.get('location')!
    expect(location).toMatch(/^\/rc\/workspace-preview\/[A-Za-z0-9_-]{43}\/index\.html$/)
    expect(location).not.toContain(f.credential)
    expect((await fetch(f.base + location)).status).toBe(200)
    // The capability path, rather than the DSH cookie, works with an opaque origin.
    const html = await fetch(f.base + location, { headers: { cookie: f.cookie, origin: 'null' } })
    expect(html.status).toBe(200)
    expect(html.headers.get('content-security-policy')).toContain('sandbox allow-scripts')
    expect(html.headers.get('content-security-policy')).not.toContain('allow-same-origin')
    expect(html.headers.get('origin-agent-cluster')).toBe('?1')
    const base = location.slice(0, location.lastIndexOf('/'))
    const css = await fetch(`${f.base}${base}/assets/site.css`, { headers: { origin: 'null' } })
    expect(css.status).toBe(200)
    expect(css.headers.get('content-type')).toContain('text/css')
    expect(await css.text()).toContain('rgb(1, 2, 3)')
    expect(
      (
        await fetch(`${f.base}${base}/assets/site.css`, {
          headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'style' },
        })
      ).status,
    ).toBe(200)
    const module = await fetch(`${f.base}${base}/assets/site.js`, { headers: { origin: 'null' } })
    expect(module.status).toBe(200)
    expect(module.headers.get('access-control-allow-origin')).toBe('null')
    expect(
      (await fetch(`${f.base}${base}/assets/site.js`, { headers: { origin: 'https://evil.example' } })).status,
    ).toBe(403)
    expect((await fetch(`${f.base}${base}/%2e%2e/outside.txt`, { headers: { origin: 'null' } })).status).toBe(404)
    expect((await fetch(`${f.base}${base}/`, { method: 'HEAD', headers: { origin: 'null' } })).status).toBe(404)
    f.pairing.revoke(f.pairing.list()[0]!.id)
    expect((await fetch(f.base + location, { headers: { cookie: f.cookie, origin: 'null' } })).status).toBe(404)
  })
  it('keeps XML isolated in both file routes and grants only reviewed extra files to the page', async () => {
    const f = await fixture()
    const headers = { cookie: f.cookie }
    const open = (file: string) =>
      fetch(f.base + '/rc/workspace-file?p=' + encodeURIComponent(join(f.folder, file)), { headers })
    mkdirSync(join(f.folder, 'charts'))
    writeFileSync(
      join(f.folder, 'demo.html'),
      '<script type="module" src="./charts/render.js"></script><link href="site.css">',
    )
    mkdirSync(join(f.folder, 'data'))
    writeFileSync(join(f.folder, 'data', 'rows.json'), '[]')
    writeFileSync(join(f.folder, 'charts/render.js'), 'fetch("./charts/data.xml"); fetch("./data/" + fileName)')
    writeFileSync(join(f.folder, 'charts/data.xml'), '<items/>')
    writeFileSync(join(f.folder, 'site.css'), '@font-face{font-family:test;src:url(./test.woff2)}')
    writeFileSync(join(f.folder, 'test.woff2'), 'test font')
    writeFileSync(join(f.folder, 'notes.txt'), 'unrelated')
    writeFileSync(join(f.folder, 'private.json'), '{}')
    const page = await open('demo.html')
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain("form-action 'none'")
    const csp = page.headers.get('content-security-policy') ?? ''
    // WebKit ignores 'self' for an opaque sandbox origin, so the preview names its own origin.
    expect(csp).toContain(`connect-src 'self' ${f.base} https: wss: http: ws: data: blob:`)
    expect(csp).not.toContain('allow-same-origin')
    const resource = (name: string) => fetch(new URL(name, page.url), { headers: { origin: 'null' } })
    expect((await resource('site.css')).status).toBe(200)
    expect((await resource('test.woff2')).status).toBe(200)
    expect((await resource('charts/render.js')).status).toBe(200)
    expect((await resource('data/rows.json')).status).toBe(200)
    for (const response of [await open('charts/data.xml'), await resource('charts/data.xml')]) {
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('application/xml')
      expect(response.headers.get('content-security-policy')).toBe('sandbox')
    }
    for (const name of ['notes.txt', 'private.json']) expect((await resource(name)).status).toBe(404)
    const endpoint = f.base + '/rc/preview-access'
    const access = (path: string) => fetch(`${endpoint}?p=${encodeURIComponent(path)}`, { headers })
    expect((await access(join(f.folder, 'other', 'demo.html'))).status).toBe(204)
    const pending = await (await access(join(f.folder, 'demo.html'))).json()
    expect(pending.files).toEqual(['notes.txt', 'private.json'])
    // A short name or symlink pointing at the same file must find the same pending site.
    const alias = join(tempDir('dsh-rc-alias-'), 'site')
    symlinkSync(f.folder, alias, process.platform === 'win32' ? 'junction' : 'dir')
    const aliased = await access(join(alias, 'demo.html'))
    expect(aliased.status).toBe(200)
    expect((await aliased.json()).token).toBe(pending.token)
    const grant = (files: string[], origin = f.base) =>
      fetch(endpoint, {
        method: 'POST',
        headers: { ...headers, origin, 'content-type': 'application/json' },
        body: JSON.stringify({ token: pending.token, files, allow: true }),
      })
    expect((await grant(pending.files, 'null')).status).toBe(403)
    expect((await grant(['not-requested.txt'])).status).toBe(404)
    expect((await grant(['notes.txt'])).status).toBe(204)
    expect(await (await resource('notes.txt')).text()).toBe('unrelated')
    expect((await resource('private.json')).status).toBe(404)
    const other = await open('demo.html')
    expect((await fetch(new URL('notes.txt', other.url))).status).toBe(404)
    f.pairing.revoke(f.pairing.list()[0]!.id)
    expect((await resource('notes.txt')).status).toBe(404)
    const denied = await fetch(endpoint, { headers })
    expect(denied.status).toBe(403)
    expect(denied.headers.get('x-dsh-access')).toBe('revoked')
    expect((await fetch(endpoint)).headers.has('x-dsh-access')).toBe(false)
  })
  it('matches pending previews by the current directory alias and the full entry path', async () => {
    const f = await fixture()
    const headers = { cookie: f.cookie }
    const alias = join(tempDir('dsh-rc-alias-'), 'workspace')
    const pending = () =>
      fetch(`${f.base}/rc/preview-access?p=${encodeURIComponent(join(alias, 'site', 'index.html'))}`, { headers })
    const link = (root: string) => symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir')
    const first = join(f.folder, 'first')
    const second = join(f.folder, 'second')
    for (const root of [first, second]) {
      const dir = join(root, 'site')
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'index.html'), '<p>preview</p>')
    }
    const entry = join(first, 'site', 'index.html')
    writeFileSync(join(first, 'site', 'extra.txt'), 'needs approval')
    const page = await fetch(`${f.base}/rc/workspace-file?p=${encodeURIComponent(entry)}`, { headers })
    const extra = new URL('extra.txt', page.url)
    expect((await fetch(extra)).status).toBe(404)
    link(first)
    const result = await pending()
    expect(result.status).toBe(200)
    expect((await result.json()).files).toEqual(['extra.txt'])
    expect((await fetch(extra)).status).toBe(404)
    unlinkSync(alias)
    link(second)
    expect((await pending()).status).toBe(204)
    unlinkSync(alias)
    link(first)
    unlinkSync(entry)
    expect((await pending()).status).toBe(204)
  })

  it('rejects network and device names before opening workspace files', async () => {
    const f = await fixture()
    for (const name of [
      '/\\server/share',
      '//server/share',
      '\\\\?\\C:\\doc',
      '\\\\.\\pipe\\test',
      'C:\\data.txt:stream',
    ]) {
      const response = await fetch(f.base + '/rc/workspace-file?p=' + encodeURIComponent(name), {
        headers: { cookie: f.cookie },
      })
      expect(response.status).toBe(400)
    }
  })
  it('sandboxes SVG workspace files so their scripts cannot use the gateway origin', async () => {
    const f = await fixture(),
      file = join(f.folder, 'picture.svg')
    writeFileSync(file, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const response = await fetch(`${f.base}/rc/workspace-file?p=${encodeURIComponent(file)}`, {
      headers: { cookie: f.cookie },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('image/svg+xml')
    expect(response.headers.get('content-security-policy')).toBe('sandbox')
  })
  it('rejects oversized files before reading and streams ordinary files with their size', async () => {
    const f = await fixture(),
      large = join(f.folder, 'large.bin'),
      small = join(f.folder, 'message.txt')
    const descriptor = openSync(large, 'w')
    try {
      ftruncateSync(descriptor, 48 * 1024 * 1024 + 1)
    } finally {
      closeSync(descriptor)
    }
    writeFileSync(small, '手机文件预览')
    const getFile = (path: string) =>
      fetch(`${f.base}/rc/workspace-file?p=${encodeURIComponent(path)}`, { headers: { cookie: f.cookie } })
    expect((await getFile(large)).status).toBe(413)
    expect((await getFile(f.folder)).status).toBe(404)
    // Capability preview URLs also enforce the 48 MiB cap on sibling files.
    writeFileSync(join(f.folder, 'index.html'), '<p>ok</p>')
    const previewOpened = await fetch(
      `${f.base}/rc/workspace-file?p=${encodeURIComponent(join(f.folder, 'index.html'))}`,
      { headers: { cookie: f.cookie }, redirect: 'manual' },
    )
    const previewBase = previewOpened.headers.get('location')!.replace(/\/[^/]+$/, '')
    expect((await fetch(`${f.base}${previewBase}/large.bin`, { headers: { origin: 'null' } })).status).toBe(413)
    const response = await getFile(small)
    expect(response.headers.get('content-length')).toBe(String(Buffer.byteLength('手机文件预览')))
    expect(await response.text()).toBe('手机文件预览')
  })
  it('expires unused preview capabilities and keeps resources inside their real directory', async () => {
    const f = await fixture(),
      site = join(f.folder, 'site')
    mkdirSync(site)
    writeFileSync(join(site, 'index.html'), '<p>page</p>')
    writeFileSync(join(f.folder, 'secret.txt'), 'not part of the preview')
    const open = async () => {
      const response = await fetch(`${f.base}/rc/workspace-file?p=${encodeURIComponent(join(site, 'index.html'))}`, {
        headers: { cookie: f.cookie },
        redirect: 'manual',
      })
      return response.headers.get('location')!
    }
    const location = await open()
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000 + 1)
    try {
      expect((await fetch(f.base + location)).status).toBe(404)
    } finally {
      vi.useRealTimers()
    }
    const next = await open(),
      escaped = next.replace('/index.html', '/%252e%252e/secret.txt')
    expect((await fetch(f.base + escaped)).status).toBe(403)
    const other = next.replace('/index.html', '/%2Fetc%2Fpasswd')
    expect((await fetch(f.base + other)).status).toBe(404)
    await f.gateway.close()
    await expect(fetch(f.base + next)).rejects.toThrow()
  })
  it('retires a preview capability that stays in use past its absolute lifetime', async () => {
    const f = await fixture(),
      site = join(f.folder, 'site')
    mkdirSync(site)
    writeFileSync(join(site, 'index.html'), '<p>page</p>')
    const open = await fetch(`${f.base}/rc/workspace-file?p=${encodeURIComponent(join(site, 'index.html'))}`, {
      headers: { cookie: f.cookie },
      redirect: 'manual',
    })
    const location = open.headers.get('location')!,
      issued = Date.now()
    vi.useFakeTimers()
    try {
      for (const hours of [1.5, 3, 4.5, 6, 7.5, 9, 10.5]) {
        vi.setSystemTime(issued + hours * 3600_000)
        expect((await fetch(f.base + location)).status).toBe(200)
      }
      vi.setSystemTime(issued + 12 * 3600_000 + 1)
      expect((await fetch(f.base + location)).status).toBe(404)
    } finally {
      vi.useRealTimers()
    }
    await f.gateway.close()
  })
  it('checks the live Host before reusing a rendered shell or returning 304', async () => {
    const index = vi.fn(async () => '<head></head><body>one</body>')
    const f = await fixture({ index })
    const first = await fetch(f.base, { headers: { cookie: f.cookie } })
    expect(await first.text()).toContain('<body>one</body>')
    const headers = { cookie: f.cookie, 'if-none-match': first.headers.get('etag')! }
    expect((await fetch(f.base, { headers })).status).toBe(304)
    index.mockResolvedValueOnce('<head></head><body>two</body>').mockRejectedValueOnce(new Error('offline'))
    const next = await fetch(f.base, { headers })
    expect(next.headers.get('etag')).not.toBe(headers['if-none-match'])
    expect(await next.text()).toContain('<body>two</body>')
    expect((await fetch(f.base, { headers })).status).toBe(502)
    expect(index).toHaveBeenCalledTimes(4)
  })

  it('serves the Host page itself with a versioned immutable boot script, gzip HTML, Link preload, and ETag fallback', async () => {
    const f = await fixture()
    const page = await fetch(`${f.base}/`, { headers: { cookie: f.cookie, 'accept-encoding': 'gzip' } })
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(page.headers.get('content-encoding')).toBe('gzip')
    expect(page.headers.get('vary')).toContain('accept-encoding')
    const html = await page.text()
    expect(html).toContain('<div id="root"></div>')
    const match = html.match(/<script src="(\/rc\/boot\.js\?v=([A-Za-z0-9_-]{22}))"><\/script>/)
    expect(match).not.toBeNull()
    const versionedUrl = match![1]!
    const version = match![2]!
    expect(page.headers.get('link')).toBe(`<${versionedUrl}>; rel=preload; as=script`)

    const plainPage = await fetch(`${f.base}/`, { headers: { cookie: f.cookie, 'accept-encoding': 'identity' } })
    expect(plainPage.status).toBe(200)
    expect(plainPage.headers.get('content-encoding')).toBeNull()
    expect(plainPage.headers.get('link')).toBe(`<${versionedUrl}>; rel=preload; as=script`)
    expect(await plainPage.text()).toContain(versionedUrl)

    const versioned = await fetch(`${f.base}${versionedUrl}`, {
      headers: { cookie: f.cookie, 'accept-encoding': 'gzip' },
    })
    expect(versioned.status).toBe(200)
    expect(versioned.headers.get('content-type')).toContain('text/javascript')
    expect(versioned.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
    expect(versioned.headers.get('etag')).toBe(`"${version}"`)
    expect(versioned.headers.get('vary')).toContain('accept-encoding')
    expect(await versioned.text()).toContain('__DSH_REMOTE_CONTROL__')

    // Mismatched `?v=` never gets `immutable`, preventing stale cache pinning.
    const mismatched = await fetch(`${f.base}/rc/boot.js?v=stale12345678901234567`, {
      headers: { cookie: f.cookie },
    })
    expect(mismatched.status).toBe(200)
    expect(mismatched.headers.get('cache-control')).toBe('private, no-cache')

    expect((await fetch(`${f.base}/rc/boot.js`, { method: 'POST', headers: { cookie: f.cookie } })).status).toBe(405)
    expect(f.calls()).toBe(0)
  })
  it('revalidates the unversioned boot script with a content Etag instead of resending it', async () => {
    const f = await fixture()
    const first = await fetch(`${f.base}/rc/boot.js`, { headers: { cookie: f.cookie } })
    const etag = first.headers.get('etag')!
    expect(first.status).toBe(200)
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{22}"$/)
    expect(first.headers.get('cache-control')).toBe('private, no-cache')
    expect(await first.text()).toContain('__DSH_REMOTE_CONTROL__')
    const cached = await fetch(`${f.base}/rc/boot.js`, { headers: { cookie: f.cookie, 'if-none-match': etag } })
    expect(cached.status).toBe(304)
    expect(cached.headers.get('etag')).toBe(etag)
    expect(await cached.text()).toBe('')
    const head = await fetch(`${f.base}/rc/boot.js`, { method: 'HEAD', headers: { cookie: f.cookie } })
    expect(head.status).toBe(200)
    expect(head.headers.get('etag')).toBe(etag)
    expect(await head.text()).toBe('')
    // A copy from an older build is not this build.
    expect(
      (await fetch(`${f.base}/rc/boot.js`, { headers: { cookie: f.cookie, 'if-none-match': '"stale"' } })).status,
    ).toBe(200)
    expect(f.calls()).toBe(0)
  })
  it('sends retired phone-interface links to the Host page, after authorization only', async () => {
    const f = await fixture()
    expect((await fetch(f.base + '/?ui=native')).status).toBe(403)
    for (const query of ['native', 'custom', 'evil']) {
      const response = await fetch(`${f.base}/?ui=${query}`, { headers: { cookie: f.cookie }, redirect: 'manual' })
      expect(response.status).toBe(302)
      expect(response.headers.get('location')).toBe('/')
    }
    expect(f.calls()).toBe(0)
  })
  it('refuses remote approvals including encoded management paths', async () => {
    const f = await fixture()
    for (const path of [MANAGE_PATH, '/api/%64sh-remote-connect/manage']) {
      expect(
        (
          await fetch(f.base + path, {
            method: 'POST',
            headers: { cookie: f.cookie, 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'approve' }),
          })
        ).status,
      ).toBe(400)
    }
    expect(f.calls()).toBe(0)
  })
  it('streams binary uploads without JSON conversion', async () => {
    const f = await fixture(),
      data = new Uint8Array(262144).fill(251)
    const response = await fetch(`${f.base}/api/upload`, { method: 'POST', headers: { cookie: f.cookie }, body: data })
    expect(await response.json()).toEqual({ size: data.length })
  })
  it('keeps the Host ETag and answers 304 without a body or a second compression', async () => {
    const f = await fixture()
    const first = await fetch(`${f.base}/api/asset`, { headers: { cookie: f.cookie, 'accept-encoding': 'gzip' } })
    expect(first.status).toBe(200)
    expect(first.headers.get('content-encoding')).toBe('gzip')
    expect(first.headers.get('vary')).toContain('accept-encoding')
    expect(first.headers.get('etag')).toBe('"asset-1"')
    expect(await first.text()).toBe('<p>one</p>')
    // The phone revalidates with the ETag it kept; the cached copy was this gateway's gzip variant.
    const cached = await fetch(`${f.base}/api/asset`, {
      headers: { cookie: f.cookie, 'accept-encoding': 'gzip', 'if-none-match': '"asset-1"' },
    })
    expect(cached.status).toBe(304)
    expect(cached.headers.get('content-encoding')).toBeNull()
    expect(cached.headers.get('vary')).toContain('accept-encoding')
    expect(await cached.text()).toBe('')
  })
  it('ends an interrupted asset response instead of leaving the browser waiting', async () => {
    const f = await fixture()
    for (const encoding of ['gzip', 'identity']) {
      const response = fetch(`${f.base}/api/interrupted-asset`, {
        headers: { cookie: f.cookie, 'accept-encoding': encoding },
        signal: AbortSignal.timeout(1000),
      }).then((response) => response.text())
      await expect(response).rejects.toMatchObject({ name: 'TypeError' })
    }
    expect((await fetch(`${f.base}/api/asset`, { headers: { cookie: f.cookie } })).status).toBe(200)
  })
  it('compresses the WebSocket legs a phone uses to load a long session', async () => {
    const f = await fixture(),
      ws = new WebSocket(f.base.replace('http:', 'ws:') + '/api/remote.mux', {
        headers: { cookie: f.cookie, origin: f.base },
        perMessageDeflate: true,
      })
    await once(ws, 'open')
    expect(ws.extensions).toContain('permessage-deflate')
    ws.send('compressed hello')
    expect(String((await once(ws, 'message'))[0])).toBe('compressed hello')
    await vi.waitFor(() => expect(f.upstreamCompression.length).toBeGreaterThan(0))
    expect(f.upstreamCompression.join()).not.toContain('permessage-deflate')
    ws.close()
  })
  it('reports an active mux route and clears it after the session closes', async () => {
    const f = await fixture()
    const headers = { cookie: f.cookie, origin: f.base }
    const deviceId = f.pairing.list()[0]!.id
    expect((await fetch(f.base + '/rc/boot.js')).status).toBe(403)
    const boot = await (await fetch(f.base + '/rc/boot.js', { headers })).text()
    expect(boot).toContain('"entry":"lan","version":"0.7.1"')
    const wsBase = f.base.replace('http:', 'ws:')
    const other = new WebSocket(wsBase + '/api/other', { headers })
    await once(other, 'open')
    expect(f.gateway.route(deviceId)).toBeUndefined()
    const session = new WebSocket(wsBase + '/api/remote.mux', { headers })
    await once(session, 'open')
    expect(f.gateway.route(deviceId)).toBe('lan')
    const checkMux = async () =>
      (
        await fetch(f.base + '/rc/ping', {
          headers: { ...headers, 'x-dsh-check-mux': '1' },
        })
      ).headers.get('x-dsh-mux')
    expect(await checkMux()).toBe('alive')
    await fetch(f.base + '/api/data', { headers })
    expect(f.gateway.route(deviceId)).toBe('lan')
    const closed = once(session, 'close')
    session.close()
    await closed
    await vi.waitFor(() => expect(f.gateway.route(deviceId)).toBeUndefined())
    expect(await checkMux()).toBe('lost')
    other.close()
  })
  it('probes only browser-cookie mux sockets on the matching leg and enforces post-await auth on /rc/ping', async () => {
    let deviceId = ''
    const f = await fixture({
      publicDomain: 'https://dsh.example.com',
      directResolve: (mark) => (mark === 'direct-1' ? deviceId : undefined),
      relayDevice: (mark) => (mark === 'relay-1' ? deviceId : undefined),
    })
    deviceId = f.pairing.list()[0]!.id
    const wsBase = f.base.replace('http:', 'ws:')
    const lanHeaders = { cookie: f.cookie, origin: f.base }
    const checkLanMux = async () => fetch(`${f.base}/rc/ping`, { headers: { ...lanHeaders, 'x-dsh-check-mux': '1' } })

    // Loopback direct and relay bridge mux sockets must never produce a false browser `alive`.
    const directWs = new WebSocket(`${wsBase}/api/remote.mux`, {
      headers: { [DIRECT_MARK]: 'direct-1', origin: f.base },
    })
    const relayWs = new WebSocket(`${wsBase}/api/remote.mux`, {
      headers: { [RELAY_MARK]: 'relay-1', origin: f.base },
    })
    cleanup.push(
      () => directWs.terminate(),
      () => relayWs.terminate(),
    )
    await Promise.all([once(directWs, 'open'), once(relayWs, 'open')])
    expect((await checkLanMux()).headers.get('x-dsh-mux')).toBe('lost')

    // A browser mux socket on the public leg must not satisfy a LAN mux probe.
    const publicBrowserWs = new WebSocket(`${wsBase}/api/remote.mux`, {
      headers: { cookie: f.cookie, host: 'dsh.example.com', origin: 'https://dsh.example.com' },
    })
    cleanup.push(() => publicBrowserWs.terminate())
    await once(publicBrowserWs, 'open')
    expect((await checkLanMux()).headers.get('x-dsh-mux')).toBe('lost')

    // A single browser mux socket on the matching LAN leg is probed despite bridge sockets existing.
    const lanBrowserWs = new WebSocket(`${wsBase}/api/remote.mux`, {
      headers: lanHeaders,
      autoPong: false,
    })
    cleanup.push(() => lanBrowserWs.terminate())
    await once(lanBrowserWs, 'open')
    let respondPong = true
    let onNextPing: (() => void) | undefined
    lanBrowserWs.on('ping', () => {
      onNextPing?.()
      onNextPing = undefined
      if (respondPong) lanBrowserWs.pong()
    })
    // Wait for the initial RTT probe ping to finish before starting the /rc/ping mux probe.
    await new Promise((resolve) => setTimeout(resolve, 20))
    const okRes = await checkLanMux()
    expect(okRes.status).toBe(204)
    expect(okRes.headers.get('x-dsh-mux')).toBe('alive')

    // If authorization is invalidated while muxAlive is awaiting pong, /rc/ping must deny instead of 204.
    const authSpy = vi.spyOn(f.pairing, 'authenticateScoped')
    const pingReceived = new Promise<void>((resolve) => {
      onNextPing = () => {
        authSpy.mockReturnValue(undefined)
        resolve()
      }
    })
    const revokedPing = checkLanMux()
    await pingReceived
    const deniedRes = await revokedPing
    authSpy.mockRestore()
    expect(deniedRes.status).toBe(403)
    expect(deniedRes.headers.get('x-dsh-computer')).toBeNull()

    // Revoking the device mid-probe tears down the tracked /rc/ping request cleanly without hanging.
    respondPong = false
    const secondPing = new Promise<void>((resolve) => {
      onNextPing = resolve
    })
    const abortedPing = checkLanMux().catch(() => 'aborted')
    await secondPing
    f.pairing.revoke(deviceId)
    expect(await abortedPing).toBe('aborted')
  })
  it('validates Host, Origin, and path on WebSocket upgrade before authenticating', async () => {
    const f = await fixture()
    const authSpy = vi.spyOn(f.pairing, 'authenticateScoped')
    const crossOrigin = new WebSocket(`${f.base.replace('http:', 'ws:')}/api/remote.mux`, {
      headers: { cookie: f.cookie, origin: 'https://evil.example' },
    })
    crossOrigin.on('error', () => {})
    const [, crossRes] = await once(crossOrigin, 'unexpected-response')
    expect(crossRes.statusCode).toBe(403)
    crossOrigin.terminate()

    const badHost = new WebSocket(`${f.base.replace('http:', 'ws:')}/api/remote.mux`, {
      headers: { cookie: f.cookie, host: 'evil.example', origin: 'http://evil.example' },
    })
    badHost.on('error', () => {})
    const [, hostRes] = await once(badHost, 'unexpected-response')
    expect(hostRes.statusCode).toBe(403)
    badHost.terminate()

    expect(authSpy).not.toHaveBeenCalled()
    authSpy.mockRestore()
  })
  it('forwards WS text and binary, then closes both legs on revocation', async () => {
    const f = await fixture(),
      ws = new WebSocket(f.base.replace('http:', 'ws:') + '/api/remote.mux', {
        headers: { cookie: f.cookie, origin: f.base },
      })
    await once(ws, 'open')
    ws.send('hello')
    expect(String((await once(ws, 'message'))[0])).toBe('hello')
    const bytes = Buffer.from([0, 128, 255])
    ws.send(bytes)
    expect((await once(ws, 'message'))[0]).toEqual(bytes)
    const closed = once(ws, 'close')
    f.pairing.revoke(f.pairing.list()[0]!.id)
    await closed
    expect((await fetch(`${f.base}/api/data`, { headers: { cookie: f.cookie } })).status).toBe(403)
  })
  it('returns only the subprotocol the Host actually selected', async () => {
    const f = await fixture(),
      url = f.base.replace('http:', 'ws:') + '/api/echo',
      headers = { cookie: f.cookie, origin: f.base }
    const selected = new WebSocket(url, ['first', 'second'], { headers })
    await once(selected, 'open')
    expect(selected.protocol).toBe('second')
    selected.close()
  })
  it('times out a stalled upstream WebSocket handshake and releases both sockets', async () => {
    const folder = tempDir('dsh-rc-gw-handshake-')
    const sockets = new Set<Socket>()
    const stalled = createNetServer((socket) => {
      sockets.add(socket)
      socket.resume()
      socket.on('error', () => {})
      socket.once('close', () => sockets.delete(socket))
      // Accept the TCP connection but never answer the HTTP upgrade.
    })
    await new Promise<void>((resolve) => stalled.listen(0, '127.0.0.1', resolve))
    cleanup.push(async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => stalled.close(() => resolve()))
    })
    const pairing = new PairingService({ file: join(folder, 'devices.json') })
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin((stalled.address() as { port: number }).port),
      upstreamCookie: () => 'host=1',
      manage: async () => ({}),
      index: async () => '<!doctype html>',
    })
    await gateway.listen('127.0.0.1')
    cleanup.push(() => gateway.close())
    cleanup.push(() => vi.useRealTimers())
    const claim = pairing.request(pairing.issue().token, 'Android')
    pairing.approve(claim.id)
    const credential = pairing.claim(claim.id, claim.key).credential!
    const base = `http://127.0.0.1:${gateway.port}`
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const ws = new WebSocket(base.replace('http:', 'ws:') + '/api/echo', {
      headers: { cookie: `dsh_rc=${credential}`, origin: base },
    })
    const failed = once(ws, 'error')
    await vi.advanceTimersByTimeAsync(12_000)
    const [failure] = await failed
    expect(failure).toBeInstanceOf(Error)
    vi.useRealTimers()
    await vi.waitFor(() => expect(sockets.size).toBe(0))
    await vi.waitFor(() => expect(gateway.onlineIds()).toEqual([]))
  })
  it('closes the phone with a sendable code when the Host sent an empty close frame', async () => {
    const f = await fixture(),
      ws = new WebSocket(f.base.replace('http:', 'ws:') + '/api/remote.mux', {
        headers: { cookie: f.cookie, origin: f.base },
      })
    await once(ws, 'open')
    ws.send('close-without-code')
    // The Host's empty frame normalizes to 1005, which `ws` refuses to send: before the fix the
    // throw escaped an EventEmitter callback and took the whole Host process down.
    const [code] = await once(ws, 'close')
    expect(code).toBe(1011)
  })
  it('tolerates up to 2 missed WS pongs, resets on pong, and terminates on the 3rd miss', async () => {
    const f = await fixture()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    cleanup.push(() => vi.useRealTimers())
    const ws = new WebSocket(f.base.replace('http:', 'ws:') + '/api/remote.mux', {
      headers: { cookie: f.cookie, origin: f.base },
      autoPong: false,
    })
    cleanup.push(() => ws.terminate())
    let pings = 0
    ws.on('ping', () => pings++)
    await once(ws, 'open')
    // Initial RTT probe ping is sent on open without counting as a missed heartbeat.
    await vi.waitFor(() => expect(pings).toBe(1))
    // Tick 1 (30s): sends heartbeat ping #1, stays open.
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(2))
    expect(ws.readyState).toBe(WebSocket.OPEN)
    // Tick 2 (60s): 1st missed pong -> still open, sends ping #2.
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(3))
    expect(ws.readyState).toBe(WebSocket.OPEN)
    // Tick 3 (90s): 2nd missed pong -> still open, sends ping #3.
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(4))
    expect(ws.readyState).toBe(WebSocket.OPEN)
    // A single pong resets the missed counter, so two more misses are tolerated again.
    ws.pong()
    await new Promise((resolve) => setTimeout(resolve, 20))
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(5))
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(6))
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(7))
    expect(ws.readyState).toBe(WebSocket.OPEN)
    // Next tick: 3rd consecutive missed pong -> terminates.
    const closed = once(ws, 'close')
    vi.advanceTimersByTime(30_000)
    await closed
  })
  it('tolerates up to 2 missed SSE-over-WS pongs and terminates on the 3rd miss or auth failure', async () => {
    const f = await fixture()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    cleanup.push(() => vi.useRealTimers())
    const ws = new WebSocket(f.base.replace('http:', 'ws:') + '/rc/sse?path=%2Fapi%2Fsse', {
      headers: { cookie: f.cookie, origin: f.base },
      autoPong: false,
    })
    cleanup.push(() => ws.terminate())
    let pings = 0
    ws.on('ping', () => pings++)
    await once(ws, 'open')
    await vi.waitFor(() => expect(pings).toBe(1))
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(2))
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(3))
    vi.advanceTimersByTime(30_000)
    await vi.waitFor(() => expect(pings).toBe(4))
    expect(ws.readyState).toBe(WebSocket.OPEN)
    const closed = once(ws, 'close')
    vi.advanceTimersByTime(30_000)
    await closed
    // Immediate termination on auth failure even with zero missed pongs.
    const ws2 = new WebSocket(f.base.replace('http:', 'ws:') + '/rc/sse?path=%2Fapi%2Fsse', {
      headers: { cookie: f.cookie, origin: f.base },
      autoPong: false,
    })
    cleanup.push(() => ws2.terminate())
    await once(ws2, 'open')
    vi.spyOn(f.pairing, 'authenticateScoped').mockReturnValue(undefined)
    const closed2 = once(ws2, 'close')
    vi.advanceTimersByTime(30_000)
    await closed2
  })
  it('records device RTT from WS ping/pong and clears it when all connections close', async () => {
    const f = await fixture()
    const deviceId = f.pairing.list()[0]!.id
    expect(f.gateway.latency(deviceId)).toBeUndefined()
    const ws = new WebSocket(`${f.base.replace('http:', 'ws:')}/api/remote.mux`, {
      headers: { cookie: f.cookie, origin: f.base },
    })
    cleanup.push(() => ws.terminate())
    await once(ws, 'open')
    await vi.waitFor(() => expect(f.gateway.latency(deviceId)).toBeGreaterThanOrEqual(1))
    const closed = once(ws, 'close')
    ws.close()
    await closed
    await vi.waitFor(() => expect(f.gateway.latency(deviceId)).toBeUndefined())
  })
  it('rejects unpaired WS before opening upstream', async () => {
    const f = await fixture(),
      ws = new WebSocket(f.base.replace('http:', 'ws:') + '/api/remote.mux')
    ws.on('error', () => {})
    const [, response] = await once(ws, 'unexpected-response')
    expect(response.statusCode).toBe(403)
    ws.terminate()
  })
  it('bridges non-ending SSE incrementally over WS and cancels on revoke', async () => {
    const f = await fixture(),
      ws = new WebSocket(f.base.replace('http:', 'ws:') + '/rc/sse?path=%2Fapi%2Fsse', {
        headers: { cookie: f.cookie, origin: f.base },
      })
    const frames: Array<{ type: string; data?: string }> = []
    ws.on('message', (data) => frames.push(JSON.parse(String(data))))
    await once(ws, 'open')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(frames.some((frame) => frame.type === 'ready')).toBe(true)
    expect(frames.some((frame) => frame.data?.includes('第一条'))).toBe(true)
    const closed = once(ws, 'close')
    f.pairing.revokeAll()
    await closed
  })
  it('admits the official plugin SSE path through the authenticated bridge', async () => {
    const f = await fixture(),
      ws = new WebSocket(f.base.replace('http:', 'ws:') + '/rc/sse?path=%2Fplugins%2Fevents', {
        headers: { cookie: f.cookie, origin: f.base },
      })
    const frames: Array<{ type: string }> = []
    ws.on('message', (data) => frames.push(JSON.parse(String(data))))
    await once(ws, 'open')
    await new Promise((resolve) => setTimeout(resolve, 100))
    // This mock endpoint returns non-SSE, so the bridge must reach it then reject it.
    expect(f.calls()).toBe(1)
    expect(frames.some((frame) => frame.type === 'error')).toBe(true)
  })
  it('drops the upstream SSE response without throwing when the WS closes before headers arrive', async () => {
    const folder = tempDir('dsh-rc-gw-sse-race-')
    let releaseResponse!: () => void
    const upstreamReached = new Promise<void>((resolve) => {
      releaseResponse = resolve
    })
    let sendHeaders!: () => void
    let upstreamClosed!: () => void
    const responseClosed = new Promise<void>((resolve) => {
      upstreamClosed = resolve
    })
    const upstream = createServer((_req, res) => {
      releaseResponse()
      res.once('close', upstreamClosed)
      sendHeaders = () => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('data: late\n\n')
      }
    })
    const upstreamPort = await listenLoopback(upstream)
    const pairing = new PairingService({ file: join(folder, 'devices.json') })
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin(upstreamPort),
      upstreamCookie: () => 'host=1',
      manage: async () => ({}),
      index: async () => '<!doctype html>',
    })
    await gateway.listen('127.0.0.1')
    cleanup.push(() => gateway.close())
    const claim = pairing.request(pairing.issue().token, 'Android')
    pairing.approve(claim.id)
    const credential = pairing.claim(claim.id, claim.key).credential!
    const base = `http://127.0.0.1:${gateway.port}`

    const uncaught: unknown[] = []
    const onUncaught = (error: unknown) => uncaught.push(error)
    process.on('uncaughtException', onUncaught)
    cleanup.push(() => process.off('uncaughtException', onUncaught))

    const ws = new WebSocket(`${base.replace('http:', 'ws:')}/rc/sse?path=%2Fapi%2Fslow-sse`, {
      headers: { cookie: `dsh_rc=${credential}`, origin: base },
    })
    await once(ws, 'open')
    await upstreamReached
    // Wait until the gateway's WS close listener tears down the client socket, then send upstream headers.
    const serverWs = [...gateway['wss'].clients][0]!
    const serverClosed = once(serverWs, 'close')
    ws.terminate()
    await serverClosed
    sendHeaders()
    await responseClosed
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(uncaught).toEqual([])
  })
  it('destroys in-flight HTTP and WS when stopping, while keeping authorization', async () => {
    const f = await fixture(),
      controller = new AbortController()
    const response = await fetch(`${f.base}/api/hold`, { headers: { cookie: f.cookie }, signal: controller.signal })
    const completion = response.text()
    const failed = completion.catch(() => 'closed')
    await f.gateway.close()
    expect(await failed).toBe('closed')
    expect(f.pairing.authenticate(f.credential)).toBeDefined()
  })
  it('serves the isolated transport document only for the paired origin and its own computer', async () => {
    const f = await fixture({ discovery: TEST_DISCOVERY })
    const url = `${f.base}/rc/session-transport`
    expect((await fetch(url)).status).toBe(403)
    expect((await fetch(url, { headers: { cookie: f.cookie, origin: 'https://other.example' } })).status).toBe(403)
    const response = await fetch(url, { headers: { cookie: f.cookie } })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const html = await response.text()
    expect(html).toContain(`data-dsh-computer="${TEST_FINGERPRINT}"`)
    const script = html.match(/<script>(.*?)<\/script>/s)![1]!
    const hash = createHash('sha256').update(script).digest('base64')
    expect(response.headers.get('content-security-policy')).toContain(`script-src 'sha256-${hash}'`)
    expect(f.calls()).toBe(0)
  })

  it('finishes a 204 probe even when the browser exposes an empty stream', async () => {
    const f = await fixture({ discovery: TEST_DISCOVERY })
    const response = await fetch(`${f.base}/rc/session-transport`, { headers: { cookie: f.cookie } })
    const script = (await response.text()).match(/<script>(.*?)<\/script>/s)![1]!
    const page = { postMessage: vi.fn() }
    const probe = async () => ({ status: 204, headers: new Headers(), body: new ReadableStream() })
    new Function('window', 'location', 'fetch', script)(page, new URL(f.base), probe)
    const [port] = page.postMessage.mock.calls[0]![2] as [MessagePort]
    try {
      const result = new Promise((resolve) => {
        port.onmessage = ({ data }) => resolve(data)
      })
      port.postMessage({ id: 1, op: 'fetch', method: 'GET', path: '/rc/ping' })
      expect(await result).toEqual({ id: 1, status: 204, headers: [], done: true })
    } finally {
      port.close()
    }
  })

  it('cancels stream readers without emitting failed, sanitizes WS close codes, and preserves CONNECTING sockets on send', async () => {
    const f = await fixture({ discovery: TEST_DISCOVERY })
    const response = await fetch(`${f.base}/rc/session-transport`, { headers: { cookie: f.cookie } })
    const script = (await response.text()).match(/<script>(.*?)<\/script>/s)![1]!
    const page = { postMessage: vi.fn() }
    const cancelSpy = vi.fn(async () => {})
    const stream = new ReadableStream<Uint8Array>({
      pull() {
        return new Promise(() => {})
      },
      cancel: cancelSpy,
    })
    const mockFetch = vi.fn(async () => ({ status: 200, headers: new Headers(), body: stream }))
    const closeCalls: Array<unknown[]> = []
    class MockSocket {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSING = 2
      static readonly CLOSED = 3
      readyState = MockSocket.CONNECTING
      binaryType = ''
      protocol = 'mux'
      onopen: (() => void) | null = null
      onmessage: ((event: { data: unknown }) => void) | null = null
      onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null = null
      send = vi.fn()
      close(...args: unknown[]) {
        closeCalls.push(args)
      }
    }
    const createdSockets: MockSocket[] = []
    const WebSocketCtor = Object.assign(
      function (this: unknown) {
        const instance = new MockSocket()
        createdSockets.push(instance)
        return instance
      } as unknown as typeof WebSocket,
      { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 },
    )
    new Function('window', 'location', 'fetch', 'WebSocket', script)(page, new URL(f.base), mockFetch, WebSocketCtor)
    const [port] = page.postMessage.mock.calls[0]![2] as [MessagePort]
    const replies: Array<Record<string, unknown>> = []
    port.onmessage = ({ data }) => replies.push(data as Record<string, unknown>)
    try {
      // 1. Fetch + pending pull + intentional cancel -> cancels reader and emits no `{ failed: true }`.
      port.postMessage({ id: 1, op: 'fetch', method: 'GET', path: '/api/stream' })
      await vi.waitFor(() => expect(replies).toContainEqual({ id: 1, status: 200, headers: [], done: false }))
      port.postMessage({ id: 1, op: 'pull' })
      await new Promise((resolve) => setTimeout(resolve, 10))
      port.postMessage({ id: 1, op: 'cancel' })
      await vi.waitFor(() => expect(cancelSpy).toHaveBeenCalledTimes(1))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(replies.some((item) => item.id === 1 && item.failed === true)).toBe(false)

      // 2. Send on a CONNECTING socket reports `{ failed: true }` without closing it, and onopen still fires.
      port.postMessage({ id: 2, op: 'socket', path: '/api/remote.mux' })
      await vi.waitFor(() => expect(createdSockets).toHaveLength(1))
      const socket = createdSockets[0]!
      port.postMessage({ id: 2, op: 'send', body: 'early' })
      await vi.waitFor(() => expect(replies).toContainEqual({ id: 2, failed: true }))
      expect(closeCalls).toEqual([])
      socket.readyState = MockSocket.OPEN
      socket.onopen?.()
      await vi.waitFor(() => expect(replies).toContainEqual({ id: 2, protocol: 'mux' }))

      // 3. Close sanitizes invalid codes (1005/1006 -> close()) while preserving valid codes (1000/3000..4999).
      port.postMessage({ id: 2, op: 'close', code: 1005, reason: 'no status' })
      port.postMessage({ id: 2, op: 'close', code: 1006, reason: 'abnormal' })
      port.postMessage({ id: 2, op: 'close', code: 1000, reason: 'bye' })
      port.postMessage({ id: 2, op: 'close', code: 4001 })
      await vi.waitFor(() => expect(closeCalls).toHaveLength(4))
      expect(closeCalls).toEqual([[], [], [1000, 'bye'], [4001]])
    } finally {
      port.close()
    }
  })

  it('answers paired latency checks locally without waking the upstream', async () => {
    const f = await fixture()
    const url = f.base + '/rc/ping'
    expect((await fetch(url)).status).toBe(403)
    const pong = await fetch(url, { headers: { cookie: f.cookie, origin: f.base } })
    expect(pong.status).toBe(204)
    expect(pong.headers.get('cache-control')).toBe('no-store')
    expect(f.calls()).toBe(0)
  })

  it('does not expose the public-domain health identity on a loopback-only gateway', async () => {
    const f = await fixture()
    expect((await fetch(f.base + '/rc/health')).status).toBe(404)
  })
  it('accepts boot diagnostics from unpaired devices and marks the reporter only when paired', async () => {
    const f = await fixture()
    const json = { 'content-type': 'application/json' }
    expect(
      (
        await fetch(f.base + '/rc/boot-report', {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ errors: ['资源加载失败: <script> x'] }),
        })
      ).status,
    ).toBe(204)
    expect(
      (
        await fetch(f.base + '/rc/boot-report', {
          method: 'POST',
          headers: { ...json, origin: f.base, cookie: f.cookie },
          body: JSON.stringify({ errors: [] }),
        })
      ).status,
    ).toBe(204)
    expect(
      (
        await fetch(f.base + '/rc/boot-report', {
          method: 'POST',
          headers: { ...json, origin: 'https://evil.example' },
          body: '{}',
        })
      ).status,
    ).toBe(403)
    expect((await fetch(f.base + '/rc/boot-report')).status).toBe(403)
    expect(f.reports).toHaveLength(2)
    expect(f.reports[0]!.device).toBeUndefined()
    expect(f.reports[1]!.device).toEqual({ id: expect.any(String), name: expect.any(String) })
    expect(f.reports[0]!.report.errors).toEqual(['资源加载失败: <script> x'])
  })
  it.each([0, 130])('preserves each ticket quota after %i ticketless requests', async (anonymous) => {
    const { post } = await fixture()
    const request = (token?: string) => post('/rc/pair/request', { token })
    for (let i = 0; i < anonymous; i++) expect((await request()).status).toBe(400)
    for (let i = 0; i < 120; i++) expect((await request('ticket-a')).status).toBe(400)
    expect((await request('ticket-a')).status).toBe(429)
    expect((await request('ticket-b')).status).toBe(400)
  })
  it('keeps ticket-bound pairing available after shared-loopback fallback buckets are exhausted', async () => {
    const { pairing, post, rate } = await fixture()
    for (let sent = 0; sent < 1200; sent += 80) {
      const replies = await Promise.all(Array.from({ length: 80 }, () => post('/rc/pair/request', {})))
      expect(replies.every((reply) => reply.status === 400)).toBe(true)
    }
    expect((await post('/rc/pair/request', {})).status).toBe(429)
    for (const key of ['global:127.0.0.1', 'fallback:loopback']) {
      for (let i = 0; i < 6000; i++) rate('pair-claim', key, 6000)
    }
    expect((await post('/rc/pair/claim', {})).status).toBe(429)
    const requested = await post('/rc/pair/request', { token: pairing.issue().token })
    expect(requested.status).toBe(200)
    const claim = (await requested.json()) as { id: string; key: string }
    const pending = await post('/rc/pair/claim', claim)
    expect(pending.status).toBe(200)
    expect(await pending.json()).toEqual({ state: 'pending' })
    pairing.approve(claim.id)
    const approved = await post('/rc/pair/claim', claim)
    expect(approved.status).toBe(200)
    expect(approved.headers.get('set-cookie')).toMatch(/^dsh_rc_http_\d+=/)
  })
})
it('normalizes every close code ws refuses to send', () => {
  expect(closeCode(1005)).toBe(1011)
  expect(closeCode(1006)).toBe(1011)
  expect(closeCode(1004)).toBe(1011)
  expect(closeCode(999)).toBe(1011)
  expect(closeCode(1015)).toBe(1011)
  expect(closeCode(2999)).toBe(1011)
  expect(closeCode(5000)).toBe(1011)
  expect(closeCode(1000)).toBe(1000)
  expect(closeCode(1001)).toBe(1001)
  expect(closeCode(1012)).toBe(1012)
  expect(closeCode(1014)).toBe(1014)
  expect(closeCode(3000)).toBe(3000)
  expect(closeCode(4999)).toBe(4999)
})
it('rejects traversal and malformed paths', () => {
  for (const path of ['//evil', '/a/../b', '/a/%2e%2e/b', '/a/%252e%252e/b', '/a%5cb', '/%00', '/%xx'])
    expect(safePath(path)).toBe(false)
  expect(safePath('/api/session/uploadFileBinary?name=a%20b')).toBe(true)
})

describe('gateway latency measurement and route-switch cache clearing', () => {
  async function markedFixture() {
    const folder = tempDir('dsh-rc-gw-latency-')
    const upstream = createServer((req, res) => {
      if (req.url?.startsWith('/api/sse')) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write('id: 1\ndata: hi\n\n')
        return
      }
      res.writeHead(200)
      res.end('ok')
    })
    const wss = new WebSocketServer({ server: upstream })
    wss.on('connection', (ws) => {
      ws.on('message', (data, binary) => ws.send(data, { binary }))
    })
    const upstreamPort = await listenLoopback(upstream)
    cleanup.push(() => {
      for (const client of wss.clients) client.terminate()
      wss.close()
    })
    const pairing = new PairingService({ file: join(folder, 'devices.json') })
    const claim = pairing.request(pairing.issue().token, 'Phone')
    pairing.approve(claim.id)
    const credential = pairing.claim(claim.id, claim.key).credential!
    const deviceId = pairing.list()[0]!.id
    const directMark = 'direct-mark-1'
    const relayMark = 'relay-mark-1'
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin(upstreamPort),
      upstreamCookie: () => 'host-private=secret',
      manage: async () => ({}),
      index: async () => '<!doctype html>',
      relayDevice: (mark) => (mark === relayMark ? deviceId : undefined),
      direct: {
        offer: async () => ({ sessionId: 's', sdp: 'v=0' }),
        resolve: (mark) => (mark === directMark ? deviceId : undefined),
      },
    })
    await gateway.listen('127.0.0.1')
    cleanup.push(() => gateway.close())
    const origin = `http://127.0.0.1:${gateway.port}`
    const wsBase = `ws://127.0.0.1:${gateway.port}`
    return { gateway, deviceId, credential, directMark, relayMark, origin, wsBase }
  }

  it('skips loopback WS/SSE latency for relay and direct bridges while preserving direct-to-gateway RTT', async () => {
    const f = await markedFixture()

    // Topology C (self-hosted relay loopback WS + SSE): no fake 1 ms latency recorded.
    const relayWs = new WebSocket(`${f.wsBase}/api/remote.mux`, {
      headers: { origin: f.origin, [RELAY_MARK]: f.relayMark },
    })
    cleanup.push(() => relayWs.terminate())
    await once(relayWs, 'open')
    const relaySse = new WebSocket(`${f.wsBase}/rc/sse?path=%2Fapi%2Fsse`, {
      headers: { origin: f.origin, [RELAY_MARK]: f.relayMark },
    })
    cleanup.push(() => relaySse.terminate())
    await once(relaySse, 'open')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(f.gateway.route(f.deviceId)).toBe('public')
    expect(f.gateway.latency(f.deviceId)).toBeUndefined()
    relaySse.terminate()
    relayWs.terminate()
    await once(relayWs, 'close')

    // Topology B (WebRTC direct loopback WS): no fake 1 ms latency recorded until DataChannel reports real RTT.
    const directWs = new WebSocket(`${f.wsBase}/api/remote.mux`, {
      headers: { origin: f.origin, [DIRECT_MARK]: f.directMark },
    })
    cleanup.push(() => directWs.terminate())
    await once(directWs, 'open')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(f.gateway.route(f.deviceId)).toBe('direct')
    expect(f.gateway.latency(f.deviceId)).toBeUndefined()
    f.gateway.recordLatency(f.deviceId, 23, 'direct')
    expect(f.gateway.latency(f.deviceId)).toBe(23)
    directWs.terminate()
    await once(directWs, 'close')

    // Topology A (direct-to-gateway cookie WS): preserves real ws.ping/pong RTT.
    const lanWs = new WebSocket(`${f.wsBase}/api/remote.mux`, {
      headers: { origin: f.origin, cookie: `dsh_rc=${f.credential}` },
    })
    cleanup.push(() => lanWs.terminate())
    await once(lanWs, 'open')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(f.gateway.route(f.deviceId)).toBe('lan')
    expect(f.gateway.latency(f.deviceId)).toBeGreaterThanOrEqual(1)
  })

  it('clears cached latency when the same device switches routes and rejects cross-route writes', async () => {
    const f = await markedFixture()

    const lanWs = new WebSocket(`${f.wsBase}/api/remote.mux`, {
      headers: { origin: f.origin, cookie: `dsh_rc=${f.credential}` },
    })
    cleanup.push(() => lanWs.terminate())
    await once(lanWs, 'open')
    f.gateway.recordLatency(f.deviceId, 95)
    expect(f.gateway.route(f.deviceId)).toBe('lan')
    expect(f.gateway.latency(f.deviceId)).toBe(95)

    // Standby direct channel RTT must not overwrite the active LAN route latency.
    f.gateway.recordLatency(f.deviceId, 4, 'direct')
    expect(f.gateway.latency(f.deviceId)).toBe(95)

    // Switching route to direct clears the previous route's latency cache immediately.
    const directWs = new WebSocket(`${f.wsBase}/api/remote.mux`, {
      headers: { origin: f.origin, [DIRECT_MARK]: f.directMark },
    })
    cleanup.push(() => directWs.terminate())
    await once(directWs, 'open')
    expect(f.gateway.route(f.deviceId)).toBe('direct')
    expect(f.gateway.latency(f.deviceId)).toBeUndefined()

    // Direct RTT is accepted while active route is direct.
    f.gateway.recordLatency(f.deviceId, 16, 'direct')
    expect(f.gateway.latency(f.deviceId)).toBe(16)

    // Closing the direct WS falls back to the remaining LAN WS and clears the direct latency.
    directWs.terminate()
    await once(directWs, 'close')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(f.gateway.route(f.deviceId)).toBe('lan')
    expect(f.gateway.latency(f.deviceId)).toBeUndefined()
  })

  it('clears cached latency when the session disconnects even if a background manage poll stays open', async () => {
    const wait = Promise.withResolvers<{ ok: true }>()
    const f = await fixture({
      manage: async (input) => (input.action === 'pushHeartbeat' ? wait.promise : { ok: true }),
    })
    const poll = fetch(`${f.base}${MANAGE_PATH}`, {
      method: 'POST',
      headers: { cookie: f.cookie, origin: f.base, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'pushHeartbeat', visible: false, since: 0 }),
    })
    const ws = new WebSocket(`${f.base.replace('http:', 'ws:')}/api/remote.mux`, {
      headers: { origin: f.base, cookie: f.cookie },
    })
    cleanup.push(() => ws.terminate())
    await once(ws, 'open')
    const id = f.gateway.onlineIds()[0]!
    f.gateway.recordLatency(id, 42)
    expect(f.gateway.latency(id)).toBe(42)
    ws.terminate()
    await once(ws, 'close')
    await vi.waitFor(() => expect(f.gateway.onlineIds()).toEqual([]))
    expect(f.gateway.latency(id)).toBeUndefined()
    wait.resolve({ ok: true })
    expect((await poll).status).toBe(200)
  })

  it('serves public PWA icons and manifest but requires pairing for both worker URLs', async () => {
    const f = await fixture({ directResolve: () => undefined })
    const manifest = await fetch(`${f.base}/rc/manifest.webmanifest`)
    expect(manifest.status).toBe(200)
    expect(manifest.headers.get('content-type')).toContain('application/manifest+json')
    const json = (await manifest.json()) as {
      display?: string
      start_url?: string
      icons: [{ src: string; sizes: string }]
    }
    expect(json.display).toBe('standalone')
    expect(json.start_url).toBe('/')
    const logo = json.icons[0].src
    expect(logo).toMatch(/^\/rc\/icon-512\.png\?v=.+/)
    const page = await (await fetch(`${f.base}/pair`)).text()
    const touch = /rel="apple-touch-icon" href="([^"]+)"/.exec(page)![1]!
    expect(touch).toMatch(/^\/apple-touch-icon\.png\?v=.+/)
    for (const [url, file] of [
      [logo, 'logo.png'],
      [touch, 'apple-touch-icon.png'],
      ['/rc/notification-badge.png', 'notification-badge.png'],
    ]) {
      const icon = await fetch(f.base + url)
      expect(icon.status).toBe(200)
      expect(icon.headers.get('content-type')).toBe('image/png')
      expect(Buffer.from(await icon.arrayBuffer()).equals(readFileSync(`assets/${file}`))).toBe(true)
    }

    for (const path of ['/rc/pwa-sw.js', '/rc/preview-worker.js']) {
      expect((await fetch(f.base + path)).status).toBe(403)
      const sw = await fetch(f.base + path, { headers: { cookie: f.cookie } })
      expect(sw.status).toBe(200)
      expect(sw.headers.get('service-worker-allowed')).toBe('/')
      expect(await sw.text()).toBe(unifiedWorkerScript())
    }
  })

  it('isolates /rc/boot-report rate limit from pairing and passes callerDeviceId to manage', async () => {
    const { pairing, post, seenCallers } = await fixture()
    const report = (body: Record<string, unknown>) => post('/rc/boot-report', body)
    for (const [field, first, second] of [
      ['hostId', 'host-a', 'host-b'],
      ['origin', 'https://a.example', 'https://b.example'],
    ] as const) {
      for (let i = 0; i < 30; i++) expect((await report({ [field]: first })).status).toBe(204)
      expect((await report({ [field]: first })).status).toBe(429)
      expect((await report({ [field]: second })).status).toBe(204)
    }
    for (let i = 0; i < 40; i++) expect((await report({})).status).toBe(204)
    expect((await report({ hostId: 'host-b' })).status).toBe(204)

    const pairReq = await post('/rc/pair/request', { token: pairing.issue().token })
    expect(pairReq.status).toBe(200)
    const claimData = (await pairReq.json()) as { id: string; key: string }
    pairing.approve(claimData.id)
    const claimed = await post('/rc/pair/claim', claimData)
    expect(claimed.status).toBe(200)
    const cookie = claimed.headers.get('set-cookie')!.split(';')[0]!
    const deviceId = pairing.authenticate(cookie.split('=')[1]!)!.id
    expect((await post(MANAGE_PATH, { action: 'status' }, cookie)).status).toBe(200)
    expect(seenCallers).toEqual([{ action: 'status', local: false, callerDeviceId: deviceId }])
  })
  it('keeps identified boot reports available after anonymous loopback reports exhaust their fallback', async () => {
    const f = await fixture()
    const report = (body: Record<string, unknown>, cookie?: string) =>
      fetch(`${f.base}/rc/boot-report`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(body),
      })
    for (let sent = 0; sent < 600; sent += 60) {
      const replies = await Promise.all(Array.from({ length: 60 }, () => report({})))
      expect(replies.every((reply) => reply.status === 204)).toBe(true)
    }
    expect((await report({})).status).toBe(429)
    // An unpaired page still has its own origin bucket.
    expect((await report({ origin: 'https://dsh.example' })).status).toBe(204)
    // A paired device has its own device bucket and is unaffected by the flood.
    for (let i = 0; i < 30; i += 1) expect((await report({}, f.cookie)).status).toBe(204)
    expect((await report({}, f.cookie)).status).toBe(429)
  })
  it('caches immutable static assets in LRU memory with gzip/identity separation, 304, and abort safety', async () => {
    const folder = tempDir('dsh-rc-gw-cache-')
    let upstreamCalls = 0
    let failInterrupted = true
    const upstream = createServer((req, res) => {
      upstreamCalls++
      if (req.url === '/assets/app-abc12345.js') {
        res.writeHead(200, {
          'content-type': 'application/javascript; charset=utf-8',
          etag: '"js-v1"',
        })
        res.end('console.log("cached-js-payload");'.repeat(10))
        return
      }
      if (req.url === '/assets/logo-abc12345.png') {
        res.writeHead(200, {
          'content-type': 'image/png',
          etag: '"png-v1"',
        })
        res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]))
        return
      }
      if (req.url === '/assets/flaky-abc12345.js') {
        res.writeHead(200, { 'content-type': 'text/javascript', etag: '"flaky-1"' })
        if (failInterrupted) {
          res.write('window.partial = true;')
          setImmediate(() => res.destroy())
          return
        }
        res.end('window.complete = true;')
        return
      }
      if (req.url === '/assets/nostore-abc12345.js') {
        res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' })
        res.end('window.nostore = true;')
        return
      }
      res.writeHead(404)
      res.end()
    })
    const upstreamPort = await listenLoopback(upstream)
    const pairing = new PairingService({ file: join(folder, 'devices.json') })
    const claim = pairing.request(pairing.issue().token, 'Phone')
    pairing.approve(claim.id)
    const credential = pairing.claim(claim.id, claim.key).credential!
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin(upstreamPort),
      upstreamCookie: () => 'host-private=secret',
      manage: async () => ({}),
      index: async () => '<!doctype html>',
    })
    await gateway.listen('127.0.0.1')
    cleanup.push(() => gateway.close())
    const base = `http://127.0.0.1:${gateway.port}`
    const cookie = `dsh_rc=${credential}`

    // 1. First gzip GET populates cache; second gzip GET hits cache without calling upstream.
    const js1 = await fetch(`${base}/assets/app-abc12345.js`, {
      headers: { cookie, 'accept-encoding': 'gzip' },
    })
    expect(js1.status).toBe(200)
    expect(js1.headers.get('content-encoding')).toBe('gzip')
    expect(js1.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await js1.text()).toContain('cached-js-payload')
    expect(upstreamCalls).toBe(1)

    const js2 = await fetch(`${base}/assets/app-abc12345.js`, {
      headers: { cookie, 'accept-encoding': 'gzip' },
    })
    expect(js2.status).toBe(200)
    expect(js2.headers.get('content-encoding')).toBe('gzip')
    expect(await js2.text()).toContain('cached-js-payload')
    expect(upstreamCalls).toBe(1)

    // 2. If-None-Match hits cache and returns 304 without content-encoding/content-length or upstream call.
    const js304 = await fetch(`${base}/assets/app-abc12345.js`, {
      headers: { cookie, 'accept-encoding': 'gzip', 'if-none-match': '"js-v1"' },
    })
    expect(js304.status).toBe(304)
    expect(js304.headers.get('etag')).toBe('"js-v1"')
    expect(js304.headers.get('vary')).toContain('accept-encoding')
    expect(js304.headers.get('content-encoding')).toBeNull()
    expect(js304.headers.get('content-length')).toBeNull()
    expect(upstreamCalls).toBe(1)

    // 3. Identity variant is stored separately from gzip variant and hits cache on subsequent identity GET.
    const id1 = await fetch(`${base}/assets/app-abc12345.js`, {
      headers: { cookie, 'accept-encoding': 'identity' },
    })
    expect(id1.status).toBe(200)
    expect(id1.headers.get('content-encoding')).toBeNull()
    expect(await id1.text()).toContain('cached-js-payload')
    expect(upstreamCalls).toBe(2)

    const id2 = await fetch(`${base}/assets/app-abc12345.js`, {
      headers: { cookie, 'accept-encoding': 'identity' },
    })
    expect(id2.status).toBe(200)
    expect(id2.headers.get('content-encoding')).toBeNull()
    expect(await id2.text()).toContain('cached-js-payload')
    expect(upstreamCalls).toBe(2)

    // 4. Non-compressible raw asset (.png) serves both gzip and identity clients from the same raw cache entry.
    const png1 = await fetch(`${base}/assets/logo-abc12345.png`, {
      headers: { cookie, 'accept-encoding': 'gzip' },
    })
    expect(png1.status).toBe(200)
    expect(Buffer.from(await png1.arrayBuffer())).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]))
    expect(upstreamCalls).toBe(3)

    const png2 = await fetch(`${base}/assets/logo-abc12345.png`, {
      headers: { cookie, 'accept-encoding': 'identity' },
    })
    expect(png2.status).toBe(200)
    expect(Buffer.from(await png2.arrayBuffer())).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]))
    expect(upstreamCalls).toBe(3)

    // 5. Interrupted immutable response must NOT poison the cache.
    await expect(
      fetch(`${base}/assets/flaky-abc12345.js`, { headers: { cookie, 'accept-encoding': 'gzip' } }).then((r) =>
        r.text(),
      ),
    ).rejects.toThrow()
    expect(upstreamCalls).toBe(4)

    failInterrupted = false
    const flakyRecovered = await fetch(`${base}/assets/flaky-abc12345.js`, {
      headers: { cookie, 'accept-encoding': 'gzip' },
    })
    expect(flakyRecovered.status).toBe(200)
    expect(await flakyRecovered.text()).toBe('window.complete = true;')
    expect(upstreamCalls).toBe(5)

    // 6. no-store response is never cached.
    await (await fetch(`${base}/assets/nostore-abc12345.js`, { headers: { cookie } })).text()
    await (await fetch(`${base}/assets/nostore-abc12345.js`, { headers: { cookie } })).text()
    expect(upstreamCalls).toBe(7)
  })

  it('never emits Set-Cookie on public immutable static assets, privatizes public upstream Cache-Control when Set-Cookie is sent, and clears the cookie on unpairSelf', async () => {
    const folder = tempDir('dsh-rc-gw-b1-')
    const upstream = createServer((req, res) => {
      if (req.url === '/assets/bundle-abc12345.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', etag: '"bundle-1"' })
        res.end('console.log("immutable");')
        return
      }
      if (req.url === '/api/public-cache') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'cache-control': 'public, s-maxage=600, max-age=3600',
        })
        res.end('{"ok":true}')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    })
    const upstreamPort = await listenLoopback(upstream)
    const pairing = new PairingService({ file: join(folder, 'devices.json') })
    const claim = pairing.request(pairing.issue().token, 'Phone')
    pairing.approve(claim.id)
    const credential = pairing.claim(claim.id, claim.key).credential!
    let unpairedId: string | undefined
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin(upstreamPort),
      upstreamCookie: () => 'host=1',
      manage: async (input, _local, callerDeviceId) => {
        if (input.action === 'unpairSelf') {
          unpairedId = callerDeviceId
          return { revoked: true }
        }
        return { ok: true }
      },
      index: async () => '<!doctype html>',
    })
    await gateway.listen('127.0.0.1')
    cleanup.push(() => gateway.close())
    const base = `http://127.0.0.1:${gateway.port}`
    const cookie = `dsh_rc=${credential}`

    // 1. Immutable static asset: cache miss, cache hit, and 304 must NEVER emit Set-Cookie.
    const miss = await fetch(`${base}/assets/bundle-abc12345.js`, { headers: { cookie } })
    expect(miss.status).toBe(200)
    expect(miss.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(miss.headers.get('set-cookie')).toBeNull()

    const hit = await fetch(`${base}/assets/bundle-abc12345.js`, { headers: { cookie } })
    expect(hit.status).toBe(200)
    expect(hit.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(hit.headers.get('set-cookie')).toBeNull()

    const notModified = await fetch(`${base}/assets/bundle-abc12345.js`, {
      headers: { cookie, 'if-none-match': '"bundle-1"' },
    })
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(notModified.headers.get('set-cookie')).toBeNull()

    // 2. Non-immutable proxied response with upstream `public` Cache-Control is rewritten to `private` when Set-Cookie is emitted.
    const dyn = await fetch(`${base}/api/public-cache`, { headers: { cookie } })
    expect(dyn.status).toBe(200)
    expect(dyn.headers.get('set-cookie')).toContain(`dsh_rc_http_${gateway.port}=${credential}`)
    expect(dyn.headers.get('set-cookie')).toContain('Max-Age=2592000')
    const dynCc = dyn.headers.get('cache-control') ?? ''
    expect(dynCc).toContain('private')
    expect(dynCc).not.toMatch(/\bpublic\b/i)
    expect(dynCc).not.toMatch(/\bs-maxage\b/i)

    // 3. Normal manage action renews the 30-day cookie.
    const statusRes = await fetch(`${base}${MANAGE_PATH}`, {
      method: 'POST',
      headers: { origin: base, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'status' }),
    })
    expect(statusRes.status).toBe(200)
    expect(statusRes.headers.get('set-cookie')).toContain(`dsh_rc_http_${gateway.port}=${credential}`)
    expect(statusRes.headers.get('set-cookie')).toContain('Max-Age=2592000')

    // 4. unpairSelf clears dsh_rc and MUST NOT emit a 30-day renewal cookie.
    const unpairRes = await fetch(`${base}${MANAGE_PATH}`, {
      method: 'POST',
      headers: { origin: base, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'unpairSelf' }),
    })
    expect(unpairRes.status).toBe(200)
    expect(unpairedId).toBe(pairing.list()[0]!.id)
    const unpairCookie = unpairRes.headers.get('set-cookie') ?? ''
    expect(unpairCookie).toContain(`dsh_rc_http_${gateway.port}=;`)
    expect(unpairCookie).toContain('Max-Age=0')
    expect(unpairCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT')
    expect(unpairCookie).not.toContain(credential)
    expect(unpairCookie).not.toContain('Max-Age=2592000')
  })

  const isolated = ['pair-request:ticket', 'pair-claim:ticket', 'boot-report:identity']
  it.each(isolated)('%s evicts in FIFO order without resetting other quotas', async (bucket) => {
    const { rate } = await fixture()
    const others = [...isolated, 'pair-request', 'manage', 'direct-signal'].filter((other) => other !== bucket)
    for (const other of others) expect(rate(other, 'same', 1)).toBe(true)
    const take = (i: number) => rate(bucket, String(i), 1)
    for (let i = 0; i < 20_000; i++) {
      if (!take(i)) throw new Error(`Rejected new subject ${i}`)
    }
    // Each denied hit must leave the oldest window first in line for eviction.
    for (let i = 0; i < 5000; i++) {
      expect(take(i), `oldest ${i}`).toBe(false)
      expect(take(i + 20_000)).toBe(true)
    }
    expect(take(4999)).toBe(true)
    for (const other of others) expect(rate(other, 'same', 1), other).toBe(false)
  })

  it('purges expired windows before evicting a live one even after a clock rollback', async () => {
    const { rate } = await fixture()
    const take = (id: string) => rate('pair-claim:ticket', id, 1)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(1000)
      expect(take('oldest')).toBe(true)
      for (let i = 1; i < 19_999; i++) take(String(i))
      vi.setSystemTime(0)
      expect(take('last')).toBe(true)
      vi.setSystemTime(60_000)
      expect(take('last')).toBe(false)
      vi.setSystemTime(60_001)
      expect(take('new')).toBe(true)
      expect(take('oldest')).toBe(false)
      expect(take('last')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('preserves the proxy ceiling and device quota through a pairing claim flood', async () => {
    const f = await fixture()
    const deviceId = f.pairing.list()[0]!.id
    for (let i = 0; i < 35_999; i++) f.rate('pair-claim', 'proxy-ceiling:loopback', 36_000)
    for (let i = 0; i < 300; i++) f.rate('manage', deviceId, 300)
    for (let i = 0; i < 25_000; i++) f.rate('pair-claim:ticket', String(i), 1000)

    const postClaim = (id: string) => f.post('/rc/pair/claim', { id, key: 'k' })
    expect((await postClaim('final-allowed-id')).status).toBe(400)
    expect((await postClaim('over-ceiling-id')).status).toBe(429)
    expect((await f.post(MANAGE_PATH, { action: 'status' }, f.cookie)).status).toBe(429)
  })
})

function rawRequest(
  port: number,
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
  body?: string,
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => (text += chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }))
    })
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

describe('dual independent LAN and public credentials', () => {
  it('limits lanHash to direct LAN HTTP/WS and marks both credentials revoked', async () => {
    const f = await fixture({ publicDomain: 'https://dsh.example', addresses: ['192.168.1.8'] }),
      deviceId = f.pairing.list()[0]!.id,
      lanCredential = f.pairing.issueLanCredential(deviceId)!,
      lanCookie = `dsh_rc=${lanCredential}`
    expect((await fetch(`${f.base}/api/data`, { headers: { cookie: lanCookie } })).status).toBe(200)
    const shell = await fetch(f.base, { headers: { cookie: lanCookie } })
    expect(shell.status).toBe(200)
    expect(shell.headers.get('x-dsh-shell')).toBe('1')
    const etag = shell.headers.get('etag')!
    expect(etag).toMatch(/^W\/"shell-/)
    expect((await fetch(f.base, { headers: { cookie: lanCookie, 'if-none-match': etag } })).status).toBe(304)
    expect((await fetch(f.base, { headers: { 'if-none-match': etag } })).status).toBe(403)
    // Public domain, loopback reverse proxy, and forwarding headers can never use a lanHash.
    expect((await rawRequest(f.gateway.port, '/api/data', { host: 'dsh.example', cookie: lanCookie })).status).toBe(403)
    expect(
      (await rawRequest(f.gateway.port, '/api/data', { cookie: lanCookie, 'x-forwarded-for': '203.0.113.9' })).status,
    ).toBe(403)
    expect(
      (
        await rawRequest(f.gateway.port, '/api/data', {
          host: `127.0.0.1:${f.gateway.port}`,
          cookie: lanCookie,
          'x-forwarded-for': '203.0.113.9',
        })
      ).status,
    ).toBe(403)

    const wsUrl = f.base.replace('http:', 'ws:') + '/api/echo'
    const lanWs = new WebSocket(wsUrl, { headers: { cookie: lanCookie, origin: f.base } })
    await once(lanWs, 'open')
    lanWs.close()
    for (const headers of [
      { cookie: lanCookie, origin: 'https://dsh.example', host: 'dsh.example' },
      { cookie: lanCookie, origin: f.base, 'x-forwarded-for': '203.0.113.9' },
    ]) {
      const denied = new WebSocket(wsUrl, { headers })
      const [error] = await once(denied, 'error')
      expect(String(error.message)).toContain('403')
    }
    f.pairing.revoke(deviceId)
    for (const cookie of [f.cookie, lanCookie]) {
      const denied = await fetch(`${f.base}/api/data`, { headers: { cookie } })
      expect(denied.status).toBe(403)
      expect(denied.headers.get('x-dsh-access')).toBe('revoked')
    }
  })

  it('prepares one grant over an authenticated relay, proves LAN possession and stops on revocation', async () => {
    const f = await fixture({
      discovery: TEST_DISCOVERY,
      addresses: ['127.0.0.1'],
      relayDevice: (mark) => (mark === 'relay-mark' ? f.pairing.list()[0]?.id : undefined),
    })
    const prepare = (known?: string) =>
      fetch(`${f.base}/rc/connection`, {
        method: 'POST',
        headers: { origin: f.base, [RELAY_MARK]: 'relay-mark' },
        body: JSON.stringify({ version: 1, known }),
      })
    expect((await f.post('/rc/connection', { version: 1 }, f.cookie)).status).toBe(403)
    const issued = await prepare()
    expect(issued.headers.get('set-cookie')).toBeNull()
    const { credential, deviceId, fingerprint, lanOrigins } = await issued.json()
    expect(fingerprint).toBe(TEST_FINGERPRINT)
    expect(lanOrigins).toEqual([f.base])
    const key = createHash('sha256').update(credential.split('.')[1]).digest()
    const known = createHash('sha256').update(key.toString('hex')).digest('base64url')
    expect((await (await prepare(known)).json()).credential).toBeUndefined()
    const nonce = 'a'.repeat(32)
    const proof = (headers = {}) =>
      fetch(`${f.base}/rc/lan-proof`, {
        headers: {
          'x-dsh-device': deviceId,
          'x-dsh-challenge': nonce,
          ...headers,
        },
      })
    expect((await proof({ 'x-forwarded-for': '192.0.2.1' })).status).toBe(403)
    expect((await (await proof()).json()).proof).toBe(
      createHmac('sha256', key).update(`dsh-lan-v1\n${deviceId}\n${f.base}\n${nonce}`).digest('base64url'),
    )
    f.pairing.revoke(deviceId)
    expect((await proof()).status).toBe(403)
  })

  it('issues LAN credentials only to primary cookies or relay sessions, with its own rate limit', async () => {
    const f = await fixture({
      addresses: ['192.168.1.8'],
      directResolve: (mark) => (mark === 'direct-mark' ? f.pairing.list()[0]!.id : undefined),
      relayDevice: (mark) => (mark === 'relay-mark' ? f.pairing.list()[0]!.id : undefined),
    })
    const deviceId = f.pairing.list()[0]!.id,
      post = (headers: Record<string, string>) =>
        fetch(`${f.base}/rc/lan-credential`, {
          method: 'POST',
          headers: { origin: f.base, 'content-type': 'application/json', ...headers },
          body: '{}',
        })
    expect((await fetch(`${f.base}/rc/lan-credential`, { headers: { cookie: f.cookie } })).status).toBe(403)
    expect((await post({ cookie: f.cookie, origin: 'https://evil.example' })).status).toBe(403)
    expect((await post({ [DIRECT_MARK]: 'direct-mark' })).status).toBe(403)

    const issued = await post({ cookie: f.cookie })
    expect(issued.status).toBe(200)
    expect(issued.headers.get('cache-control')).toBe('no-store')
    expect(issued.headers.get('set-cookie')).toBeNull()
    const { credential, lanOrigins } = await issued.json()
    expect(credential.startsWith(`${deviceId}.`)).toBe(true)
    expect(lanOrigins).toEqual([`http://192.168.1.8:${f.gateway.port}`])
    expect((await fetch(`${f.base}/api/data`, { headers: { cookie: `dsh_rc=${credential}` } })).status).toBe(200)
    expect((await post({ cookie: `dsh_rc=${credential}` })).status).toBe(403)
    expect((await post({ [RELAY_MARK]: 'relay-mark' })).status).toBe(200)
    for (let i = 0; i < 18; i += 1) expect((await post({ cookie: f.cookie })).status).toBe(200)
    expect((await post({ cookie: f.cookie })).status).toBe(429)
  })

  it.each([false, true])('redeems a signed key once over HTTPS (temporary %s)', async (ephemeral) => {
    const f = await fixture({ publicDomain: 'https://dsh.example', discovery: TEST_DISCOVERY, ephemeral }),
      { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }),
      publicBootstrapKey = publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      qr = f.pairing.issue().token
    const pairRes = await fetch(`${f.base}/rc/pair/request`, {
      method: 'POST',
      headers: { origin: f.base, 'content-type': 'application/json' },
      body: JSON.stringify({ token: qr, publicBootstrapKey }),
    })
    expect(pairRes.status).toBe(200)
    const pair = await pairRes.json()
    f.pairing.approve(pair.id)
    const claimRes = await fetch(`${f.base}/rc/pair/claim`, {
      method: 'POST',
      headers: { origin: f.base, 'content-type': 'application/json' },
      body: JSON.stringify({ id: pair.id, key: pair.key }),
    })
    expect(claimRes.headers.get('set-cookie')).not.toContain('Secure')
    expect(claimRes.headers.get('set-cookie')).toContain(`Max-Age=${ephemeral ? 86400 : 2592000}`)
    const lanCookie = claimRes.headers.get('set-cookie')!.split(';')[0]!,
      deviceId = lanCookie.split('=')[1]!.split('.')[0]!
    expect((await fetch(`${f.base}/api/data`, { headers: { cookie: lanCookie } })).status).toBe(200)
    expect(
      (await fetch(`${f.base}/api/data`, { headers: { cookie: lanCookie, 'x-forwarded-for': '203.0.113.9' } })).status,
    ).toBe(403)

    const timestamp = Date.now(),
      nonce = 'nonce-0001',
      message = `v1\n${TEST_FINGERPRINT}\nhttps://dsh.example\n${deviceId}\n${timestamp}\n${nonce}`,
      signature = sign('sha256', Buffer.from(message), privateKey).toString('base64'),
      payload = JSON.stringify({ deviceId, timestamp, nonce, signature }),
      publicPost = (body: string) =>
        rawRequest(
          f.gateway.port,
          '/rc/public-credential',
          {
            host: 'dsh.example',
            origin: 'https://dsh.example',
            'content-type': 'application/json',
          },
          'POST',
          body,
        )
    // LAN plaintext call is refused before signature verification.
    expect(
      (
        await rawRequest(
          f.gateway.port,
          '/rc/public-credential',
          { 'content-type': 'application/json' },
          'POST',
          payload,
        )
      ).status,
    ).toBe(403)
    expect(
      (await publicPost(JSON.stringify({ ...JSON.parse(payload), signature: Buffer.from('bad').toString('base64') })))
        .status,
    ).toBe(403)
    const expiredTimestamp = timestamp - 6 * 60_000,
      expiredMessage = `v1\n${TEST_FINGERPRINT}\nhttps://dsh.example\n${deviceId}\n${expiredTimestamp}\n${nonce}`
    expect(
      (
        await publicPost(
          JSON.stringify({
            deviceId,
            timestamp: expiredTimestamp,
            nonce,
            signature: sign('sha256', Buffer.from(expiredMessage), privateKey).toString('base64'),
          }),
        )
      ).status,
    ).toBe(403)

    const redeemed = await publicPost(payload)
    expect(redeemed.status).toBe(200)
    expect(redeemed.headers['cache-control']).toBe('no-store')
    expect(redeemed.headers['set-cookie']).toBeUndefined()
    expect(JSON.parse(redeemed.body).maxAge).toBe(ephemeral ? 86400 : 2592000)
    const { credential } = JSON.parse(redeemed.body) as { credential: string }
    expect(credential.startsWith(`${deviceId}.`)).toBe(true)
    // Replay and second redemption with a fresh nonce are both rejected: the key is consumed.
    expect((await publicPost(payload)).status).toBe(403)
    expect(
      (
        await publicPost(
          JSON.stringify({
            deviceId,
            timestamp,
            nonce: 'nonce-0002',
            signature: sign(
              'sha256',
              Buffer.from(`v1\n${TEST_FINGERPRINT}\nhttps://dsh.example\n${deviceId}\n${timestamp}\nnonce-0002`),
              privateKey,
            ).toString('base64'),
          }),
        )
      ).status,
    ).toBe(403)
    expect(
      (await rawRequest(f.gateway.port, '/api/data', { host: 'dsh.example', cookie: `dsh_rc=${credential}` })).status,
    ).toBe(200)
    expect((await rawRequest(f.gateway.port, '/api/data', { host: 'dsh.example', cookie: lanCookie })).status).toBe(403)
    expect((await fetch(`${f.base}/api/data`, { headers: { cookie: lanCookie } })).status).toBe(200)
    expect((await fetch(`${f.base}/api/data`, { headers: { cookie: `dsh_rc=${credential}` } })).status).toBe(200)
  })
})

it('blocks outdated Android workspace traffic without treating the device as revoked', async () => {
  const f = await fixture({ discovery: TEST_DISCOVERY, publicDomain: 'https://dsh.example' })
  const headers = { cookie: f.cookie, 'user-agent': 'Mozilla/5.0 (Android 14) Firefox/150 DshCarry/1.4.0' }
  const get = (path: string) => fetch(f.base + path, { headers })
  expect((await get('/rc/ping')).status).toBe(204)
  expect((await get('/rc/pwa-sw.js')).status).toBe(200)
  const manage = await fetch(`${f.base}${MANAGE_PATH}`, {
    method: 'POST',
    headers: { ...headers, origin: f.base, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'status' }),
  })
  expect(manage.status).toBe(426)
  expect(f.seenCallers).toEqual([])
  const ws = new WebSocket(`${f.base.replace('http:', 'ws:')}/api/echo`, { headers, origin: f.base })
  ws.on('error', () => {})
  const [, response] = await once(ws, 'unexpected-response')
  ws.terminate()
  expect(response.statusCode).toBe(426)
  expect(f.calls()).toBe(0)

  const page = await rawRequest(f.gateway.port, '/index.html', {
    host: 'dsh.example',
    cookie: f.cookie,
    'user-agent': 'DshCarry/1.5.0-rc.1',
    'if-none-match': '*',
  })
  expect(page.status).toBe(200)
  expect(page.headers['cache-control']).toBe('no-store')
  expect(page.headers['x-dsh-shell']).toBeUndefined()
  expect(page.body).toContain('v1.5.0-rc.1')
  for (const ua of ['DshCarry/1.5.0', 'Mozilla/5.0 (Android 14) Firefox/150']) {
    const allowed = { headers: { cookie: f.cookie, 'user-agent': ua } }
    expect((await fetch(`${f.base}/`, allowed)).headers.get('x-dsh-shell')).toBe('1')
    expect((await fetch(`${f.base}/api/data`, allowed)).status).toBe(200)
  }
  expect(f.calls()).toBe(2)
})
