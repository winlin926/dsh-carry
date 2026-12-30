/**
 * One-click public access. Prefer the Tailscale this computer already has, fall back to a
 * temporary cloudflared quick tunnel, and never download a binary: when neither is installed the
 * panel receives copyable winget/brew commands instead.
 *
 * The module owns provider choice and process lifetime only. The Host still saves the fixed domain,
 * opens the gateway on the public port and decides when a pairing code may be shown.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { writeFileAtomicSync } from '../shared/atomic-file.js'
import type {
  LocalizedText,
  QuickPublicInstallHint,
  QuickPublicPhase,
  QuickPublicProvider,
  QuickPublicState,
} from '../shared/manage-contract.js'

export type { QuickPublicInstallHint, QuickPublicPhase, QuickPublicProvider, QuickPublicState }

/** Persisted only while DSH Carry itself created the active Tailscale Funnel, so crash recovery never touches user funnels. */
export const TAILSCALE_FUNNEL_MARKER_FILE = 'tailscale-funnel.json'

interface TailscaleFunnelMarker {
  version: 1
  target: string
  port: number
  origin?: string
  createdAt: number
  pid: number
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
    readonly reasonLocalized?: LocalizedText,
  ) {
    super(reason)
    this.name = 'QuickPublicError'
  }
}

const localized = (zh: string, en: string): LocalizedText => ({ zh, en })
const quickError = (zh: string, en: string, installHints?: QuickPublicInstallHint[]): QuickPublicError =>
  new QuickPublicError(zh, installHints, localized(zh, en))

export interface QuickPublicCommandResult {
  ok: boolean
  stdout: string
  stderr: string
  /** The executable is not on this computer (or not at the expected path). */
  missing: boolean
}

export type QuickPublicCommand = (
  file: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<QuickPublicCommandResult>
export type QuickPublicSpawn = (file: string, args: string[], env: NodeJS.ProcessEnv) => ChildProcess

export interface QuickPublicOptions {
  /** The gateway port the tunnel must reach: public mode listens on this one. */
  port: number
  /** Per-profile storage directory used to track app-created Tailscale Funnel markers for crash cleanup. */
  storage?: string
  /** The proxy this computer uses for its own outbound traffic; handed to the tunnel process. */
  proxy?: string
  /** Optional explicit provider chosen from the settings list instead of auto-selecting. */
  preferredProvider?: QuickPublicProvider
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  command?: QuickPublicCommand
  spawn?: QuickPublicSpawn
  signal?: AbortSignal
  onStarting?: (provider: QuickPublicProvider) => void
  onExit?: (failure: QuickPublicError) => void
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
  reasonLocalized?: LocalizedText
  /** https://<machine>.<tailnet>.ts.net, when Tailscale reports it. */
  domain?: string
}

export interface QuickPublicOpening {
  provider: QuickPublicProvider
  tunnel: QuickPublicTunnel
  /** Why the preferred provider was skipped. */
  reason?: string
  reasonLocalized?: LocalizedText
}

export interface QuickPublicWaitOptions {
  probe: () => Promise<boolean>
  signal?: AbortSignal
  timeoutMs?: number
  intervalMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** `tailscale funnel` prints the address it opened; the status document carries it too. */
const TAILSCALE_DOMAIN = /https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net)\b/i
const QUICK_TUNNEL_DOMAIN = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)\b/i

function runCommand(
  file: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<QuickPublicCommandResult> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024, signal },
      (error, stdout, stderr) => {
        const failure = error as NodeJS.ErrnoException | null
        resolve({
          ok: !failure,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? '') || failure?.message || '',
          missing: failure?.code === 'ENOENT',
        })
      },
    )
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
  const providers: QuickPublicProvider[] = options.preferredProvider
    ? [options.preferredProvider]
    : ['tailscale', 'cloudflared']
  await Promise.all(
    providers.map(async (provider) => {
      for (const file of binaryCandidates(platform, provider, env)) {
        options.signal?.throwIfAborted()
        const result = await command(file, provider === 'tailscale' ? ['version'] : ['--version'], 5000, options.signal)
        options.signal?.throwIfAborted()
        if (result.missing) continue
        // Installed but refusing `--version` still means the user has it; the real call reports why.
        found[provider] = file
        break
      }
    }),
  )
  return found
}

