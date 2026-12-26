import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat, type FileHandle } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { createOutboundProxy } from '../outbound-proxy.js'
import {
  ANDROID_APK_MAX_BYTES,
  ANDROID_APP_PACKAGE_ID,
  type AndroidAppErrorCode,
  type AndroidLanDownloadInfo,
  type AndroidReleaseManifest,
  type LocalizedText,
} from '../shared/manage-contract.js'

export { ANDROID_APK_MAX_BYTES }

export const ANDROID_RELEASE_CACHE_TTL_MS = 10 * 60_000
export const ANDROID_LAN_TOKEN_TTL_MS = 30 * 60_000
export const ANDROID_RELEASE_INFO_TIMEOUT_MS = 7_000
export const ANDROID_APK_DOWNLOAD_TIMEOUT_MS = 120_000
export const ANDROID_RELEASE_INFO_SOURCES = {
  primary: 'https://github.com/winlin926/dsh-carry/releases/latest/download/android-update.json',
  mirror: 'https://cdn.jsdelivr.net/gh/winlin926/dsh-carry@main/android/update-latest.json',
  releasesApi: 'https://api.github.com/repos/winlin926/dsh-carry/releases/latest',
} as const
export const ANDROID_UPDATE_ALLOWED_HOSTS = [
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'raw.githubusercontent.com',
  'cdn.jsdelivr.net',
] as const
const ALLOWED_HOST_SET = new Set<string>(ANDROID_UPDATE_ALLOWED_HOSTS)
const MANIFEST_MAX_BYTES = 256 * 1024
const RELEASES_API_MAX_BYTES = 1024 * 1024
const MAX_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const VERSION_NAME_PATTERN = /^[0-9][0-9A-Za-z.+-]{0,63}$/
const HEX64_PATTERN = /^[0-9a-fA-F]{64}$/
const PUBLISHED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/

export class AndroidApkError extends Error {
  readonly code: AndroidAppErrorCode
  readonly localized: LocalizedText

  constructor(code: AndroidAppErrorCode, zh: string, en: string) {
    super(zh)
    this.name = 'AndroidApkError'
    this.code = code
    this.localized = { zh, en }
  }
}

class ManifestFieldError extends AndroidApkError {
  constructor(zh: string, en: string) {
    super('INVALID_MANIFEST', zh, en)
  }
}

export type AndroidFetch = (input: string | URL, init?: RequestInit) => Promise<Response>
export interface AndroidProxyClient {
  fetch: AndroidFetch
  close(): Promise<void> | void
}
export type AndroidProxyFactory = (address: string) => AndroidProxyClient

export interface AndroidReleaseFetchOptions {
  fetch?: AndroidFetch
  /** Explicit proxy URL; overrides resolveProxy when set. */
  outboundProxy?: string
  resolveProxy?: () => Promise<string | undefined>
  /** Test seam; defaults to createOutboundProxy. */
  createProxy?: AndroidProxyFactory
  now?: () => number
  timeoutMs?: number
}

export interface AndroidApkServiceOptions extends AndroidReleaseFetchOptions {
  storageDir: string
  randomBytes?: (size: number) => Buffer
  downloadTimeoutMs?: number
  /** Test seam; defaults to fs.promises.rename. */
  renameFile?: (source: string, destination: string) => Promise<void>
  /** Base backoff delay (ms) for retrying Windows lock errors during atomic rename. */
  renameRetryDelayMs?: number
}

export type AndroidReleaseLookup =
  | {
      status: 'available'
      manifest: AndroidReleaseManifest
      source: string
      checkedAt: number
      cached: boolean
    }
  | { status: 'not-published'; checkedAt: number }

export interface AndroidApkDownloadFile {
  path: string
  size: number
  sha256: string
  versionName: string
  filename: string
}

export interface AndroidApkDownloadHandler {
  resolveDownload(token: string): AndroidApkDownloadFile | undefined
}

function timeoutError(): AndroidApkError {
  return new AndroidApkError(
    'TIMEOUT',
    '连接更新服务器超时，请稍后重试。',
    'Timed out while contacting the update server. Please try again.',
  )
}

function downloadCancelledError(): AndroidApkError {
  return new AndroidApkError(
    'DOWNLOAD_FAILED',
    'Android 安装包下载已取消。',
    'The Android package download was cancelled.',
  )
}

