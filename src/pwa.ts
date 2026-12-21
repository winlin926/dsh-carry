import { existsSync, readFileSync } from 'node:fs'
import { PWA_ICON_PATH, unifiedWorkerScript } from './pwa-paths.js'

export { APPLE_TOUCH_ICON_PATH, PWA_ICON_PATH, PWA_MANIFEST_PATH, PWA_WORKER_PATH } from './pwa-paths.js'

let cachedLogo: Buffer | undefined
let cachedBadge: Buffer | undefined
let cachedTouchIcon: Buffer | undefined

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
  return unifiedWorkerScript()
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

export function readPwaBadge(): Buffer | undefined {
  if (cachedBadge) return cachedBadge
  const candidates = [
    new URL('../assets/notification-badge.png', import.meta.url),
    new URL('../../assets/notification-badge.png', import.meta.url),
  ]
  for (const url of candidates) {
    if (existsSync(url)) {
      cachedBadge = readFileSync(url)
      return cachedBadge
    }
  }
  return undefined
}

export function readPwaTouchIcon(): Buffer | undefined {
  if (cachedTouchIcon) return cachedTouchIcon
  const candidates = [
    new URL('../assets/apple-touch-icon.png', import.meta.url),
    new URL('../../assets/apple-touch-icon.png', import.meta.url),
  ]
  for (const url of candidates) {
    if (existsSync(url)) {
      cachedTouchIcon = readFileSync(url)
      return cachedTouchIcon
    }
  }
  return undefined
}
