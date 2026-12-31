import assert from 'node:assert/strict'
import { createHash, X509Certificate } from 'node:crypto'
import { test } from 'node:test'
import pkg from '../package.json' with { type: 'json' }
import { readApkManifest, verifyApkCertificates } from '../scripts/android-sdk.mjs'
import { checkApkManifest, verifyApkSigner, verifySignedApk } from '../scripts/check-release.mjs'
import { buildUpdateManifest, computeVersionCode, loadReleaseNotes } from '../scripts/make-android-update-manifest.mjs'

const debug = 'android/app/build/outputs/apk/debug/app-debug.apk'
const release = 'android/app/build/outputs/apk/release/app-release-unsigned.apk'

test('the unsigned release APK has the expected package, version and minimum SDK', () => {
  checkApkManifest(readApkManifest(release), pkg.version)
})

test('the debug APK can generate an update manifest but cannot pass the release signature check', () => {
  const certificates = verifyApkCertificates(debug)
  const fingerprint = createHash('sha256').update(new X509Certificate(certificates).raw).digest('hex')
  const signerSha256 = verifyApkSigner(certificates, fingerprint)
  assert.throws(() => verifySignedApk(debug, pkg.version), /APK signing certificate changed/)

  const manifest = buildUpdateManifest({
    apkPath: debug,
    signerSha256,
    versionName: pkg.version,
    versionCode: computeVersionCode(pkg.version),
    notes: loadReleaseNotes('CHANGELOG.md', { version: pkg.version }),
  })
  assert.equal(manifest.signerSha256, fingerprint)
})
