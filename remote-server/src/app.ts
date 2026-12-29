import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { TUNNEL_PATH } from '../../src/remote/tunnel-protocol.js'
import { AuthService } from './auth.js'
import { loadConfig, type Config } from './config.js'
import { Database } from './db.js'
import { ApiError, errorBody, rateLimited } from './errors.js'
import { registerDiscoveryRoutes } from './http/routes/discovery.js'
import { registerHostRoutes } from './http/routes/hosts.js'
import { registerLandingRoutes } from './http/routes/landing.js'
import { registerPairingRoutes } from './http/routes/pairings.js'
import { Router } from './http/router.js'
import { baseHeaders, sendBuffer, sendError } from './http/util.js'
import { createLogger, type Logger } from './logger.js'
import { loadOrCreateNodeIdentity, type NodeIdentity } from './node-identity.js'
import { loadOrCreatePairingKey } from './pairing-key.js'
import { PairingService } from './pairing.js'
import { RateLimiter } from './rate-limit.js'
import { Repositories } from './repositories.js'
import { clientIp, isWriteMethod, originAllowed, resolveDeploymentOrigin } from './security.js'
import type { AppServices } from './services.js'
import { SessionService } from './sessions.js'
import { TunnelHub } from './tunnel/hub.js'
import { isNodeOwnedPath } from './tunnel/paths.js'
import { hostOfflineError, rejectUpgrade } from './tunnel/shared.js'
import { TunnelProxy } from './tunnel/proxy.js'

export interface CreateAppOptions {
  env?: NodeJS.ProcessEnv
  config?: Config
  logger?: Logger
}

export interface RemoteServerApp {
  readonly config: Config
  readonly logger: Logger
  readonly server: Server
  readonly db: Database
  readonly nodeIdentity: NodeIdentity
  readonly services: AppServices
  /** Bind the HTTP server; resolves with the actual TCP address. */
  listen(port?: number, host?: string): Promise<AddressInfo>
  /** Graceful shutdown: tunnel sockets, HTTP server, database. */
  close(): Promise<void>
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  router: Router,
  services: AppServices,
): Promise<void> {
  const { config, logger, limiter } = services
  const method = req.method ?? 'GET'
  const head = method === 'HEAD'
  try {
    const ip = clientIp(req, config)
    const decision = limiter.take('http', ip, config.limits.http)
    if (!decision.allowed) throw rateLimited(decision.retryAfterMs)
    if (isWriteMethod(method) && !originAllowed(req, config)) {
      throw ApiError.forbidden('CROSS_ORIGIN_REJECTED', 'Cross-origin writes are not allowed.')
    }
    const url = URL.parse(req.url ?? '/', 'http://localhost')
    if (!url) throw ApiError.badRequest('INVALID_URL', 'The request URL is not valid.')
    const nodeOwned = isNodeOwnedPath(url.pathname)
    const read = method === 'GET' || head
    const html = req.headers.accept?.includes('text/html')
    const paired = !nodeOwned && services.auth.pairedDevice(req, res)
    if (paired) {
      const { device, hostId } = paired
      if (hostId && services.tunnel.isHostOnline(hostId)) {
        if (method === 'GET' && url.pathname === '/rc/ping' && req.headers['x-dsh-check-mux'] === '1') {
          const alive = await services.tunnelProxy.ws.checkMux(hostId, device.device_id)
          if (res.destroyed) return
          if (services.auth.pairedDevice(req)?.hostId !== hostId) {
            res.removeHeader('set-cookie')
            throw ApiError.unauthorized('AUTH_REQUIRED', 'Please reconnect to the selected computer.')
          }
          if (alive !== undefined) res.setHeader('x-dsh-mux', alive ? 'alive' : 'lost')
        }
        services.tunnelProxy.http.handleRequest(req, res, hostId, device)
        return
      }
      // A failed update keeps the installed service worker active while the Host is offline.
      if (read && url.pathname === '/rc/pwa-sw.js') {
        sendBuffer(res, 503, 'Host offline', { head, contentType: 'text/plain; charset=utf-8' })
        return
      }
      if (read && url.pathname === '/' && (!hostId || html)) {
        res.writeHead(302, { ...baseHeaders(), location: '/hosts', 'cache-control': 'no-store' })
        res.end()
        return
      }
      throw hostOfflineError()
    }
    const handled = await router.dispatch({ req, res, url, ip })
    if (handled) return
    if (nodeOwned) {
      throw ApiError.notFound('NOT_FOUND', 'The requested resource does not exist.')
    }
    if (read && html) {
      res.writeHead(302, {
        ...baseHeaders(),
        location: '/',
        'cache-control': 'no-store',
      })
      res.end()
      return
    }
    throw ApiError.unauthorized('AUTH_REQUIRED', '请先完成设备配对后再访问此节点。')
  } catch (error) {
    if (res.headersSent) {
      res.destroy()
      return
    }
    if (!(error instanceof ApiError)) logger.error({ event: 'http.request.failed', method, error })
    sendError(res, error, head)
  }
}

