import semver from 'semver'
import { expect, it } from 'vitest'
import pkg from '../package.json' with { type: 'json' }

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

it('limits every DSH entry point to the supported prerelease builds', () => {
  const range = pkg.engines.dsh
  expect(pkg.dsh.engines.dsh).toBe(range)
  expect(pkg.peerDependencies['@deepseek-ai/dsh-host-webserver']).toBe(range)
  for (const version of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1'])
    expect(semver.satisfies(version, range), version).toBe(true)
  for (const version of ['0.3.0', '0.4.0-alpha.2', '0.4.0-rc.3', '0.4.0', '0.4.1-alpha.2', '0.4.1'])
    expect(semver.satisfies(version, range), version).toBe(false)
})
