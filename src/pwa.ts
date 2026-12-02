import { existsSync, readFileSync } from 'node:fs'

export const PWA_MANIFEST_PATH = '/rc/manifest.webmanifest'
export const PWA_ICON_PATH = '/rc/icon-512.png'
export const APPLE_TOUCH_ICON_PATH = '/apple-touch-icon.png'
export const PWA_WORKER_PATH = '/rc/pwa-sw.js'

let cachedLogo: Buffer | undefined

export function pwaManifestJson(): string {
  return JSON.stringify({
    name: 'DeepSeek Harness',
    short_name: 'DSH',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    icons: [
      {
        src: PWA_ICON_PATH,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
    ],
  })
}

export function pwaWorkerScript(): string {
  return String.raw`
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});`
}

export function readPwaLogo(): Buffer | undefined {
  if (cachedLogo) return cachedLogo
  const candidates = [new URL('../assets/logo.png', import.meta.url), new URL('../../assets/logo.png', import.meta.url)]
  for (const url of candidates) {
    if (existsSync(url)) {
      cachedLogo = readFileSync(url)
      return cachedLogo
    }
  }
  return undefined
}
