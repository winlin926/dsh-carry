import { describe, expect, it } from 'vitest'
import { androidManageErrorCode, resolveAndroidLanBase } from '../src/host/android-app-handler.js'
import {
  projectStatusDevices,
  resolveActivePublicChannel,
  resolveStatusPhase,
} from '../src/host/status.js'
import type { QuickPublicState } from '../src/host/quick-public.js'

const idleQuick: QuickPublicState = {
  phase: 'idle',
  provider: null,
}

describe('host status projection helpers', () => {
  it('resolves status phase across identity block, quick tunnel, service tunnel, and off states', () => {
    expect(
      resolveStatusPhase({
        identityBlocked: true,
        quickPhase: 'idle',
        plan: undefined,
        activeNode: undefined,
        enabled: true,
        error: '',
      }),
    ).toBe('error')

    expect(
      resolveStatusPhase({
        identityBlocked: false,
        quickPhase: 'starting',
        plan: undefined,
        activeNode: undefined,
        enabled: false,
        error: '',
      }),
    ).toBe('connecting')

    expect(
      resolveStatusPhase({
        identityBlocked: false,
        quickPhase: 'idle',
        plan: { kind: 'service', origin: 'https://relay.example.com', port: 443 },
        activeNode: { kind: 'service', url: 'https://relay.example.com', addedAt: 1 },
        tunnelConnected: false,
        enabled: true,
        error: '',
      }),
    ).toBe('connecting')

    expect(
      resolveStatusPhase({
        identityBlocked: false,
        quickPhase: 'idle',
        plan: undefined,
        activeNode: undefined,
        enabled: false,
        error: '',
      }),
    ).toBe('off')
  })

  it('resolves active public channel and projects/sorts devices cleanly', () => {
    expect(
      resolveActivePublicChannel(
        { kind: 'quick', origin: 'https://demo.ts.net', port: 8443 },
        { phase: 'ready', provider: 'tailscale' },
      ),
    ).toBe('tailscale')
    expect(resolveActivePublicChannel({ kind: 'gateway', origin: 'https://dsh.example.com', port: 8443 }, idleQuick)).toBe(
      'domain',
    )
    expect(resolveActivePublicChannel({ kind: 'lan', port: 8443 }, idleQuick)).toBeNull()

    const projected = projectStatusDevices(
      [
        { id: 'd1', name: 'Offline Phone', createdAt: 100, lastSeenAt: 300, host: 'dsh.example.com' },
        { id: 'd2', name: 'Online Phone', createdAt: 200, lastSeenAt: 250, host: '192.168.1.10:8443' },
      ],
      new Set(['d2']),
      'https://dsh.example.com',
      () => 'lan',
      () => 14,
    )

    expect(projected.map((d) => d.id)).toEqual(['d2', 'd1'])
    expect(projected[0]).toMatchObject({ id: 'd2', online: true, via: 'lan', route: 'lan', latencyMs: 14 })
    expect(projected[1]).toMatchObject({ id: 'd1', online: false, via: 'public', route: undefined })
  })

  it('resolves Android LAN base and maps APK error codes', () => {
    expect(resolveAndroidLanBase(false, () => ['http://192.168.1.5:8787'])).toBeUndefined()
    expect(
      resolveAndroidLanBase(true, () => ['http://192.168.1.5:8787', 'http://10.0.0.8:8787'], 'http://10.0.0.8:8787/'),
    ).toBe('http://10.0.0.8:8787')
    expect(androidManageErrorCode('CHECKSUM_MISMATCH')).toBe('ANDROID_INTEGRITY_FAILED')
    expect(androidManageErrorCode('NOT_PUBLISHED')).toBe('ANDROID_NOT_PUBLISHED')
  })
})
