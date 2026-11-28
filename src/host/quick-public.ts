/**
 * One-click public access. Prefer the Tailscale this computer already has, fall back to a
 * temporary cloudflared quick tunnel, and never download a binary: when neither is installed the
 * panel receives copyable winget/brew commands instead.
 *
 * The module owns provider choice and process lifetime only. The Host still saves the fixed domain,
 * opens the gateway on the public port and decides when a pairing code may be shown.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'

export type QuickPublicPhase = 'idle' | 'probing' | 'starting' | 'verifying' | 'ready' | 'error'
export type QuickPublicProvider = 'tailscale' | 'cloudflared'

/** A command the panel can show and copy; the plugin never runs a package manager itself. */
export interface QuickPublicInstallHint {
  provider: QuickPublicProvider
  label: string
  command: string
}

export interface QuickPublicState {
  phase: QuickPublicPhase
  provider: QuickPublicProvider | null
  /** The public origin, once a tunnel reported it. */
  url?: string
  /** Why the preferred provider was skipped, or why the whole attempt failed. */
  reason?: string
  /** Present only when neither provider is installed. */
  installHints?: QuickPublicInstallHint[]
}

/** A tunnel already answering at `url`; `stop()` ends it and is safe to call twice. */
export interface QuickPublicTunnel {
  url: string
  stop(): Promise<void>
}

export class QuickPublicError extends Error {
  constructor(
    readonly reason: string,
    readonly installHints?: QuickPublicInstallHint[],
  ) {
    super(reason)
    this.name = 'QuickPublicError'
  }
}

export interface QuickPublicCommandResult {
  ok: boolean
  stdout: string
  stderr: string
  /** The executable is not on this computer (or not at the expected path). */
  missing: boolean
}

export type QuickPublicCommand = (file: string, args: string[], timeoutMs: number) => Promise<QuickPublicCommandResult>
export type QuickPublicSpawn = (file: string, args: string[], env: NodeJS.ProcessEnv) => ChildProcess

export interface QuickPublicOptions {
  /** The gateway port the tunnel must reach: public mode listens on this one. */
  port: number
  /** The proxy this computer uses for its own outbound traffic; handed to the tunnel process. */
  proxy?: string
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  command?: QuickPublicCommand
  spawn?: QuickPublicSpawn
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** How long cloudflared may take to report an address. */
  startTimeoutMs?: number
  log?: (message: string) => void
}

export interface QuickPublicTools {
  tailscale?: string
  cloudflared?: string
}

export interface QuickPublicTailscaleStatus {
  running: boolean
  reason?: string
  /** https://<machine>.<tailnet>.ts.net, when Tailscale reports it. */
  domain?: string
}

export interface QuickPublicOpening {
  provider: QuickPublicProvider
  tunnel: QuickPublicTunnel
  /** Why the preferred provider was skipped. */
  reason?: string
}

export interface QuickPublicWaitOptions {
  probe: () => Promise<boolean>
  timeoutMs?: number
  intervalMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** `tailscale funnel` prints the address it opened; the status document carries it too. */
const TAILSCALE_DOMAIN = /https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net)\b/i
const QUICK_TUNNEL_DOMAIN = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)\b/i

function runCommand(file: string, args: string[], timeoutMs: number): Promise<QuickPublicCommandResult> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      const failure = error as NodeJS.ErrnoException | null
      resolve({
        ok: !failure,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? '') || failure?.message || '',
        missing: failure?.code === 'ENOENT',
      })
    })
  })
}

/** Where each provider usually lives, before falling back to `PATH`. */
function binaryCandidates(platform: NodeJS.Platform, provider: QuickPublicProvider, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    const programFiles = env.ProgramFiles ?? 'C:\\Program Files'
    const local = env.LOCALAPPDATA ?? ''
    return provider === 'tailscale'
      ? [join(programFiles, 'Tailscale', 'tailscale.exe'), 'tailscale']
      : [
          join(local, 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe'),
          join(programFiles, 'cloudflared', 'cloudflared.exe'),
          'cloudflared',
        ]
  }
  if (platform === 'darwin')
    return provider === 'tailscale'
      ? [
          '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
          '/opt/homebrew/bin/tailscale',
          '/usr/local/bin/tailscale',
          'tailscale',
        ]
      : ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', 'cloudflared']
  return [`/usr/bin/${provider}`, `/usr/local/bin/${provider}`, provider]
}

