import { loopbackOrigin } from '../src/upstream-http.js'
import { EventEmitter } from 'node:events'
import { mkdtempSync, existsSync, rmSync, readFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import {
  QuickPublicError,
  TAILSCALE_FUNNEL_MARKER_FILE,
  cleanupStaleTailscaleFunnel,
  detectQuickPublicTools,
  installHints,
  openQuickPublic,
  waitForPublicEntry,
  type QuickPublicCommand,
  type QuickPublicOptions,
} from '../src/host/quick-public.js'
import { PairingService } from '../src/pairing.js'
import { PublicAccess } from '../src/public-access.js'
import { Gateway } from '../src/gateway.js'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
function folder(): string {
  const value = mkdtempSync(join(tmpdir(), 'dsh-rc-quick-'))
  folders.push(value)
  return value
}

const TS_DOMAIN = 'machine.tail1234.ts.net'
const CF_DOMAIN = 'calm-river-1234.trycloudflare.com'

interface CommandCall {
  file: string
  args: string[]
}

/** A command double: Tailscale answers like a logged-in node, cloudflared is absent by default. */
function fakeCommand(options: { tailscale?: boolean; funnel?: boolean; funnelTarget?: string } = {}): {
  command: QuickPublicCommand
  calls: CommandCall[]
} {
  const calls: CommandCall[] = []
  let funnelTarget = options.funnelTarget
  const funnelStatus = () =>
    funnelTarget
      ? {
          TCP: { '443': { HTTPS: true } },
          Web: { [`${TS_DOMAIN}:443`]: { Handlers: { '/': { Proxy: funnelTarget } } } },
          AllowFunnel: { [`${TS_DOMAIN}:443`]: true },
        }
      : {}
  const command: QuickPublicCommand = async (file, args) => {
    calls.push({ file, args })
    const tailscale = options.tailscale !== false
    if (tailscale && file.includes('tailscale')) {
      if (args[0] === 'version') return { ok: true, stdout: '1.80.0\n', stderr: '', missing: false }
      if (args[0] === 'status')
        return {
          ok: true,
          stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${TS_DOMAIN}.` } }),
          stderr: '',
          missing: false,
        }
      if (args[0] === 'funnel' && args[1] === '--bg') {
        if (options.funnel === false)
          return {
            ok: false,
            stdout: '',
            stderr: 'funnel is not allowed: access denied by tailnet ACL',
            missing: false,
          }
        funnelTarget = args.at(-1)
        return {
          ok: true,
          stdout: `Available on the internet:\n\nhttps://${TS_DOMAIN}/\n`,
          stderr: '',
          missing: false,
        }
      }
      if (args[0] === 'funnel' && args[1] === 'status') {
        return { ok: true, stdout: JSON.stringify(funnelStatus()), stderr: '', missing: false }
      }
      if (args[0] === 'funnel' && args[1] === '--https=443' && args[2] === 'off') {
        funnelTarget = undefined
        return { ok: true, stdout: '', stderr: '', missing: false }
      }
      return { ok: true, stdout: '', stderr: '', missing: false }
    }
    if (file.includes('cloudflared'))
      return { ok: true, stdout: 'cloudflared version 2026.7.2\n', stderr: '', missing: false }
    return { ok: false, stdout: '', stderr: '', missing: true }
  }
  return { command, calls }
}

class FakeChild extends EventEmitter {
  readonly stdout = new EventEmitter()
  readonly stderr = new EventEmitter()
  exitCode: number | null = null
  signalCode: string | null = null
  pid = 4242
  killed = false
  kill(): boolean {
    this.killed = true
    this.exitCode = 0
    this.emit('exit', 0)
    return true
  }
}

function quickOptions(overrides: Partial<QuickPublicOptions> = {}): QuickPublicOptions {
  return { port: 43128, platform: 'linux', env: {}, ...overrides }
}

