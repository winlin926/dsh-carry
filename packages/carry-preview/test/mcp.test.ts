import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'

const dir = mkdtempSync(join(tmpdir(), 'carry-mcp-'))
const stateDir = join(dir, '.carry-preview')
mkdirSync(stateDir, { recursive: true })
writeFileSync(
  join(stateDir, 'state.json'),
  JSON.stringify({ v: 1, port: 5199, upstream: 5173, token: 't', startedAt: Date.now(), pid: 1, urls: { local: '', lan: [] } }),
)
writeFileSync(
  join(stateDir, 'events.jsonl'),
  JSON.stringify({
    type: 'feedback',
    id: 'abc',
    at: 1,
    url: 'http://phone/checkout',
    note: '提交按钮被底部小黑条挡住',
    target: { selector: 'form > button.primary', tag: 'button', classes: ['primary'], text: '提交', outerHTML: '<button class="primary">提交</button>' },
    rect: { x: 10, y: 700, w: 340, h: 44 },
    viewport: { w: 390, h: 844, dpr: 3, safeArea: { t: 0, r: 0, b: 34, l: 0 }, viewportFit: true },
    console: [{ level: 'error', text: 'TypeError: x is undefined', at: 1 }],
    network: [{ method: 'POST', url: '/api/checkout', status: 500, ok: false, ms: 120 }],
    ua: 'iPhone',
  }) + '\n',
)

const bin = join(process.cwd(), 'bin', 'carry-preview-mcp.js')
const child = spawn(process.execPath, [bin], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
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

function send(message: Record<string, unknown>): Promise<any> {
  const id = message.id as number | undefined
  if (id === undefined) {
    child.stdin.write(JSON.stringify(message) + '\n')
    return Promise.resolve(undefined)
  }
  return new Promise((resolve) => {
    pending.set(id, resolve)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  })
}

afterAll(() => {
  child.kill()
})

it('speaks MCP: handshake, list tools, read and resolve feedback', async () => {
  const init = await send({
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'vitest', version: '0' } },
  })
  expect(init.result.serverInfo.name).toBe('carry-preview')
  await send({ method: 'notifications/initialized' })

  const list = await send({ id: 2, method: 'tools/list' })
  const names = list.result.tools.map((tool: { name: string }) => tool.name).sort()
  expect(names).toEqual(['get_mobile_feedback', 'resolve_feedback'])

  const read = await send({ id: 3, method: 'tools/call', params: { name: 'get_mobile_feedback', arguments: {} } })
  const payload = JSON.parse(read.result.content[0].text)
  expect(payload.unresolved).toBe(1)
  expect(payload.items[0].target.selector).toBe('form > button.primary')
  expect(payload.items[0].viewport.safeArea.b).toBe(34)
  expect(payload.items[0].network[0].status).toBe(500)

  const resolved = await send({
    id: 4,
    method: 'tools/call',
    params: { name: 'resolve_feedback', arguments: { ids: ['abc'] } },
  })
  expect(JSON.parse(resolved.result.content[0].text).resolved).toBe(1)

  const again = await send({ id: 5, method: 'tools/call', params: { name: 'get_mobile_feedback', arguments: {} } })
  expect(JSON.parse(again.result.content[0].text).unresolved).toBe(0)
})
