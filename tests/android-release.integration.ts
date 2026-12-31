import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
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
  const keystore = join(homedir(), '.android', 'debug.keystore')
  const cert = execFileSync('keytool', [
    '-exportcert',
    '-keystore',
    keystore,
    '-storepass',
    'android',
    '-alias',
    'androiddebugkey',
  ])
  const fingerprint = createHash('sha256').update(cert).digest('hex')
  const signerSha256 = verifyApkSigner(verifyApkCertificates(debug), fingerprint)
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
