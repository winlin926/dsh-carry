import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ROUTE_MEMORY_TTL_MS,
  UPSTREAM_WIFI_MEMORY_TTL_MS,
  createLocalRouteMemory,
  directAttemptAllowed,
  networkFingerprint,
  normalizeNetworkType,
} from '../src/boot/route-cache.js'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    dump: () => Object.fromEntries(values),
  }
}

describe('network-aware route policy', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('normalizes transport labels and fingerprints native and browser networks separately', () => {
    expect(normalizeNetworkType('Wi-Fi')).toBe('wifi')
    expect(normalizeNetworkType('cell')).toBe('cellular')
    expect(normalizeNetworkType('offline')).toBe('none')
    expect(normalizeNetworkType('5g')).toBe('unknown')
    expect(networkFingerprint({ type: 'wifi', entry: 'public' })).toBe('wifi:public')
    expect(networkFingerprint({ type: 'cellular', entry: 'public', effectiveType: '4g' })).toBe('cellular:public')
    expect(networkFingerprint({ type: 'unknown', entry: 'public', effectiveType: '4g' })).toBe('unknown:public:4g')
    expect(networkFingerprint({ type: 'wifi', entry: 'lan' })).toBe('wifi:lan')
  })

  it('skips doomed cellular LAN probing unless direct was recently proven on that network', () => {
    const now = 1_800_000_000_000
    expect(directAttemptAllowed({ type: 'cellular', entry: 'public' }, undefined, 0, now)).toBe(false)
    expect(
      directAttemptAllowed({ type: 'cellular', entry: 'public' }, { line: 'direct', at: now - 1_000 }, 0, now),
    ).toBe(true)
    expect(
      directAttemptAllowed({ type: 'cellular', entry: 'public' }, { line: 'upstream', at: now - 1_000 }, 0, now),
    ).toBe(false)
    // An unhealthy upstream always allows a direct fallback attempt.
    expect(directAttemptAllowed({ type: 'cellular', entry: 'public' }, undefined, 1, now)).toBe(true)
    expect(directAttemptAllowed({ type: 'none', entry: 'public' }, undefined, 0, now)).toBe(false)
  })

  it('prioritizes LAN/direct on Wi-Fi but respects remembered upstream and expiry', () => {
    const now = 1_800_000_000_000
    expect(directAttemptAllowed({ type: 'wifi', entry: 'public' }, undefined, 0, now)).toBe(true)
    expect(directAttemptAllowed({ type: 'ethernet', entry: 'lan' }, undefined, 0, now)).toBe(true)
    expect(directAttemptAllowed({ type: 'wifi', entry: 'public' }, { line: 'upstream', at: now - 5_000 }, 0, now)).toBe(
      false,
    )
    // Negative upstream memory on Wi-Fi expires after 5 minutes (not 24h) because wifi:public lacks SSID.
    expect(
      directAttemptAllowed(
        { type: 'wifi', entry: 'public' },
        { line: 'upstream', at: now - UPSTREAM_WIFI_MEMORY_TTL_MS - 1 },
        0,
        now,
      ),
    ).toBe(true)
    expect(
      directAttemptAllowed(
        { type: 'wifi', entry: 'public' },
        { line: 'upstream', at: now - ROUTE_MEMORY_TTL_MS - 1 },
        0,
        now,
      ),
    ).toBe(true)
    // Positive direct memory on Wi-Fi still survives past 5 minutes up to 24h.
    expect(
      directAttemptAllowed(
        { type: 'wifi', entry: 'public' },
        { line: 'direct', at: now - UPSTREAM_WIFI_MEMORY_TTL_MS - 60_000 },
        0,
        now,
      ),
    ).toBe(true)
    expect(directAttemptAllowed({ type: 'wifi', entry: 'public' }, { line: 'direct', at: now - 5_000 }, 0, now)).toBe(
      true,
    )
  })

  it('persists per-fingerprint successes, caps entries, clears entries, ignores corrupt storage, and expires old memories', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_800_000_000_000)
    const storage = memoryStorage()
    const memory = createLocalRouteMemory(storage)
    memory.write('cellular:public', 'upstream')
    memory.write('wifi:public', 'direct')
    expect(memory.read('cellular:public')?.line).toBe('upstream')
    expect(memory.read('wifi:public')?.line).toBe('direct')
    expect(memory.read('wifi:lan')).toBeUndefined()
    memory.clear?.('cellular:public')
    expect(memory.read('cellular:public')).toBeUndefined()
    expect(memory.read('wifi:public')?.line).toBe('direct')
    for (let i = 0; i < 12; i++) memory.write('net-' + i + ':public', 'direct')
    expect(Object.keys(JSON.parse(storage.getItem('dsh-rc-route-memory-v1')!).entries)).toHaveLength(8)
    vi.advanceTimersByTime(ROUTE_MEMORY_TTL_MS + 1)
    expect(memory.read('wifi:public')).toBeUndefined()

    storage.setItem('dsh-rc-route-memory-v1', '{broken')
    expect(memory.read('wifi:public')).toBeUndefined()
    expect(() => memory.write('wifi:public', 'direct')).not.toThrow()
  })

  it('splits route-cache keys by { physical, vpn } and allows short direct probing on cellular+vpn', () => {
    const now = 1_800_000_000_000
    expect(networkFingerprint({ physical: 'wifi', vpn: false, entry: 'public' })).toBe('wifi:public')
    expect(networkFingerprint({ physical: 'wifi', vpn: true, entry: 'public' })).toBe('wifi+vpn:public')
    expect(networkFingerprint({ physical: 'cellular', vpn: false, entry: 'public' })).toBe('cellular:public')
    expect(networkFingerprint({ physical: 'cellular', vpn: true, entry: 'public' })).toBe('cellular+vpn:public')
    expect(networkFingerprint({ type: 'vpn', entry: 'public' })).toBe('vpn:public')

    // Plain cellular skips direct, while cellular+vpn allows a short LAN probe.
    expect(directAttemptAllowed({ physical: 'cellular', vpn: false, entry: 'public' }, undefined, 0, now)).toBe(false)
    expect(directAttemptAllowed({ physical: 'cellular', vpn: true, entry: 'public' }, undefined, 0, now)).toBe(true)
    // Offline (physical=none) is always blocked even if vpn is stale-true.
    expect(directAttemptAllowed({ physical: 'none', vpn: true, entry: 'public' }, undefined, 0, now)).toBe(false)

    // Negative upstream memory on cellular+vpn expires after 5 minutes (same as Wi-Fi), not 24h.
    expect(
      directAttemptAllowed(
        { physical: 'cellular', vpn: true, entry: 'public' },
        { line: 'upstream', at: now - 5_000 },
        0,
        now,
      ),
    ).toBe(false)
    expect(
      directAttemptAllowed(
        { physical: 'cellular', vpn: true, entry: 'public' },
        { line: 'upstream', at: now - UPSTREAM_WIFI_MEMORY_TTL_MS - 1 },
        0,
        now,
      ),
    ).toBe(true)

    // Separate route memory keys ensure wifi+vpn and cellular+vpn never poison each other.
    const storage = memoryStorage()
    const memory = createLocalRouteMemory(storage)
    memory.write(networkFingerprint({ physical: 'cellular', vpn: true, entry: 'public' }), 'upstream', now)
    expect(memory.read(networkFingerprint({ physical: 'wifi', vpn: true, entry: 'public' }))).toBeUndefined()
    expect(memory.read(networkFingerprint({ physical: 'wifi', vpn: false, entry: 'public' }))).toBeUndefined()
  })
})
