import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

const { carryBuildToolsVersion, carryCommandLineToolsVersion } = parseEnv(
  readFileSync(new URL('../android/gradle.properties', import.meta.url), 'utf8'),
)

if (import.meta.main) {
  // The runner provides sdkmanager here, outside PATH. Only use it to install the pinned packages.
  const manager = join(process.env.ANDROID_HOME, 'cmdline-tools', 'latest', 'bin', 'sdkmanager')
  const packages = [`build-tools;${carryBuildToolsVersion}`, `cmdline-tools;${carryCommandLineToolsVersion}`]
  execFileSync(manager, packages, { stdio: 'inherit' })
}

export function readApkManifest(file) {
  const tools = join(process.env.ANDROID_HOME, 'cmdline-tools', carryCommandLineToolsVersion)
  // Use the same apkanalyzer entry point on Windows and Linux without invoking a shell.
  const analyzer = [
    `-Dcom.android.sdklib.toolsdir=${tools}`,
    '-cp',
    join(tools, 'lib', 'apkanalyzer-classpath.jar'),
    'com.android.tools.apk.analyzer.ApkAnalyzerCli',
    'manifest',
  ]
  const field = (name) => execFileSync('java', [...analyzer, name, file], { encoding: 'utf8' }).replace(/\r?\n$/, '')
  return {
    packageId: field('application-id'),
    versionName: field('version-name'),
    versionCode: field('version-code'),
    minSdk: field('min-sdk'),
  }
}

export function verifyApkCertificates(file) {
  const jar = join(process.env.ANDROID_HOME, 'build-tools', carryBuildToolsVersion, 'lib', 'apksigner.jar')
  return execFileSync('java', ['-jar', jar, 'verify', '--print-certs-pem', file], { encoding: 'utf8' })
}
