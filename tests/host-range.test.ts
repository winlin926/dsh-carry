import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import semver from 'semver'
import { expect, it } from 'vitest'

const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
  engines: { dsh: string }
  dsh: { engines: { dsh: string } }
  peerDependencies: Record<string, string>
}
const ranges = [pkg.engines.dsh, pkg.dsh.engines.dsh, pkg.peerDependencies['@deepseek-ai/dsh-host-webserver']]
const supported = ['0.2.2-rc.1', '0.2.2', '0.3.0-rc.1', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0']
const rejected = ['0.2.1', '0.4.0-rc.1', '0.4.0']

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
