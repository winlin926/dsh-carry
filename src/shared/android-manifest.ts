// Also imported directly by the Node release tool. Keep this module dependency-free.
export const ANDROID_APP_PACKAGE_ID = 'com.winlin926.dshcarry'
export const ANDROID_APK_MAX_BYTES = 160 * 1024 * 1024
export const MAX_NOTES_CHARS = 20_000
export const ANDROID_UPDATE_ALLOWED_HOSTS = [
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'raw.githubusercontent.com',
  'cdn.jsdelivr.net',
] as const
const ALLOWED_HOST_SET = new Set<string>(ANDROID_UPDATE_ALLOWED_HOSTS)
export const VERSION_NAME_PATTERN = /^[0-9][0-9A-Za-z.+-]{0,63}$/
const SEMVER_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const APP_UA_PATTERN = /\bDshCarry\/([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/
const HEX64_PATTERN = /^[0-9a-fA-F]{64}$/
const PUBLISHED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/

export function parseAndroidAppVersion(userAgent: string | undefined): string | undefined {
  if (typeof userAgent !== 'string') return undefined
  return APP_UA_PATTERN.exec(userAgent)?.[1]
}

/** Returns true when `installed` is a valid semver strictly older than `target` (prerelease-aware). */
export function isOlderAppVersion(installed: string, target: string): boolean {
  const parse = (raw: string) => {
    const match = SEMVER_PATTERN.exec(raw.trim())
    if (!match) return null
    const pre = match[4] ? match[4].split('.') : null
    if (pre?.some((part) => !part)) return null
    return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre }
  }
  const a = parse(installed)
  const b = parse(target)
  if (!a || !b) return false
  if (a.major !== b.major) return a.major < b.major
  if (a.minor !== b.minor) return a.minor < b.minor
  if (a.patch !== b.patch) return a.patch < b.patch
  if (!a.pre && !b.pre) return false
  if (!a.pre) return false
  if (!b.pre) return true
  const count = Math.min(a.pre.length, b.pre.length)
  for (let i = 0; i < count; i++) {
    const l = a.pre[i]!
    const r = b.pre[i]!
    if (l === r) continue
    const lNum = /^\d+$/.test(l) ? Number(l) : null
    const rNum = /^\d+$/.test(r) ? Number(r) : null
    if (lNum !== null && rNum !== null) return lNum < rNum
    if (lNum !== null) return true
    if (rNum !== null) return false
    return l < r
  }
  return a.pre.length < b.pre.length
}

/** Signed Android release manifest published as `android-update.json` on GitHub Releases. */
export interface AndroidReleaseManifest {
  schemaVersion: 1
  packageId: typeof ANDROID_APP_PACKAGE_ID
  versionCode: number
  versionName: string
  minSdk: number
  apkUrl: string
  size: number
  sha256: string
  signerSha256: string
  publishedAt: string
  notes: { zh: string; en: string }
}

export class ManifestError extends Error {
  readonly zh?: string
  constructor(message: string, en?: string) {
    super(en ?? message)
    if (en) this.zh = message
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function allowedUpdateUrl(rawUrl: string, base?: string): URL | undefined {
  if (rawUrl.length > 4096 || /[\s\\\x00-\x1f\x7f-\x9f]/.test(rawUrl)) return undefined
  if (!base && !/^https:\/\/[a-z0-9.-]+(?::443)?(?:[/?#]|$)/.test(rawUrl)) return undefined
  let url: URL
  try {
    url = base ? new URL(rawUrl, base) : new URL(rawUrl)
  } catch {
    return undefined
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
    return undefined
  }
  return url
}

function requireReleaseNote(value: unknown, field: 'zh' | 'en'): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_NOTES_CHARS) {
    throw new ManifestError(
      `更新清单的 notes.${field} 不能为空或超过 20000 个字符。`,
      `The manifest requires 1–20,000 characters in notes.${field}.`,
    )
  }
  return value.trim()
}

/** Strictly validate an `android-update.json` document before trusting any field. */
export function readAndroidManifest(value: unknown): AndroidReleaseManifest {
  if (!isRecord(value)) throw new ManifestError('manifest')
  if (value.schemaVersion !== 1) throw new ManifestError('manifest')
  if (value.packageId !== ANDROID_APP_PACKAGE_ID) throw new ManifestError('manifest')
  const versionCode = value.versionCode
  if (
    typeof versionCode !== 'number' ||
    !Number.isSafeInteger(versionCode) ||
    versionCode <= 0 ||
    versionCode > 2_147_483_647
  )
    throw new ManifestError(
      '更新清单的 versionCode 必须是正的 32 位整数。',
      'The manifest requires a positive 32-bit versionCode.',
    )
  const versionName = value.versionName
  if (typeof versionName !== 'string' || !VERSION_NAME_PATTERN.test(versionName))
    throw new ManifestError(
      '更新清单的版本名应以数字开头，最长 64 个字符，只能包含字母、数字和 . + -。',
      'The manifest versionName must start with a digit and contain up to 64 letters, digits or . + - characters.',
    )
  const minSdk = value.minSdk
  if (typeof minSdk !== 'number' || !Number.isSafeInteger(minSdk) || minSdk < 26 || minSdk > 100)
    throw new ManifestError(
      '更新清单缺少 minSdk 或超出范围（26–100），请等待新版。',
      'The update manifest requires minSdk between 26 and 100. Wait for a corrected release.',
    )
  if (typeof value.apkUrl !== 'string') throw new ManifestError('manifest')
  const apkUrl = allowedUpdateUrl(value.apkUrl)?.href
  if (!apkUrl) throw new ManifestError('apkUrl')
  const size = value.size
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0 || size > ANDROID_APK_MAX_BYTES)
    throw new ManifestError('manifest')
  if (typeof value.sha256 !== 'string' || !HEX64_PATTERN.test(value.sha256)) throw new ManifestError('manifest')
  if (typeof value.signerSha256 !== 'string' || !HEX64_PATTERN.test(value.signerSha256))
    throw new ManifestError('manifest')
  const publishedAt = value.publishedAt
  if (
    typeof publishedAt !== 'string' ||
    !PUBLISHED_AT_PATTERN.test(publishedAt) ||
    !Number.isFinite(Date.parse(publishedAt)) ||
    new Date(`${publishedAt.slice(0, 10)}T00:00:00Z`).toISOString().slice(0, 10) !== publishedAt.slice(0, 10)
  )
    throw new ManifestError('manifest')
  if (!isRecord(value.notes))
    throw new ManifestError('更新清单缺少中英文说明。', 'The manifest requires both Chinese and English release notes.')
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
