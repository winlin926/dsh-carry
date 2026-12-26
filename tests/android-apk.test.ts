import { createHash, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Gateway, MANAGE_PATH, type GatewayOptions } from '../src/gateway.js'
import { bootScript } from '../src/boot.js'
import {
  AndroidApkError,
  AndroidApkService,
  ANDROID_APK_MAX_BYTES,
  ANDROID_LAN_TOKEN_TTL_MS,
  ANDROID_RELEASE_CACHE_TTL_MS,
  ANDROID_RELEASE_INFO_SOURCES,
  ANDROID_UPDATE_ALLOWED_HOSTS,
  androidApkFilename,
  fetchAndroidReleaseInfo,
  normalizeLanBaseUrl,
  parseAndroidReleaseManifest,
  safeAndroidVersionName,
  validateAndroidUpdateUrl,
  type AndroidApkDownloadHandler,
  type AndroidApkServiceOptions,
  type AndroidFetch,
  type AndroidProxyFactory,
} from '../src/host/android-apk.js'
import { HostController } from '../src/host/controller.js'
import { identityOfPublicKey } from '../src/host-identity.js'
import { createManageHandler } from '../src/host/manage.js'
import { readLanTls } from '../src/lan-tls.js'
import { PairingService } from '../src/pairing.js'
import { PUBLIC_NODE_CAPABILITIES, PUBLIC_NODE_PROTOCOL_V2 } from '../src/public-node.js'
import type { PublicAccess } from '../src/public-access.js'
import { ANDROID_APP_RELEASES_URL } from '../src/shared/manage-contract.js'
import { loopbackOrigin } from '../src/upstream-http.js'

const cleanups: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.restoreAllMocks()
})

function tempDir(prefix = 'dsh-rc-android-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const APK_BYTES = Buffer.from('dsh-carry fake apk payload for tests\n'.repeat(40))
const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

function makeManifest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    packageId: 'com.winlin926.dshcarry',
    versionCode: 10203,
    versionName: '1.2.3',
    minSdk: 26,
    apkUrl: 'https://github.com/winlin926/dsh-carry/releases/download/v1.2.3/dsh-carry-v1.2.3.apk',
    size: APK_BYTES.length,
    sha256: sha256(APK_BYTES),
    signerSha256: 'c'.repeat(64),
    publishedAt: '2026-12-19T06:00:00.000Z',
    notes: { zh: '更新说明', en: 'Release notes' },
    ...overrides,
  }
}

function errorCode(run: () => unknown): string {
  try {
    run()
  } catch (failure) {
    return failure instanceof AndroidApkError ? failure.code : `other:${String(failure)}`
  }
  return 'none'
}

interface FakeFetchOptions {
  manifest?: ReturnType<typeof makeManifest>
  primary?: () => Response | Promise<Response>
  mirror?: () => Response | Promise<Response>
  api?: () => Response | Promise<Response>
  apk?: (url: string, init?: RequestInit) => Response | Promise<Response>
}

function fakeReleaseFetch(options: FakeFetchOptions = {}) {
  const manifest = options.manifest ?? makeManifest()
  const calls: string[] = []
  const impl: AndroidFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push(url)
    if (url === ANDROID_RELEASE_INFO_SOURCES.primary) {
      return options.primary ? options.primary() : jsonResponse(manifest)
    }
    if (url === ANDROID_RELEASE_INFO_SOURCES.mirror) {
      return options.mirror ? options.mirror() : new Response('not found', { status: 404 })
    }
    if (url === ANDROID_RELEASE_INFO_SOURCES.releasesApi) {
      return options.api ? options.api() : new Response('not found', { status: 404 })
    }
    if (url === manifest.apkUrl) {
      if (options.apk) return options.apk(url, init)
      return new Response(APK_BYTES, {
        status: 200,
        headers: { 'content-length': String(APK_BYTES.length) },
      })
    }
    return new Response('unexpected url', { status: 500 })
  })
  return { fetchImpl: impl, calls, manifest }
}

function newService(storage: string, fetchImpl: AndroidFetch, extra: Partial<AndroidApkServiceOptions> = {}) {
  let now = 1_800_000_000_000
  const service = new AndroidApkService({
    storageDir: storage,
    fetch: fetchImpl,
    now: () => now,
    ...extra,
  })
  cleanups.push(() => service.dispose())
  return {
    service,
    now: () => now,
    advance: (ms: number) => {
      now += ms
    },
  }
}

function manifestFromApi(assetUrl?: string) {
  return jsonResponse({
    assets: [
      {
        name: 'android-update.json',
        browser_download_url:
          assetUrl ?? 'https://raw.githubusercontent.com/winlin926/dsh-carry/main/android/update-latest.json',
      },
    ],
  })
}

describe('Android update manifest validation and HTTPS allowlist', () => {
  it('accepts the Android notes limit and explains a missing minSdk', () => {
    expect(
      parseAndroidReleaseManifest(makeManifest({ notes: { zh: '测'.repeat(20_000), en: 'ok' } })).notes.zh,
    ).toHaveLength(20_000)
    expect(() => parseAndroidReleaseManifest(makeManifest({ minSdk: undefined }))).toThrow(/minSdk/)
  })

  it('accepts a valid manifest and normalizes uppercase hex digests', () => {
    const raw = makeManifest({ sha256: sha256(APK_BYTES).toUpperCase(), signerSha256: 'A'.repeat(64) })
    const parsed = parseAndroidReleaseManifest(raw)
    expect(parsed).toMatchObject({
      schemaVersion: 1,
      packageId: 'com.winlin926.dshcarry',
      versionCode: 10203,
      versionName: '1.2.3',
      size: APK_BYTES.length,
      sha256: sha256(APK_BYTES),
      signerSha256: 'a'.repeat(64),
      notes: { zh: '更新说明', en: 'Release notes' },
    })
  })

  it.each([
    ['schemaVersion is not 1', { schemaVersion: 2 }],
    ['packageId mismatch', { packageId: 'com.evil.app' }],
    ['versionCode zero', { versionCode: 0 }],
    ['versionCode fractional', { versionCode: 1.5 }],
    ['versionCode string', { versionCode: '10203' }],
    ['versionName empty', { versionName: '' }],
    ['versionName traversal', { versionName: '../1.2.3' }],
    ['versionName slash', { versionName: '1.2/3' }],
    ['versionName whitespace', { versionName: '1.2 3' }],
    ['apkUrl http', { apkUrl: 'http://github.com/winlin926/dsh-carry/releases/download/v1/dsh-carry.apk' }],
    ['apkUrl foreign host', { apkUrl: 'https://evil.example/dsh-carry.apk' }],
    ['apkUrl userinfo', { apkUrl: 'https://github.com@evil.example/dsh-carry.apk' }],
    ['apkUrl non-default port', { apkUrl: 'https://github.com:444/dsh-carry.apk' }],
    ['size zero', { size: 0 }],
    ['size over 160 MiB', { size: ANDROID_APK_MAX_BYTES + 1 }],
    ['size fractional', { size: 12.5 }],
    ['sha256 short', { sha256: 'a'.repeat(63) }],
    ['sha256 non-hex', { sha256: 'g'.repeat(64) }],
    ['signerSha256 missing', { signerSha256: undefined }],
    ['notes missing', { notes: undefined }],
    ['notes zh empty', { notes: { zh: '', en: 'ok' } }],
    ['notes en missing', { notes: { zh: '好' } }],
    ['publishedAt invalid', { publishedAt: 'yesterday' }],
    ['publishedAt not UTC ISO', { publishedAt: '2026-12-19 06:00:00' }],
    ['minSdk invalid', { minSdk: 0 }],
    ['minSdk missing', { minSdk: undefined }],
    ['minSdk too high', { minSdk: 101 }],
    ['minSdk too low', { minSdk: 25 }],
    ['versionCode too large', { versionCode: 2147483648 }],
    ['versionName starts with a letter', { versionName: 'v1.2.3' }],
    ['versionName underscore', { versionName: '1.2_beta' }],
    ['notes too long', { notes: { zh: '说明', en: 'n'.repeat(20_001) } }],
  ])('rejects %s', (_label, overrides) => {
    const code = errorCode(() => parseAndroidReleaseManifest(makeManifest(overrides)))
    expect(['INVALID_MANIFEST', 'URL_NOT_ALLOWED']).toContain(code)
  })

  it('allows only the six HTTPS update hosts with default port and no userinfo', () => {
    expect([...ANDROID_UPDATE_ALLOWED_HOSTS].sort()).toEqual(
      [
        'api.github.com',
        'cdn.jsdelivr.net',
        'github.com',
        'objects.githubusercontent.com',
        'raw.githubusercontent.com',
        'release-assets.githubusercontent.com',
      ].sort(),
    )
    for (const host of ANDROID_UPDATE_ALLOWED_HOSTS) {
      expect(validateAndroidUpdateUrl(`https://${host}/path/file?x=1`).hostname).toBe(host)
      expect(validateAndroidUpdateUrl(`https://${host}:443/path/file`).hostname).toBe(host)
    }
    const rejected = [
      'http://github.com/winlin926/dsh-carry/android-update.json',
      'https://github.com.evil.example/file',
      'https://evilgithub.com/file',
      'https://sub.github.com/file',
      'https://user:pass@github.com/file',
      'https://@github.com/file',
      'https://github.com:8443/file',
      'https://127.0.0.1/file',
      'https://localhost/file',
      'ftp://github.com/file',
      'not a url',
    ]
    for (const url of rejected) {
      expect(
        errorCode(() => validateAndroidUpdateUrl(url)),
        url,
      ).toBe('URL_NOT_ALLOWED')
    }
  })
})

