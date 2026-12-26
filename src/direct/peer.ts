import { randomBytes } from 'node:crypto'
import type { RTCDataChannel, RTCPeerConnection } from 'werift'
import { lanRouteHints } from '../host/network.js'
import { DirectBridge, DIRECT_SEND_QUEUE_LIMIT, type DirectStats } from './bridge.js'
import {
  DIRECT_PROTOCOL,
  DIRECT_SIGNAL_TTL_MS,
  readControl,
  controlPayload,
  decodeDirectFrame,
  encodeDirectFrame,
  type DirectFrame,
} from './protocol.js'

/** Keepalive probes are not counted against the peer while the shared send queue is this full. */
const KEEPALIVE_CONGESTION_WATER = 1024 * 1024

/** What the panel and the acceptance tests read back about one live direct line. */
export interface DirectChannelState {
  sessionId: string
  deviceId: string
  connected: boolean
  createdAt: number
  stats: DirectStats
}

export interface DirectHostOptions {
  /** The gateway's loopback port, resolved per request because the gateway can restart. */
  port: () => number
  log?: (message: string) => void
  /** Keepalive period; a channel that misses two answers is closed. */
  keepAliveMs?: number
  /** Reports real end-to-end WebRTC DataChannel RTT for a device. */
  onLatency?: (deviceId: string, ms: number) => void
}

interface Session {
  sessionId: string
  deviceId: string
  mark: string
  createdAt: number
  peer: RTCPeerConnection
  channel?: RTCDataChannel
  bridge?: DirectBridge
  handle?: { handle: (data: Uint8Array) => void; dispose: () => void }
  timer?: ReturnType<typeof setInterval>
  disconnectedTimer?: ReturnType<typeof setTimeout>
  offerTimer?: ReturnType<typeof setTimeout>
  pingSentAt?: number
  missed: number
  connected: boolean
}

/**
 * The computer's half of the direct line: it answers one offer from a paired phone, keeps the
 * WebRTC peer, and hands the resulting DataChannel to the bridge. werift is imported lazily, so a
 * Host that never enables a direct line never loads it.
 */
export class DirectHost {
  private readonly sessions = new Map<string, Session>()
  private readonly byMark = new Map<string, Session>()
  private readonly byDevice = new Map<string, Set<string>>()
  private loading?: Promise<typeof import('werift')>
  private closed = false

  constructor(private readonly options: DirectHostOptions) {}

  private async load(): Promise<typeof import('werift')> {
    this.loading ??= import('werift').catch((error) => {
      this.loading = undefined
      throw new Error('无法加载 WebRTC 依赖：' + describe(error))
    })
    return this.loading
  }