async function readTailscaleStatus(options: QuickPublicOptions, file: string): Promise<QuickPublicTailscaleStatus> {
  const command = options.command ?? runCommand
  const result = await command(file, ['status', '--json'], 8000, options.signal)
  options.signal?.throwIfAborted()
  if (!result.ok)
    return {
      running: false,
      reason: 'Tailscale 未运行或未登录，请先在电脑上登录 Tailscale。',
      reasonLocalized: localized(
        'Tailscale 未运行或未登录，请先在电脑上登录 Tailscale。',
        'Tailscale is not running or signed in. Sign in to Tailscale on this computer first.',
      ),
    }
  let parsed: unknown
  try {
    parsed = JSON.parse(result.stdout)
  } catch {
    return {
      running: false,
      reason: '无法读取 Tailscale 状态，请确认 Tailscale 已登录并运行。',
      reasonLocalized: localized(
        '无法读取 Tailscale 状态，请确认 Tailscale 已登录并运行。',
        'Could not read Tailscale status. Make sure Tailscale is signed in and running.',
      ),
    }
  }
  const row = parsed as { BackendState?: unknown; Self?: { DNSName?: unknown } }
  if (row.BackendState !== 'Running') {
    const state = typeof row.BackendState === 'string' ? row.BackendState : '未知'
    const stateEn = typeof row.BackendState === 'string' ? row.BackendState : 'unknown'
    return {
      running: false,
      reason: `Tailscale 当前状态为 ${state}，请先登录并保持运行。`,
      reasonLocalized: localized(
        `Tailscale 当前状态为 ${state}，请先登录并保持运行。`,
        `Tailscale is currently ${stateEn}. Sign in and keep it running first.`,
      ),
    }
  }
  const name = typeof row.Self?.DNSName === 'string' ? row.Self.DNSName.replace(/\.$/, '') : ''
  return { running: true, ...(name ? { domain: `https://${name}` } : {}) }
}

function tailscaleFailure(result: QuickPublicCommandResult, platform: NodeJS.Platform): LocalizedText {
  const text = `${result.stderr} ${result.stdout}`.toLowerCase()
  if (/not logged in|logged out|needslogin|login required/.test(text))
    return localized(
      'Tailscale 未登录，请先在电脑上登录 Tailscale。',
      'Tailscale is not signed in. Sign in to Tailscale on this computer first.',
    )
  const isTailnetAclError =
    /\bacl\b|tailnet|nodeattrs|login\.tailscale\.com|funnel is not (?:allowed|enabled)|not allowed to use funnel/.test(
      text,
    )
  if (
    platform === 'linux' &&
    (/--operator|must be root|run with sudo|requires root|serve config denied/.test(text) ||
      (!isTailnetAclError && /access denied|permission denied/.test(text)))
  )
    return localized(
      '当前 Linux 用户没有配置 Tailscale Funnel 的本地权限。请在终端执行一次 sudo tailscale set --operator=$USER，再回远程控制面板重试。',
      'This Linux user lacks local permission to configure Tailscale Funnel. Run "sudo tailscale set --operator=$USER" once in the terminal, then try again.',
    )
  if (/funnel/.test(text) && /acl|access|permission|denied|not allowed|disabled/.test(text))
    return localized(
      'Tailscale ACL 未放行 Funnel。请在 Access Controls 的 nodeAttrs 中为这台设备添加 attr: ["funnel"]，保存后回远程控制面板点「重新检测」。',
      'Tailscale ACL does not allow Funnel. Add attr: ["funnel"] to this device in Access Controls → nodeAttrs, save, then re-check in Remote Control.',
    )
  if (/https|certificate|cert/.test(text) && /enable|disabled|not available|unavailable/.test(text))
    return localized(
      'Tailscale 未开启 HTTPS 证书：请在 Admin Console → DNS 开启 MagicDNS 与 HTTPS Certificates。',
      'Tailscale HTTPS certificates are disabled. Enable MagicDNS and HTTPS Certificates in the Admin Console → DNS.',
    )
  const line = result.stderr.trim().split('\n')[0] ?? ''
  const enLine = /[\u4e00-\u9fff]/.test(line) ? '' : line.slice(0, 160)
  return localized(
    line ? `Tailscale Funnel 开启失败：${line.slice(0, 160)}` : 'Tailscale Funnel 开启失败。',
    enLine ? `Could not enable Tailscale Funnel: ${enLine}` : 'Could not enable Tailscale Funnel.',
  )
}

/** Normalized proxy target as Tailscale stores it in the funnel serve config. */
function funnelTarget(value: string): string {
  return value.trim().replace(/\/+$/, '').toLowerCase()
}