/**
 * Assemble a running node: database (WAL SQLite), services, the HTTP router and
 * the Host reverse tunnel. `listen` is intentionally separate so tests and the
 * CLI can share one code path.
 */
export async function createApp(options: CreateAppOptions = {}): Promise<RemoteServerApp> {
  const config = options.config ?? loadConfig(options.env ?? process.env)
  const logger = options.logger ?? createLogger(config.logLevel)
  // A service node has its own identity from the first start: it exists before
  // (and independently of) any Host registration, and never changes afterwards.
  const nodeIdentity = loadOrCreateNodeIdentity(config.dataDir)
  const pairingKey = loadOrCreatePairingKey(config.dataDir)
  const db = new Database(config.databasePath)
  const repos = new Repositories(db)
  const originResolution = resolveDeploymentOrigin(config, repos.listDistinctBoundOrigins())
  if (!config.publicOrigin && originResolution.origin) {
    config.fallbackOrigin = originResolution.origin
    logger.info({
      event: 'origin.fallback.resolved',
      source: originResolution.source,
      origin: originResolution.origin,
    })
  } else if (originResolution.guidance) {
    logger.warn({
      event: 'origin.public_origin.unset',
      message: originResolution.guidance,
    })
  }
  const sessions = new SessionService(repos, config)
  const auth = new AuthService(repos, config, sessions)
  const pairing = new PairingService(repos, config, sessions, pairingKey)
  const limiter = new RateLimiter()
  const tunnel = new TunnelHub({ config, logger, repos, auth, pairing, limiter })
  const tunnelProxy = new TunnelProxy({ config, logger, auth, limiter, hub: tunnel })
  tunnel.addFrameHandler(tunnelProxy)

  pairing.attach({
    isHostOnline: (hostId) => tunnel.isHostOnline(hostId),
    sendToHost: (hostId, frame) => tunnel.sendHostFrame(hostId, frame),
  })
  const services: AppServices = {
    config,
    logger,
    db,
    nodeIdentity,
    pairingKey,
    repos,
    sessions,
    auth,
    pairing,
    limiter,
    tunnel,
    tunnelProxy,
  }

  const router = new Router()
  registerDiscoveryRoutes(router, services)
  registerLandingRoutes(router, services)
  registerHostRoutes(router, services)
  registerPairingRoutes(router, services)

  const server = createServer((req, res) => {
    void handleRequest(req, res, router, services)
  })
  // Keep headersTimeout against slow headers; let TunnelHttpProxy bound long uploads and SSE.
  server.requestTimeout = 0
  server.headersTimeout = 10_000
  server.keepAliveTimeout = 5_000
  server.maxRequestsPerSocket = 1_000

  server.on('upgrade', (req, socket, head) => {
    const url = URL.parse(req.url ?? '/', 'http://localhost')
    if (!url) socket.destroy()
    else if (url.pathname === TUNNEL_PATH) tunnel.handleUpgrade(req, socket, head)
    else if (isNodeOwnedPath(url.pathname))
      rejectUpgrade(socket, 404, errorBody('NOT_FOUND', 'The requested resource does not exist.'))
    else tunnelProxy.ws.handleUpgrade(req, socket, head)
  })

  const sweepTimer = setInterval(() => {
    try {
      pairing.sweep()
    } catch (error) {
      logger.warn({ event: 'pairing.sweep.failed', error })
    }
  }, 60_000)
  sweepTimer.unref()

  let closed = false

  const listen = async (port = config.port, host = config.bindHost): Promise<AddressInfo> => {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => reject(error)
      server.once('error', onError)
      server.listen(port, host, () => {
        server.off('error', onError)
        resolve()
      })
    })
    const address = server.address()
    if (address === null || typeof address === 'string') {
      throw new Error('The server did not bind to a TCP address.')
    }
    return address
  }

  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    clearInterval(sweepTimer)
    tunnelProxy.shutdown()
    tunnel.shutdown()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeIdleConnections()
      server.closeAllConnections()
    })
    db.close()
  }

  return { config, logger, server, db, nodeIdentity, services, listen, close }
}
