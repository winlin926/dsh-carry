import { existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { writeFileAtomicSync } from '../shared/atomic-file.js'
import {
  HOST_ALIAS_MAX_LENGTH,
  LocalizedManageError,
  isValidCustomPublicPort,
  MAX_PUBLIC_PORT,
  MIN_PUBLIC_PORT,
} from '../shared/manage-contract.js'
import { normalizePublicUrl } from '../public-url-settings.js'
import type { Preferences, ProxyMode } from './types.js'

export function parseCustomPublicPort(value: unknown): number | undefined {
  if (value === null || value === '' || value === 0) return undefined
  const num = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value
  if (!isValidCustomPublicPort(num)) {
    throw new LocalizedManageError(
      'INVALID_INPUT',
      `外网转发端口需为 ${MIN_PUBLIC_PORT}–${MAX_PUBLIC_PORT} 之间的整数。`,
      `Use a forwarding port between ${MIN_PUBLIC_PORT} and ${MAX_PUBLIC_PORT}.`,
    )
  }
  return num
}

export const DEFAULT_PREFERENCES: Preferences = {
  enabled: false,
  keepAwake: false,
  mode: 'lan',
  line: 'lan',
  proxyMode: 'off',
}

type StoredPreferences = Partial<Preferences> & { autoStart?: unknown }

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

export function loadPreferences(prefsFile: string): { preferences: Preferences; migrated?: boolean; error?: string } {
  if (!existsSync(prefsFile)) return { preferences: { ...DEFAULT_PREFERENCES } }
  try {
    const stored = JSON.parse(readFileSync(prefsFile, 'utf8')) as StoredPreferences
    const hasLegacyAutoStart = Object.hasOwn(stored, 'autoStart')
    const enabled = typeof stored.enabled === 'boolean' ? stored.enabled : stored.autoStart === true
    return {
      preferences: {
        enabled,
        keepAwake: stored.keepAwake === true,
        mode: stored.mode === 'public' ? 'public' : 'lan',
        line: stored.line === 'public' ? 'public' : 'lan',
        ...(stored.quickProvider === 'tailscale' ? { quickProvider: 'tailscale' as const } : {}),
        proxy: typeof stored.proxy === 'string' ? stored.proxy : undefined,
        // An address typed before proxy modes existed is still an explicit manual choice.
        proxyMode: isProxyMode(stored.proxyMode) ? stored.proxyMode : stored.proxy ? 'manual' : 'off',
        port: Number.isInteger(stored.port) && stored.port! > 0 && stored.port! < 65536 ? stored.port : undefined,
        publicPort: isValidCustomPublicPort(stored.publicPort) ? stored.publicPort : undefined,
        hostAlias: sanitizeHostAlias(stored.hostAlias),
      },
      migrated: hasLegacyAutoStart,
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

const FORBIDDEN_REMOTE_PREF_KEYS = [
  'proxy',
  'proxyMode',
  'autoStart',
  'enabled',
  'keepAwake',
  'mode',
  'publicUrl',
  'publicPort',
  'hostAlias',
  'enablePublic',
] as const

export function preferenceChange(
  previous: Preferences,
  input: Record<string, unknown>,
  context: {
    local: boolean
    quickReady: boolean
    publicActive: boolean
    domain: string | null
    serviceSelected: boolean
  },
) {
  const { local } = context
  if (!local) {
    for (const key of FORBIDDEN_REMOTE_PREF_KEYS) {
      if (input[key] !== undefined) {
        throw new LocalizedManageError(
          'FORBIDDEN_PREFERENCE',
          '手机端仅允许调整线路偏好，其他设置请在本机面板修改。',
          'Phones can only change route preference; edit other settings on the computer.',
          403,
        )
      }
    }
  }
  const next: Preferences = { ...previous }
  if (input.line !== undefined) {
    if (input.line !== 'public' && input.line !== 'lan')
      throw new LocalizedManageError('INVALID_INPUT', '线路偏好不正确。', 'Select a valid route preference.')
    next.line = input.line
  }
  let rawDomain: string | undefined
  if (local) {
    if (input.mode !== undefined) {
      if (input.mode !== 'public' && input.mode !== 'lan')
        throw new LocalizedManageError('INVALID_INPUT', '连接模式不正确。', 'Select a valid connection mode.')
      if (input.mode !== next.mode) delete next.quickProvider
      next.mode = input.mode
    }
    if (input.proxyMode !== undefined) {
      if (!isProxyMode(input.proxyMode))
        throw new LocalizedManageError('INVALID_INPUT', '代理方式不正确。', 'Select a valid proxy mode.')
      next.proxyMode = input.proxyMode
    }
    if (input.hostAlias !== undefined) {
      if (typeof input.hostAlias !== 'string')
        throw new LocalizedManageError('INVALID_INPUT', '电脑名称格式不正确。', 'Enter a valid computer name.')
      next.hostAlias = sanitizeHostAlias(input.hostAlias)
    }
    if (input.publicPort !== undefined) {
      if (context.quickReady)
        throw new LocalizedManageError(
          'INVALID_INPUT',
          '请先关闭当前一键外网通道，再修改转发端口。',
          'Close the public tunnel before changing the forwarding port.',
        )
      next.publicPort = parseCustomPublicPort(input.publicPort)
    }
    if (input.publicUrl !== undefined) {
      rawDomain = String(input.publicUrl)
      const nextDomain = normalizePublicUrl(rawDomain)
      if (context.publicActive && nextDomain !== context.domain)
        throw new LocalizedManageError(
          'INVALID_INPUT',
          '请先关闭远程连接，再修改自定义域名。',
          'Turn off Remote Control before changing the domain.',
        )
      if (input.enablePublic === true) {
        const targetMode = nextDomain ? 'public' : 'lan'
        if (targetMode !== next.mode) delete next.quickProvider
        next.mode = targetMode
      } else if (!nextDomain && next.mode === 'public' && !context.serviceSelected) {
        delete next.quickProvider
        next.mode = 'lan'
      }
    }
    if (input.proxy !== undefined) {
      const value = String(input.proxy).trim()
      if (value) {
        try {
          const url = new URL(value)
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error()
        } catch {
          throw new LocalizedManageError(
            'INVALID_INPUT',
            '代理需为不带用户名和密码的 HTTP(S) 地址。',
            'Use an HTTP or HTTPS proxy address without a username or password.',
          )
        }
      }
      next.proxy = value || undefined
    }
  }

  return { next, rawDomain }
}
