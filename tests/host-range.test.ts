import { readConnectionService } from '../src/host/network.js'
import pkg from '../package.json' with { type: 'json' }
import semver from 'semver'
import { expect, it } from 'vitest'

const ranges = [pkg.engines.dsh, pkg.dsh.engines.dsh, pkg.peerDependencies['@deepseek-ai/dsh-host-webserver']]
const supported = [
  '0.2.2-rc.1',
  '0.2.2',
  '0.3.0-rc.1',
  '0.3.0-rc.3',
  '0.3.0-rc.4',
  '0.3.0-rc.5',
  '0.3.0',
  '0.4.0-alpha.1',
  '0.4.0-rc.1',
  '0.4.0-rc.2',
  '0.4.1-alpha.1',
]
const rejected = ['0.2.1', '0.4.0-alpha.2', '0.4.0-rc.3', '0.4.0', '0.4.1-alpha.2', '0.4.1']

it('accepts the pinned host and its prerelease peers', () => {
  const host = pkg.devDependencies['@deepseek-ai/dsh']
  expect(semver.satisfies(host, pkg.engines.dsh)).toBe(true)
  for (const name of ['@deepseek-ai/dsh-client-connection', '@deepseek-ai/dsh-host-webserver'] as const)
    expect(pkg.devDependencies[name]).toBe(host)
  for (const name of ['@deepseek-ai/cordis', '@deepseek-ai/schemastery', '@deepseek-ai/dsh-host-webserver'] as const)
    expect(semver.satisfies(pkg.devDependencies[name], pkg.peerDependencies[name]), name).toBe(true)
})

it('accepts the Cordis and Schemastery prereleases used by DSH 0.4.1-alpha.1', () => {
  expect(semver.satisfies('4.3.1-alpha.1', pkg.peerDependencies['@deepseek-ai/cordis'])).toBe(true)
  expect(semver.satisfies('3.21.1-alpha.1', pkg.peerDependencies['@deepseek-ai/schemastery'])).toBe(true)
})

it('keeps DSH compatibility ranges aligned and prerelease-aware', () => {
  expect(pkg.engines.dsh).toBe(pkg.dsh.engines.dsh)
  for (const range of ranges) {
    expect(range).toBeTruthy()
    for (const version of supported)
      expect(semver.satisfies(version, range), `${version} should satisfy ${range}`).toBe(true)
    for (const version of rejected)
      expect(semver.satisfies(version, range), `${version} should be rejected by ${range}`).toBe(false)
  }
})

it.each(['authentication', 'requestRejection'] as const)(
  'resolves connection service %s across Cordis versions',
  (name) => {
    const direct = {}
    const modern = {}
    const legacy = {}
    const services = new Map<string, object>([
      [`connection:${name}`, modern],
      [`connection.${name}`, legacy],
    ])
    const ctx = { get: (key: string) => services.get(key) }
    const restricted = Object.defineProperty({}, name, {
      get() {
        throw new Error('service was not injected')
      },
    })
    expect(readConnectionService(ctx, { [name]: direct }, name)).toBe(direct)
    expect(readConnectionService(ctx, restricted, name)).toBe(modern)
    services.delete(`connection:${name}`)
    expect(readConnectionService(ctx, restricted, name)).toBe(legacy)
    expect(readConnectionService(ctx, {}, name)).toBe(legacy)
    services.clear()
    expect(readConnectionService(ctx, {}, name)).toBeUndefined()
  },
)
