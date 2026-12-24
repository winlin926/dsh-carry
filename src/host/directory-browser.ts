import { access, mkdir, opendir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, posix, resolve, win32 } from 'node:path'
import {
  LocalizedManageError,
  type HostDirectoryCreateResult,
  type HostDirectoryDrive,
  type HostDirectoryEntry,
  type HostDirectoryListing,
  type HostDirectoryQuickLink,
  type LocalizedText,
} from '../shared/manage-contract.js'

const DEFAULT_MAX_ENTRIES = 1000
const DRIVES_CACHE_TTL_MS = 10_000
const WINDOWS_RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i
const WINDOWS_DRIVE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

export interface HostDirectoryOptions {
  platform?: NodeJS.Platform
  homeDir?: string
  maxEntries?: number
  detectDrives?: () => Promise<HostDirectoryDrive[]>
}

interface ListingCandidate {
  name: string
  isDirectory: boolean
  isSymbolicLink: boolean
}

let cachedDrives: { expiresAt: number; drives: HostDirectoryDrive[] } | undefined

export function resetDrivesCacheForTests(): void {
  cachedDrives = undefined
}

/** Normalize user-entered Windows bare drive syntax (`d:` -> `D:\`) before validation. */
export function normalizePathInput(raw: string, platform: NodeJS.Platform = process.platform): string {
  const trimmed = raw.trim()
  if (platform === 'win32' && /^[A-Za-z]:$/.test(trimmed)) {
    return `${trimmed[0]!.toUpperCase()}:\\`
  }
  return trimmed
}

/**
 * Only accept fully qualified host paths so relative or drive-less forms never resolve against the
 * Host process's current working directory.
 */
export function fullyQualifiedPath(input: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!input || input.includes('\0')) return false
  if (platform === 'win32') {
    return win32.isAbsolute(input) && /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/.test(input)
  }
  return posix.isAbsolute(input)
}

export function validateDirectoryName(
  name: string,
  platform: NodeJS.Platform = process.platform,
): LocalizedText | null {
  if (!name) {
    return { zh: '请输入文件夹名称。', en: 'Enter a folder name.' }
  }
  if (name.length > 255) {
    return { zh: '文件夹名称过长。', en: 'Folder name is too long.' }
  }
  if (name === '.' || name === '..' || /[/\\\x00-\x1f\x7f]/.test(name)) {
    return {
      zh: '文件夹名称不能包含路径分隔符或特殊控制字符。',
      en: 'Folder name cannot contain path separators or control characters.',
    }
  }
  if (platform === 'win32') {
    if (/[:*?"<>|]/.test(name)) {
      return { zh: '文件夹名称不能包含 : * ? " < > |', en: 'Folder name cannot contain : * ? " < > |' }
    }
    if (/[. ]$/.test(name)) {
      return { zh: '文件夹名称不能以句点或空格结尾。', en: 'Folder name cannot end with a dot or space.' }
    }
    if (WINDOWS_RESERVED_NAME.test(name)) {
      return {
        zh: '该名称为系统保留名称，请换一个名称。',
        en: 'This name is reserved by Windows. Choose another name.',
      }
    }
  }
  return null
}

function isHiddenEntry(name: string, platform: NodeJS.Platform): boolean {
  if (name.startsWith('.')) return true
  if (platform === 'win32' && name.startsWith('$')) return true
  return false
}

function pathApi(platform: NodeJS.Platform) {
  return platform === 'win32' ? win32 : posix
}

function buildCrumbs(target: string, platform: NodeJS.Platform): HostDirectoryEntry[] {
  const api = pathApi(platform)
  const crumbs: HostDirectoryEntry[] = []
  let current = target
  for (;;) {
    const parent = api.dirname(current)
    const isRoot = parent === current
    let label = isRoot ? current : api.basename(current)
    if (isRoot && platform === 'win32' && /^[A-Za-z]:\\$/.test(label)) {
      label = label.slice(0, 2)
    }
    crumbs.unshift({ name: label, path: current, hidden: false })
    if (isRoot) return crumbs
    current = parent
  }
}

function boundedInsert(window: ListingCandidate[], candidate: ListingCandidate, keep: number): boolean {
  if (window.length === keep && candidate.name.localeCompare(window[window.length - 1]!.name) >= 0) {
    return true
  }
  let lo = 0
  let hi = window.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (candidate.name.localeCompare(window[mid]!.name) < 0) hi = mid
    else lo = mid + 1
  }
  window.splice(lo, 0, candidate)
  if (window.length <= keep) return false
  window.pop()
  return true
}

