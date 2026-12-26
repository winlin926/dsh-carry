import { posix } from 'node:path'
import type { FileHandle } from 'node:fs/promises'

// Data and code outside the site's asset tree need a narrower rule than "anything next to the page".
const media = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp|eot|[ot]tf|woff2?|m4a|mov|mp[34]|ogg|wav|webm)$/i
const web = /\.(?:css|m?js|wasm|webmanifest|html?)$/i
const data = /\.(?:json|geojson|csv|xml|tsv|txt)$/i
const assetTree =
  /^(?:assets?|static|dist|public|images?|img|media|fonts?|styles?|css|scripts?|js|modules?|data|datasets?|sounds?|audio|video)\//i
const maxReferences = 4096

export class PreviewResources {
  private readonly allowed = new Set<string>()
  private readonly dynamicDirectories = new Set<string>()
  readonly requested = new Set<string>()

  constructor(readonly entry: string) {
    this.allowed.add(entry)
  }

  permits(path: string): boolean {
    if (this.allowed.has(path)) return true
    if (this.dynamicDirectories.has(posix.dirname(path)) && (media.test(path) || web.test(path) || data.test(path)))
      return true
    if (this.requested.size < 32 && path.length < 320) this.requested.add(path)
    return false
  }

  approve(paths: string[]): void {
    for (const path of paths) {
      if (this.requested.delete(path)) this.allowed.add(path)
    }
  }

  // Discover literal local references in each served document, module or stylesheet. A generated
  // filename outside an asset tree can still be approved by the paired user in the original chat.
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
      if (!value || value.startsWith('/') || /[:\\\0]/.test(value)) continue
      // fetch() in a module resolves against the document; imports resolve against the module.
      const base = posix.dirname(path)
      for (const dir of /\.m?js$/i.test(path) && base !== '.' ? [base, '.'] : [base]) {
        const name = posix.join(dir, value)
        if (name.split('/').some((part) => part.startsWith('.'))) continue
        // A generated asset name may use a literal directory plus a variable or a template.
        // Limit that grant to the named directory, not its entire subtree.
        const prefix = name.split('${', 1)[0]!
        if (prefix.endsWith('/') && assetTree.test(prefix) && this.dynamicDirectories.size < 64) {
          this.dynamicDirectories.add(prefix.slice(0, -1))
          continue
        }
        // Keep arbitrary sibling documents, settings and source trees outside the default grant.
        const companion =
          /^(?:data|dataset|chart|points|items|content|translations?|config-data|results?)[._-]/i.test(
            posix.basename(name),
          ) ||
          /[.-](?:data|dataset)\./i.test(posix.basename(name)) ||
          name.startsWith(this.entry.replace(/\.html?$/i, '') + '.')
        if (web.test(name) || media.test(name) || (data.test(name) && (companion || assetTree.test(name)))) {
          this.allowed.add(name)
        }
      }
    }
  }
}
