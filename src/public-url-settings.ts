import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

import { normalizePublicUrl } from './public-url.js'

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
  await mkdir(dirname(file), { recursive: true })
  const temporary = join(dirname(file), `.${randomUUID()}.settings.tmp`)
  try {
    await writeFile(temporary, `${JSON.stringify(publicUrl ? { publicUrl } : {}, null, 2)}\n`, 'utf8')
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}
