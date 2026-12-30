import { BOOT_VERSION_PATTERN } from './shared/asset-patterns.js'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { readBootBundle } from './boot-bundle.js'
import type { BootContext } from './boot/types.js'
import { APPLE_TOUCH_ICON_URL, PWA_MANIFEST_PATH } from './remote/pwa.js'

export type { BootContext, BootDirect } from './boot/types.js'

/** The Host serves the compiled boot runtime as a self-contained browser script. */
export function bootScript(context?: BootContext): string {
  return renderBoot(readBootBundle(), JSON.stringify(context ?? null))
}

function renderBoot(bundle: string, context: string) {
  return `${bundle}\n__dshBootBundle.runRemoteBoot(${context});`
}

function prepareBody(text: string) {
  const body = Buffer.from(text, 'utf8')
  let compressed: Buffer | undefined
  return { body, gzipped: () => (compressed ??= gzipSync(body)) }
}

function prepareShell(source: string, version: string) {
  const html = injectBoot(source, version)
  return { source, version, etag: `W/"shell-${bootVersion(html)}"`, ...prepareBody(html) }
}

export type PreparedShell = ReturnType<typeof prepareShell>

function prepareBoot(script: string) {
  const version = bootVersion(script)
  let shell: PreparedShell | undefined
  return {
    version,
    etag: `"${version}"`,
    ...prepareBody(script),
    // Always compare the current Host page. Only the last rendering for this script is retained.
    shell(source: string) {
      if (shell?.source !== source) shell = prepareShell(source, version)
      return shell
    },
  }
}

/** A gateway has fixed identity and version. Only entry, direct availability and preference vary. */
export function createBootCache(read = readBootBundle) {
  const variants = new Map<string, ReturnType<typeof prepareBoot>>()
  let bundle: string | undefined
  return (context: BootContext, requestedVersion?: string | null) => {
    const key = JSON.stringify(context)
    let variant = variants.get(key)
    // An exact immutable request can use the bytes named by the page, even during a rebuild.
    // Page loads, unversioned URLs and version misses still revalidate the linked bundle.
    if (variant && requestedVersion === variant.version) return variant
    const current = read()
    if (bundle !== current) {
      variants.clear()
      bundle = current
      variant = undefined
    }
    if (!variant) {
      variant = prepareBoot(renderBoot(current, key))
      variants.set(key, variant)
    }
    return variant
  }
}

/** The boot script is a same-origin file, not an inline script, so a Host CSP cannot block it. */
export const BOOT_PATH = '/rc/boot.js'
export { BOOT_VERSION_PATTERN }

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
    tags.push(`<link rel="apple-touch-icon" href="${APPLE_TOUCH_ICON_URL}">`)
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
