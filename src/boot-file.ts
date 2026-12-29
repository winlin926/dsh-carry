/** Serialized into the gateway boot script. The caller supplies a validated ordinary-file URL. */
import { WORKSPACE_FILE_MAX_BYTES } from './shared/file-limits.js'

export async function openRemoteFile(
  address: string,
  fetchFile: typeof fetch,
  language: 'zh' | 'en',
  options?: { upstream?: boolean },
): Promise<void> {
  const resolved = new URL(address, window.location.href)
  const name = resolved.searchParams.get('p')?.split(/[\\/]/).pop() || 'file'
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  const previewableExt =
    /^(?:txt|md|csv|json|map|ts|tsx|mts|cts|jsx|js|mjs|css|py|rs|go|java|kt|c|cpp|h|hpp|cs|rb|php|swift|sh|bash|ps1|yaml|yml|toml|ini|sql|graphql|log|diff|patch|png|jpg|jpeg|gif|webp|ico|avif|bmp|pdf|mp4|webm|mov|mp3|wav|ogg|m4a)$/.test(
      ext,
    )
  // For ordinary non-preview files over HTTP/HTTPS upstream, stream natively via the browser
  // instead of buffering up to 48 MiB into JS Blob memory.
  if (options?.upstream && !previewableExt && resolved.origin === new URL(window.location.href).origin) {
    const nativeLink = document.createElement('a')
    nativeLink.href = resolved.pathname + resolved.search
    nativeLink.download = name
    nativeLink.rel = 'noopener noreferrer'
    nativeLink.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
    ;(document.body ?? document.documentElement).append(nativeLink)
    if (typeof nativeLink.click === 'function') nativeLink.click()
    else window.location.assign(nativeLink.href)
    nativeLink.remove()
    return
  }

  let popup: Window | null = null
  let view = document
  try {
    popup = window.open('about:blank', '_blank')
    if (popup) {
      popup.opener = null
      view = popup.document
    }
  } catch {
    popup?.close()
    popup = null
  }

  const en = language === 'en'
  const nativeAndroid = typeof navigator !== 'undefined' && /\bDshCarry\//.test(navigator.userAgent ?? '')
  const loading = en ? 'Downloading file…' : '正在下载文件…'
  const tooLarge = en ? 'This file exceeds 48 MiB. Open it on the computer.' : '文件超过 48 MiB，请在电脑上打开。'
  const missing = en
    ? 'The file is missing or unreadable. It may have moved or been deleted.'
    : '文件不存在或无法读取，可能已被移动或删除。'
  const failed = en
    ? 'Could not open the file. Check the connection to the computer.'
    : '无法打开文件，请检查与电脑的连接。'
  const close = en ? 'Close' : '关闭'
  const limit = WORKSPACE_FILE_MAX_BYTES
  const container = view.body ?? view.documentElement
  const panel = view.createElement('section')
  panel.setAttribute('aria-label', en ? 'File preview' : '文件预览')
  panel.style.cssText =
    'display:grid;gap:10px;padding:16px 18px;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-base,Canvas));color:var(--dsw-alias-label-primary,CanvasText);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,0.09));border-radius:16px;font:14px/1.5 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;overflow-wrap:anywhere'
  const title = view.createElement('strong')
  title.style.cssText = 'font-size:15px;font-weight:650;letter-spacing:-0.01em'
  title.textContent = name
  const status = view.createElement('div')
  status.setAttribute('role', 'status')
  status.style.cssText = 'font-size:13px;color:var(--dsw-alias-label-secondary,inherit)'
  status.textContent = loading
  const progress = view.createElement('progress')
  progress.setAttribute('aria-label', loading)
  progress.style.cssText = 'width:100%;height:6px;accent-color:#D97757'
  const actions = view.createElement('div')
  actions.style.cssText =
    'display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;min-height:44px'
  const dismiss = view.createElement('button')
  dismiss.type = 'button'
  dismiss.textContent = en ? 'Cancel' : '取消'
  dismiss.style.cssText =
    'min-height:44px;padding:0 14px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,0.14));border-radius:10px;background:transparent;color:inherit;font:inherit;font-size:14px;font-weight:550;cursor:pointer'
  actions.append(dismiss)
  panel.append(title, status, progress, actions)

  if (popup) {
    view.title = name
    view.documentElement.lang = en ? 'en' : 'zh-CN'
    view.documentElement.style.colorScheme = 'light dark'
    if (typeof getComputedStyle === 'function') {
      // DSH puts the resolved scheme on <html>, but publishes its palette on <body>
      // (dark under body[data-ds-dark-theme], custom themes inline on body).
      const scheme = getComputedStyle(document.documentElement).colorScheme
      view.documentElement.style.colorScheme =
        scheme === 'dark' || scheme === 'light'
          ? scheme
          : document.body?.hasAttribute('data-ds-dark-theme')
            ? 'dark'
            : 'light dark'
      const theme = getComputedStyle(document.body ?? document.documentElement)
      for (const token of [
        '--dsw-alias-bg-base',
        '--dsw-alias-bg-layer-2',
        '--dsw-alias-label-primary',
        '--dsw-alias-label-secondary',
        '--dsw-alias-border-l2',
      ]) {
        const value = theme.getPropertyValue(token)
        if (value) view.documentElement.style.setProperty(token, value)
      }
      view.documentElement.style.background = 'var(--dsw-alias-bg-base, Canvas)'
    }
    const viewport = view.createElement('meta')
    viewport.name = 'viewport'
    viewport.content = 'width=device-width, initial-scale=1'
    view.head.append(viewport)
    panel.style.cssText += ';max-width:480px;margin:24px auto;box-shadow:0 8px 28px rgba(0,0,0,0.08)'
  } else {
    panel.id = 'dsh-rc-file-preview'
    view.getElementById(panel.id)?.dispatchEvent(new Event('dsh-rc-preview-replaced'))
    panel.style.cssText +=
      ';position:fixed;z-index:2147483646;inset-inline-end:12px;bottom:max(12px,env(safe-area-inset-bottom));box-sizing:border-box;width:min(360px,calc(100vw - 24px));max-height:50vh;overflow:auto;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:0 12px 34px rgba(0,0,0,0.18)'
  }

  const transfer = new AbortController()
  let body: Response['body']
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let received = 0
  let objectUrl: string | undefined
  let closed = false
  const stopTransfer = () => {
    transfer.abort()
    void (reader ? reader.cancel() : body?.cancel())?.catch(() => {})
  }
  const dispose = () => {
    if (closed) return
    closed = true
    stopTransfer()
    clearInterval(checkClosed)
    window.removeEventListener('pagehide', dispose)
    popup?.removeEventListener('pagehide', dispose)
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    panel.remove()
    popup?.close()
  }
  const checkClosed = popup
    ? setInterval(() => {
        if (popup.closed) dispose()
      }, 500)
    : undefined
  window.addEventListener('pagehide', dispose)
  popup?.addEventListener('pagehide', dispose)
  if (!popup) panel.addEventListener('dsh-rc-preview-replaced', dispose, { once: true })
  dismiss.onclick = dispose
  container.append(panel)

  try {
    const response = await fetchFile(address, { cache: 'no-store', redirect: 'error', signal: transfer.signal })
    body = response.body
    if (closed) {
      void body?.cancel().catch(() => {})
      return
    }
    if (!response.ok) {
      if (response.status === 413) throw new Error(tooLarge)
      if (response.status === 404) throw new Error(missing)
      throw new Error(failed)
    }
    const size = Number(response.headers.get('content-length'))
    if (size > limit) throw new Error(tooLarge)
    const total = size > 0 && !response.headers.get('content-encoding') ? size : undefined
    if (total) progress.max = total

    const mime = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? ''
    // Keep executable and unknown documents out of the gateway's Blob URL origin.
    const text = ['text/plain', 'text/csv', 'application/json'].includes(mime)
    const media =
      /^(?:image\/(?:png|jpeg|gif|webp|x-icon|avif|bmp)|video\/(?:mp4|webm|quicktime)|audio\/(?:mpeg|wav|ogg|mp4)|application\/pdf)$/.test(
        mime,
      )
    const inline = (text || media) && !/^\s*attachment\b/i.test(response.headers.get('content-disposition') ?? '')
    const type = inline ? (text ? 'text/plain;charset=utf-8' : mime) : 'application/octet-stream'
    let downloadResponse = response
    if (body) {
      // Let the browser build the Blob as bytes arrive instead of retaining every chunk in JS.
      let lastUpdate = -Infinity
      const source = body.getReader()
      reader = source
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const { done, value } = await source.read()
          if (done || closed) return controller.close()
          received += value.byteLength
          if (received > limit) throw new Error(tooLarge)
          controller.enqueue(value)
          const now = performance.now()
          if (now - lastUpdate < 125) return
          lastUpdate = now
          if (total) progress.value = received
          const amount =
            received < 1024 * 1024
              ? `${(received / 1024).toFixed(1)} KiB`
              : `${(received / 1024 / 1024).toFixed(1)} MiB`
          status.textContent = total
            ? `${loading} ${Math.min(100, Math.floor((received / total) * 100))}%`
            : `${loading} ${amount}`
        },
      })
      downloadResponse = new Response(stream)
    }
    const file = await downloadResponse.blob()
    if (closed) return
    if (file.size > limit) throw new Error(tooLarge)
    const blob = file.slice(0, file.size, type)

    objectUrl = URL.createObjectURL(blob)
    progress.remove()
    dismiss.textContent = close
    status.textContent = en ? 'File ready.' : '文件已就绪。'
    if (inline && popup && nativeAndroid) {
      // Keep Save reachable next to the preview in the bridge-free Gecko popup.
      const preview = view.createElement('iframe')
      preview.title = name
      preview.src = objectUrl
      preview.style.cssText =
        'width:100%;height:calc(100dvh - 148px);min-height:160px;border:0;background:Canvas;color-scheme:inherit'
      panel.style.cssText += ';margin:0 auto;max-width:none;padding:8px;box-shadow:none;border:0'
      status.remove()
      panel.append(preview)
    } else if (inline) {
      const open = view.createElement('a')
      open.href = objectUrl
      open.target = '_blank'
      open.rel = 'noopener noreferrer'
      open.textContent = en ? 'Open file' : '打开文件'
      open.style.cssText =
        'display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 14px;border-radius:10px;background:#ad4528;color:#fff;font-size:14px;font-weight:600;text-decoration:none'
      actions.prepend(open)
    }
    const download = view.createElement('a')
    download.href = nativeAndroid ? objectUrl + '#filename=' + encodeURIComponent(name) : objectUrl
    download.download = name
    download.textContent = en ? 'Download' : '下载'
    download.style.cssText = inline
      ? 'display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 14px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,0.14));border-radius:10px;color:inherit;font-size:14px;font-weight:550;text-decoration:none'
      : 'display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 14px;border-radius:10px;background:#ad4528;color:#fff;font-size:14px;font-weight:600;text-decoration:none'
    actions.insertBefore(download, dismiss)
    if (inline && popup && !nativeAndroid) {
      popup.removeEventListener('pagehide', dispose)
      try {
        popup.location.replace(objectUrl)
      } catch {
        popup.addEventListener('pagehide', dispose)
      }
    }
  } catch (error) {
    if (!closed) {
      stopTransfer()
      progress.remove()
      const message = error instanceof Error ? error.message : ''
      status.textContent = received > limit || message === tooLarge ? tooLarge : message === missing ? missing : failed
      dismiss.textContent = close
    }
  } finally {
    reader?.releaseLock()
    reader = undefined
    body = null
  }
}
