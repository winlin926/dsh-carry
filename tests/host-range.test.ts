import semver from 'semver'
import { expect, it } from 'vitest'
import pkg from '../package.json' with { type: 'json' }

const hostOptions = { includePrerelease: true } as const

it('accepts the pinned dev host and peer dependencies', () => {
  const host = pkg.devDependencies['@deepseek-ai/dsh']
  expect(semver.satisfies(host, pkg.engines.dsh, hostOptions)).toBe(true)
  for (const name of ['@deepseek-ai/dsh-client-connection', '@deepseek-ai/dsh-host-webserver'] as const)
    expect(pkg.devDependencies[name]).toBe(host)
  for (const name of ['@deepseek-ai/cordis', '@deepseek-ai/schemastery', '@deepseek-ai/dsh-host-webserver'] as const)
    expect(semver.satisfies(pkg.devDependencies[name], pkg.peerDependencies[name]), name).toBe(true)
})

it('keeps engines.dsh as the single host declaration for the DSH 0.4.x line', () => {
  const range = pkg.engines.dsh
  expect('engines' in pkg.dsh).toBe(false)
  expect(pkg.peerDependencies['@deepseek-ai/dsh-host-webserver']).toBe(range)
  for (const version of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.1', '0.4.1'])
    expect(semver.satisfies(version, range, hostOptions), version).toBe(true)
  for (const version of ['0.3.0', '0.4.0-alpha.2', '0.5.0-alpha.1', '0.5.0'])
    expect(semver.satisfies(version, range, hostOptions), version).toBe(false)
})

it('matches Cordis 4.3+ and Schemastery 3.21+ without accepting next-major prereleases', () => {
  const cordis = pkg.peerDependencies['@deepseek-ai/cordis']
  const schemastery = pkg.peerDependencies['@deepseek-ai/schemastery']
  for (const version of ['4.3.0', '4.3.1-alpha.1', '4.4.0'])
    expect(semver.satisfies(version, cordis, hostOptions), version).toBe(true)
  for (const version of ['4.2.2', '5.0.0-alpha.1', '5.0.0'])
    expect(semver.satisfies(version, cordis, hostOptions), version).toBe(false)
  for (const version of ['3.21.0', '3.21.1-alpha.1', '3.22.0'])
    expect(semver.satisfies(version, schemastery, hostOptions), version).toBe(true)
  for (const version of ['3.20.2', '4.0.0-alpha.1', '4.0.0'])
    expect(semver.satisfies(version, schemastery, hostOptions), version).toBe(false)
})
