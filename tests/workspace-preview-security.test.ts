import { loopbackOrigin } from '../src/upstream-http.js'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Gateway } from '../src/gateway.js'
import { PairingService } from '../src/pairing.js'
import { isProtectedPath } from '../src/workspace-preview.js'

const fsRace = vi.hoisted(() => ({ beforeOpen: undefined as (() => void | Promise<void>) | undefined }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const hook = fsRace.beforeOpen
      fsRace.beforeOpen = undefined
      if (hook) await hook()
      return actual.open(...args)
    },
  }
})

const cleanups: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

async function createPreviewFixture() {
  const workDir = mkdtempSync(join(tmpdir(), 'dsh-rc-preview-sec-'))
  const dshHome = mkdtempSync(join(tmpdir(), 'dsh-rc-fake-home-'))
  const previousDshHome = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  cleanups.push(() => {
    if (previousDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousDshHome
    rmSync(workDir, { recursive: true, force: true })
    rmSync(dshHome, { recursive: true, force: true })
  })

  const upstream = createServer((_req, res) => res.end('ok'))
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    upstream.closeAllConnections()
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
  })

  const pairing = new PairingService({ file: join(dshHome, 'devices.json') })
  const gateway = new Gateway({
    pairing,
    upstreamOrigin: loopbackOrigin((upstream.address() as { port: number }).port),
    upstreamCookie: () => 'host=1',
    manage: async () => ({}),
    index: async () => '<!doctype html>',
    boot: () => '',
  })
  await gateway.listen('127.0.0.1')
  cleanups.push(() => gateway.close())

  const claim = pairing.request(pairing.issue().token, 'iPhone')
  pairing.approve(claim.id)
  const credential = pairing.claim(claim.id, claim.key).credential!
  const cookie = `dsh_rc=${credential}`
  const base = `http://127.0.0.1:${gateway.port}`

  return { workDir, dshHome, base, cookie }
}

describe('isProtectedPath sensitive directory and file isolation', () => {
  it('blocks home credential directories and $DSH_HOME', () => {
    const home = homedir()
    expect(isProtectedPath(join(home, '.dsh', 'devices.json'))).toBe(true)
    expect(isProtectedPath(join(home, '.ssh', 'authorized_keys'))).toBe(true)
    expect(isProtectedPath(join(home, '.gnupg', 'secring.gpg'))).toBe(true)
    expect(isProtectedPath(join(home, '.aws', 'credentials'))).toBe(true)
    expect(isProtectedPath(join(home, '.kube', 'config'))).toBe(true)
    expect(isProtectedPath(join(home, '.config', 'gcloud', 'credentials.db'))).toBe(true)
    expect(isProtectedPath(join(home, '.docker', 'config.json'))).toBe(true)

    const customHome = join(tmpdir(), 'custom-dsh-home')
    expect(isProtectedPath(join(customHome, 'host-identity.json'), customHome)).toBe(true)
  })

  it('blocks secret filenames anywhere in a workspace while allowing ordinary source files', () => {
    const workspace = join(tmpdir(), 'my-project')
    for (const secret of [
      join(workspace, '.env'),
      join(workspace, '.env.local'),
      join(workspace, '.env.production'),
      join(workspace, '.npmrc'),
      join(workspace, '.pypirc'),
      join(workspace, '.netrc'),
      join(workspace, '.git', 'config'),
      join(workspace, '.git-credentials'),
      join(workspace, 'tls', 'server.pem'),
      join(workspace, 'tls', 'private.key'),
      join(workspace, 'keys', 'id_rsa'),
      join(workspace, 'keys', 'id_ed25519'),
    ]) {
      expect(isProtectedPath(secret), `${secret} should be protected`).toBe(true)
    }

    for (const safe of [
      join(workspace, 'src', 'index.ts'),
      join(workspace, 'README.md'),
      join(workspace, 'config.json'),
      join(workspace, 'video.mp4'),
    ]) {
      expect(isProtectedPath(safe), `${safe} should be allowed`).toBe(false)
    }
  })

  it('protects Windows AppData gcloud and browser credential directories', () => {
    const previousAppData = process.env.APPDATA
    const previousLocalAppData = process.env.LOCALAPPDATA
    process.env.APPDATA = 'C:\\Users\\tester\\AppData\\Roaming'
    process.env.LOCALAPPDATA = 'C:\\Users\\tester\\AppData\\Local'
    try {
      expect(isProtectedPath('C:\\Users\\tester\\AppData\\Roaming\\gcloud\\application_default_credentials.json')).toBe(
        true,
      )
      expect(isProtectedPath('C:\\Users\\tester\\AppData\\Roaming\\gcloud\\credentials.db')).toBe(true)
      expect(
        isProtectedPath('C:\\Users\\tester\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Network\\Cookies'),
      ).toBe(true)
      expect(
        isProtectedPath('C:\\Users\\tester\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default\\Network\\Cookies'),
      ).toBe(true)
      expect(isProtectedPath('/tmp/copied/application_default_credentials.json')).toBe(true)
    } finally {
      if (previousAppData === undefined) delete process.env.APPDATA
      else process.env.APPDATA = previousAppData
      if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA
      else process.env.LOCALAPPDATA = previousLocalAppData
    }
  })

  it('keeps Windows AppData protection when the host process reports a POSIX platform', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const previousAppData = process.env.APPDATA
    const previousLocalAppData = process.env.LOCALAPPDATA
    Object.defineProperty(process, 'platform', { ...platform, value: 'linux' })
    process.env.APPDATA = 'C:\\Users\\tester\\AppData\\Roaming'
    process.env.LOCALAPPDATA = 'C:\\Users\\tester\\AppData\\Local'
    try {
      expect(isProtectedPath('C:\\Users\\tester\\AppData\\Roaming\\gcloud\\credentials.db')).toBe(true)
      expect(
        isProtectedPath('C:\\Users\\tester\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Network\\Cookies'),
      ).toBe(true)
      expect(isProtectedPath('C:\\Users\\tester\\Documents\\notes.txt')).toBe(false)
    } finally {
      Object.defineProperty(process, 'platform', platform)
      if (previousAppData === undefined) delete process.env.APPDATA
      else process.env.APPDATA = previousAppData
      if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA
      else process.env.LOCALAPPDATA = previousLocalAppData
    }
  })
})

