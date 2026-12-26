import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { join } from 'node:path'
import type { KeepAwakeStatus, LocalizedText } from '../shared/manage-contract.js'

export type { KeepAwakeStatus } from '../shared/manage-contract.js'

export type KeepAwakeSpawn = (file: string, args: string[], options: SpawnOptions) => ChildProcess

export interface KeepAwakeOptions {
  platform?: NodeJS.Platform
  pid?: number
  env?: NodeJS.ProcessEnv
  spawn?: KeepAwakeSpawn
  log?: (message: string) => void
  /** Max time to wait for a readiness signal from the OS helper before falling back. */
  readyTimeoutMs?: number
}

const WINDOWS_AWAKE_SCRIPT = [
  "$code = @'",
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class DshCarryKeepAwake {',
  '  [DllImport("kernel32.dll", SetLastError = true)]',
  '  public static extern uint SetThreadExecutionState(uint esFlags);',
  '  public static int Hold() {',
  '    if (SetThreadExecutionState(0x80000001u) == 0u) return 2;',
  '    Console.Out.WriteLine("READY");',
  '    Console.Out.Flush();',
  '    try {',
  '      byte[] buf = new byte[1];',
  '      using (var input = Console.OpenStandardInput()) {',
  '        while (input.Read(buf, 0, 1) > 0) {}',
  '      }',
  '    } finally {',
  '      SetThreadExecutionState(0x80000000u);',
  '    }',
  '    return 0;',
  '  }',
  '}',
  "'@",
  'Add-Type -TypeDefinition $code -Language CSharp',
  '[Environment]::Exit([DshCarryKeepAwake]::Hold())',
].join('\n')

const WINDOWS_ENCODED_COMMAND = Buffer.from(WINDOWS_AWAKE_SCRIPT, 'utf16le').toString('base64')

interface PlatformSpec {
  candidates: string[]
  args: string[]
  expectReadyLine: boolean
  useStdin: boolean
  unsupportedLocalized: LocalizedText
}

function platformSpec(platform: NodeJS.Platform, pid: number, env: NodeJS.ProcessEnv): PlatformSpec | null {
  if (platform === 'darwin') {
    return {
      candidates: ['/usr/bin/caffeinate', 'caffeinate'],
      args: ['-i', '-w', String(pid)],
      expectReadyLine: false,
      useStdin: false,
      unsupportedLocalized: {
        zh: '未找到 macOS caffeinate 工具，防休眠不可用。',
        en: 'macOS caffeinate was not found; keep awake is unavailable.',
      },
    }
  }
  if (platform === 'win32') {
    const systemRoot = env.SystemRoot || 'C:\\Windows'
    return {
      candidates: [
        join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        'powershell.exe',
        'pwsh.exe',
      ],
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        WINDOWS_ENCODED_COMMAND,
      ],
      expectReadyLine: true,
      useStdin: true,
      unsupportedLocalized: {
        zh: '当前 Windows 环境无法调用防休眠接口（可能受 PowerShell 策略限制）。',
        en: 'This Windows environment cannot use the sleep-inhibition API (PowerShell policy may block it).',
      },
    }
  }
  if (platform === 'linux') {
    return {
      candidates: ['/usr/bin/systemd-inhibit', 'systemd-inhibit'],
      args: [
        '--what=idle:sleep',
        '--who=dsh-carry',
        '--why=Remote control session active',
        '--mode=block',
        '/bin/sh',
        '-c',
        'printf "READY\\n"; exec cat',
      ],
      expectReadyLine: true,
      useStdin: true,
      unsupportedLocalized: {
        zh: '当前 Linux 环境缺少 systemd-inhibit 或未运行 systemd-logind，防休眠不可用。',
        en: 'This Linux environment lacks systemd-inhibit or systemd-logind is not running; keep awake is unavailable.',
      },
    }
  }
  return null
}

