import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'carry-bin-'))
const child = spawn(process.execPath, [join(process.cwd(), 'bin', 'carry-preview.js'), 'mcp'], {
  cwd: dir,
  stdio: ['pipe', 'pipe', 'ignore'],
})
afterAll(() => child.kill())

it('answers an MCP handshake through the carry-preview mcp subcommand', async () => {
  let buffer = ''
  const reply = new Promise<any>((resolve) => {
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk
      for (;;) {
        const newline = buffer.indexOf('\n')
        if (newline < 0) return
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (!line) continue
        const message = JSON.parse(line) as { id?: number }
        if (message.id === 1) resolve(message)
      }
    })
  })
  child.stdin.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'vitest', version: '0' } },
    }) + '\n',
  )
  const message = await reply
  expect(message.result.serverInfo.name).toBe('carry-preview')
})
