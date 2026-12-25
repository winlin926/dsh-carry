import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import type { BootContext } from './boot/types.js'
import { APPLE_TOUCH_ICON_PATH, PWA_MANIFEST_PATH } from './pwa-paths.js'

export type { BootContext, BootDirect } from './boot/types.js'

const candidates = [new URL('./boot.js', import.meta.url), new URL('../lib/boot.js', import.meta.url)]
let cachedBootBundle: { url: URL; modified: number; bytes: number; script: string } | undefined

function readBootBundle(): string {
  // Revalidate on page loads so a linked development build can refresh
  // boot.js without interrupting active desktop sessions.
  for (const url of candidates) {
    const info = statSync(url, { throwIfNoEntry: false })
    if (!info?.size) continue
    if (
      cachedBootBundle?.url === url &&
      cachedBootBundle.modified === info.mtimeMs &&
      cachedBootBundle.bytes === info.size
    )
      return cachedBootBundle.script
    const script = readFileSync(url, 'utf8')
    cachedBootBundle = { url, modified: info.mtimeMs, bytes: info.size, script }
    return script
  }
  if (cachedBootBundle) return cachedBootBundle.script
  throw new Error('缺少远程启动脚本产物 lib/boot.js，请先构建插件。')
}

/** The Host serves the compiled boot runtime as a self-contained browser script. */
export function bootScript(context?: BootContext): string {
  return `${readBootBundle()}\n__dshBootBundle.runRemoteBoot(${JSON.stringify(context ?? null)});`
}

/** The boot script is a same-origin file, not an inline script, so a Host CSP cannot block it. */
export const BOOT_PATH = '/rc/boot.js'
export const BOOT_VERSION_PATTERN = /^[A-Za-z0-9_-]{12,64}$/

/** Content fingerprint shared by `/rc/boot.js?v=` and its `ETag`. */
export function bootVersion(script: string): string {
  return createHash('sha256').update(script).digest('base64url').slice(0, 22)
}

function pwaHeadTags(html: string): string {
  const tags: string[] = []
  if (!/<link\b[^>]*\brel=["']manifest["']/i.test(html)) {
    tags.push(`<link rel="manifest" href="${PWA_MANIFEST_PATH}" crossorigin="use-credentials">`)
  }
  if (!/<link\b[^>]*\brel=["']apple-touch-icon["']/i.test(html)) {
    tags.push(`<link rel="apple-touch-icon" href="${APPLE_TOUCH_ICON_PATH}">`)
  }
  if (!/<meta\b[^>]*\bname=["']apple-mobile-web-app-capable["']/i.test(html)) {
    tags.push('<meta name="apple-mobile-web-app-capable" content="yes">')
  }
  if (!/<meta\b[^>]*\bname=["']mobile-web-app-capable["']/i.test(html)) {
    tags.push('<meta name="mobile-web-app-capable" content="yes">')
  }
  if (!/<meta\b[^>]*\bname=["']apple-mobile-web-app-status-bar-style["']/i.test(html)) {
    tags.push('<meta name="apple-mobile-web-app-status-bar-style" content="default">')
  }
  return tags.join('')
}

export function injectBoot(html: string, version?: string): string {
  // Host injections precede the original viewport; the transport must precede them too.
  if (!/<head(?:\s[^>]*)?>/i.test(html)) return html
  const bootSrc = version && BOOT_VERSION_PATTERN.test(version) ? `${BOOT_PATH}?v=${version}` : BOOT_PATH
  const bootTag = `<script src="${bootSrc}"></script>`
  const viewport = /<meta\b[^>]*\bname=["']viewport["'][^>]*>/i.exec(html)
  const body = viewport ? html.slice(0, viewport.index) + html.slice(viewport.index + viewport[0].length) : html
  const pwa = pwaHeadTags(body)
  const withBoot = body.replace(
    /<head(?:\s[^>]*)?>/i,
    (match) =>
      `${match}${viewport?.[0] ?? '<meta name="viewport" content="width=device-width, initial-scale=1">'}${bootTag}${pwa && !/<\/head>/i.test(body) ? pwa : ''}`,
  )
  return pwa && /<\/head>/i.test(withBoot) ? withBoot.replace(/<\/head>/i, (match) => `${pwa}${match}`) : withBoot
}
