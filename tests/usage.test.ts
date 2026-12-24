import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Usage } from '../src/host/usage.js'
import { createManageHandler } from '../src/host/manage.js'

const origin = 'https://stats.example.org'
const dirs: string[] = []
function file() {
  const dir = mkdtempSync(join(tmpdir(), 'carry-usage-'))
  dirs.push(dir)
  return join(dir, 'usage.json')
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
it('keeps counts local until a choice and restricts changes to desktop', async () => {
  const send = vi.fn()
  vi.stubGlobal('fetch', send)
  const usage = new Usage(file(), origin)
  usage.record('browser')
  expect(usage.status().browser).toBe(true)
  expect(send).not.toHaveBeenCalled()
  await expect(
    createManageHandler(() => {
      throw Error()
    })({ action: 'usage', enabled: true }, false),
  ).rejects.toMatchObject({ code: 'LOCAL_ONLY' })
})
it('deduplicates by channel, rotates at UTC+8 midnight and respects withdrawal and endpoint changes', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T15:59:59Z'))
  const send = vi.fn().mockResolvedValue({ status: 204 })
  vi.stubGlobal('fetch', send)
  const path = file()
  const usage = new Usage(path, origin)
  usage.choose(true)
  usage.record('app')
  usage.record('app')
  usage.record('browser')
  expect(send).toHaveBeenCalledTimes(2)
  const body = (n: number) => JSON.parse(send.mock.calls[n][1].body)
  expect(body(1)).toEqual({ day: '2026-01-01', nonce: body(0).nonce, channel: 'browser' })
  const restarted = new Usage(path, origin)
  restarted.record('app')
  expect(body(2)).toEqual(body(0))
  vi.advanceTimersByTime(1000)
  restarted.record('app')
  expect(body(3).nonce).not.toEqual(body(0).nonce)
  new Usage(path, 'https://other.example.org').record('app')
  restarted.choose(false)
  expect(send.mock.calls[3][1].signal.aborted).toBe(true)
  new Usage(path, origin).record('app')
  expect(send).toHaveBeenCalledTimes(4)
})