function networkError(): AndroidApkError {
  return new AndroidApkError(
    'NETWORK',
    '无法连接更新服务器，请检查网络或代理设置后重试。',
    'Could not reach the update server. Check your network or proxy and try again.',
  )
}

function invalidManifestError(): AndroidApkError {
  return new AndroidApkError(
    'INVALID_MANIFEST',
    'Android 更新清单无效或不受信任。',
    'The Android update manifest is invalid or untrusted.',
  )
}

function urlNotAllowedError(): AndroidApkError {
  return new AndroidApkError(
    'URL_NOT_ALLOWED',
    '更新地址不在受信任的 HTTPS 白名单内。',
    'The update URL is not in the trusted HTTPS allowlist.',
  )
}

function tooLargeError(): AndroidApkError {
  return new AndroidApkError(
    'TOO_LARGE',
    'Android 安装包超过 160 MiB 上限，已拒绝下载。',
    'The Android package exceeds the 160 MiB limit and was rejected.',
  )
}

function sizeMismatchError(): AndroidApkError {
  return new AndroidApkError(
    'SIZE_MISMATCH',
    'Android 安装包大小与更新清单不一致，已删除临时文件。',
    'The Android package size does not match the manifest; the temporary file was removed.',
  )
}

function checksumMismatchError(): AndroidApkError {
  return new AndroidApkError(
    'CHECKSUM_MISMATCH',
    'Android 安装包 SHA-256 校验失败，已删除临时文件。',
    'Android package SHA-256 verification failed; the temporary file was removed.',
  )
}

function downloadFailedError(status?: number): AndroidApkError {
  return new AndroidApkError(
    'DOWNLOAD_FAILED',
    status === undefined
      ? '下载 Android 安装包失败，请检查网络或代理后重试。'
      : `下载 Android 安装包失败（HTTP ${status}），请稍后重试或使用 GitHub Releases 页面。`,
    status === undefined
      ? 'Failed to download the Android package. Check your network or proxy and try again.'
      : `Failed to download the Android package (HTTP ${status}). Try again later or use the GitHub Releases page.`,
  )
}

function updateServerError(status: number): AndroidApkError {
  return new AndroidApkError(
    'DOWNLOAD_FAILED',
    `更新服务器返回异常（HTTP ${status}），请稍后重试。`,
    `The update server returned an error (HTTP ${status}). Please try again.`,
  )
}

function lanUnavailableError(): AndroidApkError {
  return new AndroidApkError(
    'LAN_UNAVAILABLE',
    '远程网关未开启或没有可用的局域网地址，无法通过电脑局域网中转下载。',
    'The remote gateway is off or has no reachable LAN address, so LAN relay download is unavailable.',
  )
}

function storageError(): AndroidApkError {
  return new AndroidApkError(
    'STORAGE',
    '无法保存 Android 安装包，请检查插件数据目录的写入权限和磁盘空间。',
    'Could not save the Android package. Check write permission and free space in the plugin data directory.',
  )
}

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const MAX_RENAME_ATTEMPTS = 5
const DEFAULT_RENAME_RETRY_DELAY_MS = 40
const STORAGE_ERROR_CODES = new Set([
  'EACCES',
  'EBUSY',
  'EEXIST',
  'EFBIG',
  'EINVAL',
  'EIO',
  'EISDIR',
  'ELOOP',
  'EMFILE',
  'ENAMETOOLONG',
  'ENFILE',
  'ENOENT',
  'ENOSPC',
  'ENOTDIR',
  'ENOTEMPTY',
  'EPERM',
  'EROFS',
  'EXDEV',
])

function isAbortError(failure: unknown): boolean {
  const name = (failure as { name?: string } | null)?.name
  return name === 'AbortError' || name === 'TimeoutError'
}

function isStorageFsError(failure: unknown): boolean {
  if (!failure || typeof failure !== 'object') return false
  const err = failure as NodeJS.ErrnoException
  return typeof err.code === 'string' && STORAGE_ERROR_CODES.has(err.code)
}

function toAndroidError(failure: unknown, signal?: AbortSignal): AndroidApkError {
  if (failure instanceof AndroidApkError) return failure
  if (signal?.aborted || isAbortError(failure)) return timeoutError()
  if (isStorageFsError(failure)) return storageError()
  return networkError()
}

