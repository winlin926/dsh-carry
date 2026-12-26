import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createHostDirectory,
  fullyQualifiedPath,
  listHostDirectories,
  normalizePathInput,
  resetDrivesCacheForTests,
  validateDirectoryName,
} from '../src/host/directory-browser.js'
import { LocalizedManageError } from '../src/shared/manage-contract.js'

const tempDirs: string[] = []
function makeTempDir(prefix = 'dsh-rc-dir-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  resetDrivesCacheForTests()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('directory-browser path and name validation', () => {
  it('accepts only fully qualified paths on Windows and POSIX', () => {
    expect(fullyQualifiedPath('C:\\Users\\admin', 'win32')).toBe(true)
    expect(fullyQualifiedPath('D:/Projects', 'win32')).toBe(true)
    for (const value of [
      '\\\\server\\share\\sub',
      '/\\server/share',
      '\\\\?\\C:\\tmp',
      '\\\\.\\pipe\\x',
      'C:\\NUL',
      'C:\\doc:meta',
    ]) {
      expect(fullyQualifiedPath(value, 'win32')).toBe(false)
    }
    expect(fullyQualifiedPath('\\Users\\admin', 'win32')).toBe(false)
    expect(fullyQualifiedPath('/Users/admin', 'win32')).toBe(false)
    expect(fullyQualifiedPath('C:relative', 'win32')).toBe(false)
    expect(fullyQualifiedPath('\\\\server', 'win32')).toBe(false)
    expect(fullyQualifiedPath('relative/dir', 'win32')).toBe(false)

    expect(fullyQualifiedPath('/home/user', 'linux')).toBe(true)
    expect(fullyQualifiedPath('/', 'linux')).toBe(true)
    expect(fullyQualifiedPath('home/user', 'linux')).toBe(false)
    expect(fullyQualifiedPath('/bad\0path', 'linux')).toBe(false)
  })

  it('normalizes bare Windows drive inputs into drive roots', () => {
    expect(normalizePathInput(' d: ', 'win32')).toBe('D:\\')
    expect(normalizePathInput('C:\\Users', 'win32')).toBe('C:\\Users')
    expect(normalizePathInput('d:', 'linux')).toBe('d:')
  })

  it('rejects invalid or reserved folder names', () => {
    expect(validateDirectoryName('my-project', 'win32')).toBeNull()
    expect(validateDirectoryName('新项目 2026', 'win32')).toBeNull()
    expect(validateDirectoryName('', 'win32')).not.toBeNull()
    expect(validateDirectoryName('.', 'win32')).not.toBeNull()
    expect(validateDirectoryName('..', 'win32')).not.toBeNull()
    expect(validateDirectoryName('a/b', 'win32')).not.toBeNull()
    expect(validateDirectoryName('a\\b', 'win32')).not.toBeNull()
    expect(validateDirectoryName('bad:name', 'win32')).not.toBeNull()
    expect(validateDirectoryName('trailing.', 'win32')).not.toBeNull()
    expect(validateDirectoryName('CON', 'win32')).not.toBeNull()
    expect(validateDirectoryName('nul.txt', 'win32')).not.toBeNull()
    expect(validateDirectoryName('bad:name', 'linux')).toBeNull()
    expect(validateDirectoryName('a/b', 'linux')).not.toBeNull()
  })
})

describe('listHostDirectories and createHostDirectory', () => {
  it('lists sorted subdirectories, flags hidden entries, and skips regular files', async () => {
    const root = makeTempDir()
    mkdirSync(join(root, 'Desktop'))
    mkdirSync(join(root, 'zebra'))
    mkdirSync(join(root, 'alpha'))
    mkdirSync(join(root, '.cache'))
    writeFileSync(join(root, 'README.md'), 'hello')

    const listing = await listHostDirectories(root, {
      homeDir: root,
      detectDrives: async () => [{ label: 'C:', path: 'C:\\' }],
    })

    expect(listing.path).toBe(root)
    expect(listing.home).toBe(root)
    expect(listing.truncated).toBe(false)
    expect(listing.entries.map((entry) => entry.name)).toEqual(['.cache', 'alpha', 'Desktop', 'zebra'])
    expect(listing.entries.find((entry) => entry.name === '.cache')?.hidden).toBe(true)
    expect(listing.entries.find((entry) => entry.name === 'alpha')?.hidden).toBe(false)
    expect(listing.quickLinks.map((link) => link.kind)).toContain('home')
    expect(listing.quickLinks.map((link) => link.kind)).toContain('desktop')
    expect(listing.crumbs.at(-1)?.path).toBe(root)
  })

  it('defaults to homeDir when path is omitted and bounds large directories', async () => {
    const home = makeTempDir()
    for (const name of ['d1', 'd2', 'd3', 'd4', 'd5']) {
      mkdirSync(join(home, name))
    }

    const listing = await listHostDirectories(undefined, {
      homeDir: home,
      maxEntries: 3,
      detectDrives: async () => [],
    })

    expect(listing.path).toBe(home)
    expect(listing.entries.map((entry) => entry.name)).toEqual(['d1', 'd2', 'd3'])
    expect(listing.truncated).toBe(true)
  })

  it('returns structured bilingual errors for missing, non-directory, or relative paths', async () => {
    const root = makeTempDir()
    const file = join(root, 'plain.txt')
    writeFileSync(file, 'not a dir')

    await expect(listHostDirectories('relative/path', { homeDir: root })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      status: 400,
    })
    await expect(listHostDirectories(join(root, 'missing'), { homeDir: root })).rejects.toMatchObject({
      code: 'DIRECTORY_NOT_FOUND',
      status: 404,
    })
    await expect(listHostDirectories(file, { homeDir: root })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      status: 400,
    })
  })

  it('creates child directories and maps duplicate or invalid names cleanly', async () => {
    const root = makeTempDir()
    const created = await createHostDirectory(root, '  workspace-new  ')
    expect(created).toEqual({
      name: 'workspace-new',
      path: join(root, 'workspace-new'),
    })

    await expect(createHostDirectory(root, 'workspace-new')).rejects.toMatchObject({
      code: 'DIRECTORY_EXISTS',
      status: 409,
    })
    await expect(createHostDirectory(root, '../escape')).rejects.toBeInstanceOf(LocalizedManageError)
    await expect(createHostDirectory(join(root, 'nonexistent'), 'child')).rejects.toMatchObject({
      code: 'DIRECTORY_NOT_FOUND',
      status: 404,
    })
  })
})
