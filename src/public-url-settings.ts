import { readFileSync } from 'node:fs'

import { normalizePublicUrl } from './public-url.js'
import { writeFileAtomic } from './shared/atomic-file.js'

export { isPrivateHostname, normalizePublicUrl } from './public-url.js'

export function readPublicUrl(file: string): string | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { publicUrl?: unknown }
    return typeof parsed.publicUrl === 'string' ? normalizePublicUrl(parsed.publicUrl) : null
  } catch {
    return null
  }
}

export async function writePublicUrl(file: string, publicUrl: string | null): Promise<void> {
  await writeFileAtomic(file, `${JSON.stringify(publicUrl ? { publicUrl } : {}, null, 2)}\n`, { mode: 0o600 })
}
