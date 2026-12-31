import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import pkg from '../package.json' with { type: 'json' }
import { readAndroidManifest } from '../src/shared/android-manifest.ts'
import {
  computeVersionCode,
  MIN_SDK,
  normalizeSignerSha256,
  PACKAGE_ID,
  RELEASE_REPOSITORY,
  validateVersion,
} from './make-android-update-manifest.mjs'

// The installed v1.4.0 app checks both the manifest and the APK against this certificate.
const releaseSigner = '836ffdea768d92d09333ca2c2353b2a3dd27fac9796574dd0e01c8b8914d06b1'
const releases = `https://github.com/${RELEASE_REPOSITORY}/releases`

export function verifyApkSigner(output, expectedSigner) {
  // Build Tools 37 changed the signer labels. Read the verified certificate itself.
  const certificates = output.match(/-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----/gs)
  if (certificates?.length !== 1) throw new Error('Expected exactly one APK signing certificate from apksigner')
  const signer = normalizeSignerSha256(new X509Certificate(certificates[0]).fingerprint256)
  if (signer !== expectedSigner) throw new Error('APK signing certificate changed since v1.4.0')
  return signer
}

export function verifySignedApk(file, version) {
  const tools = join(process.env.ANDROID_HOME, 'build-tools')
  const latest = readdirSync(tools)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .at(-1)
  const sdk = join(tools, latest)
  const info = execFileSync(join(sdk, 'aapt'), ['dump', 'badging', file], { encoding: 'utf8' })
  const expected = `package: name='${PACKAGE_ID}' versionCode='${computeVersionCode(version)}' versionName='${version}'`
  if (!info.startsWith(expected) || !info.includes(`sdkVersion:'${MIN_SDK}'`)) {
    throw new Error(`APK package, version or minimum SDK does not match v${version}`)
  }
  const certs = execFileSync('java', ['-jar', join(sdk, 'lib', 'apksigner.jar'), 'verify', '--print-certs-pem', file], {
    encoding: 'utf8',
  })
  return verifyApkSigner(certs, releaseSigner)
}

export function checkRelease(release, { version, draft, tarball, readAsset }) {
  const tag = `v${version}`
  if (release.tag_name !== tag || release.draft !== draft || release.prerelease !== false) {
    throw new Error(`Expected ${draft ? 'a draft' : 'the latest public release'} for ${tag}`)
  }
  function checked(name) {
    const asset = release.assets.find((item) => item.name === name)
    if (asset?.state !== 'uploaded') throw new Error(`Missing release asset: ${name}`)
    const bytes = readAsset(name)
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (!bytes.length || asset.size !== bytes.length || asset.digest !== `sha256:${digest}`) {
      throw new Error(`Release asset does not match GitHub: ${name}`)
    }
    return { bytes, digest }
  }

  checked(tarball)
  const apk = `dsh-carry-${tag}.apk`
  const manifest = readAndroidManifest(JSON.parse(checked('android-update.json').bytes.toString('utf8')))
  validateVersion(version, manifest.versionCode)
  if (
    manifest.versionName !== version ||
    manifest.minSdk !== MIN_SDK ||
    manifest.apkUrl !== `${releases}/download/${tag}/${apk}`
  ) {
    throw new Error(`Android update manifest does not match ${tag}`)
  }
  if (manifest.signerSha256 !== releaseSigner) throw new Error('Android signing certificate changed since v1.4.0')
  const checksum = checked(`${apk}.sha256`).bytes.toString('utf8').trim()
  const { bytes, digest } = checked(apk)
  if (manifest.size !== bytes.length || manifest.sha256 !== digest || checksum !== `${digest} *${apk}`) {
    throw new Error('APK, checksum and Android update manifest do not match')
  }
}

if (import.meta.main && process.argv[2] === 'apk') {
  console.log(verifySignedApk(process.argv[3], pkg.version))
} else if (import.meta.main) {
  const mode = process.argv[2]
  const { TARBALL: tarball, RUNNER_TEMP: temp } = process.env
  const draft = mode === 'draft'
  if (!draft && mode !== 'public') throw new Error('Expected draft or public')
  checkRelease(JSON.parse(readFileSync(0, 'utf8')), {
    version: pkg.version,
    draft,
    tarball,
    readAsset(name) {
      if (draft || name === tarball) return readFileSync(name)
      // Use the same unauthenticated latest URL as the shipped app, then its versioned APK URL.
      const url =
        name === 'android-update.json'
          ? `${releases}/latest/download/${name}`
          : `${releases}/download/v${pkg.version}/${name}`
      const path = join(temp, name)
      execFileSync('curl', ['-fsSL', '--proto', '=https', '--max-redirs', '5', '-o', path, url], { stdio: 'inherit' })
      return readFileSync(path)
    },
  })
  if (!draft) verifySignedApk(join(temp, `dsh-carry-v${pkg.version}.apk`), pkg.version)
  console.log(`Verified ${mode} release v${pkg.version} and Android update`)
}
