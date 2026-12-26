import { posix } from 'node:path'
import type { FileHandle } from 'node:fs/promises'

// What a page may load as part of the work itself: code, markup, styles, images, fonts, media
// and data. Files outside these types stay behind per-file approval.
const resource =
  /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp|eot|[ot]tf|woff2?|m4a|mov|mp[34]|ogg|wav|webm|css|m?js|wasm|webmanifest|html?|json|geojson|csv|xml|tsv|txt)$/i
const maxReferences = 4096
const maxDynamicDirectories = 64

export class PreviewResources {
  private readonly allowed = new Set<string>()
  private readonly dynamicDirectories = new Set<string>()
  readonly requested = new Set<string>()

  constructor(readonly entry: string) {
    this.allowed.add(entry)
  }

  permits(path: string): boolean {
    if (this.allowed.has(path)) return true
    if (this.dynamicDirectories.has(posix.dirname(path)) && resource.test(path)) return true
    if (this.requested.size < 32 && path.length < 320) this.requested.add(path)
    return false
  }

  approve(paths: string[]): void {
    for (const path of paths) {
      if (this.requested.delete(path)) this.allowed.add(path)
    }
  }

  // Discover local references in each served document, module or stylesheet. A referenced
  // resource is part of the work and is served; a name the page builds at runtime grants its
  // directory (resource types only, checked per file). Anything else needs paired-user approval.
  async discover(path: string, file: FileHandle, size: number): Promise<void> {
    if (!/\.(?:html?|m?js|css)$/i.test(path) || this.allowed.size >= maxReferences) return
    const buffer = Buffer.alloc(Math.min(size, 2 * 1024 * 1024))
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const source = buffer.toString('utf8', 0, bytesRead)
    const references =
      /(?:["'\x60]|url\(\s*|(?:src|href|poster)\s*=\s*)([^"'\x60<>\r\n?#()]{1,512})(?=["'\x60?#)> \t])/gi
    for (const match of source.matchAll(references)) {
      if (this.allowed.size >= maxReferences) break
      let value: string
      try {
        value = decodeURIComponent(match[1]!.trim())
      } catch {
        continue
      }
      if (!value) continue
      // A literal followed by `+` names a generated file, not the literal itself.
      const end = (match.index ?? 0) + match[0].length
      const concatenated = /^\s*\+/.test(source.slice(end, end + 8))
      // srcset and other lists pack several candidates ("a.png 1x, b.png 2x") into one value.
      for (const candidate of new Set([value, ...value.split(/[\s,]+/)])) {
        if (candidate) this.consider(path, candidate, concatenated)
      }
    }
  }

  private consider(page: string, value: string, concatenated: boolean): void {
    if (!value || value.startsWith('/') || /[:\\\0]/.test(value)) return
    const base = posix.dirname(page)
    // fetch() in a module resolves against the document; imports resolve against the module.
    const dirs = /\.m?js$/i.test(page) && base !== '.' ? [base, '.'] : [base]
    const generated = concatenated || value.includes('${') || value.endsWith('/')
    for (const dir of dirs) {
      const name = posix.join(dir, value)
      // Hidden files and directories, and anything above the site root, stay outside the grant.
      if (name.split('/').some((part) => part.startsWith('.'))) continue
      if (generated) {
        // Grant the named directory only, never the site root and never its whole subtree.
        const prefix = name.split('${', 1)[0]!
        const literal = prefix.endsWith('/') ? prefix : prefix.replace(/[^/]*$/, '')
        const directory = literal.replace(/\/$/, '')
        if (directory && directory !== '.' && this.dynamicDirectories.size < maxDynamicDirectories)
          this.dynamicDirectories.add(directory)
        continue
      }
      if (resource.test(name)) this.allowed.add(name)
    }
  }
}
