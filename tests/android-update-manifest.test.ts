import cases from '../android/app/src/test/resources/android-manifest-cases.json' with { type: 'json' }
import { parseAndroidReleaseManifest } from '../src/host/android-apk.js'
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  ftruncateSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  APK_MAX_BYTES,
  DEFAULT_APK_PATH,
  MIN_SDK,
  PACKAGE_ID,
  UPDATE_MANIFEST_SCHEMA_VERSION,
  assembleUpdateManifest,
  buildUpdateManifest,
  computeVersionCode,
  extractReleaseNotes,
  extractReleaseSection,
  fallbackChinese,
  fallbackEnglish,
  inspectApk,
  loadReleaseNotes,
  normalizePublishedAt,
  normalizeSignerSha256,
  normalizeTag,
  parseNotesJson,
  serializeUpdateManifest,
  validateVersion,
} from '../scripts/make-android-update-manifest.mjs'

const SCRIPT = fileURLToPath(new URL('../scripts/make-android-update-manifest.mjs', import.meta.url))
const SIGNER = 'ab'.repeat(32)
const SHA_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const NOTES = { zh: '修复若干问题并改进稳定性。', en: 'Fixes several issues and improves stability.' }

let dir = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-carry-update-manifest-'))
})

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true })
})

function tempFile(name: string, content: string | Buffer): string {
  const path = join(dir, name)
  writeFileSync(path, content)
  return path
}

function baseInput(apkPath: string, overrides: Record<string, unknown> = {}) {
  return {
    apkPath,
    signerSha256: SIGNER,
    versionName: '1.2.3',
    versionCode: 10203,
    notes: NOTES,
    publishedAt: '2026-01-02T03:04:05+08:00',
    ...overrides,
  }
}

describe('inspectApk', () => {
  it('computes size and sha256 from the APK bytes', () => {
    const apk = tempFile('app.apk', 'abc')
    expect(inspectApk(apk)).toEqual({ size: 3, sha256: SHA_ABC })
  })

  it('hashes binary content larger than one buffer', () => {
    const bytes = Buffer.alloc(200_000)
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 0xff
    const apk = tempFile('binary.apk', bytes)
    const expected = createHash('sha256').update(bytes).digest('hex')
    expect(inspectApk(apk)).toEqual({ size: bytes.length, sha256: expected })
  })

  it('rejects a missing or empty APK', () => {
    expect(() => inspectApk(join(dir, 'missing.apk'))).toThrow(/APK not found/)
    expect(() => inspectApk(tempFile('empty.apk', ''))).toThrow(/empty/)
    expect(() => inspectApk(dir)).toThrow(/not a regular file/)
  })

  it('rejects an APK larger than 160 MiB', () => {
    const apk = join(dir, 'huge.apk')
    const fd = openSync(apk, 'w')
    try {
      ftruncateSync(fd, APK_MAX_BYTES + 1)
    } finally {
      closeSync(fd)
    }
    expect(APK_MAX_BYTES).toBe(160 * 1024 * 1024)
    expect(() => inspectApk(apk)).toThrow(/exceeding/)
  })
})

describe('signer fingerprint normalization', () => {
  it('removes colons, lowercases and trims', () => {
    const coloned = SIGNER.toUpperCase().match(/.{2}/g)!.join(':')
    expect(normalizeSignerSha256(`  ${coloned}  `)).toBe(SIGNER)
    expect(normalizeSignerSha256(SIGNER.toUpperCase())).toBe(SIGNER)
  })

  it('rejects malformed fingerprints', () => {
    for (const bad of [
      '',
      'abc',
      'g'.repeat(64),
      'a'.repeat(63),
      'a'.repeat(65),
      `0x${'a'.repeat(62)}`,
      `aa ${'a'.repeat(61)}`,
      'zz:'.repeat(16),
    ]) {
      expect(() => normalizeSignerSha256(bad), bad).toThrow(/64 hexadecimal/)
    }
    expect(() => normalizeSignerSha256(undefined as never)).toThrow(/must be a string/)
  })
})