describe('on-demand Android release lookup', () => {
  it('does not touch the network when constructing a service', () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network must not be used at construction time')
    }) as unknown as AndroidFetch
    const service = new AndroidApkService({ storageDir: tempDir(), fetch: fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
    service.dispose()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('fetches the primary manifest only when called, with manual redirects', async () => {
    const f = fakeReleaseFetch()
    const result = await fetchAndroidReleaseInfo({ fetch: f.fetchImpl, now: () => 1234 })
    expect(result).toMatchObject({
      status: 'available',
      source: ANDROID_RELEASE_INFO_SOURCES.primary,
      checkedAt: 1234,
      cached: false,
      manifest: { versionName: '1.2.3' },
    })
    expect(f.calls).toEqual([ANDROID_RELEASE_INFO_SOURCES.primary])
    const call = vi.mocked(f.fetchImpl).mock.calls[0]!
    expect(call[1]).toMatchObject({ method: 'GET', redirect: 'manual' })
  })

  it('falls back to the jsDelivr mirror and then the GitHub Releases API', async () => {
    const mirror = fakeReleaseFetch({
      primary: () => new Response('missing', { status: 404 }),
      mirror: () => jsonResponse(makeManifest()),
    })
    const viaMirror = await fetchAndroidReleaseInfo({ fetch: mirror.fetchImpl })
    expect(viaMirror).toMatchObject({ status: 'available', source: ANDROID_RELEASE_INFO_SOURCES.mirror })
    expect(mirror.calls).toEqual([ANDROID_RELEASE_INFO_SOURCES.primary, ANDROID_RELEASE_INFO_SOURCES.mirror])

    const manifest = makeManifest()
    const rawManifestUrl = 'https://raw.githubusercontent.com/winlin926/dsh-carry/main/android/update-latest.json'
    const apiCalls: string[] = []
    const apiFetch = vi.fn(async (input: string | URL) => {
      const url = String(input)
      apiCalls.push(url)
      if (url === ANDROID_RELEASE_INFO_SOURCES.releasesApi) return manifestFromApi(rawManifestUrl)
      if (url === rawManifestUrl) return jsonResponse(manifest)
      return new Response('missing', { status: 404 })
    }) as unknown as AndroidFetch
    const viaApi = await fetchAndroidReleaseInfo({ fetch: apiFetch })
    expect(viaApi).toMatchObject({
      status: 'available',
      source: 'https://raw.githubusercontent.com/winlin926/dsh-carry/main/android/update-latest.json',
    })
    expect(apiCalls).toEqual([
      ANDROID_RELEASE_INFO_SOURCES.primary,
      ANDROID_RELEASE_INFO_SOURCES.mirror,
      ANDROID_RELEASE_INFO_SOURCES.releasesApi,
      rawManifestUrl,
    ])
  })

  it('returns a graceful not-published state when all sources answer 404 or the asset is absent', async () => {
    const missing = fakeReleaseFetch({
      primary: () => new Response('missing', { status: 404 }),
      mirror: () => new Response('missing', { status: 404 }),
      api: () => new Response('missing', { status: 404 }),
    })
    await expect(fetchAndroidReleaseInfo({ fetch: missing.fetchImpl, now: () => 99 })).resolves.toEqual({
      status: 'not-published',
      checkedAt: 99,
    })
    const noAsset = fakeReleaseFetch({
      primary: () => new Response('missing', { status: 404 }),
      mirror: () => new Response('missing', { status: 404 }),
      api: () => jsonResponse({ assets: [{ name: 'other.apk', browser_download_url: 'https://github.com/x' }] }),
    })
    await expect(fetchAndroidReleaseInfo({ fetch: noAsset.fetchImpl })).resolves.toMatchObject({
      status: 'not-published',
    })
  })

  it('rejects an invalid manifest with a readable bilingual error', async () => {
    const invalid = fakeReleaseFetch({
      primary: () => jsonResponse({ schemaVersion: 2 }),
      mirror: () => jsonResponse({ schemaVersion: 2 }),
      api: () => jsonResponse({ schemaVersion: 2 }),
    })
    await expect(fetchAndroidReleaseInfo({ fetch: invalid.fetchImpl })).rejects.toMatchObject({
      name: 'AndroidApkError',
      code: 'INVALID_MANIFEST',
      localized: { zh: expect.stringContaining('清单'), en: expect.stringContaining('manifest') },
    })
  })

  it('validates every redirect target and refuses HTTP downgrade or foreign hosts', async () => {
    const f = fakeReleaseFetch({
      primary: () => new Response(null, { status: 302, headers: { location: 'http://github.com/a.json' } }),
      mirror: () => new Response(null, { status: 302, headers: { location: 'https://evil.example/a.json' } }),
      api: () => new Response(null, { status: 302, headers: { location: 'https://evil.example/api.json' } }),
    })
    await expect(fetchAndroidReleaseInfo({ fetch: f.fetchImpl })).rejects.toMatchObject({
      code: 'URL_NOT_ALLOWED',
      localized: { zh: expect.any(String), en: expect.any(String) },
    })
    expect(f.calls).toEqual([
      ANDROID_RELEASE_INFO_SOURCES.primary,
      ANDROID_RELEASE_INFO_SOURCES.mirror,
      ANDROID_RELEASE_INFO_SOURCES.releasesApi,
    ])
    expect(f.calls.some((url) => url.includes('evil.example'))).toBe(false)

    const allowed = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === ANDROID_RELEASE_INFO_SOURCES.primary) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://objects.githubusercontent.com/step1' },
        })
      }
      if (url === 'https://objects.githubusercontent.com/step1') {
        return new Response(null, {
          status: 307,
          headers: { location: 'https://release-assets.githubusercontent.com/step2' },
        })
      }
      if (url === 'https://release-assets.githubusercontent.com/step2') return jsonResponse(makeManifest())
      return new Response('not found', { status: 404 })
    }) as unknown as AndroidFetch
    await expect(fetchAndroidReleaseInfo({ fetch: allowed })).resolves.toMatchObject({ status: 'available' })
  })

  it('times out a hanging lookup and does not cache failures', async () => {
    const hanging = vi.fn(() => new Promise<Response>(() => {})) as unknown as AndroidFetch
    await expect(fetchAndroidReleaseInfo({ fetch: hanging, timeoutMs: 30 })).rejects.toMatchObject({
      code: 'TIMEOUT',
      localized: { zh: expect.stringContaining('超时'), en: expect.stringContaining('Timed out') },
    })

    const failing = fakeReleaseFetch({
      primary: () => new Response('boom', { status: 500 }),
      mirror: () => new Response('boom', { status: 500 }),
      api: () => new Response('boom', { status: 500 }),
    })
    const { service } = newService(tempDir(), failing.fetchImpl)
    await expect(service.getReleaseInfo()).rejects.toMatchObject({ code: 'DOWNLOAD_FAILED' })
    expect(failing.calls).toHaveLength(3)
    await expect(service.getReleaseInfo()).rejects.toBeInstanceOf(AndroidApkError)
    expect(failing.calls).toHaveLength(6)
  })

  it('caches successful lookups for 10 minutes using the injected clock', async () => {
    const f = fakeReleaseFetch()
    const { service, advance } = newService(tempDir(), f.fetchImpl)
    const first = await service.getReleaseInfo()
    expect(first).toMatchObject({ status: 'available', cached: false })
    expect(f.calls).toHaveLength(1)
    advance(ANDROID_RELEASE_CACHE_TTL_MS - 1)
    const second = await service.getReleaseInfo()
    expect(second).toMatchObject({ status: 'available', cached: true })
    expect(f.calls).toHaveLength(1)
    advance(1)
    const third = await service.getReleaseInfo()
    expect(third).toMatchObject({ status: 'available', cached: false })
    expect(f.calls).toHaveLength(2)
    const forced = await service.getReleaseInfo({ force: true })
    expect(forced).toMatchObject({ status: 'available', cached: false })
    expect(f.calls).toHaveLength(3)
  })

  it('uses the configured outbound proxy for manifest lookup and APK download', async () => {
    const manifest = makeManifest()
    const proxyFetch = fakeReleaseFetch({ manifest })
    const directFetch = vi.fn(
      async () => new Response('direct fetch must not be used', { status: 500 }),
    ) as unknown as AndroidFetch
    const close = vi.fn(async () => {})
    const createProxy = vi.fn<AndroidProxyFactory>(() => ({ fetch: proxyFetch.fetchImpl, close }))
    const result = await fetchAndroidReleaseInfo({
      fetch: directFetch,
      resolveProxy: async () => 'http://127.0.0.1:7890',
      createProxy,
    })
    expect(result).toMatchObject({ status: 'available' })
    expect(createProxy).toHaveBeenCalledWith('http://127.0.0.1:7890')
    expect(proxyFetch.calls).toEqual([ANDROID_RELEASE_INFO_SOURCES.primary])
    expect(directFetch).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()

    proxyFetch.calls.length = 0
    const storage = tempDir()
    const { service } = newService(storage, directFetch, {
      resolveProxy: async () => 'http://127.0.0.1:7890',
      createProxy,
    })
    const prepared = await service.prepareLanDownload('http://192.168.1.5:43128')
    expect(prepared.ok).toBe(true)
    expect(createProxy).toHaveBeenCalledTimes(3)
    expect(proxyFetch.calls).toEqual([ANDROID_RELEASE_INFO_SOURCES.primary, manifest.apkUrl])
    expect(directFetch).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(3)
  })
})

