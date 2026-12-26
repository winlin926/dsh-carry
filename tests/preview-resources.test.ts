import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PreviewResources } from '../src/preview-resources.js'

// Page source under test uses a template literal; build its placeholder without writing one here.
const id = '$' + '{id}'
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function discover(entry: string, files: Record<string, string>): Promise<PreviewResources> {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-rc-resources-'))
  dirs.push(dir)
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  const resources = new PreviewResources(entry)
  // The server discovers each document, module and stylesheet as it serves it; the entry comes first.
  for (const name of [entry, ...Object.keys(files).filter((file) => file !== entry)]) {
    if (!/\.(?:html?|m?js|css)$/i.test(name)) continue
    const handle = await open(join(dir, name))
    try {
      await resources.discover(name, handle, Buffer.byteLength(files[name]!))
    } finally {
      await handle.close()
    }
  }
  return resources
}

describe('PreviewResources reference discovery', () => {
  it('serves root-level data, generated template/concatenated data and srcset images the page references', async () => {
    const resources = await discover('index.html', {
      'index.html': [
        '<script type="module" src="app.js"></script>',
        '<img src="cover.png" srcset="cover-1x.png 1x, cover-2x.png 2x">',
        '<picture><source srcset="hero.webp 1x, hero@2x.webp 2x" type="image/webp"><img src="hero.jpg"></picture>',
      ].join('\n'),
      'app.js': [
        "fetch('users.json')",
        'fetch(`data/item-' + id + '.json`)',
        "fetch('./items/' + id + '.json')",
        "fetch('data/record-' + id + '.json')",
        "fetch('https://api.example.com/remote.json')",
      ].join('\n'),
    })
    for (const name of [
      'users.json',
      'data/item-42.json',
      'items/42.json',
      'data/record-7.json',
      'cover-1x.png',
      'cover-2x.png',
      'hero.webp',
      'hero@2x.webp',
      'hero.jpg',
    ]) {
      expect(resources.permits(name), name).toBe(true)
    }
    expect(resources.requested.size).toBe(0)
  })

  it('keeps unreferenced files, non-resource types and paths outside the site behind approval', async () => {
    const resources = await discover('index.html', {
      'index.html': '<link rel="stylesheet" href="site.css">',
      'site.css': '@font-face{font-family:test;src:url(./test.woff2)}',
    })
    expect(resources.permits('test.woff2')).toBe(true)
    expect(resources.permits('site.css')).toBe(true)
    // Sibling documents and data the work never references are not granted.
    for (const name of ['notes.txt', 'private.json', 'docs/plan.md']) {
      expect(resources.permits(name), name).toBe(false)
    }
    expect([...resources.requested]).toEqual(['notes.txt', 'private.json', 'docs/plan.md'])
    // Approving one requested file grants only that file.
    resources.approve(['notes.txt'])
    expect(resources.permits('notes.txt')).toBe(true)
    expect(resources.permits('private.json')).toBe(false)
  })

  it('limits a generated directory to resource types and never grants the site root', async () => {
    const resources = await discover('index.html', {
      'index.html': [
        '<script type="module" src="charts/render.js"></script>',
        '<script>fetch(base + "/item.json"); fetch(name + ".txt")</script>',
      ].join('\n'),
      'charts/render.js': ['fetch(`../data/item-' + id + '.json`)', "fetch('rows/' + id + '.csv')"].join('\n'),
    })
    expect(resources.permits('data/item-9.json')).toBe(true)
    expect(resources.permits('rows/9.csv')).toBe(true)
    expect(resources.permits('charts/rows/9.csv')).toBe(true)
    // A generated directory does not turn into a grant for documents, notes or scripts.
    for (const name of ['data/readme.md', 'rows/private.md', 'charts/notes.md']) {
      expect(resources.permits(name), name).toBe(false)
    }
    // Variables with no literal directory name never grant the root.
    expect(resources.permits('item.json')).toBe(false)
    expect(resources.permits('report.txt')).toBe(false)
    // Hidden paths, absolute paths and traversal stay out entirely.
    expect(resources.permits('.env')).toBe(false)
    expect(resources.permits('../outside.json')).toBe(false)
  })
})
