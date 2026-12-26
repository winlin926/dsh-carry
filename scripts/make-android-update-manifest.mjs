import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const UPDATE_MANIFEST_SCHEMA_VERSION = 1
import {
  ANDROID_APP_PACKAGE_ID as PACKAGE_ID,
  ANDROID_APK_MAX_BYTES as APK_MAX_BYTES,
  MAX_NOTES_CHARS,
  VERSION_NAME_PATTERN,
  readAndroidManifest,
} from '../src/shared/android-manifest.ts'
export { PACKAGE_ID, APK_MAX_BYTES }
export const MIN_SDK = 26
export const RELEASE_REPOSITORY = 'winlin926/dsh-carry'
export const DEFAULT_APK_PATH = 'android/app/build/outputs/apk/release/app-release.apk'
export const DEFAULT_NOTES_PATH = 'CHANGELOG.md'
export const DEFAULT_OUTPUT_PATH = 'android-update.json'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TAG_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/

function fail(message) {
  throw new Error(message)
}

export function normalizeSignerSha256(raw) {
  if (typeof raw !== 'string') fail('signer SHA-256 must be a string')
  const normalized = raw.trim().replaceAll(':', '').toLowerCase()
  if (!SHA256_PATTERN.test(normalized)) {
    fail('signer SHA-256 must contain exactly 64 hexadecimal characters (colons allowed)')
  }
  return normalized
}

export function computeVersionCode(versionName) {
  if (typeof versionName !== 'string' || !VERSION_NAME_PATTERN.test(versionName)) {
    fail(`Invalid versionName: ${String(versionName)} (expected e.g. 1.2.3 with optional -prerelease/+build)`)
  }
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(versionName)
  if (!match) fail(`Invalid versionName: ${versionName} (expected major.minor.patch with optional -prerelease/+build)`)
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (minor > 99 || patch > 99) {
    fail(`versionCode formula requires minor and patch <= 99, got ${versionName}`)
  }
  const code = major * 10000 + minor * 100 + patch
  if (!Number.isSafeInteger(code) || code <= 0 || code > 2147483647) {
    fail(`Invalid Android versionCode ${code} for ${versionName}`)
  }
  return code
}

export function validateVersion(versionName, versionCode) {
  const expected = computeVersionCode(versionName)
  if (!Number.isInteger(versionCode) || versionCode <= 0 || versionCode > 2147483647) {
    fail(`versionCode must be a positive 32-bit integer, got ${String(versionCode)}`)
  }
  if (versionCode !== expected) {
    fail(`versionCode ${versionCode} does not match versionName ${versionName} (expected ${expected})`)
  }
  return versionCode
}

export function normalizeTag(tag) {
  if (typeof tag !== 'string' || !TAG_PATTERN.test(tag)) {
    fail(`Invalid release tag: ${String(tag)}`)
  }
  return tag
}

export function normalizePublishedAt(value) {
  if (value === undefined || value === null || value === '') return new Date().toISOString()
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) fail('publishedAt is not a valid date')
    return value.toISOString()
  }
  if (typeof value !== 'string') fail('publishedAt must be an ISO 8601 string')
  const input = value.trim()
  const isoPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|([+-])(\d{2}):?(\d{2}))$/
  const parts = isoPattern.exec(input)
  if (!parts) fail(`publishedAt must be an ISO 8601 timestamp with UTC offset: ${value}`)
  const [year, month, day, hour, minute, second] = parts.slice(1, 7).map((part) => Number(part ?? 0))
  const offsetHour = Number(parts[8] ?? 0)
  const offsetMinute = Number(parts[9] ?? 0)
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  ) {
    fail(`publishedAt is not a valid date: ${value}`)
  }
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) fail(`publishedAt is not a valid date: ${value}`)
  return date.toISOString()
}