describe('APK cache verification, streaming limits and LAN tokens', () => {
  it('downloads once, verifies SHA-256, caches atomically and creates a 256-bit token', async () => {
    const storage = tempDir()
    const f = fakeReleaseFetch()
    const { service, now } = newService(storage, f.fetchImpl)
    const info = await service.prepareLanDownload('http://192.168.1.5:43128/')
    expect(info).toMatchObject({
      ok: true,
      versionName: '1.2.3',
      versionCode: 10203,
      size: APK_BYTES.length,
      sha256: sha256(APK_BYTES),
      expiresAt: now() + ANDROID_LAN_TOKEN_TTL_MS,
    })
    const match = /^http:\/\/192\.168\.1\.5:43128\/rc\/app-download\/([A-Za-z0-9_-]{43})$/.exec(info.url)
    expect(match).not.toBeNull()
    const token = match![1]!
    expect(Buffer.from(token, 'base64url')).toHaveLength(32)
    expect(f.calls).toEqual([ANDROID_RELEASE_INFO_SOURCES.primary, f.manifest.apkUrl])
    const cacheDir = join(storage, 'android-cache')
    const cacheFile = join(cacheDir, 'dsh-carry-v1.2.3.apk')
    expect(existsSync(cacheFile)).toBe(true)
    expect(readFileSync(cacheFile).equals(APK_BYTES)).toBe(true)
    expect(readdirSync(cacheDir)).toEqual(['dsh-carry-v1.2.3.apk'])
    expect(service.resolveDownload(token)).toMatchObject({
      path: cacheFile,
      size: APK_BYTES.length,
      sha256: sha256(APK_BYTES),
      versionName: '1.2.3',
      filename: 'dsh-carry-v1.2.3.apk',
    })
    expect(service.resolveDownload('a'.repeat(43))).toBeUndefined()
    expect(service.resolveDownload(`${token}x`)).toBeUndefined()
    expect(service.resolveDownload(token.slice(0, 42))).toBeUndefined()

    // A second prepare reuses the verified cache, replaces the old token immediately and stays random.
    const second = await service.prepareLanDownload('http://192.168.1.5:43128')
    const secondToken = new URL(second.url).pathname.split('/').at(-1)!
    expect(secondToken).not.toBe(token)
    expect(Buffer.from(secondToken, 'base64url')).toHaveLength(32)
    expect(service.resolveDownload(token)).toBeUndefined()
    expect(service.resolveDownload(secondToken)).toBeDefined()
    expect(f.calls).toEqual([ANDROID_RELEASE_INFO_SOURCES.primary, f.manifest.apkUrl])
  })

  it('expires LAN tokens after 30 minutes', async () => {
    const storage = tempDir()
    const f = fakeReleaseFetch()
    const { service, advance } = newService(storage, f.fetchImpl)
    const info = await service.prepareLanDownload('http://192.168.1.5:43128')
    const token = new URL(info.url).pathname.split('/').at(-1)!
    advance(ANDROID_LAN_TOKEN_TTL_MS - 1)
    expect(service.resolveDownload(token)).toBeDefined()
    advance(1)
    expect(service.resolveDownload(token)).toBeUndefined()
    expect(service.resolveDownload(token)).toBeUndefined()
  })

  it('cancels an in-flight preparation on dispose, cleans temp files and never issues a token', async () => {
    const storage = tempDir()
    const started = Promise.withResolvers<void>()
    const f = fakeReleaseFetch({
      apk: (_url, init) => {
        const signal = init?.signal
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            started.resolve()
            const abort = () => controller.error(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
            if (signal?.aborted) abort()
            else signal?.addEventListener('abort', abort, { once: true })
          },
        })
        return new Response(stream, { status: 200 })
      },
    })
    const { service } = newService(storage, f.fetchImpl)
    const pending = service.prepareLanDownload('http://192.168.1.5:43128')
    await started.promise
    service.dispose()

    await expect(pending).rejects.toMatchObject({
      code: 'DOWNLOAD_FAILED',
      localized: { zh: expect.stringContaining('取消'), en: expect.stringContaining('cancelled') },
    })
    expect(service.resolveDownload('a'.repeat(43))).toBeUndefined()
    const cacheDir = join(storage, 'android-cache')
    expect(existsSync(cacheDir) ? readdirSync(cacheDir) : []).toEqual([])
  })

  it('invalidates the previous token even when a new prepare fails', async () => {
    const storage = tempDir()
    const f = fakeReleaseFetch()
    const { service } = newService(storage, f.fetchImpl)
    const info = await service.prepareLanDownload('http://192.168.1.5:43128')
    const token = new URL(info.url).pathname.split('/').at(-1)!
    expect(service.resolveDownload(token)).toBeDefined()
    await expect(service.prepareLanDownload('http://127.0.0.1:43128')).rejects.toMatchObject({
      code: 'LAN_UNAVAILABLE',
    })
    expect(service.resolveDownload(token)).toBeUndefined()
  })

  it('revalidates the cached APK hash and size before reuse and redownloads tampered files', async () => {
    const storage = tempDir()
    const f = fakeReleaseFetch()
    const { service } = newService(storage, f.fetchImpl)
    await service.prepareLanDownload('http://192.168.1.5:43128')
    const cacheFile = join(storage, 'android-cache', 'dsh-carry-v1.2.3.apk')
    expect(f.calls).toHaveLength(2)
    // Same length, wrong bytes: size alone is not trusted.
    writeFileSync(cacheFile, Buffer.alloc(APK_BYTES.length, 0x41))
    const second = await service.prepareLanDownload('http://192.168.1.5:43128')
    expect(f.calls).toHaveLength(3)
    expect(readFileSync(cacheFile).equals(APK_BYTES)).toBe(true)
    const secondToken = new URL(second.url).pathname.split('/').at(-1)!
    expect(service.resolveDownload(secondToken)).toBeDefined()

    // Truncated file: size check rejects it and triggers a clean redownload.
    writeFileSync(cacheFile, APK_BYTES.subarray(0, 10))
    await service.prepareLanDownload('http://192.168.1.5:43128')
    expect(f.calls).toHaveLength(4)
    expect(readFileSync(cacheFile).equals(APK_BYTES)).toBe(true)
  })

  it('rejects a SHA-256 mismatch, deletes the temp file and never caches the APK', async () => {
    const storage = tempDir()
    const manifest = makeManifest({ sha256: '0'.repeat(64) })
    const f = fakeReleaseFetch({ manifest })
    const { service } = newService(storage, f.fetchImpl)
    await expect(service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'CHECKSUM_MISMATCH',
      localized: { zh: expect.stringContaining('SHA-256'), en: expect.stringContaining('SHA-256') },
    })
    const cacheDir = join(storage, 'android-cache')
    expect(existsSync(join(cacheDir, 'dsh-carry-v1.2.3.apk'))).toBe(false)
    expect(readdirSync(cacheDir)).toEqual([])
    expect(service.resolveDownload('a'.repeat(43))).toBeUndefined()
    // Integrity failures clear the manifest cache so the next attempt can refetch.
    const callsBefore = f.calls.length
    await expect(service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'CHECKSUM_MISMATCH',
    })
    expect(f.calls.length).toBeGreaterThan(callsBefore)
  })

  it('rejects Content-Length above 160 MiB before reading the body and rejects oversized streams', async () => {
    const storage = tempDir()
    const f = fakeReleaseFetch({
      apk: () =>
        new Response(APK_BYTES, {
          status: 200,
          headers: { 'content-length': String(ANDROID_APK_MAX_BYTES + 1) },
        }),
    })
    const { service } = newService(storage, f.fetchImpl)
    await expect(service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'TOO_LARGE',
    })
    const cacheDir = join(storage, 'android-cache')
    expect(existsSync(join(cacheDir, 'dsh-carry-v1.2.3.apk'))).toBe(false)
    expect(readdirSync(cacheDir)).toEqual([])

    // No Content-Length: the streamed byte counter enforces the hard 160 MiB ceiling.
    const hugeManifest = makeManifest({ size: ANDROID_APK_MAX_BYTES, sha256: '1'.repeat(64) })
    const huge = Buffer.alloc(ANDROID_APK_MAX_BYTES + 1, 1)
    const hugeFetch = fakeReleaseFetch({
      manifest: hugeManifest,
      apk: () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(huge)
              controller.close()
            },
          }),
          { status: 200 },
        ),
    })
    const storage2 = tempDir()
    const second = newService(storage2, hugeFetch.fetchImpl)
    await expect(second.service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'TOO_LARGE',
    })
    const cacheDir2 = join(storage2, 'android-cache')
    expect(existsSync(join(cacheDir2, 'dsh-carry-v1.2.3.apk'))).toBe(false)
    expect(readdirSync(cacheDir2)).toEqual([])
  })

  it('rejects truncated or oversized APK bodies relative to the manifest size and cleans temp files', async () => {
    const storage = tempDir()
    const truncatedManifest = makeManifest({ size: APK_BYTES.length + 10 })
    const truncated = fakeReleaseFetch({
      manifest: truncatedManifest,
      apk: () => new Response(APK_BYTES, { status: 200, headers: { 'content-length': String(APK_BYTES.length) } }),
    })
    const first = newService(storage, truncated.fetchImpl)
    await expect(first.service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'SIZE_MISMATCH',
    })
    expect(readdirSync(join(storage, 'android-cache'))).toEqual([])

    const streamManifest = makeManifest()
    const streamed = fakeReleaseFetch({
      manifest: streamManifest,
      apk: () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(Buffer.concat([APK_BYTES, Buffer.from('extra')]))
              controller.close()
            },
          }),
          { status: 200 },
        ),
    })
    const storage2 = tempDir()
    const second = newService(storage2, streamed.fetchImpl)
    await expect(second.service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'SIZE_MISMATCH',
    })
    expect(readdirSync(join(storage2, 'android-cache'))).toEqual([])
  })

  it('follows allowed APK redirects but refuses disallowed redirect targets before caching', async () => {
    const storage = tempDir()
    const manifest = makeManifest()
    const redirectTarget = 'https://release-assets.githubusercontent.com/github-production-release-asset/123'
    const redirected = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === ANDROID_RELEASE_INFO_SOURCES.primary) return jsonResponse(manifest)
      if (url === manifest.apkUrl) {
        return new Response(null, { status: 302, headers: { location: redirectTarget } })
      }
      if (url === redirectTarget) {
        return new Response(APK_BYTES, { status: 200, headers: { 'content-length': String(APK_BYTES.length) } })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as AndroidFetch
    const { service } = newService(storage, redirected)
    const info = await service.prepareLanDownload('http://192.168.1.5:43128')
    expect(info.ok).toBe(true)
    expect(vi.mocked(redirected).mock.calls.map((call) => String(call[0]))).toEqual([
      ANDROID_RELEASE_INFO_SOURCES.primary,
      manifest.apkUrl,
      redirectTarget,
    ])

    const storage2 = tempDir()
    const badManifest = makeManifest({ versionName: '1.2.4' })
    const badRedirect = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url === ANDROID_RELEASE_INFO_SOURCES.primary) return jsonResponse(badManifest)
      if (url === badManifest.apkUrl) {
        return new Response(null, { status: 302, headers: { location: 'https://evil.example/dsh-carry.apk' } })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as AndroidFetch
    const second = newService(storage2, badRedirect)
    await expect(second.service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'URL_NOT_ALLOWED',
    })
    expect(vi.mocked(badRedirect).mock.calls.some((call) => String(call[0]).includes('evil.example'))).toBe(false)
    expect(readdirSync(join(storage2, 'android-cache'))).toEqual([])
  })

  it('reports not-published gracefully when preparing a LAN download before a signed release exists', async () => {
    const storage = tempDir()
    const missing = fakeReleaseFetch({
      primary: () => new Response('missing', { status: 404 }),
      mirror: () => new Response('missing', { status: 404 }),
      api: () => new Response('missing', { status: 404 }),
    })
    const { service } = newService(storage, missing.fetchImpl)
    await expect(service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'NOT_PUBLISHED',
      localized: { zh: expect.stringContaining('尚未发布'), en: expect.stringContaining('published') },
    })
    expect(existsSync(join(storage, 'android-cache'))).toBe(false)
  })

  it('accepts only non-loopback LAN base URLs and safe version-derived filenames', () => {
    expect(normalizeLanBaseUrl('http://192.168.1.5:43128/')).toBe('http://192.168.1.5:43128')
    expect(normalizeLanBaseUrl('https://dsh.lan.example:43129')).toBe('https://dsh.lan.example:43129')
    for (const bad of [
      'http://127.0.0.1:43128',
      'http://127.8.9.10:43128',
      'http://localhost:43128',
      'http://app.localhost:43128',
      'http://[::1]:43128',
      'http://[::ffff:127.0.0.1]:43128',
      'http://0.0.0.0:43128',
      'http://user:pass@192.168.1.5:43128',
      'http://192.168.1.5:43128/path',
      'http://192.168.1.5:43128/?x=1',
      'ftp://192.168.1.5:43128',
      'not a url',
    ]) {
      expect(
        errorCode(() => normalizeLanBaseUrl(bad)),
        bad,
      ).toBe('LAN_UNAVAILABLE')
    }
    expect(androidApkFilename('1.2.3')).toBe('dsh-carry-v1.2.3.apk')
    expect(androidApkFilename('1.2.3-beta+4')).toBe('dsh-carry-v1.2.3-beta+4.apk')
    expect(safeAndroidVersionName('../../evil\\name')).not.toMatch(/[\\/]/)
    expect(safeAndroidVersionName('..')).toBe('unknown')
  })

  it('keeps token state per service instance', async () => {
    const f = fakeReleaseFetch()
    const first = newService(tempDir(), f.fetchImpl)
    const second = newService(tempDir(), f.fetchImpl)
    const info = await first.service.prepareLanDownload('http://192.168.1.5:43128')
    const token = new URL(info.url).pathname.split('/').at(-1)!
    expect(first.service.resolveDownload(token)).toBeDefined()
    expect(second.service.resolveDownload(token)).toBeUndefined()
  })

  it('deduplicates concurrent prepareLanDownload requests with a single-flight lock', async () => {
    const storage = tempDir()
    const apkStarted = Promise.withResolvers<void>()
    const releaseApk = Promise.withResolvers<void>()
    let apkDownloads = 0
    const f = fakeReleaseFetch({
      apk: async () => {
        apkDownloads += 1
        apkStarted.resolve()
        await releaseApk.promise
        return new Response(APK_BYTES, {
          status: 200,
          headers: { 'content-length': String(APK_BYTES.length) },
        })
      },
    })
    const { service } = newService(storage, f.fetchImpl)
    const p1 = service.prepareLanDownload('http://192.168.1.5:43128')
    await apkStarted.promise
    const p2 = service.prepareLanDownload('http://192.168.1.5:43128')
    const p3 = service.prepareLanDownload('http://192.168.1.6:43128')
    releaseApk.resolve()
    const [r1, r2, r3] = await Promise.all([p1, p2, p3])

    expect(apkDownloads).toBe(1)
    expect(f.calls).toEqual([ANDROID_RELEASE_INFO_SOURCES.primary, f.manifest.apkUrl])
    const t1 = new URL(r1.url).pathname.split('/').at(-1)!
    const t2 = new URL(r2.url).pathname.split('/').at(-1)!
    const t3 = new URL(r3.url).pathname.split('/').at(-1)!
    expect(t1).toBe(t2)
    expect(t2).toBe(t3)
    expect(r3.url.startsWith('http://192.168.1.6:43128/rc/app-download/')).toBe(true)
    expect(service.resolveDownload(t1)).toBeDefined()
    expect(readdirSync(join(storage, 'android-cache'))).toEqual(['dsh-carry-v1.2.3.apk'])
  })

  it('replaces existing cache atomically without preemptive rm and retries Windows lock errors', async () => {
    const storage = tempDir()
    const cacheDir = join(storage, 'android-cache')
    const cachePath = join(cacheDir, 'dsh-carry-v1.2.3.apk')
    const { mkdirSync } = await import('node:fs')
    const { rename } = await import('node:fs/promises')
    mkdirSync(cacheDir, { recursive: true })
    writeFileSync(cachePath, Buffer.from('stale-corrupt-apk'))

    const f = fakeReleaseFetch()
    const lockCodes = ['EPERM', 'EACCES', 'EBUSY'] as const
    let attempts = 0
    let existedOnFirstAttempt = false
    const { service } = newService(storage, f.fetchImpl, {
      renameRetryDelayMs: 1,
      renameFile: async (source, destination) => {
        attempts += 1
        if (attempts === 1) existedOnFirstAttempt = existsSync(destination)
        const lockCode = lockCodes[attempts - 1]
        if (lockCode) {
          throw Object.assign(new Error(`${lockCode}: file locked`), { code: lockCode, syscall: 'rename' })
        }
        await rename(source, destination)
      },
    })

    const info = await service.prepareLanDownload('http://192.168.1.5:43128')
    expect(info.ok).toBe(true)
    expect(existedOnFirstAttempt).toBe(true)
    expect(attempts).toBe(4)
    expect(readFileSync(cachePath).equals(APK_BYTES)).toBe(true)
    expect(readdirSync(cacheDir)).toEqual(['dsh-carry-v1.2.3.apk'])
  })

  it('classifies filesystem and disk errors during staging as STORAGE rather than NETWORK', async () => {
    const storage1 = tempDir()
    const f1 = fakeReleaseFetch()
    let renameAttempts = 0
    const first = newService(storage1, f1.fetchImpl, {
      renameRetryDelayMs: 1,
      renameFile: async () => {
        renameAttempts += 1
        throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM', syscall: 'rename' })
      },
    })
    await expect(first.service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'STORAGE',
    })
    expect(renameAttempts).toBe(5)
    expect(readdirSync(join(storage1, 'android-cache'))).toEqual([])

    const storage2 = tempDir()
    const f2 = fakeReleaseFetch()
    const second = newService(storage2, f2.fetchImpl, {
      renameRetryDelayMs: 1,
      renameFile: async () => {
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC', syscall: 'rename' })
      },
    })
    await expect(second.service.prepareLanDownload('http://192.168.1.5:43128')).rejects.toMatchObject({
      code: 'STORAGE',
    })
    expect(readdirSync(join(storage2, 'android-cache'))).toEqual([])
  })
})

