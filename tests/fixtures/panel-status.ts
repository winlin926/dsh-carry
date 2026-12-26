import type { Status } from '../../src/client/model.js'
export function panelStatus(now = Date.now()): Status {
  return {
    enabled: true,
    busy: false,
    mode: 'lan',
    activeMode: 'lan',
    activePublicChannel: null,
    keepAwake: false,
    keepAwakeState: { supported: true, active: false },
    proxyConfigured: false,
    publicPort: 43128,
    hostAlias: 'Winlin 的主力机',
    version: '0.11.1',
    node: {
      name: 'Desktop',
      kind: 'gateway',
      protocol: 2,
      fingerprint: '7f4a9c21e08b3d15a6c42f891b7e0d3a',
      fingerprintGroups: '7F4A-9C21-E08B-3D15-A6C4-2F89-1B7E-0D3A',
    },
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
}
