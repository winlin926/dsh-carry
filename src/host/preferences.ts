import { existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { writeFileAtomicSync } from '../shared/atomic-file.js'
import type { Preferences, ProxyMode } from './types.js'

export const HOST_ALIAS_MAX_LENGTH = 64
export const MIN_PUBLIC_PORT = 1024
export const MAX_PUBLIC_PORT = 65535

export function isValidCustomPublicPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_PUBLIC_PORT && value <= MAX_PUBLIC_PORT
}

export function parseCustomPublicPort(value: unknown): number | undefined {
  if (value === null || value === '' || value === 0) return undefined
  const num = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value
  if (!isValidCustomPublicPort(num)) {
    throw new Error(`公网转发端口需为 ${MIN_PUBLIC_PORT}–${MAX_PUBLIC_PORT} 之间的整数。`)
  }
  return num
}

export const DEFAULT_PREFERENCES: Preferences = {
  autoStart: false,
  mode: 'lan',
  line: 'lan',
  proxyMode: 'off',
}

export const isProxyMode = (value: unknown): value is ProxyMode =>
  value === 'system' || value === 'manual' || value === 'off'

export function sanitizeHostAlias(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/gu, '').trim()
  if (!trimmed) return undefined
  return [...trimmed].slice(0, HOST_ALIAS_MAX_LENGTH).join('')
}

export function resolveHostAlias(alias?: string): string {
  return sanitizeHostAlias(alias) ?? sanitizeHostAlias(hostname()) ?? 'DeepSeek Harness'
}

export function loadPreferences(prefsFile: string): { preferences: Preferences; error?: string } {
  if (!existsSync(prefsFile)) return { preferences: { ...DEFAULT_PREFERENCES } }
  try {
    const stored = JSON.parse(readFileSync(prefsFile, 'utf8')) as Partial<Preferences>
    return {
      preferences: {
        autoStart: stored.autoStart === true,
        mode: stored.mode === 'public' ? 'public' : 'lan',
        line: stored.line === 'public' ? 'public' : 'lan',
        proxy: typeof stored.proxy === 'string' ? stored.proxy : undefined,
        // An address typed before proxy modes existed is still an explicit manual choice.
        proxyMode: isProxyMode(stored.proxyMode) ? stored.proxyMode : stored.proxy ? 'manual' : 'off',
        port: Number.isInteger(stored.port) && stored.port! > 0 && stored.port! < 65536 ? stored.port : undefined,
        publicPort: isValidCustomPublicPort(stored.publicPort) ? stored.publicPort : undefined,
        hostAlias: sanitizeHostAlias(stored.hostAlias),
      },
    }
  } catch {
    // A damaged preferences file must not keep the plugin from loading; device authorizations live elsewhere.
    return {
      preferences: { ...DEFAULT_PREFERENCES },
      error: '远程控制的偏好设置文件已损坏，已恢复默认设置（设备授权不受影响）。',
    }
  }
}

export function savePreferencesFile(prefsFile: string, preferences: Preferences): void {
  writeFileAtomicSync(prefsFile, JSON.stringify(preferences), { mode: 0o600 })
}