/** Which providers this computer already has. Nothing is downloaded here, by design. */
export async function detectQuickPublicTools(options: QuickPublicOptions): Promise<QuickPublicTools> {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const command = options.command ?? runCommand
  const found: QuickPublicTools = {}
  for (const provider of ['tailscale', 'cloudflared'] as const) {
    for (const file of binaryCandidates(platform, provider, env)) {
      const result = await command(file, provider === 'tailscale' ? ['version'] : ['--version'], 5000)
      if (result.missing) continue
      // Installed but refusing `--version` still means the user has it; the real call reports why.
      found[provider] = file
      break
    }
  }
  return found
}

export async function readTailscaleStatus(
  options: QuickPublicOptions,
  file: string,
): Promise<QuickPublicTailscaleStatus> {
  const command = options.command ?? runCommand
  const result = await command(file, ['status', '--json'], 8000)
  if (!result.ok) return { running: false, reason: 'Tailscale 未运行或未登录，请先在电脑上登录 Tailscale。' }
  let parsed: unknown
  try {
    parsed = JSON.parse(result.stdout)
  } catch {
    return { running: false, reason: '无法读取 Tailscale 状态，请确认 Tailscale 已登录并运行。' }
  }
  const row = parsed as { BackendState?: unknown; Self?: { DNSName?: unknown } }
  if (row.BackendState !== 'Running')
    return {
      running: false,
      reason: `Tailscale 当前状态为 ${
        typeof row.BackendState === 'string' ? row.BackendState : '未知'
      }，请先登录并保持运行。`,
    }
  const name = typeof row.Self?.DNSName === 'string' ? row.Self.DNSName.replace(/\.$/, '') : ''
  return { running: true, ...(name ? { domain: `https://${name}` } : {}) }
}

function tailscaleFailure(result: QuickPublicCommandResult): string {
  const text = `${result.stderr} ${result.stdout}`.toLowerCase()
  if (/not logged in|logged out|needslogin|login required/.test(text))
    return 'Tailscale 未登录，请先在电脑上登录 Tailscale。'
  if (/funnel/.test(text) && /acl|access|permission|denied|not allowed|disabled/.test(text))
    return 'Tailscale ACL 未放行 Funnel：请在 Access Controls 中添加 allowFunnel。'
  if (/https|certificate|cert/.test(text) && /enable|disabled|not available|unavailable/.test(text))
    return 'Tailscale 未开启 HTTPS 证书：请在 Admin Console → DNS 开启 MagicDNS 与 HTTPS Certificates。'
  const line = result.stderr.trim().split('\n')[0] ?? ''
  return line ? `Tailscale Funnel 开启失败：${line.slice(0, 160)}` : 'Tailscale Funnel 开启失败。'
}

async function startTailscale(options: QuickPublicOptions, file: string): Promise<QuickPublicTunnel> {
  const command = options.command ?? runCommand
  const status = await readTailscaleStatus(options, file)
  if (!status.running) throw new QuickPublicError(status.reason ?? 'Tailscale 不可用。')
  const result = await command(file, ['funnel', '--bg', `http://127.0.0.1:${options.port}`], 30_000)
  if (!result.ok) throw new QuickPublicError(tailscaleFailure(result))
  const url = TAILSCALE_DOMAIN.exec(result.stdout)?.[1] ?? TAILSCALE_DOMAIN.exec(result.stderr)?.[1] ?? status.domain
  if (!url) throw new QuickPublicError('Tailscale 没有返回 Funnel 域名，请检查 HTTPS 证书与 ACL 配置。')
  const origin = url.startsWith('https://') ? url : `https://${url}`
  let stopped = false
  return {
    url: origin.toLowerCase(),
    async stop() {
      if (stopped) return
      stopped = true
      // Only the 443 entry this plugin opened: another service may use Funnel on its own port.
      await command(file, ['funnel', '--https=443', 'off'], 10_000).catch(() => undefined)
    },
  }
}

async function endChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise<void>((resolve) => {
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      resolve()
    }
    timer = setTimeout(() => {
      // Terminate only this plugin's own process tree, cloudflared included.
      if (process.platform === 'win32' && child.pid) {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => finish())
        return
      }
      try {
        child.kill('SIGKILL')
      } catch {
        /* already gone */
      }
      finish()
    }, 2000)
    timer.unref?.()
    child.once('exit', finish)
    try {
      child.kill()
    } catch {
      finish()
    }
  })
}