  /** Answer one offer. The caller has already resolved the device from its own cookie. */
  async offer(deviceId: string, sdp: string): Promise<{ sessionId: string; sdp: string }> {
    if (this.closed) throw new Error('直连已关闭。')
    if (typeof sdp !== 'string' || !sdp.startsWith('v=0') || sdp.length > 256 * 1024)
      throw new Error('直连的协商描述不合法。')
    const { RTCPeerConnection } = await this.load()
    if (this.closed) throw new Error('直连会话不可用或已达上限。')
    const existingForDevice = this.byDevice.get(deviceId)
    if (existingForDevice && existingForDevice.size >= 6) {
      let oldestUnconnected: Session | undefined
      for (const id of existingForDevice) {
        const candidate = this.sessions.get(id)
        if (
          candidate &&
          !candidate.connected &&
          (!oldestUnconnected || candidate.createdAt < oldestUnconnected.createdAt)
        ) {
          oldestUnconnected = candidate
        }
      }
      if (oldestUnconnected) this.drop(oldestUnconnected.sessionId, 'offer-replaced')
    }
    if (this.closed || this.sessions.size >= 64 || (this.byDevice.get(deviceId)?.size ?? 0) >= 6)
      throw new Error('直连会话不可用或已达上限。')
    const sessionId = randomBytes(18).toString('base64url')
    const mark = randomBytes(18).toString('base64url')
    const peer = new RTCPeerConnection({ iceServers: [], iceUseDefaultStunServer: false })
    const session: Session = { sessionId, deviceId, mark, createdAt: Date.now(), peer, missed: 0, connected: false }
    this.sessions.set(sessionId, session)
    const device = this.byDevice.get(deviceId) ?? new Set<string>()
    device.add(sessionId)
    this.byDevice.set(deviceId, device)
    this.byMark.set(mark, session)
    session.offerTimer = setTimeout(() => this.drop(sessionId, 'offer-expired'), DIRECT_SIGNAL_TTL_MS)
    session.offerTimer.unref()

    peer.onDataChannel.subscribe((channel: RTCDataChannel) => this.bindChannel(session, channel))
    // A peer that briefly reports `disconnected` usually recovers; only a line that stays down is
    // ended, so one bad radio moment cannot cost the phone its only working route.
    peer.connectionStateChange.subscribe((state: string) => {
      this.options.log?.('直连状态 ' + state)
      if (state === 'connected') {
        if (session.disconnectedTimer) clearTimeout(session.disconnectedTimer)
        session.disconnectedTimer = undefined
        return
      }
      if (state === 'failed' || state === 'closed') {
        this.drop(sessionId, 'peer-' + state)
        return
      }
      if (state === 'disconnected' && !session.disconnectedTimer) {
        session.disconnectedTimer = setTimeout(() => {
          session.disconnectedTimer = undefined
          this.drop(sessionId, 'peer-disconnected')
        }, 10_000)
      }
    })
    try {
      await peer.setRemoteDescription({ type: 'offer', sdp })
      const answer = await peer.createAnswer()
      await peer.setLocalDescription(answer)
      await waitForIceGathering(peer, 3_000)
      const local = peer.localDescription?.sdp
      if (!local || this.sessions.get(sessionId) !== session) throw new Error('WebRTC 未生成有效应答。')
      const sdpOut = local.includes('a=candidate:') ? prioritizeAnswerCandidates(local, lanRouteHints()) : local
      return { sessionId, sdp: sdpOut }
    } catch (failure) {
      this.drop(sessionId, 'offer-failed')
      throw failure
    }
  }