/** The 443 funnel targets in `tailscale funnel status --json`, or undefined when the shape is unknown. */
function funnelTargetsOf(config: unknown): string[] | undefined {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return undefined
  const row = config as Record<string, unknown>
  const web = row.Web
  if (web === undefined || web === null) return []
  if (typeof web !== 'object' || Array.isArray(web)) return undefined
  const allow = row.AllowFunnel
  if (allow !== undefined && (!allow || typeof allow !== 'object' || Array.isArray(allow))) return undefined
  const targets: string[] = []
  for (const [site, value] of Object.entries(web as Record<string, unknown>)) {
    if (!site.endsWith(':443')) continue
    if (allow && (allow as Record<string, unknown>)[site] !== true) continue
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const handlers = (value as Record<string, unknown>).Handlers
    if (!handlers || typeof handlers !== 'object' || Array.isArray(handlers)) continue
    for (const handler of Object.values(handlers as Record<string, unknown>)) {
      if (!handler || typeof handler !== 'object' || Array.isArray(handler)) continue
      const proxy = (handler as Record<string, unknown>).Proxy
      if (typeof proxy === 'string') targets.push(funnelTarget(proxy))
    }
  }
  return targets
}

async function readFunnelTargets(
  options: Pick<QuickPublicOptions, 'command'>,
  file: string,
): Promise<string[] | undefined> {
  const command = options.command ?? runCommand
  const result = await command(file, ['funnel', 'status', '--json'], 8000)
  if (!result.ok) return undefined
  try {
    return funnelTargetsOf(JSON.parse(result.stdout))
  } catch {
    return undefined
  }
}

function readTailscaleFunnelMarker(file: string): TailscaleFunnelMarker | undefined {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
    const row = raw as Record<string, unknown>
    if (row.version !== 1 || typeof row.target !== 'string' || !row.target.trim()) return undefined
    if (typeof row.port !== 'number' || !Number.isInteger(row.port) || row.port <= 0 || row.port > 65535)
      return undefined
    return {
      version: 1,
      target: funnelTarget(row.target),
      port: row.port,
      ...(typeof row.origin === 'string' && row.origin.trim() ? { origin: row.origin.trim() } : {}),
      createdAt: typeof row.createdAt === 'number' ? row.createdAt : 0,
      pid: typeof row.pid === 'number' ? row.pid : 0,
    }
  } catch {
    return undefined
  }
}

function writeTailscaleFunnelMarker(file: string, marker: TailscaleFunnelMarker, log?: (msg: string) => void): void {
  try {
    writeFileAtomicSync(file, JSON.stringify(marker), { mode: 0o600 })
  } catch (failure) {
    log?.(
      `[quick-public] failed to write Tailscale Funnel marker: ${failure instanceof Error ? failure.message : String(failure)}`,
    )
  }
}

function removeTailscaleFunnelMarker(file: string): void {
  try {
    rmSync(file, { force: true })
  } catch {
    /* best effort cleanup */
  }
}

/**
 * Cleans up a Tailscale Funnel left behind by an unclean exit of DSH Carry.
 * Never touches a Funnel unless a marker written by DSH Carry exists AND the live Tailscale
 * Funnel still points exclusively at that exact recorded target.
 */
export async function cleanupStaleTailscaleFunnel(options: {
  storage: string
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  command?: QuickPublicCommand
  log?: (message: string) => void
}): Promise<boolean> {
  const markerFile = join(options.storage, TAILSCALE_FUNNEL_MARKER_FILE)
  if (!existsSync(markerFile)) return false
  const marker = readTailscaleFunnelMarker(markerFile)
  if (!marker) {
    removeTailscaleFunnelMarker(markerFile)
    return false
  }
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const command = options.command ?? runCommand
  let binary: string | undefined
  for (const candidate of binaryCandidates(platform, 'tailscale', env)) {
    const version = await command(candidate, ['version'], 5000)
    if (!version.missing) {
      binary = candidate
      break
    }
  }
  if (!binary) {
    removeTailscaleFunnelMarker(markerFile)
    return false
  }
  const current = await readFunnelTargets({ command }, binary)
  // Cannot inspect current Funnel state (e.g. daemon temporarily stopped): never guess, keep marker for later.
  if (current === undefined) return false
  if (current.length === 0) {
    removeTailscaleFunnelMarker(markerFile)
    return false
  }
  const matchesOnlyOurs = current.every((item) => item === marker.target)
  if (!matchesOnlyOurs) {
    // The user configured or replaced Funnel with another target; never touch it and drop our stale marker.
    removeTailscaleFunnelMarker(markerFile)
    return false
  }
  const result = await command(binary, ['funnel', '--https=443', 'off'], 10_000)
  if (!result.ok) {
    options.log?.(
      `[quick-public] failed to clean up stale Tailscale Funnel (${marker.target}): ${result.stderr.trim() || 'unknown error'}`,
    )
    return false
  }
  removeTailscaleFunnelMarker(markerFile)
  options.log?.(`[quick-public] cleaned up leftover Tailscale Funnel for ${marker.target}`)
  return true
}

