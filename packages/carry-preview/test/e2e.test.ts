import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { startDevServer } from './fixtures/dev-server.mjs'

const fixture = startDevServer(0)
const dir = mkdtempSync(join(tmpdir(), 'carry-e2e-'))
const cli = join(process.cwd(), 'bin', 'carry-preview.js')
let child: ReturnType<typeof spawn> | undefined

async function until(check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('timeout waiting for state')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

afterAll(async () => {
  child?.kill()
  await fixture.close()
})

it('runs the CLI, serves an injected page, stores a phone annotation and hands it to MCP', async () => {
  const { port: upstreamPort } = await fixture.ready
  child = spawn(
    process.execPath,
    [cli, String(upstreamPort), '--listen', '0', '--tunnel', 'off', '--quiet', '--dir', dir],
    { cwd: dir, stdio: 'ignore' },
  )
  const statePath = join(dir, 'state.json')
  await until(() => existsSync(statePath))
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as { port: number; token: string }

  const page = await fetch('http://127.0.0.1:' + state.port + '/')
  const html = await page.text()
  expect(html).toContain('/_carry_/overlay.js')
  expect(html).toContain('viewport-fit=cover')

  const posted = await fetch('http://127.0.0.1:' + state.port + '/_carry_/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      url: 'http://phone/checkout',
      note: '提交按钮被底部小黑条挡住',
      target: { selector: 'form > button.primary', tag: 'button', classes: ['primary'], text: '提交' },
      rect: { x: 10, y: 700, w: 340, h: 44 },
      viewport: { w: 390, h: 844, dpr: 3, safeArea: { t: 0, r: 0, b: 34, l: 0 }, viewportFit: true },
      console: [{ level: 'error', text: 'boom', at: 1 }],
      network: [{ method: 'POST', url: '/api/checkout', status: 500, ok: false, ms: 12 }],
      ua: 'iPhone',
    }),
  })
  expect(posted.ok).toBe(true)

  const log = readFileSync(join(dir, 'events.jsonl'), 'utf8')
  const record = JSON.parse(log.trim().split('\n').pop() ?? '{}') as { note: string; target: { selector: string } }
  expect(record.note).toBe('提交按钮被底部小黑条挡住')
  expect(record.target.selector).toBe('form > button.primary')

  const mcp = spawn(process.execPath, [join(process.cwd(), 'bin', 'carry-preview-mcp.js')], {
    env: { ...process.env, CARRY_PREVIEW_DIR: dir },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let buffer = ''
  const replies = new Map<number, (value: any) => void>()
  mcp.stdout.setEncoding('utf8')
  mcp.stdout.on('data', (chunk: string) => {
    buffer += chunk
    for (;;) {
      const newline = buffer.indexOf('\n')
      if (newline < 0) break
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      const message = JSON.parse(line) as { id?: number }
      if (typeof message.id === 'number') replies.get(message.id)?.(message)
    }
  })
  const call = (message: Record<string, unknown>): Promise<any> =>
    new Promise((resolve) => {
      replies.set(message.id as number, resolve)
      mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
    })

  await call({
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'e2e', version: '0' } },
  })
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const read = await call({ id: 2, method: 'tools/call', params: { name: 'get_mobile_feedback', arguments: {} } })
  const payload = JSON.parse(read.result.content[0].text)
  mcp.kill()
  expect(payload.unresolved).toBe(1)
  expect(payload.items[0].note).toBe('提交按钮被底部小黑条挡住')
})
