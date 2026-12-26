import { getNativeBridge } from '../shared/native-bridge.js'
import type { SayFn } from './types.js'

/** Review new local files in the trusted chat, where preview scripts cannot click the buttons. */
export async function checkPreviewAccess(
  path: string,
  say: SayFn,
  direct: () => boolean,
  notice: (message: string) => void,
) {
  const endpoint = '/rc/preview-access'
  try {
    const result = await window.fetch(`${endpoint}?p=${encodeURIComponent(path)}`, { cache: 'no-store' })
    if (result.status !== 200 || !result.headers.get('content-type')?.includes('application/json')) return
    const { token, entry, files } = await result.json()
    if (
      typeof token !== 'string' ||
      !/^[\w-]{43}$/.test(token) ||
      typeof entry !== 'string' ||
      !Array.isArray(files) ||
      !files.length ||
      !files.every((file) => typeof file === 'string')
    )
      return
    const target = new URL(`/rc/workspace-preview/${token}/${encodeURIComponent(entry)}`, location.href)
    document.getElementById('dsh-rc-preview-access')?.remove()
    const dialog = document.createElement('dialog')
    dialog.id = 'dsh-rc-preview-access'
    dialog.style.cssText =
      'position:fixed;inset:auto 0 max(14px,env(safe-area-inset-bottom));z-index:2147483646;width:min(90vw,400px);padding:16px;border:none;border-radius:16px;box-shadow:0 4px 24px #0004;color-scheme:light dark;overflow-wrap:anywhere'
    const message = document.createElement('strong')
    message.textContent = say(`${entry} 想读取以下本地文件`, `${entry} wants to read these local files`)
    const list = document.createElement('ul')
    list.style.cssText = 'max-height:24vh;overflow:auto;margin:10px 0;padding-inline-start:20px'
    for (const file of files) {
      const item = document.createElement('li')
      item.textContent = file
      list.append(item)
    }
    const hint = document.createElement('p')
    hint.textContent = say(
      '页面可以联网。仅在信任该作品时允许。',
      'This page can go online. Allow access only if you trust it.',
    )
    dialog.append(message, list, hint)
    for (const allow of [false, true]) {
      const button = document.createElement('button')
      button.type = 'button'
      button.style.cssText = 'min-height:44px;padding:0 12px;margin-inline-end:8px;border-radius:10px'
      button.textContent = allow ? say('本次允许并重开', 'Allow once and reopen') : say('不允许', 'Deny')
      button.onclick = async () => {
        dialog.remove()
        const native = direct() ? undefined : getNativeBridge()?.openPreview
        const popup = allow && !native ? window.open('about:blank', '_blank') : null
        if (popup) popup.opener = null
        try {
          const response = await window.fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token, files, allow }),
          })
          if (!allow) return
          if (response.status !== 204) throw new Error()
          if (popup) popup.location.replace(target.href)
          else if (!native?.(target.href)) throw new Error()
        } catch {
          popup?.close()
          if (allow)
            notice(
              say('未能重新打开预览，请再点一次原文件。', 'Could not reopen the preview. Tap the original file again.'),
            )
        }
      }
      dialog.append(button)
    }
    dialog.addEventListener('close', () => dialog.remove(), { once: true })
    document.body.append(dialog)
    dialog.show()
  } catch {
    // Older gateways and offline sessions keep their existing file preview and chat.
  }
}