describe('version and tag validation', () => {
  it('derives versionCode from versionName like publish.yml', () => {
    expect(computeVersionCode('1.2.3')).toBe(10203)
    expect(computeVersionCode('1.2.2')).toBe(10202)
    expect(computeVersionCode('12.34.56-rc.1+build.7')).toBe(123456)
    expect(() => computeVersionCode('1.100.0')).toThrow(/<= 99/)
    expect(() => computeVersionCode('0.0.0')).toThrow(/Invalid Android versionCode/)
    expect(() => computeVersionCode('v1.2.3')).toThrow(/Invalid versionName/)
    expect(() => computeVersionCode('1.2')).toThrow(/major.minor.patch/)
    expect(() => computeVersionCode('1.2.3/../../x')).toThrow(/Invalid versionName/)
  })

  it('enforces the versionName/versionCode relationship', () => {
    expect(validateVersion('1.2.3', 10203)).toBe(10203)
    expect(() => validateVersion('1.2.3', 10202)).toThrow(/does not match/)
    expect(() => validateVersion('1.2.3', 0)).toThrow(/positive/)
    expect(() => validateVersion('1.2.3', -1)).toThrow(/positive/)
    expect(() => validateVersion('1.2.3', 10203.5)).toThrow(/positive/)
    expect(() => validateVersion('1.2.3', 2147483648)).toThrow(/positive/)
  })

  it('accepts only safe tag path segments', () => {
    expect(normalizeTag('v1.2.3-rc.1')).toBe('v1.2.3-rc.1')
    for (const bad of ['', 'v1/../x', 'v1 2', '-v1', 'v1?x=1', 'v1#frag', 'a'.repeat(129)]) {
      expect(() => normalizeTag(bad), bad).toThrow(/Invalid release tag/)
    }
  })
})

