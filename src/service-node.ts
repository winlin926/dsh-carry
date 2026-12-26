/**
 * The Host side of a self-hosted public node's reverse tunnel.
 *
 * The Host never listens on the public internet: it registers its host identity with the node,
 * keeps an outbound WebSocket open to `<node>/v1/tunnel`, and forwards every frame the node asks
 * for to its own loopback WebServer. The node therefore reaches this DSH exactly as a LAN phone
 * would, while the Host's firewall stays closed.
 *
 * Everything in this file is driven by the shared frame protocol in `remote/tunnel-protocol.ts`;
 * the node's implementation of the other end is documented by that same file.
 */
import type { KeyObject } from 'node:crypto'
import { join } from 'node:path'
import type { RawData, WebSocket as TunnelSocket } from 'ws'
import {
  TUNNEL_BACKPRESSURE_LOW_WATER,
  TUNNEL_DEFLATE_OPTIONS,
  TUNNEL_HEARTBEAT_INTERVAL_MS,
  TUNNEL_HEARTBEAT_TIMEOUT_MS,
  TUNNEL_PATH,
  TUNNEL_PROTOCOL_VERSION,
  TunnelFrameError,
  decodeTunnelFrame,
  encodeTunnelFrame,
  shouldCompressTunnelFrame,
  type TunnelFrame,
  type TunnelRelayDevice,
} from './remote/tunnel-protocol.js'
import {
  SERVICE_NODES_FILE,
  SERVICE_NODE_REVOCATIONS_FILE,
  ServiceNodeError,
  type ResolveOutboundProxy,
  type ServiceNodeIdentity,
  type StoredNode,
  clearPendingRevocations,
  deleteHostRegistration,
  forgetServiceNode,
  isConfirmedNodeAuthRejection,
  issueNodePairingTicket,
  readNodes,
  readPendingRevocations,
  registerHostOnNode,
  unregisterServiceNode,
  updateNodes,
  updatePendingRevocations,
} from './service-node/credentials.js'
import { bytesOf, resolveForwardTarget, type ServiceTunnelIo } from './service-node/forward-shared.js'
import { ServiceHttpForwarder } from './service-node/http-forwarder.js'
import { ServiceWsForwarder, closeReason } from './service-node/ws-forwarder.js'

export { SERVICE_NODES_FILE, forgetServiceNode, unregisterServiceNode, type ServiceNodeIdentity }

const HANDSHAKE_TIMEOUT_MS = 15_000
const DEFAULT_RECONNECT_BASE_MS = 1_000
const DEFAULT_RECONNECT_MAX_MS = 60_000

export type ServiceNodeLogger = (event: string, fields: Record<string, unknown>) => void

export interface ServiceNodeReconnect {
  /** First retry delay; every failed attempt doubles it. */
  baseDelayMs?: number
  /** Retry ceiling. */
  maxDelayMs?: number
  /** A value in [0, 1] choosing where in the 0–20% jitter band this delay lands. */
  jitter?: () => number
}

export interface ServiceNodeOptions {
  /** Normalized node origin, e.g. `https://node.example.com`. */
  origin: string
  /** This Host's identity (43-character base64url) as advertised by discovery. */
  hostId: string
  /** SPKI DER public key, base64url, as handed to the node at registration. */
  identityKey: string
  /** Optional Ed25519 private key for host registration Proof-of-Possession. */
  privateKey?: KeyObject
  /** Version shown to the node, from package.json. */
  clientVersion: string
  upstreamOrigin: URL
  /** The Host session cookie used to speak to its own loopback WebServer. */
  upstreamCookie: () => string
  /** Plugin storage directory; the credential file lives directly inside it. */
  storage: string
  /** Display name registered for this Host on the service node; defaults to OS hostname. */
  hostName?: string
  /** Optional outbound HTTP(S) proxy resolver for registration, pairing tickets, and WebSocket tunnel. */
  resolveProxy?: ResolveOutboundProxy
  /** Structured diagnostics; never receives credentials, cookies, paths or bodies. */
  log?: ServiceNodeLogger
  /** Called after every successful tunnel handshake (initial connect and reconnects). */
  onConnected?: () => void
  /** Only upgraded relay nodes send device identity on a frame. */
  relayTarget?: (device: TunnelRelayDevice) => { port: number; mark: string } | undefined
  relayPairComplete?: (clientId: string) => void
  relayPairRevoked?: (clientId: string) => void
  now?: () => number
  reconnect?: ServiceNodeReconnect
}