async function rawHttpCall(
  port: number,
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
  body?: string,
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: {
          host: `127.0.0.1:${port}`,
          ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
        res.on('error', reject)
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

async function gatewayFixture(
  handler: AndroidApkDownloadHandler | undefined,
  options: {
    publicDomain?: string
    relayDevice?: (mark: string) => string | undefined
    manage?: GatewayOptions['manage']
  } = {},
) {
  const folder = tempDir('dsh-rc-android-gateway-')
  const upstream = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><body>ok</body></html>')
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  cleanups.push(async () => {
    upstream.closeAllConnections()
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
  })
  const upstreamPort = (upstream.address() as { port: number }).port
  const pairing = new PairingService({ file: join(folder, 'devices.json'), onRevoke: () => {} })
  const gateway = new Gateway({
    pairing,
    upstreamOrigin: loopbackOrigin(upstreamPort),
    upstreamCookie: () => '',
    manage: options.manage ?? (async () => ({})),
    index: async () => '<!doctype html><html><body><div id="root"></div></body></html>',
    boot: bootScript,
    addresses: () => ['192.168.1.23'],
    ...(options.relayDevice ? { relayDevice: options.relayDevice } : {}),
    ...(options.publicDomain ? { public: () => ({ domain: options.publicDomain }) as unknown as PublicAccess } : {}),
    ...(handler ? { androidApkDownload: handler } : {}),
  })
  await gateway.listen('127.0.0.1')
  cleanups.push(() => gateway.close())
  return { gateway, port: gateway.port, folder, pairing }
}

function fileHandler(
  folder: string,
  token: string,
  bytes = APK_BYTES,
): AndroidApkDownloadHandler & {
  resolveDownload: ReturnType<typeof vi.fn>
} {
  const path = join(folder, 'dsh-carry-v1.2.3.apk')
  writeFileSync(path, bytes)
  return {
    resolveDownload: vi.fn((value: string) =>
      value === token
        ? {
            path,
            size: bytes.length,
            sha256: sha256(bytes),
            versionName: '1.2.3',
            filename: 'dsh-carry-v1.2.3.apk',
          }
        : undefined,
    ),
  }
}

describe('Gateway LAN-only APK download route', () => {
  const token = 'a'.repeat(43)

  it('streams the cached APK with attachment and no-store headers', async () => {
    const folder = tempDir()
    const handler = fileHandler(folder, token)
    const { port } = await gatewayFixture(handler)
    const res = await rawHttpCall(port, `/rc/app-download/${token}`)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('application/vnd.android.package-archive')
    expect(res.headers['content-disposition']).toBe('attachment; filename="dsh-carry-v1.2.3.apk"')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.headers['content-length']).toBe(String(APK_BYTES.length))
    expect(res.body.equals(APK_BYTES)).toBe(true)
    expect(handler.resolveDownload).toHaveBeenCalledWith(token)
  })

  it('returns a safe 404 for invalid tokens without echoing them', async () => {
    const folder = tempDir()
    const handler = fileHandler(folder, token)
    const { port } = await gatewayFixture(handler)
    for (const candidate of ['b'.repeat(43), 'short', 'a'.repeat(44), `${token}x`, '']) {
      const res = await rawHttpCall(port, `/rc/app-download/${candidate}`)
      expect(res.status, candidate).toBe(404)
      expect(res.body.toString('utf8')).not.toContain(candidate || token)
      expect(res.body.toString('utf8')).not.toContain(token)
    }
    for (const path of [
      '/rc/app-download',
      '/rc/app-download/',
      `/rc/app-download/${token}/extra`,
      `/rc/app-download/${'%61'.repeat(43)}`,
      `/rc/app-download/${token}%2F..%2Fetc%2Fpasswd`,
      `/rc/app-download/..%2f${token}`,
    ]) {
      const res = await rawHttpCall(port, path)
      expect([403, 404], path).toContain(res.status)
      expect(res.body.toString('utf8')).not.toContain(token)
      expect(res.body.includes(APK_BYTES.subarray(0, 16))).toBe(false)
    }
  })

  it('returns 405 for non-GET methods and never calls the handler', async () => {
    const folder = tempDir()
    const handler = fileHandler(folder, token)
    const { port } = await gatewayFixture(handler)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const res = await rawHttpCall(port, `/rc/app-download/${token}`, {}, method)
      expect(res.status, method).toBe(405)
      expect(res.headers.allow).toBe('GET')
      expect(res.body.includes(APK_BYTES.subarray(0, 16))).toBe(false)
    }
    expect(handler.resolveDownload).not.toHaveBeenCalled()
  })

  it('rejects any forwarded or proxy header on the LAN route', async () => {
    const folder = tempDir()
    const handler = fileHandler(folder, token)
    const { port } = await gatewayFixture(handler)
    const headersList: Array<Record<string, string>> = [
      { 'x-forwarded-for': '203.0.113.7' },
      { 'x-forwarded-host': 'public.example.com' },
      { 'x-forwarded-proto': 'https' },
      { forwarded: 'for=203.0.113.7' },
      { 'x-real-ip': '203.0.113.7' },
      { 'cf-connecting-ip': '203.0.113.7' },
      { via: '1.1 proxy' },
      { 'true-client-ip': '203.0.113.7' },
      { 'x-original-forwarded-for': '203.0.113.7' },
    ]
    for (const headers of headersList) {
      const res = await rawHttpCall(port, `/rc/app-download/${token}`, headers)
      expect(res.status, JSON.stringify(headers)).toBe(404)
      expect(res.body.includes(APK_BYTES.subarray(0, 16))).toBe(false)
    }
    expect(handler.resolveDownload).not.toHaveBeenCalled()
  })

  it('rejects requests addressed to the configured public domain (publicRequest)', async () => {
    const folder = tempDir()
    const handler = fileHandler(folder, token)
    const { port } = await gatewayFixture(handler, { publicDomain: 'https://public.example.com' })
    const viaPublicHost = await rawHttpCall(port, `/rc/app-download/${token}`, { host: 'public.example.com' })
    expect(viaPublicHost.status).toBe(404)
    expect(viaPublicHost.body.includes(APK_BYTES.subarray(0, 16))).toBe(false)
    const lanHost = await rawHttpCall(port, `/rc/app-download/${token}`, { host: `192.168.1.23:${port}` })
    expect(lanHost.status).toBe(200)
    expect(lanHost.body.equals(APK_BYTES)).toBe(true)
    expect(handler.resolveDownload).toHaveBeenCalledOnce()
  })

  it('rejects relay-marked requests from the self-hosted relay (publicRequest)', async () => {
    const folder = tempDir()
    const handler = fileHandler(folder, token)
    let relayDeviceId = ''
    const { port, pairing } = await gatewayFixture(handler, {
      relayDevice: (mark) => (mark === 'relay-mark' ? relayDeviceId : undefined),
    })
    const claim = pairing.request(pairing.issue().token, 'Relay Phone')
    pairing.approve(claim.id)
    relayDeviceId = pairing.claim(claim.id, claim.key).credential!.split('.')[0]!
    const viaRelay = await rawHttpCall(port, `/rc/app-download/${token}`, { 'x-dsh-relay': 'relay-mark' })
    expect(viaRelay.status).toBe(404)
    expect(viaRelay.body.includes(APK_BYTES.subarray(0, 16))).toBe(false)
    expect(handler.resolveDownload).not.toHaveBeenCalled()
    const directLan = await rawHttpCall(port, `/rc/app-download/${token}`)
    expect(directLan.status).toBe(200)
    expect(handler.resolveDownload).toHaveBeenCalledWith(token)
  })

  it('keeps the route disabled when no handler is configured', async () => {
    const { port } = await gatewayFixture(undefined)
    const res = await rawHttpCall(port, `/rc/app-download/${token}`)
    expect(res.status).toBe(403)
    expect(res.body.includes(APK_BYTES.subarray(0, 16))).toBe(false)
  })

  it('streams a verified service token and returns 404 after the 30 minute TTL', async () => {
    const storage = tempDir()
    const f = fakeReleaseFetch()
    const { service, advance } = newService(storage, f.fetchImpl)
    const info = await service.prepareLanDownload('http://192.168.1.5:43128')
    const pathname = new URL(info.url).pathname
    const issuedToken = pathname.split('/').at(-1)!
    const { port } = await gatewayFixture(service)
    const ok = await rawHttpCall(port, pathname)
    expect(ok.status).toBe(200)
    expect(ok.headers['content-type']).toBe('application/vnd.android.package-archive')
    expect(ok.body.equals(APK_BYTES)).toBe(true)
    advance(ANDROID_LAN_TOKEN_TTL_MS)
    const expired = await rawHttpCall(port, pathname)
    expect(expired.status).toBe(404)
    expect(expired.body.toString('utf8')).not.toContain(issuedToken)
    expect(expired.body.includes(APK_BYTES.subarray(0, 16))).toBe(false)
  })

  it('rejects forwarded headers even when the gateway runs behind LAN TLS', async () => {
    const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/lan-tls/${name}.pem`, import.meta.url))
    const probe = createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const port = (probe.address() as { port: number }).port
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    const material = await readLanTls(
      { hostname: 'lan.example.test', certFile: fixture('server'), keyFile: fixture('key-1') },
      port,
    )
    const folder = tempDir('dsh-rc-android-tls-')
    const handler = fileHandler(folder, token)
    const pairing = new PairingService({ file: join(folder, 'devices.json'), onRevoke: () => {} })
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin(1),
      upstreamCookie: () => '',
      manage: async () => ({}),
      index: async () => '<html></html>',
      boot: bootScript,
      lanTls: material,
      addresses: () => ['192.168.1.23'],
      androidApkDownload: handler,
    })
    await gateway.listen('127.0.0.1', port)
    cleanups.push(() => gateway.close())
    const ca = readFileSync(fixture('server'))
    const authority = new URL(material.origin).host
    const tlsCall = (headers: Record<string, string> = {}) =>
      new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
        const req = httpsRequest(
          {
            hostname: '127.0.0.1',
            servername: 'lan.example.test',
            port,
            ca,
            agent: false,
            path: `/rc/app-download/${token}`,
            method: 'GET',
            headers: { host: authority, ...headers },
          },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }))
            res.on('error', reject)
          },
        )
        req.on('error', reject)
        req.end()
      })
    const ok = await tlsCall()
    expect(ok.status).toBe(200)
    expect(ok.body.equals(APK_BYTES)).toBe(true)
    const forwardedHeaders: Record<string, string>[] = [
      { 'x-forwarded-for': '203.0.113.7' },
      { forwarded: 'for=203.0.113.7' },
    ]
    for (const headers of forwardedHeaders) {
      const blocked = await tlsCall(headers)
      expect(blocked.status, JSON.stringify(headers)).toBe(404)
      expect(blocked.body.includes(APK_BYTES.subarray(0, 16))).toBe(false)
    }
  })
})

describe('Gateway manage context for Android App downloads', () => {
  it('marks paired LAN-direct requests and rejects public, forwarded, or relayed prepare calls', async () => {
    const androidAppInfo = vi.fn(async () => ({
      ok: true,
      status: 'not-published',
      releasesUrl: ANDROID_APP_RELEASES_URL,
      lan: { available: true },
      checkedAt: 1_800_000_000_000,
    }))
    const androidAppPrepareLan = vi.fn(async (origin?: string) => ({
      ok: true,
      url: `${origin ?? 'http://192.168.1.23:1'}/rc/app-download/${'t'.repeat(43)}`,
      versionName: '1.2.3',
      versionCode: 10203,
      size: APK_BYTES.length,
      sha256: sha256(APK_BYTES),
      expiresAt: Date.now() + ANDROID_LAN_TOKEN_TTL_MS,
    }))
    const inner = createManageHandler(() => ({ androidAppInfo, androidAppPrepareLan }) as unknown as HostController)
    const calls: Array<{
      action: string
      local: boolean
      caller?: string
      context?: { lanDirect?: boolean; origin?: string }
    }> = []
    let relayDeviceId = ''
    const { port, pairing } = await gatewayFixture(undefined, {
      publicDomain: 'https://public.example.com',
      relayDevice: (mark) => (mark === 'relay-mark' ? relayDeviceId : undefined),
      manage: async (input, local, callerDeviceId, afterResponse, context) => {
        calls.push({ action: String(input.action), local, caller: callerDeviceId, context })
        return inner(input, local, callerDeviceId, afterResponse, context)
      },
    })
    const claim = pairing.request(pairing.issue().token, 'Android Phone')
    pairing.approve(claim.id)
    const credential = pairing.claim(claim.id, claim.key).credential!
    relayDeviceId = credential.split('.')[0]!
    const lanOrigin = `http://127.0.0.1:${port}`
    const call = (action: string, headers: Record<string, string> = {}) =>
      rawHttpCall(
        port,
        MANAGE_PATH,
        { origin: lanOrigin, cookie: `dsh_rc=${credential}`, 'content-type': 'application/json', ...headers },
        'POST',
        JSON.stringify({ action }),
      )

    const lanInfo = await call('androidAppInfo')
    expect(lanInfo.status).toBe(200)
    expect(calls.at(-1)).toMatchObject({
      action: 'androidAppInfo',
      local: false,
      context: { lanDirect: true, origin: lanOrigin },
    })
    const lanPrepare = await call('androidAppPrepareLan')
    expect(lanPrepare.status).toBe(200)
    expect(JSON.parse(lanPrepare.body.toString('utf8'))).toMatchObject({
      ok: true,
      url: `${lanOrigin}/rc/app-download/${'t'.repeat(43)}`,
    })
    expect(androidAppPrepareLan).toHaveBeenCalledTimes(1)
    expect(androidAppPrepareLan).toHaveBeenCalledWith(lanOrigin)
    expect(calls.at(-1)).toMatchObject({
      action: 'androidAppPrepareLan',
      local: false,
      context: { lanDirect: true, origin: lanOrigin },
    })

    const forwardedInfo = await call('androidAppInfo', { 'x-forwarded-for': '203.0.113.7' })
    expect(forwardedInfo.status).toBe(403)
    expect(JSON.parse(forwardedInfo.body.toString('utf8'))).toMatchObject({ error: '不受信任的访问地址。' })
    const forwardedPrepare = await call('androidAppPrepareLan', { 'x-forwarded-for': '203.0.113.7' })
    expect(forwardedPrepare.status).toBe(403)
    expect(JSON.parse(forwardedPrepare.body.toString('utf8'))).toMatchObject({
      error: '不受信任的访问地址。',
    })

    const publicHeaders = { host: 'public.example.com', origin: 'http://public.example.com' }
    const publicInfo = await call('androidAppInfo', publicHeaders)
    expect(publicInfo.status).toBe(200)
    expect(calls.at(-1)?.context?.lanDirect).toBe(false)
    const publicPrepare = await call('androidAppPrepareLan', publicHeaders)
    expect(publicPrepare.status).toBe(403)
    expect(JSON.parse(publicPrepare.body.toString('utf8'))).toMatchObject({ code: 'LAN_ONLY' })

    const relayInfo = await call('androidAppInfo', { 'x-dsh-relay': 'relay-mark' })
    expect(relayInfo.status).toBe(200)
    expect(calls.at(-1)?.context?.lanDirect).toBe(false)
    const relayPrepare = await call('androidAppPrepareLan', { 'x-dsh-relay': 'relay-mark' })
    expect(relayPrepare.status).toBe(403)
    expect(JSON.parse(relayPrepare.body.toString('utf8'))).toMatchObject({ code: 'LAN_ONLY' })

    expect(androidAppInfo).toHaveBeenCalledTimes(3)
    expect(androidAppPrepareLan).toHaveBeenCalledTimes(1)
  })
})

