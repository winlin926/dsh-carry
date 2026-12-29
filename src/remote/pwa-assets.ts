import { readFile } from 'node:fs/promises'
import { PWA_ICON_URL } from './pwa.js'

export const PWA_MANIFEST = JSON.stringify({
  name: 'DeepSeek Harness',
  short_name: 'DSH',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#ffffff',
  theme_color: '#ffffff',
  icons: [{ src: PWA_ICON_URL, sizes: '512x512', type: 'image/png', purpose: 'any' }],
})

const icons = new Map<string, Buffer>()

/** Only filenames from PWA_ICONS reach the filesystem. */
export async function readPwaIcon(path: string): Promise<Buffer | undefined> {
  const cached = icons.get(path)
  if (cached) return cached
  try {
    const data = await readFile(path)
    icons.set(path, data)
    return data
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}
