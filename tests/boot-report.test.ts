import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { appendBootReport } from '../src/host/boot-report.js'

it('rejects the caller on write failure without an unhandled rejection in the queue chain', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-rc-boot-report-'))
  const target = join(folder, 'boot-reports.jsonl')
  mkdirSync(target)
  const unhandled: unknown[] = []
  const listener = (reason: unknown) => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', listener)
  try {
    await expect(appendBootReport(target, { phase: 'ready' }, undefined)).rejects.toBeInstanceOf(Error)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(unhandled).toHaveLength(0)
  } finally {
    process.off('unhandledRejection', listener)
    rmSync(folder, { recursive: true, force: true })
  }
})
