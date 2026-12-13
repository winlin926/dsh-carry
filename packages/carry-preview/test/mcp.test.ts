import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'

const children: Array<ReturnType<typeof spawn>> = []
afterAll(() => {
  for (const child of children) child.kill()
})

interface Client {
  send: (message: Record<string, unknown>) => Promise<any>
  notify: (message: Record<string, unknown>) => void
}

function startMcp(cwd: string, args = [join(process.cwd(), 'bin', 'carry-preview-mcp.js')]): Client {
  const child = spawn(process.execPath, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'] })
  children.push(child)
  let buffer = ''
  const pending = new Map<number, (value: any) => void>()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    for (;;) {
      const newline = buffer.indexOf('\n')
      if (newline < 0) break
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      const message = JSON.parse(line) as { id?: number }
      if (typeof message.id === 'number') pending.get(message.id)?.(message)
    }
  })
  return {
    send: (message) =>
      new Promise((resolve) => {
        pending.set(message.id as number, resolve)
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
      }),
    notify: (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'),
  }
}

async function handshake(client: Client): Promise<any> {
  const init = await client.send({
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'vitest', version: '0' } },
  })
  client.notify({ method: 'notifications/initialized' })
  return init
}

function writeState(dir: string, port = 5199): void {
  const stateDir = join(dir, '.carry-preview')
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(
    join(stateDir, 'state.json'),
    JSON.stringify({ v: 1, port, upstream: 5173, token: 't', startedAt: Date.now(), pid: 1, urls: { local: '', lan: [] } }),
  )
}

function writeFeedback(dir: string): void {
  writeFileSync(
    join(dir, '.carry-preview', 'events.jsonl'),
    JSON.stringify({
      type: 'feedback',
      id: 'abc',
      at: 1,
      url: 'http://phone/checkout',
      note: '提交按钮被底部小黑条挡住',
      target: { selector: 'form > button.primary', tag: 'button', classes: ['primary'], text: '提交', outerHTML: '<button class="primary">提交</button>' },
      rect: { x: 10, y: 700, w: 340, h: 44 },
      viewport: {
        w: 390,
        h: 844,
        dpr: 3,
        safeArea: { t: 0, r: 0, b: 34, l: 0 },
        viewportFit: true,
        visual: { w: 390, h: 500, offsetTop: 0, scale: 1 },
      },
      console: [{ level: 'error', text: 'TypeError: x is undefined', at: 1 }],
      network: [{ method: 'POST', url: '/api/checkout', status: 500, ok: false, ms: 120 }],
      ua: 'iPhone',
    }) + '\n',
  )
}

it('speaks MCP: handshake, list tools, read, resolve', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'carry-mcp-'))
  writeState(dir)
  writeFeedback(dir)
  const client = startMcp(dir)
  const init = await handshake(client)
  expect(init.result.serverInfo.name).toBe('carry-preview')

  const list = await client.send({ id: 2, method: 'tools/list' })
  const names = list.result.tools.map((tool: { name: string }) => tool.name).sort()
  expect(names).toEqual(['get_mobile_feedback', 'resolve_feedback'])

  const read = await client.send({ id: 3, method: 'tools/call', params: { name: 'get_mobile_feedback', arguments: {} } })
  const payload = JSON.parse(read.result.content[0].text)
  expect(payload.unresolved).toBe(1)
  expect(payload.items[0].target.selector).toBe('form > button.primary')
  expect(payload.items[0].viewport.safeArea.b).toBe(34)
  expect(payload.items[0].viewport.visual.h).toBe(500)

  const resolved = await client.send({
    id: 4,
    method: 'tools/call',
    params: { name: 'resolve_feedback', arguments: { ids: ['abc'] } },
  })
  expect(JSON.parse(resolved.result.content[0].text).resolved).toBe(1)
})

it('starts without a state file and picks one up later', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'carry-mcp-late-'))
  const client = startMcp(dir)
  const init = await handshake(client)
  expect(init.result.serverInfo.name).toBe('carry-preview')

  const empty = await client.send({ id: 2, method: 'tools/call', params: { name: 'get_mobile_feedback', arguments: {} } })
  const hint = empty.result.content[0].text as string
  expect(hint).toContain('npx carry-preview')
  expect(hint).toContain('CARRY_PREVIEW_DIR')

  writeState(dir)
  writeFeedback(dir)
  const later = await client.send({ id: 3, method: 'tools/call', params: { name: 'get_mobile_feedback', arguments: {} } })
  const payload = JSON.parse(later.result.content[0].text)
  expect(payload.unresolved).toBe(1)
  expect(payload.port).toBe(5199)
})
