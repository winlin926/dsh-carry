import { expect, it } from 'vitest'
import type { Status } from '../src/client/model.js'
import { statusSnapshotKey } from '../src/client/useRemotePanel.js'

const now = 1_800_000_000_000
const status: Status = {
  enabled: true,
  busy: false,
  mode: 'lan',
  autoStart: false,
  proxyConfigured: false,
  publicPort: 443,
  node: { name: 'Desktop', kind: 'gateway', protocol: 2, fingerprint: 'fingerprint', fingerprintGroups: 'FING' },
  repairRequired: 0,
  phase: 'ready',
  gatewayPort: 1234,
  local: true,
  expiresAt: now + 5_000,
  links: [{ base: 'http://192.168.0.3:1234' }],
  requests: [{ id: 'phone', name: 'Phone', via: 'lan', nodeConfirmed: true, expiresAt: now + 5_000 }],
  devices: [],
  lanHint: '',
}

it('uses the same snapshot for identical polls and notices nested changes', () => {
  const next = structuredClone(status)
  expect(statusSnapshotKey(next, now + 2_000)).toBe(statusSnapshotKey(status, now))
  next.requests[0]!.name = 'Renamed phone'
  expect(statusSnapshotKey(next, now + 2_000)).not.toBe(statusSnapshotKey(status, now))
})

it('updates an unchanged status when the pairing ticket or certificate crosses a time boundary', () => {
  expect(statusSnapshotKey(status, now + 5_000)).not.toBe(statusSnapshotKey(status, now + 4_999))

  const withCertificate: Status = {
    ...status,
    certificate: { expiresAt: now + 1_000, selfSigned: false, pending: false, restartRequired: false },
    lanTls: { expiresAt: now + 2_000 + 30 * 24 * 3600_000 },
  }
  expect(statusSnapshotKey(withCertificate, now + 1_000)).not.toBe(statusSnapshotKey(withCertificate, now + 999))
  expect(statusSnapshotKey(withCertificate, now + 2_000)).not.toBe(statusSnapshotKey(withCertificate, now + 1_999))
})