function releaseChildSync(child: ChildProcess, useStdin: boolean): void {
  if (useStdin) {
    try {
      child.stdin?.end()
    } catch {
      /* pipe already closed */
    }
  }
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill()
    } catch {
      /* process already gone */
    }
  }
}

async function stopChild(child: ChildProcess, useStdin: boolean): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise<void>((resolve) => {
    let done = false
    let forceTimer: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      if (done) return
      done = true
      if (forceTimer) clearTimeout(forceTimer)
      resolve()
    }
    child.once('exit', finish)
    child.once('error', finish)
    if (useStdin) {
      try {
        child.stdin?.end()
      } catch {
        /* ignore */
      }
      forceTimer = setTimeout(() => {
        if (process.platform === 'win32' && child.pid) {
          execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => finish())
          return
        }
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        const killTimer = setTimeout(finish, 400)
        killTimer.unref?.()
      }, 1200)
      forceTimer.unref?.()
    } else {
      try {
        child.kill('SIGTERM')
      } catch {
        finish()
        return
      }
      forceTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          /* ignore */
        }
        finish()
      }, 1200)
      forceTimer.unref?.()
    }
  })
}

/**
 * Zero-dependency cross-platform idle sleep inhibitor.
 * Prevents system idle sleep while remote control is active without blocking screen dimming or lock.
 * Automatically releases if the Host process exits or crashes.
 */
export class KeepAwakeController {
  private readonly platform: NodeJS.Platform
  private readonly pid: number
  private readonly env: NodeJS.ProcessEnv
  private readonly spawnImpl: KeepAwakeSpawn
  private readonly log?: (message: string) => void
  private readonly readyTimeoutMs: number
  private readonly exitHook: () => void

  private supported: boolean
  private active = false
  private lastError: string | undefined
  private lastErrorLocalized: LocalizedText | undefined
  private desired = false
  private disposed = false
  private generation = 0
  private child: ChildProcess | undefined
  private childUsesStdin = false
  /** The current helper has been asked to exit and must not be reused by a concurrent on request. */
  private childClosing = false
  private spawning:
    | {
        child: ChildProcess
        useStdin: boolean
        cancel: () => void
      }
    | undefined
  private queue: Promise<void> = Promise.resolve()

  constructor(options: KeepAwakeOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.pid = options.pid ?? process.pid
    this.env = options.env ?? process.env
    this.spawnImpl = options.spawn ?? spawn
    this.log = options.log
    this.readyTimeoutMs = options.readyTimeoutMs ?? (this.platform === 'win32' ? 10_000 : 5000)
    const spec = platformSpec(this.platform, this.pid, this.env)
    this.supported = spec !== null
    if (!this.supported) {
      this.setFailure({
        zh: '当前操作系统暂不支持防休眠。',
        en: 'Keep awake is not supported on this operating system.',
      })
    }
    this.exitHook = () => {
      if (this.spawning) {
        releaseChildSync(this.spawning.child, this.spawning.useStdin)
        this.spawning = undefined
      }
      if (this.child) {
        releaseChildSync(this.child, this.childUsesStdin)
        this.child = undefined
      }
    }
    process.once('exit', this.exitHook)
  }

  status(): KeepAwakeStatus {
    return {
      supported: this.supported,
      active: this.active,
      ...(this.lastError ? { error: this.lastError } : {}),
      ...(this.lastErrorLocalized ? { errorLocalized: this.lastErrorLocalized } : {}),
    }
  }

  private setFailure(localized: LocalizedText): void {
    this.lastError = localized.zh
    this.lastErrorLocalized = localized
  }

  private clearFailure(): void {
    this.lastError = undefined
    this.lastErrorLocalized = undefined
  }

