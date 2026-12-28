import * as React from 'react'
import type { ClientLocale, Status } from '../model.js'
import type { RemoteRuntime } from '../../remote-runtime.js'
import type { AndroidAppInfoResult, AndroidLanDownloadInfo } from '../../shared/manage-contract.js'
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
  triggerAndroidApkDownload,
  writeStorage,
  type NativeBackgroundNotifyState,
  type NativeBackgroundNotifyUi,
} from './mobile-control-helpers.js'

type TextFn = (zh: string, en: string) => string

export interface UseMobileAndroidAppParams {
  runtime?: RemoteRuntime
  nativeBridge: DshCarryNativeBridge | null
  entry: Status['entry']
  locale?: ClientLocale
  text: TextFn
}

const manifests = new WeakMap<RemoteRuntime, { expires: number; info: Promise<AndroidAppInfoResult> }>()

function appInfo(runtime?: RemoteRuntime, locale?: ClientLocale) {
  const cached = runtime && manifests.get(runtime)
  if (cached && cached.expires > Date.now()) return cached.info
  const info = requestAndroidManage<AndroidAppInfoResult>('androidAppInfo', locale)
  if (runtime) {
    manifests.set(runtime, { expires: Date.now() + 10 * 60_000, info })
    const forget = () => manifests.delete(runtime)
    void info.then((result) => {
      if (!result.ok) forget()
    }, forget)
  }
  return info
}

export function useMobileAndroidApp({ nativeBridge, runtime, entry, locale, text }: UseMobileAndroidAppParams) {
  const nativeBackgroundNotify = typeof nativeBridge?.setBackgroundNotifyEnabled === 'function'
  const backgroundNotifyReadError = text(
    '无法读取后台通知状态，请稍后重试。',
    'Could not read background alert status. Please try again.',
  )

  const readNativeBackgroundNotify = React.useCallback((): NativeBackgroundNotifyState | null => {
    try {
      return parseNativeBackgroundNotifyState(nativeBridge?.getBackgroundNotifyState?.())
    } catch {
      return null
    }
  }, [nativeBridge])
  const [backgroundNotify, setBackgroundNotify] = React.useState<NativeBackgroundNotifyUi>(() => ({
    ...(readNativeBackgroundNotify() ?? { enabled: false, permissionGranted: false }),
    error: '',
  }))
  React.useEffect(() => {
    if (!nativeBackgroundNotify) return
    const refresh = () => {
      const state = readNativeBackgroundNotify()
      setBackgroundNotify((previous) =>
        state ? { ...state, error: '' } : { ...previous, pending: undefined, error: backgroundNotifyReadError },
      )
    }
    const onVisibility = () => {
      if (!document.hidden) refresh()
    }
    refresh()
    window.addEventListener('dsh-rc-native-state', refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('dsh-rc-native-state', refresh)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [nativeBackgroundNotify, readNativeBackgroundNotify, backgroundNotifyReadError])

  const handleToggleBackgroundNotify = (nextEnabled: boolean) => {
    let accepted = false
    try {
      accepted = nativeBridge?.setBackgroundNotifyEnabled?.(nextEnabled) === true
    } catch {
      // Show the same error as a rejected request.
    }
    if (!accepted) {
      const error = nextEnabled
        ? text(
            '无法开启后台消息通知，请检查系统通知权限后重试。',
            'Could not enable background alerts. Check notification permission and try again.',
          )
        : text('关闭后台消息通知失败，请重试。', 'Could not disable background alerts. Please try again.')
      setBackgroundNotify((previous) => ({ ...previous, error }))
      return
    }
    // Gecko acknowledges dispatch first. Its cached state changes on dsh-rc-native-state.
    const state = readNativeBackgroundNotify()
    setBackgroundNotify((previous) => ({
      ...(state ?? previous),
      pending: state && state.enabled !== nextEnabled ? nextEnabled : undefined,
      error: state ? '' : backgroundNotifyReadError,
    }))
  }

  const userAgent = globalThis.navigator?.userAgent ?? ''
  const androidBrowser = isAndroidBrowser(userAgent)
  const weChatBrowser = isWeChatBrowser(userAgent)
  const [androidAppDismissed, setAndroidAppDismissed] = React.useState(
    () => readStorage(ANDROID_APP_DISMISSED_KEY) === '1',
  )
  const [androidAppInfo, setAndroidAppInfo] = React.useState<{
    versionName: string
    apkUrl?: string
    lanAvailable: boolean
  } | null>(null)
  const [androidAppBusy, setAndroidAppBusy] = React.useState(false)
  const [androidAppNotice, setAndroidAppNotice] = React.useState<{
    tone: 'warn' | 'danger'
    text: string
  } | null>(null)
  const [androidAppFallback, setAndroidAppFallback] = React.useState(false)
  const androidDownloadSession = React.useRef(0)
  const isNativeAndroid = nativeBridge?.getPlatform() === 'android'
  const installedAppVersion = isNativeAndroid ? nativeBridge.getAppVersion().trim() : ''
  const androidAppEligible = androidBrowser && !nativeBridge && !androidAppDismissed
  const androidUpdateEligible = isNativeAndroid && installedAppVersion.length > 0
  const nativeVersion = isNativeAndroid ? nativeBridge.getAvailableAppVersion?.() : undefined

  React.useEffect(() => {
    androidDownloadSession.current += 1
    setAndroidAppBusy(false)
    setAndroidAppFallback(false)
    setAndroidAppInfo(null)
    setAndroidAppNotice(null)
    if (!androidAppEligible && !androidUpdateEligible) return
    const offer = (versionName: string, lanAvailable: boolean, apkUrl?: string) => {
      if (
        androidUpdateEligible &&
        (readStorage(ANDROID_UPDATE_DISMISSED_PREFIX + versionName) === '1' ||
          !isOlderAppVersion(installedAppVersion, versionName))
      )
        return
      setAndroidAppInfo({ versionName, lanAvailable, apkUrl })
    }
    if (nativeVersion !== undefined) {
      if (nativeVersion) offer(nativeVersion, false)
      return
    }
    let cancelled = false
    void appInfo(runtime, locale).then(
      (result) => {
        if (!cancelled && result.ok && result.status === 'available') {
          offer(result.manifest.versionName, result.lan?.available === true, result.manifest.apkUrl)
        }
      },
      () => {},
    )
    return () => {
      cancelled = true
      androidDownloadSession.current += 1
    }
  }, [runtime, nativeVersion, androidAppEligible, androidUpdateEligible, installedAppVersion, locale])

  const handleDismissAndroidApp = () => {
    androidDownloadSession.current += 1
    if (isNativeAndroid && androidAppInfo) {
      writeStorage(ANDROID_UPDATE_DISMISSED_PREFIX + androidAppInfo.versionName, '1')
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
    if (!info?.apkUrl) return
    setAndroidAppNotice(null)
    setAndroidAppFallback(false)
    if (!triggerAndroidApkDownload(info.apkUrl)) {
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
    if (!info.apkUrl) {
      setAndroidAppNotice({
        tone: 'danger',
        text: text('无法打开更新，请在「设置」中重试。', 'Could not open the update. Try again in Settings.'),
      })
      return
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
    handleGithubAndroidDownload()
  }

  return {
    backgroundNotify: { ...backgroundNotify, supported: nativeBackgroundNotify },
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
