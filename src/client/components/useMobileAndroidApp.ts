import * as React from 'react'
import type { ClientLocale, Status } from '../model.js'
import type {
  AndroidAppInfoResult,
  AndroidLanDownloadInfo,
  AndroidReleaseManifest,
} from '../../shared/manage-contract.js'
import type { DshCarryNativeBridge } from '../../shared/native-bridge.js'
import { requestAndroidManage } from './AndroidAppDialog.js'
import {
  ANDROID_APP_DISMISSED_KEY,
  ANDROID_UPDATE_DISMISSED_PREFIX,
  isAndroidBrowser,
  isOlderAppVersion,
  isWeChatBrowser,
  parseNativeBackgroundNotifyState,
  readStorage,
  resolveSameOriginAndroidDownload,
  subscribeBackgroundNotifyRefresh,
  triggerAndroidApkDownload,
  writeStorage,
  type BackgroundNotifyRefreshTarget,
  type NativeBackgroundNotifyState,
  type NativeBackgroundNotifyUi,
} from './mobile-control-helpers.js'

type TextFn = (zh: string, en: string) => string

export interface UseMobileAndroidAppParams {
  nativeBridge: DshCarryNativeBridge | null
  entry: Status['entry']
  locale?: ClientLocale
  text: TextFn
}