export function inspectApk(apkPath) {
  if (typeof apkPath !== 'string' || apkPath.trim() === '') fail('APK path is required')
  const path = resolve(apkPath)
  if (!existsSync(path)) fail(`APK not found: ${path}`)
  const stats = statSync(path)
  if (!stats.isFile()) fail(`APK path is not a regular file: ${path}`)
  if (stats.size <= 0) fail(`APK is empty: ${path}`)
  if (stats.size > APK_MAX_BYTES) {
    fail(`APK is ${stats.size} bytes, exceeding the ${APK_MAX_BYTES}-byte (160 MiB) limit`)
  }
  const bytes = readFileSync(path)
  if (bytes.length !== stats.size) fail(`APK changed while reading: ${path}`)
  if (bytes.length > APK_MAX_BYTES) fail(`APK exceeds the ${APK_MAX_BYTES}-byte (160 MiB) limit`)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  return { size: bytes.length, sha256 }
}

function normalizeNotes(notes) {
  if (!notes || typeof notes !== 'object') fail('Release notes must contain zh and en strings')
  const zh = typeof notes.zh === 'string' ? notes.zh.trim() : ''
  const en = typeof notes.en === 'string' ? notes.en.trim() : ''
  if (!zh) fail('Release notes are missing a non-empty zh summary')
  if (!en) fail('Release notes are missing a non-empty en summary')
  if (notes.zh.length > MAX_NOTES_CHARS || notes.en.length > MAX_NOTES_CHARS) fail('Release notes summary is too long')
  return { zh, en }
}

export function fallbackEnglish(versionName) {
  const label = versionName ? `Dsh Carry v${versionName}` : 'Dsh Carry'
  return `${label} has been released. See the Chinese release notes for details.`
}

export function fallbackChinese(versionName) {
  const label = versionName ? `Dsh Carry v${versionName}` : 'Dsh Carry'
  return `${label} 已发布，更新内容详见英文说明。`
}

function languageOf(label) {
  const key = label
    .trim()
    .toLowerCase()
    .replace(/^\*+|\*+$/g, '')
    .replace(/[\s_]+/g, '-')
  if (['zh', 'zh-cn', 'zh-hans', 'cn', 'chinese', '中文', '简体中文'].includes(key)) return 'zh'
  if (['en', 'en-us', 'en-gb', 'english', '英文', '英语'].includes(key)) return 'en'
  return null
}

const RELEASE_HEADING_PATTERN = /^(#{1,2})\s+v([0-9A-Za-z.+-]+)(?:\s+[—–-]\s+.*)?\s*$/

export function extractReleaseSection(markdown, options = {}) {
  if (typeof markdown !== 'string') fail('Release notes must be a string')
  const versionName = options.version ?? null
  const lines = markdown
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  let start = -1
  let match = null
  for (let i = 0; i < lines.length; i++) {
    const candidate = RELEASE_HEADING_PATTERN.exec(lines[i])
    if (candidate) {
      start = i
      match = candidate
      break
    }
  }
  if (start < 0 || !match) fail('Release notes must start with a "# v<version>" or "## v<version>" heading')
  const level = match[1].length
  const headingVersion = match[2]
  const heading = lines[start]
  const boundary = new RegExp(`^#{1,${level}}\\s+\\S`)
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (boundary.test(lines[i])) {
      end = i
      break
    }
  }
  if (versionName && headingVersion !== versionName) {
    fail(`Latest release notes are for v${headingVersion}, not v${versionName}`)
  }
  const body = lines
    .slice(start + 1, end)
    .join('\n')
    .trim()
  if (!body) fail(`Release notes section ${heading} is empty`)
  return { version: headingVersion, heading, body }
}

export function extractReleaseNotes(markdown, options = {}) {
  const versionName = options.version ?? null
  const { version: headingVersion, body } = extractReleaseSection(markdown, options)

  const sections = new Map()
  let currentLanguage = null
  let seenLanguageHeading = false
  let buffer = []
  const preamble = []
  const flush = () => {
    if (currentLanguage && !sections.has(currentLanguage)) {
      sections.set(currentLanguage, buffer.join('\n').trim())
    }
  }
  for (const line of body.split('\n')) {
    const sub = /^#{2,6}\s+(.+?)\s*$/.exec(line)
    if (sub) {
      const language = languageOf(sub[1])
      if (language) {
        flush()
        seenLanguageHeading = true
        currentLanguage = language
        buffer = []
        continue
      }
      if (seenLanguageHeading) {
        if (currentLanguage) buffer.push(line)
        continue
      }
      preamble.push(line)
      continue
    }
    if (currentLanguage) buffer.push(line)
    else if (!seenLanguageHeading) preamble.push(line)
  }
  flush()
  const preambleText = preamble.join('\n').trim()
  if (preambleText && sections.size > 0 && !sections.has('zh')) sections.set('zh', preambleText)

  const zh = sections.get('zh') ?? ''
  const en = sections.get('en') ?? ''
  if (sections.size > 0) {
    if (sections.has('zh') && !zh) fail('Chinese release notes section is empty')
    if (sections.has('en') && !en) fail('English release notes section is empty')
    if (zh && en) return { zh, en }
    if (zh) return { zh, en: fallbackEnglish(versionName ?? headingVersion) }
    if (en) return { zh: fallbackChinese(versionName ?? headingVersion), en }
  }
  if (/[\u3400-\u9fff]/.test(body)) {
    return { zh: body, en: fallbackEnglish(versionName ?? headingVersion) }
  }
  return { zh: fallbackChinese(versionName ?? headingVersion), en: body }
}

