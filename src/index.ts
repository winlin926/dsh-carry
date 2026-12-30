import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'
import { mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { MANAGE_PATH, REMOTE_MARK } from './gateway.js'
import { loadHostIdentity } from './host-identity.js'
import { HostController } from './host/controller.js'
import { installInventoryCache } from './host/inventory.js'
import { createManageHandler } from './host/manage.js'
import { lanAddresses } from './host/network.js'
import type { HostPluginConfig } from './host/types.js'
import { body, isLoopback, json, sameOrigin } from './http.js'
import { createOutboundProxy, type OutboundProxy } from './outbound-proxy.js'
import { FRPC_CERTIFICATE_DIR } from './public-access.js'
import {
  PUBLIC_NODE_ADVERTISED_CAPABILITIES,
  PUBLIC_NODE_PROTOCOL_V2,
  type PublicNodeDiscovery,
} from './public-node.js'
import { WebPushService, type PushProxyFetch } from './push/index.js'
import { LocalizedManageError } from './shared/manage-contract.js'
import { webServerOrigin } from './upstream-http.js'

export { lanAddresses }

/** Minimum Android App version required by this host plugin; bump on breaking bridge/shell changes. */
export const MIN_ANDROID_APP_VERSION = '1.5.0'

/** Advertised by discovery; read from the installed package so it always matches the running build. */
const NODE_VERSION = (() => {
  try {
    const value: unknown = createRequire(import.meta.url)('../package.json').version
    return typeof value === 'string' && value ? value : '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

export const name = '@winlin926/dsh-carry'
export const inject = ['connection']
export const Config = z.object({
  gatewayPort: z
    .natural()
    .max(65535)
    .default(0)
    .i18n({
      'zh-CN': { $description: '局域网网关端口；0 表示自动选择空闲端口。' },
      'en-US': { $description: 'LAN gateway port. Use 0 to choose an available port automatically.' },
    }),
  lanTls: z
    .object({
      hostname: z.string().required(),
      certFile: z.string().required(),
      keyFile: z.string().required(),
    })
    .default(undefined as never)
    .i18n({
      'zh-CN': {
        $description:
          '局域网 HTTPS：可信域名、PEM 证书及私钥文件路径；需固定网关端口并配置局域网 DNS。证书由外部签发和续期。',
      },
      'en-US': {
        $description:
          'LAN HTTPS requires a trusted domain, local DNS, a fixed gateway port and paths to an externally managed PEM certificate and private key.',
      },
    }),
  certificateDir: z
    .string()
    .default('')
    .i18n({
      'zh-CN': { $description: '证书部署目录；留空使用 SakuraFrp 的 FrpcWorkingDirectory。' },
      'en-US': { $description: 'Certificate directory. Leave empty to use SakuraFrp’s FrpcWorkingDirectory.' },
    }),
  websocketCompression: z
    .boolean()
    .default(true)
    .i18n({
      'zh-CN': {
        $description: '压缩远程连接的 WebSocket 消息，减少长会话历史的传输量；连接两端不再压缩时更省电但更费流量。',
      },
      'en-US': {
        $description:
          'Compress WebSocket messages to reduce traffic for long conversations. Turning this off can save power.',
      },
    }),
})
export interface Config extends HostPluginConfig {}

export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const profile = ctx.get('profileContext') as { name?: string } | undefined
  const baseHome = process.env.DSH_HOME || join(homedir(), '.dsh')
  const profileName = String(profile?.name || process.env.DSH_PROFILE || 'default').replace(/[^a-zA-Z0-9_-]/g, '_')
  const storage = join(baseHome, 'dsh-remote-connect', profileName)
  const legacyStorage = join(baseHome, 'dsh-roam')
  mkdirSync(storage, { recursive: true })
  installInventoryCache(ctx, storage)

  // One identity per profile: the gateway advertises it now, and any future local service reuses the
  // same file, so the Host keeps one hostId across restarts and never shares a pairing/cache scope.
  const hostIdentity = await loadHostIdentity(join(storage, 'host-identity.json'))
  // Protocol 2: one self-certifying node identity, plus the flat aliases protocol-1 clients still read.
  const discovery: PublicNodeDiscovery = {
    protocol: PUBLIC_NODE_PROTOCOL_V2,
    kind: 'gateway',
    name: 'DeepSeek Harness',
    version: NODE_VERSION,
    capabilities: [...PUBLIC_NODE_ADVERTISED_CAPABILITIES],
    node: { id: hostIdentity.hostId, fingerprint: hostIdentity.fingerprint, publicKey: hostIdentity.publicKey },
    hostId: hostIdentity.hostId,
    fingerprint: hostIdentity.fingerprint,
    appCompatibility: {
      minAppVersion: MIN_ANDROID_APP_VERSION,
      recommendedAppVersion: NODE_VERSION,
    },
  }

  if (!ctx.get('webServer')) {
    const server = { host: '127.0.0.1', port: 0 }
    // Older Cordis rejects reads of unknown services on injected contexts.
    if ('use' in ctx && typeof ctx.use === 'function') ctx.use(WebServer, server)
    else ctx.plugin(WebServer, server)
  }

  let disposed = false
  let controller: HostController | undefined
  ctx.effect(
    () => () => {
      disposed = true
      controller?.markDisposed()
      return controller?.stop({ persist: false }) ?? Promise.resolve()
    },
    'remote-control cleanup',
  )

  ctx.inject(['webServer', 'connection:authentication'], async (ready) => {
    const upstreamOrigin = webServerOrigin(ready.webServer)
    const authentication = ready['connection:authentication']

    let activeController!: HostController
    let cachedPushProxy: { url: string; client: OutboundProxy } | undefined
    const pushProxyFetch: PushProxyFetch = async (url, init, proxyUrl) => {
      if (!cachedPushProxy || cachedPushProxy.url !== proxyUrl) {
        const previous = cachedPushProxy?.client
        cachedPushProxy = { url: proxyUrl, client: createOutboundProxy(proxyUrl) }
        if (previous) {
          const timer = setTimeout(() => void previous.close().catch(() => undefined), 60_000)
          timer.unref?.()
        }
      }
      return cachedPushProxy.client.fetch(url, init)
    }
    let pushService: WebPushService | undefined
    try {
      pushService = new WebPushService({
        storageDir: storage,
        context: ready,
        resolveProxy: () => activeController.resolveOutboundProxy(),
        proxyFetchImpl: pushProxyFetch,
        onError: (failure) =>
          ready.logger?.warn?.(
            `web push delivery warning: ${failure instanceof Error ? failure.message : String(failure)}`,
          ),
      })
    } catch (failure) {
      ready.logger?.warn?.(
        `web push disabled after initialization failure: ${failure instanceof Error ? failure.message : String(failure)}`,
      )
    }
    const manage = createManageHandler(() => activeController)
    let scopeDisposed = false
    let detachServiceWatch: (() => void) | undefined
    let teardownPromise: Promise<void> | undefined
    const isScopeInactive = (): boolean => disposed || scopeDisposed || !ready.get('webServer')
    const teardown = (): Promise<void> => {
      if (teardownPromise) return teardownPromise
      scopeDisposed = true
      detachServiceWatch?.()
      detachServiceWatch = undefined
      activeController?.markDisposed()
      if (controller === activeController) controller = undefined
      teardownPromise = (async () => {
        try {
          await activeController?.stop({ persist: false })
        } finally {
          pushService?.stop()
          const proxy = cachedPushProxy?.client
          cachedPushProxy = undefined
          if (proxy) void proxy.close().catch(() => undefined)
          activeController?.disposeResources()
        }
      })()
      return teardownPromise
    }

    try {
      activeController = new HostController({
        storage,
        legacyStorage,
        config: {
          ...config,
          certificateDir: config.certificateDir || process.env.DSH_RC_CERTIFICATE_DIR || FRPC_CERTIFICATE_DIR,
        },
        hostIdentity,
        discovery,
        nodeVersion: NODE_VERSION,
        connection: ready.connection,
        upstreamOrigin,
        authentication,
        logWarn: (message) => ready.logger?.warn?.(message),
        onManage: manage,
        pushBridge: pushService,
      })
      controller = activeController
      if (disposed) activeController.markDisposed()

      // Register cleanup before any async initialization so webServer reloads, mid-init disposal,
      // or init() failures always stop the gateway, tunnels, child processes, and push service.
      ready.effect(() => {
        detachServiceWatch = ready.on('internal/service', (serviceName: string) => {
          if (serviceName === 'webServer') scopeDisposed = true
        })
        return teardown
      }, 'remote-control public access')

      await activeController.init()
      if (isScopeInactive()) {
        await teardown()
        return
      }

      const localHandler = async (
        req: IncomingMessage,
        res: ServerResponse,
        peer?: { readonly signal?: AbortSignal; readonly principal?: { readonly kind?: string } },
      ) => {
        const rejection = !peer || peer.signal?.aborted ? 401 : peer.principal?.kind !== 'owner' ? 403 : undefined
        // The gateway is itself a loopback caller holding the Host session; what it forwards is never local.
        if (
          rejection ||
          req.headers[REMOTE_MARK] !== undefined ||
          activeController.isInternalRequest(req) ||
          !isLoopback(req.socket.remoteAddress) ||
          !sameOrigin(req)
        ) {
          json(
            res,
            rejection ?? 403,
            new LocalizedManageError(
              'LOCAL_ONLY',
              '本机面板需要宿主认证和本机连接。',
              'Open the panel in a signed-in local DSH session.',
              403,
            ).toPayload(),
          )
          return
        }
        if (req.method !== 'POST') {
          json(res, 405, { error: 'POST only' })
          return
        }
        try {
          const input = await body(req)
          let signal = peer?.signal
          if (input.action === 'requests' && typeof input.since === 'number') {
            if (res.destroyed) return
            const wait = new AbortController()
            res.once('close', () => wait.abort())
            signal = signal ? AbortSignal.any([signal, wait.signal]) : wait.signal
          }
          const result = await manage(input, true, undefined, undefined, { signal })
          if (!res.destroyed) json(res, 200, result)
        } catch (failure) {
          if (res.destroyed) return
          if (failure instanceof LocalizedManageError) {
            json(res, failure.status, failure.toPayload())
          } else {
            json(res, 400, { error: failure instanceof Error ? failure.message : '操作失败。' })
          }
        }
      }

      ready.effect(
        () =>
          ready.webServer.register({
            kind: 'exact',
            path: MANAGE_PATH,
            auth: 'required',
            handler: localHandler,
          } as Parameters<typeof ready.webServer.register>[0]),
        'remote-control local management',
      )
      // Desktop's trusted IPC/Fetch carrier bypasses node:http. The outer gateway
      // handles this exact route itself and never forwards remote approval requests.
      ready.effect(
        () =>
          ready.connection.fetch.register({
            path: MANAGE_PATH,
            methods: ['POST'],
            requestBody: 'buffered',
            fetch: async (request) => {
              if (request.headers.has(REMOTE_MARK))
                return Response.json(
                  new LocalizedManageError(
                    'LOCAL_ONLY',
                    '本机面板需要宿主认证和本机连接。',
                    'Open the panel in a signed-in local DSH session.',
                    403,
                  ).toPayload(),
                  { status: 403 },
                )
              try {
                const input = await request.json()
                return Response.json(
                  await manage(input as Record<string, unknown>, true, undefined, undefined, {
                    signal: request.signal,
                  }),
                  {
                    headers: { 'cache-control': 'no-store' },
                  },
                )
              } catch (failure) {
                if (request.signal.aborted) return new Response(null, { status: 499 })
                if (failure instanceof LocalizedManageError) {
                  return Response.json(failure.toPayload(), { status: failure.status })
                }
                return Response.json(
                  { error: failure instanceof Error ? failure.message : '操作失败。' },
                  { status: 400 },
                )
              }
            },
          }),
        'remote-control Desktop management',
      )

      if (isScopeInactive()) {
        await teardown()
        return
      }
      await activeController.restoreConnection()
    } catch (failure) {
      const inactive = isScopeInactive()
      await teardown()
      if (!inactive) throw failure
    }
  })
}
