import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import type { Server } from 'node:http'
import { createServer, type Server as NetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'

export function tempDir(prefix = 'dsh-rc-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

async function bind(server: NetServer) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing loopback port')
  return address.port
}

export async function listenLoopback(server: Server) {
  const port = await bind(server)
  onTestFinished(async () => {
    const closed = server[Symbol.asyncDispose]()
    server.closeAllConnections()
    await closed
  })
  return port
}

export async function availablePort() {
  const server = createServer()
  const port = await bind(server)
  await server[Symbol.asyncDispose]()
  return port
}