export function parseNotesJson(json, options = {}) {
  let parsed
  try {
    parsed = JSON.parse(json)
  } catch (error) {
    fail(`Release notes JSON is invalid: ${error.message}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('Release notes JSON must be an object with zh and en strings')
  }
  const source = parsed.notes && typeof parsed.notes === 'object' ? parsed.notes : parsed
  const versionName = options.version ?? null
  const declaredVersion = parsed.versionName ?? parsed.version
  if (versionName && typeof declaredVersion === 'string' && declaredVersion !== versionName) {
    fail(`Release notes JSON is for ${declaredVersion}, not ${versionName}`)
  }
  return normalizeNotes(source)
}

export function loadReleaseNotes(notesFile, options = {}) {
  if (typeof notesFile !== 'string' || notesFile.trim() === '') fail('Release notes file is required')
  const path = resolve(notesFile)
  if (!existsSync(path)) fail(`Release notes file not found: ${path}`)
  const text = readFileSync(path, 'utf8')
  if (extname(path).toLowerCase() === '.json') return parseNotesJson(text, options)
  return extractReleaseNotes(text, options)
}

export function assembleUpdateManifest(input) {
  if (!input || typeof input !== 'object') fail('Manifest input is required')
  const { versionName, versionCode, tag, size, sha256, publishedAt } = input
  validateVersion(versionName, versionCode)
  if ('minSdk' in input && input.minSdk !== MIN_SDK) fail(`minSdk must match the Android build (${MIN_SDK})`)
  const releaseTag = normalizeTag(tag ?? `v${versionName}`)
  if (!Number.isInteger(size) || size < 1 || size > APK_MAX_BYTES) {
    fail(`APK size must be an integer in 1..${APK_MAX_BYTES}, got ${String(size)}`)
  }
  if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) {
    fail('APK sha256 must be 64 lowercase hexadecimal characters')
  }
  const signerSha256 = normalizeSignerSha256(input.signerSha256)
  const notes = normalizeNotes(input.notes)
  const timestamp = normalizePublishedAt(publishedAt)
  return readAndroidManifest({
    schemaVersion: UPDATE_MANIFEST_SCHEMA_VERSION,
    packageId: PACKAGE_ID,
    versionCode,
    versionName,
    minSdk: MIN_SDK,
    apkUrl: `https://github.com/${RELEASE_REPOSITORY}/releases/download/${releaseTag}/dsh-carry-v${versionName}.apk`,
    size,
    sha256,
    signerSha256,
    publishedAt: timestamp,
    notes,
  })
}

export function serializeUpdateManifest(manifest) {
  normalizeNotes(manifest.notes)
  const ordered = readAndroidManifest(manifest)
  return `${JSON.stringify(ordered, null, 2)}\n`
}

export function buildUpdateManifest(input) {
  if (!input || typeof input !== 'object') fail('Manifest input is required')
  const apk = inspectApk(input.apkPath)
  return assembleUpdateManifest({
    ...('minSdk' in input ? { minSdk: input.minSdk } : {}),
    versionName: input.versionName,
    versionCode: input.versionCode,
    tag: input.tag,
    size: apk.size,
    sha256: apk.sha256,
    signerSha256: input.signerSha256,
    publishedAt: input.publishedAt,
    notes: input.notes,
  })
}