describe('buildUpdateManifest and serialization', () => {
  it('keeps Android manifest limits when serializing a release', () => {
    const manifest = buildUpdateManifest(baseInput(tempFile('client.apk', 'abc')))
    expect(() => serializeUpdateManifest({ ...manifest, minSdk: undefined })).toThrow(/minSdk/)
    expect(() => serializeUpdateManifest({ ...manifest, versionName: 'v1.2.3' })).toThrow(/versionName/)
    expect(() => serializeUpdateManifest({ ...manifest, notes: { zh: '测'.repeat(20_001), en: 'OK' } })).toThrow(
      /too long/,
    )
    expect(() => serializeUpdateManifest({ ...manifest, notes: { zh: '测'.repeat(20_000), en: 'OK' } })).not.toThrow()
  })

  it('produces the standard schema, URL and stable JSON', () => {
    const apk = tempFile('app-release.apk', 'abc')
    const manifest = buildUpdateManifest(
      baseInput(apk, { signerSha256: SIGNER.toUpperCase().match(/.{2}/g)!.join(':') }),
    )
    expect(manifest).toEqual({
      schemaVersion: UPDATE_MANIFEST_SCHEMA_VERSION,
      packageId: PACKAGE_ID,
      versionCode: 10203,
      versionName: '1.2.3',
      minSdk: MIN_SDK,
      apkUrl: 'https://github.com/winlin926/dsh-carry/releases/download/v1.2.3/dsh-carry-v1.2.3.apk',
      size: 3,
      sha256: SHA_ABC,
      signerSha256: SIGNER,
      publishedAt: '2026-01-01T19:04:05.000Z',
      notes: NOTES,
    })
    const json = serializeUpdateManifest(manifest)
    expect(json.endsWith('\n')).toBe(true)
    expect(json).toBe(serializeUpdateManifest(buildUpdateManifest(baseInput(apk))))
    const parsed = JSON.parse(json)
    expect(Object.keys(parsed)).toEqual([
      'schemaVersion',
      'packageId',
      'versionCode',
      'versionName',
      'minSdk',
      'apkUrl',
      'size',
      'sha256',
      'signerSha256',
      'publishedAt',
      'notes',
    ])
    expect(Object.keys(parsed.notes)).toEqual(['zh', 'en'])
    expect(json).toBe(`${JSON.stringify(parsed, null, 2)}\n`)
  })

  it('allows overriding the release tag in apkUrl', () => {
    const manifest = assembleUpdateManifest({
      versionName: '1.2.3',
      versionCode: 10203,
      tag: 'v1.2.3-hotfix.1',
      size: 100,
      sha256: SHA_ABC,
      signerSha256: SIGNER,
      publishedAt: '2026-01-01T00:00:00Z',
      notes: NOTES,
    })
    expect(manifest.apkUrl).toBe(
      'https://github.com/winlin926/dsh-carry/releases/download/v1.2.3-hotfix.1/dsh-carry-v1.2.3.apk',
    )
    expect(manifest.publishedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('rejects bad size, hash, notes and timestamps', () => {
    const valid = {
      versionName: '1.2.3',
      versionCode: 10203,
      size: 100,
      sha256: SHA_ABC,
      signerSha256: SIGNER,
      publishedAt: '2026-01-01T00:00:00Z',
      notes: NOTES,
    }
    expect(() => assembleUpdateManifest({ ...valid, size: 0 })).toThrow(/APK size/)
    expect(() => assembleUpdateManifest({ ...valid, size: APK_MAX_BYTES + 1 })).toThrow(/APK size/)
    expect(() => assembleUpdateManifest({ ...valid, size: 1.5 })).toThrow(/APK size/)
    expect(() => assembleUpdateManifest({ ...valid, sha256: SHA_ABC.toUpperCase() })).toThrow(/sha256/)
    expect(() => assembleUpdateManifest({ ...valid, sha256: 'abc' })).toThrow(/sha256/)
    expect(() => assembleUpdateManifest({ ...valid, signerSha256: 'abc' })).toThrow(/signer SHA-256/)
    expect(() => assembleUpdateManifest({ ...valid, notes: { zh: '仅中文' } })).toThrow(/en summary/)
    expect(() => assembleUpdateManifest({ ...valid, notes: { zh: '  ', en: 'x' } })).toThrow(/zh summary/)
    expect(() => assembleUpdateManifest({ ...valid, notes: undefined })).toThrow(/zh and en/)
    expect(() => assembleUpdateManifest({ ...valid, publishedAt: '2026-01-01' })).toThrow(/ISO 8601/)
    expect(() => assembleUpdateManifest({ ...valid, publishedAt: 'not-a-date' })).toThrow(/ISO 8601/)
    expect(() => assembleUpdateManifest({ ...valid, versionCode: 1 })).toThrow(/does not match/)
    expect(() => assembleUpdateManifest({ ...valid, tag: '../evil' })).toThrow(/Invalid release tag/)
  })

  it('normalizes publishedAt to ISO UTC and defaults to now', () => {
    expect(normalizePublishedAt('2026-12-31T23:59:59.123Z')).toBe('2026-12-31T23:59:59.123Z')
    expect(normalizePublishedAt('2026-01-01T08:00:00+0800')).toBe('2026-01-01T00:00:00.000Z')
    expect(normalizePublishedAt(new Date('2026-06-01T00:00:00Z'))).toBe('2026-06-01T00:00:00.000Z')
    const now = normalizePublishedAt(undefined)
    expect(now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(Number.isNaN(Date.parse(now))).toBe(false)
    expect(() => normalizePublishedAt('2026-02-30T00:00:00Z')).toThrow(/not a valid date/)
    expect(() => normalizePublishedAt(new Date('invalid'))).toThrow(/not a valid date/)
    expect(() => normalizePublishedAt(123 as never)).toThrow(/ISO 8601/)
  })
})

describe('release notes extraction', () => {
  it('extracts the current Chinese-only latest section and provides a reasonable English fallback', () => {
    const markdown = [
      '# v1.2.3',
      '',
      '更新了插件简介，并统一了界面、配对提示与说明文档中的名称表述。',
      '',
      '# v1.2.2',
      '',
      '旧版本说明。',
      '',
    ].join('\n')
    expect(extractReleaseNotes(markdown, { version: '1.2.3' })).toEqual({
      zh: '更新了插件简介，并统一了界面、配对提示与说明文档中的名称表述。',
      en: 'Dsh Carry v1.2.3 has been released. See the Chinese release notes for details.',
    })
  })

  it('supports structured bilingual sections', () => {
    const markdown = [
      '# v1.2.3',
      '',
      '## 中文',
      '',
      '新增自动更新。',
      '',
      '- 双校验安装包',
      '',
      '## English',
      '',
      'Adds automatic updates.',
      '',
      '- Verifies the downloaded package twice',
      '',
      '# v1.2.2',
      '',
      'Old notes',
    ].join('\r\n')
    expect(extractReleaseNotes(markdown, { version: '1.2.3' })).toEqual({
      zh: '新增自动更新。\n\n- 双校验安装包',
      en: 'Adds automatic updates.\n\n- Verifies the downloaded package twice',
    })
  })

  it('keeps nested subheadings inside structured language sections', () => {
    const markdown = [
      '# v1.2.3',
      '',
      '## 中文',
      '',
      '### 修复',
      '',
      '- 修复问题',
      '',
      '## English',
      '',
      '### Fixes',
      '',
      '- Bug fixes',
    ].join('\n')
    expect(extractReleaseNotes(markdown, { version: '1.2.3' })).toEqual({
      zh: '### 修复\n\n- 修复问题',
      en: '### Fixes\n\n- Bug fixes',
    })
  })

  it('accepts emphasized language headings', () => {
    const markdown = ['# v1.2.3', '', '### *中文*', '', '中文说明', '', '### English', '', 'English notes'].join('\n')
    expect(extractReleaseNotes(markdown, { version: '1.2.3' })).toEqual({ zh: '中文说明', en: 'English notes' })
  })

  it('handles English-only notes with a Chinese fallback', () => {
    const markdown = '# v1.2.3\n\nAdds automatic updates.\n'
    expect(extractReleaseNotes(markdown, { version: '1.2.3' })).toEqual({
      zh: 'Dsh Carry v1.2.3 已发布，更新内容详见英文说明。',
      en: 'Adds automatic updates.',
    })
  })

  it('rejects mismatched versions, missing headings, empty bodies and empty bilingual sections', () => {
    expect(() => extractReleaseNotes('# v1.2.2\n\n旧说明', { version: '1.2.3' })).toThrow(/for v1.2.2, not v1.2.3/)
    expect(() => extractReleaseNotes('no heading here', { version: '1.2.3' })).toThrow(/must start with/)
    expect(() => extractReleaseNotes('# v1.2.3\n\n# v1.2.2\n\nold', { version: '1.2.3' })).toThrow(/is empty/)
    expect(() => extractReleaseNotes('# v1.2.3\n\n## 中文\n\n## English\n\nText', { version: '1.2.3' })).toThrow(
      /Chinese release notes section is empty/,
    )
  })

  it('reads markdown and JSON notes files without modifying them', () => {
    const markdown = '# v1.2.3\n\n更新说明。\n'
    const mdPath = tempFile('notes.md', markdown)
    expect(loadReleaseNotes(mdPath, { version: '1.2.3' })).toEqual({
      zh: '更新说明。',
      en: 'Dsh Carry v1.2.3 has been released. See the Chinese release notes for details.',
    })
    expect(readFileSync(mdPath, 'utf8')).toBe(markdown)

    const jsonPath = tempFile(
      'notes.json',
      JSON.stringify({ version: '1.2.3', notes: { zh: ' 中文 ', en: ' English ' } }),
    )
    expect(loadReleaseNotes(jsonPath, { version: '1.2.3' })).toEqual({ zh: '中文', en: 'English' })
    expect(() => loadReleaseNotes(jsonPath, { version: '9.9.9' })).toThrow(/for 1.2.3, not 9.9.9/)
    expect(() => loadReleaseNotes(join(dir, 'absent.md'))).toThrow(/not found/)
  })

  it('validates structured JSON notes', () => {
    expect(parseNotesJson('{"zh":"中","en":"En"}')).toEqual({ zh: '中', en: 'En' })
    expect(() => parseNotesJson('{bad')).toThrow(/JSON is invalid/)
    expect(() => parseNotesJson('[]')).toThrow(/must be an object/)
    expect(() => parseNotesJson('{"zh":"中"}')).toThrow(/en summary/)
    expect(() => parseNotesJson('{"zh":"中","en":""}')).toThrow(/en summary/)
    expect(() => parseNotesJson('{"zh":1,"en":"En"}')).toThrow(/zh summary/)
  })

  it('extracts CHANGELOG-style ## v<version> sections with preamble, date suffix, and nested headings', () => {
    const markdown = [
      '# 更新日志',
      '',
      '前言说明。',
      '',
      '## v1.3.5',
      '',
      '### 中文',
      '',
      '摘要。',
      '',
      '#### 修复',
      '',
      '- 修复甲',
      '',
      '### English',
      '',
      'Summary.',
      '',
      '#### Fixed',
      '',
      '- Fixed A',
      '',
      '## v1.3.4 — 2026-12-25',
      '',
      '旧版本。',
    ].join('\n')
    const section = extractReleaseSection(markdown, { version: '1.3.5' })
    expect(section.version).toBe('1.3.5')
    expect(section.heading).toBe('## v1.3.5')
    expect(section.body).not.toContain('前言说明')
    expect(section.body).not.toContain('旧版本')
    expect(extractReleaseNotes(markdown, { version: '1.3.5' })).toEqual({
      zh: '摘要。\n\n#### 修复\n\n- 修复甲',
      en: 'Summary.\n\n#### Fixed\n\n- Fixed A',
    })
    const dated = '# 更新日志\n\n## v1.3.4 — 2026-12-25\n\n旧版本内容。\n\n## v1.3.3 — 2026-12-24\n\n更旧。\n'
    expect(extractReleaseSection(dated, { version: '1.3.4' })).toEqual({
      version: '1.3.4',
      heading: '## v1.3.4 — 2026-12-25',
      body: '旧版本内容。',
    })
  })

  it('extracts from the repository CHANGELOG.md without altering it', () => {
    const changelogPath = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url))
    const before = readFileSync(changelogPath, 'utf8')
    const version = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version
    const notes = loadReleaseNotes(changelogPath, { version })
    expect(notes.zh.length).toBeGreaterThan(0)
    expect(notes.en.length).toBeGreaterThan(0)
    expect(notes.zh).not.toBe(fallbackChinese(version))
    expect(notes.en).not.toBe(fallbackEnglish(version))
    expect(before).toContain(`## v${version}`)
    expect(readFileSync(changelogPath, 'utf8')).toBe(before)
  })
})

describe('CLI', () => {
  function run(args: string[]) {
    return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
  }

  it('prints a valid manifest with --dry-run and writes nothing', () => {
    const apk = tempFile('cli.apk', 'abc')
    const notes = tempFile('cli-notes.md', '# v1.2.3\n\n中文摘要。\n\n## English\n\nEnglish summary.\n')
    const output = join(dir, 'nested', 'android-update.json')
    const coloned = SIGNER.toUpperCase().match(/.{2}/g)!.join(':')
    const result = run([
      '--apk',
      apk,
      '--signer-sha256',
      coloned,
      '--version-name',
      '1.2.3',
      '--version-code',
      '10203',
      '--notes-file',
      notes,
      '--published-at',
      '2026-01-02T03:04:05+08:00',
      '--output',
      output,
      '--dry-run',
    ])
    expect(result.status, result.stderr).toBe(0)
    const manifest = JSON.parse(result.stdout)
    expect(manifest.versionCode).toBe(10203)
    expect(manifest.size).toBe(3)
    expect(manifest.sha256).toBe(SHA_ABC)
    expect(manifest.signerSha256).toBe(SIGNER)
    expect(manifest.apkUrl).toBe('https://github.com/winlin926/dsh-carry/releases/download/v1.2.3/dsh-carry-v1.2.3.apk')
    expect(manifest.notes).toEqual({ zh: '中文摘要。', en: 'English summary.' })
    expect(manifest.publishedAt).toBe('2026-01-01T19:04:05.000Z')
    expect(existsSync(output)).toBe(false)
  })

  it('writes the manifest to --output and supports a tag override', () => {
    const apk = tempFile('cli.apk', 'abc')
    const notes = tempFile('cli-notes.json', JSON.stringify(NOTES))
    const output = join(dir, 'out', 'android-update.json')
    const result = run([
      '--apk',
      apk,
      `--signer-sha256=${SIGNER}`,
      '--version-name',
      '1.2.3',
      '--tag',
      'v1.2.3-custom',
      '--notes-file',
      notes,
      '--output',
      output,
    ])
    expect(result.status, result.stderr).toBe(0)
    const text = readFileSync(output, 'utf8')
    const manifest = JSON.parse(text)
    expect(text).toBe(serializeUpdateManifest(manifest))
    expect(manifest.versionCode).toBe(10203)
    expect(manifest.apkUrl).toBe(
      'https://github.com/winlin926/dsh-carry/releases/download/v1.2.3-custom/dsh-carry-v1.2.3.apk',
    )
    expect(manifest.publishedAt).toMatch(/Z$/)
    expect(manifest.notes).toEqual(NOTES)
  })

  it('passes signer through ANDROID_SIGNER_SHA256 and fails cleanly on bad input', () => {
    const apk = tempFile('cli.apk', 'abc')
    const notes = tempFile('cli-notes.json', JSON.stringify(NOTES))
    const env = { ...process.env, ANDROID_SIGNER_SHA256: SIGNER }
    const ok = spawnSync(
      process.execPath,
      [SCRIPT, '--apk', apk, '--version-name', '1.2.3', '--notes-file', notes, '--dry-run'],
      { encoding: 'utf8', env },
    )
    expect(ok.status, ok.stderr).toBe(0)
    expect(JSON.parse(ok.stdout).signerSha256).toBe(SIGNER)

    const missingSigner = run(['--apk', apk, '--version-name', '1.2.3', '--notes-file', notes, '--dry-run'])
    expect(missingSigner.status).not.toBe(0)
    expect(missingSigner.stderr).toContain('Missing --signer-sha256')

    const badSigner = run([
      '--apk',
      apk,
      '--signer-sha256',
      'nope',
      '--version-name',
      '1.2.3',
      '--notes-file',
      notes,
      '--dry-run',
    ])
    expect(badSigner.status).not.toBe(0)
    expect(badSigner.stderr).toContain('64 hexadecimal')

    const mismatch = run([
      '--apk',
      apk,
      '--signer-sha256',
      SIGNER,
      '--version-name',
      '1.2.3',
      '--version-code',
      '1',
      '--notes-file',
      notes,
      '--dry-run',
    ])
    expect(mismatch.status).not.toBe(0)
    expect(mismatch.stderr).toContain('does not match versionName')

    const unknown = run(['--bogus', 'x'])
    expect(unknown.status).not.toBe(0)
    expect(unknown.stderr).toContain('Unknown option')
  })

  it('exposes the default APK location', () => {
    expect(DEFAULT_APK_PATH).toBe('android/app/build/outputs/apk/release/app-release.apk')
  })
})

it.each(cases)('validates the Android wire contract $field ($valid, case %#)', ({ field, value, repeat, valid }) => {
  const manifest = buildUpdateManifest(baseInput(tempFile('client.apk', 'abc')))
  const target = field.startsWith('notes.') ? manifest.notes : manifest
  const key = field.split('.').at(-1)!
  if (value === null) Reflect.deleteProperty(target, key)
  else Reflect.set(target, key, typeof value === 'string' ? value.repeat(repeat ?? 1) : value)
  for (const parse of [serializeUpdateManifest, parseAndroidReleaseManifest]) {
    if (valid) expect(() => parse(manifest)).not.toThrow()
    else expect(() => parse(manifest)).toThrow()
  }
})