async function renameWithRetry(
  source: string,
  destination: string,
  renameImpl: (source: string, destination: string) => Promise<void>,
  baseDelayMs: number,
  signal?: AbortSignal,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await renameImpl(source, destination)
      return
    } catch (failure) {
      const code = (failure as NodeJS.ErrnoException | null)?.code
      if (!code || !RETRYABLE_RENAME_CODES.has(code) || attempt >= MAX_RENAME_ATTEMPTS || signal?.aborted) {
        throw failure
      }
      await new Promise<void>((resolveDelay) => {
        const timer = setTimeout(resolveDelay, baseDelayMs * 2 ** (attempt - 1))
        timer.unref?.()
      })
      if (signal?.aborted) throw timeoutError()
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Every update URL and redirect target must pass this HTTPS host allowlist. */
export function validateAndroidUpdateUrl(rawUrl: string, base?: string): URL {
  let url: URL
  try {
    url = base ? new URL(rawUrl, base) : new URL(rawUrl)
  } catch {
    throw urlNotAllowedError()
  }
  const authority = rawUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/, 1)[0] ?? ''
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    authority.includes('@') ||
    (url.port !== '' && url.port !== '443') ||
    !ALLOWED_HOST_SET.has(url.hostname.toLowerCase())
  ) {
    throw urlNotAllowedError()
  }
  return url
}

function requireReleaseNote(value: unknown, field: 'zh' | 'en'): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 20_000) {
    throw new ManifestFieldError(
      `更新清单的 notes.${field} 不能为空或超过 20000 个字符。`,
      `The manifest requires 1–20,000 characters in notes.${field}.`,
    )
  }
  return value.trim()
}

/** Strictly validate an `android-update.json` document before trusting any field. */
export function parseAndroidReleaseManifest(value: unknown): AndroidReleaseManifest {
  if (!isRecord(value)) throw invalidManifestError()
  if (value.schemaVersion !== 1) throw invalidManifestError()
  if (value.packageId !== ANDROID_APP_PACKAGE_ID) throw invalidManifestError()
  const versionCode = value.versionCode
  if (
    typeof versionCode !== 'number' ||
    !Number.isSafeInteger(versionCode) ||
    versionCode <= 0 ||
    versionCode > 2_147_483_647
  )
    throw new ManifestFieldError(
      '更新清单的 versionCode 必须是正的 32 位整数。',
      'The manifest requires a positive 32-bit versionCode.',
    )
  const versionName = value.versionName
  if (typeof versionName !== 'string' || !VERSION_NAME_PATTERN.test(versionName))
    throw new ManifestFieldError(
      '更新清单的版本名应以数字开头，最长 64 个字符，只能包含字母、数字和 . + -。',
      'The manifest versionName must start with a digit and contain up to 64 letters, digits or . + - characters.',
    )
  const minSdk = value.minSdk
  if (typeof minSdk !== 'number' || !Number.isSafeInteger(minSdk) || minSdk < 26 || minSdk > 100)
    throw new ManifestFieldError(
      '更新清单缺少 minSdk 或超出范围（26–100），请等待新版。',
      'The update manifest requires minSdk between 26 and 100. Wait for a corrected release.',
    )
  if (typeof value.apkUrl !== 'string') throw invalidManifestError()
  const apkUrl = validateAndroidUpdateUrl(value.apkUrl).href
  const size = value.size
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0 || size > ANDROID_APK_MAX_BYTES)
    throw invalidManifestError()
  if (typeof value.sha256 !== 'string' || !HEX64_PATTERN.test(value.sha256)) throw invalidManifestError()
  if (typeof value.signerSha256 !== 'string' || !HEX64_PATTERN.test(value.signerSha256)) throw invalidManifestError()
  const publishedAt = value.publishedAt
  if (
    typeof publishedAt !== 'string' ||
    !PUBLISHED_AT_PATTERN.test(publishedAt) ||
    !Number.isFinite(Date.parse(publishedAt))
  )
    throw invalidManifestError()
  if (!isRecord(value.notes))
    throw new ManifestFieldError(
      '更新清单缺少中英文说明。',
      'The manifest requires both Chinese and English release notes.',
    )
  const notes = {
    zh: requireReleaseNote(value.notes.zh, 'zh'),
    en: requireReleaseNote(value.notes.en, 'en'),
  }
  return {
    schemaVersion: 1,
    packageId: ANDROID_APP_PACKAGE_ID,
    versionCode,
    versionName,
    minSdk,
    apkUrl,
    size,
    sha256: value.sha256.toLowerCase(),
    signerSha256: value.signerSha256.toLowerCase(),
    publishedAt,
    notes,
  }
}

