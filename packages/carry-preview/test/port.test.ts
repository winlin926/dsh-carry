import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { startDevServer } from './fixtures/dev-server.mjs'

const fixture = startDevServer(0)
const blocker = createServer((_req, res) => res.end('busy'))
const children: Array<ReturnType<typeof spawn>> = []

afterAll(async () => {
  for (const child of children) child.kill()
  await fixture.close()
  await new Promise((resolve) => blocker.close(() => resolve(undefined)))
})

/** Occupy 5180 so the default listen port really is taken. */
async function occupy5180(): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    blocker.once('error', reject)
    blocker.listen(5180, '0.0.0.0', () => resolve())
  })
  return 5180
}

async function until(check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('timeout')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

it('falls back to a system port when the default 5180 is busy', async () => {
  await occupy5180()
  const { port: upstreamPort } = await fixture.ready
  const dir = mkdtempSync(join(tmpdir(), 'carry-port-'))
  const child = spawn(
    process.execPath,
    [join(process.cwd(), 'bin', 'carry-preview.js'), String(upstreamPort), '--tunnel', 'off', '--quiet', '--dir', dir],
    { cwd: dir, stdio: 'ignore' },
  )
  children.push(child)
  const statePath = join(dir, 'state.json')
  await until(() => existsSync(statePath))
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as { port: number }
  expect(state.port).not.toBe(5180)
  const health = await fetch('http://127.0.0.1:' + state.port + '/_carry_/health')
  expect(health.ok).toBe(true)
})

it('fails clearly when an explicit port is busy', async () => {
  const { port: upstreamPort } = await fixture.ready
  const dir = mkdtempSync(join(tmpdir(), 'carry-port-explicit-'))
  const child = spawn(
    process.execPath,
    [join(process.cwd(), 'bin', 'carry-preview.js'), String(upstreamPort), '--listen', '5180', '--tunnel', 'off', '--quiet', '--dir', dir],
    { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  children.push(child)
  let stderr = ''
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    stderr += chunk
  })
  const code = await new Promise<number | null>((resolve) => child.on('exit', resolve))
  expect(code).toBe(1)
  expect(stderr).toContain('已被占用')
})