export async function detectWindowsDrives(): Promise<HostDirectoryDrive[]> {
  const now = Date.now()
  if (cachedDrives && cachedDrives.expiresAt > now) {
    return cachedDrives.drives
  }
  const results = await Promise.all(
    WINDOWS_DRIVE_LETTERS.map(async (letter) => {
      const root = `${letter}:\\`
      try {
        await access(root)
        return { label: `${letter}:`, path: root }
      } catch {
        return null
      }
    }),
  )
  const drives = results.filter((item): item is HostDirectoryDrive => item !== null)
  cachedDrives = { expiresAt: now + DRIVES_CACHE_TTL_MS, drives }
  return drives
}

async function detectQuickLinks(home: string, platform: NodeJS.Platform): Promise<HostDirectoryQuickLink[]> {
  const api = pathApi(platform)
  const links: HostDirectoryQuickLink[] = [{ kind: 'home', path: home }]
  const candidates: Array<{ kind: 'desktop' | 'documents'; path: string }> = [
    { kind: 'desktop', path: api.join(home, 'Desktop') },
    { kind: 'documents', path: api.join(home, 'Documents') },
  ]
  const verified = await Promise.all(
    candidates.map(async (item) => {
      try {
        const info = await stat(item.path)
        return info.isDirectory() ? item : null
      } catch {
        return null
      }
    }),
  )
  for (const item of verified) {
    if (item) links.push(item)
  }
  if (platform !== 'win32') {
    links.push({ kind: 'root', path: '/' })
  }
  return links
}

function errorCodeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

function mapListError(error: unknown): LocalizedManageError {
  const code = errorCodeOf(error)
  if (code === 'ENOENT') {
    return new LocalizedManageError(
      'DIRECTORY_NOT_FOUND',
      '找不到该路径，请检查后重试。',
      'Folder not found. Check the path and try again.',
      404,
    )
  }
  if (code === 'ENOTDIR') {
    return new LocalizedManageError('INVALID_INPUT', '指定路径不是文件夹。', 'The specified path is not a folder.', 400)
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return new LocalizedManageError(
      'DIRECTORY_UNREADABLE',
      '没有权限访问该目录。',
      'Permission denied for this folder.',
      403,
    )
  }
  return new LocalizedManageError('DIRECTORY_UNREADABLE', '无法读取该目录内容。', 'Could not read this folder.', 400)
}