async function startCloudflared(options: QuickPublicOptions, file: string): Promise<QuickPublicTunnel> {
  const port = options.port
  const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env) }
  if (options.proxy)
    for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy']) env[name] = options.proxy
  const spawnProcess =
    options.spawn ??
    ((command: string, args: string[], childEnv: NodeJS.ProcessEnv) =>
      spawn(command, args, { env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }))
  // HTTP/2 keeps the tunnel on TCP 7844, the one transport a computer proxy can carry.
  const args = ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`]
  const child = spawnProcess(file, args, env)
  const timeoutMs = options.startTimeoutMs ?? 60_000
  const url = await new Promise<string>((resolve, reject) => {
    let text = ''
    let settled = false
    const finish = (failure: Error | null, value?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (failure) reject(failure)
      else resolve(value!)
    }
    const timer = setTimeout(
      () => finish(new QuickPublicError('cloudflared 在 60 秒内没有返回公网地址，请检查电脑的网络或代理。')),
      timeoutMs,
    )
    timer.unref?.()
    const read = (chunk: Buffer | string) => {
      text = (text + String(chunk)).slice(-4000)
      const found = QUICK_TUNNEL_DOMAIN.exec(text)
      if (found?.[1]) finish(null, `https://${found[1].toLowerCase()}`)
    }
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)
    child.once('error', (failure) => finish(new QuickPublicError(`无法启动 cloudflared：${failure.message}`)))
    child.once('exit', (code) => {
      if (settled) return
      finish(new QuickPublicError(`cloudflared 已退出（${code ?? '未知'}），请检查网络或代理。`))
    })
  }).catch(async (failure: unknown) => {
    await endChild(child)
    throw failure instanceof Error ? failure : new QuickPublicError('cloudflared 启动失败。')
  })
  let stopped = false
  return {
    url,
    async stop() {
      if (stopped) return
      stopped = true
      await endChild(child)
    },
  }
}

/**
 * Polls the public entry until it answers with this computer's identity. A quick tunnel's DNS
 * record needs a few seconds to exist, so one probe is not a verdict.
 */
export async function waitForPublicEntry(options: QuickPublicWaitOptions): Promise<boolean> {
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const intervalMs = options.intervalMs ?? 2000
  const deadline = now() + (options.timeoutMs ?? 60_000)
  // Bounded as well as timed: a frozen clock in a test must not loop forever.
  const attempts = Math.max(1, Math.ceil((options.timeoutMs ?? 60_000) / intervalMs) + 1)
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await options.probe().catch(() => false)) return true
    if (now() >= deadline) return false
    await sleep(intervalMs)
  }
  return false
}

/** winget / brew commands for the current system; nothing is executed by the plugin. */
export function installHints(platform: NodeJS.Platform = process.platform): QuickPublicInstallHint[] {
  if (platform === 'win32')
    return [
      {
        provider: 'tailscale',
        label: 'Tailscale（长期固定地址）',
        command: 'winget install --id Tailscale.Tailscale -e',
      },
      {
        provider: 'cloudflared',
        label: 'cloudflared（临时公网）',
        command: 'winget install --id Cloudflare.cloudflared -e',
      },
    ]
  if (platform === 'darwin')
    return [
      { provider: 'tailscale', label: 'Tailscale（长期固定地址）', command: 'brew install --cask tailscale' },
      { provider: 'cloudflared', label: 'cloudflared（临时公网）', command: 'brew install cloudflared' },
    ]
  return []
}

/** Opens a public entry with the best provider this computer has, in preference order. */
export async function openQuickPublic(options: QuickPublicOptions): Promise<QuickPublicOpening> {
  const tools = await detectQuickPublicTools(options)
  const reasons: string[] = []
  if (tools.tailscale) {
    try {
      return { provider: 'tailscale', tunnel: await startTailscale(options, tools.tailscale) }
    } catch (failure) {
      reasons.push(failure instanceof QuickPublicError ? failure.reason : 'Tailscale Funnel 开启失败。')
    }
  } else reasons.push('未检测到 Tailscale。')
  if (tools.cloudflared) {
    try {
      return {
        provider: 'cloudflared',
        tunnel: await startCloudflared(options, tools.cloudflared),
        ...(reasons.length ? { reason: reasons.join(' ') } : {}),
      }
    } catch (failure) {
      reasons.push(failure instanceof QuickPublicError ? failure.reason : 'cloudflared 启动失败。')
    }
  } else reasons.push('未检测到 cloudflared。')
  throw new QuickPublicError(
    `一键开启公网失败：${reasons.join(' ')}`,
    tools.tailscale || tools.cloudflared ? undefined : installHints(options.platform),
  )
}
