import {
  ANDROID_APP_RELEASES_URL,
  LocalizedManageError,
  type AndroidAppErrorCode,
  type AndroidAppInfoResult,
  type AndroidLanAvailability,
  type AndroidLanDownloadInfo,
  type ManageErrorCode,
} from '../shared/manage-contract.js'
import { AndroidApkError, type AndroidApkService, normalizeLanBaseUrl } from './android-apk.js'

export function androidManageErrorCode(code: AndroidAppErrorCode): ManageErrorCode {
  switch (code) {
    case 'NOT_PUBLISHED':
      return 'ANDROID_NOT_PUBLISHED'
    case 'LAN_UNAVAILABLE':
      return 'ANDROID_LAN_UNAVAILABLE'
    case 'TOO_LARGE':
    case 'SIZE_MISMATCH':
    case 'CHECKSUM_MISMATCH':
      return 'ANDROID_INTEGRITY_FAILED'
    case 'INVALID_MANIFEST':
    case 'URL_NOT_ALLOWED':
      return 'ANDROID_UPDATE_UNAVAILABLE'
    default:
      return 'ANDROID_DOWNLOAD_FAILED'
  }
}

export function resolveAndroidLanBase(
  gatewayActive: boolean,
  lanUrls: () => string[],
  preferredBase?: string,
): string | undefined {
  if (!gatewayActive) return undefined
  const bases = lanUrls()
  if (preferredBase) {
    try {
      const normalized = normalizeLanBaseUrl(preferredBase)
      if (bases.includes(normalized)) return normalized
    } catch {
      /* fall back to the Host's preferred LAN address */
    }
  }
  for (const base of bases) {
    try {
      return normalizeLanBaseUrl(base)
    } catch {
      /* try the next LAN address */
    }
  }
  return undefined
}

export function androidLanAvailability(gatewayActive: boolean, lanUrls: () => string[]): AndroidLanAvailability {
  if (resolveAndroidLanBase(gatewayActive, lanUrls)) return { available: true }
  return {
    available: false,
    reason: {
      zh: '远程网关未开启，或当前没有手机可访问的局域网地址。请先开启远程连接并确认电脑已连接局域网。',
      en: 'Remote gateway is off or this computer has no LAN address reachable from your phone. Turn on Remote Control and connect to a LAN first.',
    },
  }
}

/** On-demand lookup only: never called at startup or during status polling. */
export async function getAndroidAppInfo(
  androidApk: AndroidApkService,
  gatewayActive: boolean,
  lanUrls: () => string[],
  lanDirect = true,
): Promise<AndroidAppInfoResult> {
  const lan: AndroidLanAvailability = lanDirect
    ? androidLanAvailability(gatewayActive, lanUrls)
    : {
        available: false,
        reason: {
          zh: '当前通过公网、自建服务器或代理访问，请使用 GitHub 直连下载 Android App。',
          en: 'This session uses a public, relay, or proxied route. Download the Android app directly from GitHub instead.',
        },
      }
  try {
    const result = await androidApk.getReleaseInfo()
    if (result.status === 'not-published') {
      return {
        ok: true,
        status: 'not-published',
        releasesUrl: ANDROID_APP_RELEASES_URL,
        lan,
        checkedAt: result.checkedAt,
      }
    }
    return {
      ok: true,
      status: 'available',
      manifest: result.manifest,
      releasesUrl: ANDROID_APP_RELEASES_URL,
      lan,
      checkedAt: result.checkedAt,
      cached: result.cached,
    }
  } catch (failure) {
    const error =
      failure instanceof AndroidApkError
        ? failure
        : new AndroidApkError(
            'NETWORK',
            '获取 Android App 信息失败，请稍后重试。',
            'Could not load Android App information. Please try again.',
          )
    return {
      ok: false,
      status: 'error',
      code: error.code,
      error: error.localized.zh,
      localized: error.localized,
      releasesUrl: ANDROID_APP_RELEASES_URL,
      lan,
    }
  }
}

export async function prepareAndroidAppLan(
  androidApk: AndroidApkService,
  gatewayActive: boolean,
  lanUrls: () => string[],
  preferredBase?: string,
): Promise<AndroidLanDownloadInfo> {
  const base = resolveAndroidLanBase(gatewayActive, lanUrls, preferredBase)
  if (!base) {
    throw new LocalizedManageError(
      'ANDROID_LAN_UNAVAILABLE',
      '请先开启远程连接，并确认电脑有手机可访问的局域网地址，再使用局域网中转下载。',
      'Turn on Remote Control and make sure this computer has a LAN address reachable from your phone before using LAN relay download.',
      409,
    )
  }
  try {
    return await androidApk.prepareLanDownload(base)
  } catch (failure) {
    if (failure instanceof LocalizedManageError) throw failure
    if (failure instanceof AndroidApkError) {
      const code = failure.code
      const status =
        code === 'NOT_PUBLISHED' || code === 'LAN_UNAVAILABLE'
          ? 409
          : code === 'CHECKSUM_MISMATCH' || code === 'SIZE_MISMATCH' || code === 'TOO_LARGE'
            ? 422
            : 502
      throw new LocalizedManageError(androidManageErrorCode(code), failure.localized.zh, failure.localized.en, status)
    }
    throw new LocalizedManageError(
      'ANDROID_DOWNLOAD_FAILED',
      '准备局域网下载失败，请稍后重试。',
      'Could not prepare the LAN download. Please try again.',
      502,
    )
  }
}
