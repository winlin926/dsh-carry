import * as React from 'react'
import type { Status } from '../model.js'
import {
  LOCAL_NOTIFY_KEY,
  PUSH_ENABLED_KEY,
  PUSH_WORKER_TIMEOUT_MS,
  PWA_SW_PATH,
  arrayBufferToBase64Url,
  cleanupLocalPushSubscription,
  readStorage,
  urlBase64ToUint8Array,
  waitForPushRegistration,
  writeStorage,
} from './mobile-control-helpers.js'

type TextFn = (zh: string, en: string) => string

export interface UseMobilePushParams {
  push: Status['push']
  known?: boolean
  disabled: boolean
  secureContext: boolean
  act: (action: string, fields?: Record<string, unknown>) => Promise<boolean>
  text: TextFn
}

export function useMobilePush({ push, known = true, disabled, secureContext, act, text }: UseMobilePushParams) {
  const [pushBusy, setPushBusy] = React.useState(false)
  const [pushError, setPushError] = React.useState('')
  const [pushGuide, setPushGuide] = React.useState<'ask' | 'blocked' | null>(null)
  const [localNotifyOn, setLocalNotifyOn] = React.useState(() => readStorage(LOCAL_NOTIFY_KEY) === '1')
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const webPushApiAvailable =
    secureContext &&
    typeof globalThis.navigator !== 'undefined' &&
    'serviceWorker' in globalThis.navigator &&
    typeof globalThis.window !== 'undefined' &&
    'PushManager' in globalThis.window &&
    typeof globalThis.Notification !== 'undefined'

  const pushEnabled = Boolean(push?.subscription?.enabled)
  const effectivePushOn = pushEnabled || localNotifyOn
  const approvalsEnabled = push?.subscription?.approvals ?? true
  const taskCompleteEnabled = push?.subscription?.taskComplete ?? true

  // Sync push-enabled flag so boot/entry.ts knows whether to run lightweight foreground heartbeats.
  React.useEffect(() => {
    const flag = pushEnabled ? '1' : '0'
    if (!known || readStorage(PUSH_ENABLED_KEY) === flag) return
    writeStorage(PUSH_ENABLED_KEY, flag)
    try {
      globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
    } catch {
      /* optional */
    }
  }, [known, pushEnabled])

  const subscribePush = async () => {
    if (pushBusy || disabled) return
    setPushError('')
    const vapidKey = push?.vapidPublicKey
    if (!webPushApiAvailable) {
      setPushGuide(null)
      setPushError(
        text('当前浏览器环境不支持 Web Push 通知。', 'Web Push notifications are not supported in this browser.'),
      )
      return
    }
    if (!vapidKey) {
      setPushGuide(null)
      setPushError(
        text('电脑端尚未提供推送公钥，请稍后重试或升级插件。', 'Push public key unavailable from the computer.'),
      )
      return
    }
    setPushBusy(true)
    try {
      // Request permission BEFORE awaiting serviceWorker registration so mobile browsers preserve the user gesture.
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (!mountedRef.current) return
      if (permission !== 'granted') {
        if (permission === 'denied') {
          setPushGuide('blocked')
        } else {
          setPushGuide(null)
          setPushError(
            text(
              '未开启通知权限，可稍后再次开启。',
              'Notifications were not enabled. You can turn them on again later.',
            ),
          )
        }
        return
      }
      setPushGuide(null)

      const registration = await navigator.serviceWorker.register(PWA_SW_PATH, { scope: '/' })
      const reg = await waitForPushRegistration(
        registration,
        PUSH_WORKER_TIMEOUT_MS,
        text('推送服务启动超时，请稍后重试。', 'Push service did not start in time. Please try again.'),
      )
      if (!mountedRef.current) return
      let sub: PushSubscription | null = null
      try {
        sub = await reg.pushManager.getSubscription()
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidKey),
          })
        }
      } catch (subErr) {
        if (!mountedRef.current) return
        const rawMsg = subErr instanceof Error ? subErr.message : ''
        const fcmUnavailable =
          /push service|Registration failed|AbortError/i.test(rawMsg) ||
          (subErr instanceof Error && subErr.name === 'AbortError')
        if (!fcmUnavailable) throw subErr
        // Android in Mainland China often cannot reach Google FCM for PushManager.subscribe();
        // fall back seamlessly to direct ServiceWorker local notifications without requiring Google Play/FCM.
        setLocalNotifyOn(true)
        writeStorage(LOCAL_NOTIFY_KEY, '1')
        globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
        void reg
          .showNotification?.(text('DSH 手机通知已开启', 'DSH notifications enabled'), {
            body: text(
              '保持浏览器在后台运行，有审批或任务完成时会发送系统提醒',
              'Keep the browser running in background to receive approval and task alerts',
            ),
            tag: 'dsh-notify-ready',
            icon: '/rc/icon-512.png',
            badge: '/rc/notification-badge.png',
          })
          ?.catch(() => {})
        return
      }
      if (!mountedRef.current) return
      const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'))
      const auth = arrayBufferToBase64Url(sub.getKey('auth'))
      if (!sub.endpoint || !p256dh || !auth) {
        setPushError(text('浏览器未返回完整的推送凭证，请重试。', 'Incomplete push subscription keys from browser.'))
        return
      }
      const ok = await act('pushSubscribe', {
        subscription: {
          endpoint: sub.endpoint,
          keys: { p256dh, auth },
          approvals: true,
          taskComplete: true,
        },
      })
      if (!mountedRef.current) return
      if (ok) {
        setLocalNotifyOn(false)
        writeStorage(LOCAL_NOTIFY_KEY, '0')
        writeStorage(PUSH_ENABLED_KEY, '1')
        globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
      }
    } catch (failure) {
      if (!mountedRef.current) return
      setPushGuide(null)
      setPushError(
        failure instanceof Error
          ? failure.message
          : text('开启推送通知失败，请重试。', 'Failed to enable push notifications.'),
      )
    } finally {
      if (mountedRef.current) setPushBusy(false)
    }
  }

  const handleTogglePush = async (next: boolean) => {
    if (pushBusy || disabled) return
    setPushError('')
    if (!next) {
      setPushGuide(null)
      if (!pushEnabled) {
        setLocalNotifyOn(false)
        writeStorage(LOCAL_NOTIFY_KEY, '0')
        globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
        return
      }
      setPushBusy(true)
      try {
        const ok = await act('pushUnsubscribe')
        if (!mountedRef.current) return
        if (!ok) {
          setPushError(text('关闭推送通知失败，请重试。', 'Failed to disable push notifications. Please try again.'))
          return
        }
        setLocalNotifyOn(false)
        writeStorage(LOCAL_NOTIFY_KEY, '0')
        writeStorage(PUSH_ENABLED_KEY, '0')
        globalThis.window?.dispatchEvent?.(new Event('dsh-rc-push-change'))
        void cleanupLocalPushSubscription()
      } catch (failure) {
        if (!mountedRef.current) return
        setPushError(
          failure instanceof Error
            ? failure.message
            : text('关闭推送通知失败，请重试。', 'Failed to disable push notifications.'),
        )
      } finally {
        if (mountedRef.current) setPushBusy(false)
      }
      return
    }

    if (!webPushApiAvailable) {
      setPushError(
        text('当前浏览器环境不支持 Web Push 通知。', 'Web Push notifications are not supported in this browser.'),
      )
      return
    }
    const perm = Notification.permission
    if (perm === 'granted') {
      await subscribePush()
    } else if (perm === 'denied') {
      setPushGuide('blocked')
    } else {
      setPushGuide('ask')
    }
  }

  const handleTogglePushPref = (field: 'approvals' | 'taskComplete', next: boolean) => {
    if (disabled || pushBusy) return
    void act('pushPreferences', {
      approvals: field === 'approvals' ? next : approvalsEnabled,
      taskComplete: field === 'taskComplete' ? next : taskCompleteEnabled,
    })
  }

  return {
    pushBusy,
    pushError,
    pushGuide,
    setPushGuide,
    localNotifyOn,
    webPushApiAvailable,
    pushEnabled,
    effectivePushOn,
    approvalsEnabled,
    taskCompleteEnabled,
    subscribePush,
    handleTogglePush,
    handleTogglePushPref,
  }
}
