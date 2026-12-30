import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const candidates = new Set(['./boot.js', '../lib/boot.js'].map((name) => fileURLToPath(new URL(name, import.meta.url))))
let cachedBootBundle: { path: string; modified: number; bytes: number; script: string } | undefined

export function readBootBundle(): string {
  // Revalidate on page loads so a linked development build can refresh
  // boot.js without interrupting active desktop sessions.
  for (const path of candidates) {
    const info = statSync(path, { throwIfNoEntry: false })
    if (!info?.size) continue
    if (
      cachedBootBundle?.path === path &&
      cachedBootBundle.modified === info.mtimeMs &&
      cachedBootBundle.bytes === info.size
    )
      return cachedBootBundle.script
    const script = readFileSync(path, 'utf8')
    cachedBootBundle = { path, modified: info.mtimeMs, bytes: info.size, script }
    return script
  }
  if (cachedBootBundle) return cachedBootBundle.script
  throw new Error('缺少远程启动脚本产物 lib/boot.js，请先构建插件。')
}
