import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { APPLE_TOUCH_ICON_URL, PWA_ICONS, PWA_MANIFEST_PATH } from '../../../../src/remote/pwa.js'
import { PWA_MANIFEST, readPwaIcon } from '../../../../src/remote/pwa-assets.js'
import type { AppServices } from '../../services.js'
import type { RouteHandler, Router } from '../router.js'
import { baseHeaders, sendBuffer, sendHtml } from '../util.js'

/** Shown when the deployment has no `web/` directory (bare API-only setups). */
const FALLBACK_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>DSH Remote</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;text-align:center;font:1rem/1.5 system-ui">
<main style="padding:1.5rem;max-width:23rem">
<h1 style="font-size:1.7rem">网页暂不可用</h1>
<p>请联系服务器管理员。</p>
<p lang="en">The web interface is unavailable. Contact the server administrator.</p>
</main>
</body></html>`

const STYLE_SLOT = '<!-- pairing.css -->'
const SCRIPT_SLOT = '<!-- pairing.js -->'
const HOSTS_STYLE_SLOT = '<!-- hosts.css -->'
const HOSTS_SCRIPT_SLOT = '<!-- hosts.js -->'

interface CachedFile {
  mtimeMs: number
  text: string
}

const webFiles = new Map<string, CachedFile>()

async function readWebFile(file: string): Promise<string> {
  const info = await stat(file)
  const cached = webFiles.get(file)
  if (cached && cached.mtimeMs === info.mtimeMs) return cached.text
  const text = await readFile(file, 'utf8')
  webFiles.set(file, { mtimeMs: info.mtimeMs, text })
  return text
}

async function readInlinePage(
  webDir: string,
  htmlFile: string,
  styleFile: string,
  scriptFile: string,
  styleSlot: string,
  scriptSlot: string,
): Promise<string> {
  try {
    const html = await readWebFile(join(webDir, htmlFile))
    if (!html.includes(styleSlot) && !html.includes(scriptSlot)) return html

    const [css, script] = await Promise.all([
      readWebFile(join(webDir, styleFile)),
      readWebFile(join(webDir, scriptFile)),
    ])
    return html
      .replace('<!-- apple-touch-icon -->', `<link rel="apple-touch-icon" href="${APPLE_TOUCH_ICON_URL}" />`)
      .replace(styleSlot, () => `<style>\n${css}</style>`)
      .replace(scriptSlot, () => `<script>\n${script}</script>`)
  } catch {
    return FALLBACK_HTML
  }
}

/** Minimal landing page for the QR flow; the page itself calls the JSON API. */
export function registerLandingRoutes(router: Router, services: AppServices): void {
  const { config } = services

  const render: RouteHandler = async ({ res, head }) => {
    sendHtml(
      res,
      200,
      await readInlinePage(config.webDir, 'index.html', 'pairing.css', 'pairing.js', STYLE_SLOT, SCRIPT_SLOT),
      { head, cacheControl: 'no-store' },
    )
  }

  const renderHosts: RouteHandler = async ({ res, head }) => {
    sendHtml(
      res,
      200,
      await readInlinePage(config.webDir, 'hosts.html', 'hosts.css', 'hosts.js', HOSTS_STYLE_SLOT, HOSTS_SCRIPT_SLOT),
      { head, cacheControl: 'no-store' },
    )
  }

  router.add('GET', '/', render)
  router.add('GET', '/pair', render)
  router.add('GET', '/hosts', renderHosts)

  router.add('GET', '/favicon.ico', (ctx) => {
    ctx.res.writeHead(204, { 'cache-control': 'public, max-age=86400' })
    ctx.res.end()
  })

  router.add('GET', PWA_MANIFEST_PATH, (ctx) => {
    sendBuffer(ctx.res, 200, PWA_MANIFEST, {
      contentType: 'application/manifest+json; charset=utf-8',
      cacheControl: 'no-cache',
      head: ctx.head,
    })
  })

  for (const [path, file] of PWA_ICONS) {
    const image = join(config.assetsDir, file)
    router.add('GET', path, async (ctx) => {
      const icon = await readPwaIcon(image)
      if (!icon) {
        ctx.res.writeHead(404, baseHeaders())
        ctx.res.end()
        return
      }
      sendBuffer(ctx.res, 200, icon, {
        contentType: 'image/png',
        cacheControl: 'public, max-age=86400',
        head: ctx.head,
      })
    })
  }

  // Unpaired / unbound static SW fallback only; authenticated requests targeting an offline bound Host
  // are answered with 503 no-store in app.ts so an installed unified SW is never overwritten.
  const swPayload = Buffer.from(
    "self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));\n" +
      "self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));\n" +
      "self.addEventListener('fetch', () => {});\n",
  )
  router.add('GET', '/rc/pwa-sw.js', (ctx) => {
    sendBuffer(ctx.res, 200, swPayload, {
      contentType: 'text/javascript; charset=utf-8',
      cacheControl: 'no-store',
      headers: { 'service-worker-allowed': '/' },
      head: ctx.head,
    })
  })
}