/** One device waiting for this computer's answer in the panel. */
export interface ServicePairing {
  requestId: string
  deviceName: string
  expiresAt: number
}

export interface ServiceNodeStatus {
  origin: string
  connected: boolean
  lastError?: string
  lastErrorLocalized?: { zh: string; en: string }
  pendingPairings: ServicePairing[]
}

function tunnelEndpoint(origin: string): string {
  const url = new URL(origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = TUNNEL_PATH
  url.search = ''
  url.hash = ''
  return url.toString()
}

export class ServiceNode {
  private readonly origin: string
  private readonly hostId: string
  private readonly identityKey: string
  private readonly clientVersion: string
  private readonly storage: string
  private readonly file: string
  private readonly revocationsFile: string
  private readonly log: ServiceNodeLogger
  private readonly onConnected: (() => void) | undefined
  private readonly now: () => number
  private readonly reconnectBase: number
  private readonly reconnectMax: number
  private readonly jitter: () => number
  private readonly http: ServiceHttpForwarder
  private readonly ws: ServiceWsForwarder

  /** Saved per-origin credentials; loaded before the first attempt. */
  private nodes: Record<string, StoredNode> = {}
  private active = false
  private generation = 0
  private connected = false
  private lastError: ServiceNodeError | undefined
  private pendingForget?: Promise<void>
  private proxyAgent?: { url: string; agent: import('node:http').Agent }
  private credentialsError: string | undefined
  private wsModule?: typeof import('ws')
  private socket?: TunnelSocket
  private attempts = 0
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private heartbeatTimer?: ReturnType<typeof setInterval>
  private heartbeatWatchdog?: ReturnType<typeof setInterval>
  private lastFrameAt = 0
  private drainTimer?: ReturnType<typeof setTimeout>
  private readonly pairings = new Map<string, { deviceName: string; expiresAt: number }>()
  private readonly pendingDecisions = new Map<string, { decision: 'approve' | 'reject'; expiresAt: number }>()
  private readonly decidedRequests = new Map<string, number>()
  private readonly pendingRevocations = new Set<string>()
  private pendingRevocationsWrite?: Promise<void>
  private handshakeAccept?: () => void

  constructor(private readonly options: ServiceNodeOptions) {
    this.origin = options.origin
    this.hostId = options.hostId
    this.identityKey = options.identityKey
    this.clientVersion = options.clientVersion
    this.storage = options.storage
    this.file = join(options.storage, SERVICE_NODES_FILE)
    this.revocationsFile = join(options.storage, SERVICE_NODE_REVOCATIONS_FILE)
    this.log = options.log ?? (() => {})
    this.onConnected = options.onConnected
    this.now = options.now ?? Date.now
    this.reconnectBase = options.reconnect?.baseDelayMs ?? DEFAULT_RECONNECT_BASE_MS
    this.reconnectMax = options.reconnect?.maxDelayMs ?? DEFAULT_RECONNECT_MAX_MS
    this.jitter = options.reconnect?.jitter ?? Math.random

    const io: ServiceTunnelIo = {
      send: (frame, payload) => this.send(frame, payload),
      resolveTarget: (headers, device) => resolveForwardTarget(this.options, headers, device),
      outboundBuffered: () => this.socket?.bufferedAmount ?? 0,
      armDrain: () => this.armDrain(),
    }
    this.http = new ServiceHttpForwarder(io)
    this.ws = new ServiceWsForwarder(io, () => this.loadWs())
  }

  /** Load saved credentials, then open the tunnel; a first failure only schedules a retry. */
  async start(options?: { wait?: boolean }): Promise<void> {
    if (this.active) return
    this.active = true
    this.generation += 1
    const generation = this.generation
    this.lastError = undefined
    try {
      this.nodes = await readNodes(this.file)
      this.credentialsError = undefined
    } catch (failure) {
      if (generation !== this.generation) return
      this.lastError = new ServiceNodeError(
        failure instanceof Error ? failure.message : '服务节点凭据读取失败。',
        'Could not read relay credentials. Check the file and its permissions.',
      )
      this.credentialsError = this.lastError.message
      this.nodes = {}
      this.active = false
      this.log('service-node-error', { origin: this.origin, hostId: this.hostId, message: this.lastError.message })
      return
    }
    const persistedRevocations = await readPendingRevocations(this.revocationsFile, this.origin, this.hostId)
    if (!this.active || generation !== this.generation) return
    for (const deviceId of persistedRevocations) this.pendingRevocations.add(deviceId)
    const attempt = this.connectAndSchedule(generation)
    if (options?.wait === false) return
    await attempt
  }

  /** Close the tunnel and every timer; no automatic reconnect happens afterwards. */
  async stop(): Promise<void> {
    this.generation += 1
    this.active = false
    this.connected = false
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }
    if (this.drainTimer) {
      clearTimeout(this.drainTimer)
      this.drainTimer = undefined
    }
    this.stopHeartbeat()
    if (this.proxyAgent) {
      this.proxyAgent.agent.destroy()
      this.proxyAgent = undefined
    }
    const socket = this.socket
    this.socket = undefined
    if (socket) {
      try {
        socket.terminate()
      } catch {
        /* already gone */
      }
    }
    this.failAll()
    this.pairings.clear()
    this.pendingDecisions.clear()
    this.decidedRequests.clear()
    this.handshakeAccept = undefined
    if (this.pendingRevocationsWrite) {
      await this.pendingRevocationsWrite.catch(() => undefined)
    }
  }

  /** Force reconnect using current outbound proxy settings when active. */
  reconnect(): void {
    if (!this.active) return
    this.generation += 1
    const generation = this.generation
    this.connected = false
    this.attempts = 0
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }
    if (this.drainTimer) {
      clearTimeout(this.drainTimer)
      this.drainTimer = undefined
    }
    this.stopHeartbeat()
    if (this.proxyAgent) {
      this.proxyAgent.agent.destroy()
      this.proxyAgent = undefined
    }
    const socket = this.socket
    this.socket = undefined
    if (socket) {
      try {
        socket.terminate()
      } catch {
        /* already gone */
      }
    }
    this.failAll()
    this.handshakeAccept = undefined
    void this.connectAndSchedule(generation)
  }

  status(): ServiceNodeStatus {
    this.prunePairings()
    return {
      origin: this.origin,
      connected: this.connected,
      ...(this.lastError && { lastError: this.lastError.message }),
      ...(this.lastError?.english && {
        lastErrorLocalized: { zh: this.lastError.message, en: this.lastError.english },
      }),
      pendingPairings: [...this.pairings].map(([requestId, pairing]) => ({
        requestId,
        deviceName: pairing.deviceName,
        expiresAt: pairing.expiresAt,
      })),
    }
  }

  /** Answer the node's pairing request; a request that already expired is silently ignored. */
  approvePairing(requestId: string): void {
    const pairing = this.takePairing(requestId)
    if (!pairing) return
    this.decidedRequests.set(requestId, pairing.expiresAt)
    this.pendingDecisions.set(requestId, { decision: 'approve', expiresAt: pairing.expiresAt })
    this.flushControlFrames()
  }

  rejectPairing(requestId: string): void {
    const pairing = this.takePairing(requestId)
    if (!pairing) return
    this.decidedRequests.set(requestId, pairing.expiresAt)
    this.pendingDecisions.set(requestId, { decision: 'reject', expiresAt: pairing.expiresAt })
    this.flushControlFrames()
  }

  /** Inform the service node that a paired client device (or `'*'` for all) was revoked on this Host. */
  notifyDeviceRevoked(clientDeviceId: string): void {
    if (!clientDeviceId) return
    this.pendingRevocations.add(clientDeviceId)
    this.mutatePersistedRevocations((devices) => {
      if (devices.has(clientDeviceId)) return false
      devices.add(clientDeviceId)
      return true
    })
    this.flushControlFrames()
  }

  /**
   * Ask the node for a single-use pairing ticket and build the page URL the panel shows as a QR.
   * The node's pairing page reads `v`, `ticket` and this Host's identity key from the URL hash, so the
   * phone can verify the fingerprint it is about to pair with.
   */
  async issueTicket(): Promise<{ url: string; expiresAt: number }> {
    try {
      const credential = await this.ensureCredential(this.generation)
      const ticket = await issueNodePairingTicket({
        origin: this.origin,
        credential,
        identityKey: this.identityKey,
        resolveProxy: this.options.resolveProxy,
        onUnauthorized: () => {
          void this.forgetCredential(credential)
        },
      })
      this.lastError = undefined
      return ticket
    } catch (failure) {
      this.lastError =
        failure instanceof ServiceNodeError
          ? failure
          : new ServiceNodeError(
              failure instanceof Error && failure.message ? failure.message : '签发配对票据失败。',
              'Could not issue a pairing ticket. Try again.',
            )
      this.log('service-node-error', { origin: this.origin, hostId: this.hostId, message: this.lastError.message })
      throw this.lastError
    }
  }

  /** Forget one origin's credential (atomic rewrite); a missing entry is a no-op. */
  async forget(origin: string): Promise<void> {
    if (origin === this.origin) {
      this.pendingRevocations.clear()
    }
    await clearPendingRevocations(this.revocationsFile, origin).catch(() => undefined)
    if (origin in this.nodes) {
      const updated = await updateNodes(this.file, (nodes) => {
        if (!(origin in nodes)) return false
        delete nodes[origin]
        return true
      })
      this.nodes = updated
      return
    }
    await forgetServiceNode(this.storage, origin)
  }

  /**
   * Delete this Host's registration on the node, so a later re-add can register again instead of
   * being rejected with `HOST_ALREADY_REGISTERED`. The caller still owns forgetting the credential.
   */
  async unregister(): Promise<void> {
    const stored = this.nodes[this.origin]
    if (!stored || stored.hostId !== this.hostId) return
    await deleteHostRegistration(this.origin, stored.hostId, stored.credential, this.options.resolveProxy)
  }

  private takePairing(requestId: string): { deviceName: string; expiresAt: number } | undefined {
    this.prunePairings()
    const pairing = this.pairings.get(requestId)
    if (!pairing) return undefined
    this.pairings.delete(requestId)
    return pairing
  }

  private prunePairings(): void {
    const now = this.now()
    for (const [id, pairing] of this.pairings) if (now >= pairing.expiresAt) this.pairings.delete(id)
    for (const [id, expiresAt] of this.decidedRequests) if (now >= expiresAt) this.decidedRequests.delete(id)
    for (const [id, entry] of this.pendingDecisions) if (now >= entry.expiresAt) this.pendingDecisions.delete(id)
  }

  /** Deliver queued control frames in order; anything the socket cannot take stays queued. */
  private flushControlFrames(): void {
    if (!this.connected) return
    const now = this.now()
    for (const [requestId, entry] of [...this.pendingDecisions]) {
      if (now >= entry.expiresAt) {
        this.pendingDecisions.delete(requestId)
        continue
      }
      if (!this.send({ t: entry.decision === 'approve' ? 'pair.approve' : 'pair.reject', requestId })) return
    }
    for (const clientDeviceId of [...this.pendingRevocations]) {
      if (!this.send({ t: 'pair.revoked', clientDeviceId })) return
    }
  }

  private describe(failure: unknown): string {
    if (failure instanceof ServiceNodeError) return failure.message
    const code = (failure as NodeJS.ErrnoException).code
    if (code) return `无法连接服务节点（${code}）。`
    if (failure instanceof Error && failure.message) return failure.message
    return '无法连接服务节点。'
  }

  private async loadWs(): Promise<typeof import('ws')> {
    this.wsModule ??= await import('ws')
    return this.wsModule
  }

  private mutatePersistedRevocations(update: (devices: Set<string>) => boolean): void {
    const writing = updatePendingRevocations(this.revocationsFile, this.origin, this.hostId, update)
      .catch(() => undefined)
      .finally(() => {
        if (this.pendingRevocationsWrite === writing) this.pendingRevocationsWrite = undefined
      })
    this.pendingRevocationsWrite = writing
  }

  private async connectAndSchedule(generation: number): Promise<void> {
    try {
      await this.connect(generation)
    } catch (failure) {
      if (!this.active || generation !== this.generation) return
      this.lastError = failure instanceof ServiceNodeError ? failure : new ServiceNodeError(this.describe(failure))
      this.log('service-node-error', { origin: this.origin, hostId: this.hostId, message: this.lastError.message })
      this.scheduleReconnect(generation)
    }
  }

  private async connect(generation = this.generation): Promise<void> {
    const current = (): boolean => this.active && generation === this.generation
    if (!current()) throw new ServiceNodeError('隧道已停止。')
    if (this.pendingForget) {
      await this.pendingForget.catch(() => undefined)
      if (!current()) throw new ServiceNodeError('隧道已停止。')
    }
    const credential = await this.ensureCredential(generation)
    if (!current()) throw new ServiceNodeError('隧道已停止。')
    const proxy = await this.options.resolveProxy?.()
    if (!current()) throw new ServiceNodeError('隧道已停止。')
    let agent: import('node:http').Agent | undefined
    if (proxy) {
      if (this.proxyAgent?.url === proxy) {
        agent = this.proxyAgent.agent
      } else {
        this.proxyAgent?.agent.destroy()
        const nextAgent = new (await import('https-proxy-agent')).HttpsProxyAgent(proxy)
        this.proxyAgent = { url: proxy, agent: nextAgent }
        agent = nextAgent
      }
    } else if (this.proxyAgent) {
      this.proxyAgent.agent.destroy()
      this.proxyAgent = undefined
    }
    if (!current()) throw new ServiceNodeError('隧道已停止。')
    const ws = await this.loadWs()
    if (!current()) throw new ServiceNodeError('隧道已停止。')
    const socket = new ws.WebSocket(tunnelEndpoint(this.origin), {
      headers: { authorization: `Bearer ${credential}` },
      handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
      maxPayload: 32 * 1024 * 1024,
      perMessageDeflate: TUNNEL_DEFLATE_OPTIONS,
      ...(agent ? { agent } : {}),
    })
    this.socket = socket
    await new Promise<void>((resolve, reject) => {
      let settled = false
      let handshake: Error | undefined
      const settle = (failure?: Error): void => {
        if (settled) return
        settled = true
        if (this.handshakeAccept === accept) this.handshakeAccept = undefined
        if (failure) reject(failure)
        else resolve()
      }
      const accept = (): void => settle()
      this.handshakeAccept = accept
      socket.on('open', () => {
        if (!current() || this.socket !== socket) {
          try {
            socket.terminate()
          } catch {
            /* already gone */
          }
          return
        }
        this.connected = false
        this.lastFrameAt = this.now()
        this.startHeartbeat()
        this.send({
          t: 'hello',
          hostId: this.hostId,
          version: this.clientVersion,
          tunnelProtocol: TUNNEL_PROTOCOL_VERSION,
          capabilities: this.options.relayTarget ? ['http', 'ws', 'assets', 'direct'] : ['http', 'ws', 'assets'],
        })
        // The node answers a ping with pong only after hello is accepted: this first valid frame is our proof.
        this.send({ t: 'ping', at: this.now() })
      })
      socket.on('message', (data: RawData, isBinary: boolean) => this.receive(socket, data, isBinary))
      socket.on('error', (failure: Error) => {
        // Errors before the handshake decide why the attempt failed; later ones are reported by close.
        if (!settled) handshake ??= failure
      })
      socket.on('unexpected-response', (request, response) => {
        const status = response.statusCode ?? 0
        if (status !== 401) {
          response.resume()
          request.destroy()
          handshake = new ServiceNodeError(`节点拒绝了隧道连接（HTTP ${status}）。`)
          socket.terminate()
          return
        }
        const chunks: Buffer[] = []
        let total = 0
        let finished = false
        let bodyTimer: ReturnType<typeof setTimeout> | undefined
        const finalize = (): void => {
          if (finished) return
          finished = true
          if (bodyTimer) {
            clearTimeout(bodyTimer)
            bodyTimer = undefined
          }
          const bodyText = Buffer.concat(chunks).toString('utf8')
          const authFailure = isConfirmedNodeAuthRejection(status, bodyText)
          if (authFailure && current()) {
            const forgetting = this.forgetCredential(credential).finally(() => {
              if (this.pendingForget === forgetting) this.pendingForget = undefined
            })
            this.pendingForget = forgetting
          }
          const message = authFailure
            ? `节点拒绝了本机凭据（HTTP ${status}），将重新注册。`
            : `节点拒绝了隧道连接（HTTP ${status}）。`
          handshake = new ServiceNodeError(message)
          request.destroy()
          socket.terminate()
        }
        response.on('data', (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          if (total < 4096) {
            chunks.push(buf.subarray(0, 4096 - total))
            total += buf.byteLength
          }
        })
        response.once('end', finalize)
        response.once('close', finalize)
        response.once('error', finalize)
        bodyTimer = setTimeout(finalize, 2_000)
        bodyTimer.unref?.()
      })
      socket.on('close', (code: number, reason: Buffer) => {
        const text = closeReason(reason)
        const message = handshake?.message ?? (text ? `与节点的连接已断开：${text}` : `与节点的连接已断开（${code}）。`)
        if (!current() || this.socket !== socket) {
          if (!settled) settle(handshake ?? new ServiceNodeError(message))
          return
        }
        const wasConnected = this.connected
        this.connected = false
        this.stopHeartbeat()
        this.socket = undefined
        this.failAll()
        if (wasConnected)
          this.log('service-node-disconnect', { origin: this.origin, hostId: this.hostId, code, message })
        if (!settled) {
          settle(handshake ?? new ServiceNodeError(message))
          return
        }
        if (current()) this.scheduleReconnect(generation)
      })
    })
  }

  private scheduleReconnect(generation = this.generation): void {
    if (!this.active || generation !== this.generation || this.reconnectTimer) return
    const raw = Math.min(this.reconnectMax, this.reconnectBase * 2 ** Math.min(this.attempts, 30))
    const factor = 1 + Math.min(0.2, Math.max(0, this.jitter()))
    this.attempts += 1
    this.reconnectTimer = setTimeout(
      () => {
        this.reconnectTimer = undefined
        if (!this.active || generation !== this.generation) return
        void this.connectAndSchedule(generation)
      },
      Math.max(0, Math.round(raw * factor)),
    )
    this.reconnectTimer.unref?.()
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      this.send({ t: 'ping', at: this.now() })
    }, TUNNEL_HEARTBEAT_INTERVAL_MS)
    this.heartbeatTimer.unref?.()
    this.heartbeatWatchdog = setInterval(() => {
      if (!this.socket) return
      if (this.now() - this.lastFrameAt < TUNNEL_HEARTBEAT_TIMEOUT_MS) return
      this.lastError = new ServiceNodeError(
        '长时间没有收到节点的数据，正在重新连接。',
        'The relay timed out. Reconnecting…',
      )
      this.log('service-node-error', { origin: this.origin, hostId: this.hostId, message: this.lastError.message })
      try {
        this.socket?.terminate()
      } catch {
        /* close handler reconnects */
      }
    }, TUNNEL_HEARTBEAT_INTERVAL_MS)
    this.heartbeatWatchdog.unref?.()
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = undefined
    }
    if (this.heartbeatWatchdog) {
      clearInterval(this.heartbeatWatchdog)
      this.heartbeatWatchdog = undefined
    }
  }

  private async ensureCredential(generation: number): Promise<string> {
    if (this.credentialsError) throw new ServiceNodeError(this.credentialsError)
    const stored = this.nodes[this.origin]
    // A credential belongs to the identity that registered it; a changed host identity must register again.
    if (stored && stored.hostId === this.hostId) return stored.credential
    if (!this.active || generation !== this.generation) throw new ServiceNodeError('隧道已停止。')
    const credential = await registerHostOnNode({
      origin: this.origin,
      hostId: this.hostId,
      identityKey: this.identityKey,
      privateKey: this.options.privateKey,
      clientVersion: this.clientVersion,
      hostName: this.options.hostName,
      resolveProxy: this.options.resolveProxy,
    })
    if (!this.active || generation !== this.generation) {
      await this.rollbackRegistration(credential)
      throw new ServiceNodeError('隧道已停止。')
    }
    let selected = false
    let updated: Record<string, StoredNode>
    try {
      updated = await updateNodes(this.file, (nodes) => {
        if (!this.active || generation !== this.generation) return false
        nodes[this.origin] = { credential, hostId: this.hostId, registeredAt: this.now(), lastConnectedAt: null }
        selected = true
        return true
      })
    } catch (failure) {
      await this.rollbackRegistration(credential)
      throw failure
    }
    if (!selected) {
      await this.rollbackRegistration(credential)
      throw new ServiceNodeError('隧道已停止。')
    }
    if (!this.active || generation !== this.generation) throw new ServiceNodeError('隧道已停止。')
    this.nodes = updated
    this.log('service-node-register', { origin: this.origin, hostId: this.hostId })
    return credential
  }

  /** A registration that could not be saved must not leave an orphan Host row on the node. */
  private async rollbackRegistration(credential: string): Promise<void> {
    try {
      await deleteHostRegistration(this.origin, this.hostId, credential, this.options.resolveProxy)
    } catch (failure) {
      this.log('service-node-error', {
        origin: this.origin,
        hostId: this.hostId,
        message: '隧道已停止，但节点上的主机注册未能清理：' + this.describe(failure),
      })
    }
  }

  private async forgetCredential(credential: string): Promise<void> {
    const stored = this.nodes[this.origin]
    if (!stored || stored.credential !== credential) return
    try {
      this.nodes = await updateNodes(this.file, (nodes) => {
        const current = nodes[this.origin]
        if (!current || current.credential !== credential) return false
        delete nodes[this.origin]
        return true
      })
    } catch {
      /* the next registration overwrites the file anyway */
    }
  }

  private async touchConnectedAt(): Promise<void> {
    const stored = this.nodes[this.origin]
    if (!stored) return
    const generation = this.generation
    try {
      const updated = await updateNodes(this.file, (nodes) => {
        if (generation !== this.generation) return false
        const current = nodes[this.origin]
        if (!current) return false
        nodes[this.origin] = { ...current, lastConnectedAt: this.now() }
        return true
      })
      if (generation === this.generation) this.nodes = updated
    } catch {
      /* bookkeeping only */
    }
  }

  private send(frame: TunnelFrame, payload?: Uint8Array): boolean {
    const socket = this.socket
    if (!socket || socket.readyState !== socket.OPEN) return false
    let data: Buffer
    try {
      data = encodeTunnelFrame(frame, payload)
    } catch (failure) {
      // An oversized frame is a programming error: log the reason, never the payload.
      this.log('service-node-error', {
        origin: this.origin,
        hostId: this.hostId,
        message: failure instanceof Error ? failure.message : '发送隧道帧失败。',
      })
      return false
    }
    try {
      socket.send(data, { binary: true, compress: shouldCompressTunnelFrame(frame, payload) }, (failure) => {
        if (!failure) return
        this.log('service-node-error', { origin: this.origin, hostId: this.hostId, message: '向节点发送数据失败。' })
      })
      return true
    } catch (failure) {
      this.log('service-node-error', {
        origin: this.origin,
        hostId: this.hostId,
        message: failure instanceof Error ? failure.message : '向节点发送数据失败。',
      })
      return false
    }
  }

  private receive(socket: TunnelSocket, data: RawData, isBinary: boolean): void {
    if (!this.active || socket !== this.socket) return
    this.lastFrameAt = this.now()
    let decoded: ReturnType<typeof decodeTunnelFrame>
    try {
      if (!isBinary) throw new TunnelFrameError('FRAME_INVALID', '节点发送了非二进制帧。')
      decoded = decodeTunnelFrame(bytesOf(data))
    } catch (failure) {
      if (failure instanceof TunnelFrameError && failure.code === 'FRAME_INVALID') {
        this.discardFrame(failure.message)
        return
      }
      this.abortTunnel(socket, failure)
      return
    }
    try {
      if (!this.connected && this.active) this.becomeConnected()
      this.handle(decoded.frame, decoded.payload)
    } catch (failure) {
      this.discardFrame(failure instanceof Error ? failure.message : '无法处理节点的隧道帧。')
    }
  }

  /** First valid server frame on the current socket: the node accepted hello and the tunnel is authenticated. */
  private becomeConnected(): void {
    this.connected = true
    this.attempts = 0
    this.lastError = undefined
    this.log('service-node-connect', { origin: this.origin, hostId: this.hostId })
    const accept = this.handshakeAccept
    this.handshakeAccept = undefined
    accept?.()
    void this.touchConnectedAt()
    try {
      this.onConnected?.()
    } catch (failure) {
      this.log('service-node-error', {
        origin: this.origin,
        hostId: this.hostId,
        message: failure instanceof Error ? failure.message : '服务节点连接回调失败。',
      })
    }
    this.flushControlFrames()
  }

  private discardFrame(message: string): void {
    this.log('service-node-error', {
      origin: this.origin,
      hostId: this.hostId,
      message: `已丢弃非法隧道帧：${message}`,
    })
  }

  private abortTunnel(socket: TunnelSocket, failure: unknown): void {
    const message = failure instanceof Error ? failure.message : '无法解析节点的数据。'
    this.lastError = new ServiceNodeError(
      '与节点的通信格式不正确，正在重新连接。',
      'The relay sent an invalid frame. Reconnecting…',
    )
    this.log('service-node-error', { origin: this.origin, hostId: this.hostId, message })
    try {
      socket.terminate()
    } catch {
      /* the close handler reconnects */
    }
  }

  private handle(frame: TunnelFrame, payload: Uint8Array): void {
    switch (frame.t) {
      case 'ping':
        this.send({ t: 'pong', at: frame.at })
        break
      case 'pong':
        break
      case 'http.request':
        this.http.open(frame.id, frame.method, frame.path, frame.headers, frame.relayDevice)
        break
      case 'http.body':
        this.http.write(frame.id, payload)
        break
      case 'http.body.end':
        this.http.end(frame.id)
        break
      case 'http.cancel':
        this.http.cancel(frame.id)
        break
      case 'http.response.pause':
        this.http.pauseResponse(frame.id)
        break
      case 'http.response.resume':
        this.http.resumeResponse(frame.id)
        break
      case 'ws.pause':
        this.ws.pause(frame.id)
        break
      case 'ws.resume':
        this.ws.resumeFromNode(frame.id)
        break
      case 'ws.open':
        void this.ws.open(frame.id, frame.path, frame.headers, frame.protocols, frame.relayDevice)
        break
      case 'ws.frame':
        this.ws.deliver(frame.id, frame.binary, frame.fin, payload)
        break
      case 'ws.close':
        this.ws.close(frame.id, frame.code, frame.reason)
        break
      case 'pair.request':
        this.addPairing(frame.requestId, frame.clientName, frame.expiresAt)
        break
      case 'pair.revoked':
        if (this.pendingRevocations.delete(frame.clientDeviceId)) {
          this.mutatePersistedRevocations((devices) => devices.delete(frame.clientDeviceId))
        }
        if (frame.clientDeviceId !== '*') {
          this.options.relayPairRevoked?.(frame.clientDeviceId)
        }
        break
      case 'pair.complete':
        if (this.pendingRevocations.delete(frame.clientDeviceId)) {
          this.mutatePersistedRevocations((devices) => devices.delete(frame.clientDeviceId))
        }
        this.pendingDecisions.delete(frame.requestId)
        this.options.relayPairComplete?.(frame.clientDeviceId)
        this.pairings.delete(frame.requestId)
        break
      case 'pair.reject':
        this.pendingDecisions.delete(frame.requestId)
        this.pairings.delete(frame.requestId)
        break
      // Node-bound frame types never travel to the Host; a peer sending one is simply ignored.
      default:
        break
    }
  }

  private armDrain(): void {
    if (this.drainTimer) return
    this.drainTimer = setTimeout(() => {
      this.drainTimer = undefined
      const socket = this.socket
      if (!socket) return
      if (socket.bufferedAmount >= TUNNEL_BACKPRESSURE_LOW_WATER) {
        this.armDrain()
        return
      }
      this.http.resume()
      this.ws.resume()
    }, 25)
    this.drainTimer.unref?.()
  }

  private addPairing(requestId: string, clientName: string, expiresAt: number): void {
    this.prunePairings()
    // A replayed request the operator already answered must not pop up again.
    if (this.decidedRequests.has(requestId)) {
      if (this.pendingDecisions.has(requestId)) this.flushControlFrames()
      return
    }
    const expires = Number.isFinite(expiresAt) && expiresAt > this.now() ? expiresAt : this.now() + 5 * 60_000
    this.pairings.set(requestId, { deviceName: clientName.slice(0, 80), expiresAt: expires })
  }

  private failAll(): void {
    this.http.failAll()
    this.ws.failAll()
    if (this.drainTimer) {
      clearTimeout(this.drainTimer)
      this.drainTimer = undefined
    }
  }
}