async function readBodyLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const body = response.body
  if (!body) {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > maxBytes) throw invalidManifestError()
    return buffer
  }
  const reader = body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw invalidManifestError()
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* already released */
    }
  }
  return Buffer.concat(chunks, total)
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    /* best effort */
  }
}

async function fetchWithPolicy(
  fetchImpl: AndroidFetch,
  rawUrl: string,
  options: { signal?: AbortSignal; headers?: Record<string, string> } = {},
): Promise<Response> {
  let current = validateAndroidUpdateUrl(rawUrl)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response: Response
    try {
      response = await fetchImpl(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal: options.signal,
        headers: options.headers,
      })
    } catch (failure) {
      if (failure instanceof AndroidApkError) throw failure
      if (options.signal?.aborted || isAbortError(failure)) throw timeoutError()
      throw networkError()
    }
    if (!REDIRECT_STATUSES.has(response.status)) return response
    const location = response.headers.get('location')
    await cancelBody(response)
    if (!location)
      throw new AndroidApkError(
        'DOWNLOAD_FAILED',
        '更新服务器返回了无效的重定向。',
        'The update server returned an invalid redirect.',
      )
    if (hop === MAX_REDIRECTS)
      throw new AndroidApkError(
        'DOWNLOAD_FAILED',
        '更新服务器重定向次数过多。',
        'The update server redirected too many times.',
      )
    current = validateAndroidUpdateUrl(location, current.href)
  }
  throw new AndroidApkError(
    'DOWNLOAD_FAILED',
    '更新服务器重定向次数过多。',
    'The update server redirected too many times.',
  )
}

async function withTimeout<T>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
  externalSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let onExternalAbort: (() => void) | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = timeoutError()
      controller.abort(error)
      reject(error)
    }, timeoutMs)
    onExternalAbort = () => {
      const error = downloadCancelledError()
      controller.abort(error)
      reject(error)
    }
    if (externalSignal?.aborted) onExternalAbort()
    else externalSignal?.addEventListener('abort', onExternalAbort, { once: true })
  })
  try {
    return await Promise.race([run(controller.signal), timeout])
  } finally {
    if (timer) clearTimeout(timer)
    if (onExternalAbort) externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

async function runWithAbortTimeout<T>(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<T>,
  externalSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController()
  const abortFromExternal = () => controller.abort(downloadCancelledError())
  if (externalSignal?.aborted) abortFromExternal()
  else externalSignal?.addEventListener('abort', abortFromExternal, { once: true })
  const timer = setTimeout(() => controller.abort(timeoutError()), timeoutMs)
  try {
    return await run(controller.signal)
  } catch (failure) {
    if (externalSignal?.aborted) throw downloadCancelledError()
    throw toAndroidError(failure, controller.signal)
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', abortFromExternal)
  }
}

async function resolveFetchClient(options: AndroidReleaseFetchOptions): Promise<{
  fetchImpl: AndroidFetch
  close: () => Promise<void>
}> {
  const address = options.outboundProxy || (options.resolveProxy ? await options.resolveProxy() : undefined)
  if (!address) {
    return {
      fetchImpl: options.fetch ?? ((input, init) => fetch(input, init)),
      close: async () => {},
    }
  }
  const client = (options.createProxy ?? createOutboundProxy)(address)
  return {
    fetchImpl: (input, init) => client.fetch(input, init),
    close: async () => {
      try {
        await client.close()
      } catch {
        /* proxy teardown must not mask the result */
      }
    },
  }
}

type CandidateOutcome =
  | { kind: 'manifest'; manifest: AndroidReleaseManifest; source: string }
  | { kind: 'not-found' }
  | { kind: 'error'; error: AndroidApkError }

async function fetchManifestCandidate(
  fetchImpl: AndroidFetch,
  url: string,
  signal: AbortSignal,
): Promise<CandidateOutcome> {
  try {
    const response = await fetchWithPolicy(fetchImpl, url, {
      signal,
      headers: { accept: 'application/json, */*;q=0.5', 'user-agent': 'dsh-carry' },
    })
    if (response.status === 404 || response.status === 410) {
      await cancelBody(response)
      return { kind: 'not-found' }
    }
    if (response.status !== 200) {
      await cancelBody(response)
      return { kind: 'error', error: updateServerError(response.status) }
    }
    const raw = Buffer.from(await readBodyLimited(response, MANIFEST_MAX_BYTES)).toString('utf8')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw invalidManifestError()
    }
    return { kind: 'manifest', manifest: parseAndroidReleaseManifest(parsed), source: url }
  } catch (failure) {
    return { kind: 'error', error: toAndroidError(failure, signal) }
  }
}

