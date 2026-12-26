import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { USAGE_REMIND_AFTER_MS, Usage } from '../src/host/usage.js'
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
  expect(usage.status().prompt).toBe(true)
  usage.record('browser')
  expect(usage.status().browser).toBe(true)
  expect(send).not.toHaveBeenCalled()
  await expect(
    createManageHandler(() => {
      throw Error()
    })({ action: 'usage', enabled: true }, false),
  ).rejects.toMatchObject({ code: 'LOCAL_ONLY' })
})
it('never prompts again after opting in (including upgrades), and re-prompts on version update or after 7 days when declining', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))
  const send = vi.fn().mockResolvedValue({ status: 204 })
  vi.stubGlobal('fetch', send)

  // Opt-in hides the prompt permanently across restarts, long periods, and version upgrades.
  const optedInPath = file()
  const optedIn = new Usage(optedInPath, origin, '1.3.1')
  expect(optedIn.status().prompt).toBe(true)
  optedIn.choose(true)
  expect(optedIn.status().prompt).toBe(false)
  vi.advanceTimersByTime(30 * 24 * 60 * 60 * 1000)
  expect(new Usage(optedInPath, origin, '1.3.1').status().prompt).toBe(false)
  expect(new Usage(optedInPath, origin, '1.4.0').status().prompt).toBe(false)

  // "Not now" snoozes for 7 days without sending telemetry on the same version, then prompts again and re-snoozes.
  const snoozedPath = file()
  const snoozed = new Usage(snoozedPath, origin, '1.3.1')
  snoozed.choose(false)
  expect(snoozed.status().prompt).toBe(false)
  vi.advanceTimersByTime(USAGE_REMIND_AFTER_MS - 1000)
  expect(new Usage(snoozedPath, origin, '1.3.1').status().prompt).toBe(false)
  vi.advanceTimersByTime(1000)
  const reminded = new Usage(snoozedPath, origin, '1.3.1')
  expect(reminded.status().prompt).toBe(true)
  reminded.record('app')
  expect(send).not.toHaveBeenCalled()
  reminded.choose(false)
  expect(reminded.status().prompt).toBe(false)
  expect(new Usage(snoozedPath, origin, '1.3.1').status().prompt).toBe(false)
  vi.advanceTimersByTime(USAGE_REMIND_AFTER_MS)
  expect(new Usage(snoozedPath, origin, '1.3.1').status().prompt).toBe(true)

  // Upgrading to a new version within 7 days re-prompts immediately; declining again restarts the cycle for the new version.
  const upgradePath = file()
  const v1 = new Usage(upgradePath, origin, '1.3.1')
  v1.choose(false)
  expect(v1.status().prompt).toBe(false)
  vi.advanceTimersByTime(24 * 60 * 60 * 1000)
  expect(new Usage(upgradePath, origin, '1.3.1').status().prompt).toBe(false)
  const v2 = new Usage(upgradePath, origin, '1.3.2')
  expect(v2.status().prompt).toBe(true)
  v2.record('browser')
  expect(send).not.toHaveBeenCalled()
  v2.choose(false)
  expect(v2.status().prompt).toBe(false)
  expect(new Usage(upgradePath, origin, '1.3.2').status().prompt).toBe(false)
  vi.advanceTimersByTime(USAGE_REMIND_AFTER_MS - 1000)
  expect(new Usage(upgradePath, origin, '1.3.2').status().prompt).toBe(false)
  vi.advanceTimersByTime(1000)
  expect(new Usage(upgradePath, origin, '1.3.2').status().prompt).toBe(true)

  // Legacy usage.json with choice:false and no remindAfter/version stays quiet.
  const legacyPath = file()
  writeFileSync(legacyPath, JSON.stringify({ origin, choice: false }))
  expect(new Usage(legacyPath, origin, '1.3.1').status().prompt).toBe(false)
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
  const body = (n: number) => JSON.parse(send.mock.calls[n]![1].body)
  expect(body(1)).toEqual({ day: '2026-01-01', nonce: body(0).nonce, channel: 'browser' })
  const restarted = new Usage(path, origin)
  restarted.record('app')
  expect(body(2)).toEqual(body(0))
  vi.advanceTimersByTime(1000)
  restarted.record('app')
  expect(body(3).nonce).not.toEqual(body(0).nonce)
  new Usage(path, 'https://other.example.org').record('app')
  restarted.choose(false)
  expect(send.mock.calls[3]![1].signal.aborted).toBe(true)
  new Usage(path, origin).record('app')
  expect(send).toHaveBeenCalledTimes(4)
})