  async sync(shouldInhibit: boolean): Promise<KeepAwakeStatus> {
    if (this.disposed) return this.status()
    this.desired = shouldInhibit
    const ticket = ++this.generation
    if (!shouldInhibit) {
      if (this.spawning) {
        const pending = this.spawning
        this.spawning = undefined
        pending.cancel()
      }
      if (this.child) {
        // Begin releasing immediately so stale inhibitors cannot linger while waiting for the queue.
        if (this.childUsesStdin) {
          this.childClosing = true
          try {
            this.child.stdin?.end()
          } catch {
            /* ignore */
          }
        }
      }
    }
    const run = this.queue.then(async () => {
      if (this.disposed || ticket !== this.generation) return
      if (!this.desired) {
        await this.releaseCurrent()
        return
      }
      if (
        this.child &&
        this.active &&
        !this.childClosing &&
        this.child.exitCode === null &&
        this.child.signalCode === null
      ) {
        return
      }
      await this.releaseCurrent()
      await this.acquire(ticket)
    })
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    await run
    return this.status()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.desired = false
    ++this.generation
    process.removeListener('exit', this.exitHook)
    if (this.spawning) {
      const pending = this.spawning
      this.spawning = undefined
      pending.cancel()
    }
    if (this.child) {
      this.childClosing = true
      releaseChildSync(this.child, this.childUsesStdin)
    }
    await this.queue
    await this.releaseCurrent()
  }

  private async releaseCurrent(): Promise<void> {
    const current = this.child
    const useStdin = this.childUsesStdin
    if (current) this.childClosing = true
    this.child = undefined
    this.active = false
    this.childClosing = false
    if (this.supported) this.clearFailure()
    if (current) {
      await stopChild(current, useStdin)
    }
  }

  private async acquire(ticket: number): Promise<void> {
    const spec = platformSpec(this.platform, this.pid, this.env)
    if (!spec) {
      this.supported = false
      this.active = false
      this.setFailure({
        zh: '当前操作系统暂不支持防休眠。',
        en: 'Keep awake is not supported on this operating system.',
      })
      return
    }

    let lastFailure: LocalizedText | undefined
    let missingAll = true

    for (const candidate of spec.candidates) {
      if (this.disposed || ticket !== this.generation || !this.desired) return
      const attempt = await this.spawnCandidate(candidate, spec, ticket)
      if (attempt.ok) {
        if (this.disposed || ticket !== this.generation || !this.desired) {
          await stopChild(attempt.child, spec.useStdin)
          return
        }
        this.supported = true
        this.active = true
        this.childClosing = false
        this.clearFailure()
        this.child = attempt.child
        this.childUsesStdin = spec.useStdin
        attempt.child.once('exit', (code, signal) => {
          if (this.child !== attempt.child) return
          this.child = undefined
          this.active = false
          if (this.disposed || !this.desired || this.childClosing) return
          const reason = signal ?? code ?? 'unknown'
          this.setFailure({
            zh: `防休眠后台进程已意外退出（${reason}）。`,
            en: `The keep-awake helper exited unexpectedly (${reason}).`,
          })
          this.log?.(`[keep-awake] helper exited unexpectedly: code=${String(code)} signal=${String(signal)}`)
        })
        return
      }
      if (!attempt.missing) missingAll = false
      if (attempt.reason) lastFailure = attempt.reason
      if (!attempt.missing && !attempt.tryNext) break
    }

    if (this.disposed || ticket !== this.generation || !this.desired) return
    this.active = false
    if (missingAll) this.supported = false
    this.setFailure(lastFailure ?? spec.unsupportedLocalized)
    this.log?.(`[keep-awake] unable to inhibit sleep: ${this.lastError}`)
  }