describe('Android App manage action wiring and controller behavior', () => {
  it('allows paired read-only info and LAN-direct/local prepare, while rejecting unpaired or non-LAN prepare', async () => {
    const androidAppInfo = vi.fn(async () => ({ ok: true, status: 'not-published' }))
    const androidAppPrepareLan = vi.fn(async () => ({ ok: true, url: 'http://192.168.1.5:43128/rc/app-download/x' }))
    const manage = createManageHandler(() => ({ androidAppInfo, androidAppPrepareLan }) as unknown as HostController)
    await expect(manage({ action: 'androidAppInfo' }, false)).rejects.toMatchObject({
      code: 'CALLER_DEVICE_REQUIRED',
      status: 403,
    })
    await expect(manage({ action: 'androidAppPrepareLan' }, false, 'dev-paired')).rejects.toMatchObject({
      code: 'LAN_ONLY',
      status: 403,
      localized: { zh: expect.any(String), en: expect.any(String) },
    })
    await expect(
      manage({ action: 'androidAppPrepareLan' }, false, 'dev-paired', undefined, { lanDirect: false }),
    ).rejects.toMatchObject({ code: 'LAN_ONLY', status: 403 })
    await expect(
      manage({ action: 'androidAppPrepareLan' }, false, undefined, undefined, { lanDirect: true }),
    ).rejects.toMatchObject({ code: 'CALLER_DEVICE_REQUIRED', status: 403 })
    expect(androidAppInfo).not.toHaveBeenCalled()
    expect(androidAppPrepareLan).not.toHaveBeenCalled()
    await expect(manage({ action: 'androidAppInfo' }, false, 'dev-paired')).resolves.toMatchObject({
      ok: true,
      status: 'not-published',
    })
    await expect(
      manage({ action: 'androidAppPrepareLan' }, false, 'dev-paired', undefined, {
        lanDirect: true,
        origin: 'http://192.168.1.5:43128',
      }),
    ).resolves.toMatchObject({ ok: true })
    expect(androidAppPrepareLan).toHaveBeenCalledWith('http://192.168.1.5:43128')
    await expect(manage({ action: 'androidAppInfo' }, true)).resolves.toMatchObject({ ok: true })
    expect(androidAppInfo).toHaveBeenCalledTimes(2)
    expect(androidAppInfo).toHaveBeenNthCalledWith(1, false)
    expect(androidAppInfo).toHaveBeenNthCalledWith(2, true)
    await expect(manage({ action: 'androidAppPrepareLan' }, true)).resolves.toMatchObject({ ok: true })
    expect(androidAppPrepareLan).toHaveBeenLastCalledWith(undefined)
  })

  it('returns structured info/errors and refuses LAN prepare while the gateway is off, without fetching at startup', async () => {
    const storage = tempDir('dsh-rc-android-controller-')
    const upstream = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><html><body>ok</body></html>')
    })
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      upstream.closeAllConnections()
      await new Promise<void>((resolve) => upstream.close(() => resolve()))
    })
    const keyPair = generateKeyPairSync('ed25519')
    const der = keyPair.publicKey.export({ format: 'der', type: 'spki' })
    const derived = identityOfPublicKey(der)
    const hostIdentity = { ...derived, publicKey: der.toString('base64url'), privateKey: keyPair.privateKey }
    const fakeService = {
      getReleaseInfo: vi.fn<AndroidApkService['getReleaseInfo']>(async () => ({
        status: 'available' as const,
        manifest: parseAndroidReleaseManifest(makeManifest()),
        source: 'test',
        checkedAt: 1_800_000_000_000,
        cached: false,
      })),
      prepareLanDownload: vi.fn(async () => {
        throw new Error('should not be called while the gateway is off')
      }),
      resolveDownload: vi.fn(),
      dispose: vi.fn(),
    }
    let controller!: HostController
    const manage = createManageHandler(() => controller)
    controller = new HostController({
      storage,
      legacyStorage: join(storage, 'legacy'),
      config: {},
      hostIdentity,
      discovery: {
        protocol: PUBLIC_NODE_PROTOCOL_V2,
        kind: 'gateway',
        name: 'Test Host',
        version: '0.11.1',
        capabilities: [...PUBLIC_NODE_CAPABILITIES],
        node: { id: hostIdentity.hostId, fingerprint: hostIdentity.fingerprint, publicKey: hostIdentity.publicKey },
        hostId: hostIdentity.hostId,
        fingerprint: hostIdentity.fingerprint,
      },
      nodeVersion: '0.11.1',
      connection: { createPeer: () => ({ principal: { kind: 'owner' }, dispose: () => {} }) } as never,
      authentication: { register: () => () => {} },
      upstreamOrigin: loopbackOrigin((upstream.address() as { port: number }).port),
      onManage: manage,
      androidApk: fakeService as unknown as AndroidApkService,
    })
    cleanups.push(async () => {
      controller.markDisposed()
      await controller.stop()
      controller.disposeResources()
    })
    await controller.init()
    expect(fakeService.getReleaseInfo).not.toHaveBeenCalled()
    const info = (await manage({ action: 'androidAppInfo' }, true)) as Record<string, any>
    expect(info).toMatchObject({
      ok: true,
      status: 'available',
      releasesUrl: ANDROID_APP_RELEASES_URL,
      manifest: { versionName: '1.2.3' },
      lan: { available: false, reason: { zh: expect.any(String), en: expect.any(String) } },
    })
    await expect(manage({ action: 'androidAppPrepareLan' }, true)).rejects.toMatchObject({
      code: 'ANDROID_LAN_UNAVAILABLE',
      status: 409,
      localized: { zh: expect.any(String), en: expect.any(String) },
    })
    expect(fakeService.prepareLanDownload).not.toHaveBeenCalled()

    fakeService.getReleaseInfo.mockRejectedValueOnce(
      new AndroidApkError('TIMEOUT', '连接更新服务器超时，请稍后重试。', 'Timed out.'),
    )
    const failed = (await manage({ action: 'androidAppInfo' }, true)) as Record<string, any>
    expect(failed).toMatchObject({
      ok: false,
      status: 'error',
      code: 'TIMEOUT',
      error: '连接更新服务器超时，请稍后重试。',
      localized: { zh: '连接更新服务器超时，请稍后重试。', en: 'Timed out.' },
      releasesUrl: ANDROID_APP_RELEASES_URL,
    })
    fakeService.getReleaseInfo.mockResolvedValueOnce({ status: 'not-published', checkedAt: 123 })
    await expect(manage({ action: 'androidAppInfo' }, true)).resolves.toMatchObject({
      ok: true,
      status: 'not-published',
      releasesUrl: ANDROID_APP_RELEASES_URL,
    })
  })
})
