import { readFileSync, statSync } from 'node:fs'

const candidates = [new URL('./boot.js', import.meta.url), new URL('../lib/boot.js', import.meta.url)]
let cachedBootBundle: { url: URL; modified: number; bytes: number; script: string } | undefined

export function readBootBundle(): string {
  // Revalidate on page loads so a linked development build can refresh
  // boot.js without interrupting active desktop sessions.
  for (const url of candidates) {
    const info = statSync(url, { throwIfNoEntry: false })
    if (!info?.size) continue
    if (
      cachedBootBundle?.url === url &&
      cachedBootBundle.modified === info.mtimeMs &&
      cachedBootBundle.bytes === info.size
    )
      return cachedBootBundle.script
    const script = readFileSync(url, 'utf8')
    cachedBootBundle = { url, modified: info.mtimeMs, bytes: info.size, script }
    return script
  }
  if (cachedBootBundle) return cachedBootBundle.script
  throw new Error('缺少远程启动脚本产物 lib/boot.js，请先构建插件。')
}