async function startTailscale(options: QuickPublicOptions, file: string): Promise<QuickPublicTunnel> {
  const command = options.command ?? runCommand
  const status = await readTailscaleStatus(options, file)
  if (!status.running)
    throw new QuickPublicError(
      status.reason ?? 'Tailscale 不可用。',
      undefined,
      status.reasonLocalized ?? localized('Tailscale 不可用。', 'Tailscale is unavailable.'),
    )
  const target = funnelTarget(`http://127.0.0.1:${options.port}`)
  const before = await readFunnelTargets(options, file)
  const ownedByUs = before !== undefined && before.length === 0
  const markerFile = ownedByUs && options.storage ? join(options.storage, TAILSCALE_FUNNEL_MARKER_FILE) : undefined
  const persistMarker = (origin?: string) => {
    if (!markerFile) return
    writeTailscaleFunnelMarker(
      markerFile,
      {
        version: 1,
        target,
        port: options.port,
        ...(origin ? { origin } : {}),
        createdAt: (options.now ?? Date.now)(),
        pid: process.pid,
      },
      options.log,
    )
  }
  const clearMarker = () => {
    if (markerFile) removeTailscaleFunnelMarker(markerFile)
  }
  let stopped = false
  const stop = async () => {
    if (stopped) return
    // Never close a funnel this run did not create, or one whose prior state could not be read.
    if (!ownedByUs) {
      stopped = true
      return
    }
    const current = await readFunnelTargets(options, file)
    if (current === undefined) {
      stopped = true
      return
    }
    const stillOurs = current.length > 0 && current.every((item) => item === target)
    if (!stillOurs) {
      clearMarker()
      stopped = true
      return
    }
    const result = await command(file, ['funnel', '--https=443', 'off'], 10_000)
    if (!result.ok) {
      const detail = result.stderr.trim().split('\n')[0]?.slice(0, 160)
      const zh = `Tailscale Funnel 未能关闭，请检查 Tailscale 后重试。${detail ? ` ${detail}` : ''}`
      const detailEn = detail && !/[\u4e00-\u9fff]/.test(detail) ? detail : undefined
      throw new QuickPublicError(
        zh,
        undefined,
        localized(
          zh,
          `Could not turn off Tailscale Funnel. Check Tailscale and try again.${detailEn ? ` ${detailEn}` : ''}`,
        ),
      )
    }
    clearMarker()
    stopped = true
  }
  options.signal?.throwIfAborted()
  persistMarker()
  let result: QuickPublicCommandResult
  try {
    result = await command(file, ['funnel', '--bg', `http://127.0.0.1:${options.port}`], 30_000, options.signal)
  } finally {
    // The daemon may have received the request before the CLI was interrupted.
    if (options.signal?.aborted) await stop()
  }
  options.signal?.throwIfAborted()
  if (!result.ok) {
    if (markerFile) {
      const afterFailure = await readFunnelTargets(options, file)
      if (afterFailure !== undefined && (afterFailure.length === 0 || !afterFailure.every((item) => item === target))) {
        clearMarker()
      }
    }
    const failure = tailscaleFailure(result, options.platform ?? process.platform)
    throw new QuickPublicError(failure.zh, undefined, failure)
  }
  const url = TAILSCALE_DOMAIN.exec(result.stdout)?.[1] ?? TAILSCALE_DOMAIN.exec(result.stderr)?.[1] ?? status.domain
  if (!url) {
    await stop()
    throw quickError(
      'Tailscale 没有返回 Funnel 域名，请检查 HTTPS 证书与 ACL 配置。',
      'Tailscale did not return a Funnel domain. Check HTTPS certificates and ACL settings.',
    )
  }
  const origin = (url.startsWith('https://') ? url : `https://${url}`).toLowerCase()
  persistMarker(origin)
  return { url: origin, stop }
}

