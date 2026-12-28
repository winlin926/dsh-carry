import { checkPreviewAccess } from './preview-access.js'
import { openRemoteFile } from '../boot-file.js'
import type { remoteDirect } from '../boot-direct.js'
import { localFilePath } from '../local-file.js'
import { getNativeBridge } from '../shared/native-bridge.js'
import type { SayFn } from './types.js'

export function showNotice(message: string): void {
  const existing = document.getElementById('dsh-rc-notice')
  if (existing) existing.remove()
  const toast = document.createElement('div')
  toast.id = 'dsh-rc-notice'
  toast.setAttribute('role', 'status')
  toast.style.cssText =
    'position:fixed;left:50%;top:20px;transform:translateX(-50%);z-index:2147483647;max-width:min(86vw,420px);padding:10px 16px;border-radius:999px;background:#242938;color:#fff;font:13px/1.6 system-ui,sans-serif;text-align:center;box-shadow:0 8px 28px #00000047'
  toast.textContent = message
  ;(document.body ?? document.documentElement).append(toast)
  setTimeout(() => toast.remove(), 2600)
}

export function installFileLinkInterceptor(options: {
  link: ReturnType<typeof remoteDirect> | undefined
  language: 'zh' | 'en'
  say: SayFn
  usingDocument: () => boolean
}): void {
  const { link, language, say } = options
  let pendingPreview: string | undefined
  const checkOnReturn = () => {
    if (!pendingPreview || document.hidden) return
    const path = pendingPreview
    pendingPreview = undefined
    void checkPreviewAccess(path, say, () => link?.line === 'direct', showNotice)
  }
  window.addEventListener('focus', checkOnReturn)
  document.addEventListener('visibilitychange', checkOnReturn)

  /** Open computer files on the remote device instead of invoking the Desktop handler. */
  async function openLocalFile(href: string): Promise<void> {
    const path = localFilePath(href)
    if (!path) {
      showNotice(say('链接不是本机文件路径。', 'This is not a local file link.'))
      return
    }
    const address = `/rc/workspace-file?p=${encodeURIComponent(path)}`
    if (/\.(?:html?|svg|xml)$/i.test(path)) {
      pendingPreview = /\.html?$/i.test(path) ? path : undefined
      // These documents keep the gateway's sandbox CSP. A blob would drop that header.
      const native = link?.line === 'direct' ? null : getNativeBridge()
      if (typeof native?.openPreview === 'function') {
        let opened = false
        try {
          opened = native.openPreview(new URL(address, location.href).href) === true
        } catch {
          opened = false
        }
        if (opened) return
      }
      const preview = window.open('about:blank', '_blank')
      if (!preview) {
        pendingPreview = undefined
        showNotice(
          say(
            '预览窗口被浏览器拦截。请允许此网站打开弹窗，再点一次文件链接。',
            'The browser blocked the preview window. Allow pop-ups for this site, then tap the file link again.',
          ),
        )
        return
      }
      preview.opener = null
      preview.document.title = say('文件预览', 'File preview')
      const status = preview.document.createElement('p')
      status.setAttribute('role', 'status')
      status.textContent = say('正在下载预览…', 'Downloading preview…')
      ;(preview.document.body ?? preview.document.documentElement).append(status)
      try {
        if (link?.line === 'direct' && navigator.serviceWorker?.controller) {
          const response = await link.fetch(`${address}&preview=1`)
          if (response.status === 404) {
            status.textContent = say(
              '文件不存在或无法读取，可能已被移动或删除。',
              'The file is missing or unreadable. It may have moved or been deleted.',
            )
            return
          }
          const locationHeader = response.headers.get('location')
          const target = locationHeader && new URL(locationHeader, location.href)
          if (
            response.status !== 303 ||
            !target ||
            target.origin !== location.origin ||
            !target.pathname.startsWith('/rc/workspace-preview/')
          ) {
            throw new Error('Invalid preview')
          }
          preview.location.replace(target.href)
        } else {
          preview.location.replace(new URL(address, location.href).href)
        }
      } catch {
        status.textContent = say(
          '无法打开文件预览，请检查与电脑的连接。',
          'Could not open the file preview. Check the connection to the computer.',
        )
      }
      return
    }
    await openRemoteFile(address, window.fetch, language, { upstream: options.usingDocument() })
  }

  document.addEventListener(
    'click',
    (event) => {
      const target = event.target as Element | null
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor) return
      const href = anchor.getAttribute('href') ?? ''
      if (!/^file:/i.test(href)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      void openLocalFile(anchor.href)
    },
    true,
  )
}