  private bindChannel(session: Session, channel: RTCDataChannel): void {
    if (
      this.closed ||
      this.sessions.get(session.sessionId) !== session ||
      session.channel ||
      channel.label !== 'rc-direct'
    ) {
      try {
        channel.close()
      } catch {
        /* already gone */
      }
      return
    }
    this.options.log?.('直连通道已建立')
    session.channel = channel
    const bridge = new DirectBridge({ port: this.options.port, mark: () => session.mark, log: this.options.log })
    const handle = bridge.attach({
      get bufferedAmount() {
        return channel.bufferedAmount
      },
      onBufferedAmountLow: (threshold, listener) => {
        channel.bufferedAmountLowThreshold = threshold
        return channel.bufferedAmountLow.subscribe(listener).unSubscribe
      },
      send: (data: Uint8Array) => {
        if (channel.bufferedAmount + data.byteLength > DIRECT_SEND_QUEUE_LIMIT) {
          this.drop(session.sessionId, 'send-queue-full')
          return
        }
        try {
          channel.send(data)
        } catch {
          this.drop(session.sessionId, 'send-failed')
        }
      },
      close: () => {
        try {
          channel.close()
        } catch {
          /* already gone */
        }
      },
    })
    session.bridge = bridge
    session.handle = handle
    channel.onMessage.subscribe((message: unknown) => {
      const bytes = toBytes(message)
      if (!bytes) return
      // The first frame binds the channel: it names the session the answer was issued for.
      let frame: DirectFrame
      try {
        frame = decodeDirectFrame(bytes)
      } catch {
        this.drop(session.sessionId, 'bad-frame')
        return
      }
      if (!session.connected) {
        if (frame.t !== 'hello') {
          this.drop(session.sessionId, 'hello-required')
          return
        }
        const hello = readControl(frame)
        if (hello.protocol !== DIRECT_PROTOCOL) {
          try {
            channel.send(
              encodeDirectFrame({
                t: 'fail',
                id: 'hello',
                payload: controlPayload({ code: 'PROTOCOL_VERSION', message: '直连协议版本不兼容，请刷新页面。' }),
              }),
            )
          } catch {
            /* the frame is advisory */
          }
          this.drop(session.sessionId, 'hello-mismatch')
          return
        }
        if (hello.sessionId !== session.sessionId) {
          this.drop(session.sessionId, 'hello-mismatch')
          return
        }
        session.connected = true
        if (session.offerTimer) clearTimeout(session.offerTimer)
        try {
          channel.send(
            encodeDirectFrame({
              t: 'hello',
              id: 'hello',
              payload: controlPayload({ protocol: DIRECT_PROTOCOL, sessionId: session.sessionId }),
            }),
          )
        } catch {
          /* the frame is advisory */
        }
        this.startKeepAlive(session)
        return
      }
      // The channel is ordered, so a data frame proves the peer is alive even when its keepalive pong
      // is stuck behind queued bytes.
      session.missed = 0
      if (frame.t === 'pong' && frame.id === 'ka') {
        if (session.pingSentAt !== undefined) {
          let matched = true
          if (frame.payload.length) {
            try {
              matched = readControl(frame).at === session.pingSentAt
            } catch {
              matched = false
            }
          }
          if (matched) {
            const rtt = Math.max(1, Math.round(Date.now() - session.pingSentAt))
            session.pingSentAt = undefined
            this.options.onLatency?.(session.deviceId, rtt)
          }
        }
        return
      }
      handle.handle(bytes)
    })
    channel.stateChanged?.subscribe?.((state: string) => {
      if (state === 'closed') this.drop(session.sessionId, 'channel-closed')
    })
    channel.onClose?.subscribe?.(() => this.drop(session.sessionId, 'channel-closed'))
  }

  private startKeepAlive(session: Session): void {
    const period = this.options.keepAliveMs ?? 10_000
    const sendPing = () => {
      if (session.missed >= 2) {
        this.drop(session.sessionId, 'idle')
        return
      }
      if ((session.channel?.bufferedAmount ?? 0) > KEEPALIVE_CONGESTION_WATER) return
      session.missed += 1
      const sentAt = Date.now()
      session.pingSentAt = sentAt
      try {
        session.channel?.send(encodeDirectFrame({ t: 'ping', id: 'ka', payload: controlPayload({ at: sentAt }) }))
      } catch {
        this.drop(session.sessionId, 'ping-failed')
      }
    }
    sendPing()
    session.timer = setInterval(sendPing, period)
    session.timer.unref?.()
  }

  /** The device a live channel's mark belongs to; undefined until that channel finished its handshake. */
  mark(value: string): string | undefined {
    const session = this.byMark.get(value)
    return session?.connected ? session.deviceId : undefined
  }

  state(): DirectChannelState[] {
    return [...this.sessions.values()].map((session) => ({
      sessionId: session.sessionId,
      deviceId: session.deviceId,
      connected: session.connected,
      createdAt: session.createdAt,
      stats: session.bridge?.snapshot() ?? { requests: 0, sockets: 0, received: 0, sent: 0 },
    }))
  }

  /** The device was revoked, or the user asked the line to stop: every channel for it ends now. */
  closeDevice(deviceId: string): void {
    for (const sessionId of [...(this.byDevice.get(deviceId) ?? [])]) this.drop(sessionId, 'revoked')
    this.byDevice.delete(deviceId)
  }

  drop(sessionId: string, reason: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    this.sessions.delete(sessionId)
    this.byMark.delete(session.mark)
    const device = this.byDevice.get(session.deviceId)
    if (device) {
      device.delete(sessionId)
      if (!device.size) this.byDevice.delete(session.deviceId)
    }
    if (session.timer) clearInterval(session.timer)
    if (session.offerTimer) clearTimeout(session.offerTimer)
    if (session.disconnectedTimer) clearTimeout(session.disconnectedTimer)
    session.handle?.dispose()
    try {
      session.channel?.close()
    } catch {
      /* already gone */
    }
    try {
      void Promise.resolve(session.peer.close()).catch(() => {})
    } catch {
      /* already gone */
    }
    this.options.log?.('直连已结束 ' + reason)
  }