async function endChild(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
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
  const { signal } = options
  signal?.throwIfAborted()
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
  const onProcessExit = () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    try {
      child.kill()
    } catch {
      /* ignore */
    }
  }
  process.once('exit', onProcessExit)
  child.once('exit', () => process.off('exit', onProcessExit))
  const timeoutMs = options.startTimeoutMs ?? 60_000
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    process.off('exit', onProcessExit)
    await endChild(child)
  }
  const url = await new Promise<string>((resolve, reject) => {
    let text = ''
    let settled = false
    let announced = false
    const finish = (failure: unknown, value?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (value === undefined) reject(failure)
      else {
        announced = true
        resolve(value)
      }
    }
    const abort = () => finish(signal?.reason)
    const failed = (failure: QuickPublicError) => {
      if (stopping) return
      if (announced) options.onExit?.(failure)
      else finish(failure)
    }
    const timer = setTimeout(
      () =>
        finish(
          quickError(
            'cloudflared 在 60 秒内没有返回外网地址，请检查电脑的网络或代理。',
            'cloudflared did not return a public address within 60 seconds. Check the computer network or proxy.',
          ),
        ),
      timeoutMs,
    )
    timer.unref?.()
    const read = (chunk: Buffer | string) => {
      if (settled) return
      text = (text + String(chunk)).slice(-4000)
      const found = QUICK_TUNNEL_DOMAIN.exec(text)
      if (found?.[1]) finish(null, `https://${found[1].toLowerCase()}`)
    }
    child.stdout?.on('data', read)
    child.stderr?.on('data', read)
    child.once('error', (failure) => {
      const detailEn = /[\u4e00-\u9fff]/.test(failure.message) ? 'unknown error' : failure.message
      failed(quickError(`cloudflared 进程出错：${failure.message}`, `cloudflared process error: ${detailEn}`))
    })
    child.once('exit', (code) => {
      const shown = code ?? '未知'
      const shownEn = code ?? 'unknown'
      failed(
        quickError(
          `cloudflared 已退出（${shown}），请检查网络或代理后重试。`,
          `cloudflared exited (${shownEn}). Check the network or proxy and try again.`,
        ),
      )
    })
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
  }).catch(async (failure: unknown) => {
    await stop()
    throw failure
  })
  return { url, stop }
}

/**
 * Polls the public entry until it answers with this computer's identity. A quick tunnel's DNS
 * record needs a few seconds to exist, so one probe is not a verdict.
 */
export async function waitForPublicEntry(options: QuickPublicWaitOptions): Promise<boolean> {
  const now = options.now ?? Date.now
  const { signal } = options
  const delay = options.sleep ?? ((ms: number) => sleep(ms, undefined, { signal }))
  const intervalMs = options.intervalMs ?? 2000
  const deadline = now() + (options.timeoutMs ?? 60_000)
  // Bounded as well as timed: a frozen clock in a test must not loop forever.
  const attempts = Math.max(1, Math.ceil((options.timeoutMs ?? 60_000) / intervalMs) + 1)
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    signal?.throwIfAborted()
    const reachable = await options.probe().catch(() => false)
    signal?.throwIfAborted()
    if (reachable) return true
    if (now() >= deadline) return false
    try {
      await delay(intervalMs)
    } catch (failure) {
      signal?.throwIfAborted()
      throw failure
    }
  }
  return false
}

const TAILSCALE_DOWNLOAD_URL = 'https://tailscale.com/download'
const CLOUDFLARED_DOWNLOAD_URL =
  'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/'

/** Structured bilingual install guidance + winget/brew commands; nothing is executed by the plugin. */
export function installHints(platform: NodeJS.Platform = process.platform): QuickPublicInstallHint[] {
  if (platform === 'win32')
    return [
      {
        provider: 'tailscale',
        label: { zh: 'Tailscale（免费固定地址）', en: 'Tailscale (free stable address)' },
        downloadUrl: TAILSCALE_DOWNLOAD_URL,
        command: 'winget install --id Tailscale.Tailscale -e',
      },
      {
        provider: 'cloudflared',
        label: { zh: 'cloudflared（免登录临时外网）', en: 'cloudflared (no-login temporary tunnel)' },
        downloadUrl: CLOUDFLARED_DOWNLOAD_URL,
        command: 'winget install --id Cloudflare.cloudflared -e',
      },
    ]
  if (platform === 'darwin')
    return [
      {
        provider: 'tailscale',
        label: { zh: 'Tailscale（免费固定地址）', en: 'Tailscale (free stable address)' },
        downloadUrl: TAILSCALE_DOWNLOAD_URL,
        command: 'brew install --cask tailscale',
      },
      {
        provider: 'cloudflared',
        label: { zh: 'cloudflared（免登录临时外网）', en: 'cloudflared (no-login temporary tunnel)' },
        downloadUrl: CLOUDFLARED_DOWNLOAD_URL,
        command: 'brew install cloudflared',
      },
    ]
  return [
    {
      provider: 'tailscale',
      label: { zh: 'Tailscale（免费固定地址）', en: 'Tailscale (free stable address)' },
      downloadUrl: TAILSCALE_DOWNLOAD_URL,
      command: 'curl -fsSL https://tailscale.com/install.sh | sh',
    },
    {
      provider: 'cloudflared',
      label: { zh: 'cloudflared（免登录临时外网）', en: 'cloudflared (no-login temporary tunnel)' },
      downloadUrl: CLOUDFLARED_DOWNLOAD_URL,
      command:
        'sudo mkdir -p --mode=0755 /usr/share/keyrings && curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null && echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list >/dev/null && sudo apt-get update && sudo apt-get install -y cloudflared',
    },
  ]
}