async function fetchViaReleasesApi(fetchImpl: AndroidFetch, signal: AbortSignal): Promise<CandidateOutcome> {
  try {
    const response = await fetchWithPolicy(fetchImpl, ANDROID_RELEASE_INFO_SOURCES.releasesApi, {
      signal,
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'dsh-carry',
        'x-github-api-version': '2022-11-28',
      },
    })
    if (response.status === 404 || response.status === 410) {
      await cancelBody(response)
      return { kind: 'not-found' }
    }
    if (response.status !== 200) {
      await cancelBody(response)
      return { kind: 'error', error: updateServerError(response.status) }
    }
    const raw = Buffer.from(await readBodyLimited(response, RELEASES_API_MAX_BYTES)).toString('utf8')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw invalidManifestError()
    }
    if (!isRecord(parsed) || !Array.isArray(parsed.assets)) throw invalidManifestError()
    const asset = parsed.assets.find((item) => isRecord(item) && item.name === 'android-update.json')
    if (!asset || !isRecord(asset)) return { kind: 'not-found' }
    if (typeof asset.browser_download_url !== 'string' || !asset.browser_download_url.trim()) {
      throw invalidManifestError()
    }
    const manifestUrl = validateAndroidUpdateUrl(asset.browser_download_url).href
    return await fetchManifestCandidate(fetchImpl, manifestUrl, signal)
  } catch (failure) {
    return { kind: 'error', error: toAndroidError(failure, signal) }
  }
}

async function lookupAndroidRelease(
  fetchImpl: AndroidFetch,
  signal: AbortSignal,
): Promise<{ status: 'available'; manifest: AndroidReleaseManifest; source: string } | { status: 'not-published' }> {
  const outcomes: Array<CandidateOutcome | undefined> = []
  const primary = await fetchManifestCandidate(fetchImpl, ANDROID_RELEASE_INFO_SOURCES.primary, signal)
  outcomes.push(primary)
  if (primary.kind === 'manifest') return { status: 'available', manifest: primary.manifest, source: primary.source }
  const mirror = await fetchManifestCandidate(fetchImpl, ANDROID_RELEASE_INFO_SOURCES.mirror, signal)
  outcomes.push(mirror)
  if (mirror.kind === 'manifest') return { status: 'available', manifest: mirror.manifest, source: mirror.source }
  const api = await fetchViaReleasesApi(fetchImpl, signal)
  outcomes.push(api)
  if (api.kind === 'manifest') return { status: 'available', manifest: api.manifest, source: api.source }
  // Keep the specific validation failure if another mirror only returns 404 or times out.
  for (const source of [primary, mirror, api]) {
    if (source.kind === 'error' && source.error instanceof ManifestFieldError) throw source.error
  }
  // GitHub's own 404s are authoritative: no signed Android release has been published yet.
  if (primary.kind === 'not-found' || api.kind === 'not-found') return { status: 'not-published' }
  const errors = outcomes.flatMap((outcome) => (outcome?.kind === 'error' ? [outcome.error] : []))
  if (errors.length) throw errors.find((error) => error.code === 'TIMEOUT') ?? errors[errors.length - 1]!
  return { status: 'not-published' }
}

/** On-demand manifest lookup. No network happens until this function (or a service method) is called. */
export async function fetchAndroidReleaseInfo(options: AndroidReleaseFetchOptions = {}): Promise<AndroidReleaseLookup> {
  const now = options.now ?? Date.now
  const checkedAt = now()
  let client: Awaited<ReturnType<typeof resolveFetchClient>>
  try {
    client = await resolveFetchClient(options)
  } catch {
    throw networkError()
  }
  try {
    const result = await withTimeout(options.timeoutMs ?? ANDROID_RELEASE_INFO_TIMEOUT_MS, (signal) =>
      lookupAndroidRelease(client.fetchImpl, signal),
    )
    if (result.status === 'not-published') return { status: 'not-published', checkedAt }
    return {
      status: 'available',
      manifest: result.manifest,
      source: result.source,
      checkedAt,
      cached: false,
    }
  } finally {
    await client.close()
  }
}

