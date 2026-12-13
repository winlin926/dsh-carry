import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import QRCode from 'qrcode'
import { createToken } from './auth.js'
import { createCarryServer, listen } from './server.js'
import { Store } from './store.js'
import { lanAddresses, openPublic, type TunnelChoice } from './tunnel.js'
import { VERSION } from './version.js'

const DEFAULT_LISTEN_PORT = 5180

interface Options {
  upstream: number
  upstreamHost: string
  listenPort: number
  /** Only then is a busy port an error instead of a reason to pick another one. */
  listenPortExplicit: boolean
  tunnel: TunnelChoice
  dir?: string
  quiet: boolean
}

const USAGE = [
  'carry-preview <upstream-port> [options]',
  'carry-preview mcp                    # 以 MCP stdio 服务运行（给编码 Agent 用）',
  '',
  '  手机打开本地开发页面，戳一下错位元素，批注经 MCP 交给编码 Agent。',
  '',
  '  --listen <port>                            本服务端口（默认 5180，占用则随机）',
  '  --tunnel auto|tailscale|cloudflare|off     公网通道（默认 auto）',
  '  --upstream <host>                          上游主机（默认 127.0.0.1）',
  '  --dir <path>                               状态目录（默认 <cwd>/.carry-preview）',
  '  --quiet                                    不打印二维码',
].join('\n')

function fail(message: string): never {
  process.stderr.write(message + '\n')
  process.exit(1)
}

function parse(argv: string[]): Options {
  const options: Options = {
    upstream: 0,
    upstreamHost: '127.0.0.1',
    listenPort: DEFAULT_LISTEN_PORT,
    listenPortExplicit: false,
    tunnel: 'auto',
    quiet: false,
  }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === undefined) continue
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(USAGE + '\n')
      process.exit(0)
    }
    if (arg === '--quiet') {
      options.quiet = true
      continue
    }
    if (arg === '--listen' || arg === '--port') {
      options.listenPort = Number(argv[++index])
      options.listenPortExplicit = true
      continue
    }
    if (arg === '--tunnel') {
      const value = argv[++index]
      if (value !== 'auto' && value !== 'tailscale' && value !== 'cloudflare' && value !== 'off') {
        fail('未知的 --tunnel 值：' + String(value))
      }
      options.tunnel = value
      continue
    }
    if (arg === '--upstream') {
      options.upstreamHost = argv[++index] ?? '127.0.0.1'
      continue
    }
    if (arg === '--dir') {
      options.dir = argv[++index]
      continue
    }
    if (arg.startsWith('-')) fail('未知参数：' + arg)
    options.upstream = Number(arg)
  }
  if (!Number.isInteger(options.upstream) || options.upstream <= 0 || options.upstream > 65535) {
    fail('需要一个上游端口，例如：npx carry-preview 5173')
  }
  if (!Number.isInteger(options.listenPort) || options.listenPort < 0) options.listenPort = 0
  return options
}

function readOverlay(): string {
  const candidates = [new URL('./overlay.js', import.meta.url), new URL('../dist/overlay.js', import.meta.url)]
  for (const url of candidates) {
    try {
      return readFileSync(url, 'utf8')
    } catch {
      continue
    }
  }
  fail('缺少批注脚本产物 dist/overlay.js，请先构建：npm run build')
}

async function main(): Promise<void> {
  const options = parse(process.argv.slice(2))
  const dir = options.dir ? resolve(options.dir) : resolve(process.cwd(), '.carry-preview')
  const store = new Store(dir)
  const token = createToken()
  const log = (message: string) => process.stdout.write('  ' + message + '\n')
  const lan = lanAddresses()

  const server = createCarryServer({
    upstreamPort: options.upstream,
    upstreamHost: options.upstreamHost,
    listenPort: options.listenPort,
    token,
    store,
    overlayScript: readOverlay(),
    version: VERSION,
    localHosts: new Set(['localhost', '127.0.0.1', '::1', ...lan]),
    log,
  })
  let port: number
  try {
    port = await listen(server, options.listenPort)
  } catch (error) {
    const busy = (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
    if (!busy) throw error
    if (options.listenPortExplicit) {
      fail('端口 ' + options.listenPort + ' 已被占用，请换一个：--listen <port>')
    }
    log('端口 ' + options.listenPort + ' 被占用，改用系统分配的端口')
    port = await listen(server, 0)
  }
  const localUrl = 'http://127.0.0.1:' + port + '/?k=' + token
  const lanUrls = lan.map((address) => 'http://' + address + ':' + port + '/?k=' + token)

  const tunnel = await openPublic({ port, choice: options.tunnel, log })
  const publicUrl = tunnel ? tunnel.url + '/?k=' + token : undefined
  const urls = { local: localUrl, lan: lanUrls, ...(publicUrl ? { public: publicUrl } : {}) }
  store.writeState({ v: 1, port, upstream: options.upstream, token, startedAt: Date.now(), pid: process.pid, urls })
  store.session({ cwd: process.cwd(), upstream: options.upstream, cmd: process.argv.slice(2).join(' ') })

  process.stdout.write('\n  carry-preview ' + VERSION + ' · 真机预览已启动\n')
  process.stdout.write('  上游    http://' + options.upstreamHost + ':' + options.upstream + '\n')
  if (lanUrls[0]) process.stdout.write('  局域网  ' + lanUrls[0] + '\n')
  process.stdout.write('  本机    ' + localUrl + '\n')
  if (publicUrl) process.stdout.write('  公网    ' + publicUrl + '\n')
  process.stdout.write('  批注    ' + store.eventsPath + '\n')
  process.stdout.write('  MCP     npx -y carry-preview@latest mcp\n\n')

  if (!options.quiet) {
    const primary = lanUrls[0] ?? publicUrl ?? localUrl
    process.stdout.write((await QRCode.toString(primary, { type: 'terminal', small: true })) + '\n')
  }

  const shutdown = () => {
    process.stdout.write('\n  正在关闭…\n')
    void tunnel?.stop()
    server.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

await main()
