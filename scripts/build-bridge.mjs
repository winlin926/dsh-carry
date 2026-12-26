import { hostDom } from '../src/shared/host-dom.ts'
import { stripTypeScriptTypes } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// GeckoView loads a classic script at document_start. Keep Android builds independent of node_modules.
export function bridgeScript() {
  const source = readFileSync(new URL('../android/bridge/content.ts', import.meta.url), 'utf8')
  return `;{const dom = ${JSON.stringify(hostDom)};\n${stripTypeScriptTypes(source)}\n}`
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = resolve(process.argv[2])
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, bridgeScript())
}
