import semver from 'semver'
import { expect, it } from 'vitest'
import pkg from '../package.json' with { type: 'json' }
import { MIN_ANDROID_APP_VERSION } from '../src/index.js'

const ranges = [pkg.engines.dsh, pkg.dsh.engines.dsh, pkg.peerDependencies['@deepseek-ai/dsh-host-webserver']]
const supported = ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1']
const rejected = [
  '0.2.1',
  '0.2.2',
  '0.3.0-rc.5',
  '0.3.0',
  '0.4.0-alpha.1',
  '0.4.0-alpha.2',
  '0.4.0-rc.3',
  '0.4.0',
  '0.4.1-alpha.2',
  '0.4.1',
]

it('accepts the pinned host and its prerelease peers', () => {
  const host = pkg.devDependencies['@deepseek-ai/dsh']
  expect(semver.satisfies(host, pkg.engines.dsh)).toBe(true)
  for (const name of ['@deepseek-ai/dsh-client-connection', '@deepseek-ai/dsh-host-webserver'] as const)
    expect(pkg.devDependencies[name]).toBe(host)
  for (const name of ['@deepseek-ai/cordis', '@deepseek-ai/schemastery', '@deepseek-ai/dsh-host-webserver'] as const)
    expect(semver.satisfies(pkg.devDependencies[name], pkg.peerDependencies[name]), name).toBe(true)
})

it('accepts the Cordis and Schemastery versions used by DSH 0.4.0-rc.1 through 0.4.1-alpha.1', () => {
  const cordis = pkg.peerDependencies['@deepseek-ai/cordis']
  const schemastery = pkg.peerDependencies['@deepseek-ai/schemastery']
  expect(semver.satisfies('4.3.0', cordis)).toBe(true)
  expect(semver.satisfies('4.3.1-alpha.1', cordis)).toBe(true)
  expect(semver.satisfies('4.2.2', cordis)).toBe(false)
  expect(semver.satisfies('3.21.0', schemastery)).toBe(true)
  expect(semver.satisfies('3.21.1-alpha.1', schemastery)).toBe(true)
  expect(semver.satisfies('3.20.2', schemastery)).toBe(false)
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

it('requires Android app v1.5.0 or later for this plugin release', () => {
  expect(MIN_ANDROID_APP_VERSION).toBe('1.5.0')
})