const USAGE = [
  'Usage: node scripts/make-android-update-manifest.mjs [options]',
  '',
  'Options:',
  `  --apk <path>             Signed APK (default: ${DEFAULT_APK_PATH})`,
  '  --signer-sha256 <hex>    Signer #1 certificate SHA-256 (or env ANDROID_SIGNER_SHA256)',
  '  --version-name <name>    Android versionName (default: package.json version)',
  '  --version-code <code>    Android versionCode (default: major*10000+minor*100+patch)',
  '  --tag <tag>              Release tag used in apkUrl (default: v<versionName>)',
  `  --notes-file <path>      Markdown or JSON notes (default: ${DEFAULT_NOTES_PATH})`,
  '  --published-at <iso>     ISO 8601 timestamp (default: now, normalized to UTC)',
  `  --output <path>          Output file (default: ${DEFAULT_OUTPUT_PATH})`,
  '  --dry-run, --stdout      Print the manifest to stdout and do not write a file',
  '  -h, --help               Show this help',
].join('\n')

function parseCli(argv, env = process.env) {
  const flags = new Map()
  let dryRun = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry-run' || arg === '--stdout') {
      dryRun = true
      continue
    }
    if (arg === '--help' || arg === '-h') return { help: true }
    if (!arg.startsWith('--')) fail(`Unexpected argument: ${arg}\n\n${USAGE}`)
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(0, eq) : arg
    let value
    if (eq >= 0) value = arg.slice(eq + 1)
    else {
      value = argv[++i]
      if (value === undefined) fail(`Missing value for ${name}`)
    }
    flags.set(name, value)
  }
  const allowed = new Set([
    '--apk',
    '--signer-sha256',
    '--version-name',
    '--version-code',
    '--tag',
    '--notes-file',
    '--published-at',
    '--output',
  ])
  for (const name of flags.keys()) if (!allowed.has(name)) fail(`Unknown option: ${name}\n\n${USAGE}`)

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const versionName = flags.get('--version-name') ?? pkg.version
  const versionCodeRaw = flags.get('--version-code')
  const versionCode =
    versionCodeRaw === undefined
      ? computeVersionCode(versionName)
      : /^\d+$/.test(versionCodeRaw)
        ? Number(versionCodeRaw)
        : NaN
  const signerRaw = flags.get('--signer-sha256') ?? env.ANDROID_SIGNER_SHA256 ?? ''
  if (!signerRaw) fail('Missing --signer-sha256 (or ANDROID_SIGNER_SHA256)')
  const notesFile = flags.get('--notes-file')
  return {
    help: false,
    dryRun,
    apkPath: flags.get('--apk') ? resolve(flags.get('--apk')) : join(ROOT, DEFAULT_APK_PATH),
    signerSha256: signerRaw,
    versionName,
    versionCode,
    tag: flags.get('--tag') ?? `v${versionName}`,
    notesFile: notesFile ? resolve(notesFile) : join(ROOT, DEFAULT_NOTES_PATH),
    publishedAt: flags.get('--published-at'),
    outputPath: flags.get('--output') ? resolve(flags.get('--output')) : join(ROOT, DEFAULT_OUTPUT_PATH),
  }
}

export function runCli(argv, env = process.env) {
  const options = parseCli(argv, env)
  if (options.help) {
    console.log(USAGE)
    return null
  }
  const notes = loadReleaseNotes(options.notesFile, { version: options.versionName })
  const manifest = buildUpdateManifest({
    apkPath: options.apkPath,
    signerSha256: options.signerSha256,
    versionName: options.versionName,
    versionCode: options.versionCode,
    tag: options.tag,
    publishedAt: options.publishedAt,
    notes,
  })
  const json = serializeUpdateManifest(manifest)
  if (options.dryRun) {
    process.stdout.write(json)
    return manifest
  }
  mkdirSync(dirname(options.outputPath), { recursive: true })
  writeFileSync(options.outputPath, json, 'utf8')
  console.log(`Wrote ${options.outputPath} (${manifest.size} bytes, sha256 ${manifest.sha256})`)
  return manifest
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli(process.argv.slice(2))
  } catch (error) {
    console.error(`make-android-update-manifest: ${error.message}`)
    process.exitCode = 1
  }
}
