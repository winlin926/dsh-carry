import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { KeepAwakeController, type KeepAwakeSpawn } from '../src/host/keep-awake.js'

interface FakeChild extends EventEmitter {
  stdin: PassThrough
  stdout: PassThrough
  stderr: PassThrough
  exitCode: number | null
  signalCode: NodeJS.Signals | null
  killed: boolean
  kill: ReturnType<typeof vi.fn>
}

function createFakeChild(autoExitOnStdinEnd = true): FakeChild {
  const child = new EventEmitter() as FakeChild
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.exitCode = null
  child.signalCode = null
  child.killed = false
  child.kill = vi.fn((signal?: NodeJS.Signals) => {
    child.killed = true
    if (child.exitCode === null && child.signalCode === null) {
      child.signalCode = signal ?? 'SIGTERM'
      queueMicrotask(() => child.emit('exit', null, child.signalCode))
    }
    return true
  })
  if (autoExitOnStdinEnd) {
    child.stdin.on('finish', () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.exitCode = 0
        queueMicrotask(() => child.emit('exit', 0, null))
      }
    })
  }
  return child
}

describe('KeepAwakeController', () => {
  it('uses macOS caffeinate -i -w <pid> and falls back to PATH on ENOENT', async () => {
    const calls: Array<{ file: string; args: string[] }> = []
    const secondChild = createFakeChild(false)
    const spawn: KeepAwakeSpawn = (file, args) => {
      calls.push({ file, args })
      if (calls.length === 1) {
        const missing = createFakeChild(false)
        queueMicrotask(() => {
          const err = Object.assign(new Error('not found'), { code: 'ENOENT' })
          missing.emit('error', err)
        })
        return missing as unknown as ChildProcess
      }
      queueMicrotask(() => secondChild.emit('spawn'))
      return secondChild as unknown as ChildProcess
    }

    const controller = new KeepAwakeController({ platform: 'darwin', pid: 4242, spawn })
    try {
      const on = await controller.sync(true)
      expect(on).toEqual({ supported: true, active: true })
      expect(calls).toEqual([
        { file: '/usr/bin/caffeinate', args: ['-i', '-w', '4242'] },
        { file: 'caffeinate', args: ['-i', '-w', '4242'] },
      ])

      const off = await controller.sync(false)
      expect(off).toEqual({ supported: true, active: false })
      expect(secondChild.kill).toHaveBeenCalledWith('SIGTERM')
    } finally {
      await controller.dispose()
    }
  })

  it('uses Windows SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) without display lock and releases via stdin EOF', async () => {
    const calls: Array<{ file: string; args: string[] }> = []
    const child = createFakeChild(true)
    const spawn: KeepAwakeSpawn = (file, args) => {
      calls.push({ file, args })
      queueMicrotask(() => child.stdout.write('READY\r\n'))
      return child as unknown as ChildProcess
    }

    const controller = new KeepAwakeController({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      spawn,
    })
    try {
      const on = await controller.sync(true)
      expect(on).toEqual({ supported: true, active: true })
      expect(calls).toHaveLength(1)
      expect(calls[0]!.file).toContain('powershell.exe')
      const encodedIdx = calls[0]!.args.indexOf('-EncodedCommand')
      expect(encodedIdx).toBeGreaterThan(-1)
      const script = Buffer.from(calls[0]!.args[encodedIdx + 1]!, 'base64').toString('utf16le')
      expect(script).toContain('0x80000001u')
      expect(script).toContain('0x80000000u')
      expect(script).not.toContain('0x80000003')
      expect(script).not.toContain('ES_DISPLAY_REQUIRED')

      const off = await controller.sync(false)
      expect(off).toEqual({ supported: true, active: false })
      expect(child.stdin.writableEnded).toBe(true)
    } finally {
      await controller.dispose()
    }
  })

  it('reacquires a fresh helper when an off and on sync overlap', async () => {
    const children: FakeChild[] = []
    const spawn: KeepAwakeSpawn = () => {
      const child = createFakeChild(true)
      children.push(child)
      queueMicrotask(() => child.stdout.write('READY\n'))
      return child as unknown as ChildProcess
    }
    const controller = new KeepAwakeController({ platform: 'linux', spawn })
    try {
      expect(await controller.sync(true)).toEqual({ supported: true, active: true })
      const off = controller.sync(false)
      const onAgain = controller.sync(true)
      await off
      await onAgain
      await new Promise<void>((resolve) => setImmediate(resolve))

      expect(children).toHaveLength(2)
      expect(children[0]!.stdin.writableEnded).toBe(true)
      expect(controller.status()).toEqual({ supported: true, active: true })
    } finally {
      await controller.dispose()
    }
  })

  it('uses Linux systemd-inhibit --what=idle:sleep and gracefully degrades when D-Bus/logind is unavailable', async () => {
    const calls: Array<{ file: string; args: string[] }> = []
    const spawn: KeepAwakeSpawn = (file, args) => {
      calls.push({ file, args })
      const child = createFakeChild(false)
      queueMicrotask(() => {
        child.stderr.write('Failed to connect to bus: No such file or directory\n')
        child.exitCode = 1
        child.emit('exit', 1, null)
      })
      return child as unknown as ChildProcess
    }

    const warnings: string[] = []
    const controller = new KeepAwakeController({
      platform: 'linux',
      spawn,
      log: (msg) => warnings.push(msg),
    })
    try {
      const status = await controller.sync(true)
      expect(calls[0]?.args).toContain('--what=idle:sleep')
      expect(calls[0]?.args).toContain('--who=dsh-carry')
      expect(status.active).toBe(false)
      expect(status.supported).toBe(false)
      expect(status.error).toContain('systemd-inhibit')
      expect(warnings.length).toBeGreaterThan(0)
    } finally {
      await controller.dispose()
    }
  })

  it('reports unexpected helper exits without leaving active stuck true', async () => {
    const child = createFakeChild(false)
    const spawn: KeepAwakeSpawn = () => {
      queueMicrotask(() => child.stdout.write('READY\n'))
      return child as unknown as ChildProcess
    }

    const controller = new KeepAwakeController({ platform: 'linux', spawn })
    try {
      expect(await controller.sync(true)).toEqual({ supported: true, active: true })
      child.exitCode = 137
      child.emit('exit', 137, null)
      expect(controller.status()).toMatchObject({
        supported: true,
        active: false,
        error: expect.stringContaining('137'),
      })
    } finally {
      await controller.dispose()
    }
  })

  it('reports unsupported OS cleanly without spawning', async () => {
    const spawn = vi.fn()
    const controller = new KeepAwakeController({
      platform: 'freebsd' as NodeJS.Platform,
      spawn: spawn as unknown as KeepAwakeSpawn,
    })
    try {
      expect(await controller.sync(true)).toMatchObject({ supported: false, active: false })
      expect(spawn).not.toHaveBeenCalled()
    } finally {
      await controller.dispose()
    }
  })

  it('terminates an in-flight spawning helper immediately on dispose instead of waiting for readyTimeoutMs', async () => {
    const spawned: FakeChild[] = []
    const spawn: KeepAwakeSpawn = () => {
      // Never emits READY and ignores stdin EOF so only an immediate kill can terminate it.
      const child = createFakeChild(false)
      spawned.push(child)
      return child as unknown as ChildProcess
    }
    const controller = new KeepAwakeController({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      readyTimeoutMs: 10_000,
      spawn,
    })
    const pendingSync = controller.sync(true)
    await vi.waitFor(() => expect(spawned).toHaveLength(1))

    const startedAt = Date.now()
    await controller.dispose()
    await pendingSync
    const elapsedMs = Date.now() - startedAt

    expect(elapsedMs).toBeLessThan(1_000)
    expect(spawned).toHaveLength(1)
    expect(spawned[0]!.stdin.writableEnded).toBe(true)
    expect(spawned[0]!.kill).toHaveBeenCalledTimes(1)
    expect(controller.status().active).toBe(false)
  })

  it('cancels an in-flight spawning helper promptly when sync(false) arrives', async () => {
    const spawned: FakeChild[] = []
    const spawn: KeepAwakeSpawn = () => {
      const child = createFakeChild(false)
      spawned.push(child)
      return child as unknown as ChildProcess
    }
    const controller = new KeepAwakeController({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows' },
      readyTimeoutMs: 10_000,
      spawn,
    })
    try {
      const pendingOn = controller.sync(true)
      await vi.waitFor(() => expect(spawned).toHaveLength(1))
      const startedAt = Date.now()
      const offStatus = await controller.sync(false)
      await pendingOn
      expect(Date.now() - startedAt).toBeLessThan(1_000)
      expect(spawned).toHaveLength(1)
      expect(spawned[0]!.kill).toHaveBeenCalledTimes(1)
      expect(offStatus.active).toBe(false)
    } finally {
      await controller.dispose()
    }
  })
})
