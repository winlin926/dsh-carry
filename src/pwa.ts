import { existsSync, readFileSync } from 'node:fs'
import { PWA_ICON_PATH, unifiedWorkerScript } from './pwa-paths.js'

export { APPLE_TOUCH_ICON_PATH, PWA_ICON_PATH, PWA_MANIFEST_PATH, PWA_WORKER_PATH } from './pwa-paths.js'

const cachedAssets = new Map<string, Buffer>()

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

function readPwaAsset(file: string): Buffer | undefined {
  const hit = cachedAssets.get(file)
  if (hit) return hit
  for (const url of [new URL(`../assets/${file}`, import.meta.url), new URL(`../../assets/${file}`, import.meta.url)]) {
    if (existsSync(url)) {
      const data = readFileSync(url)
      cachedAssets.set(file, data)
      return data
    }
  }
  return undefined
}

export const readPwaLogo = (): Buffer | undefined => readPwaAsset('logo.png')
export const readPwaBadge = (): Buffer | undefined => readPwaAsset('notification-badge.png')
export const readPwaTouchIcon = (): Buffer | undefined => readPwaAsset('apple-touch-icon.png')