export async function listHostDirectories(
  rawPath?: string,
  options: HostDirectoryOptions = {},
): Promise<HostDirectoryListing> {
  const platform = options.platform ?? process.platform
  const separator: '\\' | '/' = platform === 'win32' ? '\\' : '/'
  const home = resolve(options.homeDir ?? homedir())
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES)

  let target = home
  if (rawPath !== undefined && rawPath.trim() !== '') {
    const normalized = normalizePathInput(rawPath, platform)
    if (!fullyQualifiedPath(normalized, platform)) {
      throw new LocalizedManageError(
        'INVALID_INPUT',
        platform === 'win32' ? '请输入完整的绝对路径（例如 C:\\Users\\...）。' : '请输入以 / 开头的绝对路径。',
        platform === 'win32'
          ? 'Enter a full absolute path (for example, C:\\Users\\...).'
          : 'Enter an absolute path starting with /.',
        400,
      )
    }
    target = resolve(normalized)
  }

  const keep = maxEntries + 1
  const window: ListingCandidate[] = []
  let evicted = false

  try {
    const dir = await opendir(target)
    try {
      for await (const dirent of dir) {
        if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue
        const candidate: ListingCandidate = {
          name: dirent.name,
          isDirectory: dirent.isDirectory(),
          isSymbolicLink: dirent.isSymbolicLink(),
        }
        if (boundedInsert(window, candidate, keep)) evicted = true
      }
    } finally {
      await dir.close().catch(() => {})
    }
  } catch (error) {
    throw mapListError(error)
  }

  const entries: HostDirectoryEntry[] = []
  let truncated = evicted
  for (const candidate of window) {
    const full = join(target, candidate.name)
    let enterable = candidate.isDirectory
    if (!enterable && candidate.isSymbolicLink) {
      try {
        enterable = (await stat(full)).isDirectory()
      } catch {
        enterable = false
      }
    }
    if (!enterable) continue
    if (entries.length >= maxEntries) {
      truncated = true
      break
    }
    entries.push({
      name: candidate.name,
      path: full,
      hidden: isHiddenEntry(candidate.name, platform),
    })
  }

  const [quickLinks, detectedDrives] = await Promise.all([
    detectQuickLinks(home, platform),
    platform === 'win32' ? (options.detectDrives ?? detectWindowsDrives)() : Promise.resolve<HostDirectoryDrive[]>([]),
  ])

  const drives = [...detectedDrives]
  if (platform === 'win32') {
    const currentDriveMatch = /^([A-Za-z]):[\\/]/.exec(target)
    if (currentDriveMatch) {
      const label = `${currentDriveMatch[1]!.toUpperCase()}:`
      if (!drives.some((d) => d.label.toUpperCase() === label)) {
        drives.push({ label, path: `${label}\\` })
        drives.sort((a, b) => a.label.localeCompare(b.label))
      }
    }
  }

  const parent = dirname(target)
  return {
    path: target,
    parentPath: parent === target ? null : parent,
    home,
    separator,
    crumbs: buildCrumbs(target, platform),
    quickLinks,
    drives,
    entries,
    truncated,
  }
}

export async function createHostDirectory(
  rawParentPath: string,
  rawName: string,
  options: HostDirectoryOptions = {},
): Promise<HostDirectoryCreateResult> {
  const platform = options.platform ?? process.platform
  const normalizedParent = normalizePathInput(rawParentPath, platform)
  if (!fullyQualifiedPath(normalizedParent, platform)) {
    throw new LocalizedManageError(
      'INVALID_INPUT',
      '上级目录必须是有效的绝对路径。',
      'Parent folder must be a valid absolute path.',
      400,
    )
  }
  const name = rawName.trim()
  const invalid = validateDirectoryName(name, platform)
  if (invalid) {
    throw new LocalizedManageError('INVALID_INPUT', invalid.zh, invalid.en, 400)
  }

  const parent = resolve(normalizedParent)
  const target = join(parent, name)
  try {
    await mkdir(target)
    return { path: target, name }
  } catch (error) {
    const code = errorCodeOf(error)
    if (code === 'EEXIST') {
      throw new LocalizedManageError(
        'DIRECTORY_EXISTS',
        '同名文件夹已存在。',
        'A folder with this name already exists.',
        409,
      )
    }
    if (code === 'ENOENT') {
      throw new LocalizedManageError('DIRECTORY_NOT_FOUND', '上级目录不存在。', 'Parent folder does not exist.', 404)
    }
    if (code === 'EACCES' || code === 'EPERM') {
      throw new LocalizedManageError(
        'DIRECTORY_CREATE_FAILED',
        '没有权限在此目录下创建文件夹。',
        'Permission denied to create a folder here.',
        403,
      )
    }
    throw new LocalizedManageError(
      'DIRECTORY_CREATE_FAILED',
      '创建文件夹失败，请稍后重试。',
      'Could not create the folder. Try again.',
      400,
    )
  }
}
