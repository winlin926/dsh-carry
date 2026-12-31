import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { checkApkManifest, checkRelease, verifyApkSigner } from '../scripts/check-release.mjs'
import { assembleUpdateManifest } from '../scripts/make-android-update-manifest.mjs'

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const tarball = 'winlin926-dsh-carry-1.5.0.tgz'
const apk = 'dsh-carry-v1.5.0.apk'
const content = Buffer.from('signed APK')
const manifest = assembleUpdateManifest({
  versionName: '1.5.0',
  versionCode: 10500,
  signerSha256: '836ffdea768d92d09333ca2c2353b2a3dd27fac9796574dd0e01c8b8914d06b1',
  size: content.length,
  sha256: sha256(content),
  notes: { zh: '更新', en: 'Update' },
})

const certificate = readFileSync(new URL('./fixtures/example.test.crt', import.meta.url), 'utf8')
const fingerprint = '256c279c03a5800781c752006a5a6baa46f3191e47b303fcf1715be8590074e6'

it.each(['packageId', 'versionName', 'versionCode', 'minSdk'])('rejects the wrong APK %s', (field) => {
  const fields = { packageId: manifest.packageId, versionName: '1.5.0', versionCode: '10500', minSdk: '26' }
  expect(() => checkApkManifest({ ...fields, [field]: 'wrong' }, manifest.versionName)).toThrow(`APK ${field}`)
})

it.each(['Signer #1', 'V3.0 Signer:'])('reads the verified PEM with the %s label', (label) => {
  const output = `${label} certificate SHA-256 digest: ${fingerprint}\n${certificate}`
  expect(verifyApkSigner(output, fingerprint)).toBe(fingerprint)
})

it('rejects missing, ambiguous or mismatched certificates even with the expected printed digest', () => {
  const digest = `Signer #1 certificate SHA-256 digest: ${manifest.signerSha256}\n`
  expect(() => verifyApkSigner(digest, manifest.signerSha256)).toThrow(/exactly one/)
  expect(() => verifyApkSigner(`${certificate}\n${certificate}`, fingerprint)).toThrow(/exactly one/)
  expect(() => verifyApkSigner(digest + certificate, manifest.signerSha256)).toThrow(/changed since v1.4.0/)
})

function fixture(draft: boolean, overrides: Record<string, string> = {}) {
  const files: Record<string, Buffer> = {
    [tarball]: Buffer.from('plugin'),
    [apk]: content,
    [`${apk}.sha256`]: Buffer.from(`${manifest.sha256} *${apk}\n`),
    'android-update.json': Buffer.from(JSON.stringify({ ...manifest, ...overrides })),
  }
  const assets = Object.entries(files).map(([name, bytes]) => ({
    name,
    state: 'uploaded',
    size: bytes.length,
    digest: `sha256:${sha256(bytes)}`,
  }))
  const release = { tag_name: 'v1.5.0', draft, prerelease: false, assets }
  const check = (expectedDraft = draft) =>
    checkRelease(release, { version: '1.5.0', draft: expectedDraft, tarball, readAsset: (name: string) => files[name] })
  return { files, release, check }
}

it('only publishes complete drafts and only accepts the matching public release for npm', () => {
  for (const draft of [true, false]) {
    const { release, check } = fixture(draft)
    check()
    expect(() => check(!draft)).toThrow(/Expected/)
    release.tag_name = 'v1.4.0'
    expect(() => check()).toThrow(/Expected/)
  }
  const { release, check } = fixture(true)
  release.assets = release.assets.filter((asset) => asset.name !== apk)
  expect(() => check()).toThrow(/Missing release asset/)
})

it('rejects a different signing key, stale APK link or mismatched manifest even if GitHub digests match', () => {
  expect(() => fixture(true, { signerSha256: '0'.repeat(64) }).check()).toThrow(/certificate/)
  expect(() => fixture(false, { apkUrl: manifest.apkUrl.replaceAll('1.5.0', '1.4.0') }).check()).toThrow(/manifest/)
  expect(() => fixture(false, { sha256: '0'.repeat(64) }).check()).toThrow(/checksum/)
})

it.each([tarball, 'android-update.json', apk, `${apk}.sha256`])('stops on different bytes for %s', (name) => {
  const { files, check } = fixture(false)
  files[name] = Buffer.alloc(files[name]!.length)
  expect(() => check()).toThrow(/does not match GitHub/)
})