export function safeAndroidVersionName(versionName: string): string {
  const cleaned = versionName
    .replace(/[^0-9A-Za-z._+-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 64)
  return cleaned || 'unknown'
}

export function androidApkFilename(versionName: string): string {
  return `dsh-carry-v${safeAndroidVersionName(versionName)}.apk`
}

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '0.0.0.0' || host === '::' || host === '::1') return true
  if (/^127(?:\.\d{1,3}){3}$/.test(host)) return true
  // URL normalizes IPv4-mapped IPv6 literals to hex (e.g. ::ffff:7f00:1); reject the whole mapped range.
  return host.startsWith('::ffff:') && (host.includes('.') || /^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(host))
}

/** LAN relay URLs must be real, non-loopback HTTP(S) origins. */
export function normalizeLanBaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw lanUnavailableError()
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    (url.pathname !== '/' && url.pathname !== '') ||
    !url.hostname ||
    isLoopbackHostname(url.hostname)
  ) {
    throw lanUnavailableError()
  }
  return url.origin
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

async function verifyCachedApk(path: string, expectedSize: number, expectedSha256: string): Promise<boolean> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size !== expectedSize) return false
    const hash = createHash('sha256')
    let total = 0
    const stream = createReadStream(path)
    try {
      for await (const chunk of stream) {
        const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)
        total += bytes.byteLength
        if (total > expectedSize) {
          stream.destroy()
          return false
        }
        hash.update(bytes)
      }
    } finally {
      stream.destroy()
    }
    return total === expectedSize && hash.digest('hex') === expectedSha256
  } catch {
    return false
  }
}

interface ActiveLanDownload {
  tokenHash: string
  path: string
  filename: string
  size: number
  sha256: string
  versionName: string
  versionCode: number
  expiresAt: number
}

interface StagedLanDownload {
  manifest: AndroidReleaseManifest
  token: string
  expiresAt: number
}

export class AndroidApkService implements AndroidApkDownloadHandler {
  private readonly now: () => number
  private readonly randomBytesImpl: (size: number) => Buffer
  private readonly renameFileImpl: (source: string, destination: string) => Promise<void>
  private readonly renameRetryDelayMs: number
  private releaseCache: { manifest: AndroidReleaseManifest; source: string; checkedAt: number } | undefined
  private activeDownload: ActiveLanDownload | undefined
  private inFlightPrepare: Promise<StagedLanDownload> | undefined
  private disposed = false
  private readonly prepareControllers = new Set<AbortController>()

  constructor(private readonly options: AndroidApkServiceOptions) {
    this.now = options.now ?? Date.now
    this.randomBytesImpl = options.randomBytes ?? randomBytes
    this.renameFileImpl = options.renameFile ?? rename
    this.renameRetryDelayMs = options.renameRetryDelayMs ?? DEFAULT_RENAME_RETRY_DELAY_MS
  }

  private async withFetch<T>(run: (fetchImpl: AndroidFetch) => Promise<T>): Promise<T> {
    let client: Awaited<ReturnType<typeof resolveFetchClient>>
    try {
      client = await resolveFetchClient(this.options)
    } catch {
      throw networkError()
    }
    try {
      return await run(client.fetchImpl)
    } finally {
      await client.close()
    }
  }

  async getReleaseInfo(options: { force?: boolean; signal?: AbortSignal } = {}): Promise<AndroidReleaseLookup> {
    if (this.disposed || options.signal?.aborted) throw downloadCancelledError()
    const now = this.now()
    const cached = this.releaseCache
    if (!options.force && cached && now >= cached.checkedAt && now - cached.checkedAt < ANDROID_RELEASE_CACHE_TTL_MS) {
      return {
        status: 'available',
        manifest: cached.manifest,
        source: cached.source,
        checkedAt: cached.checkedAt,
        cached: true,
      }
    }
    const result = await this.withFetch((fetchImpl) =>
      withTimeout(
        this.options.timeoutMs ?? ANDROID_RELEASE_INFO_TIMEOUT_MS,
        (signal) => lookupAndroidRelease(fetchImpl, signal),
        options.signal,
      ),
    )
    if (this.disposed || options.signal?.aborted) throw downloadCancelledError()
    const checkedAt = this.now()
    if (result.status === 'not-published') {
      this.releaseCache = undefined
      return { status: 'not-published', checkedAt }
    }
    this.releaseCache = { manifest: result.manifest, source: result.source, checkedAt }
    return {
      status: 'available',
      manifest: result.manifest,
      source: result.source,
      checkedAt,
      cached: false,
    }
  }

