import { execFileSync } from 'node:child_process'
import { existsSync, globSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, expectTypeOf, it } from 'vitest'
import en from '../locale/en.json' with { type: 'json' }
import zh from '../locale/zh.json' with { type: 'json' }

const root = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')

it('keeps the plugin locale schemas aligned and both titles present', () => {
  expectTypeOf(zh).toEqualTypeOf<typeof en>()
  for (const locale of [en, zh]) expect(locale.meta.title.trim()).not.toBe('')
})

it('keeps the package version aligned with the latest changelog release', () => {
  const version = JSON.parse(read('package.json')).version as string
  const latest = /^## v([0-9A-Za-z.+-]+)/m.exec(read('CHANGELOG.md'))?.[1]
  expect(latest).toBe(version)
})

it('keeps the same CLI commands in both AI setup guides', () => {
  const commands = (file: string) => [...read(file).matchAll(/`((?:node|dsh) [^`\n]+)`/g)].map((m) => m[1]).sort()
  const english = commands('docs/ai-setup.en.md')
  expect(english).not.toHaveLength(0)
  expect(commands('docs/ai-setup.md')).toEqual(english)
})

it.each(['README.md', 'README.zh.md'])('%s uses existing, case-correct assets for illustrations', (file) => {
  const assets = new Set(
    globSync('assets/**/*', { cwd: root, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/')),
  )
  // The READMEs use inline Markdown images and HTML img tags, plus live status badges.
  const images = /!\[[^\]]*\]\(\s*([^\s)]*)|<img\b[^>]*?\bsrc\s*=\s*["']([^"']*)["']/gi
  for (const match of read(file).matchAll(images)) {
    const src = match[1] ?? match[2] ?? ''
    if (src.startsWith('https://img.shields.io/')) continue
    expect(assets, `${file}: ${src}`).toContain(src)
  }
})

// Isolated source snapshots used for local builds do not contain a Git index.
it.skipIf(!existsSync(join(root, '.git')))('keeps local instructions and QA output ignored and untracked', () => {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  const paths = [
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.agents/',
    '.workbuddy/',
    '.workbuddy-ai/',
    '.mnemon/',
    '.qa/',
    'output/',
  ]
  expect(git('ls-files', '--', ...paths)).toBe('')
  const probes = paths.map((path) => (path.endsWith('/') ? `${path}probe.md` : path))
  expect(
    git('check-ignore', '--no-index', '--', ...probes)
      .trimEnd()
      .split(/\r?\n/),
  ).toEqual(probes)
})