describe('workspace preview security, MIME, CSP, and HTTP Range', () => {
  it('returns 403 for protected files via /rc/workspace-file and sibling preview URLs', async () => {
    const { workDir, dshHome, base, cookie } = await createPreviewFixture()
    const dshSecret = join(dshHome, 'host-identity.json')
    writeFileSync(dshSecret, '{"privateKey":"secret"}')
    const envFile = join(workDir, '.env')
    const envLocal = join(workDir, '.env.local')
    const pemFile = join(workDir, 'server.pem')
    const gitDir = join(workDir, '.git')
    mkdirSync(gitDir, { recursive: true })
    const gitConfig = join(gitDir, 'config')
    writeFileSync(envFile, 'API_KEY=secret')
    writeFileSync(envLocal, 'TOKEN=secret')
    writeFileSync(pemFile, '-----BEGIN PRIVATE KEY-----')
    writeFileSync(gitConfig, '[core]\n')
    writeFileSync(join(workDir, 'index.html'), '<h1>app</h1>')

    for (const blocked of [dshSecret, envFile, envLocal, pemFile, gitConfig]) {
      const res = await fetch(`${base}/rc/workspace-file?p=${encodeURIComponent(blocked)}`, {
        headers: { cookie },
      })
      expect(res.status, `${blocked} must be blocked with 403`).toBe(403)
    }

    // Even from an HTML preview capability token rooted in the same directory, sibling secret files are 403.
    const opened = await fetch(`${base}/rc/workspace-file?p=${encodeURIComponent(join(workDir, 'index.html'))}`, {
      headers: { cookie },
      redirect: 'manual',
    })
    expect(opened.status).toBe(303)
    const location = opened.headers.get('location')!
    const previewBase = location.slice(0, location.lastIndexOf('/'))

    expect((await fetch(`${base}${previewBase}/.env`, { headers: { origin: 'null' } })).status).toBe(403)
    expect((await fetch(`${base}${previewBase}/server.pem`, { headers: { origin: 'null' } })).status).toBe(403)
    expect((await fetch(`${base}${previewBase}/.git/config`, { headers: { origin: 'null' } })).status).toBe(403)
  })

  it('serves source files inline as text/plain; charset=utf-8 and tightens HTML preview CSP', async () => {
    const { workDir, base, cookie } = await createPreviewFixture()
    const samples: Array<[string, string]> = [
      ['app.ts', 'export const x: number = 1'],
      ['view.tsx', 'export const View = () => <div />'],
      ['main.py', 'print("hello")'],
      ['lib.rs', 'pub fn hi() {}'],
      ['main.go', 'package main'],
      ['config.yaml', 'key: value'],
      ['deploy.sh', '#!/bin/sh\necho hi'],
      ['query.sql', 'SELECT 1;'],
      ['changes.diff', '+added line'],
    ]
    for (const [name, content] of samples) {
      const file = join(workDir, name)
      writeFileSync(file, content)
      const res = await fetch(`${base}/rc/workspace-file?p=${encodeURIComponent(file)}`, {
        headers: { cookie },
      })
      expect(res.status, `${name} status`).toBe(200)
      expect(res.headers.get('content-type'), `${name} mime`).toBe('text/plain; charset=utf-8')
      expect(res.headers.get('accept-ranges')).toBe('bytes')
      expect(await res.text()).toBe(content)
    }

    const htmlFile = join(workDir, 'demo.html')
    writeFileSync(htmlFile, '<p>demo</p>')
    const redirect = await fetch(`${base}/rc/workspace-file?p=${encodeURIComponent(htmlFile)}`, {
      headers: { cookie },
      redirect: 'manual',
    })
    const htmlRes = await fetch(`${base}${redirect.headers.get('location')!}`, { headers: { origin: 'null' } })
    expect(htmlRes.status).toBe(200)
    const csp = htmlRes.headers.get('content-security-policy') ?? ''
    expect(csp).toContain('sandbox allow-scripts')
    expect(csp).toContain("connect-src 'self'")
    expect(csp).not.toContain('allow-same-origin')
  })

  it('supports HTTP Range (206 Partial Content) and returns 416 for invalid ranges', async () => {
    const { workDir, base, cookie } = await createPreviewFixture()
    const media = join(workDir, 'clip.mp4')
    const content = 'abcdefghijklmnopqrstuvwxyz' // 26 bytes
    writeFileSync(media, content)
    const fileUrl = `${base}/rc/workspace-file?p=${encodeURIComponent(media)}`

    // Explicit byte range
    const r1 = await fetch(fileUrl, { headers: { cookie, range: 'bytes=0-4' } })
    expect(r1.status).toBe(206)
    expect(r1.headers.get('accept-ranges')).toBe('bytes')
    expect(r1.headers.get('content-type')).toBe('video/mp4')
    expect(r1.headers.get('content-range')).toBe('bytes 0-4/26')
    expect(r1.headers.get('content-length')).toBe('5')
    expect(await r1.text()).toBe('abcde')

    // Open-ended byte range
    const r2 = await fetch(fileUrl, { headers: { cookie, range: 'bytes=20-' } })
    expect(r2.status).toBe(206)
    expect(r2.headers.get('content-range')).toBe('bytes 20-25/26')
    expect(r2.headers.get('content-length')).toBe('6')
    expect(await r2.text()).toBe('uvwxyz')

    // Suffix byte range
    const r3 = await fetch(fileUrl, { headers: { cookie, range: 'bytes=-4' } })
    expect(r3.status).toBe(206)
    expect(r3.headers.get('content-range')).toBe('bytes 22-25/26')
    expect(r3.headers.get('content-length')).toBe('4')
    expect(await r3.text()).toBe('wxyz')

    // Out-of-bounds range -> 416
    const r4 = await fetch(fileUrl, { headers: { cookie, range: 'bytes=100-200' } })
    expect(r4.status).toBe(416)
    expect(r4.headers.get('content-range')).toBe('bytes */26')

    // Inverted range -> 416
    const r5 = await fetch(fileUrl, { headers: { cookie, range: 'bytes=10-5' } })
    expect(r5.status).toBe(416)
    expect(r5.headers.get('content-range')).toBe('bytes */26')

    // Also verify Range inside capability preview URLs.
    writeFileSync(join(workDir, 'player.html'), '<video src="clip.mp4"></video>')
    const open = await fetch(`${base}/rc/workspace-file?p=${encodeURIComponent(join(workDir, 'player.html'))}`, {
      headers: { cookie },
      redirect: 'manual',
    })
    const previewBase = open.headers.get('location')!.slice(0, open.headers.get('location')!.lastIndexOf('/'))
    const rPreview = await fetch(`${base}${previewBase}/clip.mp4`, {
      headers: { origin: 'null', range: 'bytes=5-9' },
    })
    expect(rPreview.status).toBe(206)
    expect(rPreview.headers.get('content-range')).toBe('bytes 5-9/26')
    expect(await rPreview.text()).toBe('fghij')
  })

  it('rejects a regular-file swap between path validation and opening the handle', async () => {
    const { workDir, base, cookie } = await createPreviewFixture()
    const safe = join(workDir, 'race.txt')
    const backup = join(workDir, 'race.backup')
    const secret = join(workDir, '.env')
    writeFileSync(safe, 'public text')
    writeFileSync(secret, 'TOP_SECRET_TOKEN')
    fsRace.beforeOpen = () => {
      renameSync(safe, backup)
      renameSync(secret, safe)
    }

    const direct = await fetch(`${base}/rc/workspace-file?p=${encodeURIComponent(safe)}`, { headers: { cookie } })
    expect(direct.status).toBe(404)
    expect(await direct.text()).not.toContain('TOP_SECRET_TOKEN')

    renameSync(safe, secret)
    renameSync(backup, safe)
    writeFileSync(join(workDir, 'index.html'), '<p>app</p>')
    const opened = await fetch(`${base}/rc/workspace-file?p=${encodeURIComponent(join(workDir, 'index.html'))}`, {
      headers: { cookie },
      redirect: 'manual',
    })
    const previewBase = opened.headers.get('location')!.slice(0, opened.headers.get('location')!.lastIndexOf('/'))
    fsRace.beforeOpen = () => {
      renameSync(safe, backup)
      renameSync(secret, safe)
    }
    const viaPreview = await fetch(`${base}${previewBase}/race.txt`, { headers: { origin: 'null' } })
    expect(viaPreview.status).toBe(404)
    expect(await viaPreview.text()).not.toContain('TOP_SECRET_TOKEN')
  })

  it('serves referenced data, generated and responsive assets while naming the preview origin for WebKit CSP', async () => {
    const { workDir, base, cookie } = await createPreviewFixture()
    writeFileSync(
      join(workDir, 'index.html'),
      [
        '<script type="module" src="app.js"></script>',
        '<img src="cover.png" srcset="cover-1x.png 1x, cover-2x.png 2x">',
        '<picture><source srcset="hero.webp 1x, hero@2x.webp 2x" type="image/webp"><img src="hero.jpg"></picture>',
      ].join('\n'),
    )
    writeFileSync(
      join(workDir, 'app.js'),
      ["fetch('users.json')", 'fetch(`data/item-' + '$' + '{id}.json`)', "fetch('./items/' + id + '.json')"].join('\n'),
    )
    mkdirSync(join(workDir, 'data'), { recursive: true })
    mkdirSync(join(workDir, 'items'), { recursive: true })
    writeFileSync(join(workDir, 'users.json'), '[{"id":1}]')
    writeFileSync(join(workDir, 'data', 'item-1.json'), '{"id":1}')
    writeFileSync(join(workDir, 'items', '1.json'), '{"id":1}')
    const images = ['cover.png', 'cover-1x.png', 'cover-2x.png', 'hero.webp', 'hero@2x.webp', 'hero.jpg']
    for (const image of images) writeFileSync(join(workDir, image), 'image')
    writeFileSync(join(workDir, 'notes.txt'), 'not referenced by the page')
    writeFileSync(join(workDir, 'private.json'), '{"private":true}')

    const opened = await fetch(`${base}/rc/workspace-file?p=${encodeURIComponent(join(workDir, 'index.html'))}`, {
      headers: { cookie },
      redirect: 'manual',
    })
    expect(opened.status).toBe(303)
    const location = opened.headers.get('location')!
    const previewBase = location.slice(0, location.lastIndexOf('/'))
    const page = await fetch(`${base}${location}`, { headers: { origin: 'null' } })
    expect(page.status).toBe(200)
    const csp = page.headers.get('content-security-policy') ?? ''
    expect(csp).toContain('sandbox allow-scripts')
    expect(csp).not.toContain('allow-same-origin')
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("form-action 'none'")
    // Safari/WebKit ignores 'self' for an opaque sandbox origin, so the preview names its gateway origin.
    expect(csp).toContain(`connect-src 'self' ${base} https: wss: http: ws: data: blob:`)
    expect(csp).toContain(`img-src 'self' ${base} https: http: data: blob:`)

    const resource = (name: string) => fetch(`${base}${previewBase}/${name}`, { headers: { origin: 'null' } })
    // The module script is served (and scanned for references) before the data it fetches.
    expect((await resource('app.js')).status).toBe(200)
    for (const name of ['users.json', 'data/item-1.json', 'items/1.json', ...images]) {
      expect((await resource(name)).status, name).toBe(200)
    }
    // Files the work never references stay unserved until the paired user approves them.
    for (const name of ['notes.txt', 'private.json']) expect((await resource(name)).status, name).toBe(404)
    const pending = await (
      await fetch(`${base}/rc/preview-access?p=${encodeURIComponent(join(workDir, 'index.html'))}`, {
        headers: { cookie },
      })
    ).json()
    expect(pending.files).toEqual(['notes.txt', 'private.json'])

    // An HTTPS preview keeps external sources HTTPS/WSS-only; plain HTTP/WS opens only for HTTP previews.
    const secure = await fetch(`${base}${location}`, { headers: { 'x-forwarded-proto': 'https' } })
    const secureCsp = secure.headers.get('content-security-policy') ?? ''
    expect(secureCsp).toContain(`connect-src 'self' https://127.0.0.1`)
    expect(secureCsp).toContain('https: wss: data: blob:')
    expect(secureCsp).not.toMatch(/connect-src[^;]*\bhttp:/)
    expect(secureCsp).not.toMatch(/connect-src[^;]*\bws:/)
  })
})