  private async downloadApk(
    manifest: AndroidReleaseManifest,
    cacheRoot: string,
    cachePath: string,
    externalSignal?: AbortSignal,
  ): Promise<void> {
    try {
      await mkdir(cacheRoot, { recursive: true, mode: 0o700 })
    } catch {
      throw storageError()
    }
    const tempPath = join(
      cacheRoot,
      `.${androidApkFilename(manifest.versionName)}.${process.pid}.${this.randomBytesImpl(8).toString('hex')}.tmp`,
    )
    let handle: FileHandle | undefined
    let tempExists = false
    try {
      await runWithAbortTimeout(
        this.options.downloadTimeoutMs ?? ANDROID_APK_DOWNLOAD_TIMEOUT_MS,
        async (signal) => {
          await this.withFetch(async (fetchImpl) => {
            const response = await fetchWithPolicy(fetchImpl, manifest.apkUrl, {
              signal,
              headers: { accept: 'application/vnd.android.package-archive, */*;q=0.5', 'user-agent': 'dsh-carry' },
            })
            if (response.status !== 200) {
              await cancelBody(response)
              throw downloadFailedError(response.status)
            }
            const declaredHeader = response.headers.get('content-length')
            if (declaredHeader !== null && declaredHeader.trim() !== '') {
              const trimmed = declaredHeader.trim()
              if (!/^\d+$/.test(trimmed)) {
                await cancelBody(response)
                throw downloadFailedError()
              }
              const declared = Number(trimmed)
              if (!Number.isSafeInteger(declared)) {
                await cancelBody(response)
                throw downloadFailedError()
              }
              if (declared > ANDROID_APK_MAX_BYTES) {
                await cancelBody(response)
                throw tooLargeError()
              }
              if (declared !== manifest.size) {
                await cancelBody(response)
                throw sizeMismatchError()
              }
            }
            const body = response.body
            if (!body) throw downloadFailedError()
            try {
              handle = await open(tempPath, 'wx', 0o600)
              tempExists = true
            } catch {
              await cancelBody(response)
              throw storageError()
            }
            const hash = createHash('sha256')
            let total = 0
            const reader = body.getReader()
            try {
              while (true) {
                const { done, value } = await reader.read()
                if (done) break
                if (!value || value.byteLength === 0) continue
                total += value.byteLength
                if (total > ANDROID_APK_MAX_BYTES) {
                  await reader.cancel().catch(() => undefined)
                  throw tooLargeError()
                }
                if (total > manifest.size) {
                  await reader.cancel().catch(() => undefined)
                  throw sizeMismatchError()
                }
                hash.update(value)
                let offset = 0
                while (offset < value.byteLength) {
                  let bytesWritten = 0
                  try {
                    ;({ bytesWritten } = await handle.write(value, offset, value.byteLength - offset))
                  } catch {
                    throw storageError()
                  }
                  if (!bytesWritten) throw storageError()
                  offset += bytesWritten
                }
              }
            } finally {
              try {
                reader.releaseLock()
              } catch {
                /* already released */
              }
            }
            if (signal.aborted) throw timeoutError()
            if (total !== manifest.size) throw sizeMismatchError()
            if (hash.digest('hex') !== manifest.sha256) throw checksumMismatchError()
            await handle.sync().catch(() => undefined)
            try {
              await handle.close()
            } catch {
              throw storageError()
            }
            handle = undefined
            try {
              await renameWithRetry(tempPath, cachePath, this.renameFileImpl, this.renameRetryDelayMs, signal)
            } catch (failure) {
              if (failure instanceof AndroidApkError) throw failure
              if (signal.aborted) throw timeoutError()
              throw storageError()
            }
            tempExists = false
          })
        },
        externalSignal,
      )
    } catch (failure) {
      if (handle) {
        await handle.close().catch(() => undefined)
        handle = undefined
      }
      if (tempExists) await rm(tempPath, { force: true }).catch(() => undefined)
      const error = toAndroidError(failure)
      if (error.code === 'TOO_LARGE' || error.code === 'SIZE_MISMATCH' || error.code === 'CHECKSUM_MISMATCH') {
        this.releaseCache = undefined
      }
      throw error
    } finally {
      if (handle) await handle.close().catch(() => undefined)
      if (tempExists) await rm(tempPath, { force: true }).catch(() => undefined)
    }
  }