describe('one-click provider selection', () => {
  it('uses Tailscale funnel and keeps the fixed ts.net address', async () => {
    const { command, calls } = fakeCommand()
    const opening = await openQuickPublic(quickOptions({ command }))
    expect(opening.provider).toBe('tailscale')
    expect(opening.tunnel.url).toBe(`https://${TS_DOMAIN}`)
    expect(calls.some((call) => call.args.join(' ') === 'funnel --bg http://127.0.0.1:43128')).toBe(true)
    await opening.tunnel.stop()
    expect(calls.at(-1)?.args.join(' ')).toBe('funnel --https=443 off')
  })

  it('falls back to a cloudflared quick tunnel when funnel is refused', async () => {
    const { command } = fakeCommand({ funnel: false })
    const child = new FakeChild()
    let spawned: { file: string; args: string[]; env: NodeJS.ProcessEnv } | undefined
    const opening = await openQuickPublic(
      quickOptions({
        command,
        spawn: (file, args, env) => {
          spawned = { file, args, env }
          setTimeout(() => {
            child.stderr.emit(
              'data',
              Buffer.from(`INF |  https://${CF_DOMAIN}  |\nINF |  Your quick Tunnel is ready  |\n`),
            )
          }, 0)
          return child as unknown as ChildProcess
        },
      }),
    )
    expect(opening.provider).toBe('cloudflared')
    expect(opening.tunnel.url).toBe(`https://${CF_DOMAIN}`)
    expect(opening.reason).toContain('attr: ["funnel"]')
    expect(opening.reason).toContain('重新检测')
    expect(spawned?.args).toEqual([
      'tunnel',
      '--no-autoupdate',
      '--protocol',
      'http2',
      '--url',
      'http://127.0.0.1:43128',
    ])
    await opening.tunnel.stop()
    expect(child.killed).toBe(true)
  })

  it('guides Linux users to grant Tailscale operator permission instead of blaming ACL', async () => {
    const command: QuickPublicCommand = async (file, args) => {
      if (!file.includes('tailscale')) return { ok: false, stdout: '', stderr: '', missing: true }
      if (args[0] === 'version') return { ok: true, stdout: '1.80.0\n', stderr: '', missing: false }
      if (args[0] === 'status')
        return {
          ok: true,
          stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${TS_DOMAIN}.` } }),
          stderr: '',
          missing: false,
        }
      if (args[0] === 'funnel' && args[1] === 'status') return { ok: true, stdout: '{}', stderr: '', missing: false }
      if (args[0] === 'funnel' && args[1] === '--bg')
        return {
          ok: false,
          stdout: '',
          stderr: 'Access denied: serve config denied\n\ntry running "sudo tailscale set --operator=$USER"',
          missing: false,
        }
      return { ok: true, stdout: '', stderr: '', missing: false }
    }
    await expect(
      openQuickPublic(quickOptions({ command, platform: 'linux', preferredProvider: 'tailscale' })),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(QuickPublicError)
      const failure = error as QuickPublicError
      expect(failure.reason).toContain('sudo tailscale set --operator=$USER')
      expect(failure.reason).not.toContain('attr: ["funnel"]')
      expect(failure.reasonLocalized?.en).toContain('sudo tailscale set --operator=$USER')
      return true
    })
  })

  it('still blames Linux operator permission when funnel returns bare permission denied without ACL text', async () => {
    const command: QuickPublicCommand = async (file, args) => {
      if (!file.includes('tailscale')) return { ok: false, stdout: '', stderr: '', missing: true }
      if (args[0] === 'version') return { ok: true, stdout: '1.80.0\n', stderr: '', missing: false }
      if (args[0] === 'status')
        return {
          ok: true,
          stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${TS_DOMAIN}.` } }),
          stderr: '',
          missing: false,
        }
      if (args[0] === 'funnel' && args[1] === 'status') return { ok: true, stdout: '{}', stderr: '', missing: false }
      if (args[0] === 'funnel' && args[1] === '--bg')
        return {
          ok: false,
          stdout: '',
          stderr: 'Access denied: funnel access denied',
          missing: false,
        }
      return { ok: true, stdout: '', stderr: '', missing: false }
    }
    await expect(
      openQuickPublic(quickOptions({ command, platform: 'linux', preferredProvider: 'tailscale' })),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(QuickPublicError)
      const failure = error as QuickPublicError
      expect(failure.reason).toContain('sudo tailscale set --operator=$USER')
      return true
    })
  })

  it('hands the computer proxy to the tunnel process', async () => {
    const { command } = fakeCommand({ tailscale: false })
    const child = new FakeChild()
    let env: NodeJS.ProcessEnv | undefined
    const opening = await openQuickPublic(
      quickOptions({
        command,
        proxy: 'http://127.0.0.1:7897',
        spawn: (_file, _args, childEnv) => {
          env = childEnv
          setTimeout(() => child.stderr.emit('data', Buffer.from(`https://${CF_DOMAIN}\n`)), 0)
          return child as unknown as ChildProcess
        },
      }),
    )
    expect(env?.HTTPS_PROXY).toBe('http://127.0.0.1:7897')
    expect(env?.HTTP_PROXY).toBe('http://127.0.0.1:7897')
    await opening.tunnel.stop()
  })

  it('cancels cloudflared while waiting for its URL and terminates the child', async () => {
    const { command } = fakeCommand({ tailscale: false })
    const child = new FakeChild()
    const spawned = Promise.withResolvers<void>()
    const abort = new AbortController()
    const opening = openQuickPublic(
      quickOptions({
        command,
        signal: abort.signal,
        spawn: () => {
          spawned.resolve()
          return child as unknown as ChildProcess
        },
      }),
    )
    const canceled = expect(opening).rejects.toBe('cancel')
    await spawned.promise
    abort.abort('cancel')
    await canceled
    expect(child.killed).toBe(true)
  })

  it('reports a cloudflared exit after announcing its URL', async () => {
    const { command } = fakeCommand({ tailscale: false })
    const child = new FakeChild()
    const exit = Promise.withResolvers<QuickPublicError>()
    const opening = await openQuickPublic(
      quickOptions({
        command,
        onExit: exit.resolve,
        spawn: () => {
          queueMicrotask(() => child.stdout.emit('data', `https://${CF_DOMAIN}\n`))
          return child as unknown as ChildProcess
        },
      }),
    )
    expect(opening.tunnel.url).toBe(`https://${CF_DOMAIN}`)
    child.exitCode = 1
    child.emit('exit', 1)
    expect((await exit.promise).reason).toContain('cloudflared 已退出（1）')
  })

  it('runs Funnel cleanup after canceling the background CLI command', async () => {
    const base = fakeCommand()
    const started = Promise.withResolvers<void>()
    const abort = new AbortController()
    const command: QuickPublicCommand = async (file, args, timeout, signal) => {
      if (args.includes('--bg')) {
        started.resolve()
        await new Promise<void>((_resolve, reject) => {
          signal!.addEventListener(
            'abort',
            () => {
              // The daemon may have applied the mapping before the CLI was interrupted.
              void base.command(file, args, timeout)
              reject(signal!.reason)
            },
            { once: true },
          )
        })
      }
      return base.command(file, args, timeout, signal)
    }
    const opening = openQuickPublic(quickOptions({ command, signal: abort.signal }))
    const canceled = expect(opening).rejects.toBe('cancel')
    await started.promise
    abort.abort('cancel')
    await canceled
    expect(base.calls.at(-1)?.args).toEqual(['funnel', '--https=443', 'off'])
  })

  it('leaves a pre-existing funnel for another service untouched when startup is canceled', async () => {
    const base = fakeCommand({ funnelTarget: 'http://127.0.0.1:9999' })
    const started = Promise.withResolvers<void>()
    const abort = new AbortController()
    const command: QuickPublicCommand = async (file, args, timeout, signal) => {
      if (args.includes('--bg')) {
        started.resolve()
        await new Promise<void>((_resolve, reject) => {
          signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })
        })
      }
      return base.command(file, args, timeout, signal)
    }
    const opening = openQuickPublic(quickOptions({ command, signal: abort.signal, preferredProvider: 'tailscale' }))
    const canceled = expect(opening).rejects.toBe('cancel')
    await started.promise
    abort.abort('cancel')
    await canceled
    expect(base.calls.some((call) => call.args.join(' ') === 'funnel --https=443 off')).toBe(false)
    expect(base.calls.some((call) => call.args.join(' ') === 'funnel status --json')).toBe(true)
  })

  it('refuses to turn off a funnel that was repointed after startup', async () => {
    let target: string | undefined
    const calls: CommandCall[] = []
    const command: QuickPublicCommand = async (file, args) => {
      if (file.includes('cloudflared')) return { ok: true, stdout: '', stderr: '', missing: false }
      calls.push({ file, args })
      if (args[0] === 'version') return { ok: true, stdout: '1.80.0\n', stderr: '', missing: false }
      if (args[0] === 'status')
        return {
          ok: true,
          stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${TS_DOMAIN}.` } }),
          stderr: '',
          missing: false,
        }
      if (args[0] === 'funnel' && args[1] === 'status')
        return {
          ok: true,
          stdout: JSON.stringify(
            target
              ? {
                  Web: { [`${TS_DOMAIN}:443`]: { Handlers: { '/': { Proxy: target } } } },
                  AllowFunnel: { [`${TS_DOMAIN}:443`]: true },
                }
              : {},
          ),
          stderr: '',
          missing: false,
        }
      if (args[0] === 'funnel' && args[1] === '--bg') {
        target = args.at(-1)
        return { ok: true, stdout: `Available on the internet:\n\nhttps://${TS_DOMAIN}/\n`, stderr: '', missing: false }
      }
      if (args[0] === 'funnel' && args[1] === '--https=443' && args[2] === 'off') {
        target = undefined
        return { ok: true, stdout: '', stderr: '', missing: false }
      }
      return { ok: true, stdout: '', stderr: '', missing: false }
    }
    const opening = await openQuickPublic(quickOptions({ command, preferredProvider: 'tailscale' }))
    target = 'http://127.0.0.1:9999'
    await opening.tunnel.stop()
    expect(calls.some((call) => call.args.join(' ') === 'funnel --https=443 off')).toBe(false)
  })

  it('keeps a funnel that already pointed at this plugin port before startup', async () => {
    const { command, calls } = fakeCommand({ funnelTarget: 'http://127.0.0.1:43128' })
    const opening = await openQuickPublic(quickOptions({ command }))
    await opening.tunnel.stop()
    expect(calls.some((call) => call.args.join(' ') === 'funnel --https=443 off')).toBe(false)
  })

  it('never turns off a funnel when the pre-start status could not be read', async () => {
    let target: string | undefined
    let baselineReads = 0
    const calls: CommandCall[] = []
    const command: QuickPublicCommand = async (file, args) => {
      if (file.includes('cloudflared')) return { ok: true, stdout: '', stderr: '', missing: false }
      calls.push({ file, args })
      if (args[0] === 'version') return { ok: true, stdout: '1.80.0\n', stderr: '', missing: false }
      if (args[0] === 'status')
        return {
          ok: true,
          stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${TS_DOMAIN}.` } }),
          stderr: '',
          missing: false,
        }
      if (args[0] === 'funnel' && args[1] === 'status') {
        baselineReads += 1
        if (baselineReads === 1)
          return { ok: false, stdout: '', stderr: 'status temporarily unavailable', missing: false }
        return {
          ok: true,
          stdout: JSON.stringify(
            target
              ? {
                  Web: { [`${TS_DOMAIN}:443`]: { Handlers: { '/': { Proxy: target } } } },
                  AllowFunnel: { [`${TS_DOMAIN}:443`]: true },
                }
              : {},
          ),
          stderr: '',
          missing: false,
        }
      }
      if (args[0] === 'funnel' && args[1] === '--bg') {
        target = args.at(-1)
        return { ok: true, stdout: `Available on the internet:\n\nhttps://${TS_DOMAIN}/\n`, stderr: '', missing: false }
      }
      if (args[0] === 'funnel' && args[1] === '--https=443' && args[2] === 'off') {
        target = undefined
        return { ok: true, stdout: '', stderr: '', missing: false }
      }
      return { ok: true, stdout: '', stderr: '', missing: false }
    }
    const opening = await openQuickPublic(quickOptions({ command, preferredProvider: 'tailscale' }))
    expect(opening.provider).toBe('tailscale')
    expect(baselineReads).toBeGreaterThanOrEqual(1)
    await opening.tunnel.stop()
    expect(calls.some((call) => call.args.join(' ') === 'funnel --https=443 off')).toBe(false)
    expect(target).toBe('http://127.0.0.1:43128')
  })

  it('reports copyable install commands when neither provider exists', async () => {
    const missing: QuickPublicCommand = async () => ({ ok: false, stdout: '', stderr: '', missing: true })
    const error = await openQuickPublic(quickOptions({ command: missing, platform: 'win32' })).catch(
      (failure) => failure,
    )
    expect(error).toBeInstanceOf(QuickPublicError)
    expect(error.installHints?.map((hint: { command: string }) => hint.command)).toEqual([
      'winget install --id Tailscale.Tailscale -e',
      'winget install --id Cloudflare.cloudflared -e',
    ])
    expect(error.installHints?.map((hint: { downloadUrl: string }) => hint.downloadUrl)).toEqual([
      'https://tailscale.com/download',
      'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
    ])
    expect(error.installHints?.[0]?.label).toEqual({
      zh: expect.any(String),
      en: expect.any(String),
    })
    expect(installHints('darwin').map((hint) => hint.command)).toContain('brew install cloudflared')
    const linuxCloudflared = installHints('linux').find((hint) => hint.provider === 'cloudflared')
    expect(linuxCloudflared?.command).toContain('/usr/share/keyrings/cloudflare-main.gpg')
    expect(linuxCloudflared?.command).toContain('/etc/apt/sources.list.d/cloudflared.list')
    expect(linuxCloudflared?.command).toContain('apt-get install -y cloudflared')
    expect(await detectQuickPublicTools(quickOptions({ command: missing }))).toEqual({})
  })

  it.each(['tailscale', 'cloudflared'] as const)(
    'only looks up the requested %s provider',
    async (preferredProvider) => {
      const { command, calls } = fakeCommand()
      const tools = await detectQuickPublicTools(quickOptions({ command, platform: 'linux', preferredProvider }))
      expect(Object.keys(tools)).toEqual([preferredProvider])
      expect(calls.map(({ file }) => file)).toEqual([`/usr/bin/${preferredProvider}`])
    },
  )

  it('persists a Tailscale Funnel marker only for app-created funnels and cleans up only that leftover after a crash', async () => {
    const storage = folder()
    const markerFile = join(storage, TAILSCALE_FUNNEL_MARKER_FILE)

    // 1. App creates a funnel when none existed -> marker written, clean stop turns off funnel and removes marker.
    const clean = fakeCommand()
    const opening = await openQuickPublic(quickOptions({ command: clean.command, storage }))
    expect(existsSync(markerFile)).toBe(true)
    expect(JSON.parse(readFileSync(markerFile, 'utf8'))).toMatchObject({
      version: 1,
      target: 'http://127.0.0.1:43128',
      port: 43128,
      origin: `https://${TS_DOMAIN}`,
    })
    await opening.tunnel.stop()
    expect(existsSync(markerFile)).toBe(false)

    // 2. Simulate unclean exit (marker stays on disk, funnel still points ONLY at our target) -> startup cleans it up.
    const crashed = fakeCommand()
    await openQuickPublic(quickOptions({ command: crashed.command, storage }))
    expect(existsSync(markerFile)).toBe(true)
    const cleaned = await cleanupStaleTailscaleFunnel({
      storage,
      platform: 'linux',
      env: {},
      command: crashed.command,
    })
    expect(cleaned).toBe(true)
    expect(existsSync(markerFile)).toBe(false)
    expect(crashed.calls.at(-1)?.args).toEqual(['funnel', '--https=443', 'off'])

    // 3. Simulate unclean exit where user replaced Funnel with their own target -> NEVER touch user Funnel!
    const userOwned = fakeCommand({ funnelTarget: 'http://127.0.0.1:9999' })
    const startBeforeUser = fakeCommand()
    await openQuickPublic(quickOptions({ command: startBeforeUser.command, storage }))
    expect(existsSync(markerFile)).toBe(true)
    const touchedUser = await cleanupStaleTailscaleFunnel({
      storage,
      platform: 'linux',
      env: {},
      command: userOwned.command,
    })
    expect(touchedUser).toBe(false)
    expect(existsSync(markerFile)).toBe(false)
    expect(userOwned.calls.some((call) => call.args.join(' ') === 'funnel --https=443 off')).toBe(false)

    // 4. Pre-existing user Funnel on the same port -> NEVER writes a marker and NEVER turns it off.
    const preexisting = fakeCommand({ funnelTarget: 'http://127.0.0.1:43128' })
    const reused = await openQuickPublic(quickOptions({ command: preexisting.command, storage }))
    expect(existsSync(markerFile)).toBe(false)
    await reused.tunnel.stop()
    expect(preexisting.calls.some((call) => call.args.join(' ') === 'funnel --https=443 off')).toBe(false)
  })
})

