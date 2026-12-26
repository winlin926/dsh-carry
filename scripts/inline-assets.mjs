import { readFileSync } from 'node:fs'
import { dirname, resolve, relative } from 'node:path'
import { Script } from 'node:vm'
import { stripTypeScriptTypes } from 'node:module'

// tsc emits host and panel modules under lib/types. Resolve their static assets against source.
const compiled = resolve(import.meta.dirname, '../lib/types')
const source = resolve(import.meta.dirname, '../src')
export const inlineAssets = {
  name: 'carry-inline-assets',
  resolveId(id, importer) {
    if (!importer || !id.endsWith('?carry-inline')) return
    const dir = dirname(importer)
    const rel = relative(compiled, dir)
    const base = rel.startsWith('..') ? dir : resolve(source, rel)
    return resolve(base, id.split('?')[0]) + '.carry-inline.js'
  },
  load(id) {
    if (!id.endsWith('.carry-inline.js')) return
    const file = id.slice(0, -'.carry-inline.js'.length)
    const raw = readFileSync(file, 'utf8')
    let text = raw
    if (file.endsWith('.ts')) {
      // The resource is a standalone function. Check its browser syntax after stripping types.
      text = stripTypeScriptTypes(raw)
        .trim()
        .replace(/^export default /, '')
      new Script(`(${text})`, { filename: file })
    }
    return `export default ${JSON.stringify(text)}`
  },
}