/** Opens a public entry with the requested provider, or the best provider this computer has in preference order. */
export async function openQuickPublic(options: QuickPublicOptions): Promise<QuickPublicOpening> {
  const tools = await detectQuickPublicTools(options)
  const preferred = options.preferredProvider
  if (preferred === 'tailscale') {
    if (!tools.tailscale) {
      throw quickError(
        '未检测到 Tailscale，请先安装并登录 Tailscale。',
        'Tailscale was not detected. Install and sign in to Tailscale first.',
        installHints(options.platform).filter((hint) => hint.provider === 'tailscale'),
      )
    }
    options.onStarting?.('tailscale')
    return { provider: 'tailscale', tunnel: await startTailscale(options, tools.tailscale) }
  }
  if (preferred === 'cloudflared') {
    if (!tools.cloudflared) {
      throw quickError(
        '未检测到 cloudflared，请先安装 cloudflared。',
        'cloudflared was not detected. Install cloudflared first.',
        installHints(options.platform).filter((hint) => hint.provider === 'cloudflared'),
      )
    }
    options.onStarting?.('cloudflared')
    return { provider: 'cloudflared', tunnel: await startCloudflared(options, tools.cloudflared) }
  }

  const reasons: string[] = []
  const localizedReasons: LocalizedText[] = []
  const addReason = (reason: string, localizedReason: LocalizedText): void => {
    reasons.push(reason)
    localizedReasons.push(localizedReason)
  }
  if (tools.tailscale) {
    options.onStarting?.('tailscale')
    try {
      return { provider: 'tailscale', tunnel: await startTailscale(options, tools.tailscale) }
    } catch (failure) {
      if (options.signal?.aborted) throw failure
      if (failure instanceof QuickPublicError)
        addReason(
          failure.reason,
          failure.reasonLocalized ?? localized(failure.reason, 'Could not enable Tailscale Funnel.'),
        )
      else
        addReason(
          'Tailscale Funnel 开启失败。',
          localized('Tailscale Funnel 开启失败。', 'Could not enable Tailscale Funnel.'),
        )
    }
  } else addReason('未检测到 Tailscale。', localized('未检测到 Tailscale。', 'Tailscale was not detected.'))
  if (tools.cloudflared) {
    options.onStarting?.('cloudflared')
    try {
      return {
        provider: 'cloudflared',
        tunnel: await startCloudflared(options, tools.cloudflared),
        ...(reasons.length
          ? {
              reason: reasons.join(' '),
              reasonLocalized: localized(reasons.join(' '), localizedReasons.map((item) => item.en).join(' ')),
            }
          : {}),
      }
    } catch (failure) {
      if (options.signal?.aborted) throw failure
      if (failure instanceof QuickPublicError)
        addReason(failure.reason, failure.reasonLocalized ?? localized(failure.reason, 'Could not start cloudflared.'))
      else addReason('cloudflared 启动失败。', localized('cloudflared 启动失败。', 'Could not start cloudflared.'))
    }
  } else addReason('未检测到 cloudflared。', localized('未检测到 cloudflared。', 'cloudflared was not detected.'))
  throw new QuickPublicError(
    `一键开启外网失败：${reasons.join(' ')}`,
    tools.tailscale || tools.cloudflared ? undefined : installHints(options.platform),
    localized(
      `一键开启外网失败：${reasons.join(' ')}`,
      `Could not enable public access: ${localizedReasons.map((item) => item.en).join(' ')}`,
    ),
  )
}
