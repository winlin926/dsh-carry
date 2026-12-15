import { readFileSync } from 'node:fs'

import { normalizePublicUrl } from './public-url.js'
import { writeFileAtomic } from './shared/atomic-file.js'

export { isPrivateHostname, normalizePublicUrl } from './public-url.js'

export interface PublicUrlSettings {
  publicUrl: string | null
  domains: string[]
}

function normalizeDomains(raw: unknown, active: string | null, lenient = false): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (value: unknown) => {
    if (typeof value !== 'string') return
    let normalized: string | null
    try {
      normalized = normalizePublicUrl(value)
    } catch (failure) {
      if (lenient) return
      throw failure
    }
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    out.push(normalized)
  }
  if (Array.isArray(raw)) {
    for (const item of raw) push(item)
  }
  if (active && !seen.has(active)) {
    out.unshift(active)
  }
  return out
}

export function readPublicUrlSettings(file: string): PublicUrlSettings {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { publicUrl?: unknown; domains?: unknown }
    let publicUrl: string | null = null
    if (typeof parsed.publicUrl === 'string') {
      try {
        publicUrl = normalizePublicUrl(parsed.publicUrl)
      } catch {
        publicUrl = null
      }
    }
    return { publicUrl, domains: normalizeDomains(parsed.domains, publicUrl, true) }
  } catch {
    return { publicUrl: null, domains: [] }
  }
}

export async function writePublicUrlSettings(file: string, settings: PublicUrlSettings): Promise<void> {
  const publicUrl = settings.publicUrl ? normalizePublicUrl(settings.publicUrl) : null
  const domains = normalizeDomains(settings.domains, publicUrl)
  const payload: Record<string, unknown> = {}
  if (publicUrl) payload.publicUrl = publicUrl
  if (domains.length > 1 || (domains.length === 1 && domains[0] !== publicUrl)) {
    payload.domains = domains
  }
  await writeFileAtomic(file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
}

export function readPublicUrl(file: string): string | null {
  return readPublicUrlSettings(file).publicUrl
}

export async function writePublicUrl(file: string, publicUrl: string | null): Promise<void> {
  await writeFileAtomic(file, `${JSON.stringify(publicUrl ? { publicUrl } : {}, null, 2)}\n`, { mode: 0o600 })
}