  async close(): Promise<void> {
    this.closed = true
    for (const sessionId of [...this.sessions.keys()]) this.drop(sessionId, 'closed')
  }
}

function toBytes(message: unknown): Uint8Array | undefined {
  if (message instanceof Uint8Array) return message
  if (Buffer.isBuffer(message)) return new Uint8Array(message)
  if (Array.isArray(message)) return new Uint8Array(Buffer.concat(message.map((item) => Buffer.from(item))))
  if (message instanceof ArrayBuffer) return new Uint8Array(message)
  return undefined
}

function describe(failure: unknown): string {
  const node = failure as NodeJS.ErrnoException | undefined
  return node?.code ?? (failure instanceof Error ? failure.message : String(failure))
}

function candidateIp(line: string): string | undefined {
  if (!line.startsWith('a=candidate:')) return undefined
  const parts = line.trim().split(/\s+/)
  return parts.length >= 6 ? parts[4] : undefined
}

function isUnreachableVirtualIpv4(ip: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip)
  if (!match) return false
  const a = Number(match[1])
  const b = Number(match[2])
  // Drop link-local (169.254/16) and TUN proxy FakeIP ranges (198.18/15) unreachable from phones.
  return (a === 169 && b === 254) || (a === 198 && (b === 18 || b === 19))
}

/**
 * Removes unreachable TUN/link-local host candidates when alternatives exist and places physical
 * LAN IPv4 candidates ahead of virtual adapters so phone ICE probes the real LAN first.
 */
export function prioritizeAnswerCandidates(sdp: string, preferredIpv4s: readonly string[]): string {
  if (!sdp.includes('a=candidate:')) return sdp
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n'
  const preferred = new Set(preferredIpv4s)
  const lines = sdp.split(eol)
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    if (!lines[i]!.startsWith('a=candidate:')) {
      out.push(lines[i]!)
      i++
      continue
    }
    const block: string[] = []
    while (i < lines.length && lines[i]!.startsWith('a=candidate:')) {
      block.push(lines[i]!)
      i++
    }
    const reachable = block.filter((line) => {
      const ip = candidateIp(line)
      return !ip || !isUnreachableVirtualIpv4(ip)
    })
    const kept = reachable.length > 0 ? reachable : block
    const prioritized = [
      ...kept.filter((line) => {
        const ip = candidateIp(line)
        return Boolean(ip && preferred.has(ip))
      }),
      ...kept.filter((line) => {
        const ip = candidateIp(line)
        return !ip || !preferred.has(ip)
      }),
    ]
    out.push(...prioritized)
  }
  return out.join(eol)
}

async function waitForIceGathering(peer: RTCPeerConnection, timeoutMs: number): Promise<void> {
  if (peer.iceGatheringState === 'complete') return
  if (typeof peer.iceGatheringStateChange?.subscribe === 'function') {
    await new Promise<void>((resolve) => {
      let settled = false
      let sub: { unSubscribe: () => void } | undefined
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try {
          sub?.unSubscribe()
        } catch {
          /* already unsubscribed */
        }
        resolve()
      }
      const timer = setTimeout(finish, timeoutMs)
      timer.unref?.()
      sub = peer.iceGatheringStateChange!.subscribe((state) => {
        if (state === 'complete' || peer.iceGatheringState === 'complete') finish()
      })
      if (settled) {
        try {
          sub?.unSubscribe()
        } catch {
          /* already unsubscribed */
        }
      } else if (peer.iceGatheringState === 'complete') {
        finish()
      }
    })
    return
  }
  const deadline = Date.now() + timeoutMs
  while (peer.iceGatheringState !== 'complete' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