export function useMobileAndroidApp({ nativeBridge, entry, locale, text }: UseMobileAndroidAppParams) {
  const nativeBackgroundNotify = typeof nativeBridge?.setBackgroundNotifyEnabled === 'function'
  const backgroundNotifyReadError = text(
    '无法读取后台通知状态，请稍后重试。',
    'Could not read background alert status. Please try again.',
  )

  const readNativeBackgroundNotify = React.useCallback((): NativeBackgroundNotifyUi => {
    if (!nativeBackgroundNotify) return { supported: false, enabled: false, permissionGranted: false, error: '' }
    try {
      const parsed = parseNativeBackgroundNotifyState(nativeBridge?.getBackgroundNotifyState?.())
      if (parsed) return { supported: true, ...parsed, error: '' }
    } catch {
      /* fall through to the safe fallback below */
    }
    return { supported: true, enabled: false, permissionGranted: false, error: backgroundNotifyReadError }
  }, [backgroundNotifyReadError, nativeBackgroundNotify, nativeBridge])

  const [backgroundNotify, setBackgroundNotify] = React.useState<NativeBackgroundNotifyUi>(readNativeBackgroundNotify)
  const [backgroundNotifyBusy, setBackgroundNotifyBusy] = React.useState(false)

  const refreshBackgroundNotify = React.useCallback(() => {
    if (!nativeBackgroundNotify) return
    try {
      const parsed = parseNativeBackgroundNotifyState(nativeBridge?.getBackgroundNotifyState?.())
      if (parsed) {
        setBackgroundNotify({ supported: true, ...parsed, error: '' })
        return
      }
    } catch {
      /* fall through to the error notice below */
    }
    setBackgroundNotify((previous) => ({ ...previous, supported: true, error: backgroundNotifyReadError }))
  }, [backgroundNotifyReadError, nativeBackgroundNotify, nativeBridge])

  React.useEffect(() => {
    if (!nativeBackgroundNotify) return
    refreshBackgroundNotify()
    return subscribeBackgroundNotifyRefresh(
      globalThis.window as unknown as BackgroundNotifyRefreshTarget | undefined,
      globalThis.document as unknown as BackgroundNotifyRefreshTarget | undefined,
      refreshBackgroundNotify,
    )
  }, [nativeBackgroundNotify, refreshBackgroundNotify])

  const handleToggleBackgroundNotify = (nextEnabled: boolean) => {
    const setter = nativeBridge?.setBackgroundNotifyEnabled
    if (!nativeBackgroundNotify || typeof setter !== 'function') return
    setBackgroundNotifyBusy(true)
    let accepted = false
    try {
      accepted = setter.call(nativeBridge, nextEnabled) === true
    } catch {
      accepted = false
    }
    let refreshed: NativeBackgroundNotifyState | null = null
    try {
      refreshed = parseNativeBackgroundNotifyState(nativeBridge?.getBackgroundNotifyState?.())
    } catch {
      refreshed = null
    }
    if (accepted) {
      setBackgroundNotify((previous) => ({
        supported: true,
        enabled: refreshed ? refreshed.enabled : nextEnabled,
        targetName: refreshed?.targetName ?? previous.targetName,
        permissionGranted: refreshed ? refreshed.permissionGranted : previous.permissionGranted,
        error: refreshed ? '' : backgroundNotifyReadError,
      }))
    } else {
      setBackgroundNotify((previous) => ({
        supported: true,
        enabled: nextEnabled ? false : previous.enabled,
        targetName: refreshed?.targetName ?? previous.targetName,
        permissionGranted: refreshed ? refreshed.permissionGranted : previous.permissionGranted,
        error: nextEnabled
          ? text(
              '无法开启后台消息通知，请检查系统通知权限后重试。',
              'Could not enable background alerts. Check notification permission and try again.',
            )
          : text('关闭后台消息通知失败，请重试。', 'Could not disable background alerts. Please try again.'),
      }))
    }
    setBackgroundNotifyBusy(false)
  }

  const userAgent = globalThis.navigator?.userAgent ?? ''
  const androidBrowser = isAndroidBrowser(userAgent)
  const weChatBrowser = isWeChatBrowser(userAgent)
  const [androidAppDismissed, setAndroidAppDismissed] = React.useState(
    () => readStorage(ANDROID_APP_DISMISSED_KEY) === '1',
  )
  const [androidAppInfo, setAndroidAppInfo] = React.useState<{
    manifest: AndroidReleaseManifest
    lanAvailable: boolean
  } | null>(null)
  const [androidAppBusy, setAndroidAppBusy] = React.useState(false)
  const [androidAppNotice, setAndroidAppNotice] = React.useState<{
    tone: 'warn' | 'danger'
    text: string
  } | null>(null)
  const [androidAppFallback, setAndroidAppFallback] = React.useState(false)
  const androidDownloadSession = React.useRef(0)
  const isNativeAndroid = nativeBridge?.getPlatform?.() === 'android'
  const installedAppVersion = isNativeAndroid ? (nativeBridge?.getAppVersion?.()?.trim() ?? '') : ''
  const androidAppEligible = androidBrowser && !nativeBridge && !androidAppDismissed
  const androidUpdateEligible = isNativeAndroid && installedAppVersion.length > 0
  const shouldFetchAndroidAppInfo = androidAppEligible || androidUpdateEligible

  React.useEffect(() => {
    androidDownloadSession.current += 1
    setAndroidAppBusy(false)
    setAndroidAppFallback(false)
    if (!shouldFetchAndroidAppInfo) {
      setAndroidAppInfo(null)
      setAndroidAppNotice(null)
      return
    }
    let cancelled = false
    setAndroidAppInfo(null)
    setAndroidAppNotice(null)
    // On-demand only: fetch the release manifest when an Android browser or native Android control center mounts.
    void requestAndroidManage<AndroidAppInfoResult>('androidAppInfo', locale)
      .then((result) => {
        if (cancelled) return
        if (result.ok && result.status === 'available') {
          if (androidUpdateEligible) {
            const latest = result.manifest.versionName
            const dismissed = readStorage(ANDROID_UPDATE_DISMISSED_PREFIX + latest) === '1'
            if (dismissed || !isOlderAppVersion(installedAppVersion, latest)) {
              setAndroidAppInfo(null)
              return
            }
          }
          setAndroidAppInfo({ manifest: result.manifest, lanAvailable: result.lan?.available === true })
        } else {
          setAndroidAppInfo(null)
        }
      })
      .catch(() => {
        if (!cancelled) setAndroidAppInfo(null)
      })
    return () => {
      cancelled = true
      androidDownloadSession.current += 1
    }
  }, [shouldFetchAndroidAppInfo, androidUpdateEligible, installedAppVersion, locale])

  const handleDismissAndroidApp = () => {
    androidDownloadSession.current += 1
    if (isNativeAndroid && androidAppInfo) {
      writeStorage(ANDROID_UPDATE_DISMISSED_PREFIX + androidAppInfo.manifest.versionName, '1')
    } else {
      writeStorage(ANDROID_APP_DISMISSED_KEY, '1')
      setAndroidAppDismissed(true)
    }
    setAndroidAppInfo(null)
    setAndroidAppNotice(null)
    setAndroidAppFallback(false)
    setAndroidAppBusy(false)
  }

  const handleGithubAndroidDownload = () => {
    const info = androidAppInfo
    if (!info) return
    setAndroidAppNotice(null)
    setAndroidAppFallback(false)
    if (!triggerAndroidApkDownload(info.manifest.apkUrl)) {
      setAndroidAppNotice({
        tone: 'danger',
        text: text('无法打开下载链接，请稍后重试。', 'Could not open the download link. Please try again.'),
      })
    }
  }

  const handleDownloadAndroidApp = async () => {
    const info = androidAppInfo
    if (!info || androidAppBusy) return
    const session = androidDownloadSession.current
    setAndroidAppNotice(null)
    setAndroidAppFallback(false)
    if (isNativeAndroid && typeof nativeBridge?.openAppUpdate === 'function') {
      try {
        if (nativeBridge.openAppUpdate() === true) return
      } catch {
        /* fall through to legacy browser/LAN download */
      }
    }
    if (weChatBrowser) {
      setAndroidAppNotice({
        tone: 'warn',
        text: text(
          '微信内无法直接下载安装包，请点右上角 ··· 在浏览器中打开',
          'WeChat cannot download APK files directly. Tap ··· in the top-right corner and choose Open in browser.',
        ),
      })
      return
    }
    if (entry === 'lan' && info.lanAvailable) {
      setAndroidAppBusy(true)
      try {
        const prepared = await requestAndroidManage<AndroidLanDownloadInfo>('androidAppPrepareLan', locale)
        if (session !== androidDownloadSession.current) return
        if (prepared?.ok !== true || typeof prepared.url !== 'string') {
          throw new Error(text('准备局域网下载失败，请重试。', 'Could not prepare the LAN download. Please try again.'))
        }
        const sameOrigin = resolveSameOriginAndroidDownload(prepared.url)
        if (!sameOrigin) {
          throw new Error(
            text(
              '局域网下载地址无效，请改用 GitHub 直连。',
              'The LAN download address is invalid. Use the GitHub download instead.',
            ),
          )
        }
        if (!triggerAndroidApkDownload(sameOrigin)) {
          throw new Error(text('无法开始下载，请稍后重试。', 'Could not start the download. Please try again.'))
        }
      } catch (failure) {
        if (session !== androidDownloadSession.current) return
        setAndroidAppNotice({
          tone: 'danger',
          text:
            failure instanceof Error
              ? failure.message
              : text('准备局域网下载失败，请重试。', 'Could not prepare the LAN download. Please try again.'),
        })
        setAndroidAppFallback(true)
      } finally {
        if (session === androidDownloadSession.current) setAndroidAppBusy(false)
      }
      return
    }
    if (!triggerAndroidApkDownload(info.manifest.apkUrl)) {
      setAndroidAppNotice({
        tone: 'danger',
        text: text('无法打开下载链接，请稍后重试。', 'Could not open the download link. Please try again.'),
      })
    }
  }

  return {
    backgroundNotify,
    backgroundNotifyBusy,
    handleToggleBackgroundNotify,
    androidAppInfo,
    androidAppUpdateAvailable: isNativeAndroid && androidAppInfo !== null,
    installedAppVersion,
    androidAppBusy,
    androidAppNotice,
    androidAppFallback,
    handleDismissAndroidApp,
    handleGithubAndroidDownload,
    handleDownloadAndroidApp,
  }
}
