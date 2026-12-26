import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppServices } from '../../services.js'
import type { RouteHandler, Router } from '../router.js'
import { baseHeaders, sendBuffer, sendHtml } from '../util.js'

/** Shown when the deployment has no `web/` directory (bare API-only setups). */
const FALLBACK_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSH Remote</title></head>
<body style="font-family:system-ui;max-width:34rem;margin:4rem auto;padding:0 1.5rem;line-height:1.7">
<h1>DSH Remote</h1>
<p>此服务器只提供配对与转发 API。请使用 DSH 客户端扫描电脑上显示的配对二维码完成配对。</p>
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

  const manifestPayload = Buffer.from(
    JSON.stringify({
      name: 'DeepSeek Harness',
      short_name: 'DSH',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: '#ffffff',
      theme_color: '#ffffff',
      icons: [{ src: '/rc/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }],
    }),
  )
  router.add('GET', '/rc/manifest.webmanifest', (ctx) => {
    sendBuffer(ctx.res, 200, manifestPayload, {
      contentType: 'application/manifest+json; charset=utf-8',
      cacheControl: 'no-cache',
      head: ctx.head,
    })
  })

  const serveIcon: RouteHandler = async (ctx) => {
    try {
      const icon = await readFile(join(config.webDir, 'icon-512.png'))
      sendBuffer(ctx.res, 200, icon, {
        contentType: 'image/png',
        cacheControl: 'public, max-age=86400',
        head: ctx.head,
      })
    } catch {
      ctx.res.writeHead(404, baseHeaders())
      ctx.res.end()
    }
  }
  router.add('GET', '/rc/icon-512.png', serveIcon)
  router.add('GET', '/apple-touch-icon.png', serveIcon)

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
