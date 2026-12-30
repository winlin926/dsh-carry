import type { PublicNodeDiscovery } from '../../src/public-node.js'

export const TEST_DISCOVERY: PublicNodeDiscovery = {
  protocol: 1,
  name: 'Test Host',
  kind: 'gateway',
  version: '1.5.1',
  capabilities: ['pairing', 'official-ui'],
  node: null,
  hostId: 'b'.repeat(43),
  fingerprint: 'a'.repeat(32),
  appCompatibility: { minAppVersion: '1.5.0', recommendedAppVersion: '1.5.1' },
}
