import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Tests import compiled files from dist; fail fast instead of silently testing an old build. */
const testDir = dirname(fileURLToPath(import.meta.url))
const remoteDir = resolve(testDir, '..')
const repoRoot = resolve(remoteDir, '..')

function typescriptFiles(directory: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...typescriptFiles(full))
    else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) files.push(full)
  }
  return files
}

const pairs: Array<{ source: string; output: string }> = []
for (const source of typescriptFiles(join(remoteDir, 'src'))) {
  const rel = relative(join(remoteDir, 'src'), source).replace(/\.ts$/u, '.js')
  pairs.push({ source, output: join(remoteDir, 'dist', 'remote-server', 'src', rel) })
}
for (const source of typescriptFiles(join(repoRoot, 'src', 'remote'))) {
  const rel = relative(join(repoRoot, 'src', 'remote'), source).replace(/\.ts$/u, '.js')
  pairs.push({ source, output: join(remoteDir, 'dist', 'src', 'remote', rel) })
}

const stale: string[] = []
for (const { source, output } of pairs) {
  if (!existsSync(output) || statSync(output).mtimeMs < statSync(source).mtimeMs) {
    stale.push(relative(repoRoot, source))
  }
}
if (stale.length > 0) {
  throw new Error(
    `remote-server dist is stale or missing for: ${stale.slice(0, 5).join(', ')}${stale.length > 5 ? ` (+${stale.length - 5} more)` : ''}. Run \`pnpm --filter dsh-remote-server test\` or \`pnpm --filter dsh-remote-server run build\` first.`,
  )
}

export {}