  private spawnCandidate(
    file: string,
    spec: PlatformSpec,
    ticket: number,
  ): Promise<
    { ok: true; child: ChildProcess } | { ok: false; missing: boolean; tryNext?: boolean; reason?: LocalizedText }
  > {
    return new Promise((resolve) => {
      let settled = false
      let child: ChildProcess | undefined
      let stderrText = ''
      let stdoutText = ''
      let timer: ReturnType<typeof setTimeout> | undefined

      const finish = (
        result:
          | { ok: true; child: ChildProcess }
          | { ok: false; missing: boolean; tryNext?: boolean; reason?: LocalizedText },
      ) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (child && this.spawning?.child === child) this.spawning = undefined
        resolve(result)
      }

      try {
        child = this.spawnImpl(file, spec.args, {
          stdio: spec.expectReadyLine ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'],
          windowsHide: true,
          detached: false,
          env: this.env,
        })
      } catch (failure) {
        const err = failure as NodeJS.ErrnoException
        const detail = err?.message
        const detailEn = detail && !/[\u4e00-\u9fff]/.test(detail) ? detail : spec.unsupportedLocalized.en
        finish({
          ok: false,
          missing: err?.code === 'ENOENT',
          reason: detail ? { zh: detail, en: detailEn } : spec.unsupportedLocalized,
        })
        return
      }

      const cancelSpawn = () => {
        if (settled) return
        releaseChildSync(child, spec.useStdin)
        finish({ ok: false, missing: false })
      }
      if (this.disposed || ticket !== this.generation || !this.desired) {
        cancelSpawn()
        return
      }
      this.spawning = { child, useStdin: spec.useStdin, cancel: cancelSpawn }

      child.stdin?.on('error', () => {
        /* ignore EPIPE when helper exits early */
      })
      child.stderr?.on('data', (chunk: Buffer | string) => {
        stderrText = (stderrText + String(chunk)).slice(-600)
      })

      child.once('error', (failure) => {
        const err = failure as NodeJS.ErrnoException
        const detail = err?.code === 'ENOENT' ? undefined : err?.message
        const detailEn = detail && !/[\u4e00-\u9fff]/.test(detail) ? detail : spec.unsupportedLocalized.en
        finish({
          ok: false,
          missing: err?.code === 'ENOENT',
          reason: detail ? { zh: detail, en: detailEn } : spec.unsupportedLocalized,
        })
      })

      child.once('exit', (code) => {
        if (settled) return
        const firstLine = stderrText.trim().split(/\r?\n/)[0]?.slice(0, 180)
        const unavailable =
          this.platform === 'linux' &&
          /failed to connect to bus|no such file|access denied|permission/i.test(stderrText)
        if (unavailable) this.supported = false
        finish({
          ok: false,
          missing: false,
          tryNext: this.platform === 'win32' && code !== 0,
          reason: firstLine
            ? {
                zh: `${spec.unsupportedLocalized.zh} (${firstLine})`,
                en: /[\u4e00-\u9fff]/.test(firstLine)
                  ? spec.unsupportedLocalized.en
                  : `${spec.unsupportedLocalized.en} (${firstLine})`,
              }
            : spec.unsupportedLocalized,
        })
      })

      if (!spec.expectReadyLine) {
        child.once('spawn', () => {
          // Give caffeinate a brief moment to fail fast on invalid flags before reporting active.
          timer = setTimeout(() => {
            if (settled) return
            if (this.disposed || ticket !== this.generation || !this.desired) {
              void stopChild(child, spec.useStdin)
              finish({ ok: false, missing: false })
              return
            }
            finish({ ok: true, child })
          }, 40)
          timer.unref?.()
        })
        return
      }

      child.stdout?.on('data', (chunk: Buffer | string) => {
        if (settled) return
        stdoutText = (stdoutText + String(chunk)).slice(-200)
        if (/(?:^|\r?\n)READY(?:\r?\n|$)/.test(stdoutText)) {
          finish({ ok: true, child })
        }
      })

      timer = setTimeout(() => {
        if (settled) return
        void stopChild(child, spec.useStdin)
        finish({
          ok: false,
          missing: false,
          tryNext: this.platform === 'win32',
          reason: {
            zh: '防休眠启动超时，请检查系统电源或脚本策略。',
            en: 'Keep-awake start timed out; check system power settings or script policy.',
          },
        })
      }, this.readyTimeoutMs)
      timer.unref?.()
    })
  }
}
