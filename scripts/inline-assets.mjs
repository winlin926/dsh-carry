import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Script } from 'node:vm'
import { stripTypeScriptTypes } from 'node:module'

export const inlineAssets = {
  name: 'carry-inline-assets',
  resolveId(id, importer) {
    if (!importer || !id.endsWith('?carry-inline')) return
    return resolve(dirname(importer), id.split('?')[0]) + '.carry-inline.js'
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