  private stageLanDownload(): Promise<StagedLanDownload> {
    if (this.inFlightPrepare) return this.inFlightPrepare
    const controller = new AbortController()
    this.prepareControllers.add(controller)
    const cancelled = () => this.disposed || controller.signal.aborted
    let run: Promise<StagedLanDownload> | undefined
    run = (async (): Promise<StagedLanDownload> => {
      try {
        if (cancelled()) throw downloadCancelledError()
        // A new prepare run invalidates the previous token immediately.
        this.activeDownload = undefined
        const lookup = await this.getReleaseInfo({ signal: controller.signal })
        if (cancelled()) throw downloadCancelledError()
        if (lookup.status === 'not-published') {
          throw new AndroidApkError(
            'NOT_PUBLISHED',
            '正式签名包尚未发布，请在 GitHub Releases 页面关注后续版本。',
            'No signed Android package has been published yet. Check the GitHub Releases page for future releases.',
          )
        }
        const manifest = lookup.manifest
        const cacheRoot = resolve(this.options.storageDir, 'android-cache')
        const filename = androidApkFilename(manifest.versionName)
        const cachePath = resolve(cacheRoot, filename)
        if (!cachePath.startsWith(`${cacheRoot}${sep}`)) throw storageError()
        let validCache = await verifyCachedApk(cachePath, manifest.size, manifest.sha256)
        if (cancelled()) throw downloadCancelledError()
        if (!validCache) {
          await this.downloadApk(manifest, cacheRoot, cachePath, controller.signal)
          if (cancelled()) throw downloadCancelledError()
          validCache = await verifyCachedApk(cachePath, manifest.size, manifest.sha256)
          if (cancelled()) throw downloadCancelledError()
          if (!validCache) {
            await rm(cachePath, { force: true }).catch(() => undefined)
            throw checksumMismatchError()
          }
        }
        const token = this.randomBytesImpl(32).toString('base64url')
        if (!TOKEN_PATTERN.test(token)) {
          throw new AndroidApkError(
            'STORAGE',
            '无法生成安全的下载令牌。',
            'Could not generate a secure download token.',
          )
        }
        const expiresAt = this.now() + ANDROID_LAN_TOKEN_TTL_MS
        if (cancelled()) throw downloadCancelledError()
        this.activeDownload = {
          tokenHash: hashToken(token),
          path: cachePath,
          filename,
          size: manifest.size,
          sha256: manifest.sha256,
          versionName: manifest.versionName,
          versionCode: manifest.versionCode,
          expiresAt,
        }
        return { manifest, token, expiresAt }
      } catch (failure) {
        if (cancelled()) throw downloadCancelledError()
        throw failure
      } finally {
        this.prepareControllers.delete(controller)
        if (this.inFlightPrepare === run) this.inFlightPrepare = undefined
      }
    })()
    this.inFlightPrepare = run
    return run
  }

  async prepareLanDownload(lanBaseUrl: string): Promise<AndroidLanDownloadInfo> {
    if (this.disposed) throw downloadCancelledError()
    // When no prepare is currently in flight, even an invalid LAN base invalidates the old token.
    if (!this.inFlightPrepare) this.activeDownload = undefined
    const base = normalizeLanBaseUrl(lanBaseUrl)
    const staged = await this.stageLanDownload()
    if (this.disposed) throw downloadCancelledError()
    return {
      ok: true,
      url: `${base}/rc/app-download/${staged.token}`,
      versionName: staged.manifest.versionName,
      versionCode: staged.manifest.versionCode,
      size: staged.manifest.size,
      sha256: staged.manifest.sha256,
      expiresAt: staged.expiresAt,
    }
  }

  /** Resolve a LAN capability token to its verified cache file; expired or unknown tokens return undefined. */
  resolveDownload(token: string): AndroidApkDownloadFile | undefined {
    const active = this.activeDownload
    if (!active) return undefined
    if (this.now() >= active.expiresAt) {
      this.activeDownload = undefined
      return undefined
    }
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return undefined
    const actual = Buffer.from(hashToken(token), 'hex')
    const expected = Buffer.from(active.tokenHash, 'hex')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return undefined
    return {
      path: active.path,
      size: active.size,
      sha256: active.sha256,
      versionName: active.versionName,
      filename: active.filename,
    }
  }

  dispose(): void {
    this.disposed = true
    for (const controller of this.prepareControllers) controller.abort(downloadCancelledError())
    this.prepareControllers.clear()
    this.activeDownload = undefined
    this.releaseCache = undefined
  }
}