describe('public entry verification', () => {
  it('polls until the address answers with this computer, then stops', async () => {
    let calls = 0
    const reachable = await waitForPublicEntry({
      probe: async () => ++calls >= 3,
      timeoutMs: 10_000,
      intervalMs: 1,
      sleep: async () => {},
    })
    expect(reachable).toBe(true)
    expect(calls).toBe(3)
  })

  it('gives up when the deadline passes', async () => {
    let clock = 0
    const reachable = await waitForPublicEntry({
      probe: async () => false,
      timeoutMs: 5,
      intervalMs: 5,
      now: () => clock,
      sleep: async () => {
        clock += 5
      },
    })
    expect(reachable).toBe(false)
  })
})

describe('temporary authorizations', () => {
  function ephemeralPairing() {
    const root = folder()
    const service = new PairingService({ file: join(root, 'devices.json') })
    const qr = service.issue()
    const claim = service.request(qr.token, 'iPhone', `https://${CF_DOMAIN}`, undefined, 'public', true, true)
    service.approve(claim.id)
    const credential = service.claim(claim.id, claim.key).credential!
    return { root, service, credential }
  }

  it('keeps an ephemeral device in memory and out of devices.json', () => {
    const { root, service, credential } = ephemeralPairing()
    expect(service.authenticate(credential)?.ephemeral).toBe(true)
    expect(service.list().some((device) => device.ephemeral)).toBe(true)
    expect(existsSync(join(root, 'devices.json'))).toBe(false)
    // Restarting the Host loses the authorization entirely.
    const reopened = new PairingService({ file: join(root, 'devices.json') })
    expect(reopened.authenticate(credential)).toBeUndefined()
  })

  it('clears every temporary device when the tunnel closes', () => {
    const { service, credential } = ephemeralPairing()
    expect(service.clearEphemeral()).toBe(1)
    expect(service.authenticate(credential)).toBeUndefined()
    expect(service.list()).toHaveLength(0)
  })

  it('never evicts a durable device to make room for a temporary one', () => {
    const root = folder()
    const service = new PairingService({ file: join(root, 'devices.json') })
    const qr = service.issue()
    const durable = service.request(qr.token, 'iPad', '192.168.1.9:43128')
    service.approve(durable.id)
    service.claim(durable.id, durable.key)
    for (let index = 0; index < 40; index += 1) {
      const next = service.request(qr.token, 'iPhone', `https://${CF_DOMAIN}`, undefined, 'public', true, true)
      service.approve(next.id)
      service.claim(next.id, next.key)
    }
    expect(service.list().filter((device) => device.ephemeral === true)).toHaveLength(32)
    expect(service.list().filter((device) => device.ephemeral !== true)).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(root, 'devices.json'), 'utf8')).devices).toHaveLength(1)
  })

  it('issues a 24-hour Secure cookie for a temporary public session', async () => {
    const root = folder()
    const upstream = createServer((_req, res) => res.end('private'))
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    const upstreamPort = (upstream.address() as { port: number }).port
    const access = new PublicAccess({
      storage: join(root, 'new'),
      legacyStorage: join(root, 'legacy'),
      certificateDir: join(root, 'cert'),
      proxy: async () => undefined,
      identity: { hostId: 'A'.repeat(43), fingerprint: 'a'.repeat(32) },
    })
    access.setRuntimeDomain(`https://${CF_DOMAIN}`)
    expect(access.savedDomain).toBeNull()
    const pairing = new PairingService({ file: join(root, 'devices.json') })
    const discovery = {
      protocol: 1 as const,
      node: null,
      kind: 'gateway' as const,
      name: 'DeepSeek Harness',
      version: '0.7.2',
      capabilities: ['pairing' as const],
      hostId: 'A'.repeat(43),
      fingerprint: 'a'.repeat(32),
    }
    const gateway = new Gateway({
      pairing,
      upstreamOrigin: loopbackOrigin(upstreamPort),
      upstreamCookie: () => 'host=1',
      manage: async () => ({}),
      index: async () => '',
      public: () => access,
      ephemeral: () => true,
      discovery,
    })
    await gateway.listen('127.0.0.1')
    const host = CF_DOMAIN
    const origin = { origin: `https://${CF_DOMAIN}`, 'content-type': 'application/json' }
    const call = (path: string, method = 'GET', headers: Record<string, string> = {}, data?: unknown) =>
      new Promise<{ status: number; body: string; cookie: string }>((resolve, reject) => {
        const req = request(
          { hostname: '127.0.0.1', port: gateway.port, path, method, headers: { host, ...headers } },
          (res) => {
            let body = ''
            res.on('data', (chunk) => (body += chunk))
            res.on('end', () =>
              resolve({
                status: res.statusCode ?? 0,
                body,
                cookie: res.headers['set-cookie']?.[0] ?? '',
              }),
            )
          },
        )
        req.on('error', reject)
        req.end(data === undefined ? undefined : JSON.stringify(data))
      })
    try {
      const qr = pairing.issue()
      const requested = await call('/rc/pair/request', 'POST', origin, { token: qr.token, fingerprint: 'a'.repeat(32) })
      expect(requested.status).toBe(200)
      const ticket = JSON.parse(requested.body)
      pairing.approve(ticket.id)
      const claimed = await call('/rc/pair/claim', 'POST', origin, { id: ticket.id, key: ticket.key })
      expect(claimed.status).toBe(200)
      expect(claimed.cookie).toContain('Max-Age=86400')
      expect(claimed.cookie).toContain('; Secure')
      // The authorization is usable while the process runs...
      expect(pairing.authenticate(claimed.cookie.split(';')[0]?.split('=')[1])?.ephemeral).toBe(true)
      // ...and never reaches the file the next start reads.
      expect(existsSync(join(root, 'devices.json'))).toBe(false)
    } finally {
      await gateway.close()
      await new Promise<void>((resolve) => {
        upstream.closeAllConnections()
        upstream.close(() => resolve())
      })
    }
  })
})
